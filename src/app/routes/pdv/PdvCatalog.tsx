// PDV → Produtos e cadastros (04/12/2026, tela nova no modelo enviado pelo Gabriel): indicadores no topo, pontos de venda à esquerda
// (filtram a lista), produtos com busca, categoria, situação, mais filtros, ordenação, importar/exportar planilha e ⋯ por linha.
// Toda escrita continua nas funções do banco (pdv_product_save / pdv_product_extra_save / pdv_point_save / pdv_stock_adjust).
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDownUp, ChevronDown, ChevronUp, Copy, DoorOpen, Download, Ellipsis, Filter, FolderPlus, ImagePlus, Layers, LayoutGrid, ListChecks, MapPin, Package, Pencil, Plus, Power,
  Search, ShoppingBag, Store, TicketPercent, Upload, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { getSupabase } from '@/lib/supabase';
import { maskMoney, parseBRL } from '@/lib/money';
import { exportExcel } from '@/lib/table-export';
import { POINT_ICON } from './PdvCaixa';
import { catTone, Chip, KpiTile, Menu, ProductThumb } from './pdvUi';
import { brl, db, fmtD, KIND_LABEL, kg, POINT_LABEL, rpc, type Point, type PointKind, type Product, type ProductKind } from './pdvApi';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';
const pick = 'h-10 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] pl-3 pr-8 text-sm text-[var(--color-text-primary)] focus:border-[var(--accent-primary)] focus:outline-none';
const iconBtn = 'grid h-9 w-9 place-items-center rounded-lg border border-[var(--color-border-card)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]';
const SHORT_KIND: Record<ProductKind, string> = { produto: 'Produto', day_use: 'Day Use', estacionamento: 'Estacionamento', recarga: 'Recarga' };
const OFFLINE_MS = 3 * 60_000;
const STEP = 50;

// o produto é vendido neste ponto? (lista de pontos escolhidos; sem lista = todos os pontos do tipo; totem = o que os pontos dele vendem)
// (lista vazia = não vende em lugar nenhum; totem com cardápio montado = só o que está no cardápio dele)
function sellsAt(p: Product, pt: Point, all: Point[]): boolean {
  if (pt.kind === 'totem') {
    if (p.sold_by_weight || (pt.totem_products && !pt.totem_products.includes(p.id))) return false;
    return (pt.totem_sources ?? []).some((id) => { const s = all.find((x) => x.id === id); return !!s && s.kind !== 'totem' && s.is_active && sellsAt(p, s, all); });
  }
  return p.point_kinds.includes(pt.kind) && (p.point_ids == null || p.point_ids.includes(pt.id));
}
// ponto (não totem) de onde o produto sai no totem — mesma ordem do banco (pdv_point_menu_set / _pdv_totem_source)
function totemSource(p: Product, totem: Point, all: Point[]): Point | null {
  if (p.sold_by_weight) return null;
  const cand = all.filter((q) => q.kind !== 'totem' && q.is_active && sellsAt(p, q, all))
    .sort((a, b) => Number((totem.totem_sources ?? []).includes(b.id)) - Number((totem.totem_sources ?? []).includes(a.id)) || a.position - b.position || a.name.localeCompare(b.name));
  return cand[0] ?? null;
}
const priceTxt = (p: Product) => (p.kind === 'recarga' ? 'Valor livre' : p.sold_by_weight ? `${brl(p.price_cents)}/kg` : brl(p.price_cents));
const stockTxt = (p: Product) => (!p.track_stock ? '—' : p.sold_by_weight ? kg(p.stock_qty ?? 0) : (p.stock_qty ?? 0).toLocaleString('pt-BR'));
const pointNames = (p: Product, points: Point[]) =>
  p.point_ids ? (p.point_ids.length ? p.point_ids.map((id) => points.find((x) => x.id === id)?.name ?? '?') : ['Nenhum ponto'])
    : p.point_kinds.map((k) => { const of = points.filter((x) => x.kind === k); return of.length === 1 ? of[0].name : `Todos: ${POINT_LABEL[k]}`; });

function CategoryChip({ cat }: { cat: string | null }) {
  if (!cat) return <span className="text-xs text-[var(--color-text-muted)]">—</span>;
  const [Icon, color] = catTone(cat);
  return <span className="inline-flex max-w-full items-center gap-1.5 truncate rounded-lg px-2.5 py-1 text-xs font-semibold" style={{ background: `${color}1a`, color }}><Icon className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{cat}</span></span>;
}

// catracas/leitores (Control iD) para o indicador do topo — sem permissão de aparelhos o RLS devolve 0 linhas
function useGates() {
  const [g, setG] = useState<{ total: number; online: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void db().from('ponto_devices').select('purpose, is_active, last_seen_at').in('purpose', ['catraca', 'estacionamento'])
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) { setG(null); return; }
        const rows = ((data ?? []) as Array<{ is_active: boolean; last_seen_at: string | null }>).filter((d) => d.is_active);
        setG({ total: rows.length, online: rows.filter((d) => d.last_seen_at && Date.now() - Date.parse(d.last_seen_at) < OFFLINE_MS).length });
      });
    load();
    const t = window.setInterval(load, 60_000);
    return () => { alive = false; window.clearInterval(t); };
  }, []);
  return g;
}

type SortKey = 'pos' | 'name' | 'price' | 'status';
type Status = '' | 'ativo' | 'inativo' | 'sem_estoque';

