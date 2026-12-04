// Resolve the caller's identity from the Authorization header. We let
// Supabase's auth.getUser() do the JWT signature + expiry verification so we
// don't need to ship the JWT secret into the Edge Function.
//
// Multi-tenant: as claims que importam são `role`, `org_id` e
// `is_super_admin` (espelhadas pelo trigger handle_new_user). Edge Functions
// rodam com service_role e bypassam RLS, então TODO acesso a dados a partir de
// um caller precisa cross-checar o org_id da linha alvo contra caller.orgId.

import { getAdminClient, getAuthAdminClient } from './supabase-admin.ts';

export interface Caller {
  userId: string;
  email: string | null;
  role: 'admin' | 'operator' | null;
  orgId: string | null;
  isSuperAdmin: boolean;
  sessionId: string | null;
  ip: string | null;   // IP de quem chamou (1º do X-Forwarded-For — o Caddy troca o que vem de fora)
}

export function requestIp(req: Request): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().slice(0, 64) || null;
  return (req.headers.get('x-real-ip') ?? '').trim().slice(0, 64) || null;
}

// claim session_id do token (já validado pelo getUser) — 04/12/2026, login com código
export function tokenSessionId(token: string): string | null {
  try {
    const part = token.split('.')[1] ?? '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    const sid = (JSON.parse(json) as { session_id?: unknown }).session_id;
    return typeof sid === 'string' && /^[0-9a-f-]{36}$/i.test(sid) ? sid : null;
  } catch { return null; }
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export const MFA_PENDING = 'Confirme o código de acesso para continuar.';
export const NET_BLOCKED = 'O CRM só pode ser usado na rede do AMAI Park. Fale com o administrador.';

// Login com código (04/12/2026): sessão ainda não confirmada não usa nenhuma função (o banco já recusa tudo pelo RLS; aqui é o mesmo
// para as funções que usam o service role). A própria staff-mfa e o log-access passam com { allowMfaPending: true }.
export async function mfaSessionOk(c: Caller): Promise<boolean> {
  const { data, error } = await getAdminClient().rpc('_mfa_session_ok', { p_user: c.userId, p_session: c.sessionId, p_org: c.orgId, p_super: c.isSuperAdmin });
  if (error) {
    if (/_mfa_session_ok|function|schema cache/i.test(error.message)) return true;   // banco ainda sem a migração 20261204120000
    throw new AuthError('Não foi possível conferir a sessão.', 500);
  }
  return data === true;
}

// Acesso por rede (04/12/2026): 'ok' | 'mfa' (falta o código) | 'rede' (fora da rede do parque, aparelho não liberado).
export async function staffAccessState(c: Caller): Promise<'ok' | 'mfa' | 'rede'> {
  const { data, error } = await getAdminClient().rpc('_staff_access_state', { p_user: c.userId, p_session: c.sessionId, p_org: c.orgId, p_super: c.isSuperAdmin, p_ip: c.ip });
  if (error) {
    if (/_staff_access_state|function|schema cache/i.test(error.message)) return (await mfaSessionOk(c)) ? 'ok' : 'mfa';   // banco sem a migração 20261204170000
    throw new AuthError('Não foi possível conferir a sessão.', 500);
  }
  return data === 'rede' ? 'rede' : data === 'mfa' ? 'mfa' : 'ok';
}

export async function requireCaller(req: Request, opts: { allowMfaPending?: boolean } = {}): Promise<Caller> {
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token) {
    throw new AuthError('Missing Authorization header');
  }

  const admin = getAuthAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) {
    throw new AuthError('Invalid token');
  }

  const appMeta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
  const role = typeof appMeta.role === 'string' ? appMeta.role : null;
  const orgId = typeof appMeta.org_id === 'string' && appMeta.org_id !== ''
    ? appMeta.org_id
    : null;

  const caller: Caller = {
    userId: data.user.id,
    email: data.user.email ?? null,
    role: (role as Caller['role']) ?? null,
    orgId,
    isSuperAdmin: appMeta.is_super_admin === true,
    sessionId: tokenSessionId(token),
    ip: requestIp(req),
  };
  if (!opts.allowMfaPending) {
    const st = await staffAccessState(caller);
    if (st === 'mfa') throw new AuthError(MFA_PENDING, 401);
    if (st === 'rede') throw new AuthError(NET_BLOCKED, 403);
  }
  return caller;
}

