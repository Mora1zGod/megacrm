// Checkout: liga/desliga vendas e métodos JÁ integrados (Pix ASAAS, cartão Getnet), plano vendido no site, mensagens das etapas,
// documentos vinculados e prévia das etapas. Preço, lote, vigência e contrato = Planos e passaportes (só atalhos aqui).
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, CreditCard, ExternalLink, Eye, FileText, Layers, Loader2, QrCode, ReceiptText, Wallet } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { SaveBar } from '../../socios/formParts';
import { saveDraft as saveCheckoutDraft } from '../siteApi';
import { DECL_PADRAO, termText } from '../siteContent';
import { saveSettings, type Cms, type SiteSettingsRow } from './cms';
import { areaCls, btn, F, fieldCls, Panel, Pill, Toggle } from './ui';

export function CheckoutTab({ cms, canManage, onPreview }: { cms: Cms; canManage: boolean; onPreview: (path: string) => void }) {
  const nav = useNavigate();
  const s = cms.settings;
  const d = cms.draft!;
  const ro = !canManage;
  const [saving, setSaving] = useState(false);
  const [doc, setDoc] = useState<{ title: string; version_label: string | null; uploaded_at: string } | null | 'none'>(null);
  const [prices, setPrices] = useState<Array<{ people: number; lote: number | null; price_cents: number; id: string }>>([]);
  const featured = cms.plans.find((p) => p.id === s?.featured_plan_id) ?? cms.plans[0] ?? null;
  useEffect(() => {
    if (!featured) { setDoc('none'); return; }
    const sb = getSupabase();
    void sb.from('soc_plan_documents').select('title, version_label, uploaded_at').eq('plan_id', featured.id).eq('kind', 'contrato').is('deleted_at', null).order('uploaded_at', { ascending: false }).limit(1)
      .then(({ data }) => setDoc(((data ?? [])[0] as typeof doc) ?? 'none'));
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
    void sb.from('soc_plan_prices').select('id, people, lote, price_cents, valid_from, valid_to').eq('plan_id', featured.id).lte('valid_from', today).order('people')
      .then(({ data }) => setPrices(((data ?? []) as Array<{ id: string; people: number; lote: number | null; price_cents: number; valid_to: string | null }>).filter((p) => !p.valid_to || p.valid_to >= today)));
  }, [featured?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return <Panel title="Site ainda não criado" subtitle="Crie o site em Configurações."><span /></Panel>;
  const patch = async (p: Partial<SiteSettingsRow>, msg: string) => {
    try { cms.setSettings(await saveSettings(s, p)); toast.success(msg); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const up = (k: keyof typeof d.checkout, v: string) => cms.setDraft({ ...d, checkout: { ...d.checkout, [k]: v } });
  const save = async () => {
    setSaving(true);
    try { await cms.saveDraft(); toast.success('Rascunho salvo. Publique para valer no site.'); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const previewStep = (step: 1 | 2) => {
    if (step === 2 && featured && prices[0]) saveCheckoutDraft({ plan_id: featured.id, price_id: prices[0].id, people: prices[0].people, method: s.pix_enabled ? 'pix' : 'card' });
    onPreview(step === 1 ? '' : 'comprar/dados');
  };
  const C = ({ k, label, area, max = 300 }: { k: keyof typeof d.checkout; label: string; area?: boolean; max?: number }) => (
    <F label={label}>{area ? <textarea className={areaCls} rows={3} disabled={ro} maxLength={max} value={d.checkout[k]} onChange={(e) => up(k, e.target.value)} />
      : <input className={fieldCls} disabled={ro} maxLength={max} value={d.checkout[k]} onChange={(e) => up(k, e.target.value)} />}</F>
  );
  const lotes = [...new Set(prices.map((p) => p.lote).filter((x) => x != null))];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel icon={<Wallet className="h-5 w-5" />} title="Vendas e formas de pagamento" subtitle="Valem na hora (não precisam publicar). Só aparecem no site os métodos integrados.">
          <ul className="divide-y divide-[var(--color-border-soft)] text-sm">
            <li className="flex items-center gap-3 py-2.5"><span className="flex-1 font-medium">Vendas online (chave geral)</span><Toggle label="Vendas online" on={s.sales_enabled} disabled={ro} onChange={(v) => void patch({ sales_enabled: v }, v ? 'Vendas ligadas.' : 'Vendas pausadas.')} /></li>
            <li className="flex items-center gap-3 py-2.5"><QrCode className="h-4 w-4 text-[var(--color-text-secondary)]" /><span className="flex-1 font-medium">PIX à vista (ASAAS)</span><Toggle label="Pix" on={s.pix_enabled} disabled={ro} onChange={(v) => void patch({ pix_enabled: v }, v ? 'Pix ligado.' : 'Pix desligado.')} /></li>
            <li className="flex items-center gap-3 py-2.5"><CreditCard className="h-4 w-4 text-[var(--color-text-secondary)]" /><span className="flex-1 font-medium">Cartão de crédito ({s.card_provider === 'getnet' ? 'Getnet' : 'ASAAS, no site'})</span><Toggle label="Cartão" on={s.card_enabled} disabled={ro} onChange={(v) => void patch({ card_enabled: v }, v ? 'Cartão ligado.' : 'Cartão desligado.')} /></li>
            <li className="flex items-center gap-3 py-2.5"><ReceiptText className="h-4 w-4 text-[var(--color-text-secondary)]" /><span className="flex-1 font-medium">Carnê: entrada no Pix/cartão + boletos (ASAAS)</span><Toggle label="Carnê" on={!!s.carne_enabled} disabled={ro} onChange={(v) => void patch({ carne_enabled: v }, v ? 'Carnê ligado.' : 'Carnê desligado.')} /></li>
          </ul>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <F label="Desconto no Pix (%)" help="Aplicado e conferido no servidor sobre o preço de tabela.">
              <input type="number" className={fieldCls} disabled={ro} min={0} max={30} step={0.5} defaultValue={s.pix_discount_pct}
                onBlur={(e) => { const v = Math.min(30, Math.max(0, Number(e.target.value) || 0)); if (v !== Number(s.pix_discount_pct)) void patch({ pix_discount_pct: v }, 'Desconto do Pix salvo.'); }} />
            </F>
            <F label="Cartão: quem processa" help="Nos dois o cliente digita o cartão no formulário do próprio site, com parcelas. Getnet: precisa da API de pagamentos liberada pela Getnet para o seu Client ID.">
              <select className={fieldCls} disabled={ro} value={s.card_provider ?? 'asaas'} onChange={(e) => void patch({ card_provider: e.target.value as 'asaas' | 'getnet' }, 'Processador do cartão salvo.')}>
                <option value="getnet">Getnet — formulário do site, parcelado</option>
                <option value="asaas">ASAAS — formulário do site, parcelado</option>
              </select>
            </F>
            <F label="Cartão: parcelas" help={s.card_provider === 'getnet' ? 'O cliente escolhe de 1x até este número (sem juros para ele; a taxa é do parque). As parcelas precisam estar liberadas na sua conta Getnet.' : 'O cliente escolhe de 1x até este número (sem juros para ele; a taxa do ASAAS é do parque).'}>
              <select className={fieldCls} disabled={ro} value={s.card_max_installments} onChange={(e) => void patch({ card_max_installments: Number(e.target.value) }, 'Parcelamento exibido salvo.')}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? 'À vista' : `Em até ${n}x sem juros`}</option>)}
              </select>
            </F>
          </div>
          {s.carne_enabled && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <F label="Carnê: entrada (%)" help="Paga no Pix ou cartão na compra, sobre o preço de tabela.">
                <input type="number" className={fieldCls} disabled={ro} min={5} max={90} step={1} defaultValue={s.carne_entry_pct ?? 25}
                  onBlur={(e) => { const v = Math.min(90, Math.max(5, Math.round(Number(e.target.value) || 25))); if (v !== Number(s.carne_entry_pct)) void patch({ carne_entry_pct: v }, 'Entrada do carnê salva.'); }} />
              </F>
              <F label="Carnê: parcelas no boleto" help="Iguais, sem juros, todo mês no dia do pagamento da entrada. Ficam no Portal do Associado.">
                <select className={fieldCls} disabled={ro} value={s.carne_installments ?? 10} onChange={(e) => void patch({ carne_installments: Number(e.target.value) }, 'Parcelas do carnê salvas.')}>
                  {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}x</option>)}
                </select>
              </F>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={() => nav('/configuracoes/integracoes/asaas')}>ASAAS <ArrowRight className="h-3.5 w-3.5" /></button>
            <button type="button" className={btn} onClick={() => nav('/configuracoes/integracoes/getnet')}>Getnet <ArrowRight className="h-3.5 w-3.5" /></button>
            <button type="button" className={btn} onClick={() => nav('/financeiro')}>Financeiro <ArrowRight className="h-3.5 w-3.5" /></button>
          </div>
        </Panel>

        <Panel icon={<Layers className="h-5 w-5" />} title="Plano vendido no site" subtitle="Preços, lotes, vigência e contrato vêm de Planos e passaportes.">
          {!cms.plans.length ? (
            <p className="text-sm text-[var(--color-text-secondary)]">Nenhum plano <b>ativo</b> com o canal <b>Site</b>. Marque o canal em Planos e passaportes.</p>
          ) : (
            <>
              <F label="Plano da página AMAI PRIME">
                <select className={fieldCls} disabled={ro} value={featured?.id ?? ''} onChange={(e) => void patch({ featured_plan_id: e.target.value || null }, 'Plano do site salvo.')}>
                  {cms.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </F>
              {featured && (
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                  <dt className="text-[var(--color-text-secondary)]">Vigência</dt><dd className="font-medium">{termText(featured) ?? 'a validar'}</dd>
                  <dt className="text-[var(--color-text-secondary)]">Lote vigente</dt><dd className="font-medium">{lotes.length ? lotes.join(', ') : '—'}</dd>
                  <dt className="text-[var(--color-text-secondary)]">Composições</dt><dd className="font-medium">{prices.length ? prices.map((p) => p.people).join(', ') + ' pessoa(s)' : 'sem preço vigente'}</dd>
                  <dt className="text-[var(--color-text-secondary)]">Versão do contrato</dt><dd className="font-medium">{featured.contract_version ?? '—'}</dd>
                  <dt className="text-[var(--color-text-secondary)]">Contrato anexado</dt>
                  <dd className="font-medium">{doc === null ? <Loader2 className="h-4 w-4 animate-spin" /> : doc === 'none' ? <Pill tone="bad">Falta anexar</Pill> : <span className="inline-flex items-center gap-1"><FileText className="h-4 w-4" />{doc.title}{doc.version_label ? ` (${doc.version_label})` : ''}</span>}</dd>
                </dl>
              )}
              <button type="button" className={`${btn} mt-3`} onClick={() => nav(featured ? `/planos/${featured.id}` : '/planos')}>Abrir em Planos e passaportes <ExternalLink className="h-3.5 w-3.5" /></button>
            </>
          )}
        </Panel>
      </div>

      <Panel title="Prévia das etapas" subtitle="Abre o site com o rascunho, sem comprar nada.">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => previewStep(1)}><Eye className="h-4 w-4" /> 1 · Escolha o plano</button>
          <button type="button" className={btn} onClick={() => previewStep(2)} disabled={!prices.length}><Eye className="h-4 w-4" /> 2 · Seus dados</button>
          <span className="self-center text-xs text-[var(--color-text-muted)]">A etapa 3 (Confira e assine) aparece depois de preencher a etapa 2 na prévia.</span>
        </div>
      </Panel>

      <Panel title="Mensagens das etapas" subtitle="Vão para o rascunho; publique para valer.">
        <div className="grid gap-3 md:grid-cols-2">
          <C k="titular_title" label="Etapa 2 — título" max={60} /><C k="titular_text" label="Etapa 2 — texto" />
          <C k="dependents_note" label="Etapa 2 — aviso dos dependentes" area />
          <C k="resumo_title" label="Etapa 3 — título" max={60} /><C k="resumo_text" label="Etapa 3 — texto" />
          <C k="docs_title" label="Documentos — título" max={60} /><C k="docs_text" label="Documentos — subtítulo" />
          <C k="decl_title" label="Declarações — título" max={60} /><C k="decl_text" label="Declarações — subtítulo" />
          <F label="Declarações — texto completo (fica registrado no aceite; uma por parágrafo, *texto* = negrito)" className="md:col-span-2">{!ro && d.checkout.decl_body !== DECL_PADRAO && <button type="button" className="mb-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => up('decl_body', DECL_PADRAO)}>Usar o texto padrão (9 declarações)</button>}<textarea className={areaCls} rows={10} disabled={ro} maxLength={6000} value={d.checkout.decl_body} onChange={(e) => up('decl_body', e.target.value)} /></F>
          <C k="accept_text" label="Texto da caixa de aceite" area /><C k="pay_button" label="Botão final" max={40} />
          <C k="pending_title" label="Pedido — aguardando pagamento" max={60} /><C k="pix_note" label="Pedido — nota de atualização" />
          <C k="paid_title" label="Pedido pago — título" max={60} /><C k="paid_text" label="Pedido pago — texto" area />
          <C k="paid_cta" label="Pedido pago — botão do WhatsApp" max={60} /><C k="sales_closed_text" label="Vendas pausadas — aviso" area />
        </div>
      </Panel>
      {canManage && <SaveBar dirty={cms.dirty} saving={saving} onSave={() => void save()} onDiscard={() => cms.setDraft(cms.savedDraft)} label="Salvar rascunho" />}
    </div>
  );
}
