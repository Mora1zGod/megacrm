// Site e Vendas → Produtos (04/12/2026, modelo "Produtos da Loja" do Gabriel). O que a loja vende hoje são os PLANOS/PASSAPORTES:
// dados de soc_plans_overview() (preço vigente da tabela versionada, lotes, pessoas), vendas de 7 dias de site_orders.
// Criar/editar/preço/canal de venda continuam em Planos e passaportes (aqui são atalhos) — nada de cadastro paralelo.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CircleDollarSign, Download, ExternalLink, FolderOpen, Layers, Loader2, Package, Pencil, Plus, Search,
  ShoppingCart, Star, Tag,
} from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { exportExcel } from '@/lib/table-export';
import { boxCls, CHANNEL, FAMILY, type Plan } from '../../socios/sociosShared';
import { brl, termLabel } from '../siteApi';
import type { Cms } from './cms';
import { btn, fieldCls, Panel, Pill } from './ui';

type Row = Plan & { members_active: number; price_min: number | null; price_max: number | null; lotes: number[]; people_range: [number | null, number | null] | null };
type Situ = '' | 'site' | 'fora';
const PAGE_OPTS = [8, 20, 50];
const FAM_COLOR: Record<string, string> = { prime: '#D99A00', infinity: '#7C3AED', amai10: '#0057D6', vitalicio: '#0E9F6E', outro: '#64748B' };

