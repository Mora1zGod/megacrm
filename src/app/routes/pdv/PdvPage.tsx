// Parque → PDV (/pdv): Caixa (vender) · Vendas e caixas · Cartões · Cadastros · Configurações.
// Escrita só por funções do banco (pdv_*); a tela lê pelo RLS (pdv.view / pdv.sell).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ArrowLeftRight, Ban, Banknote, BarChart3, ChartColumn, ChevronDown, CircleX, Clock, Copy, CreditCard, Download, Ellipsis, Eye, FileSpreadsheet, FileText, History, Info,
  DoorOpen, Layers, Loader2, Package, Lock, LockOpen, Nfc, Pencil, Printer, QrCode, Receipt, RefreshCw, Save, ScanLine, ScanQrCode, Search, Settings2,
  ChefHat, ShoppingBasket, ShoppingCart, SlidersHorizontal, Store, Tag, Ticket, UserRound, Wallet, X,
} from 'lucide-react';
import { operatorLabel, useOperators } from '@/hooks/useOperators';
import { exportExcel, exportPdf } from '@/lib/table-export';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { useScreenState } from '@/lib/screenCache';
import { maskMoney, parseBRL } from '@/lib/money';
import { PdvCaixa, POINT_ICON, RECARGA_KEY, TicketCheckDialog } from './PdvCaixa';
import { Chip, KpiTile, Menu, Panel } from './pdvUi';
import {
  brl, cardCode, db, errText, fmtD, fmtT, METHOD_LABEL, rpc, todayAcre,
  type CardInfo, type PayMethod, type Point, type Product, type Sale, type Session, type Settings,
} from './pdvApi';
import { DEFAULT_TERMS, printClosing, printPrefs, printSale, printTest } from './receipts';
import { CatalogTab } from './PdvCatalog';
import { SaleDialog } from './SaleDialog';
import { ForceCloseDialog, openHours, OrdersTab, RefundsEntriesPanel } from './PdvProcessos';

// Catracas e acessos = a mesma tela de Configurações → Aparelhos Control iD (perm ponto.manage)
const DevicesSettings = lazy(() => import('../ponto/PontoPage').then((m) => ({ default: m.DevicesSettings })));

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';
type Tab = 'caixa' | 'pedidos' | 'vendas' | 'cartoes' | 'cadastros' | 'catracas' | 'config';
const HEAD: Record<Tab, [string, string]> = {
  caixa: ['PDV — Caixa', 'Bilheteria, quiosques e estacionamento: Day Use com QR, cartão do parque, caixa e TEF.'],
  pedidos: ['PDV — Pedidos do quiosque', 'O que foi comprado para retirar no quiosque: marque "Entregue" quando o cliente pegar.'],
  vendas: ['PDV — Vendas e caixas', 'Vendas do dia, caixas abertos e fechados, cancelamentos e relatórios.'],
  cartoes: ['PDV — Cartões', 'Cartões do parque: saldo, recarga, bloqueio, segunda via e transferência.'],
  cadastros: ['PDV — Cadastro de Produtos', 'Gerencie produtos, pontos de venda, preços, catracas e integrações do atendimento presencial.'],
  catracas: ['PDV — Catracas e acessos', 'Catracas, leitores do estacionamento e relógios Control iD: conexão, envios e registros.'],
  config: ['PDV — Configurações', 'Day Use, TEF, impressão térmica, comprovantes e atalhos do caixa.'],
};

