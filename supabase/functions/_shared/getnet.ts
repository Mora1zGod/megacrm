// Getnet — Web Checkout (Brasil). Credenciais por org em org_settings (cifradas):
//   getnet_client_id, getnet_client_secret, getnet_seller_id, getnet_env ('homolog' | 'production'),
//   getnet_webhook_user, getnet_webhook_pass (gerados pelo CRM; a Getnet manda no Authorization: Basic do aviso).
// Fluxo: token OAuth2 (client_credentials) → POST /dpy/web-checkout/v1/payment-intent → o navegador abre o checkout
// da própria Getnet (redirect_url). Número de cartão nunca passa por aqui. Valores em centavos.
import { getCredential } from './credentials.ts';

export type GetnetEnv = 'homolog' | 'production';
export const GETNET_HOSTS: Record<GetnetEnv, { api: string; web: string }> = {
  homolog: { api: 'https://api.pre.globalgetnet.com', web: 'https://www.pre.globalgetnet.com' },
  production: { api: 'https://api.globalgetnet.com', web: 'https://www.globalgetnet.com' },
};

export class GetnetError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

export interface GetnetCtx { env: GetnetEnv; api: string; web: string; clientId: string; clientSecret: string; sellerId: string | null }

export async function loadGetnet(orgId: string): Promise<GetnetCtx | null> {
  const [clientId, clientSecret, sellerId, env] = await Promise.all([
    getCredential(orgId, 'getnet_client_id'),
    getCredential(orgId, 'getnet_client_secret'),
    getCredential(orgId, 'getnet_seller_id'),
    getCredential(orgId, 'getnet_env'),
  ]);
  if (!clientId || !clientSecret) return null;
  const e: GetnetEnv = env === 'homolog' ? 'homolog' : 'production';
  return { env: e, ...GETNET_HOSTS[e], clientId, clientSecret, sellerId: sellerId || null };
}

const tokens = new Map<string, { token: string; exp: number }>();

export async function getnetToken(ctx: Pick<GetnetCtx, 'api' | 'clientId' | 'clientSecret'>): Promise<string> {
  const k = `${ctx.api}|${ctx.clientId}`;
  const c = tokens.get(k);
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const res = await fetch(`${ctx.api}/authentication/oauth2/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: ctx.clientId, client_secret: ctx.clientSecret }).toString(),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res) throw new GetnetError('Sem resposta da Getnet (autenticação).');
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof j.access_token !== 'string') {
    throw new GetnetError(res.status === 401 || res.status === 400
      ? 'A Getnet recusou o Client ID / Client Secret. Confira as credenciais e o ambiente.'
      : `Getnet (autenticação) respondeu ${res.status}.`, res.status === 401 || res.status === 400 ? 400 : 502);
  }
  const ttl = typeof j.expires_in === 'number' ? j.expires_in : 3599;
  tokens.set(k, { token: j.access_token, exp: Date.now() + ttl * 1000 });
  return j.access_token;
}

export async function getnetFetch(ctx: GetnetCtx, path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const token = await getnetToken(ctx);
  const res = await fetch(`${ctx.api}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!res) throw new GetnetError('Sem resposta da Getnet.');
  const text = await res.text();
  let j: Record<string, unknown> = {};
  try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 300) }; }
  if (!res.ok) {
    const msg = [j.message, j.error_description, j.error, (j.details as Array<{ description?: string }> | undefined)?.[0]?.description]
      .find((x) => typeof x === 'string' && x) as string | undefined;
    throw new GetnetError(`Getnet respondeu ${res.status}${msg ? `: ${msg}` : ''}`.slice(0, 400), res.status >= 500 ? 502 : 400);
  }
  return j;
}

// Compara em tempo constante (usuário/senha do aviso).
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

// Situação do intent na Getnet → pago? (aceita as grafias que a documentação mostra: status "paid" / result "Authorized").
export function intentPaid(j: Record<string, unknown>): boolean {
  const st = String(j.status ?? '').toLowerCase();
  const pay = (j.payment ?? {}) as Record<string, unknown>;
  const res = (pay.result ?? {}) as Record<string, unknown>;
  const rs = String(res.status ?? '').toLowerCase();
  return ['paid', 'approved', 'authorized', 'confirmed'].includes(st) || ['authorized', 'approved', 'confirmed'].includes(rs);
}