export function ProductsTab({ cms }: { cms: Cms }) {
  const nav = useNavigate();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sales, setSales] = useState<{ cur: { n: number; c: number }; prev: { n: number; c: number } } | null>(null);
  const [fam, setFam] = useState('');
  const [q, setQ] = useState('');
  const [situ, setSitu] = useState<Situ>('');
  const [per, setPer] = useState(8);
  const [page, setPage] = useState(0);
  useEffect(() => {
    void getSupabase().rpc('soc_plans_overview').then(({ data, error }) => {
      if (error) { setErr(/permiss/i.test(error.message) ? 'Sem permissão para ver os planos (falta "Ver sócios").' : error.message); setRows([]); return; }
      setRows(((data ?? []) as Row[]).filter((r) => r.commercial_status !== 'arquivado'));
    });
    const since = new Date(Date.now() - 14 * 86400_000).toISOString();
    void getSupabase().from('site_orders').select('status, paid_at, amount_cents, paid_cents').eq('status', 'pago').gte('paid_at', since).limit(5000).then(({ data }) => {
      const now = Date.now(); const cur = { n: 0, c: 0 }; const prev = { n: 0, c: 0 };
      for (const r of (data ?? []) as Array<{ paid_at: string; amount_cents: number; paid_cents: number | null }>) {
        const t = now - Date.parse(r.paid_at); const b = t <= 7 * 86400_000 ? cur : prev;
        b.n += 1; b.c += r.paid_cents ?? r.amount_cents;
      }
      setSales({ cur, prev });
    });
  }, []);
  const onSite = (r: Row) => r.commercial_status === 'ativo' && (r.sale_channels ?? []).includes('site');
  const fams = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) m.set(r.family, (m.get(r.family) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!fam || r.family === fam) && (!situ || (situ === 'site' ? onSite(r) : !onSite(r)))
      && (!t || `${r.name} ${FAMILY[r.family]} ${r.summary ?? ''} ${r.contract_version ?? ''}`.toLowerCase().includes(t)))
      .sort((a, b) => Number(onSite(b)) - Number(onSite(a)) || (a.site_order ?? 999) - (b.site_order ?? 999) || a.name.localeCompare(b.name, 'pt-BR'));
  }, [rows, fam, situ, q]);
  useEffect(() => { setPage(0); }, [fam, situ, q, per]);
  const pages = Math.max(1, Math.ceil(list.length / per));
  const shown = list.slice(page * per, page * per + per);
  const featured = cms.settings?.featured_plan_id;
  const delta = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : null);
  const price = (r: Row) => (r.price_min == null ? '—' : r.price_max != null && r.price_max !== r.price_min ? `${brl(r.price_min)} a ${brl(r.price_max)}` : brl(r.price_min));
  const people = (r: Row) => { const pr = r.people_range; if (!pr || pr[0] == null) return '—'; return pr[0] === pr[1] ? `${pr[0]}` : `${pr[0]} a ${pr[1]}`; };
  const doExport = () => void exportExcel(`produtos-loja-${new Date().toISOString().slice(0, 10)}`, 'Produtos', ['Produto', 'Categoria', 'Preço mínimo', 'Preço máximo', 'Pessoas', 'Vigência', 'Canais', 'No site', 'Sócios vigentes'],
    list.map((r) => [r.name, FAMILY[r.family], r.price_min != null ? r.price_min / 100 : '', r.price_max != null ? r.price_max / 100 : '', people(r), termLabel(r) ?? '', (r.sale_channels ?? []).map((c) => CHANNEL[c]).join(', '), onSite(r) ? 'Sim' : 'Não', r.members_active]));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<Package className="h-6 w-6" />} color="#0057D6" value={rows ? String(rows.filter(onSite).length) : '—'} label="Produtos à venda no site" sub={rows ? `${rows.length} plano(s) cadastrado(s)` : undefined} />
        <Kpi icon={<FolderOpen className="h-6 w-6" />} color="#0EA5E9" value={rows ? String(fams.length) : '—'} label="Categorias" />
        <Kpi icon={<ShoppingCart className="h-6 w-6" />} color="#16A34A" value={sales ? String(sales.cur.n) : '—'} label="Vendas (7 dias)" delta={sales ? delta(sales.cur.n, sales.prev.n) : null} />
        <Kpi icon={<CircleDollarSign className="h-6 w-6" />} color="#D99A00" value={sales ? brl(sales.cur.c) : '—'} label="Faturamento (7 dias)" delta={sales ? delta(sales.cur.c, sales.prev.c) : null} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
        <section className={`${boxCls} grid content-start gap-1 p-4`}>
          <p className="mb-2 flex items-center gap-2 text-base font-semibold text-[var(--color-text-primary)]"><FolderOpen className="h-5 w-5 text-[var(--color-text-secondary)]" />Categorias</p>
          <CatBtn on={!fam} icon={<Tag className="h-4 w-4" />} label="Todas as categorias" n={rows?.length ?? 0} onClick={() => setFam('')} />
          {fams.map(([f, n]) => <CatBtn key={f} on={fam === f} icon={<span className="h-2.5 w-2.5 rounded-full" style={{ background: FAM_COLOR[f] ?? '#64748B' }} />} label={FAMILY[f as keyof typeof FAMILY] ?? f} n={n} onClick={() => setFam(fam === f ? '' : f)} />)}
          <p className="mt-3 text-xs text-[var(--color-text-muted)]">Ingressos Day Use, alimentação e estacionamento do parque ficam no <b>PDV → Produtos e cadastros</b>.</p>
        </section>

        <Panel icon={<Package className="h-5 w-5" />} title={`Produtos (${list.length})`} subtitle="Planos e passaportes. Preço, lote, vigência e canal de venda se editam em Planos e passaportes."
          actions={<div className="flex flex-wrap gap-2"><button type="button" className={btn} disabled={!list.length} onClick={doExport}><Download className="h-4 w-4" />Exportar</button>
            <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-3 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)]" onClick={() => nav('/planos')}><Plus className="h-4 w-4" />Novo produto</button></div>}>
          <div className="mb-3 grid gap-2 md:grid-cols-[minmax(0,1fr)_200px_200px]">
            <label className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <input className={`${fieldCls} pl-9`} placeholder="Buscar produto por nome ou categoria..." aria-label="Buscar produto" value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <select className={fieldCls} aria-label="Categoria" value={fam} onChange={(e) => setFam(e.target.value)}><option value="">Todas as categorias</option>{fams.map(([f]) => <option key={f} value={f}>{FAMILY[f as keyof typeof FAMILY] ?? f}</option>)}</select>
            <select className={fieldCls} aria-label="Status" value={situ} onChange={(e) => setSitu(e.target.value as Situ)}><option value="">Todos os status</option><option value="site">Publicados no site</option><option value="fora">Fora do site</option></select>
          </div>
          {err && <p className="mb-2 text-sm text-[var(--color-error)]">{err}</p>}
          {!rows ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--accent-primary)]" /></div> : (
            <>
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead><tr className="bg-[var(--color-surface-hover)] text-left text-xs text-[var(--color-text-secondary)]">
                    <th className="rounded-l-lg px-3 py-2.5 font-semibold">Produto</th><th className="px-3 py-2.5 font-semibold">Categoria</th><th className="px-3 py-2.5 text-right font-semibold">Preço</th>
                    <th className="px-3 py-2.5 text-center font-semibold">Pessoas</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="rounded-r-lg px-3 py-2.5 text-right font-semibold">Ações</th>
                  </tr></thead>
                  <tbody className="divide-y divide-[var(--color-border-soft)]">
                    {shown.map((r) => {
                      const color = FAM_COLOR[r.family] ?? '#64748B';
                      return (
                        <tr key={r.id} className={onSite(r) ? '' : 'opacity-75'}>
                          <td className="px-3 py-2.5">
                            <span className="flex items-center gap-3">
                              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-white" style={{ background: color }}><Layers className="h-5 w-5" /></span>
                              <span className="min-w-0"><span className="block font-semibold text-[var(--color-text-primary)]">{r.name}{r.id === featured && <Star className="ml-1 inline h-3.5 w-3.5 fill-[#f6c60e] text-[#f6c60e]" aria-label="destaque do site" />}</span>
                                <span className="block truncate text-xs text-[var(--color-text-muted)]">{[termLabel(r), r.lotes?.length ? `lote ${r.lotes.join(', ')}` : null, `v${r.version}`].filter(Boolean).join(' · ')}</span></span>
                            </span>
                          </td>
                          <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: `${color}1a`, color }}><Tag className="h-3.5 w-3.5" />{FAMILY[r.family]}</span></td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{price(r)}</td>
                          <td className="px-3 py-2.5 text-center tabular-nums">{people(r)}</td>
                          <td className="px-3 py-2.5">{onSite(r) ? <Pill tone="ok"><span className="h-2 w-2 rounded-full bg-current" />Publicado</Pill> : r.commercial_status === 'ativo' ? <Pill tone="off">Fora do site</Pill> : <Pill tone="warn">{r.commercial_status === 'legado' ? 'Legado' : r.commercial_status}</Pill>}</td>
                          <td className="px-3 py-2.5"><span className="flex justify-end gap-1">
                            <button type="button" aria-label={`Editar ${r.name}`} title="Editar em Planos e passaportes" className="grid h-9 w-9 place-items-center rounded-lg border border-[var(--color-border-card)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" onClick={() => nav(`/planos/${r.id}`)}><Pencil className="h-4 w-4" /></button>
                            {onSite(r) && <a aria-label={`Ver ${r.name} no site`} title="Ver no site" className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" href={cms.settings?.site_domain ? `https://${cms.settings.site_domain}/amai-prime` : `/site/${cms.settings?.public_slug || 'amai'}/amai-prime`} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /></a>}
                          </span></td>
                        </tr>
                      );
                    })}
                    {!shown.length && <tr><td colSpan={6} className="py-10 text-center text-[var(--color-text-secondary)]">Nenhum produto com esses filtros.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--color-text-secondary)]">
                <span>Mostrando {list.length ? page * per + 1 : 0}–{Math.min(list.length, page * per + per)} de {list.length} produto(s)</span>
                <span className="flex items-center gap-2">
                  <label className="flex items-center gap-2">Itens por página<select className="h-9 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-2" value={per} onChange={(e) => setPer(Number(e.target.value))}>{PAGE_OPTS.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
                  <button type="button" aria-label="Página anterior" className={btn} disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-4 w-4" /></button>
                  <span className="tabular-nums">{page + 1}/{pages}</span>
                  <button type="button" aria-label="Próxima página" className={btn} disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}><ChevronRight className="h-4 w-4" /></button>
                </span>
              </div>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}

