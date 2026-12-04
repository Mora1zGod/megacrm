// Dados do painel Site e vendas: conteúdo (rascunho × publicado), configurações (valem na hora), mídia, histórico e planos do site.
import { useCallback, useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase';
import { withDefaults, type SiteContent } from '../siteContent';

export interface SiteSettingsRow {
  org_id: string; enabled: boolean; public_slug: string | null; sales_whatsapp: string | null; sales_email: string | null; address: string | null;
  social: { instagram?: string; facebook?: string; youtube?: string; tiktok?: string }; pix_enabled: boolean; card_enabled: boolean; card_provider?: 'asaas' | 'getnet'; card_max_installments: number;
  pix_discount_pct: number; company_doc: string | null; sales_enabled: boolean; featured_plan_id: string | null; ga4_id: string | null; meta_pixel_id: string | null;
  carne_enabled?: boolean; carne_entry_pct?: number; carne_installments?: number; portal_enabled?: boolean; portal_otp_template?: string; portal_reminders_enabled?: boolean; portal_reminder_template?: string;
  visit_enabled?: boolean; visit_days_ahead?: number; visit_daily_capacity?: number | null; visit_closed_weekdays?: number[]; parking_enabled?: boolean; gate_qr_enabled?: boolean; gate_cooldown_min?: number; gate_once_per_day?: boolean; parking_price_cents?: number | null; parking_discounts?: Record<string, number>; parking_days_ahead?: number;
  parking_gate_action?: 'door' | 'sec_box'; parking_gate_token_hash?: string | null; visit_reschedule_fee_cents?: number | null; site_domain?: string | null; portal_domain?: string | null;
  updated_at?: string;
}
export const SETTINGS_COLS = 'org_id, enabled, public_slug, sales_whatsapp, sales_email, address, social, pix_enabled, card_enabled, card_provider, card_max_installments, pix_discount_pct, company_doc, sales_enabled, featured_plan_id, ga4_id, meta_pixel_id, carne_enabled, carne_entry_pct, carne_installments, portal_enabled, portal_otp_template, portal_reminders_enabled, portal_reminder_template, visit_enabled, visit_days_ahead, visit_daily_capacity, visit_closed_weekdays, parking_enabled, parking_price_cents, parking_discounts, parking_days_ahead, parking_gate_action, parking_gate_token_hash, visit_reschedule_fee_cents, site_domain, portal_domain, gate_qr_enabled, gate_cooldown_min, gate_once_per_day, updated_at';

export interface CmsRow { draft: unknown; draft_updated_at: string; published: unknown; published_version: number; published_at: string; published_by: string | null }
export interface SitePlanRow { id: string; name: string; commercial_status: string; sale_channels: string[] | null; term_kind: string | null; term_value: number | null; contract_version: string | null }
export interface MediaRow { id: string; path: string; url: string; kind: 'image' | 'video'; mime: string; size_bytes: number; width: number | null; height: number | null; title: string | null; alt: string | null; focus: string; created_at: string; deleted_at: string | null }
export interface HistoryRow { id: number; version: number; note: string | null; published_at: string; published_by: string | null; restored_from: number | null }

export const stable = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function rpcError(e: { message?: string } | null): string {
  return (e?.message ?? 'Erro.').replace(/^.*?ERROR:\s*/, '');
}

export function useSiteCms() {
  const [cms, setCms] = useState<CmsRow | null>(null);
  const [settings, setSettings] = useState<SiteSettingsRow | null>(null);
  const [plans, setPlans] = useState<SitePlanRow[]>([]);
  const [draft, setDraft] = useState<SiteContent | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const sb = getSupabase();
    const [c, s, p] = await Promise.all([
      sb.from('site_content').select('draft, draft_updated_at, published, published_version, published_at, published_by').maybeSingle(),
      sb.from('site_settings').select(SETTINGS_COLS).maybeSingle(),
      sb.from('soc_plans').select('id, name, commercial_status, sale_channels, term_kind, term_value, contract_version').eq('commercial_status', 'ativo').order('site_order', { nullsFirst: false }),
    ]);
    if (c.error) { setLoadErr(/site_content/.test(c.error.message) ? 'O banco ainda não tem o módulo novo do site (rode o script da VPS).' : c.error.message); return; }
    setLoadErr(null);
    const row = c.data as CmsRow | null;
    setCms(row);
    setDraft(withDefaults(row?.draft));
    setSettings((s.data as SiteSettingsRow | null) ?? null);
    setPlans(((p.data ?? []) as SitePlanRow[]).filter((x) => (x.sale_channels ?? []).includes('site')));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const savedDraft = cms ? withDefaults(cms.draft) : null;
  const published = cms ? withDefaults(cms.published) : null;
  const dirty = !!draft && !!savedDraft && stable(draft) !== stable(savedDraft);
  const hasUnpublished = !!savedDraft && !!published && stable(savedDraft) !== stable(published);

  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (!draft || !cms) return false;
    const { data, error } = await getSupabase().rpc('site_content_save_draft', { p_content: draft, p_base: cms.draft_updated_at });
    if (error) throw new Error(rpcError(error));
    setCms({ ...cms, draft, draft_updated_at: data as string });
    return true;
  }, [draft, cms]);

  return { cms, settings, setSettings, plans, draft, setDraft, savedDraft, published, dirty, hasUnpublished, load, saveDraft, loadErr };
}

export type Cms = ReturnType<typeof useSiteCms>;

export async function saveSettings(s: SiteSettingsRow, patch: Partial<SiteSettingsRow>): Promise<SiteSettingsRow> {
  const sb = getSupabase();
  const res = s.updated_at
    ? await sb.from('site_settings').update(patch).eq('org_id', s.org_id).eq('updated_at', s.updated_at).select(SETTINGS_COLS)
    : await sb.from('site_settings').insert({ org_id: s.org_id, ...patch }).select(SETTINGS_COLS);
  if (res.error) throw new Error(/public_slug/.test(res.error.message) ? 'Este apelido já é usado por outro site.' : res.error.message);
  if (!res.data?.length) throw new Error('Outra pessoa alterou a configuração. Recarregue a página.');
  return res.data[0] as SiteSettingsRow;
}

export const siteUrl = (slug: string | null | undefined, path = '') => `${window.location.origin}/site/${slug || 'amai'}${path ? `/${path}` : ''}`;
export const fmtDT = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
