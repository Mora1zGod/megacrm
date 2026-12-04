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
// Acesso por rede (04/12/2026, migração 20261204170000): status devolve net_blocked + ip; com a trava ligada, fora da rede do parque
// nem o código é enviado (só passa sessão confirmada num aparelho liberado). Ações do dono (super admin):
//   net_info · net_add {cidr?, label} · net_remove {id} · net_device {id, on} · net_lock {on}
// Limites: código 6 números, 10 min, 5 tentativas; 6 envios por hora por usuário; 20 erros por hora por IP.
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { AuthError, callerCan, requireCaller, requireServiceRole, mfaSessionOk, staffAccessState, NET_BLOCKED, type Caller } from '../_shared/auth.ts';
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

async function markVerified(db: Db, c: Caller, method: 'whatsapp' | 'email' | 'aparelho', ip: string | null, ua: string | null, deviceId: string | null = null) {
  if (!c.sessionId) throw new MfaError('Sua sessão é antiga. Saia e entre de novo.', 409);
  const { error } = await db.from('staff_mfa_sessions').upsert({ session_id: c.sessionId, user_id: c.userId, method, ip, user_agent: ua?.slice(0, 300) ?? null,
    ...(deviceId ? { device_id: deviceId } : {}),
    verified_at: new Date().toISOString(), expires_at: new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString() }, { onConflict: 'session_id' });
  if (error) throw new MfaError('Não foi possível confirmar a sessão agora.', 500);
}

// aparelho lembrado deste usuário (válido) → { id, remote_ok }. Aparelho liberado para fora do parque renova os 30 dias a cada uso
async function deviceOk(db: Db, c: Caller, token: unknown): Promise<{ id: string; remote_ok: boolean } | null> {
  const t = typeof token === 'string' ? token.trim() : '';
  if (!/^[0-9a-f]{64}$/.test(t)) return null;
  const h = await sha256(t);
  const { data } = await db.from('staff_mfa_devices').select('*').eq('token_hash', h).maybeSingle();
  const d = data as { id: string; user_id: string; expires_at: string; revoked_at: string | null; remote_ok?: boolean } | null;
  if (!d || d.user_id !== c.userId || d.revoked_at || Date.parse(d.expires_at) < Date.now()) return null;
  await db.from('staff_mfa_devices').update({ last_used_at: new Date().toISOString(),
    ...(d.remote_ok ? { expires_at: new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString() } : {}) }).eq('id', d.id);
  return { id: d.id, remote_ok: d.remote_ok === true };
}
// o IP é da rede do parque (ou a trava está desligada)? — sem contar aparelho liberado
async function netIpOk(db: Db, c: Caller, ip: string | null) {
  const { data, error } = await db.rpc('_net_ok', { p_user: c.userId, p_session: null, p_org: c.orgId, p_ip: ip });
  return error ? true : data !== false;   // banco sem a migração = como antes
}
async function logBlocked(db: Db, c: Caller, ip: string | null) {
  const { count } = await db.from('staff_mfa_events').select('id', { count: 'exact', head: true }).eq('user_id', c.userId).eq('kind', 'fora_da_rede')
    .eq('ip', ip ?? '').gte('at', new Date(Date.now() - 30 * 60_000).toISOString());
  if (!count) await event(db, c, 'fora_da_rede', false, ip);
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
      const dev = body.device ? await deviceOk(db, c, body.device) : null;
      if (need && !verified && dev) {
        await markVerified(db, c, 'aparelho', ip, ua, dev.id);
        await event(db, c, 'aparelho_ok', true, ip);
        verified = true; method = 'aparelho';
      } else if (verified && dev && c.sessionId) {
        // sessão confirmada por código neste aparelho lembrado: liga a sessão ao aparelho (vale para a liberação fora do parque)
        await db.from('staff_mfa_sessions').update({ device_id: dev.id }).eq('session_id', c.sessionId).eq('user_id', c.userId);
      }
      // rede do parque: confirmado → regra completa (com aparelho liberado); ainda sem código → só o IP (fora = nem manda código)
      const netBlocked = verified ? (await staffAccessState(c)) === 'rede' : !(await netIpOk(db, c, ip));
      if (netBlocked) await logBlocked(db, c, ip);
      const ct = await contacts(db, c);
      const tpl = await otpTemplate(db, c.orgId);
      return jsonResponse({
        ok: true, required: need, verified, method, has_session_id: !!c.sessionId, net_blocked: netBlocked, ip,
        channels: { whatsapp: ct.phone && tpl ? maskPhone(ct.phone) : null, email: ct.email ? maskEmail(ct.email) : null },
      });
    }

    if (action === 'send') {
      if (!c.sessionId) throw new MfaError('Sua sessão é antiga. Saia e entre de novo.', 409);
      if (!(await netIpOk(db, c, ip))) { await logBlocked(db, c, ip); throw new MfaError(NET_BLOCKED, 403); }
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
      let device: string | null = null;
      let deviceId: string | null = null;
      if (body.remember === true) {
        device = randomToken();
        const label = String(body.label ?? ua ?? '').slice(0, 120) || null;
        const { data: ins } = await db.from('staff_mfa_devices').insert({ user_id: c.userId, token_hash: await sha256(device), label,
          expires_at: new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString() }).select('id').maybeSingle();
        deviceId = (ins as { id?: string } | null)?.id ?? null;
      }
      await markVerified(db, c, row.channel, ip, ua, deviceId);
      await event(db, c, 'codigo_ok', true, ip, { channel: row.channel });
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

    if (action.startsWith('net_')) return jsonResponse(await netAction(db, c, action, body, ip));
    return jsonResponse({ ok: false, error: 'Ação desconhecida.' }, { status: 400 });
  } catch (e) {
    if (e instanceof MfaError) return jsonResponse({ ok: false, error: e.message }, { status: e.status });
    if (e instanceof AuthError) return jsonResponse({ ok: false, error: e.message }, { status: e.status });
    console.error(JSON.stringify({ event: 'staff_mfa_error', action, message: e instanceof Error ? e.message.slice(0, 300) : String(e) }));
    return jsonResponse({ ok: false, error: 'Erro inesperado. Tente de novo.' }, { status: 500 });
  }
});

