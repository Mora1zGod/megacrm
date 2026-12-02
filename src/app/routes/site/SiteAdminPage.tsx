// Parque → Site: pedidos feitos no site, textos/fotos/atrações/dúvidas e configuração (site ligado, apelido, WhatsApp, Pix).
// Tabelas site_settings / site_orders (20261130090000_site_vendas.sql). Fotos no bucket público whatsapp-hub-site/<org>/….
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ExternalLink, Globe, ImagePlus, Loader2, Plus, RefreshCw, ShoppingBag, Trash2 } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { Card, Field, Notice, SaveBar, TabsBar } from '../socios/formParts';
import { boxCls, currentOrgId, inputCls } from '../socios/sociosShared';
import { brl, ORDER_STATUS, PARK_PHOTOS, photo, type Attraction, type Faq, type SiteOrder } from './siteApi';

type Tab = 'pedidos' | 'conteudo' | 'config';
interface Settings {
  org_id: string; enabled: boolean; public_slug: string | null; sales_whatsapp: string | null; sales_email: string | null; address: string | null;
  hero_title: string | null; hero_subtitle: string | null; about: string | null; notice: string | null; attractions: Attraction[]; faq: Faq[];
  hero_images: string[]; social: { instagram?: string; facebook?: string; youtube?: string }; pix_enabled: boolean; updated_at?: string;
  card_enabled: boolean; card_max_installments: number; pix_discount_pct: number; company_doc: string | null;
}
type Order = SiteOrder & { id: string; holder_cpf: string; holder_email: string; holder_phone: string; member_id: string | null; error_message: string | null; dependents: unknown[] };
const ORDER_COLS = 'id, code, status, plan_name, people, amount_cents, list_cents, payment_method, holder_name, holder_cpf, holder_email, holder_phone, created_at, due_date, paid_at, member_id, error_message, dependents';
const SETTINGS_COLS = 'org_id, enabled, public_slug, sales_whatsapp, sales_email, address, hero_title, hero_subtitle, about, notice, attractions, faq, hero_images, social, pix_enabled, card_enabled, card_max_installments, pix_discount_pct, company_doc, updated_at';
const EMPTY: Omit<Settings, 'org_id'> = {
  enabled: false, public_slug: 'amai', sales_whatsapp: null, sales_email: null, address: null, hero_title: null, hero_subtitle: null, about: null,
  notice: null, attractions: [], faq: [], hero_images: [], social: {}, pix_enabled: true,
  card_enabled: false, card_max_installments: 12, pix_discount_pct: 0, company_doc: null,
};
const btn = 'inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50';
const maskCpf = (c: string) => `***.***.${c.slice(6, 9)}-${c.slice(9)}`;
const fmtDT = (s: string) => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export default function SiteAdminPage() {
  const perms = usePermission();
  const canManage = perms.can('site.manage');
  const [tab, setTab] = useState<Tab>('pedidos');
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Globe className="h-6 w-6 text-[var(--accent-primary)]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-page-title text-[var(--color-text-primary)]">Site e vendas</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">Pedidos de passaporte feitos no site, textos, fotos e configuração.</p>
        </div>
      </header>
      <TabsBar<Tab> value={tab} onChange={setTab} tabs={[
        { key: 'pedidos', label: 'Pedidos', icon: <ShoppingBag className="h-4 w-4" /> },
        { key: 'conteudo', label: 'Textos e fotos', icon: <ImagePlus className="h-4 w-4" /> },
        { key: 'config', label: 'Configuração', icon: <Globe className="h-4 w-4" /> },
      ]} />
      {tab === 'pedidos' ? <Orders canManage={canManage} /> : <SettingsEditor tab={tab} canManage={canManage} />}
    </div>
  );
}

