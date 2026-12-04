// Parque → Site e vendas (03/12/2026): central do site no modelo aprovado (02-PAINEL-CRM/01-visao-geral-aprovada.png).
// Abas: Visão geral · Páginas e conteúdo · Banners e mídia · Produtos · Pedidos · Checkout · Configurações (04/12/2026: visual novo do Gabriel).
// Conteúdo = rascunho → Publicar (versão no histórico, dá para restaurar). Configurações valem na hora (com trilha em site_audit).
// Preços, lotes, vigência e contrato ficam em Planos e passaportes — aqui só atalhos.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  CloudUpload, CreditCard, ExternalLink, Eye, FileText, History, Home, Image as ImageIcon, Loader2, Monitor, MoreVertical, Package, Settings2,
  ShoppingCart, Smartphone, Undo2,
} from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { Notice } from '../socios/formParts';
import { boxCls } from '../socios/sociosShared';
import { fmtDT, rpcError, siteUrl, useSiteCms, type Cms, type HistoryRow } from './admin/cms';
import { btn, btnPrimary, Modal, pathFor } from './admin/ui';
import { OverviewTab, shopUrl } from './admin/OverviewTab';
import { ProductsTab } from './admin/ProductsTab';
import { PagesTab } from './admin/PagesTab';
import { AppearanceTab } from './admin/AppearanceTab';
import { CheckoutTab } from './admin/CheckoutTab';
import { OrdersTab } from './admin/OrdersTab';
import { SettingsTab } from './admin/SettingsTab';

export type AdminTab = 'visao' | 'paginas' | 'aparencia' | 'produtos' | 'pedidos' | 'checkout' | 'config';
const TABS: AdminTab[] = ['visao', 'paginas', 'aparencia', 'produtos', 'pedidos', 'checkout', 'config'];