// ------------------------------------------------------------------------------------------------ acesso por rede (só o dono)
type NetRow = { id: string; cidr: string; label: string | null; created_at: string };
async function netAction(db: Db, c: Caller, action: string, body: Record<string, unknown>, ip: string | null) {
  if (!c.isSuperAdmin) throw new MfaError('Só o dono do sistema (super admin) mexe no acesso por rede.', 403);
  if (!c.orgId) throw new MfaError('Sessão sem organização.', 403);
  if ((await staffAccessState(c)) !== 'ok') throw new MfaError('Confirme o seu código e esteja numa rede liberada.', 403);
  const org = c.orgId;
  const orgRow = async () => (await db.from('organizations').select('staff_net_lock, staff_mfa_required').eq('id', org).maybeSingle()).data as
    { staff_net_lock: boolean; staff_mfa_required: boolean } | null;
  // depois de mudar algo com a trava ligada: quem está mexendo continua entrando? (senão desfaz — ninguém se tranca para fora)
  const stillIn = async () => (await staffAccessState(c)) === 'ok';

  if (action === 'net_add') {
    const raw = String(body.cidr ?? '').trim() || ip || '';
    const m = raw.match(/^([0-9a-fA-F:.]+)(?:\/(\d{1,3}))?$/);
    if (!m) throw new MfaError('Endereço inválido. Use um IP (ex.: 177.10.20.30) ou uma faixa (ex.: 177.10.20.0/24).');
    const v6 = m[1].includes(':');
    const bits = m[2] ? Number(m[2]) : v6 ? 128 : 32;
    if (bits < (v6 ? 48 : 24)) throw new MfaError(`Faixa grande demais (/${bits}). Use no máximo /${v6 ? 48 : 24}.`);
    const { error } = await db.from('staff_net_allow').insert({ org_id: org, cidr: `${m[1]}/${bits}`, label: String(body.label ?? '').trim().slice(0, 80) || null, created_by: c.userId });
    if (error) throw new MfaError(/duplicate|unique/i.test(error.message) ? 'Essa rede já está cadastrada.' : 'Endereço inválido.');
    await event(db, c, 'rede_incluida', true, ip, { cidr: `${m[1]}/${bits}` });
  } else if (action === 'net_remove') {
    const id = String(body.id ?? '');
    const { data: old } = await db.from('staff_net_allow').select('*').eq('id', id).eq('org_id', org).maybeSingle();
    if (!old) throw new MfaError('Rede não encontrada.', 404);
    await db.from('staff_net_allow').delete().eq('id', id).eq('org_id', org);
    if (!(await stillIn())) {
      await db.from('staff_net_allow').insert(old);
      throw new MfaError('Você está usando essa rede agora — tirando ela, você ficaria sem acesso. Nada foi mudado.', 409);
    }
    await event(db, c, 'rede_removida', true, ip, { cidr: (old as NetRow).cidr });
  } else if (action === 'net_device') {
    const id = String(body.id ?? '');
    const on = body.on === true;
    const { data: dev } = await db.from('staff_mfa_devices').select('id, user_id, remote_ok').eq('id', id).maybeSingle();
    const d = dev as { id: string; user_id: string; remote_ok: boolean } | null;
    if (!d) throw new MfaError('Aparelho não encontrado.', 404);
    const { data: member } = await db.from('app_users').select('user_id').eq('user_id', d.user_id).eq('org_id', org).limit(1).maybeSingle();
    if (!member) throw new MfaError('Aparelho de quem não é desta organização.', 403);
    await db.from('staff_mfa_devices').update({ remote_ok: on, remote_ok_at: new Date().toISOString(), remote_ok_by: c.userId }).eq('id', id);
    if (!on && !(await stillIn())) {
      await db.from('staff_mfa_devices').update({ remote_ok: true }).eq('id', id);
      throw new MfaError('Este é o aparelho que você está usando fora do parque — bloqueando, você ficaria sem acesso. Nada foi mudado.', 409);
    }
    await event(db, c, on ? 'aparelho_liberado' : 'aparelho_bloqueado', true, ip, { device: id, user: d.user_id });
  } else if (action === 'net_lock') {
    const on = body.on === true;
    const o = await orgRow();
    if (on) {
      if (!o?.staff_mfa_required) throw new MfaError('Ligue antes o "Login com código": é ele que identifica o aparelho liberado.', 409);
      const { count } = await db.from('staff_net_allow').select('id', { count: 'exact', head: true }).eq('org_id', org);
      if (!count) throw new MfaError('Cadastre antes a rede do parque (de dentro do parque: "Usar o IP de agora").', 409);
    }
    await db.from('organizations').update({ staff_net_lock: on }).eq('id', org);
    if (on && !(await stillIn())) {
      await db.from('organizations').update({ staff_net_lock: false }).eq('id', org);
      throw new MfaError('Você está fora da rede do parque e este aparelho não está liberado — ligando agora, você ficaria trancado. Nada foi mudado.', 409);
    }
    await event(db, c, on ? 'rede_ligada' : 'rede_desligada', true, ip);
  } else if (action !== 'net_info') {
    throw new MfaError('Ação desconhecida.');
  }

  // ---- situação atual
  const o = await orgRow();
  const { data: nets } = await db.from('staff_net_allow').select('id, cidr, label, created_at').eq('org_id', org).order('created_at');
  const { data: allowed } = await db.rpc('_net_ip_allowed', { p_org: org, p_ip: ip });
  const { data: mem } = await db.from('app_users').select('user_id, display_name, status').eq('org_id', org);
  const members = (mem ?? []) as Array<{ user_id: string; display_name: string | null; status: string }>;
  const names = new Map(members.map((x) => [x.user_id, x.display_name || '']));
  const ids = members.map((x) => x.user_id);
  const { data: devs } = ids.length ? await db.from('staff_mfa_devices').select('id, user_id, label, created_at, last_used_at, expires_at, remote_ok')
    .in('user_id', ids).is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('last_used_at', { ascending: false, nullsFirst: false }).limit(200) : { data: [] };
  const { data: ses } = c.sessionId ? await db.from('staff_mfa_sessions').select('device_id').eq('session_id', c.sessionId).maybeSingle() : { data: null };
  const { data: blk } = await db.from('staff_mfa_events').select('user_id, ip, at').eq('org_id', org).eq('kind', 'fora_da_rede').order('at', { ascending: false }).limit(30);
  return {
    ok: true, lock: !!o?.staff_net_lock, mfa_required: !!o?.staff_mfa_required, ip, ip_allowed: allowed === true,
    current_device: (ses as { device_id?: string | null } | null)?.device_id ?? null,
    networks: (nets ?? []) as NetRow[],
    devices: ((devs ?? []) as Array<Record<string, unknown>>).map((d) => ({ ...d, user_name: names.get(String(d.user_id)) || 'Sem nome' })),
    blocked: ((blk ?? []) as Array<{ user_id: string | null; ip: string | null; at: string }>).map((b) => ({ ...b, user_name: (b.user_id && names.get(b.user_id)) || 'Sem nome' })),
  };
}