// ============================================================================ pedidos
function Orders({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Order[] | null>(null);
  const [status, setStatus] = useState<string>('todos');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<Order | null>(null);
  const load = useCallback(async () => {
    let qb = getSupabase().from('site_orders').select(ORDER_COLS).order('created_at', { ascending: false }).limit(300);
    if (status !== 'todos') qb = qb.eq('status', status);
    const { data, error } = await qb;
    if (error) { toast.error(`Não foi possível carregar os pedidos: ${error.message}`); setRows([]); return; }
    setRows((data ?? []) as Order[]);
  }, [status]);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase(); const d = t.replace(/\D/g, '');
    return (rows ?? []).filter((o) => !t || o.code.toLowerCase().includes(t) || o.holder_name.toLowerCase().includes(t) || (d.length >= 3 && (o.holder_cpf.includes(d) || o.holder_phone.includes(d))));
  }, [rows, q]);
  const paidSum = shown.filter((o) => o.status === 'pago').reduce((a, o) => a + o.amount_cents, 0);
  const cancel = async (o: Order) => {
    const { data, error } = await getSupabase().from('site_orders').update({ status: 'cancelado' }).eq('id', o.id).eq('status', 'aguardando_pagamento').select('id');
    setConfirm(null);
    if (error || !data?.length) { toast.error(error?.message ?? 'O pedido mudou de situação. Recarregue.'); return; }
    toast.success(`Pedido ${o.code} cancelado.`); void load();
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Situação" className={`${inputCls} w-auto`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="todos">Todas as situações</option>
          {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <input className={`${inputCls} w-full max-w-xs`} placeholder="Buscar código, nome, CPF ou celular" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className={btn} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Atualizar</button>
        <span className="ml-auto text-sm text-[var(--color-text-secondary)]">{shown.length} pedido(s) · pagos {brl(paidSum)}</span>
      </div>
      {!rows ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--accent-primary)]" /></div> : !shown.length ? (
        <p className={`${boxCls} p-6 text-sm text-[var(--color-text-secondary)]`}>Nenhum pedido.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((o) => (
            <li key={o.id} className={`${boxCls} flex flex-wrap items-center gap-x-4 gap-y-2 p-3`}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-[var(--color-text-primary)]">{o.holder_name} <span className="font-normal text-[var(--color-text-muted)]">· CPF {maskCpf(o.holder_cpf)}</span></p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {o.code} · {o.payment_method === 'card' ? 'Cartão' : 'Pix'} · {fmtDT(o.created_at)} · {o.plan_name} · {o.people} pessoa(s){o.dependents?.length ? ` · ${o.dependents.length} dependente(s) informados` : ''}
                </p>
                {o.error_message && <p className="mt-1 text-xs font-medium text-[var(--color-error)]">{o.error_message}</p>}
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ORDER_STATUS[o.status].cls}`}>{ORDER_STATUS[o.status].label}</span>
              <span className="w-28 text-right font-semibold text-[var(--color-text-primary)]">{brl(o.amount_cents)}</span>
              {o.member_id && <Link to={`/socios/${o.member_id}`} className={btn}>Ver sócio</Link>}
              {canManage && o.status === 'aguardando_pagamento' && <button type="button" className={btn} onClick={() => setConfirm(o)}>Cancelar</button>}
            </li>
          ))}
        </ul>
      )}
      {confirm && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/50 p-4" role="dialog" aria-modal>
          <div className={`${boxCls} w-full max-w-sm p-5`}>
            <p className="font-semibold text-[var(--color-text-primary)]">Cancelar o pedido {confirm.code}?</p>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">O Pix deste pedido não deve mais ser pago. Se já foi pago, o sistema registra o pagamento mesmo assim.</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setConfirm(null)}>Voltar</button>
              <button type="button" className="h-9 rounded-[var(--radius-control)] bg-[var(--color-error)] px-3 text-sm font-semibold text-white" onClick={() => void cancel(confirm)}>Cancelar pedido</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================ textos, fotos e configuração
async function uploadSitePhoto(file: File): Promise<string> {
  const org = await currentOrgId();
  if (!org) throw new Error('Sessão expirada. Entre de novo.');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Não foi possível ler a imagem.'))), 'image/jpeg', 0.82));
  const path = `${org}/${crypto.randomUUID()}.jpg`;
  const sb = getSupabase();
  const { error } = await sb.storage.from('whatsapp-hub-site').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw new Error(error.message);
  return sb.storage.from('whatsapp-hub-site').getPublicUrl(path).data.publicUrl;
}

function PhotoPick({ src, onPick, disabled, label }: { src: string; onPick: (url: string) => void; disabled: boolean; label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className={`group relative block aspect-[4/5] w-full overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-card)] ${disabled ? '' : 'cursor-pointer'}`}>
      <img src={src} alt={label} className="h-full w-full object-cover" />
      {!disabled && (
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/55 py-1.5 text-xs font-semibold text-white">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} Trocar foto
        </span>
      )}
      <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={disabled || busy} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        setBusy(true);
        try { onPick(await uploadSitePhoto(f)); } catch (err) { toast.error(err instanceof Error ? err.message : 'Falha ao enviar a foto.'); } finally { setBusy(false); }
      }} />
    </label>
  );
}

function SettingsEditor({ tab, canManage }: { tab: 'conteudo' | 'config'; canManage: boolean }) {
  const [orig, setOrig] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    const org = await currentOrgId();
    const { data, error } = await getSupabase().from('site_settings').select(SETTINGS_COLS).maybeSingle();
    if (error) { toast.error(`Não foi possível carregar: ${error.message}`); return; }
    const s = (data as Settings | null) ?? ({ org_id: org ?? '', ...EMPTY } as Settings);
    setOrig(s); setForm(s);
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!form || !orig) return <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--accent-primary)]" /></div>;
  const dirty = JSON.stringify(form) !== JSON.stringify(orig);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm({ ...form, [k]: v });
  const txt = (k: keyof Settings) => (form[k] as string | null) ?? '';
  const ro = !canManage;
  const atr: Attraction[] = form.attractions.length ? form.attractions : PARK_PHOTOS.map((p) => ({ title: p.title, image: photo(p.key, true) }));
  const setAtr = (list: Attraction[]) => set('attractions', list);
  const defHero = [photo('complexo-toboaguas'), photo('funil', true), photo('bubuia', true)];
  const siteUrl = `${window.location.origin}/site/${form.public_slug || 'amai'}`;

  const save = async () => {
    if (form.public_slug && !/^[a-z0-9-]{2,40}$/.test(form.public_slug)) { toast.error('Apelido do site: só letras minúsculas, números e hífen (2 a 40).'); return; }
    const bad = Object.values(form.social ?? {}).find((u) => u && !/^https:\/\/[^\s]+$/.test(u));
    if (bad) { toast.error('Links das redes sociais precisam começar com https://'); return; }
    const wa = (form.sales_whatsapp ?? '').replace(/\D/g, '');
    if (wa && !/^\d{10,13}$/.test(wa)) { toast.error('WhatsApp de vendas: DDD + número (pode ter o 55 na frente).'); return; }
    setSaving(true);
    const { updated_at: _u, ...payload } = { ...form, sales_whatsapp: wa || null, attractions: form.attractions.filter((a) => a.title?.trim()), faq: form.faq.filter((f) => f.q.trim() && f.a.trim()) };
    const sb = getSupabase();
    const res = orig.updated_at
      ? await sb.from('site_settings').update(payload).eq('org_id', form.org_id).eq('updated_at', orig.updated_at).select(SETTINGS_COLS)
      : await sb.from('site_settings').insert(payload).select(SETTINGS_COLS);
    setSaving(false);
    if (res.error) { toast.error(/public_slug/.test(res.error.message) ? 'Este apelido já é usado por outro site.' : res.error.message); return; }
    if (!res.data?.length) { toast.error('Outra pessoa alterou o site. Recarregando…'); void load(); return; }
    const s = res.data[0] as Settings; setOrig(s); setForm(s); toast.success('Site salvo.');
  };

  return (
    <div className="flex flex-col gap-4">
      {ro && <Notice tone="warn">Você pode ver, mas não alterar (falta a permissão “Configurar o site”).</Notice>}
      {tab === 'config' ? (
        <>
          <Card title="Site">
            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex items-center gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" disabled={ro} checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Site no ar</label>
              <label className="flex items-center gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" disabled={ro} checked={form.pix_enabled} onChange={(e) => set('pix_enabled', e.target.checked)} /> Vender pelo site (Pix)</label>
              <label className="flex items-center gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" disabled={ro} checked={form.card_enabled} onChange={(e) => set('card_enabled', e.target.checked)} /> Vender pelo site (cartão — Getnet)</label>
              <Field label="Desconto no Pix (%)" help="0 = sem desconto. O site mostra o preço da tabela e o valor com desconto no Pix.">
                <input className={inputCls} disabled={ro} type="number" min={0} max={30} step={0.5} value={form.pix_discount_pct ?? 0}
                  onChange={(e) => set('pix_discount_pct', Math.min(30, Math.max(0, Number(e.target.value) || 0)))} />
              </Field>
              <Field label="Cartão: mostrar “em até”" help="Só o que o site MOSTRA. Quem define as parcelas de verdade é a configuração da Getnet.">
                <select className={inputCls} disabled={ro} value={form.card_max_installments ?? 12} onChange={(e) => set('card_max_installments', Number(e.target.value))}>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? 'À vista' : `${n}x sem juros`}</option>)}
                </select>
              </Field>
              <Field label="CNPJ / razão social no rodapé" className="md:col-span-2"><input className={inputCls} disabled={ro} maxLength={200} value={txt('company_doc')} onChange={(e) => set('company_doc', e.target.value || null)} placeholder="AMAI Park · CNPJ 00.000.000/0000-00" /></Field>
              <Field label="Apelido do site (endereço)" help="Fica no endereço: /site/apelido"><input className={inputCls} disabled={ro} value={txt('public_slug')} onChange={(e) => set('public_slug', e.target.value.toLowerCase())} /></Field>
              <Field label="Endereço do site">
                <a href={siteUrl} target="_blank" rel="noreferrer" className="flex h-10 items-center gap-1 truncate text-sm font-medium text-[var(--accent-primary)]">{siteUrl} <ExternalLink className="h-3.5 w-3.5 shrink-0" /></a>
              </Field>
              <Field label="WhatsApp de vendas"><input className={inputCls} disabled={ro} inputMode="tel" value={txt('sales_whatsapp')} onChange={(e) => set('sales_whatsapp', e.target.value)} placeholder="68999999999" /></Field>
              <Field label="E-mail de contato"><input className={inputCls} disabled={ro} value={txt('sales_email')} onChange={(e) => set('sales_email', e.target.value || null)} /></Field>
              <Field label="Endereço do parque" className="md:col-span-2"><input className={inputCls} disabled={ro} value={txt('address')} onChange={(e) => set('address', e.target.value || null)} /></Field>
              {(['instagram', 'facebook', 'youtube'] as const).map((k) => (
                <Field key={k} label={`Link do ${k === 'youtube' ? 'YouTube' : k[0].toUpperCase() + k.slice(1)}`}>
                  <input className={inputCls} disabled={ro} placeholder="https://…" value={form.social?.[k] ?? ''}
                    onChange={(e) => set('social', { ...(form.social ?? {}), [k]: e.target.value.trim() || undefined })} />
                </Field>
              ))}
            </div>
          </Card>
          <Notice>
            O pagamento usa a mesma conta ASAAS do Financeiro (Financeiro → Configurações → Cobrança ASAAS). O aviso de pagamento chega pelo mesmo
            webhook do ASAAS que o Financeiro já usa. Quando o Pix é pago, o sócio é criado sozinho em Sócios como “aguardando documentos” para a
            equipe conferir. Cartão de crédito: Getnet (Configurações → Integrações → Getnet). O cliente paga na tela da própria Getnet; o aviso
            volta sozinho e o sócio é criado do mesmo jeito.
          </Notice>
          <Notice>Só aparecem no site os planos <b>ativos</b> com o canal <b>Site</b> marcado em Planos e passaportes e com preço vigente.</Notice>
        </>
      ) : (
        <>
          <Card title="Capa">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Título" help="Vazio = “Aqui é lugar de estar junto.”"><input className={inputCls} disabled={ro} maxLength={120} value={txt('hero_title')} onChange={(e) => set('hero_title', e.target.value || null)} /></Field>
              <Field label="Aviso no topo (opcional)" help="Ex.: horário especial, parque fechado para manutenção…"><input className={inputCls} disabled={ro} maxLength={300} value={txt('notice')} onChange={(e) => set('notice', e.target.value || null)} /></Field>
              <Field label="Subtítulo" className="md:col-span-2"><textarea className={`${inputCls} h-20 py-2`} disabled={ro} maxLength={300} value={txt('hero_subtitle')} onChange={(e) => set('hero_subtitle', e.target.value || null)} /></Field>
            </div>
            <p className="mb-2 mt-4 text-xs font-medium text-[var(--color-text-secondary)]">Fotos da capa</p>
            <div className="grid max-w-md grid-cols-3 gap-3">
              {defHero.map((d, i) => (
                <PhotoPick key={i} label={`Foto ${i + 1} da capa`} disabled={ro} src={form.hero_images[i] || d}
                  onPick={(url) => { const h = [...defHero.map((x, j) => form.hero_images[j] || x)]; h[i] = url; set('hero_images', h); }} />
              ))}
            </div>
          </Card>

          <Card title="Atrações" actions={!ro && <button type="button" className={btn} onClick={() => setAtr([...atr, { title: 'Nova atração', image: photo('arvores', true) }])}><Plus className="h-4 w-4" /> Incluir</button>}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {atr.map((a, i) => (
                <div key={i} className="flex gap-3 rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-2">
                  <div className="w-24 shrink-0"><PhotoPick label={a.title} disabled={ro} src={a.image || photo('arvores', true)} onPick={(url) => setAtr(atr.map((x, j) => (j === i ? { ...x, image: url } : x)))} /></div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <input aria-label="Título da atração" className={inputCls} disabled={ro} maxLength={60} value={a.title} onChange={(e) => setAtr(atr.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                    <textarea aria-label="Texto da atração" className={`${inputCls} h-16 py-1.5 text-xs`} disabled={ro} maxLength={200} placeholder="Texto curto (opcional)" value={a.text ?? ''} onChange={(e) => setAtr(atr.map((x, j) => (j === i ? { ...x, text: e.target.value || undefined } : x)))} />
                    {!ro && (
                      <div className="flex gap-1">
                        <button type="button" aria-label="Subir" className={btn} disabled={i === 0} onClick={() => { const l = [...atr]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; setAtr(l); }}><ArrowUp className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label="Descer" className={btn} disabled={i === atr.length - 1} onClick={() => { const l = [...atr]; [l[i + 1], l[i]] = [l[i], l[i + 1]]; setAtr(l); }}><ArrowDown className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label="Tirar" className={`${btn} ml-auto text-[var(--color-error)]`} onClick={() => setAtr(atr.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card title="Quem somos">
            <textarea className={`${inputCls} h-32 py-2`} disabled={ro} maxLength={3000} placeholder="Texto sobre o parque (vazio = a seção não aparece)" value={txt('about')} onChange={(e) => set('about', e.target.value || null)} />
          </Card>

          <Card title="Perguntas frequentes" actions={!ro && <button type="button" className={btn} onClick={() => set('faq', [...form.faq, { q: '', a: '' }])}><Plus className="h-4 w-4" /> Incluir</button>}>
            {!form.faq.length && <p className="text-sm text-[var(--color-text-secondary)]">Nenhuma pergunta (a seção não aparece no site).</p>}
            <div className="flex flex-col gap-3">
              {form.faq.map((f, i) => (
                <div key={i} className="grid gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-2 md:grid-cols-[1fr_1.6fr_auto]">
                  <input aria-label="Pergunta" className={inputCls} disabled={ro} maxLength={160} placeholder="Pergunta" value={f.q} onChange={(e) => set('faq', form.faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} />
                  <textarea aria-label="Resposta" className={`${inputCls} h-20 py-2`} disabled={ro} maxLength={1000} placeholder="Resposta" value={f.a} onChange={(e) => set('faq', form.faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} />
                  {!ro && <button type="button" aria-label="Tirar pergunta" className={`${btn} text-[var(--color-error)]`} onClick={() => set('faq', form.faq.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
      {canManage && <SaveBar dirty={dirty || !orig.updated_at} saving={saving} onSave={() => void save()} onDiscard={() => setForm(orig)} label={orig.updated_at ? 'Salvar site' : 'Criar site'} />}
    </div>
  );
}
