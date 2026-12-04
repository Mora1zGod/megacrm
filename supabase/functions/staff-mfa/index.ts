// staff-mfa — login da EQUIPE com código (04/12/2026, pente fino de segurança; pedido do Gabriel: "igual ao portal").
//
// Depois da senha, a sessão (claim session_id do token) só vale para o CRM quando confirmada aqui (o banco recusa tudo antes:
// current_org_id() = NULL — migração 20261204120000_login_codigo.sql). Ações:
//   config  (sem login)           → { captcha_site_key } para a tela de login
//   status  {device?}             → { required, verified, channels } — com token de "lembrar este computador" válido, já confirma
//   send    {channel?, captcha?}  → manda o código (WhatsApp oficial; reserva: e-mail). Pediu de novo em menos de 2 min = mesmo pedido.
//   verify  {code, remember?, label?} → confirma a sessão; remember = devolve token do aparelho (30 dias, só o SHA-256 fica no banco)
//   forget  {device}              → esquece este computador
//   enable  {on}                  → liga/desliga a exigência na organização (users.edit; para LIGAR a própria sessão tem de estar confirmada)
//   captcha_secret (service role) → segredo do Turnstile para o script loginseguro.py configurar o captcha do login
// Limites: código 6 números, 10 min, 5 tentativas; 6 envios por hora por usuário; 20 erros por hora por IP.
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { AuthError, callerCan, requireCaller, requireServiceRole, mfaSessionOk, type Caller } from '../_shared/auth.ts';
import { getCredential } from '../_shared/credentials.ts';
import { turnstileOk, turnstileSiteKey } from '../_shared/turnstile.ts';
import { loadOrgZernioContext } from '../_shared/channels.ts';
import { createInboxConversation, resolveInboxConversation, sendInboxTemplate, isConversationNotFoundError } from '../_shared/zernio.ts';
import { brandMail, sendSystemMail } from '../_shared/system-mail.ts';

type Db = ReturnType<typeof getAdminClient>;
const CODE_MIN = 10;
const RESEND_SEC = 120;
const DEVICE_DAYS = 30;

class MfaError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');
function clientIp(req: Request) {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().slice(0, 64) || null;
  return (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? '').trim().slice(0, 64) || null;
}
async function sha256(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function newCode() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, '0');
}
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const maskPhone = (p: string) => (p.length >= 8 ? `(${p.slice(-11, -9) || '··'}) •••••-${p.slice(-4)}` : '');
function maskEmail(e: string) {
  const [u, d] = e.split('@');
  return u && d ? `${u.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, u.length - 2)))}@${d}` : '';
}

async function event(db: Db, c: { userId: string | null; orgId: string | null }, kind: string, ok: boolean, ip: string | null, meta: Record<string, unknown> = {}) {
  await db.from('staff_mfa_events').insert({ user_id: c.userId, org_id: c.orgId, kind, ok, ip, meta });
}
async function countSince(db: Db, col: 'user_id' | 'ip', val: string | null, kinds: string[], minutes: number, onlyFails: boolean) {
  if (!val) return 0;
  let q = db.from('staff_mfa_events').select('id', { count: 'exact', head: true }).eq(col, val).in('kind', kinds)
    .gte('at', new Date(Date.now() - minutes * 60_000).toISOString());
  if (onlyFails) q = q.eq('ok', false);
  const { count } = await q;
  return count ?? 0;
}

// telefone e e-mail da pessoa (o da org em uso primeiro; depois qualquer outra org dela)
async function contacts(db: Db, c: Caller) {
  const { data } = await db.from('app_users').select('org_id, phone, display_name').eq('user_id', c.userId);
  const rows = (data ?? []) as Array<{ org_id: string; phone: string | null; display_name: string | null }>;
  rows.sort((a, b) => (a.org_id === c.orgId ? -1 : b.org_id === c.orgId ? 1 : 0));
  const phone = digits(rows.find((r) => digits(r.phone).length >= 10)?.phone);
  const name = rows.find((r) => r.display_name)?.display_name ?? '';
  return { phone: phone.length >= 10 ? (phone.startsWith('55') && phone.length >= 12 ? phone : `55${phone}`) : '', email: c.email ?? '', name };
}

// modelo de Autenticação do WhatsApp oficial: o mesmo do Portal do associado (site_settings.portal_otp_template) da org em uso
async function otpTemplate(db: Db, orgId: string | null) {
  if (!orgId) return null;
  const { data } = await db.from('site_settings').select('portal_otp_template').eq('org_id', orgId).maybeSingle();
  const t = (data as { portal_otp_template?: string | null } | null)?.portal_otp_template?.trim();
  return t || null;
}

