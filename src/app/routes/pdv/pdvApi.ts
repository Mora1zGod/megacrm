import { useEffect, useState } from 'react';
// PDV — tipos, leitura (RLS só leitura) e chamadas às funções do banco (toda escrita é RPC: preço, saldo e caixa conferidos lá).
// TEF: o navegador fala com o AGENTE LOCAL do caixa (http://127.0.0.1:7171) que conversa com o pinpad — contrato em docs/TEF-agente.md.
import { getSupabase } from '@/lib/supabase';

export type PointKind = 'bilheteria' | 'quiosque' | 'estacionamento' | 'totem';
export type ProductKind = 'produto' | 'day_use' | 'estacionamento' | 'recarga';
export type PayMethod = 'dinheiro' | 'pix' | 'maquininha_debito' | 'maquininha_credito' | 'cartao_parque' | 'tef_debito' | 'tef_credito';

export interface Point { id: string; name: string; kind: PointKind; is_active: boolean; position: number; totem_sources?: string[] | null; totem_products?: string[] | null; kds_counter?: boolean }
export interface Product { id: string; name: string; kind: ProductKind; category: string | null; price_cents: number; point_kinds: PointKind[]; is_active: boolean; position: number;
  point_ids?: string[] | null; sold_by_weight?: boolean; track_stock?: boolean; stock_qty?: number; code?: string | null; image_url?: string | null }
export interface Settings { org_id: string; dayuse_daily_capacity: number | null; dayuse_days_ahead: number; tef_enabled: boolean; tef_agent_url: string; receipt_footer: string | null; updated_at?: string;
  terms_sale?: string | null; terms_dayuse?: string | null; terms_parking?: string | null; terms_card?: string | null; terms_food?: string | null; cancel_pin_enabled?: boolean; cancel_max_minutes?: number; discount_needs_supervisor?: boolean; close_diff_limit_cents?: number;
  session_max_hours?: number; cash_alert_cents?: number; block_no_stock?: boolean }
export interface Session { id: string; point_id: string; status: 'aberto' | 'fechado'; opened_by: string; opened_at: string; opening_cents: number; closed_at: string | null;
  expected_cents: number | null; counted_cents: number | null; summary: Summary | null; notes: string | null; force_closed?: boolean; closed_by?: string | null }
export interface Summary { opening_cents: number; cash_sales_cents: number; suprimento_cents: number; sangria_cents: number; devolucao_cents?: number; expected_cash_cents: number;
  by_method: Partial<Record<PayMethod, number>>; sales: number; total_cents: number; canceled: number; counted_cents?: number; difference_cents?: number }
export interface Sale { id: string; number: number; point_id: string; session_id: string; status: 'concluida' | 'cancelada'; subtotal_cents: number; discount_cents: number;
  total_cents: number; customer_name: string | null; customer_doc?: string | null; created_at: string; canceled_at: string | null; cancel_reason: string | null }
export interface CardInfo { found: boolean; id?: string; code: string; holder_name?: string | null; holder_phone?: string | null; created_at?: string; balance_cents?: number; status?: 'ativo' | 'bloqueado';
  moves?: Array<{ kind: string; amount_cents: number; balance_after: number; at: string; note: string | null }> }
export interface SaleResult { sale_id: string; number: number; total_cents: number; change_cents: number;
  tickets: Array<{ code: string; kind: 'day_use' | 'estacionamento'; name: string; visit_date: string }>;
  cards: Array<{ code: string; balance_cents: number; kind: 'carga' | 'consumo'; amount_cents: number }> }

export const db = () => getSupabase().schema('whatsapp_hub');
export const todayAcre = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
export const kg = (g: number) => `${(g / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg`;
export const lineCents = (priceCents: number, qty: number, weightG?: number) => (weightG ? Math.round((priceCents * weightG) / 1000) : priceCents * qty);
export const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmtD = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
export const fmtT = (d: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Rio_Branco', hour: '2-digit', minute: '2-digit' });
export function cpfOk(c: string) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  for (const n of [9, 10]) { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); if (((s * 10) % 11) % 10 !== Number(c[n])) return false; }
  return true;
}
export const cardCode = (s: string) => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
// 04/12/2026: só a função/tabela do PDV faltando vira "rode o script"; qualquer outro erro do banco aparece como veio (antes um
// "column … does not exist" dentro da venda virava esse aviso e escondia o motivo real)
export const errText = (m: string) => (/schema cache|function whatsapp_hub\.pdv_\w+\(.*\) does not exist|relation "(whatsapp_hub\.)?pdv_\w+" does not exist/i.test(m)
  ? `O banco ainda não tem esta parte do PDV (rode o script da VPS). Detalhe: ${m.replace(/^.*?ERROR:\s*/, '').slice(0, 160)}`
  : m.replace(/^.*?ERROR:\s*/, ''));