function CatBtn({ on, icon, label, n, onClick }: { on: boolean; icon: React.ReactNode; label: string; n: number; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${on ? 'bg-[var(--color-accent-subtle)] font-semibold text-[var(--accent-primary)] shadow-[inset_3px_0_0_var(--accent-primary)]' : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]'}`}>
      <span className="grid w-4 place-items-center">{icon}</span><span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="rounded-full bg-[var(--color-surface-hover)] px-2 text-xs font-semibold tabular-nums text-[var(--color-text-secondary)]">{n}</span>
    </button>
  );
}

function Kpi({ icon, color, value, label, sub, delta }: { icon: React.ReactNode; color: string; value: string; label: string; sub?: string; delta?: number | null }) {
  const up = (delta ?? 0) >= 0;
  return (
    <div className={`${boxCls} flex items-center gap-4 p-4`}>
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl" style={{ background: `${color}1f`, color }}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[26px] font-bold leading-tight tabular-nums text-[var(--color-text-primary)]">{value}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-text-secondary)]">{label}
          {delta != null && Number.isFinite(delta) && <span title="Comparado com os 7 dias anteriores" className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold ${up ? 'bg-[rgba(34,197,94,0.14)] text-[#15803d] [[data-theme=dark]_&]:text-[#4ade80]' : 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]'}`}>{up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}{up ? '+' : '−'}{Math.abs(delta).toFixed(0)}%</span>}
        </p>
        {sub && <p className="text-xs text-[var(--color-text-muted)]">{sub}</p>}
      </div>
    </div>
  );
}
