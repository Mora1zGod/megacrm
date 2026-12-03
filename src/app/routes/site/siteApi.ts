// Site público de vendas (Parque → Site). Tudo passa pela Edge Function `site-public` (sem login).
import { getSupabase } from '@/lib/supabase';

export interface SitePrice { id: string; lote: number | null; people: number; price_cents: number }
export interface SitePlan {
  id: string; name: string; family: string | null; summary: string | null;
  term_kind: string | null; term_value: number | null; paying_people_max: number | null; child_free_age: number | null;
  prices: SitePrice[]; contract: { url: string; title: string; version: string | null } | null;
  contract_template?: { title: string; subtitle: string | null; blocks: Array<{ kind: 'titulo' | 'clausula' | 'texto' | 'assinaturas' | 'dependentes'; num?: string | null; text: string }>; version: number; version_label: string | null } | null;
}
export interface Attraction { title: string; text?: string; image?: string }
export interface Faq { q: string; a: string }
export interface SiteData {
  org: { name: string; logo_url: string | null };
  captcha?: string | null;   // chave pública do Turnstile (null = desligado)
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
  payments?: { pix: boolean; card: boolean; card_provider?: 'asaas' | 'getnet'; card_max_installments: number; pix_discount_pct: number; carne?: { entry_pct: number; installments: number } | null };
  portal?: boolean;
  portal_domain?: string | null; // domínio próprio do portal (associado.amaipark.com)
  plans: SitePlan[];
}
export interface SiteOrder {
  code: string; status: 'aguardando_pagamento' | 'pago' | 'cancelado' | 'expirado' | 'falhou'; plan_name: string; people: number;
  amount_cents: number; holder_name: string; created_at: string; due_date: string | null; paid_at: string | null;
  pix_payload?: string | null; pix_image?: string | null; invoice_url?: string | null;
  payment_method?: 'pix' | 'card'; list_cents?: number | null; carne?: CarneSplit | null; card_error?: string | null; lote?: number | null; member_number?: string | null; card_provider?: 'asaas' | 'getnet' | 'getnet_api' | null; card_installments?: number | null;
}

// Valor no Pix com desconto (mesma conta do servidor: arredonda para o centavo).
// Carnê: entrada (% do preço de tabela) + N parcelas iguais no boleto; a última leva a diferença dos centavos (igual ao servidor).
export interface CarneSplit { entry: number; each: number; last: number; n: number; total: number; pct: number }
export function carneSplit(total: number, pct: number, n: number): CarneSplit {
  const entry = Math.round(total * pct / 100);
  const each = Math.floor((total - entry) / n);
  return { entry, each, last: total - entry - each * (n - 1), n, total, pct };
}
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

// Pedido recém-criado. SEGURANÇA: o CPF fica só na MEMÓRIA da página (some ao sair do site, recarregar ou fechar) — nunca no
// navegador. Na aba fica só o código do pedido (para voltar da página do cartão da Getnet); aí a página pede o CPF de novo.
const orderCpf = new Map<string, string>();
export function rememberOrder(code: string, cpf: string) {
  orderCpf.set(code, cpf);
  try { sessionStorage.setItem('amai_site_last_order', code); for (const k of Object.keys(sessionStorage)) if (k.startsWith('amai_site_order:')) sessionStorage.removeItem(k); } catch { /* sem storage */ }
}
// Último pedido desta aba (volta da página de cartão da Getnet).
export function lastOrder(): string | null {
  try { const c = sessionStorage.getItem('amai_site_last_order'); return c && /^[A-Z0-9]{8}$/.test(c) ? c : null; } catch { return null; }
}
export function rememberedCpf(code: string): string | null {
  return orderCpf.get(code) ?? null;
}
// Chave do pedido (03/12/2026): o servidor devolve um "tok" que abre SÓ aquele pedido. Guardado na aba (sessionStorage, some ao fechar)
// para o F5 / volta do cartão continuarem a compra sem pedir o CPF. Não é dado pessoal (é uma assinatura do servidor).
export function rememberOrderTok(code: string, tok: string | undefined) {
  if (!tok || !/^[A-Za-z0-9_-]{43}$/.test(tok)) return;
  try { sessionStorage.setItem('amai_site_last_order', code); sessionStorage.setItem(`amai_site_tok:${code}`, tok); } catch { /* sem storage */ }
}
export function orderTok(code: string): string | null {
  try { return sessionStorage.getItem(`amai_site_tok:${code}`); } catch { return null; }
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

// Rascunho da compra. SEGURANÇA (02/12): os DADOS PESSOAIS do titular ficam só na memória da página — voltar entre as etapas não perde
// nada, mas sair do site, recarregar ou fechar apaga. Na aba (sessionStorage) fica só a escolha: plano, pessoas e forma de pagamento.
// Sem mexer por 20 min, os dados pessoais somem também.
export interface CheckoutDraft {
  plan_id: string; price_id: string; people: number; method: 'pix' | 'card' | 'carne'; carne_entry?: 'pix' | 'card';
  holder?: { name: string; email: string; cpf: string; phone: string; birth: string; cep: string; street: string; number: string; district: string; complement: string; city: string; uf: string };
}
const DRAFT_KEY = 'amai_site_checkout';
let memHolder: { h: NonNullable<CheckoutDraft['holder']>; at: number } | null = null;
const HOLDER_TTL = 20 * 60_000;
export function loadDraft(): CheckoutDraft | null {
  let d: CheckoutDraft | null = null;
  try { const r = sessionStorage.getItem(DRAFT_KEY); d = r ? (JSON.parse(r) as CheckoutDraft) : null; } catch { d = null; }
  if (!d) return null;
  if (d.holder) { delete d.holder; try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* */ } } // limpa versão antiga que guardava dados
  if (memHolder && Date.now() - memHolder.at < HOLDER_TTL) d.holder = memHolder.h; else memHolder = null;
  return d;
}
export function saveDraft(d: CheckoutDraft | null) {
  if (!d) { memHolder = null; try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* */ } return; }
  const { holder, ...choice } = d;
  memHolder = holder ? { h: holder, at: Date.now() } : memHolder;
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(choice)); } catch { /* sem storage */ }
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