export default function PdvPage() {
  const perms = usePermission();
  const canSell = perms.can('pdv.sell'), canView = perms.can('pdv.view'), canManage = perms.can('pdv.manage'), canGates = perms.can('ponto.manage');
  const [sp, setSp] = useSearchParams();
  const tabs: Array<[Tab, string, typeof Store, boolean]> = [
    ['caixa', 'Caixa', ShoppingBasket, canSell], ['pedidos', 'Pedidos', ChefHat, canView || canSell], ['vendas', 'Vendas e caixas', Receipt, canView || canSell], ['cartoes', 'Cartões', Nfc, canView || canSell],
    ['cadastros', 'Produtos e cadastros', Package, canManage], ['catracas', 'Catracas e acessos', DoorOpen, canGates], ['config', 'Configurações', Settings2, canManage],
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
        <Store className="h-8 w-8 shrink-0 text-[var(--accent-primary)]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-page-title text-[var(--color-text-primary)]">{HEAD[tab][0]}</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">{HEAD[tab][1]}</p>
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
        {tab === 'pedidos' && <OrdersTab points={points} />}
        {tab === 'vendas' && <SalesTab points={points} canManage={canManage} pinEnabled={!!settings?.cancel_pin_enabled} maxHours={settings?.session_max_hours ?? 12} />}
        {tab === 'cartoes' && <CardsTab points={points} canManage={canManage} canSell={canSell} goCaixa={(card) => {
          if (card !== undefined) { try { sessionStorage.setItem(RECARGA_KEY, card); } catch { /* ok */ } }
          setSp({ aba: 'caixa' });
        }} />}
        {tab === 'cadastros' && <CatalogTab points={points} products={products} reload={() => void load()} goGates={canGates ? () => setSp({ aba: 'catracas' }) : undefined} />}
        {tab === 'catracas' && <Suspense fallback={<Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-[var(--accent-primary)]" />}><DevicesSettings /></Suspense>}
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
function SalesTab({ points, canManage, pinEnabled, maxHours }: { points: Point[]; canManage: boolean; pinEnabled: boolean; maxHours: number }) {
  const [forceClose, setForceClose] = useState<Session | null>(null);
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
                    {s.status === 'aberto' && openHours(s) >= maxHours && <p className="rounded-lg bg-[rgba(245,158,11,0.14)] px-2 py-1 text-xs font-semibold text-[#b45309]">Aberto há {Math.floor(openHours(s) / 24) >= 2 ? `${Math.floor(openHours(s) / 24)} dias` : `${Math.floor(openHours(s))} h`}: feche e confira a gaveta</p>}
                    {s.force_closed && <p className="text-xs text-[var(--color-text-secondary)]">{s.notes}</p>}
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => void printClosing(s.id).catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" />{s.status === 'aberto' ? 'Imprimir parcial' : 'Imprimir fechamento'}</Button>
                      {s.status === 'aberto' && canManage && <Button variant="outline" size="sm" onClick={() => setForceClose(s)}><Lock className="h-4 w-4" />Fechar caixa</Button>}
                    </div>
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
                            { label: 'Cancelar venda', icon: Ban, danger: true, hidden: (!canManage && !pinEnabled) || s.status === 'cancelada', onClick: () => setOpen({ sale: s, cancel: true }) },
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
      <RefundsEntriesPanel day={day} canManage={canManage} opName={opName} />
      {open && <SaleDialog sale={open.sale} canManage={canManage} pinEnabled={pinEnabled} focusCancel={open.cancel} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void load(); }} />}
      {forceClose && <ForceCloseDialog session={forceClose} pointName={pName(forceClose.point_id)} onClose={() => setForceClose(null)} onDone={() => void load()} />}
    </div>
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

// ---------------------------------------------------------------- configurações
// TEF, impressora, token e atalhos (coisas DESTE computador) ficam em Configurações → Comunicação e integrações → Agente do caixa
// (AgentSettings.tsx, 04/12/2026). Aqui: Day Use, cancelamento e textos dos comprovantes (da organização).
const AGENT_PAGE = '/configuracoes/integracoes/agente-caixa';
const CFG_SECTIONS: Array<[string, string]> = [['cfg-dayuse', 'Day Use'], ['cfg-cancel', 'Supervisor'], ['cfg-caixa', 'Caixa e estoque'], ['cfg-textos', 'Comprovantes']];
function ConfigTab({ settings, reload }: { settings: Settings | null; reload: () => void }) {
  const [cap, setCap] = useState(settings?.dayuse_daily_capacity ? String(settings.dayuse_daily_capacity) : '');
  const [ahead, setAhead] = useState(String(settings?.dayuse_days_ahead ?? 60));
  const [footer, setFooter] = useState(settings?.receipt_footer ?? '');
  const [pinOn, setPinOn] = useState(!!settings?.cancel_pin_enabled);
  const [maxMin, setMaxMin] = useState(String(settings?.cancel_max_minutes ?? 0));
  const [discSup, setDiscSup] = useState(settings?.discount_needs_supervisor !== false);
  const [diffLim, setDiffLim] = useState(maskMoney(String(settings?.close_diff_limit_cents ?? 1000)));
  const [maxHours, setMaxHours] = useState(String(settings?.session_max_hours ?? 12));
  const [cashAlert, setCashAlert] = useState(maskMoney(String(settings?.cash_alert_cents ?? 100000)));
  const [blockStock, setBlockStock] = useState(!!settings?.block_no_stock);
  const [tSale, setTSale] = useState(settings?.terms_sale ?? DEFAULT_TERMS.sale);
  const [tDay, setTDay] = useState(settings?.terms_dayuse ?? DEFAULT_TERMS.dayuse);
  const [tPark, setTPark] = useState(settings?.terms_parking ?? DEFAULT_TERMS.parking);
  const [tCard, setTCard] = useState(settings?.terms_card ?? DEFAULT_TERMS.card);
  const [tFood, setTFood] = useState(settings?.terms_food ?? DEFAULT_TERMS.food);
  const [busy, setBusy] = useState(false);
  const [sec, setSec] = useState(CFG_SECTIONS[0][0]);
  const save = async () => {
    setBusy(true);
    try {
      await rpc('pdv_settings_save', { p: { dayuse_daily_capacity: cap, dayuse_days_ahead: Number(ahead) || 60, receipt_footer: footer,
        cancel_pin_enabled: pinOn, discount_needs_supervisor: discSup, close_diff_limit_cents: parseBRL(diffLim) ?? 1000, cancel_max_minutes: Math.min(1440, Math.max(0, Number(maxMin) || 0)),
        session_max_hours: Math.min(72, Math.max(1, Number(maxHours) || 12)), cash_alert_cents: parseBRL(cashAlert) ?? 0, block_no_stock: blockStock,
        terms_sale: tSale, terms_dayuse: tDay, terms_parking: tPark, terms_card: tCard, terms_food: tFood } });
      toast.success('Configurações salvas.');
      reload();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const go = (id: string) => { setSec(id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const lbl = 'grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]';
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-[var(--color-text-secondary)]">Ajustes do PDV da organização. <b>TEF, impressora e o agente do caixa</b> ficam em <a className="font-semibold text-[var(--accent-primary)] underline" href={AGENT_PAGE}>Configurações → Agente do caixa</a>.</p>
        <Button variant="outline" onClick={() => void printTest(printPrefs.paper())}><Printer className="h-4 w-4" />Testar impressão</Button>
        <Button loading={busy} onClick={() => void save()}><Save className="h-4 w-4" />Salvar configurações</Button>
      </div>

      <div role="tablist" className="sticky -top-3 z-10 -mx-3 flex gap-1 overflow-x-auto border-b border-[var(--color-border-card)] bg-[var(--color-bg-primary)] px-3 pt-3 sm:-top-5 sm:-mx-5 sm:px-5 sm:pt-5">
        {CFG_SECTIONS.map(([id, l]) => (
          <button key={id} role="tab" aria-selected={sec === id} type="button" onClick={() => go(id)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium ${sec === id ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>{l}</button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel id="cfg-dayuse" icon={Ticket} title="Day Use" desc="Venda de ingressos com QR para a catraca." className="scroll-mt-24">
          <div className="grid gap-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={lbl}>Lotação por dia (vazio = sem limite)<input className={field} inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} /></label>
              <label className={lbl}>Vender até quantos dias à frente<input className={field} inputMode="numeric" value={ahead} onChange={(e) => setAhead(e.target.value.replace(/\D/g, ''))} /></label>
            </div>
            <p className="rounded-lg bg-[var(--color-surface-hover)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">Validade: o ingresso vale só na data da visita escolhida na venda, uma entrada na catraca.</p>
            <label className={lbl}>Rodapé do comprovante<input className={field} maxLength={300} value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Ex.: Ingresso de uso único, válido só na data." /></label>
          </div>
        </Panel>

        <Panel id="cfg-cancel" icon={Ban} title="Autorização do supervisor" desc="Cancelar venda e dar desconto: o supervisor encosta o cartão dele ou digita o PIN." className="scroll-mt-24">
          <div className="grid gap-3 text-sm">
            <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border-card)] p-3"><span><b>Operador cancela com autorização do supervisor</b><span className="block text-xs text-[var(--color-text-secondary)]">No histórico do caixa, o operador pede o cancelamento e o supervisor encosta o cartão (ou digita o PIN). Supervisor = quem gerencia o PDV. Desligado: só o supervisor cancela, logado.</span></span>
              <input type="checkbox" className="h-5 w-5" checked={pinOn} onChange={(e) => setPinOn(e.target.checked)} /></label>
            <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border-card)] p-3"><span><b>Desconto só com autorização do supervisor</b><span className="block text-xs text-[var(--color-text-secondary)]">Ao cobrar com desconto, o supervisor encosta o cartão (ou digita o PIN) para aquele valor. A venda guarda quem autorizou. Desligado: qualquer operador dá desconto.</span></span>
              <input type="checkbox" className="h-5 w-5" checked={discSup} onChange={(e) => setDiscSup(e.target.checked)} /></label>
            <label className={lbl}>Fechamento de caixa: diferença aceita sem o supervisor (R$)
              <input className={`${field} max-w-[200px]`} inputMode="numeric" value={diffLim} onChange={(e) => setDiffLim(maskMoney(e.target.value))} />
              <span className="font-normal text-[var(--color-text-muted)]">O operador conta a gaveta sem ver o valor esperado. Sobra ou falta acima disso pede o motivo e o supervisor (cartão ou PIN).</span></label>
            <label className={lbl}>Prazo para cancelar (minutos depois da venda · 0 = enquanto o caixa estiver aberto)
              <input className={`${field} max-w-[200px]`} inputMode="numeric" value={maxMin} onChange={(e) => setMaxMin(e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
            <SupervisorCard />
            <SupervisorPin />
          </div>
        </Panel>

        <Panel id="cfg-caixa" icon={Wallet} title="Caixa e estoque" desc="Avisos para o caixa não ficar esquecido nem com dinheiro demais, e o que fazer quando o produto acaba." className="scroll-mt-24 xl:col-span-2">
          <div className="grid gap-3 text-sm md:grid-cols-3">
            <label className={lbl}>Avisar caixa aberto há mais de (horas)
              <input className={`${field} max-w-[200px]`} inputMode="numeric" value={maxHours} onChange={(e) => setMaxHours(e.target.value.replace(/\D/g, '').slice(0, 2))} />
              <span className="font-normal text-[var(--color-text-muted)]">Em Vendas e caixas o supervisor vê o aviso e fecha o caixa que ficou aberto (com a contagem da gaveta).</span></label>
            <label className={lbl}>Pedir sangria quando a gaveta passar de (R$ · 0 = não avisar)
              <input className={`${field} max-w-[200px]`} inputMode="numeric" value={cashAlert} onChange={(e) => setCashAlert(maskMoney(e.target.value))} />
              <span className="font-normal text-[var(--color-text-muted)]">O operador vê só "faça uma sangria", nunca o valor da gaveta.</span></label>
            <label className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-border-card)] p-3"><span><b>Não vender produto sem estoque</b><span className="block text-xs text-[var(--color-text-secondary)]">Vale para os produtos com controle de estoque: acabou, o caixa recusa e some do totem. Desligado: vende e o estoque fica negativo (só avisa).</span></span>
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={blockStock} onChange={(e) => setBlockStock(e.target.checked)} /></label>
          </div>
        </Panel>

        <Panel id="cfg-textos" icon={FileText} title="Textos dos comprovantes" desc="Saem no rodapé de cada comprovante, seguidos de &quot;Regimento Interno: www.amaipark.com · Guarde este comprovante.&quot; Sujeitos à validação jurídica." className="scroll-mt-24 xl:col-span-2">
          <div className="grid gap-3 md:grid-cols-2">
            {([['Comprovante de venda', tSale, setTSale], ['Ingresso Day Use', tDay, setTDay], ['Ticket de estacionamento', tPark, setTPark], ['Recarga do cartão do parque', tCard, setTCard], ['Comanda de alimentação (retirada no quiosque)', tFood, setTFood]] as const).map(([l, v, set]) => (
              <label key={l} className={lbl}>{l}<textarea className={`${field} h-28 py-2`} maxLength={1500} value={v} onChange={(e) => set(e.target.value)} /><span className="text-right font-normal text-[var(--color-text-muted)]">{v.length}/1500</span></label>
            ))}
          </div>
        </Panel>
      </div>
      <div className="flex justify-end"><Button loading={busy} onClick={() => void save()}><Save className="h-4 w-4" />Salvar configurações</Button></div>
    </div>
  );
}

// PIN de supervisor de QUEM ESTÁ LOGADO (só quem gerencia o PDV). O banco guarda só o hash; ninguém vê o PIN.
// cartão RFID do supervisor (05/12/2026): ele encosta o cartão no leitor e o CRM guarda só o "resumo" (hash) — o código nunca aparece
function SupervisorCard() {
  const [st, setSt] = useState<{ has_card: boolean; created_at: string | null; last_used_at: string | null } | null>(null);
  const [can, setCan] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const buf = useRef('');
  const timer = useRef<number | null>(null);
  const load = useCallback(() => {
    void rpc<{ can_supervise: boolean }>('pdv_pin_status', {}).then((r) => setCan(!!r?.can_supervise)).catch(() => setCan(false));
    void rpc<typeof st>('pdv_sup_card_status', {}).then(setSt).catch(() => setSt(null));
  }, []);
  useEffect(load, [load]);
  useEffect(() => { if (reading) ref.current?.focus(); }, [reading]);
  if (!can) return null;
  const flush = async () => {
    const code = buf.current.trim(); buf.current = ''; if (ref.current) ref.current.value = '';
    if (code.length < 4) return;
    setBusy(true);
    try { await rpc('pdv_sup_card_set', { p_code: code }); toast.success('Cartão de supervisor cadastrado.'); setReading(false); load(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const clear = async () => {
    if (!window.confirm('Tirar o seu cartão de supervisor? Ele deixa de autorizar cancelamentos e descontos.')) return;
    try { await rpc('pdv_sup_card_clear', {}); toast.success('Cartão removido.'); load(); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="grid gap-2 rounded-lg border border-[var(--color-border-card)] p-3">
      <p className="flex items-center gap-2 font-semibold"><Nfc className="h-4 w-4 text-[var(--accent-primary)]" />Meu cartão de supervisor</p>
      <p className="text-xs text-[var(--color-text-secondary)]">{st?.has_card ? `Cadastrado${st.created_at ? ` em ${fmtD(st.created_at)}` : ''}${st.last_used_at ? ` · último uso ${fmtD(st.last_used_at)} ${fmtT(st.last_used_at)}` : ''}. Perdeu o cartão? Cadastre outro (o antigo para de valer) ou tire.` : 'Use um cartão RFID só seu (não pode ser cartão de cliente). Para autorizar, basta encostar no leitor do caixa.'}</p>
      {reading ? (
        <div onClick={() => ref.current?.focus()} className="relative grid cursor-pointer place-items-center gap-1 rounded-xl border-2 border-dashed border-[var(--accent-primary)]/50 bg-[var(--color-accent-subtle)] p-4 text-center">
          {busy ? <Loader2 className="h-8 w-8 animate-spin text-[var(--accent-primary)]" /> : <Nfc className="h-8 w-8 text-[var(--accent-primary)]" />}
          <span className="font-semibold">Encoste o seu cartão no leitor</span>
          <span className="text-xs text-[var(--color-text-secondary)]">O código não aparece na tela.</span>
          <input ref={ref} type="password" aria-label="Cartão do supervisor" autoComplete="off" className="pointer-events-none absolute h-px w-px opacity-0"
            onChange={(e) => { buf.current = e.target.value; if (timer.current) window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), 250); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (timer.current) window.clearTimeout(timer.current); void flush(); } }} />
          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setReading(false); }}>Cancelar</Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setReading(true)}><Nfc className="h-4 w-4" />{st?.has_card ? 'Trocar meu cartão' : 'Cadastrar meu cartão'}</Button>
          {st?.has_card && <Button size="sm" variant="outline" onClick={() => void clear()}>Tirar</Button>}
        </div>
      )}
    </div>
  );
}

function SupervisorPin() {
  const [st, setSt] = useState<{ can_supervise: boolean; has_pin: boolean; updated_at: string | null; locked_until: string | null } | null>(null);
  const [a, setA] = useState(''); const [b, setB] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { void rpc<typeof st>('pdv_pin_status', {}).then(setSt).catch(() => setSt(null)); }, []);
  useEffect(load, [load]);
  if (!st?.can_supervise) return null;
  const save = async () => {
    if (a !== b) { toast.error('Os dois PINs não são iguais.'); return; }
    setBusy(true);
    try { await rpc('pdv_pin_set', { p_pin: a }); toast.success('PIN de supervisor salvo.'); setA(''); setB(''); load(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const pin = `${field} max-w-[160px] font-mono tracking-[0.3em]`;
  return (
    <div className="grid gap-2 rounded-lg border border-[var(--color-border-card)] p-3">
      <p className="font-semibold">Meu PIN de supervisor</p>
      <p className="text-xs text-[var(--color-text-secondary)]">{st.has_pin ? `Cadastrado${st.updated_at ? ` em ${fmtD(st.updated_at)}` : ''}. Digite um novo para trocar.` : 'Ainda não cadastrado: sem ele você não aparece na lista de supervisores do caixa.'}{st.locked_until ? ` Travado por tentativas erradas até ${fmtT(st.locked_until)}.` : ''}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className={'grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]'}>Novo PIN (4 a 8 números)<input type="password" inputMode="numeric" autoComplete="new-password" className={pin} value={a} maxLength={8} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} /></label>
        <label className={'grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]'}>Repita<input type="password" inputMode="numeric" autoComplete="new-password" className={pin} value={b} maxLength={8} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} /></label>
        <Button size="sm" loading={busy} disabled={a.length < 4 || b.length < 4} onClick={() => void save()}>Salvar PIN</Button>
      </div>
    </div>
  );
}