export function CatalogTab({ points, products, reload, goGates }: { points: Point[]; products: Product[]; reload: () => void; goGates?: () => void }) {
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [copyOf, setCopyOf] = useState<Product | null>(null);
  const [pointDlg, setPointDlg] = useState<Point | 'new' | null>(null);
  const [menuOf, setMenuOf] = useState<Point | null>(null);
  const [newIn, setNewIn] = useState<{ point: Point; category: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [sel, setSel] = useState<string>('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState<Status>('');
  const [more, setMore] = useState(false);
  const [fKind, setFKind] = useState<'' | ProductKind>('');
  const [fStock, setFStock] = useState(false);
  const [sort, setSort] = useState<{ k: SortKey; asc: boolean }>({ k: 'pos', asc: true });
  const [limit, setLimit] = useState(STEP);
  const gates = useGates();

  const selPoint = points.find((p) => p.id === sel) ?? null;
  const cats = useMemo(() => [...new Set(products.map((p) => p.category?.trim()).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'pt-BR')), [products]);
  const kinds = useMemo(() => [...new Set(products.filter((p) => p.is_active).map((p) => p.kind))], [products]);
  const activePoints = points.filter((p) => p.is_active).length;

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const out = products.filter((p) => (!selPoint || sellsAt(p, selPoint, points))
      && (!t || p.name.toLowerCase().includes(t) || (p.category ?? '').toLowerCase().includes(t) || (p.code ?? '').toLowerCase().includes(t))
      && (!cat || (p.category ?? '').trim() === cat)
      && (!status || (status === 'ativo' ? p.is_active : status === 'inativo' ? !p.is_active : p.track_stock && (p.stock_qty ?? 0) <= 0))
      && (!fKind || p.kind === fKind) && (!fStock || p.track_stock));
    const dir = sort.asc ? 1 : -1;
    out.sort((a, b) => {
      if (sort.k === 'name') return dir * a.name.localeCompare(b.name, 'pt-BR');
      if (sort.k === 'price') return dir * (a.price_cents - b.price_cents);
      if (sort.k === 'status') return dir * (Number(b.is_active) - Number(a.is_active));
      return a.position - b.position || a.name.localeCompare(b.name, 'pt-BR');
    });
    return out;
  }, [products, points, selPoint, q, cat, status, fKind, fStock, sort]);
  useEffect(() => { setLimit(STEP); }, [sel, q, cat, status, fKind, fStock]);
  const filtered = !!(q || cat || status || fKind || fStock);
  const clear = () => { setQ(''); setCat(''); setStatus(''); setFKind(''); setFStock(false); };

  const savePoint = async (id: string | null, p: Record<string, unknown>, ok = 'Ponto salvo.') => {
    try { await rpc('pdv_point_save', { p_id: id, p }); toast.success(ok); reload(); return true; } catch (e) { toast.error((e as Error).message); return false; }
  };
  const toggleProduct = async (p: Product) => {
    try { await rpc('pdv_product_save', { p_id: p.id, p: { is_active: !p.is_active } }); toast.success(p.is_active ? 'Produto desativado (some do caixa).' : 'Produto ativado.'); reload(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const doExport = () => {
    const rows = list.map((p) => [p.name, p.code ?? '', p.category ?? '', SHORT_KIND[p.kind], pointNames(p, points).join(', '), p.kind === 'recarga' ? '' : p.price_cents / 100,
      p.sold_by_weight ? 'Sim' : 'Não', p.track_stock ? (p.stock_qty ?? 0) : '', p.is_active ? 'Ativo' : 'Inativo']);
    void exportExcel(`produtos-pdv-${new Date().toISOString().slice(0, 10)}`, 'Produtos',
      ['Nome', 'Código', 'Categoria', 'Tipo', 'Ponto de venda', 'Preço', 'Por kg', 'Estoque', 'Situação'], rows);
  };
  const sortBtn = (k: SortKey, label: string, right = false) => {
    const on = sort.k === k;
    const I = !on ? ArrowDownUp : sort.asc ? ChevronUp : ChevronDown;
    return (
      <button type="button" onClick={() => setSort((s) => (s.k === k ? (s.asc ? { k, asc: false } : { k: 'pos', asc: true }) : { k, asc: true }))}
        className={`inline-flex items-center gap-1 font-semibold hover:text-[var(--color-text-primary)] ${right ? 'flex-row-reverse' : ''} ${on ? 'text-[var(--accent-primary)]' : ''}`}
        aria-label={`Ordenar por ${label}`}>{label}<I className="h-3.5 w-3.5" /></button>
    );
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <KpiTile icon={Package} color="#0057D6" label="Produtos cadastrados" value={String(products.length)}
          sub={products.some((p) => !p.is_active) ? `${products.filter((p) => !p.is_active).length} inativo(s)` : undefined} />
        <KpiTile icon={Store} color="#16A34A" label="Pontos de venda" value={String(activePoints)} badge={<Chip tone={activePoints ? 'ok' : 'muted'}>{activePoints === 1 ? 'Ativo' : 'Ativos'}</Chip>}
          sub={points.length > activePoints ? `${points.length - activePoints} desativado(s)` : undefined} />
        <KpiTile icon={TicketPercent} color="#7C3AED" label="Tipos de venda" value={String(kinds.length)} sub={kinds.map((k) => SHORT_KIND[k]).join(', ') || 'Nenhum produto ativo'} />
        <KpiTile icon={DoorOpen} color="#0EA5E9" label="Catracas integradas" value={gates ? String(gates.total) : '—'} onClick={goGates}
          badge={gates && gates.total > 0 ? (gates.online === gates.total ? <Chip tone="ok">Online</Chip> : <Chip tone="bad">{gates.total - gates.online} offline</Chip>) : undefined}
          sub={gates ? undefined : 'Sem acesso aos aparelhos'} />
        <Button className="h-auto min-h-12 px-6 text-base sm:col-span-2 xl:col-span-1" onClick={() => setEdit('new')}><Plus className="h-5 w-5" />Novo produto</Button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        <section className="grid content-start gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4">
          <p className="mb-1 flex items-center gap-2 text-base font-semibold text-[var(--color-text-primary)]"><MapPin className="h-5 w-5 text-[var(--color-text-secondary)]" />Pontos de venda</p>
          <button type="button" onClick={() => setSel('')} aria-pressed={!sel}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold ${!sel ? 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)] shadow-[inset_3px_0_0_var(--accent-primary)]' : 'hover:bg-[var(--color-surface-hover)]'}`}>
            <LayoutGrid className="h-4 w-4" />Todos os pontos ({points.length})
          </button>
          <ul className="grid">
            {points.map((p) => {
              const Icon = POINT_ICON[p.kind]; const on = sel === p.id;
              return (
                <li key={p.id} className={`flex items-center gap-1 border-b border-[var(--color-border-card)] last:border-b-0 ${on ? 'rounded-lg border-transparent bg-[var(--color-accent-subtle)] shadow-[inset_3px_0_0_var(--accent-primary)]' : ''}`}>
                  <button type="button" onClick={() => setSel(on ? '' : p.id)} aria-pressed={on} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left">
                    <Icon className={`h-5 w-5 shrink-0 ${on ? 'text-[var(--accent-primary)]' : 'text-[var(--color-text-secondary)]'}`} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[var(--color-text-primary)]">{p.name}</span>
                      <span className={`flex items-center gap-1.5 text-xs font-medium ${p.is_active ? 'text-[var(--color-success)]' : 'text-[var(--color-text-muted)]'}`}>
                        <span className="h-2 w-2 rounded-full bg-current" />{p.is_active ? 'Ativo' : 'Desativado'}<span className="text-[var(--color-text-muted)]">· {p.kind === 'totem' ? 'Totem' : POINT_LABEL[p.kind]}</span>
                      </span>
                    </span>
                  </button>
                  <Menu label={`Opções de ${p.name}`} triggerClass="grid h-8 w-8 place-items-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" trigger={<Ellipsis className="h-4 w-4" />}
                    items={[
                      { label: 'Montar cardápio (itens e categorias)', icon: ListChecks, onClick: () => setMenuOf(p) },
                      { label: 'Renomear / editar', icon: Pencil, onClick: () => setPointDlg(p) },
                      { label: p.is_active ? 'Desativar ponto' : 'Ativar ponto', icon: Power, danger: p.is_active, onClick: () => void savePoint(p.id, { is_active: !p.is_active }, p.is_active ? 'Ponto desativado.' : 'Ponto ativado.') },
                    ]} />
                </li>
              );
            })}
          </ul>
          {points.some((p) => p.kind === 'totem') && <p className="px-1 text-xs text-[var(--color-text-muted)]">Totem: abra <a className="font-semibold text-[var(--accent-primary)] hover:underline" href="/totem" target="_blank" rel="noreferrer">/totem</a> no computador do totem (logado com um usuário que vende no PDV) e escolha o totem.</p>}
          <Button variant="outline" className="mt-1" onClick={() => setPointDlg('new')}><Plus className="h-4 w-4" />Novo ponto de venda</Button>
        </section>

        <section className="min-w-0 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4">
          <header className="mb-3 flex flex-wrap items-start gap-3">
            <Package className="mt-0.5 h-6 w-6 shrink-0 text-[var(--color-text-secondary)]" />
            <div className="min-w-[180px] flex-1">
              <p className="text-base font-semibold text-[var(--color-text-primary)]">Produtos ({list.length}){selPoint && <span className="font-normal text-[var(--color-text-secondary)]"> · {selPoint.name}</span>}</p>
              <p className="text-xs text-[var(--color-text-secondary)]">Cadastre e gerencie os produtos que podem ser vendidos no PDV.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {selPoint && <Button size="sm" onClick={() => setMenuOf(selPoint)}><ListChecks className="h-4 w-4" />Montar cardápio · {selPoint.name}</Button>}
              <Button variant="outline" size="sm" onClick={() => setImporting(true)}><Upload className="h-4 w-4" />Importar</Button>
              <Button variant="outline" size="sm" disabled={!list.length} onClick={doExport}><Download className="h-4 w-4" />Exportar</Button>
            </div>
          </header>

          <div className="mb-3 grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <input className={`${field} pl-9`} placeholder="Buscar produto por nome, categoria ou código..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar produto" />
            </label>
            <span className="relative">
              <Layers className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <select className={`${pick} w-full pl-9 md:w-auto`} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria">
                <option value="">Categoria: Todas</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </span>
            <select className={`${pick} w-full md:w-auto`} value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label="Situação">
              <option value="">Situação: Todas</option><option value="ativo">Ativos</option><option value="inativo">Inativos</option><option value="sem_estoque">Sem estoque</option>
            </select>
            <Button variant="outline" aria-expanded={more} onClick={() => setMore((v) => !v)} className={more || fKind || fStock ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : ''}><Filter className="h-4 w-4" />Mais filtros</Button>
          </div>
          {more && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-[var(--color-surface-hover)] p-3 text-sm">
              <select className={pick} value={fKind} onChange={(e) => setFKind(e.target.value as '' | ProductKind)} aria-label="Tipo de venda">
                <option value="">Tipo: Todos</option>{(Object.keys(SHORT_KIND) as ProductKind[]).map((k) => <option key={k} value={k}>{SHORT_KIND[k]}</option>)}
              </select>
              <label className="flex items-center gap-2"><input type="checkbox" checked={fStock} onChange={(e) => setFStock(e.target.checked)} />Só com controle de estoque</label>
            </div>
          )}
          {filtered && <button type="button" onClick={clear} className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"><X className="h-3.5 w-3.5" />Limpar filtros</button>}

          {/* tabela (tela larga) */}
          <div className="relative hidden overflow-x-auto rounded-xl border border-[var(--color-border-card)] md:block">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-[var(--color-surface-hover)] text-left text-xs text-[var(--color-text-secondary)]">
                <tr>
                  <th className="px-4 py-3">{sortBtn('name', 'Produto')}</th><th className="px-3 py-3 font-semibold">Categoria</th><th className="px-3 py-3 font-semibold">Ponto de venda</th>
                  <th className="px-3 py-3 text-right">{sortBtn('price', 'Preço', true)}</th><th className="px-3 py-3 text-center font-semibold">Estoque</th><th className="px-3 py-3">{sortBtn('status', 'Situação')}</th><th className="w-[96px] px-3 py-3"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, limit).map((p) => (
                  <tr key={p.id} className={`border-t border-[var(--color-border-card)] hover:bg-[var(--color-surface-hover)] ${p.is_active ? '' : 'opacity-70'}`}>
                    <td className="px-4 py-2.5">
                      <button type="button" className="flex items-center gap-3 text-left" onClick={() => setEdit(p)}>
                        <ProductThumb p={p} size={40} />
                        <span className="min-w-0"><span className="block font-semibold text-[var(--color-text-primary)]">{p.name}</span><span className="text-xs text-[var(--color-text-muted)]">{p.code ? `Cód. ${p.code}` : SHORT_KIND[p.kind]}</span></span>
                      </button>
                    </td>
                    <td className="max-w-[180px] px-3 py-2.5"><CategoryChip cat={p.category} /></td>
                    <td className="px-3 py-2.5"><span className="flex flex-wrap gap-1">{pointNames(p, points).map((n) => <span key={n} className="whitespace-nowrap rounded-md border border-[var(--color-border-card)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-primary)]">{n}</span>)}</span></td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--color-text-primary)]">{priceTxt(p)}</td>
                    <td className={`whitespace-nowrap px-3 py-2.5 text-center tabular-nums ${p.track_stock && (p.stock_qty ?? 0) <= 0 ? 'font-semibold text-[var(--color-error)]' : 'text-[var(--color-text-secondary)]'}`}>{stockTxt(p)}</td>
                    <td className="px-3 py-2.5">{p.is_active ? <Chip tone="ok">Ativo</Chip> : <Chip tone="muted">Inativo</Chip>}</td>
                    <td className="px-3 py-2.5"><RowActions p={p} onEdit={() => setEdit(p)} onCopy={() => setCopyOf(p)} onToggle={() => void toggleProduct(p)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* cartões (celular) */}
          <ul className="grid gap-2 md:hidden">
            {list.slice(0, limit).map((p) => (
              <li key={p.id} className={`flex items-start gap-3 rounded-xl border border-[var(--color-border-card)] p-3 ${p.is_active ? '' : 'opacity-70'}`}>
                <button type="button" onClick={() => setEdit(p)} aria-label={`Editar ${p.name}`}><ProductThumb p={p} size={44} /></button>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => setEdit(p)} className="block text-left font-semibold text-[var(--color-text-primary)]">{p.name}</button>
                  <p className="text-xs text-[var(--color-text-muted)]">{p.code ? `Cód. ${p.code} · ` : ''}{pointNames(p, points).join(', ')}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2"><CategoryChip cat={p.category} />{p.is_active ? <Chip tone="ok">Ativo</Chip> : <Chip tone="muted">Inativo</Chip>}{p.track_stock && <span className="text-xs text-[var(--color-text-secondary)]">Estoque {stockTxt(p)}</span>}</div>
                </div>
                <div className="grid justify-items-end gap-1">
                  <span className="whitespace-nowrap font-semibold tabular-nums">{priceTxt(p)}</span>
                  <RowActions p={p} onEdit={() => setEdit(p)} onCopy={() => setCopyOf(p)} onToggle={() => void toggleProduct(p)} />
                </div>
              </li>
            ))}
          </ul>
          {!list.length && (
            <div className="grid place-items-center gap-2 py-10 text-center text-sm text-[var(--color-text-secondary)]">
              <ShoppingBag className="h-8 w-8 text-[var(--color-text-muted)]" />
              {products.length ? <>Nenhum produto com esses filtros.{filtered && <button type="button" className="font-semibold text-[var(--accent-primary)] hover:underline" onClick={clear}>Limpar filtros</button>}</>
                : <>Nenhum produto cadastrado ainda.<Button size="sm" onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Cadastrar o primeiro</Button></>}
            </div>
          )}
          {list.length > limit && <div className="mt-3 flex justify-center"><Button variant="outline" size="sm" onClick={() => setLimit((n) => n + STEP)}>Mostrar mais ({list.length - limit})</Button></div>}
        </section>
      </div>

      {edit && <ProductDialog product={edit === 'new' ? null : edit} points={points} defaultPoint={edit === 'new' ? selPoint : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {copyOf && <ProductDialog product={null} copyFrom={copyOf} points={points} onClose={() => setCopyOf(null)} onSaved={() => { setCopyOf(null); reload(); }} />}
      {pointDlg && <PointDialog point={pointDlg === 'new' ? null : pointDlg} points={points} onClose={() => setPointDlg(null)}
        onSave={async (id, p) => { if (await savePoint(id, p, id ? 'Ponto salvo.' : 'Ponto de venda criado.')) setPointDlg(null); }} />}
      {menuOf && <PointMenuDialog point={points.find((x) => x.id === menuOf.id) ?? menuOf} points={points} products={products} onClose={() => setMenuOf(null)}
        onSaved={() => { setMenuOf(null); reload(); }} onNew={(category) => setNewIn({ point: menuOf, category })} />}
      {newIn && <ProductDialog product={null} points={points} defaultPoint={newIn.point} defaultCategory={newIn.category} onClose={() => setNewIn(null)} onSaved={() => { setNewIn(null); reload(); }} />}
      {importing && <ImportDialog products={products} points={points} onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
    </div>
  );
}

// "Montar cardápio" do ponto (04/12/2026, pedido do Gabriel): marca de uma vez o que o quiosque/bilheteria/estacionamento/totem vende,
// por categoria (marcar a categoria inteira), troca a categoria dos itens, cria categoria nova e cadastra item novo já neste ponto.
// Grava com pdv_point_menu_set (+ pdv_product_save para categoria/ativar). Totem: só o que algum ponto vende (sem produto por peso).
function PointMenuDialog({ point, points, products, onClose, onSaved, onNew }: { point: Point; points: Point[]; products: Product[]; onClose: () => void; onSaved: () => void; onNew: (category: string) => void }) {
  const totem = point.kind === 'totem';
  const [over, setOver] = useState<Map<string, boolean>>(new Map());
  const [catOf, setCatOf] = useState<Map<string, string>>(new Map());
  const [newCats, setNewCats] = useState<string[]>([]);
  const [newCat, setNewCat] = useState('');
  const [q, setQ] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const base = useMemo(() => products.filter((p) => !totem || (!p.sold_by_weight && totemSource(p, point, points))), [products, totem, point, points]);
  const hiddenWeight = totem ? products.filter((p) => p.sold_by_weight).length : 0;
  const on = (p: Product) => over.get(p.id) ?? sellsAt(p, point, points);
  const catName = (p: Product) => (catOf.get(p.id) ?? p.category ?? '').trim() || 'Sem categoria';
  const allCats = useMemo(() => [...new Set([...products.map((p) => p.category?.trim()).filter(Boolean) as string[], ...newCats, ...catOf.values()].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [products, newCats, catOf]);
  const t = q.trim().toLowerCase();
  const visible = base.filter((p) => (!t || p.name.toLowerCase().includes(t) || catName(p).toLowerCase().includes(t) || (p.code ?? '').toLowerCase().includes(t)) && (!onlyOn || on(p)));
  const groups = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const c of newCats) if (!t || c.toLowerCase().includes(t)) m.set(c, []);
    for (const p of visible) { const c = catName(p); if (!m.has(c)) m.set(c, []); m.get(c)!.push(p); }
    return [...m.entries()].sort((a, b) => (a[0] === 'Sem categoria' ? 1 : b[0] === 'Sem categoria' ? -1 : a[0].localeCompare(b[0], 'pt-BR')));
  }, [visible, newCats, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = base.filter(on).length;
  const set = (ids: string[], v: boolean) => setOver((m) => { const n = new Map(m); for (const id of ids) n.set(id, v); return n; });
  const changed = base.filter((p) => on(p) !== sellsAt(p, point, points)).length + [...catOf.entries()].filter(([id, c]) => (products.find((p) => p.id === id)?.category ?? '') !== c).length;
  const addCat = () => {
    const c = newCat.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (c.length < 2) return;
    if (!allCats.includes(c)) setNewCats((v) => [...v, c]);
    setNewCat('');
  };
  const save = async () => {
    setBusy(true);
    try {
      for (const [id, c] of catOf) {
        const p = products.find((x) => x.id === id);
        if (p && (p.category ?? '') !== c) await rpc('pdv_product_save', { p_id: id, p: { category: c || null } });
      }
      const chosen = base.filter(on);
      // item marcado que estava desativado volta a valer (senão não aparece no caixa/totem)
      for (const p of chosen.filter((x) => !x.is_active && !sellsAt(x, point, points))) await rpc('pdv_product_save', { p_id: p.id, p: { is_active: true } }).catch((e) => toast.error(`${p.name}: ${(e as Error).message}`));
      await rpc('pdv_point_menu_set', { p_point: point.id, p_products: chosen.map((p) => p.id) });
      toast.success(`Cardápio de ${point.name} salvo: ${chosen.length} ${chosen.length === 1 ? 'item' : 'itens'}.`);
      onSaved();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Cardápio · ${point.name}`} description={totem ? 'Marque o que aparece neste totem. A comida sai com "RETIRE NO <quiosque>" do ponto que vende o item.' : `Marque o que ${POINT_LABEL[point.kind].toLowerCase()} vende. Marcar a categoria marca todos os itens dela.`} widthClass="max-w-3xl">
      <div className="grid gap-3 text-sm">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <label className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
            <input className={`${field} pl-9`} placeholder="Buscar item ou categoria…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar no cardápio" />
          </label>
          <label className="flex h-10 items-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3"><input type="checkbox" checked={onlyOn} onChange={(e) => setOnlyOn(e.target.checked)} />Só os marcados</label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="relative min-w-[200px] flex-1">
            <FolderPlus className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
            <input className={`${field} pl-9`} placeholder="Nova categoria (ex.: Bebidas)" maxLength={40} value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCat(); } }} aria-label="Nova categoria" />
          </span>
          <Button variant="outline" size="sm" disabled={newCat.trim().length < 2} onClick={addCat}><Plus className="h-4 w-4" />Criar categoria</Button>
          <Button size="sm" onClick={() => onNew('')}><Plus className="h-4 w-4" />Novo item{totem ? '' : ` em ${point.name}`}</Button>
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]"><b className="text-[var(--color-text-primary)]">{total}</b> de {base.length} itens no cardápio{hiddenWeight ? ` · ${hiddenWeight} vendido(s) por peso não aparecem no totem` : ''}{totem && !base.length ? ' · nenhum ponto ativo vende itens ainda' : ''}</p>

        <div className="max-h-[58vh] overflow-y-auto rounded-xl border border-[var(--color-border-card)]">
          {groups.map(([c, items]) => {
            const n = items.filter(on).length; const all = items.length > 0 && n === items.length; const open = !closed.has(c);
            const [Icon, color] = c === 'Sem categoria' ? [Package, '#64748b'] as const : catTone(c);
            return (
              <section key={c} className="border-b border-[var(--color-border-card)] last:border-b-0">
                <div className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--color-surface-hover)] px-3 py-2">
                  <input type="checkbox" className="h-4 w-4" aria-label={`Marcar toda a categoria ${c}`} disabled={!items.length} checked={all}
                    ref={(el) => { if (el) el.indeterminate = n > 0 && !all; }} onChange={(e) => set(items.map((p) => p.id), e.target.checked)} />
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left font-semibold text-[var(--color-text-primary)]" aria-expanded={open}
                    onClick={() => setClosed((s) => { const x = new Set(s); if (x.has(c)) x.delete(c); else x.add(c); return x; })}>
                    <Icon className="h-4 w-4 shrink-0" style={{ color }} /><span className="truncate">{c}</span>
                    <span className="text-xs font-normal text-[var(--color-text-muted)]">{n}/{items.length}</span>
                    {open ? <ChevronUp className="ml-auto h-4 w-4" /> : <ChevronDown className="ml-auto h-4 w-4" />}
                  </button>
                  {c !== 'Sem categoria' && <button type="button" className="text-xs font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => onNew(c)}>+ item</button>}
                </div>
                {open && (items.length ? (
                  <ul>
                    {items.map((p) => {
                      const src = totem ? totemSource(p, point, points) : null;
                      const others = totem ? [] : points.filter((x) => x.kind !== 'totem' && x.is_active && x.id !== point.id && sellsAt(p, x, points)).map((x) => x.name);
                      return (
                        <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--color-border-card)] px-3 py-2 first:border-t-0">
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                            <input type="checkbox" className="h-5 w-5 shrink-0" checked={on(p)} onChange={(e) => set([p.id], e.target.checked)} />
                            <ProductThumb p={p} size={36} />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold text-[var(--color-text-primary)]">{p.name}{!p.is_active && <span className="ml-1.5 align-middle"><Chip tone="muted">Inativo</Chip></span>}</span>
                              <span className="block truncate text-xs text-[var(--color-text-muted)]">{priceTxt(p)}{src ? ` · retira em ${src.name}` : ''}{others.length ? ` · também em ${others.join(', ')}` : ''}</span>
                            </span>
                          </label>
                          <select className={`${pick} h-9 w-full text-xs sm:w-44`} aria-label={`Categoria de ${p.name}`} value={catOf.get(p.id) ?? p.category ?? ''}
                            onChange={(e) => { const v = e.target.value; setCatOf((m) => new Map(m).set(p.id, v)); }}>
                            <option value="">Sem categoria</option>{allCats.map((x) => <option key={x} value={x}>{x}</option>)}
                          </select>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="px-3 py-3 text-xs text-[var(--color-text-muted)]">Categoria nova: escolha ela nos itens (campo à direita) ou clique em "+ item".</p>)}
              </section>
            );
          })}
          {!groups.length && <p className="p-6 text-center text-[var(--color-text-secondary)]">{base.length ? 'Nada com essa busca.' : 'Nenhum produto cadastrado ainda.'}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {changed > 0 && <span className="mr-auto text-xs text-[var(--color-text-secondary)]">{changed} {changed === 1 ? 'alteração' : 'alterações'} para salvar</span>}
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button loading={busy} onClick={() => void save()}><ListChecks className="h-4 w-4" />Salvar cardápio</Button>
        </div>
      </div>
    </Dialog>
  );
}

function RowActions({ p, onEdit, onCopy, onToggle }: { p: Product; onEdit: () => void; onCopy: () => void; onToggle: () => void }) {
  return (
    <span className="flex items-center justify-end gap-1.5">
      <button type="button" className={iconBtn} aria-label={`Editar ${p.name}`} title="Editar" onClick={onEdit}><Pencil className="h-4 w-4" /></button>
      <Menu label={`Mais opções de ${p.name}`} triggerClass="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" trigger={<Ellipsis className="h-5 w-5" />}
        items={[
          { label: 'Editar', icon: Pencil, onClick: onEdit },
          { label: 'Duplicar', icon: Copy, onClick: onCopy },
          { label: p.is_active ? 'Desativar (some do caixa)' : 'Ativar', icon: Power, danger: p.is_active, onClick: onToggle },
        ]} />
    </span>
  );
}

// novo ponto / renomear (tipo não muda depois de criado); totem escolhe de quais pontos vende
function PointDialog({ point, points, onClose, onSave }: { point: Point | null; points: Point[]; onClose: () => void; onSave: (id: string | null, p: Record<string, unknown>) => Promise<void> }) {
  const [name, setName] = useState(point?.name ?? '');
  const [kind, setKind] = useState<PointKind>(point?.kind ?? 'quiosque');
  const [src, setSrc] = useState<string[]>(point?.totem_sources ?? []);
  const [busy, setBusy] = useState(false);
  const opts = points.filter((p) => p.kind !== 'totem' && p.is_active);
  const ok = name.trim().length >= 2;
  const go = async () => {
    setBusy(true);
    try { await onSave(point?.id ?? null, { name: name.trim(), ...(point ? {} : { kind }), ...(kind === 'totem' ? { totem_sources: src } : {}) }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={point ? `Editar ${point.name}` : 'Novo ponto de venda'} widthClass="max-w-md">
      <div className="grid gap-3 text-sm">
        <label className="text-xs text-[var(--color-text-secondary)]">Nome<input className={`${field} mt-1`} value={name} maxLength={60} placeholder="Ex.: Quiosque 2" autoFocus onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-xs text-[var(--color-text-secondary)]">Tipo
          <select className={`${field} mt-1`} value={kind} disabled={!!point} onChange={(e) => setKind(e.target.value as PointKind)}>
            {(['bilheteria', 'quiosque', 'estacionamento', 'totem'] as PointKind[]).map((k) => <option key={k} value={k}>{POINT_LABEL[k]}</option>)}
          </select>
          {point && <span className="mt-1 block text-[var(--color-text-muted)]">O tipo não muda depois de criado.</span>}
        </label>
        {kind === 'totem' && (
          <fieldset className="grid gap-1.5"><legend className="mb-1 text-xs text-[var(--color-text-secondary)]">O totem vende os produtos destes pontos (comida sai com "RETIRE NO …"; produto por peso não aparece)</legend>
            {opts.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" checked={src.includes(p.id)} onChange={(e) => setSrc((v) => (e.target.checked ? [...v, p.id] : v.filter((x) => x !== p.id)))} />{p.name} <span className="text-xs text-[var(--color-text-muted)]">· {POINT_LABEL[p.kind]}</span></label>)}
            {!opts.length && <span className="text-xs text-[var(--color-text-muted)]">Cadastre antes a bilheteria, os quiosques ou o estacionamento.</span>}
          </fieldset>
        )}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancelar</Button><Button loading={busy} disabled={!ok} onClick={() => void go()}>Salvar</Button></div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- importar planilha (o mesmo formato do Exportar)
const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
function cents(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  const t = String(v ?? '').replace(/r\$|\/kg|\s/gi, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
interface ImpRow { line: number; name: string; code: string; category: string; price: number | null; active: boolean | null; weight: boolean | null; point: Point | null; match: Product | null; error?: string }

function ImportDialog({ products, points, onClose, onDone }: { products: Product[]; points: Point[]; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<ImpRow[] | null>(null);
  const [file, setFile] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const read = async (f: File | undefined) => {
    if (!f) return;
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false, raw: true });
      const head = (aoa[0] ?? []).map(norm);
      const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
      const ci = { name: col('nome', 'produto'), code: col('codigo', 'cod', 'cod.'), cat: col('categoria'), price: col('preco', 'valor', 'preco (r$)'), point: col('ponto de venda', 'ponto'), st: col('situacao', 'ativo'), kg: col('por kg', 'peso') };
      if (ci.name < 0) { toast.error('A planilha precisa de uma coluna "Nome" na primeira linha.'); return; }
      const byCode = new Map(products.filter((p) => p.code).map((p) => [String(p.code).toUpperCase(), p]));
      const byName = new Map(products.map((p) => [norm(p.name), p]));
      const out: ImpRow[] = [];
      aoa.slice(1, 501).forEach((r, i) => {
        const cell = (k: number) => (k >= 0 ? r[k] : undefined);
        const name = String(cell(ci.name) ?? '').trim().slice(0, 80);
        if (!name) return;
        const code = String(cell(ci.code) ?? '').replace(/[^A-Za-z0-9._-]/g, '').toUpperCase().slice(0, 20);
        const pName = norm(cell(ci.point));
        const point = pName ? points.find((p) => norm(p.name) === pName) ?? null : null;
        const st = norm(cell(ci.st));
        const w = norm(cell(ci.kg));
        const match = (code && byCode.get(code)) || byName.get(norm(name)) || null;
        const row: ImpRow = { line: i + 2, name, code, category: String(cell(ci.cat) ?? '').trim().slice(0, 40), price: ci.price >= 0 ? cents(cell(ci.price)) : null,
          active: st ? !/^(inativo|nao|n|0|false)$/.test(st) : null, weight: w ? /^(sim|s|1|true)$/.test(w) : null, point, match };
        if (pName && !point) row.error = `Ponto "${String(cell(ci.point))}" não existe`;
        else if (!match && (row.price === null || row.price === 0)) row.error = 'Preço vazio';
        else if (!match && !point) row.error = 'Diga o ponto de venda';
        out.push(row);
      });
      setFile(f.name); setRows(out);
    } catch { toast.error('Não consegui ler a planilha (use .xlsx ou .csv).'); }
  };
  const ok = (rows ?? []).filter((r) => !r.error);
  const apply = async () => {
    setBusy(true); setDone(0);
    let n = 0;
    try {
      for (const r of ok) {
        const base: Record<string, unknown> = { name: r.name };
        if (r.category) base.category = r.category;
        if (r.price !== null && (!r.match || r.match.kind !== 'recarga')) base.price_cents = r.price;
        if (r.active !== null) base.is_active = r.active;
        if (r.point) { base.point_kinds = [r.point.kind]; base.point_ids = [r.point.id]; }
        if (r.weight !== null && (!r.match || r.match.kind === 'produto')) base.sold_by_weight = r.weight;
        const id = await rpc<string>('pdv_product_save', { p_id: r.match?.id ?? null, p: r.match ? base : { kind: 'produto', ...base } });
        if (r.code && r.code !== (r.match?.code ?? '')) await rpc('pdv_product_extra_save', { p_id: id, p_code: r.code, p_image_url: r.match?.image_url ?? null });
        n++; setDone(n);
      }
      toast.success(`${n} produto(s) importado(s).`); onDone();
    } catch (e) { toast.error(`Parou na linha ${ok[n]?.line ?? '?'}: ${(e as Error).message}. ${n} já gravado(s).`); if (n) onDone(); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? () => undefined : onClose} title="Importar produtos" widthClass="max-w-2xl">
      <div className="grid gap-3 text-sm">
        <p className="text-[var(--color-text-secondary)]">Planilha .xlsx ou .csv com as colunas <b>Nome</b>, Código, Categoria, Preço, Ponto de venda e Situação (o mesmo formato do <b>Exportar</b>). Produto com o mesmo código (ou o mesmo nome) é <b>atualizado</b>; os outros entram como produto novo. Nada é apagado.</p>
        <label className="inline-flex h-10 w-fit cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-4 font-medium hover:bg-[var(--color-surface-hover)]">
          <Upload className="h-4 w-4" />{file ? 'Escolher outra planilha' : 'Escolher planilha'}
          <input type="file" className="hidden" accept=".xlsx,.xls,.csv" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {rows && (
          <>
            <p><b>{file}</b>: {rows.filter((r) => !r.error && !r.match).length} novo(s) · {rows.filter((r) => !r.error && r.match).length} para atualizar{rows.some((r) => r.error) && <span className="text-[var(--color-error)]"> · {rows.filter((r) => r.error).length} com problema (ficam de fora)</span>}</p>
            <div className="max-h-72 overflow-auto rounded-lg border border-[var(--color-border-card)]">
              <table className="w-full min-w-[560px] text-xs">
                <thead className="sticky top-0 bg-[var(--color-surface-hover)] text-left"><tr><th className="px-2 py-1.5">Linha</th><th className="px-2 py-1.5">Produto</th><th className="px-2 py-1.5">Ponto</th><th className="px-2 py-1.5 text-right">Preço</th><th className="px-2 py-1.5">O que acontece</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.line} className="border-t border-[var(--color-border-card)]">
                      <td className="px-2 py-1.5 tabular-nums">{r.line}</td><td className="px-2 py-1.5">{r.name}{r.code && <span className="text-[var(--color-text-muted)]"> · {r.code}</span>}</td>
                      <td className="px-2 py-1.5">{r.point?.name ?? '—'}</td><td className="px-2 py-1.5 text-right tabular-nums">{r.price === null ? '—' : brl(r.price)}</td>
                      <td className={`px-2 py-1.5 ${r.error ? 'text-[var(--color-error)]' : r.match ? 'text-[var(--accent-primary)]' : 'text-[var(--color-success)]'}`}>{r.error ?? (r.match ? 'Atualiza' : 'Novo')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="flex items-center justify-end gap-2">
          {busy && <span className="mr-auto text-xs text-[var(--color-text-secondary)]">Gravando {done} de {ok.length}…</span>}
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
          <Button loading={busy} disabled={!ok.length} onClick={() => void apply()}>Importar {ok.length || ''}</Button>
        </div>
      </div>
    </Dialog>
  );
}

// foto do produto: reduz para no máx. 600 px (WEBP, ~50 KB) antes de enviar
async function shrinkImage(f: File): Promise<Blob> {
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.85));
  if (b && b.type === 'image/webp') return b;
  const j = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
  if (!j) throw new Error('imagem');
  return j;
}

function ProductDialog({ product, points, onClose, onSaved, defaultPoint, copyFrom, defaultCategory }: { product: Product | null; points: Point[]; onClose: () => void; onSaved: () => void;
  defaultPoint?: Point | null; copyFrom?: Product | null; defaultCategory?: string }) {
  // novo produto com um ponto selecionado na lista já nasce nele; "Duplicar" copia tudo menos código, foto e estoque
  const src = product ?? copyFrom ?? null;
  const dp = !src && defaultPoint && defaultPoint.kind !== 'totem' ? defaultPoint : null;
  const [name, setName] = useState(product?.name ?? (copyFrom ? `${copyFrom.name} (cópia)`.slice(0, 80) : ''));
  const [kind, setKind] = useState<ProductKind>(src?.kind ?? 'produto');
  const [category, setCategory] = useState(src?.category ?? defaultCategory ?? '');
  const [price, setPrice] = useState(src ? maskMoney(String(src.price_cents)) : '');
  const [pk, setPk] = useState<PointKind[]>(src?.point_kinds ?? (dp ? [dp.kind] : ['quiosque']));
  const [pids, setPids] = useState<string[]>(src?.point_ids ?? (dp ? [dp.id] : []));
  const [active, setActive] = useState(src?.is_active ?? true);
  const [weight, setWeight] = useState(src?.sold_by_weight ?? false);
  const [track, setTrack] = useState(src?.track_stock ?? false);
  const [code, setCode] = useState(product?.code ?? '');
  const [img, setImg] = useState<string | null>(product?.image_url ?? null);
  const [imgFile, setImgFile] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const { orgId } = useAppUser();
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const pickImage = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast.error('Use foto JPG, PNG ou WEBP.'); return; }
    try { const b = await shrinkImage(f); setImgFile(b); setPreview(URL.createObjectURL(b)); }
    catch { toast.error('Não consegui ler esta imagem.'); }
  };
  const [adj, setAdj] = useState('');
  const [adjKind, setAdjKind] = useState<'entrada' | 'ajuste'>('entrada');
  const [reason, setReason] = useState('');
  const [moves, setMoves] = useState<Array<{ kind: string; delta: number; balance_after: number; reason: string | null; created_at: string }>>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!product?.track_stock) return;
    void db().from('pdv_stock_moves').select('kind, delta, balance_after, reason, created_at').eq('product_id', product.id).order('id', { ascending: false }).limit(8)
      .then(({ data }) => setMoves((data ?? []) as typeof moves));
  }, [product?.id, product?.track_stock]);
  const save = async () => {
    setBusy(true);
    try {
      const id = await rpc<string>('pdv_product_save', { p_id: product?.id ?? null, p: { name, kind, category, price_cents: kind === 'recarga' ? 0 : parseBRL(price) ?? 0, point_kinds: pk,
        point_ids: pids.length ? pids : null, is_active: active, sold_by_weight: kind === 'produto' && weight, track_stock: kind === 'produto' && track } });
      let url = img;
      if (imgFile) {
        // bucket público só de fotos de produto (pasta da org); o arquivo antigo fica (nada é apagado do storage)
        const path = `${orgId}/produtos/${id}-${Date.now()}.${imgFile.type === 'image/webp' ? 'webp' : 'jpg'}`;
        const sb = getSupabase();
        const up = await sb.storage.from('whatsapp-hub-pdv').upload(path, imgFile, { contentType: imgFile.type, upsert: false, cacheControl: '31536000' });
        if (up.error) throw new Error(`Foto não enviada: ${up.error.message}`);
        url = sb.storage.from('whatsapp-hub-pdv').getPublicUrl(path).data.publicUrl;
      }
      if (code.trim() !== (product?.code ?? '') || url !== (product?.image_url ?? null)) await rpc('pdv_product_extra_save', { p_id: id, p_code: code.trim(), p_image_url: url });
      toast.success('Produto salvo.'); onSaved();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const doAdjust = async () => {
    if (!product) return;
    const n = Number(adj.replace(/[^\d-]/g, ''));
    try { const bal = await rpc<number>('pdv_stock_adjust', { p_product: product.id, p_qty: adjKind === 'entrada' ? Math.abs(n) : n, p_kind: adjKind, p_reason: reason }); toast.success(`Estoque agora: ${bal.toLocaleString('pt-BR')}`); onSaved(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const ofKind = points.filter((x) => pk.includes(x.kind));
  return (
    <Dialog open onClose={onClose} title={product ? 'Editar produto' : copyFrom ? 'Duplicar produto' : 'Novo produto'} widthClass="max-w-xl">
      <div className="grid gap-3 text-sm">
        <div className="flex items-center gap-3">
          {preview ? <img src={preview} alt="" className="h-20 w-20 rounded-xl object-cover" /> : <ProductThumb p={{ kind, name: name || 'Produto', category, image_url: img }} size={80} />}
          <div className="grid gap-1.5">
            <span className="text-xs text-[var(--color-text-secondary)]">Foto do produto (aparece no caixa e no totem)</span>
            <span className="flex flex-wrap gap-2">
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3 text-sm font-medium hover:bg-[var(--color-surface-hover)]">
                <ImagePlus className="h-4 w-4" />{img || preview ? 'Trocar foto' : 'Enviar foto'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ''; }} /></label>
              {(img || preview) && <Button size="sm" variant="ghost" onClick={() => { setImg(null); setImgFile(null); setPreview(null); }}>Tirar foto</Button>}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_140px] gap-2">
          <label className="text-xs text-[var(--color-text-secondary)]">Nome<input className={`${field} mt-1`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">Código<input className={`${field} mt-1 font-mono uppercase`} value={code} maxLength={20} placeholder="Ex.: 1004" onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9._-]/g, '').toUpperCase())} /></label>
        </div>
        <label className="text-xs text-[var(--color-text-secondary)]">Tipo
          <select className={`${field} mt-1`} value={kind} disabled={!!product} onChange={(e) => setKind(e.target.value as ProductKind)}>{(Object.keys(KIND_LABEL) as ProductKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-[var(--color-text-secondary)]">Categoria<input className={`${field} mt-1`} value={category} maxLength={40} placeholder="Bebidas, Lanches…" onChange={(e) => setCategory(e.target.value)} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">{weight ? 'Preço por kg' : 'Preço'}<input className={`${field} mt-1`} inputMode="numeric" disabled={kind === 'recarga'} value={kind === 'recarga' ? 'Valor livre' : price} onChange={(e) => setPrice(maskMoney(e.target.value))} /></label>
        </div>
        {kind === 'produto' && (
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" checked={weight} onChange={(e) => setWeight(e.target.checked)} />Vendido por peso (preço por kg)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={track} onChange={(e) => setTrack(e.target.checked)} />Controlar estoque</label>
          </div>
        )}
        <fieldset className="flex flex-wrap gap-3"><legend className="mb-1 text-xs text-[var(--color-text-secondary)]">Tipo de ponto onde vende</legend>
          {(['bilheteria', 'quiosque', 'estacionamento'] as PointKind[]).map((k) => (
            <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={pk.includes(k)} onChange={(e) => setPk((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)))} />{POINT_LABEL[k]}</label>
          ))}
        </fieldset>
        {ofKind.length > 1 && (
          <fieldset className="flex flex-wrap gap-3"><legend className="mb-1 text-xs text-[var(--color-text-secondary)]">Só nestes pontos (nenhum marcado = todos)</legend>
            {ofKind.map((x) => <label key={x.id} className="flex items-center gap-1.5"><input type="checkbox" checked={pids.includes(x.id)} onChange={(e) => setPids((v) => (e.target.checked ? [...v, x.id] : v.filter((y) => y !== x.id)))} />{x.name}</label>)}
          </fieldset>
        )}
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Ativo (aparece no caixa)</label>
        <Button loading={busy} disabled={name.trim().length < 2 || !pk.length || (kind !== 'recarga' && active && !(parseBRL(price) ?? 0))} onClick={() => void save()}>Salvar</Button>
        {product && kind === 'produto' && (
          <div className="grid gap-2 rounded-xl bg-[var(--color-surface-hover)] p-3">
            <p className="font-semibold">Estoque {product.track_stock ? `· ${(product.stock_qty ?? 0).toLocaleString('pt-BR')} ${product.sold_by_weight ? 'g' : 'un'}` : '(sem controle)'}</p>
            <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2">
              <select className={field} value={adjKind} onChange={(e) => setAdjKind(e.target.value as 'entrada' | 'ajuste')}><option value="entrada">Entrada</option><option value="ajuste">Ajuste (+/−)</option></select>
              <input className={field} inputMode="numeric" placeholder={adjKind === 'entrada' ? 'Quantidade que chegou' : 'Ex.: -12 (perda) ou 5'} value={adj} onChange={(e) => setAdj(e.target.value.replace(/[^\d-]/g, ''))} />
            </div>
            <input className={field} placeholder="Motivo (nota fiscal, contagem, avaria…)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            <Button variant="outline" disabled={!Number(adj) || reason.trim().length < 3} onClick={() => void doAdjust()}>Lançar</Button>
            {moves.length > 0 && <ul className="text-xs">{moves.map((m, i) => <li key={i} className="flex justify-between py-0.5"><span>{fmtD(m.created_at)} · {m.kind}{m.reason ? ` · ${m.reason}` : ''}</span><b className="tabular-nums">{m.delta > 0 ? '+' : ''}{m.delta} → {m.balance_after}</b></li>)}</ul>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