// Igual a requireCaller, mas exige org no token — o caso normal de qualquer
// função chamada por usuário logado. Sem org = sessão pré-migração (forçar
// re-login) ou token adulterado.
export async function requireOrgCaller(
  req: Request,
  opts: { allowMfaPending?: boolean } = {},
): Promise<Caller & { orgId: string }> {
  const caller = await requireCaller(req, opts);
  if (!caller.orgId) {
    throw new AuthError('Sessão sem organização. Faça login novamente.', 403);
  }
  return caller as Caller & { orgId: string };
}

export async function requireAdmin(req: Request): Promise<Caller & { orgId: string }> {
  const caller = await requireOrgCaller(req);
  if (caller.role !== 'admin') {
    throw new AuthError('Admin role required', 403);
  }
  return caller;
}

// ----------------------------------------------------------------------------
// Permissões (camada única — mesma regra do banco: perfil + ALLOW − DENY,
// whatsapp_hub.effective_permissions). Usuário inativo = nenhuma permissão.
// Se o banco ainda não tiver a camada (SQL da etapa 1 ausente), vale a regra
// antiga: admin pode tudo, operador pode o que já podia.
// ----------------------------------------------------------------------------
const LEGACY_OPERATOR_PERMS = new Set([
  'inbox.view', 'inbox.reply', 'inbox.start', 'inbox.transfer', 'inbox.close', 'inbox.archive', 'inbox.resume_ai',
  'contacts.view', 'contacts.create', 'contacts.edit', 'contacts.delete', 'contacts.export',
]);

export async function callerCan(caller: Caller & { orgId: string }, key: string): Promise<boolean> {
  if (caller.isSuperAdmin) return true;
  const { data, error } = await getAdminClient().rpc('user_has_perm', {
    p_user: caller.userId,
    p_org: caller.orgId,
    p_key: key,
  });
  if (error) {
    // Função ausente (SQL ainda não rodado): regra legada.
    if (/user_has_perm|function|schema cache/i.test(error.message)) {
      return caller.role === 'admin' || LEGACY_OPERATOR_PERMS.has(key);
    }
    throw new AuthError('Não foi possível verificar as permissões.', 500);
  }
  return data === true;
}

export async function requirePermission(req: Request, key: string): Promise<Caller & { orgId: string }> {
  const caller = await requireOrgCaller(req);
  if (!(await callerCan(caller, key))) {
    throw new AuthError('Seu perfil não tem permissão para esta ação.', 403);
  }
  return caller;
}

export async function requireSuperAdmin(req: Request): Promise<Caller> {
  const caller = await requireCaller(req);
  if (!caller.isSuperAdmin) {
    throw new AuthError('Super admin required', 403);
  }
  return caller;
}

// Gate para funções acionadas por pg_cron / triggers pg_net, que NÃO carregam
// um JWT de usuário — elas se autenticam com a service role key (seedada nas
// Vault entries `whatsapp_hub_service_role_key`).
//
// Aceita o token se ele bater com (a) o SUPABASE_SERVICE_ROLE_KEY injetado na
// função OU (b) o segredo da Vault usado pelo cron — validado server-side pela
// RPC verify_service_token. O fallback existe porque o valor da Vault (definido
// no setup) pode divergir do SUPABASE_SERVICE_ROLE_KEY injetado quando o projeto
// usa o novo formato de API keys; sem isso, todo invoke pg_net dá 403.
export async function requireServiceRole(req: Request): Promise<void> {
  const expected = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new AuthError('Forbidden', 403);
  if (expected && constantTimeEqual(token, expected)) return;
  try {
    const { data, error } = await getAdminClient().rpc('verify_service_token', { p_token: token });
    if (!error && data === true) return;
  } catch {
    // cai no throw abaixo
  }
  throw new AuthError('Forbidden', 403);
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}