export default function SiteAdminPage() {
  const perms = usePermission();
  const canManage = perms.can('site.manage');
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.includes(sp.get('aba') as AdminTab) ? sp.get('aba') : 'visao') as AdminTab;
  const page = sp.get('pagina');
  const go = (t: AdminTab, extra?: Record<string, string>) => setSp({ aba: t, ...(extra ?? {}) }, { replace: false });
  const cms = useSiteCms();
  const [preview, setPreview] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [menu, setMenu] = useState(false);

  const openPreview = async (path = '') => {
    if (cms.dirty && canManage) {
      try { await cms.saveDraft(); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); return; }
    }
    setPreview(path);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <ShoppingCart className="h-9 w-9 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.8} />
        <div className="min-w-0 flex-1">
          <h1 className="text-page-title text-[var(--color-text-primary)]">Site e Vendas</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">Gerencie a loja online, conteúdos, produtos, banners e configurações do site.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {cms.settings && (
            <a href={shopUrl(cms.settings)} target="_blank" rel="noreferrer" className="inline-flex h-10 max-w-full items-center overflow-hidden rounded-full border border-[var(--color-border-card)] bg-[var(--color-accent-subtle)] text-sm font-semibold text-[var(--accent-primary)] hover:border-[var(--accent-primary)]">
              <span className="inline-flex items-center gap-1.5 px-4">Ver loja<ExternalLink className="h-4 w-4" /></span>
              <span className="hidden truncate border-l border-[var(--color-border-card)] bg-[var(--color-surface)] px-4 leading-10 sm:block">{shopUrl(cms.settings).replace(/^https?:\/\//, '')}</span>
            </a>
          )}
          <button type="button" className={`${btn} h-10 px-4`} onClick={() => void openPreview(page ? pathFor(page) : '')} disabled={!cms.cms}>
            <Eye className="h-4 w-4" /> Prévia
          </button>
          {canManage && (
            <button type="button" className={btnPrimary} disabled={!cms.cms || (!cms.dirty && !cms.hasUnpublished)} onClick={() => setPublishing(true)}>
              <CloudUpload className="h-4 w-4" /> Publicar alterações
            </button>
          )}
          <div className="relative">
            <button type="button" aria-label="Mais opções" className={`${btn} h-10 w-10 justify-center px-0`} onClick={() => setMenu((v) => !v)}><MoreVertical className="h-4 w-4" /></button>
            {menu && (
              <div className={`${boxCls} absolute right-0 top-11 z-30 w-60 p-1 shadow-lg`} onMouseLeave={() => setMenu(false)}>
                <MenuItem icon={<History className="h-4 w-4" />} label="Histórico de publicações" onClick={() => { setMenu(false); setHistory(true); }} />
                <MenuItem icon={<ExternalLink className="h-4 w-4" />} label="Abrir o site publicado" onClick={() => { setMenu(false); window.open(cms.settings ? shopUrl(cms.settings) : siteUrl(null), '_blank', 'noopener'); }} />
                {canManage && (
                  <MenuItem icon={<Undo2 className="h-4 w-4" />} label="Descartar rascunho" disabled={!cms.hasUnpublished && !cms.dirty} onClick={async () => {
                    setMenu(false);
                    if (!window.confirm('Descartar todas as alterações do rascunho e voltar ao que está publicado?')) return;
                    const { error } = await getSupabase().rpc('site_content_discard');
                    if (error) toast.error(rpcError(error)); else { toast.success('Rascunho descartado.'); void cms.load(); }
                  }} />
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <nav role="tablist" aria-label="Seções do site" className="flex max-w-full gap-2 overflow-x-auto pb-1">
        {([
          ['visao', 'Visão geral', Home], ['paginas', 'Páginas e Conteúdo', FileText], ['aparencia', 'Banners e Mídia', ImageIcon], ['produtos', 'Produtos', Package],
          ['pedidos', 'Pedidos', ShoppingCart], ['checkout', 'Checkout', CreditCard], ['config', 'Configurações', Settings2],
        ] as Array<[AdminTab, string, typeof Home]>).map(([k, l, I]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => go(k)}
            className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors ${tab === k ? 'border-[var(--accent-fill)] bg-[var(--accent-fill)] text-white shadow-sm' : 'border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:border-[var(--accent-primary)]'}`}>
            <I className="h-[18px] w-[18px]" />{l}{k === 'paginas' && cms.dirty && <Dot />}
          </button>
        ))}
      </nav>

      {cms.loadErr ? <Notice tone="bad">{cms.loadErr}</Notice>
        : !cms.cms || !cms.draft ? (
          tab === 'pedidos' ? <OrdersTab canManage={canManage} /> : tab === 'produtos' ? <ProductsTab cms={cms} /> : <div className="grid h-48 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--accent-primary)]" /></div>
        ) : (
          <>
            {!canManage && tab !== 'visao' && tab !== 'pedidos' && tab !== 'produtos' && <Notice tone="warn">Você pode ver, mas não alterar (falta a permissão “Configurar o site”).</Notice>}
            {(cms.dirty || cms.hasUnpublished) && tab !== 'visao' && tab !== 'produtos' && tab !== 'pedidos' && canManage && (
              <Notice tone="warn">{cms.dirty ? 'Há alterações não salvas no rascunho.' : 'O rascunho tem alterações ainda não publicadas.'} O público continua vendo a versão publicada até você clicar em <b>Publicar alterações</b>.</Notice>
            )}
            {tab === 'visao' && <OverviewTab cms={cms} canManage={canManage} go={go} onPreview={(p) => void openPreview(p)} />}
            {tab === 'paginas' && <PagesTab cms={cms} canManage={canManage} page={page} setPage={(p) => go('paginas', p ? { pagina: p } : undefined)} onPreview={(p) => void openPreview(p)} />}
            {tab === 'aparencia' && <AppearanceTab cms={cms} canManage={canManage} />}
            {tab === 'checkout' && <CheckoutTab cms={cms} canManage={canManage} onPreview={(p) => void openPreview(p)} />}
            {tab === 'produtos' && <ProductsTab cms={cms} />}
            {tab === 'pedidos' && <OrdersTab canManage={canManage} />}
            {tab === 'config' && <SettingsTab cms={cms} canManage={canManage} />}
          </>
        )}

      {preview !== null && <PreviewDialog slug={cms.settings?.public_slug ?? 'amai'} path={preview} onClose={() => setPreview(null)} />}
      {history && <HistoryDialog cms={cms} canManage={canManage} onClose={() => setHistory(false)} />}
      {publishing && <PublishDialog cms={cms} onClose={() => setPublishing(false)} />}
    </div>
  );
}

function Dot() { return <span className="ml-1 inline-block h-2 w-2 rounded-full bg-[var(--color-warning)]" aria-label="alterações não salvas" />; }

function MenuItem({ icon, label, onClick, disabled }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2 rounded-[var(--radius-control)] px-3 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-40">
      {icon}{label}
    </button>
  );
}

// Prévia do RASCUNHO em computador (1440) ou celular (390), na página escolhida.
function PreviewDialog({ slug, path, onClose }: { slug: string; path: string; onClose: () => void }) {
  const [mode, setMode] = useState<'desk' | 'mob'>('desk');
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth; setScale(mode === 'desk' ? Math.min(1, w / 1440) : 1); });
    ro.observe(el); return () => ro.disconnect();
  }, [mode]);
  const w = mode === 'desk' ? 1440 : 390;
  const src = `/site/${slug}${path ? `/${path}` : ''}?previa=1`;
  return (
    <Modal title="Prévia do site (rascunho)" onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={mode === 'desk'} className={`${btn} ${mode === 'desk' ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : ''}`} onClick={() => setMode('desk')}><Monitor className="h-4 w-4" /> Computador</button>
        <button type="button" aria-pressed={mode === 'mob'} className={`${btn} ${mode === 'mob' ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : ''}`} onClick={() => setMode('mob')}><Smartphone className="h-4 w-4" /> Celular</button>
        <a className={`${btn} ml-auto`} href={src} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Abrir em outra aba</a>
      </div>
      <div ref={box} className="w-full overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface-hover)]">
        <div style={{ width: w * scale, height: 760, margin: '0 auto' }}>
          <iframe title="Prévia do site" src={src} style={{ width: w, height: 760 / scale, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0, background: '#fff' }} />
        </div>
      </div>
    </Modal>
  );
}

function PublishDialog({ cms, onClose }: { cms: Cms; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pub = async () => {
    setBusy(true);
    try {
      if (cms.dirty) await cms.saveDraft();
      const { data, error } = await getSupabase().rpc('site_content_publish', { p_note: note.trim() || null });
      if (error) throw new Error(rpcError(error));
      toast.success(`Publicado (versão ${(data as { version: number }).version}). O site já mostra as alterações.`);
      await cms.load(); onClose();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Publicar alterações" onClose={onClose}>
      <p className="text-sm text-[var(--color-text-secondary)]">O rascunho vira a versão publicada e o público passa a ver na hora. A versão atual fica no histórico (dá para restaurar).</p>
      <label className="mt-4 block text-sm font-medium text-[var(--color-text-primary)]">Nota da publicação (opcional)
        <input className="mt-1 h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: troca da foto da capa" />
      </label>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={btn} onClick={onClose}>Voltar</button>
        <button type="button" className={btnPrimary} disabled={busy} onClick={() => void pub()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />} Publicar agora</button>
      </div>
    </Modal>
  );
}

function HistoryDialog({ cms, canManage, onClose }: { cms: Cms; canManage: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [audit, setAudit] = useState<Array<{ id: number; at: string; action: string; detail: Record<string, unknown> }>>([]);
  useEffect(() => {
    const sb = getSupabase();
    void sb.from('site_content_history').select('id, version, note, published_at, published_by, restored_from').order('version', { ascending: false }).limit(50)
      .then(({ data }) => setRows((data ?? []) as HistoryRow[]));
    void sb.from('site_audit').select('id, at, action, detail').order('at', { ascending: false }).limit(40).then(({ data }) => setAudit((data ?? []) as typeof audit));
  }, []);
  const restore = async (v: number) => {
    if (!window.confirm(`Copiar a versão ${v} para o rascunho? Depois revise e publique.`)) return;
    const { error } = await getSupabase().rpc('site_content_restore', { p_version: v });
    if (error) { toast.error(rpcError(error)); return; }
    toast.success(`Versão ${v} copiada para o rascunho. Confira na prévia e publique.`); await cms.load(); onClose();
  };
  const ACT: Record<string, string> = { publicado: 'Publicação', versao_restaurada_no_rascunho: 'Versão restaurada no rascunho', rascunho_descartado: 'Rascunho descartado', configuracao_alterada: 'Configuração alterada', midia_enviada: 'Mídia enviada', midia_removida: 'Mídia removida', midia_restaurada: 'Mídia restaurada', pedido_conferido: 'Pedido conferido no gateway' };
  return (
    <Modal title="Histórico de publicações" onClose={onClose}>
      {!rows ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[var(--color-text-primary)]">Versão {r.version}{r.version === cms.cms?.published_version && <span className="ml-2 rounded-full bg-[rgba(34,197,94,0.14)] px-2 py-0.5 text-xs font-semibold text-[#15803d]">no ar</span>}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">{fmtDT(r.published_at)}{r.note ? ` · ${r.note}` : ''}</p>
              </div>
              {canManage && <button type="button" className={btn} onClick={() => void restore(r.version)}><Undo2 className="h-4 w-4" /> Restaurar</button>}
            </li>
          ))}
        </ul>
      )}
      {audit.length > 0 && (
        <>
          <p className="mt-5 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">Trilha de alterações</p>
          <ul className="mt-2 space-y-1 text-xs text-[var(--color-text-secondary)]">
            {audit.map((a) => (
              <li key={a.id}>{fmtDT(a.at)} — {ACT[a.action] ?? a.action}{Array.isArray(a.detail?.campos) ? `: ${(a.detail.campos as string[]).join(', ')}` : a.detail?.versao ? ` (versão ${String(a.detail.versao)})` : a.detail?.code ? ` (${String(a.detail.code)}: ${String(a.detail.result ?? '')})` : ''}</li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
