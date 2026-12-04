// Parque → PDV (/pdv): Caixa (vender) · Vendas e caixas · Cartões · Cadastros · Configurações.
// Escrita só por funções do banco (pdv_*); a tela lê pelo RLS (pdv.view / pdv.sell).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ArrowLeftRight, Ban, Banknote, BarChart3, ChartColumn, ChevronDown, CircleX, Clock, Copy, CreditCard, Download, Ellipsis, Eye, FileSpreadsheet, FileText, History, Info,
  ImagePlus, Layers, Loader2, Lock, LockOpen, MonitorCheck, Nfc, Pencil, Plug, Plus, Printer, QrCode, Receipt, RefreshCw, Save, ScanLine, ScanQrCode, Search, Settings2,
  ShoppingBasket, ShoppingCart, SlidersHorizontal, Store, Tag, Ticket, UserRound, Wallet, Wifi, X,
} from 'lucide-react';
import { operatorLabel, useOperators } from '@/hooks/useOperators';
import { exportExcel, exportPdf } from '@/lib/table-export';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { useScreenState } from '@/lib/screenCache';
import { getSupabase } from '@/lib/supabase';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { maskMoney, parseBRL } from '@/lib/money';
import { PdvCaixa, POINT_ICON, RECARGA_KEY, TicketCheckDialog } from './PdvCaixa';
import { Chip, KpiTile, Menu, Panel, ProductThumb } from './pdvUi';
import { agentUrl, printAgent } from './escpos';
import {
  brl, cardCode, db, errText, fmtD, fmtT, KIND_LABEL, METHOD_LABEL, POINT_LABEL, rpc, tef, tefToken, todayAcre,
  type CardInfo, type PayMethod, type Point, type PointKind, type Product, type ProductKind, type Sale, type Session, type Settings,
} from './pdvApi';
import { DEFAULT_TERMS, downloadCashierShortcut, printCancel, printClosing, printPrefs, printSale, printTest } from './receipts';
import { PrinterSection } from './PrinterSection';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';
type Tab = 'caixa' | 'vendas' | 'cartoes' | 'cadastros' | 'config';

