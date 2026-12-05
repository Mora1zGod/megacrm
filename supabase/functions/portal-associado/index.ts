// ============================================================================
// portal-associado — Portal do Associado (sem JWT do Supabase; sessão própria)  (02/12/2026)
// ----------------------------------------------------------------------------
// O associado NUNCA recebe chave do banco: tudo passa por aqui, com service role e SEMPRE filtrando pelo sócio da sessão.
//
// Login (o mais seguro possível, depois da invasão do sistema anterior):
//   CPF + senha (PBKDF2-SHA256, 310 mil voltas, sal por conta) → em aparelho novo, código de 6 números no WhatsApp OFICIAL
//   (modelo de Autenticação da Meta, pelo Zernio; sem WhatsApp → e-mail). Primeiro acesso / esqueci a senha = código + senha nova.
//   Respostas iguais para CPF inexistente (não dá para descobrir quem é sócio), bloqueio de 15 min após 5 senhas erradas,
//   limites por IP e por CPF, código vale 10 min e 5 tentativas, sessão de 12 h que cai com 30 min parado, aparelho confiável 30 dias.
//   Token da sessão e do aparelho: 32 bytes aleatórios; o banco guarda só o SHA-256.
//
// Ações públicas: login, verify, request_code, set_password
// Ações com sessão ({ token }): me, logout, payments, pay, docs, doc_url, people, upload_photo, visits, book_visit, cancel_visit,
//   parking, parking_buy, add_person, passports, switch_passport
// ============================================================================
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { AsaasError, asaasDue, asaasFetch, centsToAsaas, loadAsaas } from '../_shared/asaas.ts';
import { loadOrgZernioContext } from '../_shared/channels.ts';
import { createInboxConversation, resolveInboxConversation, sendInboxTemplate, isConversationNotFoundError } from '../_shared/zernio.ts';
import { brandMail, sendSystemMail } from '../_shared/system-mail.ts';
import { ImageRejected, reencodeImage } from '../_shared/safe-image.ts';
import { CAPTCHA_FAIL, turnstileOk, turnstileSiteKey } from '../_shared/turnstile.ts';