export const METHOD_LABEL: Record<PayMethod, string> = {
  dinheiro: 'Dinheiro', pix: 'Pix', maquininha_debito: 'Maquininha · débito', maquininha_credito: 'Maquininha · crédito',
  cartao_parque: 'Cartão do parque', tef_debito: 'TEF · débito', tef_credito: 'TEF · crédito',
};
export const POINT_LABEL: Record<PointKind, string> = { bilheteria: 'Bilheteria', quiosque: 'Quiosque', estacionamento: 'Estacionamento', totem: 'Totem (autoatendimento)' };
export const KIND_LABEL: Record<ProductKind, string> = { produto: 'Produto', day_use: 'Day Use (QR na catraca)', estacionamento: 'Estacionamento (QR no leitor)', recarga: 'Recarga do cartão' };

export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(errText(error.message));
  return data as T;
}

// ------------------------------------------------------------------ agente TEF (pinpad)
// O token de pareamento fica SÓ neste computador (o agente gera na instalação); nada de dado de cartão passa pelo CRM.
const TOKEN_KEY = 'megacrm_tef_token';
// Token do agente do caixa: UM só para TEF e impressora, gravado NA HORA em que é digitado (04/12/2026). Antes cada quadro tinha a sua
// cópia e o "Salvar configurações" regravava o token velho (vazio) por cima do que tinha acabado de ser colado na impressora.
const TOKEN_EVT = 'megacrm-tef-token';
export const tefToken = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; } },
  set: (v: string) => {
    const t = v.trim();
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* sem armazenamento */ }
    try { window.dispatchEvent(new CustomEvent(TOKEN_EVT, { detail: t })); } catch { /* ok */ }
  },
};
/** Campo do token ligado ao armazenamento: o que se digita já fica gravado e os dois quadros (TEF e impressora) mostram o mesmo. */
export function useTefToken(): [string, (v: string) => void] {
  const [v, setV] = useState(tefToken.get);
  useEffect(() => {
    const on = () => setV(tefToken.get());
    window.addEventListener(TOKEN_EVT, on); window.addEventListener('storage', on);
    return () => { window.removeEventListener(TOKEN_EVT, on); window.removeEventListener('storage', on); };
  }, []);
  return [v, (n: string) => { setV(n); tefToken.set(n); }];
}
export interface TefResult { approved: boolean; nsu?: string; auth?: string; brand?: string; installments?: number; receipt_customer?: string; receipt_merchant?: string; message?: string }
async function tefCall<T>(base: string, path: string, body?: unknown, timeoutMs = 180_000): Promise<T> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${base.replace(/\/$/, '')}${path}`, {
      method: body ? 'POST' : 'GET', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'X-PDV-Token': tefToken.get() },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j as { message?: string }).message ?? `Agente TEF respondeu ${r.status}`);
    return j as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('O pinpad não respondeu a tempo.');
    if (e instanceof TypeError) throw new Error(`Agente do caixa não respondeu neste computador. Confira: a janela do agente está aberta? Abra ${base.replace(/\/$/, '')}/v1/info neste navegador (tem que responder). No Chrome: cadeado → Configurações do site → Acesso à rede local → Permitir.`);
    throw e;
  } finally { window.clearTimeout(t); }
}
export const tef = {
  status: (base: string) => tefCall<{ ok: boolean; pinpad?: string; version?: string; acquirer?: string; message?: string; pending?: { nsu: string; amount_cents: number; reference: string } | null }>(base, '/v1/status', undefined, 8000),
  // o pinpad não tem tempo máximo (manual Getcard 5.2): espera até 15 min
  pay: (base: string, p: { amount_cents: number; type: 'debito' | 'credito'; installments: number; reference: string }) => tefCall<TefResult>(base, '/v1/payment', p, 15 * 60_000),
  confirm: (base: string, p: { nsu: string }) => tefCall<{ ok: boolean }>(base, '/v1/confirm', p, 30_000),
  cancel: (base: string, p: { nsu: string; amount_cents: number; reference: string }) => tefCall<{ ok: boolean; message?: string }>(base, '/v1/cancel', p, 15 * 60_000),
};
