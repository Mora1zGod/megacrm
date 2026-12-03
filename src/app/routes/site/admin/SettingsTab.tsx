// Configurações: domínio/apelido, site no ar, WhatsApp, e-mail, endereço, redes sociais, CNPJ do rodapé, SEO e rastreamento (com aceite).
// Configuração vale na hora (trilha em site_audit). SEO vai no rascunho do conteúdo (publicar). Domínio/DNS não se muda por aqui.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, Globe, Search, Share2, Store } from 'lucide-react';
import { SaveBar } from '../../socios/formParts';
import { currentOrgId } from '../../socios/sociosShared';
import { saveSettings, siteUrl, type Cms, type SiteSettingsRow } from './cms';
import { areaCls, F, fieldCls, Panel, Toggle } from './ui';
import { CaptchaPanel } from './CaptchaPanel';

export function SettingsTab({ cms, canManage }: { cms: Cms; canManage: boolean }) {
  const ro = !canManage;
  const [form, setForm] = useState<SiteSettingsRow | null>(cms.settings);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(cms.settings); }, [cms.settings]);
  useEffect(() => {
    if (cms.settings) return;
    void currentOrgId().then((org) => setForm({ org_id: org ?? '', enabled: false, public_slug: 'amai', sales_whatsapp: null, sales_email: null, address: null, social: {}, pix_enabled: true, card_enabled: false, card_max_installments: 12, pix_discount_pct: 0, company_doc: null, sales_enabled: true, featured_plan_id: null, ga4_id: null, meta_pixel_id: null }));
  }, [cms.settings]);
  if (!form) return null;
  const d = cms.draft!;
  const dirty = JSON.stringify(form) !== JSON.stringify(cms.settings);
  const set = <K extends keyof SiteSettingsRow>(k: K, v: SiteSettingsRow[K]) => setForm({ ...form, [k]: v });
  const save = async () => {
    if (form.public_slug && !/^[a-z0-9-]{2,40}$/.test(form.public_slug)) { toast.error('Apelido: só letras minúsculas, números e hífen (2 a 40).'); return; }
    if (Object.values(form.social ?? {}).some((u) => u && !/^https:\/\/\S+$/.test(u))) { toast.error('Links das redes sociais precisam começar com https://'); return; }
    const wa = (form.sales_whatsapp ?? '').replace(/\D/g, '');
    if (wa && !/^\d{10,13}$/.test(wa)) { toast.error('WhatsApp: DDD + número (pode ter o 55 na frente).'); return; }
    if (form.ga4_id && !/^G-[A-Z0-9]{4,20}$/.test(form.ga4_id)) { toast.error('ID do Google Analytics 4 começa com G- (ex.: G-ABC123XYZ).'); return; }
    if (form.meta_pixel_id && !/^[0-9]{6,20}$/.test(form.meta_pixel_id)) { toast.error('ID do Pixel da Meta: só números.'); return; }
    setSaving(true);
    try {
      if (cms.dirty) await cms.saveDraft();
      if (!dirty && cms.settings) { toast.success('Rascunho salvo. Publique para valer no site.'); return; }
      const { org_id: _o, updated_at: _u, ...patch } = { ...form, sales_whatsapp: wa || null };
      const base = cms.settings ?? { ...form, updated_at: undefined };
      cms.setSettings(await saveSettings(base as SiteSettingsRow, patch));
      toast.success(cms.settings ? 'Configurações salvas.' : 'Site criado.');
      if (!cms.settings) void cms.load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const seo = (k: 'title' | 'description', v: string) => cms.setDraft({ ...d, seo: { ...d.seo, [k]: v } });
  const url = form.site_domain ? `https://${form.site_domain}` : siteUrl(form.public_slug);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel icon={<Globe className="h-5 w-5" />} title="Domínio e status">
          <div className="grid gap-3">
            <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1 font-medium">Site no ar</span><Toggle label="Site no ar" on={form.enabled} disabled={ro} onChange={(v) => set('enabled', v)} /></div>
            <F label="Apelido (endereço do site)" help="O site fica em /site/apelido."><input className={fieldCls} disabled={ro} value={form.public_slug ?? ''} onChange={(e) => set('public_slug', e.target.value.toLowerCase())} /></F>
            <F label="Endereço atual"><a href={url} target="_blank" rel="noreferrer" className="flex h-10 items-center gap-1 truncate text-sm font-medium text-[var(--accent-primary)]">{url}<ExternalLink className="h-3.5 w-3.5 shrink-0" /></a></F>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Domínio do site de vendas" help="Ex.: loja.amaipark.com — só depois do DNS e da Vercel prontos.">
                <select className={fieldCls} disabled={ro} value={form.site_domain ?? ''} onChange={(e) => set('site_domain', e.target.value || null)}>
                  <option value="">Não usar (fica em crm.amaipark.com/site/…)</option><option value="loja.amaipark.com">loja.amaipark.com</option>
                </select>
              </F>
              <F label="Domínio do Portal do Associado" help="Ex.: associado.amaipark.com — vai nos links de boas-vindas e avisos.">
                <select className={fieldCls} disabled={ro} value={form.portal_domain ?? ''} onChange={(e) => set('portal_domain', e.target.value || null)}>
                  <option value="">Não usar (fica em crm.amaipark.com/site/…/portal)</option><option value="associado.amaipark.com">associado.amaipark.com</option>
                </select>
              </F>
            </div>
          </div>
        </Panel>
        <Panel icon={<Store className="h-5 w-5" />} title="Contato e empresa">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="WhatsApp da Central"><input className={fieldCls} disabled={ro} inputMode="tel" value={form.sales_whatsapp ?? ''} onChange={(e) => set('sales_whatsapp', e.target.value || null)} placeholder="68999999999" /></F>
            <F label="E-mail de contato"><input className={fieldCls} disabled={ro} value={form.sales_email ?? ''} onChange={(e) => set('sales_email', e.target.value || null)} /></F>
            <F label="Endereço do parque" className="sm:col-span-2"><input className={fieldCls} disabled={ro} maxLength={300} value={form.address ?? ''} onChange={(e) => set('address', e.target.value || null)} /></F>
            <F label="CNPJ / razão social" className="sm:col-span-2"><input className={fieldCls} disabled={ro} maxLength={200} value={form.company_doc ?? ''} onChange={(e) => set('company_doc', e.target.value || null)} /></F>
          </div>
        </Panel>
        <Panel icon={<Share2 className="h-5 w-5" />} title="Redes sociais" subtitle="Só links https://">
          <div className="grid gap-3">
            {(['instagram', 'facebook', 'tiktok', 'youtube'] as const).map((k) => (
              <F key={k} label={k === 'youtube' ? 'YouTube' : k === 'tiktok' ? 'TikTok' : k[0].toUpperCase() + k.slice(1)}><input className={fieldCls} disabled={ro} placeholder="https://…" value={form.social?.[k] ?? ''} onChange={(e) => set('social', { ...(form.social ?? {}), [k]: e.target.value.trim() || undefined })} /></F>
            ))}
          </div>
        </Panel>
        <Panel icon={<Search className="h-5 w-5" />} title="SEO e rastreamento" subtitle="Título e descrição vão no rascunho (publicar). Rastreamento só liga depois do aceite do visitante (LGPD).">
          <div className="grid gap-3">
            <F label="Título da página (Google e aba)"><input className={fieldCls} disabled={ro} maxLength={70} value={d.seo.title} onChange={(e) => seo('title', e.target.value)} /></F>
            <F label="Descrição (Google)"><textarea className={areaCls} rows={2} disabled={ro} maxLength={160} value={d.seo.description} onChange={(e) => seo('description', e.target.value)} /></F>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Google Analytics 4 (ID)" help="Ex.: G-ABC123XYZ. Vazio = desligado."><input className={fieldCls} disabled={ro} value={form.ga4_id ?? ''} onChange={(e) => set('ga4_id', e.target.value.trim().toUpperCase() || null)} /></F>
              <F label="Pixel da Meta (ID)" help="Só números. Vazio = desligado."><input className={fieldCls} disabled={ro} inputMode="numeric" value={form.meta_pixel_id ?? ''} onChange={(e) => set('meta_pixel_id', e.target.value.replace(/\D/g, '') || null)} /></F>
            </div>
          </div>
        </Panel>
        <CaptchaPanel canManage={canManage} />
      </div>
      {canManage && <SaveBar dirty={dirty || cms.dirty || !cms.settings} saving={saving} onSave={() => void save()} onDiscard={() => { setForm(cms.settings); cms.setDraft(cms.savedDraft); }} label={cms.settings ? 'Salvar configurações' : 'Criar site'} />}
      {canManage && cms.dirty && <p className="text-xs text-[var(--color-text-secondary)]">O SEO alterado está no rascunho: use <b>Publicar alterações</b> no topo.</p>}
    </div>
  );
}