export default function PdvPage() {
  const perms = usePermission();
  const canSell = perms.can('pdv.sell'), canView = perms.can('pdv.view'), canManage = perms.can('pdv.manage');
  const [sp, setSp] = useSearchParams();
  const tabs: Array<[Tab, string, typeof Store, boolean]> = [
    ['caixa', 'Caixa', ShoppingBasket, canSell], ['vendas', 'Vendas e caixas', Receipt, canView || canSell], ['cartoes', 'Cartões', Nfc, canView || canSell],
    ['cadastros', 'Cadastros', Store, canManage], ['config', 'Configurações', Settings2, canManage],
  ];
  const allowed = tabs.filter((t) => t[3]);
  const tab = (allowed.find((t) => t[0] === sp.get('aba'))?.[0] ?? allowed[0]?.[0]) as Tab | undefined;
  const [points, setPoints] = useScreenState<Point[]>('pdv.points', []);
  const [products, setProducts] = useScreenState<Product[]>('pdv.products', []);
  const [settings, setSettings] = useScreenState<Settings | null>('pdv.settings', null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [p, pr, st] = await Promise.all([
      db().from('pdv_points').select('*').order('position'),
      db().from('pdv_products').select('*').order('position'),
      db().from('pdv_settings').select('*').maybeSingle(),
    ]);
    if (p.error) { setErr(/does not exist|schema cache/i.test(p.error.message) ? 'O banco ainda não tem o PDV (rode o script da VPS).' : p.error.message); return; }
    setPoints((p.data ?? []) as Point[]); setProducts((pr.data ?? []) as Product[]); setSettings((st.data as Settings | null) ?? null);
  }, [setPoints, setProducts, setSettings]);
  useEffect(() => { void load(); }, [load]);

  if (!tab) return <p className="p-6 text-sm text-[var(--color-text-secondary)]">Sem permissão para o PDV.</p>;
  return (
    <div className={`mx-auto flex w-full max-w-[1600px] flex-col gap-3 ${tab === 'caixa' ? 'min-h-full' : ''}`}>
      <div className="flex flex-wrap items-center gap-3">
        <CreditCard className="h-7 w-7 text-[var(--accent-primary)]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-page-title text-[var(--color-text-primary)]">PDV</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">Bilheteria, quiosques e estacionamento: Day Use com QR, cartão do parque, caixa e TEF.</p>
        </div>
      </div>
      <div role="tablist" className="flex max-w-full flex-wrap gap-1 border-b border-[var(--color-border-card)]">
        {allowed.map(([k, l, I]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setSp({ aba: k })}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${tab === k ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>
            <I className="h-4 w-4" />{l}
          </button>
        ))}
      </div>
      {err ? <p className="rounded-[var(--radius-card)] border border-[var(--color-border-card)] p-6 text-sm text-[var(--color-error)]">{err}</p> : <>
        {tab === 'caixa' && <PdvCaixa points={points} products={products} settings={settings} reloadAll={() => void load()} />}
        {tab === 'vendas' && <SalesTab points={points} canManage={canManage} />}
        {tab === 'cartoes' && <CardsTab points={points} canManage={canManage} canSell={canSell} goCaixa={(card) => {
          if (card !== undefined) { try { sessionStorage.setItem(RECARGA_KEY, card); } catch { /* ok */ } }
          setSp({ aba: 'caixa' });
        }} />}
        {tab === 'cadastros' && <CatalogTab points={points} products={products} reload={() => void load()} />}
        {tab === 'config' && <ConfigTab key={settings ? 'ok' : 'novo'} settings={settings} reload={() => void load()} />}
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- vendas e caixas do dia
const METHOD_ICON: Record<PayMethod, typeof Banknote> = {
  dinheiro: Banknote, pix: QrCode, maquininha_debito: CreditCard, maquininha_credito: CreditCard, cartao_parque: Nfc, tef_debito: CreditCard, tef_credito: CreditCard,
};
const PAGE = 25;
function SalesTab({ points, canManage }: { points: Point[]; canManage: boolean }) {
  const [day, setDay] = useScreenState('pdv.sales.day', todayAcre());
  const [fPoint, setFPoint] = useScreenState('pdv.sales.point', '');
  const [fStatus, setFStatus] = useScreenState<'' | 'concluida' | 'cancelada'>('pdv.sales.status', '');
  const [fMethod, setFMethod] = useScreenState<'' | PayMethod | 'misto'>('pdv.sales.method', '');
  const [q, setQ] = useState('');
  const [sales, setSales] = useScreenState<Sale[] | null>('pdv.sales.rows', null);
  const [pays, setPays] = useState<Array<{ sale_id: string; method: PayMethod; amount_cents: number }>>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [open, setOpen] = useState<{ sale: Sale; cancel?: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const { allOperators } = useOperators();
  const opName = (id: string | null | undefined) => (id ? operatorLabel(allOperators.find((o) => o.user_id === id)) || '—' : '—');
  const pName = (id: string) => points.find((p) => p.id === id)?.name ?? '—';
  const load = useCallback(async () => {
    setLoading(true);
    const from = new Date(`${day}T05:00:00Z`).toISOString(), to = new Date(Date.parse(`${day}T05:00:00Z`) + 86400e3).toISOString();
    const [s, ss, pp] = await Promise.all([
      db().from('pdv_sales').select('*').gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(2000),
      // caixas do dia: abertos neste dia ou ainda abertos (caixa que virou a noite)
      db().from('pdv_sessions').select('*').or(`and(opened_at.gte."${from}",opened_at.lt."${to}"),status.eq.aberto`).order('opened_at', { ascending: false }),
      db().from('pdv_payments').select('sale_id, method, amount_cents').gte('created_at', from).lt('created_at', to).limit(4000),
    ]);
    if (s.error) toast.error(errText(s.error.message));
    setSales((s.data ?? []) as Sale[]); setSessions((ss.data ?? []) as Session[]); setPays((pp.data ?? []) as typeof pays);
    setLoading(false);
  }, [day, setSales]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => setPage(0), [day, fPoint, fStatus, fMethod, q]);

  const payOf = useMemo(() => {
    const m = new Map<string, PayMethod[]>();
    for (const p of pays) m.set(p.sale_id, [...new Set([...(m.get(p.sale_id) ?? []), p.method])]);
    return m;
  }, [pays]);
  const payLabel = (id: string) => { const ms = payOf.get(id) ?? []; return ms.length === 0 ? '—' : ms.length > 1 ? 'Misto' : METHOD_LABEL[ms[0]]; };
  const ql = q.trim().toLowerCase();
  const qCents = parseBRL(q) ?? null;
  const base = (sales ?? []).filter((s) => {
    if (fPoint && s.point_id !== fPoint) return false;
    const ms = payOf.get(s.id) ?? [];
    if (fMethod === 'misto' ? ms.length < 2 : fMethod && !ms.includes(fMethod)) return false;
    if (ql && !(String(s.number) === ql.replace(/^n[ºo°]?\s*/, '') || (s.customer_name ?? '').toLowerCase().includes(ql) || (s.customer_doc ?? '').includes(ql.replace(/\D/g, '') || '§')
      || (qCents !== null && /\d/.test(q) && s.total_cents === qCents))) return false;
    return true;
  });
  const rows = base.filter((s) => !fStatus || s.status === fStatus);
  const ok = base.filter((s) => s.status === 'concluida');
  const fat = ok.reduce((a, s) => a + s.total_cents, 0);
  const perPoint = points.filter((p) => p.kind !== 'totem' || (sales ?? []).some((s) => s.point_id === p.id))
    .map((p) => { const ps = ok.filter((s) => s.point_id === p.id); return { p, n: ps.length, cents: ps.reduce((a, s) => a + s.total_cents, 0) }; })
    .filter((x) => x.n > 0 || x.p.is_active);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  const shownSessions = sessions.filter((s) => !fPoint || s.point_id === fPoint);

  const exportRows = () => rows.map((s) => [s.number, fmtT(s.created_at), pName(s.point_id), s.customer_name ?? (s.customer_doc ? `CPF ${s.customer_doc}` : ''), payLabel(s.id), brl(s.total_cents), s.status === 'cancelada' ? 'Cancelada' : 'Concluída']);
  const header = ['Nº', 'Hora', 'Ponto', 'Cliente', 'Pagamento', 'Total', 'Situação'];
  const pointIcon = (id: string) => POINT_ICON[points.find((p) => p.id === id)?.kind ?? 'quiosque'];

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-end gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3">
        <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Data<input type="date" className={`${field} w-40`} value={day} onChange={(e) => setDay(e.target.value || todayAcre())} /></label>
        <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Ponto de venda
          <select className={`${field} w-44`} value={fPoint} onChange={(e) => setFPoint(e.target.value)}><option value="">Todos</option>{points.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Status
          <select className={`${field} w-36`} value={fStatus} onChange={(e) => setFStatus(e.target.value as typeof fStatus)}><option value="">Todos</option><option value="concluida">Concluídas</option><option value="cancelada">Canceladas</option></select></label>
        <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Forma de pagamento
          <select className={`${field} w-48`} value={fMethod} onChange={(e) => setFMethod(e.target.value as typeof fMethod)}><option value="">Todas</option>{(Object.keys(METHOD_LABEL) as PayMethod[]).map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}<option value="misto">Misto (2+ formas)</option></select></label>
        <label className="grid min-w-[200px] flex-1 gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Buscar
          <span className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" /><input className={`${field} pl-9`} placeholder="Nº, cliente ou valor" value={q} onChange={(e) => setQ(e.target.value)} /></span></label>
        <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Atualizar</Button>
        <Menu label="Exportar" triggerClass="inline-flex h-10 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm font-medium hover:bg-[var(--color-surface-hover)]"
          trigger={<><Download className="h-4 w-4" />Exportar<ChevronDown className="h-4 w-4" /></>}
          items={[
            { label: 'Excel (.xlsx)', icon: FileSpreadsheet, onClick: () => void exportExcel(`vendas-pdv-${day}`, 'Vendas', header, exportRows()) },
            { label: 'PDF', icon: FileText, onClick: () => exportPdf('Vendas do PDV', `${fmtD(day)}${fPoint ? ` · ${pName(fPoint)}` : ''}`, header, exportRows(), { rightCols: [5], statusCol: 6, footer: ['', '', '', '', 'Total concluídas', brl(fat), ''] }) },
          ]} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile icon={ShoppingCart} color="#0057D6" label="Vendas" value={String(ok.length)} sub="concluídas no dia" />
        <KpiTile icon={Banknote} color="#16a34a" label="Faturamento" value={brl(fat)} sub="sem as canceladas" />
        <KpiTile icon={Tag} color="#7c3aed" label="Ticket médio" value={brl(ok.length ? Math.round(fat / ok.length) : 0)} sub="por venda" />
        <KpiTile icon={CircleX} color="#dc2626" label="Canceladas" value={String(base.length - ok.length)} sub={brl(base.filter((s) => s.status === 'cancelada').reduce((a, s) => a + s.total_cents, 0))} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel icon={Store} title="Caixas do dia" desc="Abertos neste dia (e os que ainda estão abertos).">
          {shownSessions.length === 0 ? <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">Nenhum caixa aberto neste dia.</p> : (
            <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {shownSessions.map((s) => {
                const diff = s.counted_cents != null && s.expected_cents != null ? s.counted_cents - s.expected_cents : null;
                const I = pointIcon(s.point_id);
                return (
                  <li key={s.id} className="grid gap-2 rounded-xl border border-[var(--color-border-card)] p-3 text-sm">
                    <p className="flex items-center gap-2 font-semibold"><span className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]"><I className="h-5 w-5" /></span>
                      <span className="min-w-0 flex-1 truncate">{pName(s.point_id)}</span>{s.status === 'aberto' ? <Chip tone="ok">Aberto</Chip> : <Chip tone="muted">Fechado</Chip>}</p>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
                      <dt className="text-[var(--color-text-muted)]">Abertura</dt><dd>{fmtD(s.opened_at)} {fmtT(s.opened_at)}{s.closed_at ? ` – ${fmtT(s.closed_at)}` : ''}</dd>
                      <dt className="text-[var(--color-text-muted)]">Operador</dt><dd className="truncate">{opName(s.opened_by)}</dd>
                      <dt className="text-[var(--color-text-muted)]">Fundo</dt><dd>{brl(s.opening_cents)}</dd>
                      {s.summary && <><dt className="text-[var(--color-text-muted)]">Vendido</dt><dd>{brl(s.summary.total_cents)} · contado {brl(s.counted_cents ?? 0)}
                        {diff !== null && <b className={diff === 0 ? 'ml-1 text-[var(--color-success)]' : 'ml-1 text-[var(--color-error)]'}>{diff === 0 ? 'OK' : `${diff > 0 ? '+' : '−'}${brl(Math.abs(diff))}`}</b>}</dd></>}
                    </dl>
                    <Button variant="outline" size="sm" onClick={() => void printClosing(s.id).catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" />{s.status === 'aberto' ? 'Imprimir parcial' : 'Imprimir fechamento'}</Button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <Panel icon={BarChart3} title="Totais por ponto" desc="Vendas concluídas no dia.">
          <ul className="grid gap-1.5 text-sm">
            {perPoint.map(({ p, n, cents }) => { const I = POINT_ICON[p.kind]; return (
              <li key={p.id} className="flex items-center gap-2 rounded-lg px-1 py-1.5"><I className="h-4 w-4 text-[var(--color-text-muted)]" /><span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-xs text-[var(--color-text-muted)]">{n} venda{n === 1 ? '' : 's'}</span><b className="shrink-0 text-right tabular-nums">{brl(cents)}</b></li>
            ); })}
          </ul>
          <div className="mt-3 flex items-center justify-between rounded-xl bg-[var(--color-accent-subtle)] px-3 py-2.5"><span className="font-semibold">Total do dia</span><span className="text-xl font-bold tabular-nums text-[var(--accent-primary)]">{brl(fat)}</span></div>
        </Panel>
      </div>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-[var(--color-surface-hover)] text-left text-xs font-semibold text-[var(--color-text-secondary)]"><tr>
              <th className="px-4 py-2.5">Nº</th><th className="px-3 py-2.5">Hora</th><th className="px-3 py-2.5">Ponto</th><th className="px-3 py-2.5">Cliente</th><th className="px-3 py-2.5">Pagamento</th>
              <th className="px-3 py-2.5 text-right">Total</th><th className="px-3 py-2.5">Situação</th><th className="px-3 py-2.5 text-right">Ações</th></tr></thead>
            <tbody>
              {shown.map((s) => {
                const ms = payOf.get(s.id) ?? []; const PI = ms.length === 1 ? METHOD_ICON[ms[0]] : ms.length > 1 ? Layers : null;
                return (
                  <tr key={s.id} className="border-t border-[var(--color-border-soft,var(--color-border-card))] hover:bg-[var(--color-surface-hover)]">
                    <td className="px-4 py-2.5 font-semibold">{s.number}</td><td className="px-3 py-2.5 tabular-nums">{fmtT(s.created_at)}</td><td className="px-3 py-2.5">{pName(s.point_id)}</td>
                    <td className="max-w-[200px] truncate px-3 py-2.5">{s.customer_name ?? (s.customer_doc ? `CPF ${s.customer_doc.replace(/^(\d{3})\d{6}(\d{2})$/, '$1.***.***-$2')}` : '—')}</td>
                    <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5">{PI && <PI className="h-4 w-4 text-[var(--color-text-muted)]" />}{payLabel(s.id)}</span></td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{brl(s.total_cents)}</td>
                    <td className="px-3 py-2.5">{s.status === 'cancelada' ? <Chip tone="bad">Cancelada</Chip> : <Chip tone="ok">Concluída</Chip>}</td>
                    <td className="px-3 py-1.5 text-right">
                      <span className="inline-flex items-center gap-1">
                        <button type="button" aria-label={`Ver venda ${s.number}`} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[var(--color-surface)]" onClick={() => setOpen({ sale: s })}><Eye className="h-4 w-4" /></button>
                        <Menu label={`Mais ações da venda ${s.number}`} triggerClass="grid h-8 w-8 place-items-center rounded-lg hover:bg-[var(--color-surface)]" trigger={<Ellipsis className="h-4 w-4" />}
                          items={[
                            { label: 'Ver detalhes', icon: Eye, onClick: () => setOpen({ sale: s }) },
                            { label: 'Reimprimir (2ª via)', icon: Printer, onClick: () => void printSale(s.id, null).catch((e) => toast.error((e as Error).message)) },
                            { label: 'Cancelar venda', icon: Ban, danger: true, hidden: !canManage || s.status === 'cancelada', onClick: () => setOpen({ sale: s, cancel: true }) },
                          ]} />
                      </span>
                    </td>
                  </tr>
                );
              })}
              {sales && !rows.length && <tr><td colSpan={8} className="p-8 text-center text-[var(--color-text-muted)]">{sales.length ? 'Nenhuma venda com estes filtros.' : 'Nenhuma venda neste dia.'}</td></tr>}
              {!sales && <tr><td colSpan={8} className="p-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
            </tbody>
          </table>
        </div>
        {rows.length > PAGE && (
          <div className="flex items-center justify-between border-t border-[var(--color-border-soft,var(--color-border-card))] px-4 py-2 text-xs text-[var(--color-text-secondary)]">
            <span>{page * PAGE + 1}–{Math.min(rows.length, page * PAGE + PAGE)} de {rows.length}</span>
            <span className="flex gap-1"><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Anterior</Button><Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Próxima</Button></span>
          </div>
        )}
      </section>
      {open && <SaleDialog sale={open.sale} canManage={canManage} focusCancel={open.cancel} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void load(); }} />}
    </div>
  );
}

function SaleDialog({ sale, canManage, focusCancel, onClose, onChanged }: { sale: Sale; canManage: boolean; focusCancel?: boolean; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<{ items: Array<{ description: string; qty: number; total_cents: number; visit_date: string | null }>; pays: Array<{ method: PayMethod; amount_cents: number; change_cents: number; tef_nsu: string | null; tef_brand: string | null }>; tickets: Array<{ code: string; kind: string; visit_date: string; status: string }> } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void Promise.all([
      db().from('pdv_sale_items').select('description, qty, total_cents, visit_date').eq('sale_id', sale.id),
      db().from('pdv_payments').select('method, amount_cents, change_cents, tef_nsu, tef_brand').eq('sale_id', sale.id),
      db().from('pdv_tickets').select('code, kind, visit_date, status').eq('sale_id', sale.id),
    ]).then(([i, p, t]) => setD({ items: (i.data ?? []) as never, pays: (p.data ?? []) as never, tickets: (t.data ?? []) as never }));
  }, [sale.id]);
  const cancel = async () => {
    if (!window.confirm(`Cancelar a venda nº ${sale.number}? Ingressos não usados deixam de valer e o cartão é estornado.`)) return;
    setBusy(true);
    try {
      await rpc('pdv_sale_cancel', { p_sale: sale.id, p_reason: reason });
      toast.success('Venda cancelada. Devolva o dinheiro/estorne o cartão de crédito se for o caso.');
      void printCancel(sale.id).catch((e) => toast.error((e as Error).message));
      onChanged();
    }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Venda nº ${sale.number}`} description={`${fmtD(sale.created_at)} ${fmtT(sale.created_at)}${sale.customer_name ? ` · ${sale.customer_name}` : ''}`} widthClass="max-w-xl">
      {!d ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : (
        <div className="grid gap-3 text-sm">
          <ul className="divide-y divide-[var(--color-border-soft,var(--color-border-card))] rounded-xl border border-[var(--color-border-card)] px-3">
            {d.items.map((i, k) => <li key={k} className="flex justify-between gap-2 py-2"><span>{i.qty}× {i.description}{i.visit_date ? ` · ${fmtD(i.visit_date)}` : ''}</span><b className="tabular-nums">{brl(i.total_cents)}</b></li>)}
            {sale.discount_cents > 0 && <li className="flex justify-between py-2"><span>Desconto</span><b>− {brl(sale.discount_cents)}</b></li>}
            <li className="flex justify-between py-2 font-semibold"><span>Total</span><span>{brl(sale.total_cents)}</span></li>
          </ul>
          <ul className="grid gap-1">{d.pays.map((p, k) => <li key={k} className="flex justify-between"><span>{METHOD_LABEL[p.method]}{p.tef_nsu ? ` · NSU ${p.tef_nsu}${p.tef_brand ? ` · ${p.tef_brand}` : ''}` : ''}{p.change_cents ? ` · troco ${brl(p.change_cents)}` : ''}</span><b className="tabular-nums">{brl(p.amount_cents)}</b></li>)}</ul>
          {d.tickets.length > 0 && <ul className="grid gap-1 text-xs">{d.tickets.map((t) => <li key={t.code} className="flex justify-between font-mono"><span>{t.code} · {t.kind === 'day_use' ? 'Day Use' : 'Estacionamento'} · {fmtD(t.visit_date)}</span><span>{t.status}</span></li>)}</ul>}
          <Button variant="outline" onClick={() => void printSale(sale.id, null).catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" />Reimprimir (2ª via)</Button>
          {sale.status === 'cancelada' ? <p className="rounded-xl bg-[rgba(239,68,68,0.1)] p-3 text-[var(--color-error)]">Cancelada em {fmtD(sale.canceled_at)}: {sale.cancel_reason}</p>
            : canManage && (
              <div className="grid gap-2 rounded-xl border border-[var(--color-border-card)] p-3">
                <input className={field} placeholder="Motivo do cancelamento" autoFocus={focusCancel} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                <Button variant="destructive" loading={busy} disabled={reason.trim().length < 5} onClick={() => void cancel()}><Ban className="h-4 w-4" />Cancelar venda</Button>
                <p className="text-xs text-[var(--color-text-muted)]">Só no caixa ainda aberto. TEF/maquininha: faça o estorno no pinpad/maquininha.</p>
              </div>
            )}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- Central de Cartões
const MOVE_LABEL: Record<string, string> = {
  carga: 'Recarga', consumo: 'Consumo', estorno_carga: 'Estorno de recarga', estorno_consumo: 'Estorno de consumo', ajuste: 'Ajuste',
  transf_saida: 'Transferência enviada', transf_entrada: 'Transferência recebida',
};
const EVENT_LABEL: Record<string, string> = { consulta: 'Consulta', bloqueio: 'Bloqueio', desbloqueio: 'Desbloqueio', segunda_via: 'Segunda via', transferencia: 'Transferência', dados: 'Dados alterados' };
const BANNER_KEY = 'megacrm_pdv_cards_banner';
const MOVES_PAGE = 10;
interface CardMove { id: string; kind: string; amount_cents: number; balance_after: number; session_id: string | null; sale_id: string | null; note: string | null; created_by: string | null; created_at: string }
interface CardEvent { id: string; kind: string; note: string | null; created_at: string; point_id: string | null; created_by: string | null; pdv_cards: { code: string; holder_name: string | null } | null }
interface CardsDay { consultas: number; recargas: number; recargas_cents: number; bloqueios: number; entradas: number; last_read: { code: string; holder_name: string | null; at: string; point: string | null } | null }
const dt = (d: string) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtPhone = (p: string | null | undefined) => (!p ? '—' : p.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3'));

function CardsTab({ points, canManage, canSell, goCaixa }: { points: Point[]; canManage: boolean; canSell: boolean; goCaixa: (recargaCard?: string) => void }) {
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(() => { try { return localStorage.getItem(BANNER_KEY) !== '0'; } catch { return true; } });
  const [dlg, setDlg] = useState<null | 'dados' | 'ajuste' | 'transferir' | 'segunda_via' | 'bloquear' | 'qr'>(null);
  const [day, setDay] = useState<CardsDay | null>(null);
  const [events, setEvents] = useState<CardEvent[]>([]);
  const [moves, setMoves] = useState<CardMove[] | null>(null);
  const [movesTotal, setMovesTotal] = useState(0);
  const [mPage, setMPage] = useState(0);
  const [mKind, setMKind] = useState('');
  const [sessPoint, setSessPoint] = useState<Record<string, string>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const { allOperators } = useOperators();
  const opName = (id: string | null) => (id ? operatorLabel(allOperators.find((o) => o.user_id === id)) || '—' : 'Sistema');
  const pName = (id: string | null | undefined) => (id ? points.find((p) => p.id === id)?.name ?? '—' : null);
  const myPoint = (() => { try { return localStorage.getItem('megacrm_pdv_point'); } catch { return null; } })();

  const loadSide = useCallback(async () => {
    const [d, ev] = await Promise.all([
      rpc<CardsDay>('pdv_cards_day', { p_day: todayAcre() }).catch(() => null),
      db().from('pdv_card_events').select('id, kind, note, created_at, point_id, created_by, pdv_cards(code, holder_name)').order('created_at', { ascending: false }).limit(8),
    ]);
    setDay(d); setEvents((ev.data ?? []) as unknown as CardEvent[]);
  }, []);
  useEffect(() => { void loadSide(); }, [loadSide]);

  const loadMoves = useCallback(async () => {
    if (!info?.found || !info.id) { setMoves(null); return; }
    let qy = db().from('pdv_card_moves').select('id, kind, amount_cents, balance_after, session_id, sale_id, note, created_by, created_at', { count: 'exact' }).eq('card_id', info.id);
    if (mKind) qy = mKind === 'transf' ? qy.in('kind', ['transf_saida', 'transf_entrada']) : mKind === 'estorno' ? qy.in('kind', ['estorno_carga', 'estorno_consumo']) : qy.eq('kind', mKind);
    const { data, count, error } = await qy.order('created_at', { ascending: false }).range(mPage * MOVES_PAGE, mPage * MOVES_PAGE + MOVES_PAGE - 1);
    if (error) { toast.error(errText(error.message)); return; }
    const rows = (data ?? []) as CardMove[];
    setMoves(rows); setMovesTotal(count ?? rows.length);
    const ids = [...new Set(rows.map((r) => r.session_id).filter((x): x is string => !!x && !(x in sessPoint)))];
    if (ids.length) {
      const { data: ss } = await db().from('pdv_sessions').select('id, point_id').in('id', ids);
      setSessPoint((m) => ({ ...m, ...Object.fromEntries(((ss ?? []) as Array<{ id: string; point_id: string }>).map((s) => [s.id, s.point_id])) }));
    }
  }, [info?.found, info?.id, mKind, mPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void loadMoves(); }, [loadMoves]);

  const look = async (c = code) => {
    const cc = cardCode(c);
    if (cc.length !== 10) { toast.error('O cartão tem 10 caracteres.'); return; }
    setBusy(true);
    try { const r = await rpc<CardInfo>('pdv_card_read', { p_code: cc, p_point: myPoint }); setInfo(r); setCode(cc); setMPage(0); setMKind(''); void loadSide(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const act = async (action: string, p: Record<string, unknown> = {}, msg = 'Feito.') => {
    if (!info) return false;
    try {
      const r = await rpc<CardInfo>('pdv_card_admin', { p_code: info.code, p_action: action, p });
      // segunda via devolve o cartão NOVO; os outros, o mesmo cartão atualizado
      const fresh = await rpc<CardInfo>('pdv_card_lookup', { p_code: r.code });
      setInfo({ ...info, ...fresh, created_at: r.code === info.code ? info.created_at : undefined, holder_phone: action === 'dados' ? (p.holder_phone as string) || null : info.holder_phone });
      setCode(r.code); setMPage(0); toast.success(msg); void loadSide(); void loadMoves();
      return true;
    } catch (e) { toast.error((e as Error).message); return false; }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(info?.code ?? ''); toast.success('Número copiado.'); } catch { toast.error('Não deu para copiar.'); } };
  const closeBanner = () => { setBanner(false); try { localStorage.setItem(BANNER_KEY, '0'); } catch { /* ok */ } };
  const found = info?.found ? info : null;
  const pages = Math.max(1, Math.ceil(movesTotal / MOVES_PAGE));

  return (
    <div className="grid grid-cols-1 gap-4">
      {banner && (
        <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] px-4 py-3 text-sm">
          <Info className="h-5 w-5 shrink-0 text-[var(--accent-primary)]" />
          <p className="min-w-[220px] flex-1">A <b>venda e a recarga</b> são feitas no <b>Caixa</b>. Aqui você consulta o cartão, vê o extrato, bloqueia, faz segunda via e transfere saldo.</p>
          {canSell && <Button size="sm" variant="outline" onClick={() => goCaixa()}><ShoppingCart className="h-4 w-4" />Ir para o Caixa</Button>}
          <button type="button" aria-label="Fechar aviso" className="grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--color-surface)]" onClick={closeBanner}><X className="h-4 w-4" /></button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-4">
          <Panel icon={Nfc} title="Consultar cartão" desc="Passe o cartão no leitor (ele digita o código e dá Enter) ou digite o número.">
            <div className="flex flex-wrap gap-2">
              <div className="relative min-w-[240px] flex-1">
                <Nfc className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--accent-primary)]" />
                <input ref={inputRef} className={`${field} h-12 pl-11 font-mono text-lg tracking-widest`} placeholder="Passe o cartão no leitor ou digite o código" value={code} autoFocus maxLength={20} autoComplete="off"
                  onChange={(e) => { setCode(cardCode(e.target.value).slice(0, 10)); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void look(); } }} />
              </div>
              <Button className="h-12" loading={busy} disabled={code.length !== 10} onClick={() => void look()}><Search className="h-4 w-4" />Consultar</Button>
              <Button className="h-12" variant="outline" onClick={() => { setCode(''); setInfo(null); inputRef.current?.focus(); toast.message('Pode passar o cartão no leitor.'); }}><ScanLine className="h-4 w-4" />Ler no leitor</Button>
              <Button className="h-12" variant="outline" onClick={() => setDlg('qr')}><ScanQrCode className="h-4 w-4" />Conferir QR</Button>
            </div>
            {info && !info.found && <p className="mt-3 rounded-lg bg-[var(--color-surface-hover)] p-3 text-sm">Cartão <b className="font-mono">{info.code}</b> sem cadastro — ele é criado na primeira recarga, no Caixa.{canSell && <Button size="sm" variant="link" onClick={() => goCaixa(info.code)}>Fazer a primeira recarga</Button>}</p>}
          </Panel>

          <Panel icon={UserRound} title="Dados do cartão" right={found && canManage ? <Button size="sm" variant="ghost" onClick={() => setDlg('dados')}><Pencil className="h-4 w-4" />Editar</Button> : undefined}>
            {!found ? <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">Consulte um cartão para ver os dados.</p> : (
              <div className="grid grid-cols-1 gap-4">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-[var(--color-accent-subtle)] text-2xl font-bold text-[var(--accent-primary)]">{found.holder_name ? found.holder_name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : <UserRound className="h-8 w-8" />}</span>
                  <div className="min-w-[200px] flex-1">
                    <p className="truncate text-lg font-semibold">{found.holder_name || 'Sem nome cadastrado'}</p>
                    <p className="flex items-center gap-1.5 text-sm text-[var(--color-text-secondary)]">Nº do cartão <b className="font-mono text-[var(--color-text-primary)]">{found.code}</b>
                      <button type="button" aria-label="Copiar número" className="grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--color-surface-hover)]" onClick={() => void copy()}><Copy className="h-3.5 w-3.5" /></button></p>
                    <p className="text-xs text-[var(--color-text-muted)]">Telefone {fmtPhone(found.holder_phone)}{found.created_at ? ` · desde ${fmtD(found.created_at)}` : ''}</p>
                  </div>
                  <div className="ml-auto text-right">
                    {found.status === 'ativo' ? <Chip tone="ok">Ativo</Chip> : <Chip tone="bad">Bloqueado</Chip>}
                    <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Saldo</p>
                    <p className="text-3xl font-bold tabular-nums text-[var(--accent-primary)]">{brl(found.balance_cents ?? 0)}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canSell && <Button disabled={found.status !== 'ativo'} onClick={() => goCaixa(found.code)}><Wallet className="h-4 w-4" />Recarregar</Button>}
                  {canManage && <>
                    {found.status === 'ativo'
                      ? <Button variant="outline" className="text-[var(--color-error)]" onClick={() => setDlg('bloquear')}><Lock className="h-4 w-4" />Bloquear</Button>
                      : <Button variant="outline" onClick={() => void act('desbloquear', {}, 'Cartão desbloqueado.')}><LockOpen className="h-4 w-4" />Desbloquear</Button>}
                    <Button variant="outline" onClick={() => setDlg('segunda_via')}><CreditCard className="h-4 w-4" />Segunda via</Button>
                    <Button variant="outline" disabled={!found.balance_cents || found.status !== 'ativo'} onClick={() => setDlg('transferir')}><ArrowLeftRight className="h-4 w-4" />Transferir saldo</Button>
                    <Button variant="ghost" onClick={() => setDlg('ajuste')}><SlidersHorizontal className="h-4 w-4" />Ajuste</Button>
                  </>}
                </div>
              </div>
            )}
          </Panel>

          <Panel icon={History} title="Movimentações do cartão"
            right={found ? <select aria-label="Tipo de movimentação" className={`${field} h-9 !w-48`} value={mKind} onChange={(e) => { setMKind(e.target.value); setMPage(0); }}>
              <option value="">Todos os tipos</option><option value="carga">Recargas</option><option value="consumo">Consumos</option><option value="estorno">Estornos</option><option value="ajuste">Ajustes</option><option value="transf">Transferências</option></select> : undefined}>
            {!found ? <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">O extrato aparece aqui.</p> : (
              <>
                <div className="-mx-4 overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="bg-[var(--color-surface-hover)] text-left text-xs font-semibold text-[var(--color-text-secondary)]"><tr>
                      <th className="px-4 py-2">Data/Hora</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Origem</th><th className="px-3 py-2 text-right">Valor</th><th className="px-3 py-2 text-right">Saldo</th><th className="px-4 py-2">Operador</th></tr></thead>
                    <tbody>
                      {(moves ?? []).map((m) => (
                        <tr key={m.id} className="border-t border-[var(--color-border-soft,var(--color-border-card))]">
                          <td className="whitespace-nowrap px-4 py-2 tabular-nums">{dt(m.created_at)}</td>
                          <td className="px-3 py-2"><span className="font-medium">{MOVE_LABEL[m.kind] ?? m.kind}</span>{m.note && <span className="block max-w-[260px] truncate text-xs text-[var(--color-text-muted)]" title={m.note}>{m.note}</span>}</td>
                          <td className="px-3 py-2">{(m.session_id && pName(sessPoint[m.session_id])) || (m.sale_id ? 'Venda' : 'Central de Cartões')}</td>
                          <td className={`px-3 py-2 text-right font-semibold tabular-nums ${m.amount_cents < 0 ? 'text-[var(--color-error)]' : 'text-[var(--color-success)]'}`}>{m.amount_cents > 0 ? '+' : '−'}{brl(Math.abs(m.amount_cents))}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{brl(m.balance_after)}</td>
                          <td className="max-w-[160px] truncate px-4 py-2">{opName(m.created_by)}</td>
                        </tr>
                      ))}
                      {moves && !moves.length && <tr><td colSpan={6} className="p-6 text-center text-[var(--color-text-muted)]">Nenhuma movimentação{mKind ? ' deste tipo' : ''}.</td></tr>}
                      {!moves && <tr><td colSpan={6} className="p-6 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
                    </tbody>
                  </table>
                </div>
                {movesTotal > MOVES_PAGE && (
                  <div className="mt-3 flex items-center justify-between text-xs text-[var(--color-text-secondary)]">
                    <span>{mPage * MOVES_PAGE + 1}–{Math.min(movesTotal, mPage * MOVES_PAGE + MOVES_PAGE)} de {movesTotal}</span>
                    <span className="flex gap-1"><Button size="sm" variant="outline" disabled={mPage === 0} onClick={() => setMPage((p) => p - 1)}>Anterior</Button><Button size="sm" variant="outline" disabled={mPage >= pages - 1} onClick={() => setMPage((p) => p + 1)}>Próxima</Button></span>
                  </div>
                )}
              </>
            )}
          </Panel>
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-4">
          <Panel icon={ChartColumn} title="Resumo do dia" right={<button type="button" aria-label="Atualizar resumo" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[var(--color-surface-hover)]" onClick={() => void loadSide()}><RefreshCw className="h-4 w-4" /></button>}>
            <ul className="grid grid-cols-2 gap-2">
              {([[Search, 'Consultas', String(day?.consultas ?? 0), null, '#0057D6'], [Wallet, 'Recargas', String(day?.recargas ?? 0), brl(day?.recargas_cents ?? 0), '#16a34a'],
                [Lock, 'Bloqueios', String(day?.bloqueios ?? 0), null, '#dc2626'], [Ticket, 'Entradas na catraca', String(day?.entradas ?? 0), 'Day Use', '#7c3aed']] as const).map(([I, l, v, sub, c]) => (
                <li key={l} className="rounded-xl border border-[var(--color-border-card)] p-3">
                  <I className="h-5 w-5" style={{ color: c }} /><p className="mt-1 text-xs text-[var(--color-text-secondary)]">{l}</p>
                  <p className="text-xl font-bold tabular-nums">{v}</p>{sub && <p className="text-xs text-[var(--color-text-muted)]">{sub}</p>}
                </li>
              ))}
            </ul>
          </Panel>
          <Panel icon={Clock} title="Última leitura">
            {day?.last_read ? (
              <button type="button" className="flex w-full items-center gap-3 rounded-xl border border-[var(--color-border-card)] p-3 text-left hover:border-[var(--accent-primary)]" onClick={() => { setCode(day.last_read!.code); void look(day.last_read!.code); }}>
                <Nfc className="h-6 w-6 text-[var(--accent-primary)]" />
                <span className="min-w-0 flex-1"><span className="block font-mono font-semibold">{day.last_read.code}</span><span className="block truncate text-xs text-[var(--color-text-secondary)]">{day.last_read.holder_name || 'Sem nome'}{day.last_read.point ? ` · ${day.last_read.point}` : ''}</span></span>
                <span className="text-xs text-[var(--color-text-muted)]">{dt(day.last_read.at)}</span>
              </button>
            ) : <p className="text-sm text-[var(--color-text-muted)]">Nenhuma leitura ainda.</p>}
          </Panel>
          {canSell && (
            <Panel icon={ShoppingCart} title="Atalhos de venda">
              <div className="grid gap-2">
                <Button variant="outline" className="justify-start" onClick={() => goCaixa()}><ShoppingCart className="h-4 w-4" />Abrir Caixa (venda)</Button>
                <Button variant="outline" className="justify-start" onClick={() => goCaixa(found?.status === 'ativo' ? found.code : '')}><Wallet className="h-4 w-4" />Fazer recarga do cartão</Button>
              </div>
            </Panel>
          )}
          <Panel icon={History} title="Últimas leituras e acessos">
            <ul className="grid gap-1 text-sm">
              {events.map((e) => (
                <li key={e.id} className="flex items-start gap-2 rounded-lg px-1 py-1.5">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${e.kind === 'bloqueio' ? 'bg-[var(--color-error)]' : e.kind === 'consulta' ? 'bg-[var(--accent-primary)]' : 'bg-[#f59e0b]'}`} />
                  <span className="min-w-0 flex-1"><span className="font-medium">{EVENT_LABEL[e.kind] ?? e.kind}</span> <span className="font-mono text-xs">{e.pdv_cards?.code}</span>
                    <span className="block truncate text-xs text-[var(--color-text-muted)]">{[pName(e.point_id), opName(e.created_by), e.note].filter(Boolean).join(' · ')}</span></span>
                  <span className="whitespace-nowrap text-xs text-[var(--color-text-muted)]">{fmtT(e.created_at)}</span>
                </li>
              ))}
              {!events.length && <li className="text-[var(--color-text-muted)]">Nada registrado ainda.</li>}
            </ul>
          </Panel>
        </div>
      </div>

      {dlg === 'qr' && <TicketCheckDialog onClose={() => setDlg(null)} />}
      {found && dlg === 'dados' && <CardDataDialog card={found} onClose={() => setDlg(null)} onSave={async (n, ph) => { if (await act('dados', { holder_name: n, holder_phone: ph }, 'Dados salvos.')) setDlg(null); }} />}
      {found && dlg === 'bloquear' && <ReasonDialog title={`Bloquear o cartão ${found.code}?`} desc="O cartão deixa de pagar e de receber recarga até ser desbloqueado. O saldo fica guardado." action="Bloquear cartão" danger optional
        onClose={() => setDlg(null)} onOk={async (reason) => { if (await act('bloquear', { reason }, 'Cartão bloqueado.')) setDlg(null); }} />}
      {found && dlg === 'ajuste' && <AdjustDialog card={found} onClose={() => setDlg(null)} onOk={async (cents, reason) => { if (await act('ajuste', { amount_cents: cents, reason }, 'Ajuste lançado.')) setDlg(null); }} />}
      {found && (dlg === 'transferir' || dlg === 'segunda_via') && <TransferDialog card={found} mode={dlg} onClose={() => setDlg(null)}
        onOk={async (to, cents, reason) => { if (await act(dlg, { to_code: to, reason, ...(dlg === 'transferir' ? { amount_cents: cents } : {}) }, dlg === 'segunda_via' ? 'Segunda via feita: o cartão antigo foi bloqueado.' : 'Saldo transferido.')) setDlg(null); }} />}
    </div>
  );
}

function CardDataDialog({ card, onClose, onSave }: { card: CardInfo; onClose: () => void; onSave: (name: string, phone: string) => Promise<void> }) {
  const [name, setName] = useState(card.holder_name ?? '');
  const [phone, setPhone] = useState(card.holder_phone ?? '');
  const [busy, setBusy] = useState(false);
  const digits = phone.replace(/\D/g, '');
  return (
    <Dialog open onClose={onClose} title="Dados do cartão" description={`Cartão ${card.code}`} widthClass="max-w-md">
      <div className="grid gap-3 text-sm">
        <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Nome de quem usa<input className={field} value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Telefone (com DDD)<input className={field} inputMode="tel" value={phone} maxLength={20} placeholder="(68) 99999-9999" onChange={(e) => setPhone(e.target.value)} /></label>
        {digits && (digits.length < 10 || digits.length > 13) && <p className="text-xs text-[var(--color-error)]">Telefone com DDD: 10 a 13 números.</p>}
        <Button loading={busy} disabled={!!digits && (digits.length < 10 || digits.length > 13)} onClick={async () => { setBusy(true); await onSave(name.trim(), digits); setBusy(false); }}>Salvar</Button>
      </div>
    </Dialog>
  );
}

function ReasonDialog({ title, desc, action, danger, optional, onClose, onOk }: { title: string; desc: string; action: string; danger?: boolean; optional?: boolean; onClose: () => void; onOk: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} title={title} description={desc} widthClass="max-w-md">
      <div className="grid gap-3">
        <input className={field} placeholder={optional ? 'Motivo (opcional): perda, roubo…' : 'Motivo (mín. 5 letras)'} value={reason} maxLength={200} autoFocus onChange={(e) => setReason(e.target.value)} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Voltar</Button>
          <Button variant={danger ? 'destructive' : 'default'} loading={busy} disabled={!optional && reason.trim().length < 5} onClick={async () => { setBusy(true); await onOk(reason.trim()); setBusy(false); }}>{action}</Button></div>
      </div>
    </Dialog>
  );
}

function AdjustDialog({ card, onClose, onOk }: { card: CardInfo; onClose: () => void; onOk: (cents: number, reason: string) => Promise<void> }) {
  const [neg, setNeg] = useState(false);
  const [v, setV] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const cents = parseBRL(v) ?? 0;
  return (
    <Dialog open onClose={onClose} title="Ajuste de saldo" description={`Cartão ${card.code} · saldo ${brl(card.balance_cents ?? 0)}. Fica no extrato com o motivo.`} widthClass="max-w-md">
      <div className="grid gap-3">
        <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-2">
          <select className={field} value={neg ? '-' : '+'} onChange={(e) => setNeg(e.target.value === '-')}><option value="+">Somar</option><option value="-">Tirar</option></select>
          <input className={field} inputMode="numeric" placeholder="R$ 0,00" value={v} autoFocus onChange={(e) => setV(maskMoney(e.target.value))} />
        </div>
        <input className={field} placeholder="Motivo (mín. 5 letras)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        {neg && cents > (card.balance_cents ?? 0) && <p className="text-xs text-[var(--color-error)]">Maior que o saldo do cartão.</p>}
        <Button loading={busy} disabled={!cents || reason.trim().length < 5 || (neg && cents > (card.balance_cents ?? 0))} onClick={async () => { setBusy(true); await onOk((neg ? -1 : 1) * cents, reason.trim()); setBusy(false); }}>Lançar ajuste</Button>
      </div>
    </Dialog>
  );
}

function TransferDialog({ card, mode, onClose, onOk }: { card: CardInfo; mode: 'transferir' | 'segunda_via'; onClose: () => void; onOk: (to: string, cents: number, reason: string) => Promise<void> }) {
  const [to, setTo] = useState('');
  const [dest, setDest] = useState<CardInfo | null>(null);
  const [v, setV] = useState(maskMoney(String(card.balance_cents ?? 0)));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const cents = mode === 'segunda_via' ? card.balance_cents ?? 0 : parseBRL(v) ?? 0;
  const lookDest = async (c: string) => { if (c.length === 10) try { setDest(await rpc<CardInfo>('pdv_card_lookup', { p_code: c })); } catch { setDest(null); } };
  const sv = mode === 'segunda_via';
  const bad = to.length !== 10 || to === card.code || reason.trim().length < 5 || dest?.status === 'bloqueado' || (sv && dest?.found) || (!sv && (cents <= 0 || cents > (card.balance_cents ?? 0)));
  return (
    <Dialog open onClose={onClose} title={sv ? 'Segunda via do cartão' : 'Transferir saldo'} widthClass="max-w-md"
      description={sv ? `Passe o cartão NOVO. Ele recebe o titular e todo o saldo (${brl(card.balance_cents ?? 0)}); o cartão ${card.code} fica bloqueado.` : `De ${card.code} (saldo ${brl(card.balance_cents ?? 0)}) para outro cartão.`}>
      <div className="grid gap-3 text-sm">
        <div className="relative"><Nfc className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--accent-primary)]" />
          <input className={`${field} h-12 pl-10 font-mono text-lg tracking-widest`} placeholder={sv ? 'Passe o cartão novo' : 'Passe o cartão de destino'} value={to} maxLength={20} autoFocus autoComplete="off"
            onChange={(e) => { const c = cardCode(e.target.value).slice(0, 10); setTo(c); setDest(null); if (c.length === 10) void lookDest(c); }} /></div>
        {to === card.code && <p className="text-xs text-[var(--color-error)]">É o mesmo cartão.</p>}
        {dest && to !== card.code && (dest.found
          ? <p className={`text-xs ${dest.status === 'bloqueado' || sv ? 'text-[var(--color-error)]' : ''}`}>{sv ? 'Este cartão já está em uso — para segunda via use um cartão novo.' : `Destino: ${dest.holder_name || 'sem nome'} · saldo ${brl(dest.balance_cents ?? 0)}${dest.status === 'bloqueado' ? ' · BLOQUEADO' : ''}`}</p>
          : <p className="text-xs text-[var(--color-text-secondary)]">Cartão novo — será ativado agora.</p>)}
        {!sv && <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Valor<input className={`${field} text-center text-lg font-bold`} inputMode="numeric" value={v} onChange={(e) => setV(maskMoney(e.target.value))} /></label>}
        <input className={field} placeholder={sv ? 'Motivo (perda, cartão danificado…)' : 'Motivo (mín. 5 letras)'} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        <Button loading={busy} disabled={bad} onClick={async () => { setBusy(true); await onOk(to, cents, reason.trim()); setBusy(false); }}>{sv ? `Fazer segunda via (${brl(cents)})` : `Transferir ${brl(cents)}`}</Button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- cadastros
// Totem: escolhe de quais pontos ele vende (bilheteria = Day Use/recarga, estacionamento, quiosques = comida com "retire no …")
function TotemSources({ totem, points, save }: { totem: Point; points: Point[]; save: (src: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>(totem.totem_sources ?? []);
  const opts = points.filter((p) => p.kind !== 'totem' && p.is_active);
  return (
    <>
      <button type="button" className="text-xs font-medium text-[var(--accent-primary)]" onClick={() => setOpen(true)}>Vende de… ({(totem.totem_sources ?? []).length})</button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title={`${totem.name}: o que vende`} widthClass="max-w-md">
          <p className="mb-2 text-sm text-[var(--color-text-secondary)]">O totem vende os produtos destes pontos. Comida de quiosque sai no comprovante com "RETIRE NO …". Produto por peso não aparece no totem.</p>
          <div className="grid gap-1.5">
            {opts.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sel.includes(p.id)} onChange={(e) => setSel((v) => (e.target.checked ? [...v, p.id] : v.filter((x) => x !== p.id)))} />{p.name} <span className="text-xs text-[var(--color-text-muted)]">· {POINT_LABEL[p.kind]}</span></label>)}
          </div>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={() => { save(sel); setOpen(false); }}>Salvar</Button></div>
        </Dialog>
      )}
    </>
  );
}

