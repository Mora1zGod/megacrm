// Organização de um aviso (webhook) pela URL — 03/12/2026.
// Aceita o jeito antigo (?org=<uuid>) e o curto: …/functions/v1/<função>/<apelido do site> (ex.: …/getnet-webhook/amai),
// onde o apelido é site_settings.public_slug. A segurança continua no token/usuário-senha de cada aviso, não na URL.
import { getAdminClient } from './supabase-admin.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9-]{2,40}$/;

export async function orgFromUrl(req: Request, fn: string): Promise<string | null> {
  const u = new URL(req.url);
  const q = u.searchParams.get('org') ?? '';
  if (UUID_RE.test(q)) return q;
  const parts = u.pathname.split('/').filter(Boolean);
  const i = parts.indexOf(fn);
  const slug = (i >= 0 ? parts[i + 1] ?? '' : '').toLowerCase();
  if (!SLUG_RE.test(slug)) return null;
  const { data } = await getAdminClient().from('site_settings').select('org_id').eq('public_slug', slug).maybeSingle();
  return (data as { org_id?: string } | null)?.org_id ?? null;
}
