// Site público de vendas (Parque → Site). Tudo passa pela Edge Function `site-public` (sem login).
import { getSupabase } from '@/lib/supabase';

export interface SitePrice { id: string; lote: number | null; people: number; price_cents: number }
export interface SitePlan {
  id: string; name: string; family: string | null; summary: string | null;
  term_kind: string | null; term_value: number | null; paying_people_max: number | null; child_free_age: number | null;
  prices: SitePrice[]; contract: { url: string; title: string; version: string | null } | null;
}
export interface Attraction { title: string; text?: string; image?: string }
export interface Faq { q: string; a: string }
export interface SiteData {
  org: { name: string; logo_url: string | null };
  site: {
    sales_whatsapp: string | null; sales_email: string | null; address: string | null; hero_title: string | null;
    hero_subtitle: string | null; about: string | null; notice: string | null; attractions: Attraction[]; faq: Faq[];
    hero_images?: string[];
    social?: { instagram?: string; facebook?: string; youtube?: string; tiktok?: string };
    company_doc?: string | null;
    featured_plan_id?: string | null; ga4_id?: string | null; meta_pixel_id?: string | null;
  };
  content?: unknown;
  content_version?: number | null;
  sales_open?: boolean;
  can_buy: boolean;
  payments?: { pix: boolean; card: boolean; card_max_installments: number; pix_discount_pct: number };
  plans: SitePlan[];
}
export interface SiteOrder {
  code: string; status: 'aguardando_pagamento' | 'pago' | 'cancelado' | 'expirado' | 'falhou'; plan_name: string; people: number;
  amount_cents: number; holder_name: string; created_at: string; due_date: string | null; paid_at: string | null;
  pix_payload?: string | null; pix_image?: string | null; invoice_url?: string | null;
  payment_method?: 'pix' | 'card'; list_cents?: number | null; card_error?: string | null; lote?: number | null;
}

// Valor no Pix com desconto (mesma conta do servidor: arredonda para o centavo).
export const pixPrice = (cents: number, pct: number) => Math.round(cents * (100 - Math.min(30, Math.max(0, pct || 0))) / 100);

type Resp<T> = ({ ok: true } & T) | { ok: false; error: string };

export async function callSite<T>(body: Record<string, unknown>): Promise<Resp<T>> {
  try {
    const { data, error } = await getSupabase().functions.invoke('site-public', { body });
    if (data) return data as Resp<T>;
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx && typeof ctx.json === 'function') {
      try { return (await ctx.json()) as Resp<T>; } catch { /* ignore */ }
    }
  } catch { /* sem rede */ }
  return { ok: false, error: 'Sem conexão com o servidor. Confira a internet e tente de novo.' };
}

export const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function termLabel(p: Pick<SitePlan, 'term_kind' | 'term_value'>): string | null {
  if (p.term_kind === 'meses' && p.term_value) return `${p.term_value} meses de uso`;
  if (p.term_kind === 'anos_inauguracao' && p.term_value) return `${p.term_value} anos a partir da inauguração`;
  if (p.term_kind === 'vitalicio') return 'Uso vitalício';
  return null;
}

export const ORDER_STATUS: Record<SiteOrder['status'], { label: string; cls: string }> = {
  aguardando_pagamento: { label: 'Aguardando pagamento', cls: 'bg-[#FFF3D6] text-[#7A5200]' },
  pago: { label: 'Pago', cls: 'bg-[#DDF5EE] text-[#0B5D44]' },
  cancelado: { label: 'Cancelado', cls: 'bg-[#EEF0EF] text-[#4A5A55]' },
  expirado: { label: 'Vencido', cls: 'bg-[#EEF0EF] text-[#4A5A55]' },
  falhou: { label: 'Não gerado', cls: 'bg-[#FDE4E1] text-[#9A2A1E]' },
};

// Pedido recém-criado: guarda CPF para a página do pedido acompanhar o pagamento (só nesta aba).
export function rememberOrder(code: string, cpf: string) {
  try { sessionStorage.setItem(`amai_site_order:${code}`, cpf); sessionStorage.setItem('amai_site_last_order', code); } catch { /* sem storage */ }
}
// Último pedido desta aba (volta da página de cartão da Getnet).
export function lastOrder(): string | null {
  try { const c = sessionStorage.getItem('amai_site_last_order'); return c && /^[A-Z0-9]{8}$/.test(c) ? c : null; } catch { return null; }
}
export function rememberedCpf(code: string): string | null {
  try { return sessionStorage.getItem(`amai_site_order:${code}`); } catch { return null; }
}

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const maskCep = (v: string) => v.replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
export const maskCpf = (v: string) => v.replace(/\D/g, '').slice(0, 11)
  .replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
export const maskPhone = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
export const maskDate = (v: string) => v.replace(/\D/g, '').slice(0, 8).replace(/^(\d{2})(\d)/, '$1/$2').replace(/^(\d{2})\/(\d{2})(\d)/, '$1/$2/$3');

// Fotos do parque (public/site/img). Legendas descritivas — a equipe troca pelas atrações em Parque → Site.
export const PARK_PHOTOS: Array<{ key: string; title: string }> = [
  { key: 'complexo-toboaguas', title: 'Complexo de toboáguas' },
  { key: 'fortaleza', title: 'Fortaleza aquática' },
  { key: 'funil', title: 'Toboágua funil' },
  { key: 'multipista', title: 'Escorregador multipista' },
  { key: 'torre', title: 'Torre dos toboáguas' },
  { key: 'tobo-tubular', title: 'Toboágua tubular' },
  { key: 'piscina-rampa', title: 'Piscinas e toboágua de rampa' },
  { key: 'bubuia', title: '#Bubuia' },
  { key: 'torneiras', title: 'Área das torneiras' },
  { key: 'baby', title: 'Área Baby' },
  { key: 'arvores', title: 'Espaço das árvores' },
];
export const photo = (key: string, small = false) => `/site/img/${key}${small ? '-p' : ''}.jpg`;

// Rascunho da compra (só nesta aba): plano, pessoas, forma de pagamento e dados do titular — voltar entre as etapas não perde nada.
export interface CheckoutDraft {
  plan_id: string; price_id: string; people: number; method: 'pix' | 'card';
  holder?: { name: string; email: string; cpf: string; phone: string; birth: string; cep: string; street: string; number: string; district: string; complement: string; city: string; uf: string };
}
const DRAFT_KEY = 'amai_site_checkout';
export function loadDraft(): CheckoutDraft | null {
  try { const r = sessionStorage.getItem(DRAFT_KEY); return r ? (JSON.parse(r) as CheckoutDraft) : null; } catch { return null; }
}
export function saveDraft(d: CheckoutDraft | null) {
  try { if (d) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); else sessionStorage.removeItem(DRAFT_KEY); } catch { /* sem storage */ }
}
export function cpfOk(v: string): boolean {
  const c = v.replace(/\D/g, '');
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const calc = (len: number) => { let s = 0; for (let i = 0; i < len; i++) s += Number(c[i]) * (len + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === Number(c[9]) && calc(10) === Number(c[10]);
}
export function dateOk(v: string): boolean {
  const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (!m) return false;
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 && +m[3] >= 1900 && d.getTime() <= Date.now();
}
