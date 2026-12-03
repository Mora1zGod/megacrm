// Domínios públicos do AMAI Park (03/12/2026). Cada um abre direto uma parte pública do sistema, sem "/site/amai" no endereço:
//   loja.amaipark.com       → site de vendas (passaportes)
//   associado.amaipark.com  → Portal do Associado
// O CRM da equipe continua em crm.amaipark.com (e os links antigos /site/amai/... continuam valendo lá).
// Nestes domínios só existem as páginas públicas — login e telas da equipe não abrem.
export type PublicHost = { slug: string; area: 'site' | 'portal' };

export const PUBLIC_HOSTS: Record<string, PublicHost> = {
  'loja.amaipark.com': { slug: 'amai', area: 'site' },
  'associado.amaipark.com': { slug: 'amai', area: 'portal' },
};

export const SITE_HOME = 'https://loja.amaipark.com';

export function publicHost(): PublicHost | null {
  if (typeof window === 'undefined') return null;
  return PUBLIC_HOSTS[window.location.hostname.toLowerCase()] ?? null;
}
