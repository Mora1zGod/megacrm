// Cloudflare Turnstile (captcha quase sempre invisível) — 03/12/2026.
// Chaves por org em org_settings (cifradas, gravadas pelo site-admin 'turnstile_save'):
//   turnstile_site_key (pública, vai para o navegador) e turnstile_secret (só servidor).
// Sem as chaves cadastradas tudo segue funcionando como antes (captcha desligado).
// Conferência: POST https://challenges.cloudflare.com/turnstile/v0/siteverify (secret, response, remoteip) → { success, error-codes }.
// Cada token vale uma vez só e por 5 minutos — o site pede um novo a cada envio.
// Se a Cloudflare não responder (fora do ar), deixa passar e registra no log: os limites por IP/CPF continuam valendo.
import { getCredential } from './credentials.ts';

const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function turnstileSiteKey(orgId: string): Promise<string | null> {
  const [k, s] = await Promise.all([getCredential(orgId, 'turnstile_site_key').catch(() => null), getCredential(orgId, 'turnstile_secret').catch(() => null)]);
  return k && s ? k : null;
}

export async function turnstileCheck(secret: string, token: string, ip?: string | null): Promise<{ ok: boolean; codes: string[]; down?: boolean }> {
  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set('remoteip', ip);
  const res = await fetch(VERIFY, { method: 'POST', body: form, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res) return { ok: false, codes: ['sem-resposta'], down: true };
  const j = (await res.json().catch(() => ({}))) as { success?: boolean; 'error-codes'?: string[] };
  return { ok: j.success === true, codes: Array.isArray(j['error-codes']) ? j['error-codes'] : [] };
}

// true = pode seguir. false = robô / token vencido (a tela pede para tentar de novo).
export async function turnstileOk(orgId: string, token: unknown, ip?: string | null): Promise<boolean> {
  const secret = await getCredential(orgId, 'turnstile_secret').catch(() => null);
  if (!secret) return true;   // captcha não configurado
  const t = typeof token === 'string' ? token.trim() : '';
  if (!t || t.length > 2048) return false;
  const r = await turnstileCheck(secret, t, ip);
  if (r.down) { console.error(JSON.stringify({ event: 'turnstile_down' })); return true; }
  if (!r.ok) console.log(JSON.stringify({ event: 'turnstile_denied', codes: r.codes }));
  return r.ok;
}

export const CAPTCHA_FAIL = 'Não conseguimos confirmar que você não é um robô. Espere a verificação terminar e tente de novo.';