type Db = ReturnType<typeof getAdminClient>;
type Member = {
  id: string; org_id: string; holder_name: string; holder_cpf: string; holder_phone: string | null; holder_email: string | null;
  titulo: string | null; plan_id: string | null; people_count: number | null; contract_status: string; contract_date: string | null;
  start_date: string | null; renewal_date: string | null; asaas_customer_id: string | null; address_cep: string | null; address_number: string | null;
};
const MEMBER_COLS = 'id, org_id, holder_name, holder_cpf, holder_phone, holder_email, titulo, plan_id, people_count, contract_status, contract_date, start_date, renewal_date, asaas_customer_id, address_cep, address_number';
const ENDED = ['rescindido', 'transferido'];
const SLUG_RE = /^[a-z0-9-]{2,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = 'whatsapp-hub-socios';
const PBKDF2_ITER = 310_000;
const SESSION_HOURS = 12;
const IDLE_MIN = 30;
const DEVICE_DAYS = 30;
const OTP_MIN = 10;
const GENERIC_LOGIN = 'CPF ou senha incorretos.';
const GENERIC_CODE = 'Código incorreto ou vencido. Peça um novo código.';

class PortalError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
const fail = (m: string, status = 400) => jsonResponse({ ok: false, error: m }, { status });
const enc = new TextEncoder();
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function randomBytes(n: number) { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
async function sha256hex(s: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return Array.from(h, (x) => x.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function pbkdf2(password: string, saltB64: string, iter: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
  return b64(new Uint8Array(bits));
}
function cpfValid(cpf: string) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(cpf[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}
function clientIp(req: Request) {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().slice(0, 64) || null;
  return (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? '').trim().slice(0, 64) || null;
}
function dayInAcre(offsetDays = 0) { return new Date(Date.now() - 5 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10); }
const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? '';
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
function passwordProblem(p: string, cpf: string): string | null {
  if (p.length < 8 || p.length > 72) return 'A senha precisa ter de 8 a 72 caracteres.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Use letras e números na senha.';
  if (p.replace(/\D/g, '').includes(cpf.slice(0, 6)) || /^(.)\1+$/.test(p) || /^(12345678|password|senha123|amaipark)/i.test(p)) return 'Senha fácil demais. Escolha outra.';
  return null;
}

async function loadSite(db: Db, slug: string) {
  if (!SLUG_RE.test(slug)) return null;
  const { data } = await db.from('site_settings')
    .select('org_id, enabled, portal_enabled, portal_otp_template, visit_enabled, visit_days_ahead, visit_daily_capacity, visit_closed_weekdays, parking_enabled, sales_whatsapp, public_slug')
    .eq('public_slug', slug).maybeSingle();
  const s = data as { org_id: string; enabled: boolean; portal_enabled: boolean; portal_otp_template: string; visit_enabled: boolean; visit_days_ahead: number;
    visit_daily_capacity: number | null; visit_closed_weekdays: number[]; parking_enabled: boolean; sales_whatsapp: string | null; public_slug: string } | null;
  if (!s || !s.portal_enabled) return null;
  const { data: org } = await db.from('organizations').select('name, status, logo_url').eq('id', s.org_id).maybeSingle();
  const o = org as { name: string; status: string; logo_url: string | null } | null;
  if (!o || o.status !== 'active') return null;
  return { s, org: o };
}
type Site = NonNullable<Awaited<ReturnType<typeof loadSite>>>;

async function event(db: Db, org: string | null, member: string | null, kind: string, ok: boolean, ip: string | null, cpfHash: string | null = null, meta: Record<string, unknown> = {}) {
  await db.from('portal_events').insert({ org_id: org, member_id: member, kind, ok, ip, cpf_hash: cpfHash, meta });
}
async function countEvents(db: Db, col: 'ip' | 'cpf_hash', val: string | null, kinds: string[], sinceMin: number, onlyFails = true) {
  if (!val) return 0;
  let q = db.from('portal_events').select('id', { count: 'exact', head: true }).eq(col, val).in('kind', kinds).gte('at', minutesAgo(sinceMin));
  if (onlyFails) q = q.eq('ok', false);
  const { count } = await q;
  return count ?? 0;
}
// O mesmo CPF pode ter mais de um passaporte (03/12/2026): o login entra no que já tem senha criada (o mais novo deles);
// sem senha em nenhum, no mais novo. Depois, no portal, "Trocar de passaporte" (switch_passport) troca sem pedir senha de novo.
async function memberList(db: Db, org: string, cpf: string): Promise<Member[]> {
  const { data } = await db.from('soc_members').select(MEMBER_COLS).eq('org_id', org).eq('holder_cpf', cpf)
    .not('contract_status', 'in', `(${ENDED.join(',')})`).order('created_at', { ascending: false }).limit(20);
  return (data ?? []) as Member[];
}
async function findMember(db: Db, org: string, cpf: string): Promise<Member | null> {
  const list = await memberList(db, org, cpf);
  if (list.length <= 1) return list[0] ?? null;
  const { data: acc } = await db.from('portal_accounts').select('member_id').in('member_id', list.map((m) => m.id)).not('pass_hash', 'is', null);
  const withPass = new Set(((acc ?? []) as Array<{ member_id: string }>).map((a) => a.member_id));
  return list.find((m) => withPass.has(m.id)) ?? list[0];
}

// ---------------------------------------------------------------- envio do código
async function sendCode(db: Db, site: Site, m: Member, code: string, emailOnly = false, purpose = 'login'): Promise<'whatsapp' | 'email'> {
  const phone = digits(m.holder_phone);
  if (!emailOnly && phone.length >= 10) {
    try {
      const wa = phone.startsWith('55') && phone.length >= 12 ? phone : `55${phone}`;
      const zctx = await loadOrgZernioContext(db, m.org_id, null);
      let convId: string | null = null;
      for (const pid of [`+${wa}`, wa]) {
        const found = await resolveInboxConversation({ apiKey: zctx.apiKey, accountId: zctx.accountId, participantId: pid }).catch(() => null);
        if (found?.id) { convId = found.id; break; }
      }
      // conversa nova: a criação já manda o modelo do código (o Zernio não cria conversa vazia — 03/12/2026)
      const otpCreate = () => createInboxConversation({ apiKey: zctx.apiKey, accountId: zctx.accountId, participantId: `+${wa}`,
        templateName: site.s.portal_otp_template, templateLanguage: 'pt_BR', templateParams: [code],
        templateButtonParams: [{ index: 0, subType: 'url', value: code }] });
      if (!convId) {
        const c = await otpCreate();
        if (!c.conversationId && !c.messageId) throw new Error('conversa não criada');
        return 'whatsapp';
      }
      // Modelo de AUTENTICAÇÃO da Meta: o código vai no corpo e no botão "Copiar código" (ASSUMIDO: o Zernio repassa os components como a Meta).
      const components = [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ];
      try {
        await sendInboxTemplate({ apiKey: zctx.apiKey, accountId: zctx.accountId, conversationId: convId, name: site.s.portal_otp_template, language: 'pt_BR', components });
      } catch (e) {
        if (!isConversationNotFoundError(e)) throw e;
        const created = await otpCreate();
        if (!created.conversationId && !created.messageId) throw e;
      }
      return 'whatsapp';
    } catch (e) {
      console.error(JSON.stringify({ event: 'portal_otp_whatsapp_failed', member: m.id, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    }
  }
  if (m.holder_email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.holder_email)) {
    const mail = brandMail({
      orgName: site.org.name, logoUrl: site.org.logo_url, title: purpose === 'assinatura' ? 'Código para assinar' : 'Seu código de acesso',
      paragraphs: [`Olá, ${firstName(m.holder_name)}!`,
        purpose === 'assinatura' ? `Seu código para assinar eletronicamente a atualização do plano é **${code}**.` : `Seu código para entrar no Portal do Associado é **${code}**.`,
        `Ele vale por ${OTP_MIN} minutos. Não passe esse código para ninguém — a equipe do parque nunca pede.`],
    });
    const r = await sendSystemMail(m.org_id, { to: m.holder_email, subject: `${code} é seu código ${purpose === 'assinatura' ? 'para assinar' : 'de acesso'} — ${site.org.name}`, html: mail.html, text: mail.text });
    if (r.ok) return 'email';
  }
  throw new PortalError('Não conseguimos enviar o código agora. Fale com a Central de Atendimento.', 503);
}

const hasEmail = (m: Member) => !!m.holder_email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.holder_email);
const RESEND_MIN = 5;   // novo código só depois de 5 min; antes disso vale o mesmo (pedido do Gabriel, 03/12/2026)
// quando o associado pode pedir outro código: conta no SERVIDOR a partir do envio (sair e entrar de novo na tela não zera a espera)
const resendAt = (createdAt: string) => new Date(Date.parse(createdAt) + RESEND_MIN * 60_000).toISOString();
async function newOtp(db: Db, site: Site, m: Member, purpose: 'login' | 'set_password' | 'assinatura', ip: string | null, emailOnly = false) {
  // pediu de novo antes de 5 min: devolve o mesmo pedido (não manda outro código — evita spam no WhatsApp do associado)
  const { data: recent } = await db.from('portal_otps').select('id, channel, created_at').eq('member_id', m.id).eq('purpose', purpose).is('used_at', null)
    .lt('attempts', 5).gte('created_at', minutesAgo(RESEND_MIN)).order('created_at', { ascending: false }).limit(1);
  const r = (recent ?? [])[0] as { id: string; channel: string; created_at: string } | undefined;
  if (r && !(emailOnly && r.channel !== 'email')) return { id: r.id, channel: r.channel, reused: true, resend_at: resendAt(r.created_at), has_email: hasEmail(m) };
  const n = new DataView(randomBytes(4).buffer).getUint32(0) % 1_000_000;
  const code = String(n).padStart(6, '0');
  const id = crypto.randomUUID();
  const channel = await sendCode(db, site, m, code, emailOnly, purpose);
  await db.from('portal_otps').update({ used_at: new Date().toISOString() }).eq('member_id', m.id).eq('purpose', purpose).is('used_at', null);
  const { error } = await db.from('portal_otps').insert({
    id, org_id: m.org_id, member_id: m.id, purpose, code_hash: await sha256hex(`${id}:${code}`), channel,
    expires_at: new Date(Date.now() + OTP_MIN * 60_000).toISOString(), ip,
  });
  if (error) throw error;
  await event(db, m.org_id, m.id, 'codigo_enviado', true, ip, null, { purpose, channel });
  return { id, channel, reused: false, resend_at: resendAt(new Date().toISOString()), has_email: hasEmail(m) };
}

async function checkOtp(db: Db, ticket: string, code: string, purpose: string, ip: string | null) {
  if (!UUID_RE.test(ticket) || !/^\d{6}$/.test(code)) throw new PortalError(GENERIC_CODE);
  if (await countEvents(db, 'ip', ip, ['codigo_errado'], 15) >= 15) throw new PortalError('Muitas tentativas. Espere 15 minutos.', 429);
  const { data } = await db.from('portal_otps').select('id, org_id, member_id, purpose, code_hash, attempts, expires_at, used_at').eq('id', ticket).maybeSingle();
  const o = data as { id: string; org_id: string; member_id: string; purpose: string; code_hash: string; attempts: number; expires_at: string; used_at: string | null } | null;
  if (!o || o.purpose !== purpose || o.used_at || Date.parse(o.expires_at) < Date.now() || o.attempts >= 5) {
    await event(db, o?.org_id ?? null, o?.member_id ?? null, 'codigo_errado', false, ip);
    throw new PortalError(GENERIC_CODE);
  }
  if (!safeEqual(await sha256hex(`${o.id}:${code}`), o.code_hash)) {
    await db.from('portal_otps').update({ attempts: o.attempts + 1 }).eq('id', o.id);
    await event(db, o.org_id, o.member_id, 'codigo_errado', false, ip);
    throw new PortalError(o.attempts + 1 >= 5 ? GENERIC_CODE : 'Código incorreto. Confira e tente de novo.');
  }
  const { data: used } = await db.from('portal_otps').update({ used_at: new Date().toISOString() }).eq('id', o.id).is('used_at', null).select('id');
  if (!used?.length) throw new PortalError(GENERIC_CODE);
  return o;
}

async function newSession(db: Db, org: string, member: string, ip: string | null, ua: string, trust: boolean) {
  const token = b64url(randomBytes(32));
  // UM aparelho por vez (04/12/2026, Gabriel): entrar num aparelho derruba as outras sessões da MESMA pessoa (todos os passaportes
  // do mesmo CPF). Sessões abertas pela equipe ("ver como o associado") não contam e não caem.
  const { data: me0 } = await db.from('soc_members').select('holder_cpf').eq('id', member).maybeSingle();
  const cpf = digits((me0 as { holder_cpf?: string | null } | null)?.holder_cpf);
  const ids = cpf.length === 11 ? (await memberList(db, org, cpf)).map((x) => x.id) : [];
  if (!ids.includes(member)) ids.push(member);
  const { data: kicked } = await db.from('portal_sessions').update({ revoked_at: new Date().toISOString() })
    .in('member_id', ids).is('revoked_at', null).is('staff_user_id', null).gt('expires_at', new Date().toISOString()).select('id');
  if (kicked?.length) await event(db, org, member, 'sessao_derrubada', true, ip, null, { sessoes: kicked.length });
  await db.from('portal_sessions').insert({
    org_id: org, member_id: member, token_hash: await sha256hex(token), ip, user_agent: ua.slice(0, 300),
    expires_at: new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString(),
  });
  await db.from('portal_accounts').update({ last_login_at: new Date().toISOString(), failed_count: 0, locked_until: null }).eq('member_id', member);
  let device: string | null = null;
  if (trust) {
    device = b64url(randomBytes(32));
    await db.from('portal_devices').insert({ org_id: org, member_id: member, device_hash: await sha256hex(device), expires_at: new Date(Date.now() + DEVICE_DAYS * 86400_000).toISOString() });
  }
  await event(db, org, member, 'login', true, ip);
  return { token, device };
}

async function requireSession(db: Db, site: Site, token: unknown): Promise<Member & { staff?: string | null }> {
  const t = String(token ?? '');
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(t)) throw new PortalError('Sua sessão terminou. Entre de novo.', 401);
  const { data } = await db.from('portal_sessions').select('id, org_id, member_id, expires_at, revoked_at, last_seen_at, staff_user_id').eq('token_hash', await sha256hex(t)).maybeSingle();
  const s = data as { id: string; org_id: string; member_id: string; expires_at: string; revoked_at: string | null; last_seen_at: string; staff_user_id?: string | null } | null;
  if (s?.revoked_at && !s.staff_user_id && s.org_id === site.s.org_id) {
    // derrubada porque a pessoa entrou em outro aparelho (existe sessão mais nova do mesmo passaporte)
    const { data: newer } = await db.from('portal_sessions').select('id').eq('member_id', s.member_id).is('revoked_at', null).is('staff_user_id', null)
      .gt('created_at', s.last_seen_at).limit(1);
    if (newer?.length) throw new PortalError('Você entrou em outro aparelho. Por segurança, o portal fica aberto em um aparelho por vez.', 401);
  }
  if (!s || s.revoked_at || s.org_id !== site.s.org_id || Date.parse(s.expires_at) < Date.now() || Date.parse(s.last_seen_at) < Date.now() - IDLE_MIN * 60_000) {
    throw new PortalError('Sua sessão terminou. Entre de novo.', 401);
  }
  const { data: acc } = await db.from('portal_accounts').select('disabled').eq('member_id', s.member_id).maybeSingle();
  if ((acc as { disabled?: boolean } | null)?.disabled) throw new PortalError('Acesso bloqueado. Fale com a Central de Atendimento.', 403);
  const { data: mem } = await db.from('soc_members').select(MEMBER_COLS).eq('id', s.member_id).maybeSingle();
  const m = mem as Member | null;
  if (!m || ENDED.includes(m.contract_status)) throw new PortalError('Acesso encerrado. Fale com a Central de Atendimento.', 403);
  if (Date.now() - Date.parse(s.last_seen_at) > 60_000) await db.from('portal_sessions').update({ last_seen_at: new Date().toISOString() }).eq('id', s.id);
  // sessão aberta pela equipe ("ver como o associado", lupa da lista de Sócios): mesma visão, marcada
  return { ...m, staff: s.staff_user_id ?? null };
}

async function people(db: Db, m: Member) {
  const { data } = await db.from('soc_dependents').select('id, name, relationship, birth_date').eq('member_id', m.id).eq('status', 'ativo').order('created_at');
  return [{ id: 'titular', name: m.holder_name, kind: 'titular', relationship: 'titular' },
    ...((data ?? []) as Array<{ id: string; name: string; relationship: string }>).map((d) => ({ id: d.id, name: d.name, kind: 'dependente', relationship: d.relationship }))];
}

// cliente do ASAAS pelo CPF do titular (procura antes de criar; guarda no sócio)
async function asaasCustomer(db: Db, ctx: Awaited<ReturnType<typeof loadAsaas>>, m: Member): Promise<string> {
  const cpf = digits(m.holder_cpf);
  let customerId = m.asaas_customer_id;
  if (!customerId) {
    const found = await asaasFetch(ctx, `/customers?cpfCnpj=${cpf}&limit=1`);
    const first = Array.isArray(found.data) ? (found.data[0] as Record<string, unknown> | undefined) : undefined;
    if (first?.id) customerId = String(first.id);
    else {
      const phone = digits(m.holder_phone).replace(/^55/, '');
      const created = await asaasFetch(ctx, '/customers', { method: 'POST', body: JSON.stringify({
        name: m.holder_name, cpfCnpj: cpf, ...(m.holder_email ? { email: m.holder_email } : {}), ...(phone.length >= 10 ? { mobilePhone: phone } : {}),
        ...(m.address_cep ? { postalCode: m.address_cep } : {}), ...(m.address_number ? { addressNumber: m.address_number } : {}),
        externalReference: `socio:${m.id}`, notificationDisabled: true,
      }) });
      customerId = String(created.id ?? '');
    }
    if (!customerId) throw new PortalError('Não foi possível gerar a cobrança agora. Tente de novo.', 502);
    await db.from('soc_members').update({ asaas_customer_id: customerId }).eq('id', m.id);
  }
  return customerId as string;
}

// ---------------------------------------------------------------- cobrança da parcela (mesma regra do soc-cobranca da equipe)
async function payInstallment(db: Db, m: Member, instId: string, billingType: 'PIX' | 'BOLETO') {
  const { data: instData } = await db.from('soc_installments').select('id, member_id, number, label, due_date, amount_cents, status').eq('id', instId).maybeSingle();
  const inst = instData as { id: string; member_id: string; number: number; label: string | null; due_date: string; amount_cents: number; status: string } | null;
  if (!inst || inst.member_id !== m.id) throw new PortalError('Parcela não encontrada.', 404);
  if (inst.status !== 'aberta') throw new PortalError(inst.status === 'paga' ? 'Esta parcela já está paga.' : 'Esta parcela está cancelada.');
  if (billingType === 'BOLETO' && inst.amount_cents < 500) throw new PortalError('Boleto só a partir de R$ 5,00. Use Pix.');
  const { data: open } = await db.from('soc_charges').select('id, billing_type, invoice_url, bank_slip_url, pix_payload, status, due_date').eq('installment_id', inst.id).in('status', ['pending', 'open']).limit(1);
  const cur = (open ?? [])[0] as Record<string, unknown> | undefined;
  if (cur) {
    if (cur.billing_type === billingType && cur.status === 'open') return cur;
    throw new PortalError('Esta parcela já tem uma cobrança em aberto. Use a que já foi gerada ou fale com a Central para trocar.');
  }
  const ctx = await loadAsaas(m.org_id);
  const customerId = await asaasCustomer(db, ctx, m);
  const today = dayInAcre();
  const due = inst.due_date < today ? today : inst.due_date;
  const { data: chData, error: chErr } = await db.from('soc_charges').insert({
    org_id: m.org_id, member_id: m.id, installment_id: inst.id, billing_type: billingType, status: 'pending', value_cents: inst.amount_cents, due_date: due, created_by: null,
  }).select('id').single();
  if (chErr) throw new PortalError('Não foi possível registrar a cobrança. Tente de novo.', 500);
  const chargeId = (chData as { id: string }).id;
  const { data: planData } = m.plan_id ? await db.from('soc_plans').select('name').eq('id', m.plan_id).maybeSingle() : { data: null };
  const label = `AMAI PARK — ${(planData as { name?: string } | null)?.name ?? 'Sócio'}${m.titulo ? ` nº ${m.titulo}` : ''} — ${inst.label ?? `parcela ${inst.number}`}`;
  try {
    const pay = await asaasFetch(ctx, '/payments', { method: 'POST', body: JSON.stringify({
      customer: customerId, billingType, value: centsToAsaas(inst.amount_cents), dueDate: asaasDue(due), description: label.slice(0, 500), externalReference: `soc:${chargeId}`,
    }) });
    let pixPayload: string | null = null;
    if (billingType === 'PIX') {
      try { const qr = await asaasFetch(ctx, `/payments/${pay.id}/pixQrCode`); pixPayload = typeof qr.payload === 'string' ? qr.payload : null; } catch { /* a fatura mostra o Pix */ }
    }
    const upd = { provider_id: String(pay.id), status: 'open', invoice_url: (pay.invoiceUrl as string) ?? null, bank_slip_url: (pay.bankSlipUrl as string) ?? null, pix_payload: pixPayload };
    await db.from('soc_charges').update(upd).eq('id', chargeId);
    await db.from('soc_events').insert({ org_id: m.org_id, member_id: m.id, kind: 'cobranca_emitida', actor: null,
      meta: { parcela: inst.number, forma: billingType, valor: inst.amount_cents, vencimento: due, origem: 'portal do associado' } });
    return { ...upd, billing_type: billingType, due_date: due };
  } catch (e) {
    await db.from('soc_charges').update({ status: 'failed', error_message: e instanceof Error ? e.message.slice(0, 500) : 'Falha no ASAAS.' }).eq('id', chargeId);
    throw e;
  }
}

// ---------------------------------------------------------------- documentos (regimento/privacidade publicados no site; contrato do plano)
// Família do plano do sócio: decide quais documentos aparecem (Prime: contrato + regimento + política; AMAI 10 e Infinity: regimento +
// política — o contrato deles foi físico) e se o aditivo do Infinity precisa de aceite.
async function planFamily(db: Db, m: Member): Promise<string> {
  if (!m.plan_id) return 'outro';
  const { data } = await db.from('soc_plans').select('family').eq('id', m.plan_id).maybeSingle();
  return (data as { family?: string } | null)?.family ?? 'outro';
}
// PDF oficial do jurídico (soc_official_docs) em base64 — o portal desenha no visualizador, sem baixar
async function officialPdf(db: Db, org: string, key: string): Promise<{ title: string; version: string; sha256: string; pdf: string } | null> {
  const { data } = await db.from('soc_official_docs').select('title, version, sha256, content').eq('org_id', org).eq('key', key).maybeSingle();
  const d = data as { title: string; version: string; sha256: string; content: string } | null;
  if (!d?.content) return null;
  const hex = d.content.startsWith('\\x') ? d.content.slice(2) : d.content;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { title: d.title, version: d.version, sha256: d.sha256, pdf: btoa(bin) };
}
// Aditivo do Infinity: aceite pendente = sócio do Infinity sem aceite ativo do aditivo do plano
async function infinityAddendum(db: Db, m: Member): Promise<{ id: string; accepted: boolean } | null> {
  if (!m.plan_id || (await planFamily(db, m)) !== 'infinity') return null;
  const { data: pl } = await db.from('soc_plans').select('root_id').eq('id', m.plan_id).maybeSingle();
  const root = (pl as { root_id?: string | null } | null)?.root_id ?? m.plan_id;
  const { data: ads } = await db.from('soc_addenda').select('id, plan_id, status').eq('org_id', m.org_id).neq('status', 'revogado').order('created_at').limit(20);
  const list = (ads ?? []) as Array<{ id: string; plan_id: string }>;
  let ad = list.find((a) => a.plan_id === m.plan_id || a.plan_id === root) ?? null;
  if (!ad) {
    const { data: fam } = await db.from('soc_plans').select('id').eq('org_id', m.org_id).eq('family', 'infinity');
    const ids = new Set(((fam ?? []) as Array<{ id: string }>).map((x) => x.id));
    ad = list.find((a) => ids.has(a.plan_id)) ?? null;
  }
  if (!ad) return null;
  const { data: acc } = await db.from('soc_addendum_acceptances').select('id').eq('member_id', m.id).eq('addendum_id', ad.id).is('revoked_at', null).limit(1);
  return { id: ad.id, accepted: !!(acc ?? []).length };
}

// Atualização do plano (04/12/2026; refeita em 05/12/2026 pelo roteiro do Gabriel): tela única no 1º acesso com TODOS os dados do contrato.
// O associado completa o que falta e pode corrigir o que estiver errado — menos nome e CPF (protegidos). No AMAI INFINITY vem junto o
// documento da atualização do plano (PDF oficial preenchido com os dados da tela) e a ASSINATURA ELETRÔNICA com código de uso único.
const PROFILE_COLS = 'holder_birth, holder_rg, holder_rg_issuer, address_cep, address_street, address_number, address_complement, address_district, address_city, address_uf, addendum_status, portal_profile_done_at';
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
type ProfileRow = { holder_birth: string | null; holder_rg: string | null; holder_rg_issuer: string | null; address_cep: string | null; address_street: string | null;
  address_number: string | null; address_complement: string | null; address_district: string | null; address_city: string | null; address_uf: string | null;
  addendum_status: string | null; portal_profile_done_at: string | null };
const blank = (v: unknown) => !String(v ?? '').trim();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
type MissKey = 'birth' | 'rg' | 'address' | 'phone' | 'email';
function profileMissing(f: ProfileRow | null, m: Member) {
  const miss: MissKey[] = [];
  if (!f || blank(f.holder_birth)) miss.push('birth');
  // RG NÃO é obrigatório (05/12/2026, Gabriel): em vários estados a identidade nova usa só o CPF
  if (!f || digits(f.address_cep).length !== 8 || blank(f.address_street) || blank(f.address_number) || blank(f.address_district) || blank(f.address_city) || blank(f.address_uf)) miss.push('address');
  if (digits(m.holder_phone).replace(/^55(?=\d{10,11}$)/, '').length < 10) miss.push('phone');
  if (!EMAIL_RE.test(m.holder_email ?? '')) miss.push('email');
  return miss;
}
type HolderForm = { birth: string; rg: string; rg_issuer: string; cep: string; street: string; number: string; complement: string; district: string; city: string; uf: string; phone: string; email: string };
// valida o formulário inteiro (frontend e aqui): devolve os dados limpos ou o erro
function validateHolder(h: Record<string, unknown>): HolderForm | string {
  const f: HolderForm = {
    birth: String(h.birth ?? ''), rg: clean(h.rg, 20).toUpperCase(), rg_issuer: clean(h.rg_issuer, 20).toUpperCase(),
    cep: digits(h.cep), street: clean(h.street, 160), number: clean(h.number, 20), complement: clean(h.complement, 80),
    district: clean(h.district, 80), city: clean(h.city, 80), uf: clean(h.uf, 2).toUpperCase(),
    phone: digits(h.phone).replace(/^55(?=\d{10,11}$)/, ''), email: clean(h.email, 254).toLowerCase(),
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.birth) || f.birth > dayInAcre(-365 * 16) || f.birth < '1900-01-01') return 'Confira sua data de nascimento.';
  // RG e órgão emissor são opcionais (identidade nova = só CPF); se escrever o RG, tem de ser um número de verdade
  if (f.rg && f.rg.replace(/[^0-9A-Z]/g, '').length < 4) return 'Confira o número do RG (ou deixe em branco se a sua identidade usa só o CPF).';
  if (!f.rg) f.rg_issuer = '';
  if (f.cep.length !== 8) return 'Informe o CEP (8 números).';
  if (f.street.length < 3) return 'Informe a rua.';
  if (!f.number) return 'Informe o número (ou S/N).';
  if (f.district.length < 2) return 'Informe o bairro.';
  if (f.city.length < 2) return 'Informe a cidade.';
  if (!UFS.includes(f.uf)) return 'Escolha o estado (UF).';
  if (f.phone.length < 10 || f.phone.length > 11) return 'Informe o celular com DDD.';
  if (!EMAIL_RE.test(f.email)) return 'Informe um e-mail válido.';
  return f;
}
function holderRow(f: HolderForm) {
  return {
    holder_birth: f.birth, holder_rg: f.rg || null, holder_rg_issuer: f.rg_issuer || null, address_cep: f.cep, address_street: f.street, address_number: f.number,
    address_complement: f.complement || null, address_district: f.district, address_city: f.city, address_uf: f.uf, holder_phone: f.phone, holder_email: f.email,
    address: `${f.street}, ${f.number}${f.complement ? ` (${f.complement})` : ''} — ${f.district}, ${f.city}/${f.uf}`.slice(0, 300),
  };
}
const maskPhone = (p: string | null) => { const d = digits(p).replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) *****-${d.slice(-4)}` : null; };
const maskEmail = (e: string | null) => (e && EMAIL_RE.test(e) ? e.replace(/^(.{2})[^@]*(@.*)$/, '$1***$2') : null);
const maskCpf = (c: string) => { const d = digits(c); return d.length === 11 ? `${d.slice(0, 3)}.***.***-${d.slice(9)}` : '***'; };
const ACCEPT_TEXT = 'Declaro que conferi meus dados, li integralmente o documento e concordo com as condições de atualização do meu plano.';

// hash do PDF v21 do aditivo (as posições de fill-addendum.ts e sign-addendum.ts são deste arquivo)
const ADDENDUM_V21_SHA256 = 'a80c3d550d4348005e967035cc0bcbe96564eb74dd89521c9fc9b7e661d89a6c';
const b64ToBytes = (b: string) => { const bin = atob(b); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const bytesToB64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
async function sha256bytes(u: Uint8Array) { const h = new Uint8Array(await crypto.subtle.digest('SHA-256', u)); return Array.from(h, (x) => x.toString(16).padStart(2, '0')).join(''); }
// PDF oficial preenchido com os dados do associado. `form` = dados da tela (ainda não gravados) — o que o associado vê é o que assina.
async function filledAddendum(db: Db, m: Member, b64pdf: string, form?: HolderForm | null): Promise<Uint8Array> {
  const { fillAddendum } = await import('./fill-addendum.ts');
  const { data: f } = await db.from('soc_members').select('holder_birth, holder_rg, holder_rg_issuer, address_street, address_number, address_complement, address_district, address_city, address_uf, address_cep').eq('id', m.id).maybeSingle();
  const r = (f ?? {}) as Record<string, string | null>;
  const v = form ? { birth: form.birth, rg: form.rg, rg_issuer: form.rg_issuer, street: form.street, number: form.number, complement: form.complement, district: form.district,
    city: form.city, uf: form.uf, cep: form.cep, phone: form.phone, email: form.email }
    : { birth: r.holder_birth, rg: r.holder_rg, rg_issuer: r.holder_rg_issuer, street: r.address_street, number: r.address_number, complement: r.address_complement,
      district: r.address_district, city: r.address_city, uf: r.address_uf, cep: r.address_cep, phone: m.holder_phone, email: m.holder_email };
  const br = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10).split('-').reverse().join('/') : null);
  const cpf = digits(m.holder_cpf); const cep = digits(v.cep); const ph = digits(v.phone).replace(/^55(?=\d{10,11}$)/, '');
  return await fillAddendum(b64ToBytes(b64pdf), {
    contrato: m.titulo, firmado: br(m.contract_date), passaporte: m.titulo, nome: m.holder_name,
    cpf: cpf.length === 11 ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : null, nascimento: br(v.birth),
    rg: v.rg, rg_orgao: v.rg_issuer, endereco: [v.street, v.complement].filter(Boolean).join(', ') || null, numero: v.number, bairro: v.district,
    cidade: v.city, uf: v.uf, cep: cep.length === 8 ? cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : null,
    telefone: ph.length >= 10 ? ph.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : null, email: v.email,
  });
}
const MONTHS_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// código de autenticação: AMAI-XXXX-XXXX-XXXX (sem letras que confundem)
function signatureCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const r = randomBytes(12);
  const c = Array.from(r, (x) => A[x % A.length]).join('');
  return `AMAI-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
}
// assinatura assinada guardada (Meus Documentos / CRM): só devolve se o arquivo ainda tiver o mesmo SHA-256 do registro
async function signedAddendum(db: Db, m: Member): Promise<{ title: string; pdf: string } | null> {
  const { data } = await db.from('soc_addendum_acceptances').select('document_id, signed_sha256').eq('member_id', m.id).is('revoked_at', null).not('document_id', 'is', null)
    .order('accepted_at', { ascending: false }).limit(1).maybeSingle();
  const a = data as { document_id: string; signed_sha256: string | null } | null;
  if (!a?.document_id || !a.signed_sha256) return null;
  const { data: d } = await db.from('soc_member_documents').select('path, title').eq('id', a.document_id).is('deleted_at', null).maybeSingle();
  const doc = d as { path: string; title: string } | null;
  if (!doc) return null;
  const { data: file } = await db.storage.from(BUCKET).download(doc.path);
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if ((await sha256bytes(bytes)) !== a.signed_sha256) {
    console.error(JSON.stringify({ event: 'signed_addendum_hash_mismatch', member: m.id }));
    return null;
  }
  return { title: doc.title, pdf: bytesToB64(bytes) };
}

async function publishedDocs(db: Db, org: string) {
  const { data } = await db.from('site_content').select('published').eq('org_id', org).maybeSingle();
  const p = ((data as { published?: Record<string, Record<string, unknown>> } | null)?.published) ?? {};
  const pick = (k: string) => {
    const d = p[k];
    return d && typeof d.body === 'string' && d.body.trim() ? d : null;
  };
  return { regimento: pick('regimento'), privacidade: pick('privacidade') } as Record<'regimento' | 'privacidade', Record<string, unknown> | null>;
}

async function contractData(db: Db, m: Member) {
  const { data: t } = await db.from('soc_doc_templates').select('title, subtitle, blocks, version, version_label').eq('plan_id', m.plan_id).eq('kind', 'contrato')
    .eq('status', 'vigente').is('addendum_id', null).order('version', { ascending: false }).limit(1).maybeSingle();
  if (!t) return null;
  const { data: full } = await db.from('soc_members').select('holder_birth, holder_rg, holder_rg_issuer, address, address_street, address_number, address_district, address_city, address_uf, address_cep, acquisition_cents, cedente_name, cedente_cnpj').eq('id', m.id).maybeSingle();
  const f = (full ?? {}) as Record<string, string | number | null>;
  const { data: plan } = await db.from('soc_plans').select('name, cedente_name, cedente_cnpj').eq('id', m.plan_id).maybeSingle();
  const pl = (plan ?? {}) as { name?: string; cedente_name?: string | null; cedente_cnpj?: string | null };
  const { data: deps } = await db.from('soc_dependents').select('id, member_id, name, birth_date, relationship, status').eq('member_id', m.id).eq('status', 'ativo').order('created_at');
  const br = (d: unknown) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10).split('-').reverse().join('/') : null);
  const money = (c: unknown) => (typeof c === 'number' ? (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null);
  const cpf = digits(m.holder_cpf); const cnpj = String(f.cedente_cnpj ?? pl.cedente_cnpj ?? '');
  const now = new Date(Date.now() - 5 * 3600_000);
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const v: Record<string, unknown> = {
    nome: m.holder_name, cpf: cpf.length === 11 ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : null, nascimento: br(f.holder_birth),
    rg: f.holder_rg, rg_orgao: f.holder_rg_issuer, endereco: [f.address_street, f.address_number].filter(Boolean).join(', ') || f.address,
    rua: f.address_street, numero: f.address_number, bairro: f.address_district, cidade: f.address_city, uf: f.address_uf,
    cep: typeof f.address_cep === 'string' ? f.address_cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : null,
    telefone: m.holder_phone?.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3'), email: m.holder_email,
    passaporte: m.titulo, contrato: m.titulo, data_contrato: br(m.contract_date), plano: pl.name, pessoas: m.people_count != null ? String(m.people_count) : null,
    valor: money(f.acquisition_cents), vigencia: br(m.renewal_date), cedente: f.cedente_name ?? pl.cedente_name,
    cedente_cnpj: cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : null,
    qtd_dependentes: String((deps ?? []).length), data_hoje: now.toISOString().slice(0, 10).split('-').reverse().join('/'),
    data_extenso: `${now.getUTCDate()} de ${MONTHS[now.getUTCMonth()]} de ${now.getUTCFullYear()}`,
  };
  const vars: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (val != null && String(val).trim()) vars[k] = String(val);
  return { template: { ...(t as Record<string, unknown>), status: 'vigente', kind: 'contrato' }, vars, deps: deps ?? [], footer: `${pl.name ?? 'Plano'}${m.titulo ? ` — Passaporte nº ${m.titulo}` : ''}` };
}

function sniffImage(b: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return null;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return fail('Método não permitido.', 405);
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 3_000_000) return fail('Arquivo grande demais.', 413);
    body = JSON.parse(raw);
  } catch { return fail('Requisição inválida.'); }
  const db = getAdminClient();
  const ip = clientIp(req);
  const ua = req.headers.get('user-agent') ?? '';
  const action = String(body.action ?? '');
  try {
    const site = await loadSite(db, String(body.slug ?? ''));
    if (!site) return fail('Portal indisponível no momento.', 404);
    const org = site.s.org_id;

    // chave pública do captcha (Turnstile) da tela de entrada — null = desligado (03/12/2026)
    if (action === 'captcha') return jsonResponse({ ok: true, site_key: await turnstileSiteKey(org) });

    // ------------------------------------------------------------ login (CPF + senha)
    if (action === 'login') {
      if (!(await turnstileOk(org, body.captcha, ip))) return fail(CAPTCHA_FAIL, 403);
      const cpf = digits(body.cpf);
      const password = String(body.password ?? '');
      const cpfHash = cpfValid(cpf) ? await sha256hex(`cpf:${org}:${cpf}`) : null;
      if (await countEvents(db, 'ip', ip, ['senha_errada'], 15) >= 20 || await countEvents(db, 'cpf_hash', cpfHash, ['senha_errada'], 15) >= 8) {
        return fail('Muitas tentativas. Espere 15 minutos e tente de novo.', 429);
      }
      const m = cpfHash ? await findMember(db, org, cpf) : null;
      const { data: accData } = m ? await db.from('portal_accounts').select('*').eq('member_id', m.id).maybeSingle() : { data: null };
      const acc = accData as { pass_hash: string | null; pass_salt: string | null; pass_iter: number | null; failed_count: number; locked_until: string | null; disabled: boolean } | null;
      // sempre calcula o hash (mesmo tempo de resposta com ou sem conta)
      const calc = await pbkdf2(password.slice(0, 72), acc?.pass_salt ?? 'AAAAAAAAAAAAAAAAAAAAAA==', acc?.pass_iter ?? PBKDF2_ITER);
      if (acc?.locked_until && Date.parse(acc.locked_until) > Date.now()) return fail('Muitas tentativas. Espere 15 minutos e tente de novo.', 429);
      if (!m || !acc?.pass_hash || !safeEqual(calc, acc.pass_hash)) {
        await event(db, m?.org_id ?? org, m?.id ?? null, 'senha_errada', false, ip, cpfHash);
        if (m && acc?.pass_hash) {
          const n = (acc.failed_count ?? 0) + 1;
          await db.from('portal_accounts').update({ failed_count: n, locked_until: n >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null }).eq('member_id', m.id);
        }
        return fail(GENERIC_LOGIN, 401);
      }
      if (acc.disabled) return fail('Acesso bloqueado. Fale com a Central de Atendimento.', 403);
      await db.from('portal_accounts').update({ failed_count: 0, locked_until: null }).eq('member_id', m.id);
      const dev = String(body.device ?? '');
      if (/^[A-Za-z0-9_-]{40,60}$/.test(dev)) {
        const { data: d } = await db.from('portal_devices').select('member_id, expires_at, revoked_at').eq('device_hash', await sha256hex(dev)).maybeSingle();
        const dv = d as { member_id: string; expires_at: string; revoked_at: string | null } | null;
        if (dv && dv.member_id === m.id && !dv.revoked_at && Date.parse(dv.expires_at) > Date.now()) {
          const s = await newSession(db, org, m.id, ip, ua, false);
          return jsonResponse({ ok: true, token: s.token });
        }
      }
      if (await countEvents(db, 'ip', ip, ['codigo_enviado'], 60, false) >= 10) return fail('Muitos códigos pedidos. Espere uma hora.', 429);
      const o = await newOtp(db, site, m, 'login', ip);
      return jsonResponse({ ok: true, next: 'code', ticket: o.id, channel: o.channel, reused: o.reused, resend_at: o.resend_at, email: o.channel !== 'email' && o.has_email });
    }

    // ------------------------------------------------------------ aparelho confiável: volta sem senha (até 30 dias)
    // "Este aparelho é meu" = o sócio continua conectado neste aparelho. A sessão é a mesma de sempre (12 h, cai com 30 min parado);
    // quando ela cai, o portal pede uma nova com o token do aparelho. Senha nova, "Sair de todos" ou bloqueio da equipe derrubam o aparelho.
    if (action === 'resume') {
      if (await countEvents(db, 'ip', ip, ['aparelho_invalido'], 15) >= 20) return fail('Muitas tentativas. Entre com CPF e senha.', 429);
      const dev = String(body.device ?? '');
      let dv: { org_id: string; member_id: string; expires_at: string; revoked_at: string | null } | null = null;
      if (/^[A-Za-z0-9_-]{40,60}$/.test(dev)) {
        const { data: d } = await db.from('portal_devices').select('org_id, member_id, expires_at, revoked_at').eq('device_hash', await sha256hex(dev)).maybeSingle();
        dv = d as typeof dv;
      }
      if (!dv || dv.org_id !== org || dv.revoked_at || Date.parse(dv.expires_at) <= Date.now()) {
        await event(db, org, null, 'aparelho_invalido', false, ip);
        return fail('Entre com CPF e senha.', 401);
      }
      const { data: accData } = await db.from('portal_accounts').select('disabled').eq('member_id', dv.member_id).maybeSingle();
      if ((accData as { disabled?: boolean } | null)?.disabled) return fail('Acesso bloqueado. Fale com a Central de Atendimento.', 403);
      const s = await newSession(db, org, dv.member_id, ip, ua, false);
      await event(db, org, dv.member_id, 'entrou_aparelho_confiavel', true, ip);
      return jsonResponse({ ok: true, token: s.token });
    }

    // ------------------------------------------------------------ confirma o código do login
    // ------------------------------------------------------------ não chegou no WhatsApp → mandar o código por e-mail (1 vez por pedido)
    if (action === 'code_email') {
      const ticket = String(body.ticket ?? '');
      const fakeOk = { ok: true, ticket, channel: 'email', message: 'Se houver e-mail cadastrado, enviamos o código para ele. Confira também a caixa de spam.' };
      if (!UUID_RE.test(ticket)) return jsonResponse(fakeOk);
      const { data: od } = await db.from('portal_otps').select('member_id, purpose, channel, used_at, expires_at').eq('id', ticket).maybeSingle();
      const ot = od as { member_id: string; purpose: 'login' | 'set_password'; channel: string; used_at: string | null; expires_at: string } | null;
      if (!ot || ot.used_at || Date.parse(ot.expires_at) < Date.now() || ot.channel === 'email') return jsonResponse(fakeOk);
      const { data: md } = await db.from('soc_members').select(MEMBER_COLS).eq('id', ot.member_id).maybeSingle();
      const mm = md as Member | null;
      if (!mm || mm.org_id !== org || !hasEmail(mm)) return jsonResponse({ ...fakeOk, message: 'Não há e-mail cadastrado. Fale com a Central de Atendimento para atualizar seus dados.' });
      if (await countEvents(db, 'ip', ip, ['codigo_email'], 60, false) >= 5) return fail('Muitos pedidos. Espere uma hora.', 429);
      await event(db, org, mm.id, 'codigo_email', true, ip, null);
      const o = await newOtp(db, site, mm, ot.purpose, ip, true);
      const at = mm.holder_email!.split('@'); const masked = `${at[0].slice(0, 2)}***@${at[1]}`;
      return jsonResponse({ ok: true, ticket: o.id, channel: 'email', resend_at: o.resend_at, message: `Enviamos o código para o e-mail ${masked}. Confira também a caixa de spam.` });
    }

    if (action === 'verify') {
      const o = await checkOtp(db, String(body.ticket ?? ''), digits(body.code), 'login', ip);
      const s = await newSession(db, o.org_id, o.member_id, ip, ua, body.trust === true);
      return jsonResponse({ ok: true, token: s.token, device: s.device });
    }

    // ------------------------------------------------------------ primeiro acesso / esqueci a senha
    if (action === 'request_code') {
      const cpf = digits(body.cpf);
      if (!cpfValid(cpf)) return fail('CPF inválido.');
      if (!(await turnstileOk(org, body.captcha, ip))) return fail(CAPTCHA_FAIL, 403);
      const cpfHash = await sha256hex(`cpf:${org}:${cpf}`);
      if (await countEvents(db, 'cpf_hash', cpfHash, ['pedido_codigo'], 30, false) >= 3 || await countEvents(db, 'ip', ip, ['pedido_codigo'], 60, false) >= 10) {
        return fail('Muitos códigos pedidos. Espere 30 minutos.', 429);
      }
      const m = await findMember(db, org, cpf);
      await event(db, org, m?.id ?? null, 'pedido_codigo', true, ip, cpfHash);
      const fake = { ok: true, ticket: crypto.randomUUID(), message: 'Se o CPF for de um associado, enviamos um código para o WhatsApp cadastrado.', resend_at: new Date(Date.now() + RESEND_MIN * 60_000).toISOString(), email: true };
      if (!m) return jsonResponse(fake);
      const { data: acc } = await db.from('portal_accounts').select('disabled').eq('member_id', m.id).maybeSingle();
      if ((acc as { disabled?: boolean } | null)?.disabled) return jsonResponse(fake);
      const o = await newOtp(db, site, m, 'set_password', ip);
      return jsonResponse({ ...fake, ticket: o.id, resend_at: o.resend_at, email: o.channel !== 'email' && o.has_email });
    }

    if (action === 'set_password') {
      const password = String(body.password ?? '');
      const ticket = String(body.ticket ?? '');
      if (!UUID_RE.test(ticket)) return fail(GENERIC_CODE);
      const { data: pre } = await db.from('portal_otps').select('member_id').eq('id', ticket).maybeSingle();
      const { data: memData } = pre ? await db.from('soc_members').select('holder_cpf').eq('id', (pre as { member_id: string }).member_id).maybeSingle() : { data: null };
      const prob = passwordProblem(password, String((memData as { holder_cpf?: string } | null)?.holder_cpf ?? '00000000000'));
      if (prob) return fail(prob);
      const o = await checkOtp(db, ticket, digits(body.code), 'set_password', ip);
      const salt = b64(randomBytes(16));
      const hash = await pbkdf2(password, salt, PBKDF2_ITER);
      const { error } = await db.from('portal_accounts').upsert({
        member_id: o.member_id, org_id: o.org_id, pass_hash: hash, pass_salt: salt, pass_iter: PBKDF2_ITER, password_set_at: new Date().toISOString(), failed_count: 0, locked_until: null,
      }, { onConflict: 'member_id' });
      if (error) throw error;
      // senha nova derruba as sessões e aparelhos antigos
      await db.from('portal_sessions').update({ revoked_at: new Date().toISOString() }).eq('member_id', o.member_id).is('revoked_at', null);
      await db.from('portal_devices').update({ revoked_at: new Date().toISOString() }).eq('member_id', o.member_id).is('revoked_at', null);
      await event(db, o.org_id, o.member_id, 'senha_criada', true, ip);
      const s = await newSession(db, o.org_id, o.member_id, ip, ua, body.trust === true);
      return jsonResponse({ ok: true, token: s.token, device: s.device });
    }

    // ============================================================ daqui para baixo: com sessão
    const m = await requireSession(db, site, body.token);
    // equipe vendo como o associado: toda ação fica registrada com quem foi (menos as leituras de tela)
    if (m.staff && !['me', 'payments', 'people', 'docs', 'visits', 'passports', 'entry_qr', 'profile'].includes(action)) await event(db, org, m.id, 'equipe_acao', true, ip, null, { by: m.staff, action });

    if (action === 'logout') {
      await db.from('portal_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', await sha256hex(String(body.token)));
      await event(db, org, m.id, 'logout', true, ip);
      return jsonResponse({ ok: true });
    }

    if (action === 'me') {
      const { data: plan } = m.plan_id ? await db.from('soc_plans').select('name, term_kind, term_value').eq('id', m.plan_id).maybeSingle() : { data: null };
      const p = plan as { name: string; term_kind: string; term_value: number | null } | null;
      let validUntil = m.renewal_date;
      const start = m.start_date ?? m.contract_date;
      if (!validUntil && start && p?.term_kind === 'meses' && p.term_value) {
        const d = new Date(`${start}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + p.term_value); validUntil = d.toISOString().slice(0, 10);
      }
      const today = dayInAcre();
      const { data: inst } = await db.from('soc_installments').select('due_date, status').eq('member_id', m.id).eq('status', 'aberta');
      const open = (inst ?? []) as Array<{ due_date: string }>;
      return jsonResponse({ ok: true,
        member: { first_name: firstName(m.holder_name), name: m.holder_name, titulo: m.titulo, plan: p?.name ?? null, valid_until: validUntil, people: m.people_count,
          contract_status: m.contract_status, open_installments: open.length, overdue_installments: open.filter((x) => x.due_date < today).length },
        features: { visits: site.s.visit_enabled, parking: site.s.parking_enabled }, whatsapp: site.s.sales_whatsapp, org: site.org, staff: !!m.staff,
        ...(await (async () => {
          // 05/12/2026 (Gabriel): não existe mais "não aderir agora" — enquanto não assinar, a tela da atualização do plano fica por cima
          // de tudo (só dá para assinar ou sair) e o servidor recusa o resto do portal (trava abaixo, antes de 'payments')
          const { data: f } = await db.from('soc_members').select(PROFILE_COLS).eq('id', m.id).maybeSingle();
          const row = f as ProfileRow | null;
          const ad = await infinityAddendum(db, m);
          return { family: await planFamily(db, m), addendum_pending: !m.staff && !!ad && !ad.accepted,
            profile_pending: !m.staff && profileMissing(row, m).length > 0 };
        })()) });
    }

    // Documento da atualização do plano (PDF oficial do Infinity) preenchido com os dados da TELA (`holder`, ainda não gravados) ou do
    // cadastro. Devolve também o SHA-256 do que foi mostrado. O aceite sem código (pop-up antigo) não existe mais: assinatura só por
    // sign_start + sign_confirm.
    if (action === 'addendum_doc' || action === 'addendum_accept') {
      if (action === 'addendum_accept') return fail('Atualize a página para assinar com o código de confirmação.', 410);
      const ad = await infinityAddendum(db, m);
      if (!ad) return fail('Não há documento para assinar.', 404);
      const doc = await officialPdf(db, org, 'aditivo_infinity');
      if (!doc) return fail('O documento ainda não está disponível. Fale com a Central de Atendimento.', 404);
      let pdf = doc.pdf; let sha = doc.sha256;
      if (doc.sha256 === ADDENDUM_V21_SHA256) {
        try {
          const v = body.holder && typeof body.holder === 'object' ? validateHolder(body.holder as Record<string, unknown>) : null;
          const bytes = await filledAddendum(db, m, doc.pdf, typeof v === 'object' ? v : null);
          pdf = bytesToB64(bytes); sha = await sha256bytes(bytes);
        } catch (e) { console.error(JSON.stringify({ event: 'addendum_fill_failed', message: String((e as Error)?.message ?? e).slice(0, 200) })); }
      }
      await event(db, org, m.id, 'documento_aberto', true, ip, null, { kind: 'atualizacao_plano' });
      return jsonResponse({ ok: true, title: 'Atualização do plano', version: doc.version, pdf, sha256: sha, accepted: ad.accepted });
    }

    // ===== Atualização do plano (tela única do 1º acesso)
    if (action === 'profile') {
      const { data: f } = await db.from('soc_members').select(PROFILE_COLS).eq('id', m.id).maybeSingle();
      const row = f as ProfileRow | null;
      const ad = await infinityAddendum(db, m);
      const ph = digits(m.holder_phone).replace(/^55(?=\d{10,11}$)/, '');
      return jsonResponse({ ok: true, missing: profileMissing(row, m), ip,
        holder: { name: m.holder_name, cpf: maskCpf(m.holder_cpf), birth: row?.holder_birth ?? null, rg: row?.holder_rg ?? null, rg_issuer: row?.holder_rg_issuer ?? null,
          cep: row?.address_cep ?? null, street: row?.address_street ?? null, number: row?.address_number ?? null, complement: row?.address_complement ?? null,
          district: row?.address_district ?? null, city: row?.address_city ?? null, uf: row?.address_uf ?? null, phone: ph || null, email: m.holder_email ?? null },
        addendum: ad && !ad.accepted ? { pending: true, declined: row?.addendum_status === 'recusado', accept_text: ACCEPT_TEXT } : null,
        // para onde vai o código de assinatura (o contato já validado — antes de qualquer edição)
        sign_to: maskPhone(m.holder_phone) ? { channel: 'whatsapp', to: maskPhone(m.holder_phone) } : maskEmail(m.holder_email) ? { channel: 'email', to: maskEmail(m.holder_email) } : null,
        staff: !!m.staff });
    }

    // sem documento para assinar (AMAI 10, Prime, ou quem não quis aderir): só grava os dados
    if (action === 'profile_save') {
      if (m.staff) return fail('No modo equipe não se altera o cadastro por aqui.', 403);
      const v = validateHolder((body.holder ?? {}) as Record<string, unknown>);
      if (typeof v === 'string') return fail(v);
      const { error: ue } = await db.from('soc_members').update({ ...holderRow(v), portal_profile_done_at: new Date().toISOString() }).eq('id', m.id);
      if (ue) { console.error(JSON.stringify({ event: 'profile_save_failed', message: ue.message.slice(0, 200) })); return fail('Não foi possível salvar agora. Tente de novo.', 500); }
      await event(db, org, m.id, 'cadastro_atualizado', true, ip);
      await db.from('soc_events').insert({ org_id: org, member_id: m.id, kind: 'observacao', actor: null,
        meta: { texto: 'Associado conferiu e atualizou o cadastro no Portal do Associado.' } }).then(() => null, () => null);
      return jsonResponse({ ok: true });
    }

    // "Não aderir agora" saiu em 05/12/2026 (Gabriel): quem não assina não usa o portal e procura a Central de Atendimento
    if (action === 'addendum_decline') return fail('Para usar o Portal do Associado é preciso assinar a atualização do plano. Dúvidas? Fale com a Central de Atendimento.', 410);

    // 1º passo da assinatura: confere os dados, monta o documento com eles e manda o código de uso único ao contato JÁ validado
    if (action === 'sign_start') {
      if (m.staff) return fail('No modo equipe ninguém assina pelo associado.', 403);
      const ad = await infinityAddendum(db, m);
      if (!ad || ad.accepted) return fail('Não há documento pendente de assinatura.', 409);
      const v = validateHolder((body.holder ?? {}) as Record<string, unknown>);
      if (typeof v === 'string') return fail(v);
      if (body.agree !== true || body.accept_text !== ACCEPT_TEXT) return fail('Marque a declaração para assinar.');
      const doc = await officialPdf(db, org, 'aditivo_infinity');
      if (!doc || doc.sha256 !== ADDENDUM_V21_SHA256) return fail('O documento ainda não está disponível para assinatura. Fale com a Central de Atendimento.', 404);
      if (await countEvents(db, 'ip', ip, ['codigo_enviado'], 60, false) >= 20) return fail('Muitos pedidos de código. Espere um pouco.', 429);
      const presented = await sha256bytes(await filledAddendum(db, m, doc.pdf, v));
      const o = await newOtp(db, site, m, 'assinatura', ip, body.email === true);
      const to = o.channel === 'email' ? maskEmail(m.holder_email) : maskPhone(m.holder_phone);
      return jsonResponse({ ok: true, ticket: o.id, channel: o.channel, to, resend_at: o.resend_at, has_email: o.has_email, presented_sha256: presented });
    }

    // 2º passo: confere o código, confere que o documento é o MESMO que foi mostrado, grava os dados, assina o PDF e guarda as evidências
    if (action === 'sign_confirm') {
      if (m.staff) return fail('No modo equipe ninguém assina pelo associado.', 403);
      const ad = await infinityAddendum(db, m);
      if (!ad) return fail('Não há documento para assinar.', 404);
      if (ad.accepted) return fail('Esta atualização já foi assinada.', 409);
      const v = validateHolder((body.holder ?? {}) as Record<string, unknown>);
      if (typeof v === 'string') return fail(v);
      if (body.agree !== true || body.accept_text !== ACCEPT_TEXT) return fail('Marque a declaração para assinar.');
      const doc = await officialPdf(db, org, 'aditivo_infinity');
      if (!doc || doc.sha256 !== ADDENDUM_V21_SHA256) return fail('O documento ainda não está disponível para assinatura.', 404);
      const otp = await checkOtp(db, String(body.ticket ?? ''), digits(body.code), 'assinatura', ip);
      if (otp.member_id !== m.id) return fail(GENERIC_CODE);
      const presentedBytes = await filledAddendum(db, m, doc.pdf, v);
      const presented = await sha256bytes(presentedBytes);
      if (presented !== String(body.presented_sha256 ?? '')) return fail('O documento mudou depois que você pediu o código. Confira os dados e peça um novo código.', 409);
      const { data: ch } = await db.from('portal_otps').select('channel').eq('id', otp.id).maybeSingle();
      const channel = (ch as { channel?: string } | null)?.channel === 'email' ? 'email' : 'whatsapp';
      const authMethod = `Sessão do Portal do Associado (CPF + senha) e código de uso único enviado por ${channel === 'email' ? `e-mail para ${maskEmail(m.holder_email)}` : `WhatsApp para ${maskPhone(m.holder_phone)}`}`;
      const now = new Date(); const acre = new Date(now.getTime() - 5 * 3600_000);
      const pad = (n: number) => String(n).padStart(2, '0');
      const signedAtAcre = `${pad(acre.getUTCDate())}/${pad(acre.getUTCMonth() + 1)}/${acre.getUTCFullYear()} ${pad(acre.getUTCHours())}:${pad(acre.getUTCMinutes())}:${pad(acre.getUTCSeconds())}`;
      const accId = crypto.randomUUID(); const code = signatureCode();
      const { signAddendum } = await import('./sign-addendum.ts');
      const signed = await signAddendum(presentedBytes, {
        signerName: m.holder_name, cpfMasked: maskCpf(m.holder_cpf), memberId: m.id, passport: m.titulo, signatureId: accId, code,
        signedAtIso: now.toISOString(), signedAtAcre, ip, userAgent: ua.slice(0, 400), authMethod, acceptText: ACCEPT_TEXT,
        docTitle: doc.title, docVersion: doc.version, originalSha256: doc.sha256, presentedSha256: presented,
        dateExtenso: `${acre.getUTCDate()} de ${MONTHS_PT[acre.getUTCMonth()]} de ${acre.getUTCFullYear()}`,
      });
      const signedSha = await sha256bytes(signed);
      // 1) dados do cadastro (os mesmos que estão no documento)
      const { error: ue } = await db.from('soc_members').update({ ...holderRow(v), portal_profile_done_at: now.toISOString() }).eq('id', m.id);
      if (ue) { console.error(JSON.stringify({ event: 'sign_profile_failed', message: ue.message.slice(0, 200) })); return fail('Não foi possível salvar seus dados agora. Tente de novo.', 500); }
      // 2) PDF assinado no armazenamento (sem sobrescrever) + documento do sócio (imutável)
      const path = `${org}/socios/${m.id}/atualizacao-plano-assinada-${accId}.pdf`;
      const { error: se } = await db.storage.from(BUCKET).upload(path, signed, { contentType: 'application/pdf', upsert: false });
      if (se) { console.error(JSON.stringify({ event: 'sign_upload_failed', message: se.message.slice(0, 200) })); return fail('Não foi possível guardar o documento assinado. Tente de novo.', 500); }
      const { data: md, error: de } = await db.from('soc_member_documents').insert({
        org_id: org, member_id: m.id, kind: 'aditivo_assinado', title: `Atualização do plano — assinada eletronicamente (${doc.version})`,
        path, sha256: signedSha, size_bytes: signed.length, mime: 'application/pdf',
      }).select('id').single();
      if (de || !md) { console.error(JSON.stringify({ event: 'sign_doc_failed', message: de?.message?.slice(0, 200) })); return fail('Não foi possível registrar o documento assinado. Tente de novo.', 500); }
      // 3) aceite com a trilha de evidências
      const { error: ae } = await db.from('soc_addendum_acceptances').insert({
        id: accId, org_id: org, member_id: m.id, addendum_id: ad.id, accepted_at: now.toISOString(), method: 'assinatura_digital',
        evidence: `Assinatura eletrônica no Portal do Associado — código ${code} — IP ${ip ?? '?'} — ${authMethod}`.slice(0, 500),
        document_id: (md as { id: string }).id, addendum_version: doc.version, addendum_sha256: doc.sha256,
        signature_code: code, sign_ip: ip, sign_user_agent: ua.slice(0, 400), sign_auth: (channel === 'email' ? 'senha+codigo_email' : 'senha+codigo_whatsapp'),
        accept_text: ACCEPT_TEXT, passport: m.titulo, presented_sha256: presented, signed_sha256: signedSha,
      });
      if (ae) { console.error(JSON.stringify({ event: 'sign_acceptance_failed', message: ae.message.slice(0, 200) })); return fail('Não foi possível registrar a assinatura. Tente de novo.', 500); }
      await db.from('soc_members').update({ addendum_status: 'aceito' }).eq('id', m.id);
      await event(db, org, m.id, 'aditivo_assinado', true, ip, null, { versao: doc.version, codigo: code });
      await db.from('soc_events').insert({ org_id: org, member_id: m.id, kind: 'observacao', actor: null,
        meta: { texto: `Associado assinou eletronicamente a atualização do plano (${doc.version}) no portal — código ${code}. Dados do cadastro atualizados.` } }).then(() => null, () => null);
      // 4) cópia para o associado (aviso por e-mail; o PDF fica em Documentos, sem anexo)
      if (EMAIL_RE.test(v.email)) {
        const mail = brandMail({ orgName: site.org.name, logoUrl: site.org.logo_url, title: 'Atualização do plano assinada',
          paragraphs: [`Olá, ${firstName(m.holder_name)}!`, `Sua assinatura eletrônica da atualização do plano foi registrada em ${signedAtAcre} (horário do Acre).`,
            `Código de autenticação: **${code}**.`, 'A cópia do documento assinado está no Portal do Associado, em Documentos.'] });
        await sendSystemMail(org, { to: v.email, subject: `Atualização do plano assinada — ${site.org.name}`, html: mail.html, text: mail.text }).catch(() => null);
      }
      return jsonResponse({ ok: true, acceptance: { id: accId, code, accepted_at: now.toISOString(), ip } });
    }

    // Trava do portal (05/12/2026, Gabriel): AMAI INFINITY com a atualização do plano sem assinatura só pode assinar ou sair — o resto
    // (parcelas, documentos, QR de entrada, pessoas, visitas, estacionamento…) é recusado aqui também, não só escondido na tela.
    // Trocar de passaporte continua liberado (a família pode ter outro passaporte já em dia). Modo equipe não é travado.
    if (!m.staff && !['passports', 'switch_passport'].includes(action)) {
      const adLock = await infinityAddendum(db, m);
      if (adLock && !adLock.accepted) return fail('Para usar o Portal do Associado, assine a atualização do plano. Dúvidas? Fale com a Central de Atendimento.', 423);
    }

    if (action === 'payments') {
      const { data: inst } = await db.from('soc_installments').select('id, number, label, due_date, amount_cents, status, paid_at').eq('member_id', m.id).order('number');
      const { data: ch } = await db.from('soc_charges').select('installment_id, billing_type, status, invoice_url, bank_slip_url, pix_payload, due_date').eq('member_id', m.id).in('status', ['open', 'pending']);
      const byInst = new Map(((ch ?? []) as Array<Record<string, unknown>>).map((c) => [c.installment_id as string, c]));
      return jsonResponse({ ok: true, today: dayInAcre(), installments: ((inst ?? []) as Array<Record<string, unknown>>).map((i) => ({ ...i, charge: byInst.get(i.id as string) ?? null })) });
    }

    if (action === 'pay') {
      const id = String(body.installment_id ?? '');
      // Só Pix pelo portal (boleto tem taxa). Boleto já emitido antes continua aparecendo para abrir.
      const type = body.billing_type === undefined || body.billing_type === 'PIX' ? 'PIX' : null;
      if (!UUID_RE.test(id) || !type) return fail('Pelo portal o pagamento é só por Pix.');
      const charge = await payInstallment(db, m, id, type);
      await event(db, org, m.id, 'cobranca_gerada', true, ip, null, { forma: type });
      return jsonResponse({ ok: true, charge });
    }

    if (action === 'docs') {
      // Prime: contrato (preenchido) + regimento + política. AMAI 10 e Infinity (contrato físico): só regimento + política.
      // O aditivo do Infinity NÃO fica aqui: aparece 1x como pop-up de aceite e some. Nada se baixa nem se imprime.
      const out: Array<{ kind: string; title: string; description: string }> = [];
      const fam = await planFamily(db, m);
      if (fam === 'prime' && m.plan_id) {
        const { data: tpl } = await db.from('soc_doc_templates').select('id').eq('plan_id', m.plan_id).eq('kind', 'contrato').eq('status', 'vigente').is('addendum_id', null).limit(1);
        if ((tpl ?? []).length) out.push({ kind: 'contrato', title: 'Contrato', description: 'Visualize as cláusulas, obrigações e condições contratuais.' });
      }
      const pub = await publishedDocs(db, org);
      if (pub.regimento) out.push({ kind: 'regimento', title: 'Regimento Interno', description: 'Conheça as normas e orientações internas do parque.' });
      const { count: pol } = await db.from('soc_official_docs').select('key', { count: 'exact', head: true }).eq('org_id', org).eq('key', 'politica');
      if (pol || pub.privacidade) out.push({ kind: 'privacidade', title: 'Política de Privacidade', description: 'Conheça como tratamos seus dados (LGPD).' });
      // atualização do plano: a via assinada (com o relatório de evidências) ou, para quem não aderiu, a opção de aderir
      const { data: sig } = await db.from('soc_addendum_acceptances').select('id').eq('member_id', m.id).is('revoked_at', null).not('document_id', 'is', null).limit(1);
      if ((sig ?? []).length) out.unshift({ kind: 'aditivo', title: 'Atualização do plano (assinada)', description: 'Cópia do documento assinado eletronicamente, com o relatório de evidências.' });
      else if (!m.staff) {
        const ad = await infinityAddendum(db, m);
        if (ad && !ad.accepted) out.unshift({ kind: 'atualizacao', title: 'Atualização do plano', description: 'Você ainda não aderiu. Pode conferir e assinar quando quiser.' });
      }
      return jsonResponse({ ok: true, docs: out, site_slug: site.s.public_slug });
    }

    if (action === 'doc_url') {
      const kind = String(body.kind ?? '');
      if (kind === 'privacidade') {
        // o PDF oficial do jurídico, igual ao documento (sem baixar)
        const doc = await officialPdf(db, org, 'politica');
        if (doc) { await event(db, org, m.id, 'documento_aberto', true, ip, null, { kind }); return jsonResponse({ ok: true, title: doc.title, pdf: doc.pdf }); }
      }
      if (kind === 'aditivo') {
        const d = await signedAddendum(db, m);
        if (!d) return fail('Documento assinado não encontrado. Fale com a Central de Atendimento.', 404);
        await event(db, org, m.id, 'documento_aberto', true, ip, null, { kind });
        return jsonResponse({ ok: true, title: d.title, pdf: d.pdf });
      }
      if (kind === 'regimento' || kind === 'privacidade') {
        const pub = await publishedDocs(db, org);
        const d = pub[kind];
        if (!d) return fail('Documento não encontrado.', 404);
        await event(db, org, m.id, 'documento_aberto', true, ip, null, { kind });
        return jsonResponse({ ok: true, doc: d });
      }
      // só o Prime tem contrato no portal; o aditivo é pelo pop-up de aceite
      if (kind !== 'contrato' || !m.plan_id || (await planFamily(db, m)) !== 'prime') return fail('Documento não encontrado.', 404);
      if (kind === 'contrato') {
        const { data: pdf } = await db.from('soc_plan_documents').select('id').eq('plan_id', m.plan_id).eq('kind', 'contrato').is('deleted_at', null).limit(1);
        if (!(pdf ?? []).length) {
          const c = await contractData(db, m);
          if (!c) return fail('Documento não encontrado.', 404);
          await event(db, org, m.id, 'documento_aberto', true, ip, null, { kind });
          return jsonResponse({ ok: true, contract: c });
        }
      }
      const { data } = await db.from('soc_plan_documents').select('path, title').eq('plan_id', m.plan_id).eq('kind', kind).is('deleted_at', null).order('uploaded_at', { ascending: false }).limit(1).maybeSingle();
      const d = data as { path: string; title: string } | null;
      if (!d) return fail('Documento não encontrado.', 404);
      const { data: signed } = await db.storage.from(BUCKET).createSignedUrl(d.path, 600);
      if (!signed?.signedUrl) return fail('Não foi possível abrir o documento agora.', 502);
      await event(db, org, m.id, 'documento_aberto', true, ip, null, { kind });
      return jsonResponse({ ok: true, url: signed.signedUrl, title: d.title });
    }

    // QR de entrada na catraca (teste; Portal do associado → "Entrada por QR Code"). Desligado = nada aparece.
    // Mesma regra da catraca: contrato vigente, em dia e — com agendamento — só no dia da visita de cada pessoa.
    if (action === 'entry_qr' || action === 'entry_qr_issue') {
      // QR de entrada do sócio = USO ÚNICO: só existe depois de "Gerar", só no dia da visita, cai no 1º uso (soc_gate_qr_issue / _used)
      const { data: st } = await db.from('site_settings').select('gate_qr_enabled').eq('org_id', org).maybeSingle();
      if (!(st as { gate_qr_enabled?: boolean } | null)?.gate_qr_enabled) return jsonResponse({ ok: true, enabled: false, people: [] });
      const list = await people(db, m);
      if (action === 'entry_qr_issue') {
        const pid = String(body.person ?? '');
        const p = list.find((x) => x.id === pid);
        if (!p) return fail('Escolha a pessoa.');
        const { data: q, error: qe } = await db.rpc('soc_gate_qr_issue', { p_member: m.id, p_dependent: p.id === 'titular' ? null : p.id });
        if (qe) return fail(qe.message.replace(/^.*?ERROR:\s*/, '').slice(0, 200));
        await event(db, org, m.id, 'qr_entrada_gerado', true, ip, null, { pessoa: p.id });
        const r = q as { qr: string; expires_at: string };
        return jsonResponse({ ok: true, qr: r.qr, expires_at: r.expires_at });
      }
      const today = dayInAcre();
      const { data: want } = await db.rpc('_soc_gate_desired', { p_org: org });
      const rows = ((want ?? []) as Array<{ member_id: string; dependent_id: string | null; begin_at: number; qr_value: string | null }>).filter((w) => w.member_id === m.id);
      const { data: ids } = await db.from('soc_gate_ids').select('dependent_id, qr_expires_at, qr_used_at').eq('member_id', m.id);
      const idRows = (ids ?? []) as Array<{ dependent_id: string | null; qr_expires_at: string | null; qr_used_at: string | null }>;
      // quem já passou na catraca hoje (rosto ou QR) não gera outro QR — 1 entrada por pessoa por dia
      const dayStart = new Date(`${today}T05:00:00Z`).toISOString();
      const { data: pas } = await db.from('soc_gate_passages').select('dependent_id').eq('member_id', m.id).eq('event', 7).gte('passed_at', dayStart);
      const entered = new Set(((pas ?? []) as Array<{ dependent_id: string | null }>).map((x) => x.dependent_id ?? 'titular'));
      const out = [];
      for (const p of list) {
        const dep = p.id === 'titular' ? null : p.id;
        const w = rows.find((x) => (x.dependent_id ?? null) === dep);
        const gi = idRows.find((x) => (x.dependent_id ?? null) === dep);
        let when = 'blocked';
        if (w) when = w.begin_at === 0 ? 'free' : w.begin_at === 946684800 ? 'no_visit' : new Date(w.begin_at * 1000).toISOString().slice(0, 10);
        const usedToday = entered.has(dep ?? 'titular') || (!!gi?.qr_used_at && new Date(Date.parse(gi.qr_used_at) - 5 * 3600e3).toISOString().slice(0, 10) === today);
        out.push({ id: p.id, name: p.name, when, can_issue: (when === 'free' || when === today) && !usedToday, qr: usedToday ? null : w?.qr_value ?? null,
          expires_at: w?.qr_value ? gi?.qr_expires_at ?? null : null, used_today: usedToday });
      }
      await event(db, org, m.id, 'qr_entrada_aberto', true, ip);
      return jsonResponse({ ok: true, enabled: true, today, people: out });
    }

    if (action === 'people') {
      const list = await people(db, m);
      const { data: ph } = await db.from('soc_face_photos').select('id, dependent_id, path, status, reject_reason, created_at').eq('member_id', m.id).neq('status', 'substituida').order('created_at', { ascending: false });
      const photos = (ph ?? []) as Array<{ id: string; dependent_id: string | null; path: string; status: string; reject_reason: string | null }>;
      const out = [];
      for (const p of list) {
        const mine = photos.filter((f) => (f.dependent_id ?? 'titular') === p.id);
        const latest = mine[0] ?? null;
        let url: string | null = null;
        if (latest) { const { data: s } = await db.storage.from(BUCKET).createSignedUrl(latest.path, 600); url = s?.signedUrl ?? null; }
        out.push({ ...p, photo: latest ? { status: latest.status, reject_reason: latest.reject_reason, url } : null });
      }
      return jsonResponse({ ok: true, people: out, plan_people: m.people_count });
    }

    if (action === 'upload_photo') {
      const person = String(body.person ?? '');
      const list = await people(db, m);
      if (!list.some((p) => p.id === person)) return fail('Integrante não encontrado.', 404);
      // foto já valendo: o associado não troca sozinho (Gabriel, 03/12/2026) — a equipe limpa e libera, ou troca no modo equipe
      if (!m.staff) {
        let qa = db.from('soc_face_photos').select('id', { count: 'exact', head: true }).eq('member_id', m.id).eq('status', 'aprovada');
        qa = person === 'titular' ? qa.is('dependent_id', null) : qa.eq('dependent_id', person);
        const { count: has } = await qa;
        if ((has ?? 0) > 0) return fail('A foto deste integrante já está cadastrada. Para trocar, fale com o parque.');
      }
      const raw = String(body.image ?? '').replace(/^data:image\/[a-z]+;base64,/, '');
      let bytes: Uint8Array;
      try { bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)); } catch { return fail('Imagem inválida.'); }
      const mime = sniffImage(bytes);
      if (await countEvents(db, 'ip', ip, ['foto_enviada', 'foto_recusada'], 60, false) >= 20) return fail('Muitas fotos seguidas. Espere um pouco.', 429);
      if (!mime) { await event(db, org, m.id, 'foto_recusada', false, ip, null, { motivo: 'nao_e_imagem' }); return fail('Envie uma foto (JPG ou PNG).'); }
      if (bytes.length > 2_000_000) return fail('Foto grande demais (máximo 2 MB).');
      // a foto é REFEITA do zero (só os pixels): script/arquivo escondido dentro dela não sobrevive
      let clean: Uint8Array;
      try { clean = reencodeImage(bytes, mime, 1600, 85); } catch (e) {
        await event(db, org, m.id, 'foto_recusada', false, ip, null, { motivo: e instanceof ImageRejected ? e.message : 'falha' });
        return fail(e instanceof ImageRejected ? e.message : 'Não foi possível ler a foto. Envie outra (JPG ou PNG).');
      }
      const path = `${org}/socios/${m.id}/rosto/${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await db.storage.from(BUCKET).upload(path, clean, { contentType: 'image/jpeg', upsert: false });
      if (upErr) return fail('Não foi possível guardar a foto. Tente de novo.', 502);
      const dep = person === 'titular' ? null : person;
      // vale na hora (Gabriel, 03/12/2026): a imagem já foi refeita do zero aqui; a equipe ainda pode recusar depois
      let q = db.from('soc_face_photos').update({ status: 'substituida' }).eq('member_id', m.id).in('status', ['enviada', 'aprovada']);
      q = dep ? q.eq('dependent_id', dep) : q.is('dependent_id', null);
      await q;
      await db.from('soc_face_photos').insert({ org_id: org, member_id: m.id, dependent_id: dep, path, status: 'aprovada', reviewed_at: new Date().toISOString() });
      // sem foto antes → "Pendente" (foto recebida, falta cadastrar na catraca)
      if (!dep) await db.from('soc_members').update({ facial_status: 'pendente' }).eq('id', m.id).eq('facial_status', 'nao_cadastrado');
      await event(db, org, m.id, 'foto_enviada', true, ip);
      return jsonResponse({ ok: true });
    }

    // Plano comprado para N pessoas: o próprio associado inclui quem falta (nome, parentesco, nascimento; CPF opcional).
    // Trocar/retirar continua só pelo atendimento. O banco ainda confere o limite de pagantes do plano (_soc_dep_rules).
    // modo equipe: limpar a foto de um integrante (libera o associado para mandar outra)
    if (action === 'clear_photo') {
      if (!m.staff) return fail('Só a equipe do parque limpa a foto.', 403);
      const person = String(body.person ?? '');
      const list = await people(db, m);
      if (!list.some((p) => p.id === person)) return fail('Integrante não encontrado.', 404);
      let q = db.from('soc_face_photos').update({ status: 'substituida' }).eq('member_id', m.id).in('status', ['enviada', 'aprovada']);
      q = person === 'titular' ? q.is('dependent_id', null) : q.eq('dependent_id', person);
      await q;
      await db.from('soc_events').insert({ org_id: org, member_id: m.id, kind: 'observacao', actor: m.staff,
        meta: { texto: `Foto do rosto (${person === 'titular' ? 'titular' : 'dependente'}) limpa pela equipe no portal — o associado pode mandar outra.` } }).then(() => null, () => null);
      return jsonResponse({ ok: true });
    }

    // passaportes do mesmo CPF (para trocar sem sair do portal)
    if (action === 'passports') {
      const list = await memberList(db, org, digits(m.holder_cpf));
      const planIds = [...new Set(list.map((x) => x.plan_id).filter(Boolean))] as string[];
      const { data: pl } = planIds.length ? await db.from('soc_plans').select('id, name').in('id', planIds) : { data: [] };
      const names = new Map(((pl ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x.name]));
      return jsonResponse({ ok: true, current: m.id, passports: list.map((x) => ({ id: x.id, titulo: x.titulo, plan: x.plan_id ? names.get(x.plan_id) ?? null : null, people: x.people_count })) });
    }
    if (action === 'switch_passport') {
      const target = String(body.member_id ?? '');
      if (!UUID_RE.test(target) || target === m.id) return fail('Passaporte não encontrado.', 404);
      const list = await memberList(db, org, digits(m.holder_cpf));
      if (!list.some((x) => x.id === target)) return fail('Passaporte não encontrado.', 404);
      const tok = b64url(randomBytes(32));
      const oldHash = await sha256hex(String(body.token ?? ''));
      const { data: cur } = await db.from('portal_sessions').select('expires_at, ip, user_agent, staff_user_id').eq('token_hash', oldHash).maybeSingle();
      const c = cur as { expires_at: string; ip: string | null; user_agent: string | null; staff_user_id: string | null } | null;
      if (!c) return fail('Sua sessão terminou. Entre de novo.', 401);
      // mesma validade da sessão atual (não estica o tempo) e a mesma marca de equipe, se houver
      await db.from('portal_sessions').insert({ org_id: org, member_id: target, token_hash: await sha256hex(tok), ip, user_agent: (c.user_agent ?? ua).slice(0, 300),
        expires_at: c.expires_at, staff_user_id: c.staff_user_id });
      await db.from('portal_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', oldHash);
      await event(db, org, target, 'passaporte_trocado', true, ip, null, { de: m.titulo });
      return jsonResponse({ ok: true, token: tok });
    }

    if (action === 'add_person') {
      const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
      const rel = String(body.relationship ?? '');
      const birth = String(body.birth_date ?? '');
      const cpf = digits(String(body.cpf ?? ''));
      if (name.length < 5 || name.length > 120 || !name.includes(' ') || /[0-9<>{}]/.test(name)) return fail('Informe o nome completo.');
      if (!['conjuge', 'filho', 'pai', 'mae', 'sogro', 'sogra', 'outro'].includes(rel)) return fail('Escolha o parentesco.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || birth > dayInAcre() || birth < '1900-01-01') return fail('Informe a data de nascimento.');
      if (cpf && (cpf.length !== 11 || cpf === digits(m.holder_cpf))) return fail('CPF inválido.');
      const list = await people(db, m);
      const max = Math.max(1, m.people_count ?? 1);
      if (list.length >= max) return fail(`Seu plano é para ${max} ${max === 1 ? 'pessoa' : 'pessoas'} e todos já estão cadastrados. Para trocar alguém, fale com o parque.`);
      if (list.some((p) => p.name === name)) return fail('Essa pessoa já está cadastrada.');
      if (await countEvents(db, 'ip', ip, ['integrante_incluido'], 60, false) >= 10) return fail('Muitas inclusões seguidas. Espere um pouco.', 429);
      const { error: insErr } = await db.from('soc_dependents').insert({ org_id: org, member_id: m.id, name, relationship: rel, birth_date: birth, cpf: cpf || null });
      if (insErr) {
        const msg = insErr.message ?? '';
        return fail(/Limite do plano/.test(msg) ? msg.replace(/^.*?(Limite do plano)/, '$1') : 'Não foi possível incluir agora. Fale com a Central de Atendimento.');
      }
      await event(db, org, m.id, 'integrante_incluido', true, ip);
      await db.from('soc_events').insert({ org_id: org, member_id: m.id, kind: 'observacao', actor: null,
        meta: { texto: `Integrante incluído pelo próprio associado no portal: ${name} (${rel}).` } }).then(() => null, () => null);
      return jsonResponse({ ok: true });
    }

    if (action === 'visits') {
      const { data } = await db.from('soc_visits').select('id, visit_date, people, people_count, status, created_at, reschedule_to, reschedule_fee_cents, reschedule_pix, rescheduled_from').eq('member_id', m.id).order('visit_date', { ascending: false }).limit(60);
      const { data: fee } = await db.from('site_settings').select('visit_reschedule_fee_cents').eq('org_id', org).maybeSingle();
      // calendário do portal (04/12/2026): dias lotados (só a lista de datas; a lotação em números não sai daqui)
      const fullDays: string[] = [];
      if (site.s.visit_daily_capacity) {
        const { data: occ } = await db.from('soc_visits').select('visit_date, people_count').eq('org_id', org).eq('status', 'agendada')
          .gte('visit_date', dayInAcre()).lte('visit_date', dayInAcre(site.s.visit_days_ahead)).limit(20000);
        const per = new Map<string, number>();
        for (const v of (occ ?? []) as Array<{ visit_date: string; people_count: number }>) per.set(v.visit_date, (per.get(v.visit_date) ?? 0) + (v.people_count ?? 0));
        for (const [day, used] of per) if (used >= site.s.visit_daily_capacity) fullDays.push(day);
      }
      return jsonResponse({ ok: true, visits: data ?? [], today: dayInAcre(), rules: { enabled: site.s.visit_enabled, days_ahead: site.s.visit_days_ahead, closed_weekdays: site.s.visit_closed_weekdays,
        reschedule_fee_cents: (fee as { visit_reschedule_fee_cents: number | null } | null)?.visit_reschedule_fee_cents ?? 0, full_days: fullDays.sort() }, people: await people(db, m) });
    }

    if (action === 'book_visit') {
      if (!site.s.visit_enabled) return fail('O agendamento pelo portal está fechado no momento.');
      const date = String(body.date ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Escolha a data.');
      const today = dayInAcre();
      if (date < today) return fail('Escolha hoje ou uma data futura.');
      if (date > dayInAcre(site.s.visit_days_ahead)) return fail(`Dá para agendar até ${site.s.visit_days_ahead} dias para frente.`);
      const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
      if ((site.s.visit_closed_weekdays ?? []).includes(wd)) return fail('O parque não abre nesse dia da semana. Escolha outra data.');
      const ids = Array.isArray(body.people) ? (body.people as unknown[]).map(String) : [];
      const list = await people(db, m);
      const chosen = list.filter((p) => ids.includes(p.id));
      if (!chosen.length) return fail('Marque quem vai na visita.');
      // UM agendamento por vez (Gabriel, 03/12/2026): com visita marcada (hoje ou à frente) não marca outra; quem veio hoje
      // só marca a próxima a partir de amanhã. Até `visit_days_ahead` dias à frente.
      const { data: open } = await db.from('soc_visits').select('visit_date').eq('member_id', m.id).eq('status', 'agendada').gte('visit_date', today).order('visit_date').limit(1);
      const nxt = ((open ?? []) as Array<{ visit_date: string }>)[0];
      if (nxt) return fail(`Você já tem uma visita agendada para ${nxt.visit_date.split('-').reverse().join('/')}. É um agendamento por vez: cancele essa ou espere a visita para marcar a próxima.`);
      const { count: cameToday } = await db.from('soc_visits').select('id', { count: 'exact', head: true }).eq('member_id', m.id).eq('status', 'compareceu').eq('visit_date', today);
      if ((cameToday ?? 0) > 0) return fail('Você já veio ao parque hoje. A próxima visita pode ser agendada a partir de amanhã.');
      if (site.s.visit_daily_capacity) {
        const { data: day } = await db.from('soc_visits').select('people_count').eq('org_id', org).eq('visit_date', date).eq('status', 'agendada');
        const used = ((day ?? []) as Array<{ people_count: number }>).reduce((a, v) => a + v.people_count, 0);
        if (used + chosen.length > site.s.visit_daily_capacity) return fail('Não há mais vagas nesse dia. Escolha outra data.');
      }
      const { error } = await db.from('soc_visits').insert({ org_id: org, member_id: m.id, visit_date: date, people: chosen.map((p) => ({ id: p.id, name: p.name, kind: p.kind })), people_count: chosen.length });
      if (error) return fail(/soc_visits_one_per_day/.test(error.message) ? 'Você já tem visita agendada nesse dia.' : 'Não foi possível agendar. Tente de novo.');
      await event(db, org, m.id, 'visita_agendada', true, ip, null, { date, pessoas: chosen.length });
      return jsonResponse({ ok: true });
    }

    // reagendar: troca a data da visita marcada (com taxa = Pix; a data nova só vale quando o Pix cai)
    if (action === 'reschedule_visit') {
      if (!site.s.visit_enabled) return fail('O agendamento pelo portal está fechado no momento.');
      const id = String(body.id ?? ''); const date = String(body.date ?? '');
      if (!UUID_RE.test(id)) return fail('Agendamento não encontrado.', 404);
      const today = dayInAcre();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return fail('Escolha hoje ou uma data futura.');
      if (date > dayInAcre(site.s.visit_days_ahead)) return fail(`Dá para agendar até ${site.s.visit_days_ahead} dias para frente.`);
      if ((site.s.visit_closed_weekdays ?? []).includes(new Date(`${date}T12:00:00Z`).getUTCDay())) return fail('O parque não abre nesse dia da semana. Escolha outra data.');
      const { data: vd } = await db.from('soc_visits').select('id, visit_date, people_count, status').eq('id', id).eq('member_id', m.id).maybeSingle();
      const v = vd as { id: string; visit_date: string; people_count: number; status: string } | null;
      if (!v || v.status !== 'agendada' || v.visit_date < today) return fail('Esta visita não pode mais ser reagendada.');
      if (date === v.visit_date) return fail('Escolha uma data diferente da atual.');
      if (site.s.visit_daily_capacity) {
        const { data: day } = await db.from('soc_visits').select('people_count').eq('org_id', org).eq('visit_date', date).eq('status', 'agendada');
        const used = ((day ?? []) as Array<{ people_count: number }>).reduce((a, x) => a + x.people_count, 0);
        if (used + v.people_count > site.s.visit_daily_capacity) return fail('Não há mais vagas nesse dia. Escolha outra data.');
      }
      const { data: fs } = await db.from('site_settings').select('visit_reschedule_fee_cents').eq('org_id', org).maybeSingle();
      const fee = (fs as { visit_reschedule_fee_cents: number | null } | null)?.visit_reschedule_fee_cents ?? 0;
      if (!fee) {
        await db.from('soc_visits').update({ reschedule_to: date, reschedule_fee_cents: 0 }).eq('id', v.id);
        const { error } = await db.rpc('visit_reschedule_apply', { p_visit: v.id, p_value_cents: 0 });
        if (error) return fail(/soc_visits_one_per_day/.test(error.message) ? 'Você já tem visita nesse dia.' : 'Não foi possível reagendar. Tente de novo.');
        await event(db, org, m.id, 'visita_reagendada', true, ip, null, { de: v.visit_date, para: date });
        return jsonResponse({ ok: true, done: true });
      }
      if (fee < 500) return fail('O banco só gera Pix a partir de R$ 5,00. Fale com a Central de Atendimento.');
      const ctx = await loadAsaas(org);
      const customer = await asaasCustomer(db, ctx, m);
      const pay = await asaasFetch(ctx, '/payments', { method: 'POST', body: JSON.stringify({
        customer, billingType: 'PIX', value: centsToAsaas(fee), dueDate: asaasDue(today), externalReference: `resch:${v.id}`,
        description: `AMAI PARK — Reagendamento da visita de ${v.visit_date.split('-').reverse().join('/')} para ${date.split('-').reverse().join('/')}`,
      }) });
      let pix: string | null = null;
      try { const qr = await asaasFetch(ctx, `/payments/${pay.id}/pixQrCode`); pix = typeof qr.payload === 'string' ? qr.payload : null; } catch { /* fatura mostra o Pix */ }
      await db.from('soc_visits').update({ reschedule_to: date, reschedule_fee_cents: fee, reschedule_payment_id: String(pay.id), reschedule_pix: pix }).eq('id', v.id);
      await event(db, org, m.id, 'visita_reagendamento_pedido', true, ip, null, { de: v.visit_date, para: date, taxa: fee });
      return jsonResponse({ ok: true, done: false, pix_payload: pix, invoice_url: (pay.invoiceUrl as string) ?? null, fee_cents: fee });
    }

    if (action === 'cancel_visit') {
      const id = String(body.id ?? '');
      if (!UUID_RE.test(id)) return fail('Agendamento não encontrado.', 404);
      const { data } = await db.from('soc_visits').update({ status: 'cancelada', updated_at: new Date().toISOString() })
        .eq('id', id).eq('member_id', m.id).eq('status', 'agendada').gte('visit_date', dayInAcre()).select('id');
      if (!data?.length) return fail('Este agendamento não pode mais ser cancelado.');
      await event(db, org, m.id, 'visita_cancelada', true, ip);
      return jsonResponse({ ok: true });
    }

    // ---------------------------------------------------------- estacionamento PAGO (03/12/2026)
    // Escolhe o dia → Pix do ASAAS (park:<ticket>) → pago, o QR (15 dígitos) vale UMA entrada naquele dia (leitor Control iD).
    // Preço fixo do CRM com desconto pela família do passaporte (ex.: Infinity 50%).
    if (action === 'parking' || action === 'parking_buy') {
      if (!site.s.parking_enabled) return fail('O estacionamento pelo portal ainda não está liberado.');
      const { data: ps } = await db.from('site_settings').select('parking_price_cents, parking_discounts, parking_days_ahead').eq('org_id', org).maybeSingle();
      const cfg = ps as { parking_price_cents: number | null; parking_discounts: Record<string, number> | null; parking_days_ahead: number } | null;
      const { data: plan } = m.plan_id ? await db.from('soc_plans').select('family').eq('id', m.plan_id).maybeSingle() : { data: null };
      const family = (plan as { family?: string } | null)?.family ?? '';
      const pct = Math.min(100, Math.max(0, Number((cfg?.parking_discounts ?? {})[family] ?? 0)));
      const price = cfg?.parking_price_cents ?? null;
      const amount = price == null ? null : Math.round(price * (100 - pct) / 100);
      const today = dayInAcre();
      const ahead = cfg?.parking_days_ahead ?? 30;
      if (action === 'parking_buy') {
        if (price == null) return fail('O valor do estacionamento ainda não foi definido pelo parque.');
        const date = String(body.date ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return fail('Escolha hoje ou uma data futura.');
        if (date > dayInAcre(ahead)) return fail(`Dá para comprar até ${ahead} dias para frente.`);
        // já tem um Pix em aberto para o mesmo dia: devolve o mesmo
        const { data: openT } = await db.from('soc_parking_tickets').select('id').eq('member_id', m.id).eq('visit_date', date).eq('status', 'aguardando').limit(1);
        if (!(openT ?? []).length) {
          const { count: n } = await db.from('soc_parking_tickets').select('id', { count: 'exact', head: true }).eq('member_id', m.id).eq('visit_date', date).in('status', ['aguardando', 'pago']);
          if ((n ?? 0) >= 3) return fail('Você já tem 3 entradas para esse dia.');
          if (amount! > 0 && amount! < 500) return fail('O banco só gera Pix a partir de R$ 5,00. Fale com a Central de Atendimento.');
          let code = '';
          for (let k = 0; k < 5 && !code; k++) {
            const r = new Uint32Array(2); crypto.getRandomValues(r);
            const c = String(1 + (r[0] % 9)) + String((BigInt(r[0]) << 32n | BigInt(r[1])) % 100000000000000n).padStart(14, '0');
            const { count: dup } = await db.from('soc_parking_tickets').select('id', { count: 'exact', head: true }).eq('code', c);
            if (!dup) code = c;
          }
          if (!code) return fail('Não foi possível gerar agora. Tente de novo.', 500);
          const { data: t, error: te } = await db.from('soc_parking_tickets').insert({ org_id: org, member_id: m.id, visit_date: date, code, price_cents: price, discount_pct: pct, amount_cents: amount,
            status: amount === 0 ? 'pago' : 'aguardando', paid_at: amount === 0 ? new Date().toISOString() : null }).select('id').single();
          if (te || !t) return fail('Não foi possível gerar agora. Tente de novo.', 500);
          const tid = (t as { id: string }).id;
          if (amount! > 0) {
            try {
              const ctx = await loadAsaas(org);
              const customer = await asaasCustomer(db, ctx, m);
              const pay = await asaasFetch(ctx, '/payments', { method: 'POST', body: JSON.stringify({
                customer, billingType: 'PIX', value: centsToAsaas(amount!), dueDate: asaasDue(today),
                description: `AMAI PARK — Estacionamento ${date.split('-').reverse().join('/')}${m.titulo ? ` (passaporte ${m.titulo})` : ''}`, externalReference: `park:${tid}`,
              }) });
              let pix: string | null = null;
              try { const qr = await asaasFetch(ctx, `/payments/${pay.id}/pixQrCode`); pix = typeof qr.payload === 'string' ? qr.payload : null; } catch { /* a fatura mostra o Pix */ }
              await db.from('soc_parking_tickets').update({ asaas_payment_id: String(pay.id), pix_payload: pix, invoice_url: (pay.invoiceUrl as string) ?? null }).eq('id', tid);
            } catch (e) {
              await db.from('soc_parking_tickets').update({ status: 'cancelado' }).eq('id', tid);
              throw e;
            }
          }
          await event(db, org, m.id, 'estacionamento_comprado', true, ip, null, { date, valor: amount });
        }
      }
      const { data: tk } = await db.from('soc_parking_tickets').select('id, visit_date, status, code, amount_cents, pix_payload, invoice_url, used_at')
        .eq('member_id', m.id).gte('visit_date', dayInAcre(-30)).neq('status', 'cancelado').order('visit_date', { ascending: false }).limit(20);
      const tickets = ((tk ?? []) as Array<Record<string, unknown>>).map((t) => ({
        id: t.id, visit_date: t.visit_date, status: t.status, amount_cents: t.amount_cents, used_at: t.used_at,
        // o código (QR) só depois de pago; o Pix só enquanto aguarda
        code: t.status === 'pago' || t.status === 'usado' ? t.code : null,
        pix_payload: t.status === 'aguardando' ? t.pix_payload : null, invoice_url: t.status === 'aguardando' ? t.invoice_url : null,
      }));
      return jsonResponse({ ok: true, today, days_ahead: ahead, price_cents: price, discount_pct: pct, amount_cents: amount, tickets, titulo: m.titulo, name: m.holder_name });
    }

    return fail('Ação desconhecida.');
  } catch (err) {
    if (err instanceof PortalError) return fail(err.message, err.status);
    if (err instanceof AsaasError) {
      if (/menor que R\$ ?5/i.test(err.message)) return fail('O banco só gera Pix a partir de R$ 5,00. Fale com a Central de Atendimento para pagar esta parcela.', 400);
      return fail('Não foi possível gerar a cobrança agora. Tente de novo em alguns minutos.', 502);
    }
    console.error(JSON.stringify({ event: 'portal_error', action, message: err instanceof Error ? err.message.slice(0, 300) : String(err) }));
    return fail('Algo deu errado do nosso lado. Tente de novo em alguns minutos.', 500);
  }
});