function CatalogTab({ points, products, reload }: { points: Point[]; products: Product[]; reload: () => void }) {
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [pname, setPname] = useState('');
  const [pkind, setPkind] = useState<PointKind>('quiosque');
  const savePoint = async (id: string | null, p: Record<string, unknown>) => {
    try { await rpc('pdv_point_save', { p_id: id, p }); toast.success('Ponto salvo.'); setPname(''); reload(); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <section className="grid content-start gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4">
        <p className="font-semibold">Pontos de venda</p>
        <ul className="grid gap-1.5 text-sm">
          {points.map((p) => (
            <li key={p.id} className="flex items-center gap-2 rounded-lg border border-[var(--color-border-card)] px-3 py-2">
              <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-xs text-[var(--color-text-muted)]">· {POINT_LABEL[p.kind]}</span></span>
              <button type="button" className="text-xs font-medium text-[var(--accent-primary)]" onClick={() => void savePoint(p.id, { is_active: !p.is_active })}>{p.is_active ? 'Desativar' : 'Ativar'}</button>
              {p.kind === 'totem' && <TotemSources totem={p} points={points} save={(src) => void savePoint(p.id, { totem_sources: src })} />}
            </li>
          ))}
        </ul>
        {points.some((p) => p.kind === 'totem') && <p className="text-xs text-[var(--color-text-muted)]">Totem: abra <a className="font-semibold text-[var(--accent-primary)] hover:underline" href="/totem" target="_blank" rel="noreferrer">/totem</a> no computador do totem (logado com um usuário que vende no PDV) e escolha o totem.</p>}
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_130px] gap-2">
          <input className={field} placeholder="Novo ponto (ex.: Quiosque 2)" value={pname} onChange={(e) => setPname(e.target.value)} />
          <select className={field} value={pkind} onChange={(e) => setPkind(e.target.value as PointKind)}>{(['bilheteria', 'quiosque', 'estacionamento', 'totem'] as PointKind[]).map((k) => <option key={k} value={k}>{k === 'totem' ? 'Totem' : POINT_LABEL[k]}</option>)}</select>
          <Button className="col-span-2" variant="outline" disabled={pname.trim().length < 2} onClick={() => void savePoint(null, { name: pname, kind: pkind })}><Plus className="h-4 w-4" />Incluir ponto</Button>
        </div>
      </section>
      <section className="overflow-auto rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]">
        <div className="flex items-center justify-between p-3"><p className="font-semibold">Produtos</p><Button size="sm" onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Novo produto</Button></div>
        <table className="w-full min-w-[620px] text-sm">
          <thead className="text-left text-xs text-[var(--color-text-muted)]"><tr><th className="px-3 py-2">Produto</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Onde vende</th><th className="px-3 py-2 text-right">Preço</th><th className="px-3 py-2 text-right">Estoque</th><th className="px-3 py-2">Situação</th></tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="cursor-pointer border-t border-[var(--color-border-soft,var(--color-border-card))] hover:bg-[var(--color-surface-hover)]" onClick={() => setEdit(p)}>
                <td className="px-3 py-2 font-medium"><span className="flex items-center gap-2"><ProductThumb p={p} size={32} /><span>{p.name}{p.code && <span className="ml-1 font-mono text-xs text-[var(--color-text-muted)]">#{p.code}</span>}{p.category && <span className="ml-1 text-xs text-[var(--color-text-muted)]">· {p.category}</span>}</span></span></td>
                <td className="px-3 py-2 text-xs">{KIND_LABEL[p.kind]}</td><td className="px-3 py-2 text-xs">{p.point_ids?.length ? p.point_ids.map((id) => points.find((x) => x.id === id)?.name ?? '?').join(', ') : p.point_kinds.map((k) => POINT_LABEL[k]).join(', ')}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p.kind === 'recarga' ? 'livre' : p.sold_by_weight ? `${brl(p.price_cents)}/kg` : brl(p.price_cents)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${p.track_stock && (p.stock_qty ?? 0) <= 0 ? 'text-[var(--color-error)]' : ''}`}>{p.track_stock ? (p.stock_qty ?? 0).toLocaleString('pt-BR') : '—'}</td>
                <td className="px-3 py-2 text-xs">{p.is_active ? 'Ativo' : <span className="text-[var(--color-text-muted)]">Inativo</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {edit && <ProductDialog product={edit === 'new' ? null : edit} points={points} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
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

function ProductDialog({ product, points, onClose, onSaved }: { product: Product | null; points: Point[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(product?.name ?? '');
  const [kind, setKind] = useState<ProductKind>(product?.kind ?? 'produto');
  const [category, setCategory] = useState(product?.category ?? '');
  const [price, setPrice] = useState(product ? maskMoney(String(product.price_cents)) : '');
  const [pk, setPk] = useState<PointKind[]>(product?.point_kinds ?? ['quiosque']);
  const [pids, setPids] = useState<string[]>(product?.point_ids ?? []);
  const [active, setActive] = useState(product?.is_active ?? true);
  const [weight, setWeight] = useState(product?.sold_by_weight ?? false);
  const [track, setTrack] = useState(product?.track_stock ?? false);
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
    <Dialog open onClose={onClose} title={product ? 'Editar produto' : 'Novo produto'} widthClass="max-w-xl">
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

// ---------------------------------------------------------------- configurações
type Probe = { tone: 'ok' | 'warn' | 'bad' | 'muted'; text: string };
function useStationStatus(settings: Settings | null) {
  const [tefS, setTef] = useState<Probe>({ tone: 'muted', text: 'Verificando…' });
  const [prn, setPrn] = useState<Probe>({ tone: 'muted', text: 'Verificando…' });
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const check = useCallback(async () => {
    if (!settings?.tef_enabled) setTef({ tone: 'muted', text: 'Desligado' });
    else { setTef({ tone: 'muted', text: 'Verificando…' }); try { const r = await tef.status(settings.tef_agent_url); setTef(r.ok ? { tone: 'ok', text: 'Conectado' } : { tone: 'warn', text: 'Agente com erro' }); } catch { setTef({ tone: 'bad', text: 'Sem agente' }); } }
    if (printPrefs.mode() === 'navegador') setPrn({ tone: 'ok', text: 'Pelo navegador' });
    else if (!tefToken.get()) setPrn({ tone: 'warn', text: 'Falta o token' });
    else { setPrn({ tone: 'muted', text: 'Verificando…' }); try { const i = await printAgent.info(tefToken.get()); setPrn(i.printer ? { tone: 'ok', text: 'Disponível' } : { tone: 'warn', text: 'Escolha a impressora' }); } catch { setPrn({ tone: 'bad', text: 'Sem agente' }); } }
  }, [settings?.tef_enabled, settings?.tef_agent_url]);
  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser: Probe = /Edg\//.test(ua) || /Chrome\//.test(ua) ? { tone: 'ok', text: 'Compatível' } : { tone: 'warn', text: 'Use Chrome ou Edge' };
  const sync: Probe = !online ? { tone: 'bad', text: 'Sem internet' } : settings ? { tone: 'ok', text: 'Em dia' } : { tone: 'warn', text: 'Sem configuração salva' };
  return { tefS, prn, browser, sync, check };
}

const CFG_SECTIONS: Array<[string, string]> = [['cfg-dayuse', 'Day Use'], ['cfg-tef', 'TEF e Pagamentos'], ['cfg-impressao', 'Impressão térmica'], ['cfg-textos', 'Comprovantes'], ['cfg-geral', 'Configurações gerais']];
function ConfigTab({ settings, reload }: { settings: Settings | null; reload: () => void }) {
  const [cap, setCap] = useState(settings?.dayuse_daily_capacity ? String(settings.dayuse_daily_capacity) : '');
  const [ahead, setAhead] = useState(String(settings?.dayuse_days_ahead ?? 60));
  const [tefOn, setTefOn] = useState(settings?.tef_enabled ?? false);
  const [url, setUrl] = useState(settings?.tef_agent_url ?? 'http://127.0.0.1:7171');
  const [footer, setFooter] = useState(settings?.receipt_footer ?? '');
  const [token, setToken] = useState(tefToken.get());
  const [tSale, setTSale] = useState(settings?.terms_sale ?? DEFAULT_TERMS.sale);
  const [tDay, setTDay] = useState(settings?.terms_dayuse ?? DEFAULT_TERMS.dayuse);
  const [tPark, setTPark] = useState(settings?.terms_parking ?? DEFAULT_TERMS.parking);
  const [tCard, setTCard] = useState(settings?.terms_card ?? DEFAULT_TERMS.card);
  const [test, setTest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sec, setSec] = useState(CFG_SECTIONS[0][0]);
  const st = useStationStatus(settings);
  const save = async () => {
    setBusy(true);
    try {
      await rpc('pdv_settings_save', { p: { dayuse_daily_capacity: cap, dayuse_days_ahead: Number(ahead) || 60, tef_enabled: tefOn, tef_agent_url: url, receipt_footer: footer, terms_sale: tSale, terms_dayuse: tDay, terms_parking: tPark, terms_card: tCard } });
      tefToken.set(token.trim()); agentUrl.set(url);
      if (await checkSaved(tefOn)) toast.success('Configurações salvas.');
      reload();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  // confere no banco o que ficou gravado (o "Usar TEF" é o que libera débito/crédito no caixa)
  const checkSaved = async (want: boolean) => {
    const { data, error } = await db().from('pdv_settings').select('tef_enabled').maybeSingle();
    if (error || !data) { toast.error(`Não consegui conferir o que foi salvo${error ? `: ${errText(error.message)}` : ' (configuração não encontrada).'}`); return false; }
    if ((data as { tef_enabled: boolean }).tef_enabled !== want) { toast.error('O banco não gravou o "Usar TEF". Me mande um print desta tela.'); return false; }
    return true;
  };
  // ligar/desligar o TEF grava NA HORA (não depende do botão Salvar lá no fim)
  const toggleTef = async (v: boolean) => {
    setTefOn(v);
    try {
      await rpc('pdv_settings_save', { p: { tef_enabled: v, tef_agent_url: url } });
      if (await checkSaved(v)) toast.success(v ? 'TEF ligado: débito e crédito pelo pinpad aparecem no caixa.' : 'TEF desligado.');
      reload();
    } catch (e) { setTefOn(!v); toast.error((e as Error).message); }
  };
  const ping = async () => {
    tefToken.set(token.trim()); agentUrl.set(url); setTest('Testando…');
    try { const r = await tef.status(url); setTest(r.ok ? `Agente OK${r.version ? ` v${r.version}` : ''} · pinpad ${r.pinpad ?? '?'}${r.acquirer ? ` · ${r.acquirer}` : ''}` : 'Agente respondeu com erro'); }
    catch (e) { setTest((e as Error).message); }
    void st.check();
  };
  const go = (id: string) => { setSec(id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const statusItems: Array<[typeof Wifi, string, Probe]> = [[CreditCard, 'TEF', st.tefS], [Printer, 'Impressora', st.prn], [MonitorCheck, 'Navegador', st.browser], [RefreshCw, 'Sincronização', st.sync]];
  const lbl = 'grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]';
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-[var(--color-text-secondary)]">Ajustes do PDV da organização e <b>deste computador</b> (TEF, token e impressora ficam gravados só nele).</p>
        <Button variant="outline" onClick={() => void printTest(printPrefs.paper())}><Printer className="h-4 w-4" />Testar impressão</Button>
        <Button loading={busy} onClick={() => void save()}><Save className="h-4 w-4" />Salvar configurações</Button>
      </div>

      <Panel icon={MonitorCheck} title="Status da estação" desc="Este computador, agora." right={<Button size="sm" variant="ghost" onClick={() => void st.check()}><RefreshCw className="h-4 w-4" />Verificar</Button>}>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {statusItems.map(([I, l, p]) => (
            <li key={l} className="flex items-center gap-3 rounded-xl border border-[var(--color-border-card)] p-3">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]"><I className="h-5 w-5" /></span>
              <span className="grid gap-1"><span className="text-sm font-semibold">{l}</span><Chip tone={p.tone}>{p.text}</Chip></span>
            </li>
          ))}
        </ul>
      </Panel>

      <div role="tablist" className="sticky top-0 z-10 flex gap-1 overflow-x-auto border-b border-[var(--color-border-card)] bg-[var(--color-bg,var(--color-surface))]">
        {CFG_SECTIONS.map(([id, l]) => (
          <button key={id} role="tab" aria-selected={sec === id} type="button" onClick={() => go(id)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium ${sec === id ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>{l}</button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel id="cfg-dayuse" icon={Ticket} title="Day Use" desc="Venda de ingressos com QR para a catraca." className="scroll-mt-14">
          <div className="grid gap-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={lbl}>Lotação por dia (vazio = sem limite)<input className={field} inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} /></label>
              <label className={lbl}>Vender até quantos dias à frente<input className={field} inputMode="numeric" value={ahead} onChange={(e) => setAhead(e.target.value.replace(/\D/g, ''))} /></label>
            </div>
            <p className="rounded-lg bg-[var(--color-surface-hover)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">Validade: o ingresso vale só na data da visita escolhida na venda, uma entrada na catraca.</p>
            <label className={lbl}>Rodapé do comprovante<input className={field} maxLength={300} value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Ex.: Ingresso de uso único, válido só na data." /></label>
          </div>
        </Panel>

        <Panel id="cfg-tef" icon={Wifi} title="TEF e pagamentos" desc="Pinpad ligado no computador do caixa." className="scroll-mt-14">
          <div className="grid gap-3 text-sm">
            <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border-card)] p-3"><span><b>Usar TEF nas vendas</b><span className="block text-xs text-[var(--color-text-secondary)]">Formas "TEF · débito/crédito" no caixa e no totem. Grava na hora.</span></span>
              <input type="checkbox" className="h-5 w-5" checked={tefOn} onChange={(e) => void toggleTef(e.target.checked)} /></label>
            <label className={lbl}>Endereço do agente local<input className={`${field} font-mono`} value={url} onChange={(e) => setUrl(e.target.value)} /></label>
            <label className={lbl}>Token deste computador (aparece na janela do agente; vale também para a impressora)<input className={`${field} font-mono`} value={token} onChange={(e) => setToken(e.target.value)} /></label>
            <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={() => void ping()}><Plug className="h-4 w-4" />Testar integração</Button>{test && <span className="text-xs">{test}</span>}</div>
            <p className="text-xs text-[var(--color-text-muted)]">Observação: o agente fala com o pinpad e com a TEF (Getcard). Nenhum dado de cartão passa pelo CRM — só NSU, autorização e bandeira. Contrato: docs/TEF-agente.md.</p>
          </div>
        </Panel>

        <div id="cfg-impressao" className="scroll-mt-14 xl:col-span-2"><PrinterSection /></div>

        <Panel id="cfg-textos" icon={FileText} title="Textos dos comprovantes" desc="Saem no rodapé de cada comprovante. Texto sugerido — revise com o jurídico." className="scroll-mt-14 xl:col-span-2">
          <div className="grid gap-3 md:grid-cols-2">
            {([['Comprovante de venda', tSale, setTSale], ['Ingresso Day Use', tDay, setTDay], ['Ticket de estacionamento', tPark, setTPark], ['Recarga do cartão do parque', tCard, setTCard]] as const).map(([l, v, set]) => (
              <label key={l} className={lbl}>{l}<textarea className={`${field} h-28 py-2`} maxLength={1500} value={v} onChange={(e) => set(e.target.value)} /><span className="text-right font-normal text-[var(--color-text-muted)]">{v.length}/1500</span></label>
            ))}
          </div>
        </Panel>

        <Panel id="cfg-geral" icon={Settings2} title="Configurações gerais" desc="Atalhos de Windows para abrir o caixa e o totem sem janela de impressão." className="scroll-mt-14 xl:col-span-2">
          <div className="grid gap-3 text-sm md:grid-cols-2">
            <div className="grid gap-2 rounded-xl border border-[var(--color-border-card)] p-3">
              <p className="font-semibold">Atalho do caixa</p><p className="text-xs text-[var(--color-text-secondary)]">Abre o PDV numa janela própria do Chrome que imprime direto.</p>
              <Button variant="outline" size="sm" onClick={() => downloadCashierShortcut()}><Download className="h-4 w-4" />Baixar atalho do caixa</Button>
            </div>
            <div className="grid gap-2 rounded-xl border border-[var(--color-border-card)] p-3">
              <p className="font-semibold">Atalho do totem</p><p className="text-xs text-[var(--color-text-secondary)]">Abre o /totem em tela cheia (quiosque). Entre com o usuário do totem.</p>
              <Button variant="outline" size="sm" onClick={() => downloadCashierShortcut(`${location.origin}/totem`, { kiosk: true, file: 'Totem AMAI.bat' })}><Download className="h-4 w-4" />Baixar atalho do totem</Button>
            </div>
          </div>
        </Panel>
      </div>
      <div className="flex justify-end"><Button loading={busy} onClick={() => void save()}><Save className="h-4 w-4" />Salvar configurações</Button></div>
    </div>
  );
}
