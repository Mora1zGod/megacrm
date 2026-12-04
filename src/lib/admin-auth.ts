// Admin gate compartilhado pelas Vercel API Routes (api/credentials,
// api/zernio-connect). Esses endpoints rodam com a service role, entao sem esse
// check qualquer um poderia ler/escrever o cofre de credenciais. O owner criado
// no /setup carrega app_metadata.role = 'admin' (espelhado no JWT).

import { createClient } from '@supabase/supabase-js';

export type AdminAuthResult =
  | { ok: true; userId: string; orgId: string; isSuperAdmin: boolean }
  | { ok: false; status: number; message: string };

export type SuperAdminAuthResult =
  | { ok: true; userId: string; orgId: string | null; homeOrgId: string | null }
  | { ok: false; status: number; message: string };

// Type guard explícito — em vez de contar com `!auth.ok` sozinho pra estreitar
// a union (a build de function da Vercel, isolada por arquivo, às vezes não
// preserva o narrowing corretamente entre arquivos). Com este helper, o
// TypeScript estreita de forma garantida mesmo checando cada api/*.ts sem o
// contexto completo do projeto.
export function isAuthFailure(
  auth: AdminAuthResult | SuperAdminAuthResult,
): auth is { ok: false; status: number; message: string } {
  return auth.ok === false;
}

// Login com código (04/12/2026): sessão ainda não confirmada não usa as rotas de servidor (o banco já recusa pelo RLS).
export function tokenSessionId(token: string): string | null {
  try {
    const sid = (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { session_id?: unknown }).session_id;
    return typeof sid === 'string' && /^[0-9a-f-]{36}$/i.test(sid) ? sid : null;
  } catch { return null; }
}
// IP do cliente que a Vercel viu (x-real-ip / x-forwarded-for — a Vercel troca o que vem de fora)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function clientIpOf(req: { headers?: Record<string, any> }): string | null {
  const h = req.headers ?? {};
  const one = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '');
  const ip = one(h['x-real-ip']).trim() || one(h['x-forwarded-for']).split(',')[0].trim();
  return ip ? ip.slice(0, 64) : null;
}

// Login com código + acesso por rede (04/12/2026): 'ok' só com código confirmado e IP da rede do parque (ou aparelho liberado)
export async function mfaSessionOk(token: string, userId: string, orgId: string | null, isSuper: boolean, ip: string | null = null): Promise<boolean> {
  const db = getSupabaseAdmin().schema('whatsapp_hub');
  const { data, error } = await db.rpc('_staff_access_state', { p_user: userId, p_session: tokenSessionId(token), p_org: orgId, p_super: isSuper, p_ip: ip });
  if (!error) return data === 'ok';
  if (!/_staff_access_state|function|schema cache/i.test(error.message)) return false;
  // banco sem a migração 20261204170000: só o código
  const r = await db.rpc('_mfa_session_ok', { p_user: userId, p_session: tokenSessionId(token), p_org: orgId, p_super: isSuper });
  if (r.error) return /_mfa_session_ok|function|schema cache/i.test(r.error.message);   // banco sem a migração = como antes
  return r.data === true;
}

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase core nao configurado.');
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function requireAdmin(
  authHeader: string | string[] | undefined,
  ip: string | null = null,
): Promise<AdminAuthResult> {
  const header = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, message: 'Sessao ausente.' };

  const { data, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !data?.user) {
    return { ok: false, status: 401, message: 'Sessao invalida ou expirada.' };
  }
  const meta = (data.user.app_metadata ?? {}) as {
    role?: string;
    org_id?: string;
    is_super_admin?: boolean;
  };
  if (meta.role !== 'admin') {
    return { ok: false, status: 403, message: 'Acesso restrito a administradores.' };
  }
  if (!meta.org_id) {
    return { ok: false, status: 403, message: 'Sessao sem organizacao. Faca login novamente.' };
  }
  if (!(await mfaSessionOk(token, data.user.id, meta.org_id, meta.is_super_admin === true, ip))) {
    return { ok: false, status: 401, message: 'Confirme o código de acesso para continuar (e use a rede do parque).' };
  }
  return {
    ok: true,
    userId: data.user.id,
    orgId: meta.org_id,
    isSuperAdmin: meta.is_super_admin === true,
  };
}

// Gate do console /admin: exige a claim is_super_admin no JWT.
export async function requireSuperAdmin(
  authHeader: string | string[] | undefined,
  ip: string | null = null,
): Promise<SuperAdminAuthResult> {
  const header = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, message: 'Sessao ausente.' };

  const { data, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !data?.user) {
    return { ok: false, status: 401, message: 'Sessao invalida ou expirada.' };
  }
  const meta = (data.user.app_metadata ?? {}) as {
    org_id?: string;
    home_org_id?: string;
    is_super_admin?: boolean;
  };
  if (meta.is_super_admin !== true) {
    return { ok: false, status: 403, message: 'Acesso restrito ao super admin.' };
  }
  if (!(await mfaSessionOk(token, data.user.id, meta.org_id ?? null, true, ip))) {
    return { ok: false, status: 401, message: 'Confirme o código de acesso para continuar (e use a rede do parque).' };
  }
  return {
    ok: true,
    userId: data.user.id,
    orgId: meta.org_id ?? null,
    homeOrgId: meta.home_org_id ?? null,
  };
}