async function sendWhatsapp(db: Db, orgId: string, wa: string, template: string, code: string) {
  const zctx = await loadOrgZernioContext(db, orgId, null);
  let convId: string | null = null;
  for (const pid of [`+${wa}`, wa]) {
    const found = await resolveInboxConversation({ apiKey: zctx.apiKey, accountId: zctx.accountId, participantId: pid }).catch(() => null);
    if (found?.id) { convId = found.id; break; }
  }
  const create = () => createInboxConversation({ apiKey: zctx.apiKey, accountId: zctx.accountId, participantId: `+${wa}`,
    templateName: template, templateLanguage: 'pt_BR', templateParams: [code], templateButtonParams: [{ index: 0, subType: 'url', value: code }] });
  if (!convId) {
    const c = await create();
    if (!c.conversationId && !c.messageId) throw new Error('conversa não criada');
    return;
  }
  const components = [
    { type: 'body', parameters: [{ type: 'text', text: code }] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
  ];
  try {
    await sendInboxTemplate({ apiKey: zctx.apiKey, accountId: zctx.accountId, conversationId: convId, name: template, language: 'pt_BR', components });
  } catch (e) {
    if (!isConversationNotFoundError(e)) throw e;
    const c = await create();
    if (!c.conversationId && !c.messageId) throw e;
  }
}

async function orgInfo(db: Db, orgId: string | null) {
  if (!orgId) return { name: 'CRM', logo: null as string | null };
  const { data } = await db.from('organizations').select('name, logo_url').eq('id', orgId).maybeSingle();
  const o = data as { name?: string; logo_url?: string | null } | null;
  return { name: o?.name ?? 'CRM', logo: o?.logo_url ?? null };
}

async function markVerified(db: Db, c: Caller, method: 'whatsapp' | 'email' | 'aparelho', ip: string | null, ua: string | null) {
  if (!c.sessionId) throw new MfaError('Sua sessão é antiga. Saia e entre de novo.', 409);
  const { error } = await db.from('staff_mfa_sessions').upsert({ session_id: c.sessionId, user_id: c.userId, method, ip, user_agent: ua?.slice(0, 300) ?? null,
    verified_at: new Date().toISOString(), expires_at: new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString() }, { onConflict: 'session_id' });
  if (error) throw new MfaError('Não foi possível confirmar a sessão agora.', 500);
}

async function deviceOk(db: Db, c: Caller, token: unknown) {
  const t = typeof token === 'string' ? token.trim() : '';
  if (!/^[0-9a-f]{64}$/.test(t)) return false;
  const h = await sha256(t);
  const { data } = await db.from('staff_mfa_devices').select('id, user_id, expires_at, revoked_at').eq('token_hash', h).maybeSingle();
  const d = data as { id: string; user_id: string; expires_at: string; revoked_at: string | null } | null;
  if (!d || d.user_id !== c.userId || d.revoked_at || Date.parse(d.expires_at) < Date.now()) return false;
  await db.from('staff_mfa_devices').update({ last_used_at: new Date().toISOString() }).eq('id', d.id);
  return true;
}

async function required(db: Db, c: Caller) {
  // "precisa de código" = a regra do banco recusaria a sessão se ela não estivesse confirmada
  const probe: Caller = { ...c, sessionId: '00000000-0000-0000-0000-000000000000' };
  return !(await mfaSessionOk(probe));
}

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== 'POST') return jsonResponse({ ok: false, error: 'Método não permitido.' }, { status: 405 });
  const db = getAdminClient();
  const ip = clientIp(req);
  const ua = req.headers.get('user-agent');
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* vazio */ }
  const action = String(body.action ?? '');

  try {
    if (action === 'config') {
      // chave PÚBLICA do captcha da 1ª organização ativa que tem o Turnstile cadastrado
      const { data } = await db.from('organizations').select('id').eq('status', 'active').order('created_at', { ascending: true });
      for (const o of (data ?? []) as Array<{ id: string }>) {
        const k = await turnstileSiteKey(o.id);
        if (k) return jsonResponse({ ok: true, captcha_site_key: k });
      }
      return jsonResponse({ ok: true, captcha_site_key: null });
    }

    if (action === 'captcha_secret') {
      await requireServiceRole(req);
      const { data } = await db.from('organizations').select('id').eq('status', 'active').order('created_at', { ascending: true });
      for (const o of (data ?? []) as Array<{ id: string }>) {
        const [k, s] = await Promise.all([getCredential(o.id, 'turnstile_site_key').catch(() => null), getCredential(o.id, 'turnstile_secret').catch(() => null)]);
        if (k && s) return jsonResponse({ ok: true, site_key: k, secret: s });
      }
      return jsonResponse({ ok: false, error: 'Nenhuma organização com o captcha (Turnstile) cadastrado.' }, { status: 404 });
    }

    const c = await requireCaller(req, { allowMfaPending: true });

    if (action === 'status') {
      const need = await required(db, c);
      let verified = !need || (await mfaSessionOk(c));
      let method: string | null = null;
      if (need && !verified && body.device && (await deviceOk(db, c, body.device))) {
        await markVerified(db, c, 'aparelho', ip, ua);
        await event(db, c, 'aparelho_ok', true, ip);
        verified = true; method = 'aparelho';
      }
      const ct = await contacts(db, c);
      const tpl = await otpTemplate(db, c.orgId);
      return jsonResponse({
        ok: true, required: need, verified, method, has_session_id: !!c.sessionId,
        channels: { whatsapp: ct.phone && tpl ? maskPhone(ct.phone) : null, email: ct.email ? maskEmail(ct.email) : null },
      });
    }

    if (action === 'send') {
      if (!c.sessionId) throw new MfaError('Sua sessão é antiga. Saia e entre de novo.', 409);
      if ((await countSince(db, 'ip', ip, ['codigo_errado', 'captcha'], 60, true)) >= 20) throw new MfaError('Muitas tentativas. Espere alguns minutos.', 429);
      if (c.orgId && body.captcha !== undefined && !(await turnstileOk(c.orgId, body.captcha, ip))) {
        await event(db, c, 'captcha', false, ip);
        throw new MfaError('Não conseguimos confirmar que você não é um robô. Tente de novo.', 400);
      }
      // pediu de novo em menos de 2 min: devolve o pedido que já existe (não manda outro)
      const { data: last } = await db.from('staff_mfa_codes').select('id, channel, sent_to, created_at, expires_at, used_at')
        .eq('user_id', c.userId).eq('session_id', c.sessionId).is('used_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
      const l = last as { id: string; channel: string; sent_to: string | null; created_at: string; expires_at: string } | null;
      const want = body.channel === 'email' ? 'email' : body.channel === 'whatsapp' ? 'whatsapp' : null;
      if (l && Date.parse(l.created_at) + RESEND_SEC * 1000 > Date.now() && Date.parse(l.expires_at) > Date.now() && (!want || want === l.channel)) {
        return jsonResponse({ ok: true, channel: l.channel, sent_to: l.sent_to, resend_at: new Date(Date.parse(l.created_at) + RESEND_SEC * 1000).toISOString() });
      }
      if ((await countSince(db, 'user_id', c.userId, ['enviado'], 60, false)) >= 6) throw new MfaError('Você pediu muitos códigos. Espere uma hora ou fale com o administrador.', 429);

      const ct = await contacts(db, c);
      const tpl = await otpTemplate(db, c.orgId);
      const code = newCode();
      const id = crypto.randomUUID();
      let channel: 'whatsapp' | 'email' | null = null;
      let sentTo = '';
      if (want !== 'email' && ct.phone && tpl && c.orgId) {
        try { await sendWhatsapp(db, c.orgId, ct.phone, tpl, code); channel = 'whatsapp'; sentTo = maskPhone(ct.phone); }
        catch (e) { console.error(JSON.stringify({ event: 'staff_mfa_whatsapp_failed', user: c.userId, message: e instanceof Error ? e.message.slice(0, 200) : String(e) })); }
      }
      if (!channel && ct.email) {
        const org = await orgInfo(db, c.orgId);
        const mail = brandMail({ orgName: org.name, logoUrl: org.logo, title: 'Código de acesso ao CRM',
          paragraphs: [`Olá${ct.name ? `, ${ct.name.split(' ')[0]}` : ''}!`, `Seu código para entrar no CRM é **${code}**.`,
            `Ele vale por ${CODE_MIN} minutos. Se não foi você que tentou entrar, troque sua senha e avise o administrador.`] });
        const r = await sendSystemMail(c.orgId, { to: ct.email, subject: `${code} é seu código de acesso ao CRM`, html: mail.html, text: mail.text });
        if (r.ok) { channel = 'email'; sentTo = maskEmail(ct.email); }
      }
      if (!channel) throw new MfaError('Não conseguimos enviar o código (sem WhatsApp e sem e-mail configurados). Fale com o administrador.', 503);
      const { error } = await db.from('staff_mfa_codes').insert({ id, user_id: c.userId, session_id: c.sessionId, code_hash: await sha256(id + code),
        channel, sent_to: sentTo, expires_at: new Date(Date.now() + CODE_MIN * 60_000).toISOString() });
      if (error) throw new MfaError('Não foi possível gerar o código agora.', 500);
      await event(db, c, 'enviado', true, ip, { channel });
      return jsonResponse({ ok: true, channel, sent_to: sentTo, resend_at: new Date(Date.now() + RESEND_SEC * 1000).toISOString() });
    }

    if (action === 'verify') {
      if (!c.sessionId) throw new MfaError('Sua sessão é antiga. Saia e entre de novo.', 409);
      if ((await countSince(db, 'ip', ip, ['codigo_errado'], 60, true)) >= 20) throw new MfaError('Muitas tentativas. Espere alguns minutos.', 429);
      const code = digits(body.code);
      if (code.length !== 6) throw new MfaError('Digite os 6 números do código.');
      const { data } = await db.from('staff_mfa_codes').select('id, code_hash, expires_at, attempts, channel')
        .eq('user_id', c.userId).eq('session_id', c.sessionId).is('used_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
      const row = data as { id: string; code_hash: string; expires_at: string; attempts: number; channel: 'whatsapp' | 'email' } | null;
      if (!row || Date.parse(row.expires_at) < Date.now()) throw new MfaError('Código vencido. Peça um novo.', 410);
      if (row.attempts >= 5) throw new MfaError('Código bloqueado por tentativas erradas. Peça um novo.', 429);
      if (!safeEq(await sha256(row.id + code), row.code_hash)) {
        await db.from('staff_mfa_codes').update({ attempts: row.attempts + 1 }).eq('id', row.id);
        await event(db, c, 'codigo_errado', false, ip);
        throw new MfaError(row.attempts + 1 >= 5 ? 'Código bloqueado por tentativas erradas. Peça um novo.' : 'Código errado. Confira e tente de novo.');
      }
      await db.from('staff_mfa_codes').update({ used_at: new Date().toISOString() }).eq('id', row.id);
      await markVerified(db, c, row.channel, ip, ua);
      await event(db, c, 'codigo_ok', true, ip, { channel: row.channel });
      let device: string | null = null;
      if (body.remember === true) {
        device = randomToken();
        const label = String(body.label ?? ua ?? '').slice(0, 120) || null;
        await db.from('staff_mfa_devices').insert({ user_id: c.userId, token_hash: await sha256(device), label,
          expires_at: new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString() });
      }
      return jsonResponse({ ok: true, verified: true, device });
    }

    if (action === 'forget') {
      const t = typeof body.device === 'string' ? body.device.trim() : '';
      if (/^[0-9a-f]{64}$/.test(t)) {
        await db.from('staff_mfa_devices').update({ revoked_at: new Date().toISOString() }).eq('token_hash', await sha256(t)).eq('user_id', c.userId);
        await event(db, c, 'aparelho_esquecido', true, ip);
      }
      return jsonResponse({ ok: true });
    }

    if (action === 'enable') {
      if (!c.orgId) throw new MfaError('Sessão sem organização.', 403);
      if (!(await callerCan(c as Caller & { orgId: string }, 'users.edit'))) throw new MfaError('Só quem administra os usuários pode mudar isso.', 403);
      const on = body.on === true;
      if (on && !(await db.from('staff_mfa_sessions').select('session_id').eq('session_id', c.sessionId ?? '').eq('user_id', c.userId).maybeSingle()).data) {
        throw new MfaError('Antes de ligar, confirme o seu próprio código (botão "Testar meu código"). Assim ninguém fica trancado fora.', 409);
      }
      const { error } = await db.from('organizations').update({ staff_mfa_required: on }).eq('id', c.orgId);
      if (error) throw new MfaError('Não foi possível salvar.', 500);
      await event(db, c, on ? 'ligado' : 'desligado', true, ip);
      return jsonResponse({ ok: true, required: on });
    }

    if (action === 'self_test') {
      // "Testar meu código" com a exigência ainda desligada: mesmo fluxo, sem trancar ninguém
      return jsonResponse({ ok: true, verified: !!(c.sessionId && (await db.from('staff_mfa_sessions').select('session_id').eq('session_id', c.sessionId).maybeSingle()).data) });
    }

    return jsonResponse({ ok: false, error: 'Ação desconhecida.' }, { status: 400 });
  } catch (e) {
    if (e instanceof MfaError) return jsonResponse({ ok: false, error: e.message }, { status: e.status });
    if (e instanceof AuthError) return jsonResponse({ ok: false, error: e.message }, { status: e.status });
    console.error(JSON.stringify({ event: 'staff_mfa_error', action, message: e instanceof Error ? e.message.slice(0, 300) : String(e) }));
    return jsonResponse({ ok: false, error: 'Erro inesperado. Tente de novo.' }, { status: 500 });
  }
});
