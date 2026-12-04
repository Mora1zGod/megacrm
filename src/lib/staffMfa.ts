// Login da equipe com código (04/12/2026) — conversa com a Edge Function staff-mfa.
// Sessão confirmada fica marcada na aba (sessionStorage, por session_id) para não perguntar ao servidor a cada recarga.
// "Lembrar este computador": token aleatório no localStorage (o servidor guarda só o SHA-256; vale 30 dias).
import { getSupabase } from '@/lib/supabase';

const DEVICE_KEY = 'megacrm_mfa_device';
const OK_PREFIX = 'megacrm_mfa_ok:';

export function sessionIdOf(accessToken: string | null | undefined): string | null {
  try {
    const part = (accessToken ?? '').split('.')[1] ?? '';
    const sid = (JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: unknown }).session_id;
    return typeof sid === 'string' ? sid : null;
  } catch { return null; }
}
export const deviceToken = {
  get: () => { try { return localStorage.getItem(DEVICE_KEY) ?? ''; } catch { return ''; } },
  set: (t: string) => { try { localStorage.setItem(DEVICE_KEY, t); } catch { /* sem storage */ } },
  clear: () => { try { localStorage.removeItem(DEVICE_KEY); } catch { /* sem storage */ } },
};
// '1' = sessão confirmada (vale até sair); número = "não precisa de código" conferido nessa hora (vale 10 min — se o administrador
// ligar a exigência, a tela pede o código na próxima conferência)
export const sessionOk = {
  get: (sid: string | null) => {
    if (!sid) return false;
    try { const v = sessionStorage.getItem(OK_PREFIX + sid); return v === '1' || (!!v && Date.now() - Number(v) < 600_000); } catch { return false; }
  },
  set: (sid: string | null, verified = true) => { if (!sid) return; try { sessionStorage.setItem(OK_PREFIX + sid, verified ? '1' : String(Date.now())); } catch { /* sem storage */ } },
};

export interface MfaStatus { required: boolean; verified: boolean; method: string | null; has_session_id: boolean; channels: { whatsapp: string | null; email: string | null };
  net_blocked?: boolean; ip?: string | null }   // acesso por rede (04/12/2026): fora da rede do parque e aparelho não liberado
export interface MfaSent { channel: 'whatsapp' | 'email'; sent_to: string | null; resend_at: string }

export async function mfaCall<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke('staff-mfa', { body: { action, ...body } });
  if (data && (data as { ok?: boolean }).ok !== false) return data as T;
  let msg = (data as { error?: string } | null)?.error;
  const ctx = (error as { context?: Response } | null)?.context;
  if (!msg && ctx && typeof ctx.json === 'function') {
    try { const j = (await ctx.json()) as { error?: string; message?: string; code?: string }; msg = j.error ?? (j.code === 'NOT_FOUND' ? 'Function not found' : j.message); } catch { /* ignora */ }
  }
  if (!msg && ctx?.status === 404) msg = 'Function not found';
  throw new Error(msg || error?.message || 'Não foi possível falar com o servidor.');
}
