// PDV → Caixa: escolher o ponto (Bilheteria / Quiosque / Estacionamento), abrir o caixa, vender e fechar.
// Preço vem do banco (a tela só manda produto + quantidade; recarga manda o valor). Leitor RFID = teclado: o campo do cartão recebe os
// 10 caracteres + Enter. TEF: chama o agente local (pinpad) e só grava a venda com o NSU aprovado; se a venda falhar depois, pede o
// estorno ao agente.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDownToLine, ArrowLeftRight, CalendarClock, DoorOpen, Undo2, ArrowUpFromLine, Ban, Banknote, Calculator, Check, History, ReceiptText, Car, Clock, CreditCard, Layers, Loader2, Lock, Minus, Nfc, Plus, Printer, QrCode,
  ScanQrCode, Search, ShoppingBasket, ShoppingCart, Store, Ticket, Trash2, UserRound, Wallet, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { SupervisorAuth } from './SupervisorAuth';
import { SaleDialog } from './SaleDialog';
import { maskMoney, parseBRL } from '@/lib/money';
import {
  brl, cardCode, cpfOk, db, kg, lineCents, fmtT, METHOD_LABEL, POINT_LABEL, rpc, tef, todayAcre,
  type CardInfo, type PayMethod, type Point, type Product, type Sale, type SaleResult, type Session, type Settings, type Summary,
} from './pdvApi';
import { closingReport, printCashMove, printClosing, printPrefs, printSale, type ClosingReport } from './receipts';
import { catIcon, Chip, ProductThumb } from './pdvUi';
import { CashAlertBanner, ManualEntryDialog, RefundDialog, RescheduleDialog, StaleSessionBanner, useCashAlert } from './PdvProcessos';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
const POINT_KEY = 'megacrm_pdv_point';
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ok */ } };
export const POINT_ICON = { bilheteria: Ticket, quiosque: Store, estacionamento: Car, totem: Store } as const;

interface CartLine { key: string; product: Product; qty: number; amount_cents?: number; card_code?: string; weight_g?: number }

export function PdvCaixa({ points, products, settings, reloadAll }: { points: Point[]; products: Product[]; settings: Settings | null; reloadAll: () => void }) {
  const active = points.filter((p) => p.is_active && p.kind !== 'totem');   // totem vende sozinho em /totem
  const [pointId, setPointId] = useState<string>(() => lsGet(POINT_KEY) ?? '');
  const point = active.find((p) => p.id === pointId) ?? active[0] ?? null;
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const loadSession = useCallback(async () => {
    if (!point) { setSession(null); return; }
    const { data } = await db().from('pdv_sessions').select('*').eq('point_id', point.id).eq('status', 'aberto').maybeSingle();
    setSession((data as Session | null) ?? null);
  }, [point?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSession(undefined); void loadSession(); }, [loadSession]);
  // ponto deste computador (a Central de Cartões registra as leituras nele)
  useEffect(() => { if (point) lsSet(POINT_KEY, point.id); }, [point?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!active.length) return <Empty text="Nenhum ponto de venda ativo. Cadastre em PDV → Cadastros." />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {active.map((p) => {
          const Icon = POINT_ICON[p.kind]; const on = point?.id === p.id;
          return (
            <button key={p.id} type="button" onClick={() => { setPointId(p.id); lsSet(POINT_KEY, p.id); }}
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${on ? 'border-[var(--accent-fill)] bg-[var(--accent-fill)] text-white' : 'border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>
              <Icon className="h-4 w-4" />{p.name}
            </button>
          );
        })}
      </div>
      {session === undefined ? <Empty text={<Loader2 className="mx-auto h-6 w-6 animate-spin" />} />
        : !session ? <OpenSession point={point!} onOpened={loadSession} />
          : <Register point={point!} session={session} products={products} settings={settings} onClosed={() => { void loadSession(); reloadAll(); }} />}
    </div>
  );
}

function Empty({ text }: { text: React.ReactNode }) {
  return <div className="grid min-h-[240px] place-items-center rounded-[var(--radius-card)] border border-dashed border-[var(--color-border-card)] p-6 text-center text-sm text-[var(--color-text-secondary)]">{text}</div>;
}

function OpenSession({ point, onOpened }: { point: Point; onOpened: () => void }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try { await rpc('pdv_session_open', { p_point: point.id, p_opening_cents: parseBRL(v) ?? 0 }); toast.success('Caixa aberto.'); onOpened(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto mt-6 w-full max-w-md rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-6 text-center shadow-sm">
      <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]"><Lock className="h-7 w-7" /></span>
      <h2 className="mt-3 text-lg font-semibold">Caixa fechado — {point.name}</h2>
      <p className="text-sm text-[var(--color-text-secondary)]">Conte o fundo de troco que está na gaveta e abra o caixa.</p>
      <label className="mt-4 block text-left text-xs font-medium text-[var(--color-text-secondary)]">Fundo de troco
        <input className={`${field} mt-1 text-center text-lg font-semibold`} inputMode="numeric" value={v} placeholder="R$ 0,00" onChange={(e) => setV(maskMoney(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && void open()} autoFocus />
      </label>
      <Button className="mt-4 w-full" size="lg" loading={busy} onClick={() => void open()}>Abrir caixa</Button>
    </div>
  );
}

// Recarga pedida pela Central de Cartões ("Fazer recarga do cartão"): o caixa abre o diálogo já com o cartão
export const RECARGA_KEY = 'megacrm_pdv_recarga_card';

function Register({ point, session, products, settings, onClosed }: { point: Point; session: Session; products: Product[]; settings: Settings | null; onClosed: () => void }) {
  const list = useMemo(() => products.filter((p) => p.is_active && p.point_kinds.includes(point.kind) && (!p.point_ids || p.point_ids.includes(point.id))).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)), [products, point.kind, point.id]);
  const cats = useMemo(() => [...new Set(list.map((p) => p.category ?? 'Outros'))], [list]);
  const recargaProduct = list.find((p) => p.kind === 'recarga') ?? null;
  const [cat, setCat] = useState<string>('');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [visitDate, setVisitDate] = useState(todayAcre());
  const [discount, setDiscount] = useState('');
  // desconto de quem só vende = autorização do supervisor (cartão ou PIN) para AQUELE valor (05/12/2026)
  const perms = usePermission();
  const [discAuth, setDiscAuth] = useState<{ token: string; cents: number; by: string } | null>(null);
  const [askDisc, setAskDisc] = useState(false);
  const [customer, setCustomer] = useState('');
  const [recarga, setRecarga] = useState<{ p: Product; code?: string } | null>(null);
  const [pay, setPay] = useState(false);
  const [troco, setTroco] = useState<number | null>(null);
  const [dlg, setDlg] = useState<null | 'card' | 'move' | 'ticket' | 'close' | 'sales' | 'entry'>(null);
  // gaveta cheia: o banco responde só sim/não; confere de novo depois de cada venda, sangria ou devolução
  const [cashTick, setCashTick] = useState(0);
  const cashAlert = useCashAlert(session.id, cashTick);
  const blockStock = !!settings?.block_no_stock;
  const ql = q.trim().toLowerCase();
  const shown = list.filter((p) => (!cat || (p.category ?? 'Outros') === cat) && (!ql || p.name.toLowerCase().includes(ql) || (p.code ?? '').toLowerCase().includes(ql)));
  const subtotal = cart.reduce((s, l) => s + (l.product.kind === 'recarga' ? l.amount_cents ?? 0 : lineCents(l.product.price_cents, l.qty, l.weight_g)), 0);
  const disc = Math.min(parseBRL(discount) ?? 0, subtotal);
  const total = subtotal - disc;
  const needDiscAuth = disc > 0 && !perms.can('pdv.manage') && settings?.discount_needs_supervisor !== false;
  const discOk = !needDiscAuth || (discAuth?.cents === disc);
  const charge = () => { if (!discOk) { setAskDisc(true); return; } setPay(true); };
  const hasDated = cart.some((l) => l.product.kind === 'day_use' || l.product.kind === 'estacionamento');
  const custDigits = customer.replace(/\D/g, '');
  const custIsCpf = custDigits.length === 11 && /^[\d.\-\s]+$/.test(customer.trim()) && cpfOk(custDigits);
  const [weighing, setWeighing] = useState<Product | null>(null);
  const add = (p: Product) => {
    if (p.kind === 'recarga') { setRecarga({ p }); return; }
    if (p.sold_by_weight) { setWeighing(p); return; }
    setCart((c) => { const i = c.findIndex((l) => l.product.id === p.id && !l.weight_g); if (i >= 0) return c.map((l, k) => (k === i ? { ...l, qty: Math.min(l.qty + 1, 999) } : l)); return [...c, { key: crypto.randomUUID(), product: p, qty: 1 }]; });
  };
  // leitor de código de barras / código digitado + Enter: código exato adiciona direto
  const onSearchEnter = () => {
    const exact = list.find((p) => p.code && p.code.toLowerCase() === ql) ?? (shown.length === 1 ? shown[0] : null);
    if (exact) { add(exact); setQ(''); }
  };
  const setQty = (key: string, d: number) => setCart((c) => c.flatMap((l) => (l.key !== key ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: Math.min(l.qty + d, 999) }])));
  const clear = () => { setCart([]); setDiscount(''); setDiscAuth(null); setCustomer(''); setVisitDate(todayAcre()); };
  useEffect(() => {
    let code: string | null = null;
    try { code = sessionStorage.getItem(RECARGA_KEY); sessionStorage.removeItem(RECARGA_KEY); } catch { /* ok */ }
    if (code && recargaProduct) setRecarga({ p: recargaProduct, code });
    else if (code) toast.error('Este ponto não vende recarga do cartão: escolha a Bilheteria.');
  }, [recargaProduct?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // TEF aprovado que ficou sem confirmar (queda de energia, aba fechada): o operador decide — nunca o sistema sozinho
  const [tefPending, setTefPending] = useState<{ nsu: string; amount_cents: number; reference: string } | null>(null);
  useEffect(() => {
    if (!settings?.tef_enabled) return;
    void tef.status(settings.tef_agent_url).then((r) => setTefPending(r.pending ?? null)).catch(() => null);
  }, [settings?.tef_enabled, settings?.tef_agent_url]);
  const resolvePending = async (ok: boolean) => {
    if (!settings || !tefPending) return;
    try {
      if (ok) await tef.confirm(settings.tef_agent_url, { nsu: tefPending.nsu });
      else await tef.cancel(settings.tef_agent_url, { nsu: tefPending.nsu, amount_cents: tefPending.amount_cents, reference: tefPending.reference });
      toast.success(ok ? 'TEF confirmado.' : 'TEF desfeito.'); setTefPending(null);
    } catch (e) { toast.error((e as Error).message); }
  };
  const maxDate = (() => { const d = new Date(`${todayAcre()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + (settings?.dayuse_days_ahead ?? 60)); return d.toISOString().slice(0, 10); })();
  const catCount = (c: string) => list.filter((p) => (p.category ?? 'Outros') === c).length;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
      <StaleSessionBanner session={session} settings={settings} onClose={() => setDlg('close')} />
      {cashAlert && <CashAlertBanner onSangria={() => setDlg('move')} />}
      {tefPending && (
        <div role="alert" className="col-span-full flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-[#f59e0b] bg-[rgba(245,158,11,0.12)] p-3 text-sm">
          <b>Há um TEF aprovado sem confirmação</b> (NSU {tefPending.nsu}, {brl(tefPending.amount_cents)}). Confira se a venda dele foi gravada em "Vendas e caixas":
          <span className="ml-auto flex gap-2"><Button size="sm" onClick={() => void resolvePending(true)}>A venda existe — confirmar</Button><Button size="sm" variant="destructive" onClick={() => void resolvePending(false)}>Não existe — desfazer</Button></span>
        </div>
      )}
      {/* produtos */}
      <section className="flex min-h-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative basis-full 2xl:basis-auto 2xl:flex-1"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--color-text-muted)]" />
            <input className={`${field} h-12 rounded-xl pl-11 text-base`} placeholder="Buscar produto por nome ou código" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSearchEnter()} /></div>
          <ToolBtn icon={History} label="Vendas do caixa" onClick={() => setDlg('sales')} />
          <ToolBtn icon={Nfc} label="Ler cartão" onClick={() => setDlg('card')} />
          <ToolBtn icon={ScanQrCode} label="Conferir QR" onClick={() => setDlg('ticket')} />
          {recargaProduct && <ToolBtn icon={Wallet} label="Recarga do cartão" onClick={() => setRecarga({ p: recargaProduct })} />}
          {point.kind === 'bilheteria' && <ToolBtn icon={DoorOpen} label="Liberar entrada" onClick={() => setDlg('entry')} />}
          <ToolBtn icon={ArrowLeftRight} label="Sangria / suprimento" onClick={() => setDlg('move')} />
          <ToolBtn icon={Lock} label="Fechar caixa" onClick={() => setDlg('close')} />
        </div>
        {cats.length > 1 && (
          <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-[var(--color-border-card)]">
            {['', ...cats].map((c) => {
              const I = c ? catIcon(c) : Layers; const on = cat === c;
              return (
                <button key={c || 'todas'} role="tab" aria-selected={on} type="button" onClick={() => setCat(c)}
                  className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium ${on ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>
                  <I className="h-4 w-4" />{c || 'Todas'}<span className={`rounded-full px-1.5 text-[11px] ${on ? 'bg-[var(--color-accent-subtle)]' : 'bg-[var(--color-surface-hover)]'}`}>{c ? catCount(c) : list.length}</span>
                </button>
              );
            })}
          </div>
        )}
        <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-3 overflow-auto pb-1 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {shown.map((p) => {
            const out = p.track_stock && (p.stock_qty ?? 0) <= 0;
            const locked = out && blockStock;
            return (
              <li key={p.id}>
                <div className="flex h-full flex-col rounded-2xl border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3 transition hover:border-[var(--accent-primary)] hover:shadow-md">
                  <button type="button" onClick={() => add(p)} disabled={locked} className="flex flex-1 flex-col text-left disabled:cursor-not-allowed disabled:opacity-50" aria-label={`Adicionar ${p.name}`}>
                    <span className="grid h-24 place-items-center"><ProductThumb p={p} size={88} /></span>
                    <span className="mt-2 line-clamp-2 text-sm font-semibold leading-tight text-[var(--color-text-primary)]">{p.name}</span>
                    <span className="mt-0.5 truncate text-xs text-[var(--color-text-muted)]">{p.category ?? KIND_SHORT[p.kind]}{p.code ? ` · Cód. ${p.code}` : ''}</span>
                    <span className="mt-1.5 text-base font-bold tabular-nums text-[var(--color-text-primary)]">{p.kind === 'recarga' ? 'Valor livre' : p.sold_by_weight ? `${brl(p.price_cents)}/kg` : brl(p.price_cents)}</span>
                    {p.track_stock && <span className={`text-[11px] ${out ? 'font-semibold text-[var(--color-error)]' : (p.stock_qty ?? 0) < 24 ? 'text-[#b45309]' : 'text-[var(--color-text-muted)]'}`}>{out ? (blockStock ? 'Esgotado' : 'Sem estoque no sistema') : `Estoque: ${(p.stock_qty ?? 0).toLocaleString('pt-BR')}`}</span>}
                  </button>
                  <button type="button" onClick={() => add(p)} disabled={locked} className="mt-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--accent-primary)] text-sm font-semibold text-[var(--accent-primary)] hover:bg-[var(--color-accent-subtle)] disabled:cursor-not-allowed disabled:opacity-40"><Plus className="h-4 w-4" />{locked ? 'Esgotado' : 'Adicionar'}</button>
                </div>
              </li>
            );
          })}
          {!shown.length && <li className="col-span-full p-6 text-center text-sm text-[var(--color-text-muted)]">{list.length ? 'Nenhum produto encontrado.' : `Nenhum produto ativo para ${POINT_LABEL[point.kind].toLowerCase()}.`}</li>}
        </ul>
      </section>
      {/* venda */}
      <section className="flex min-h-[460px] flex-col rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] lg:sticky lg:top-0 lg:max-h-[calc(100dvh-9rem)]">
        <header className="flex items-center gap-2 px-4 pb-2 pt-4">
          <ShoppingCart className="h-5 w-5 text-[var(--accent-primary)]" /><span className="text-lg font-semibold">Venda</span>
          <span className="ml-auto">{cart.length ? <Chip tone="ok">Em andamento</Chip> : <Chip tone="muted">Livre</Chip>}</span>
        </header>
        <p className="flex items-center gap-1.5 px-4 pb-3 text-xs text-[var(--color-text-secondary)]"><Clock className="h-3.5 w-3.5" />Caixa aberto às {fmtT(session.opened_at)} · {point.name}</p>
        <ul className="min-h-0 flex-1 divide-y divide-[var(--color-border-soft,var(--color-border-card))] overflow-auto border-y border-[var(--color-border-soft,var(--color-border-card))]">
          {cart.map((l) => (
            <li key={l.key} className="flex items-center gap-3 px-4 py-3">
              <ProductThumb p={l.product} size={44} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{l.product.name}</p>
                <p className="truncate text-xs text-[var(--color-text-muted)]">{l.product.kind === 'recarga' ? `Cartão ${l.card_code}` : l.weight_g ? `${kg(l.weight_g)} × ${brl(l.product.price_cents)}/kg` : [l.product.code ? `Cód. ${l.product.code}` : null, l.product.category ?? KIND_SHORT[l.product.kind]].filter(Boolean).join(' · ')}</p>
                {l.product.kind !== 'recarga' && !l.weight_g && (
                  <div className="mt-1.5 inline-flex items-center rounded-lg border border-[var(--color-border-card)]">
                    <button type="button" aria-label="Menos" className="grid h-7 w-8 place-items-center" onClick={() => setQty(l.key, -1)}><Minus className="h-3.5 w-3.5" /></button>
                    <span className="w-7 text-center text-sm font-semibold tabular-nums">{l.qty}</span>
                    <button type="button" aria-label="Mais" className="grid h-7 w-8 place-items-center" onClick={() => setQty(l.key, 1)}><Plus className="h-3.5 w-3.5" /></button>
                  </div>
                )}
              </div>
              <span className="text-right text-sm font-bold tabular-nums">{brl(l.product.kind === 'recarga' ? l.amount_cents ?? 0 : lineCents(l.product.price_cents, l.qty, l.weight_g))}</span>
              <button type="button" aria-label={`Tirar ${l.product.name}`} className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-error)]" onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))}><X className="h-4 w-4" /></button>
            </li>
          ))}
          {!cart.length && <li className="grid h-full min-h-[140px] place-items-center p-8 text-center text-sm text-[var(--color-text-muted)]"><span><ShoppingBasket className="mx-auto mb-2 h-8 w-8 opacity-50" />Toque em um produto para adicionar.</span></li>}
        </ul>
        <div className="grid gap-2.5 px-4 py-3 text-sm">
          {hasDated && (
            <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Data da visita
              <input type="date" className={field} value={visitDate} min={todayAcre()} max={maxDate} onChange={(e) => setVisitDate(e.target.value || todayAcre())} /></label>
          )}
          <label className="grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Cliente (opcional)
            <span className="relative"><UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <input className={`${field} pl-9`} value={customer} maxLength={80} placeholder="Nome ou CPF do cliente" onChange={(e) => setCustomer(e.target.value)} /></span>
            {custIsCpf && <span className="text-[11px] font-normal text-[var(--color-success)]">CPF válido — fica gravado na venda.</span>}
          </label>
          <div className="flex items-center justify-between pt-1"><span className="text-[var(--color-text-secondary)]">Subtotal</span><span className="font-semibold tabular-nums">{brl(subtotal)}</span></div>
          <label className="flex items-center justify-between gap-3"><span className="text-[var(--color-text-secondary)]">Desconto</span>
            <input className={`${field} h-9 w-32 text-right`} inputMode="numeric" placeholder="R$ 0,00" value={discount} onChange={(e) => setDiscount(maskMoney(e.target.value))} /></label>
          {needDiscAuth && <p className={`-mt-1 text-right text-[11px] font-medium ${discOk ? 'text-[var(--color-success)]' : 'text-[var(--color-text-secondary)]'}`}>{discOk ? `Desconto autorizado por ${discAuth?.by}` : 'Desconto precisa do supervisor (pede ao cobrar)'}</p>}
          <div className="flex items-center justify-between rounded-xl bg-[var(--color-accent-subtle)] px-4 py-3">
            <span className="font-semibold text-[var(--color-text-primary)]">Total</span>
            <span className="text-3xl font-bold tabular-nums text-[var(--accent-primary)]">{brl(total)}</span>
          </div>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <Button variant="outline" size="lg" onClick={clear} disabled={!cart.length}><Trash2 className="h-4 w-4" />Limpar</Button>
            <button type="button" disabled={!cart.length} onClick={charge}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[#16a34a] px-4 text-base font-bold text-white shadow-sm transition hover:bg-[#15803d] disabled:cursor-not-allowed disabled:opacity-50">
              <Wallet className="h-5 w-5" />Cobrar {brl(total)}</button>
          </div>
        </div>
      </section>

      {weighing && <WeightDialog product={weighing} onClose={() => setWeighing(null)} onAdd={(g) => { setCart((c) => [...c, { key: crypto.randomUUID(), product: weighing, qty: 1, weight_g: g }]); setWeighing(null); }} />}
      {recarga && <RecargaDialog product={recarga.p} initialCode={recarga.code} onClose={() => setRecarga(null)} onAdd={(code, cents) => { setCart((c) => [...c, { key: crypto.randomUUID(), product: recarga.p, qty: 1, amount_cents: cents, card_code: code }]); setRecarga(null); }} />}
      {pay && (
        <PaymentDialog total={total} hasRecarga={cart.some((l) => l.product.kind === 'recarga')} settings={settings} session={session}
          onClose={() => setPay(false)}
          buildPayload={(payments) => ({
            items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty, ...(l.weight_g ? { weight_g: l.weight_g } : {}), ...(l.product.kind === 'recarga' ? { amount_cents: l.amount_cents, card_code: l.card_code } : {}),
              ...(l.product.kind === 'day_use' || l.product.kind === 'estacionamento' ? { visit_date: visitDate } : {}) })),
            payments, discount_cents: disc, ...(needDiscAuth && discAuth ? { discount_auth: discAuth.token } : {}),
            customer_name: custIsCpf ? null : customer.trim() || null, customer_doc: custIsCpf ? custDigits : null,
          })}
          onDone={(r, m) => { setPay(false); saleDone(r, m, settings, setTroco); clear(); onClosed(); setCashTick((n) => n + 1); }} />
      )}
      {askDisc && <SupervisorAuth action="desconto" amountCents={disc} title={`Desconto de ${brl(disc)}`} onClose={() => setAskDisc(false)}
        onAuthorized={(token, by) => { setDiscAuth({ token, cents: disc, by }); setAskDisc(false); setPay(true); }} />}
      {troco != null && <TrocoDialog cents={troco} onClose={() => setTroco(null)} />}
      {dlg === 'sales' && <SessionSalesDialog session={session} settings={settings} onClose={() => setDlg(null)} />}
      {dlg === 'card' && <CardDialog pointId={point.id} session={session} pointName={point.name} onRefunded={() => setCashTick((n) => n + 1)} onClose={() => setDlg(null)} />}
      {dlg === 'ticket' && <TicketCheckDialog settings={settings} onClose={() => setDlg(null)} />}
      {dlg === 'move' && <CashMoveDialog session={session} point={point} onClose={() => { setDlg(null); setCashTick((n) => n + 1); }} />}
      {dlg === 'entry' && <ManualEntryDialog point={point} onClose={() => setDlg(null)} />}
      {dlg === 'close' && <CloseDialog session={session} point={point} onClose={() => setDlg(null)} onClosed={onClosed} />}
    </div>
  );
}

const KIND_SHORT: Record<Product['kind'], string> = { produto: 'Produto', day_use: 'Day Use', estacionamento: 'Estacionamento', recarga: 'Cartão do parque' };
function ToolBtn({ icon: Icon, label, onClick }: { icon: typeof Nfc; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-12 items-center gap-2 rounded-xl border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]">
      <Icon className="h-[18px] w-[18px] text-[var(--accent-primary)]" />{label}
    </button>
  );
}

// leitor RFID de teclado: digita os 10 caracteres e manda Enter
function CardInput({ value, onChange, onEnter, autoFocus = true }: { value: string; onChange: (v: string) => void; onEnter?: () => void; autoFocus?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  return (
    <div className="relative">
      <Nfc className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--accent-primary)]" />
      <input ref={ref} className={`${field} h-12 pl-10 font-mono text-lg tracking-widest`} placeholder="Passe o cartão no leitor" value={value} maxLength={20}
        onChange={(e) => onChange(cardCode(e.target.value).slice(0, 10))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); } }} autoComplete="off" />
    </div>
  );
}

// Produto por peso (sorvete a quilo): digita o peso em gramas lido na balança (a tara do pote já descontada na balança)
function WeightDialog({ product, onClose, onAdd }: { product: Product; onClose: () => void; onAdd: (g: number) => void }) {
  const [g, setG] = useState('');
  const grams = Math.min(Number(g.replace(/\D/g, '')) || 0, 20000);
  return (
    <Dialog open onClose={onClose} title={product.name} description={`${brl(product.price_cents)} por kg — informe o peso em gramas (sem o pote).`}>
      <div className="grid gap-3">
        <input className={`${field} h-14 text-center text-3xl font-bold`} inputMode="numeric" autoFocus placeholder="0 g" value={g ? `${grams} g` : ''}
          onChange={(e) => setG(e.target.value.replace(/\D/g, '').slice(0, 5))} onKeyDown={(e) => { if (e.key === 'Enter' && grams > 0) onAdd(grams); }} />
        <p className="text-center text-sm">{kg(grams)} × {brl(product.price_cents)}/kg = <b className="text-lg">{brl(lineCents(product.price_cents, 1, grams))}</b></p>
        <Button size="lg" disabled={grams <= 0} onClick={() => onAdd(grams)}>Adicionar</Button>
      </div>
    </Dialog>
  );
}

function RecargaDialog({ product, initialCode, onClose, onAdd }: { product: Product; initialCode?: string; onClose: () => void; onAdd: (code: string, cents: number) => void }) {
  const [code, setCode] = useState(initialCode ?? '');
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [v, setV] = useState('');
  const look = async (c = code) => {
    if (c.length !== 10) return;
    try { setInfo(await rpc<CardInfo>('pdv_card_lookup', { p_code: c })); } catch (e) { toast.error((e as Error).message); }
  };
  useEffect(() => { if (initialCode?.length === 10) void look(initialCode); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cents = parseBRL(v) ?? 0;
  const ok = code.length === 10 && cents >= 100 && cents <= 500000 && info?.status !== 'bloqueado';
  return (
    <Dialog open onClose={onClose} title={product.name} description="Carga ou recarga do cartão do parque.">
      <div className="grid gap-3">
        <CardInput value={code} onChange={(c) => { setCode(c); setInfo(null); }} onEnter={() => void look()} />
        {code.length === 10 && !info && <Button variant="outline" size="sm" onClick={() => void look()}>Consultar saldo</Button>}
        {info && (info.found
          ? <p className="text-sm">Saldo atual: <b>{brl(info.balance_cents ?? 0)}</b>{info.status === 'bloqueado' && <span className="ml-2 font-semibold text-[var(--color-error)]">Cartão bloqueado</span>}</p>
          : <p className="text-sm text-[var(--color-text-secondary)]">Cartão novo — será ativado com esta carga.</p>)}
        <div className="grid grid-cols-4 gap-2">
          {[2000, 5000, 10000, 20000].map((c) => <Button key={c} variant="secondary" onClick={() => setV(maskMoney(String(c)))}>{brl(c)}</Button>)}
        </div>
        <input className={`${field} h-12 text-center text-xl font-bold`} inputMode="numeric" placeholder="Outro valor" value={v} onChange={(e) => setV(maskMoney(e.target.value))} />
        <Button size="lg" disabled={!ok} onClick={() => onAdd(code, cents)}>Adicionar recarga de {brl(cents)}</Button>
      </div>
    </Dialog>
  );
}

interface PayLine { method: PayMethod; amount_cents: number; received_cents?: number; card_code?: string; tef?: { nsu: string; auth?: string; brand?: string; installments?: number; receipt?: string; merchant?: string } }
// Pagamento (04/12/2026, modelo do Gabriel): formas em cartões grandes (Pix · Crédito · Débito · AMAI PASS · Dinheiro · TEF), quadro da
// forma escolhida embaixo e "Resumo do pagamento" à direita com o botão verde. Continua aceitando pagamento dividido: o botão lança o valor
// na forma escolhida e, quando fecha o total, finaliza a venda sozinho.
type PayGroup = 'pix' | 'credito' | 'debito' | 'pass' | 'dinheiro' | 'tef';
const PAY_GROUPS: Record<PayGroup, { title: string; sub: string; icon: typeof Nfc }> = {
  pix: { title: 'Pix', sub: 'Aprovação imediata', icon: QrCode },
  credito: { title: 'Cartão de Crédito', sub: 'Na maquininha', icon: CreditCard },
  debito: { title: 'Cartão de Débito', sub: 'Na maquininha', icon: CreditCard },
  pass: { title: 'AMAI PASS', sub: 'Cartão do parque', icon: Nfc },
  dinheiro: { title: 'Dinheiro', sub: 'Pagamento no caixa', icon: Banknote },
  tef: { title: 'TEF', sub: 'Cartão no pinpad', icon: Calculator },
};
function PaymentDialog({ total, hasRecarga, settings, session, onClose, buildPayload, onDone }: {
  total: number; hasRecarga: boolean; settings: Settings | null; session: Session; onClose: () => void;
  buildPayload: (payments: PayLine[]) => Record<string, unknown>; onDone: (r: SaleResult, tefMerchant: string[]) => void;
}) {
  const [lines, setLines] = useState<PayLine[]>([]);
  const [group, setGroup] = useState<PayGroup>('dinheiro');
  const [tefKind, setTefKind] = useState<'debito' | 'credito'>('debito');
  const method: PayMethod = group === 'pix' ? 'pix' : group === 'credito' ? 'maquininha_credito' : group === 'debito' ? 'maquininha_debito'
    : group === 'pass' ? 'cartao_parque' : group === 'dinheiro' ? 'dinheiro' : tefKind === 'debito' ? 'tef_debito' : 'tef_credito';
  const paid = lines.reduce((s, l) => s + l.amount_cents, 0);
  const rest = total - paid;
  const [amount, setAmount] = useState(maskMoney(String(rest)));
  const [received, setReceived] = useState('');
  const [card, setCard] = useState('');
  const [cardInfo, setCardInfo] = useState<CardInfo | null>(null);
  const [installments, setInstallments] = useState('1');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { setAmount(maskMoney(String(Math.max(rest, 0)))); setReceived(''); }, [rest]);
  const groups: PayGroup[] = ['pix', 'credito', 'debito', ...(hasRecarga ? [] : ['pass' as PayGroup]), 'dinheiro', ...(settings?.tef_enabled ? ['tef' as PayGroup] : [])];
  const amt = Math.min(parseBRL(amount) ?? 0, rest);
  const recv = parseBRL(received) ?? 0;
  const ref = useMemo(() => `PDV-${session.id.slice(0, 8)}-${Date.now().toString(36)}`, [session.id]);

  // lança na forma escolhida; fechou o total → finaliza a venda na hora
  const addLine = async () => {
    if (amt <= 0) return;
    let line: PayLine | null = null;
    if (method === 'dinheiro') {
      if (received && recv < amt) { toast.error('Recebido menor que o valor.'); return; }
      line = { method, amount_cents: amt, received_cents: received ? recv : amt };
    } else if (method === 'cartao_parque') {
      if (card.length !== 10) { toast.error('Passe o AMAI PASS no leitor.'); return; }
      const info = cardInfo ?? await rpc<CardInfo>('pdv_card_lookup', { p_code: card }).catch((e) => { toast.error((e as Error).message); return null; });
      if (!info) return;
      if (!info.found) { toast.error('Cartão não encontrado.'); return; }
      if (info.status === 'bloqueado') { toast.error('Cartão bloqueado.'); return; }
      if ((info.balance_cents ?? 0) < amt) { toast.error(`Saldo insuficiente (${brl(info.balance_cents ?? 0)}).`); setCardInfo(info); return; }
      line = { method, amount_cents: amt, card_code: card }; setCard(''); setCardInfo(null);
    } else if (method === 'tef_debito' || method === 'tef_credito') {
      if (!settings) return;
      setBusy('tef');
      try {
        const r = await tef.pay(settings.tef_agent_url, { amount_cents: amt, type: method === 'tef_debito' ? 'debito' : 'credito', installments: method === 'tef_credito' ? Math.max(1, Number(installments) || 1) : 1, reference: ref });
        if (!r.approved || !r.nsu) { toast.error(r.message ?? 'Transação negada no pinpad.'); return; }
        line = { method, amount_cents: amt, tef: { nsu: r.nsu!, auth: r.auth, brand: r.brand, installments: r.installments, receipt: r.receipt_customer, merchant: r.receipt_merchant } };
        toast.success(`Aprovado${r.brand ? ` · ${r.brand}` : ''} · NSU ${r.nsu}`);
      } catch (e) { toast.error((e as Error).message); return; } finally { setBusy(null); }
    } else {
      line = { method, amount_cents: amt };
    }
    if (!line) return;
    const next = [...lines, line];
    setLines(next);
    if (next.reduce((s, l) => s + l.amount_cents, 0) === total) await finish(next);
  };
  const removeLine = async (i: number) => {
    const l = lines[i];
    if (l.tef && settings) {
      if (!window.confirm('Estornar esta transação no pinpad?')) return;
      setBusy('tef');
      try { const r = await tef.cancel(settings.tef_agent_url, { nsu: l.tef.nsu, amount_cents: l.amount_cents, reference: ref }); if (!r.ok) { toast.error(r.message ?? 'Estorno recusado.'); return; } }
      catch (e) { toast.error((e as Error).message); return; } finally { setBusy(null); }
    }
    setLines((x) => x.filter((_, k) => k !== i));
  };
  const finish = async (ls: PayLine[] = lines) => {
    setBusy('save');
    try {
      const r = await rpc<SaleResult>('pdv_sale_create', { p_session: session.id, p: buildPayload(ls.map(({ tef: t, ...l }) => (t ? { ...l, tef: { nsu: t.nsu, auth: t.auth, brand: t.brand, installments: t.installments, receipt: t.receipt } } : l))) });
      // venda gravada → confirma o TEF (CNF) no agente; se falhar, o agente avisa na próxima consulta (transação pendente)
      if (settings) for (const l of ls.filter((x) => x.tef)) {
        await tef.confirm(settings.tef_agent_url, { nsu: l.tef!.nsu }).catch(() => toast.error(`Não confirmei o TEF NSU ${l.tef!.nsu} no agente: confira o pinpad.`, { duration: 15000 }));
      }
      onDone(r, ls.map((l) => l.tef?.merchant ?? '').filter(Boolean));
    } catch (e) {
      toast.error((e as Error).message);
      // venda não gravou: devolve o TEF aprovado
      const tefs = ls.filter((l) => l.tef);
      if (tefs.length && settings) {
        for (const l of tefs) {
          try { await tef.cancel(settings.tef_agent_url, { nsu: l.tef!.nsu, amount_cents: l.amount_cents, reference: ref }); toast.message(`TEF NSU ${l.tef!.nsu} estornado.`); }
          catch { toast.error(`Estorne no pinpad o NSU ${l.tef!.nsu} (${brl(l.amount_cents)}).`, { duration: 20000 }); }
        }
      }
      setLines(ls.filter((l) => !l.tef));
    } finally { setBusy(null); }
  };
  const change = lines.reduce((s, l) => s + Math.max((l.received_cents ?? l.amount_cents) - l.amount_cents, 0), 0);
  const liveChange = method === 'dinheiro' && received && recv >= amt ? recv - amt : 0;
  const G = PAY_GROUPS[group];
  const closes = amt === rest;   // este lançamento fecha a venda
  const cta = rest <= 0 ? 'Finalizar venda'
    : method.startsWith('tef_') ? (busy === 'tef' ? 'Aguardando o pinpad…' : `Enviar ${brl(amt)} ao pinpad`)
      : closes ? `Pagar com ${G.title}` : `Lançar ${brl(amt)} em ${G.title}`;
  return (
    <Dialog open onClose={() => { if (!busy && !lines.some((l) => l.tef)) onClose(); else if (!busy) toast.error('Há TEF aprovado: estorne ou finalize a venda.'); }} title="Pagamento" widthClass="max-w-5xl">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="grid content-start gap-4 rounded-2xl border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4">
          <h3 className="text-lg font-bold">Escolha a forma de pagamento</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {groups.map((g) => {
              const P = PAY_GROUPS[g]; const on = group === g; const I = P.icon;
              return (
                <button key={g} type="button" disabled={rest <= 0 || !!busy} onClick={() => setGroup(g)} aria-pressed={on}
                  className={`relative flex flex-col items-center gap-1 rounded-2xl border-2 px-3 py-4 text-center transition disabled:opacity-40 ${on ? 'border-[var(--accent-fill)] bg-[var(--color-accent-subtle)]' : 'border-[var(--color-border-card)] hover:border-[var(--accent-primary)] hover:bg-[var(--color-surface-hover)]'}`}>
                  {on && <span className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full bg-[var(--accent-fill)] text-white"><Check className="h-4 w-4" /></span>}
                  <I className="h-8 w-8 text-[var(--accent-primary)]" />
                  <span className="text-base font-bold leading-tight">{P.title}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{P.sub}</span>
                </button>
              );
            })}
          </div>
          {rest > 0 && (
            <div className="grid gap-3 rounded-2xl bg-[var(--color-surface-hover)] p-4">
              {group === 'pass' && (
                <div className="grid items-center gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
                  <img src="/pdv/amaipass.jpg" alt="Cartão AMAI PASS" className="hidden w-full rounded-xl shadow-lg sm:block" />
                  <div className="grid gap-2">
                    <p className="flex items-center gap-2 text-sm"><Nfc className="h-5 w-5 text-[var(--accent-primary)]" />Aproxime ou passe o <b>AMAI PASS</b> no leitor</p>
                    <CardInput value={card} onChange={(c) => { setCard(c); setCardInfo(null); }} onEnter={() => void addLine()} />
                    {cardInfo && <p className="text-xs">Saldo: <b>{brl(cardInfo.balance_cents ?? 0)}</b></p>}
                  </div>
                </div>
              )}
              {group === 'tef' && (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="inline-flex rounded-xl border border-[var(--color-border-card)] bg-[var(--color-surface)] p-1">
                    {(['debito', 'credito'] as const).map((k) => (
                      <button key={k} type="button" onClick={() => setTefKind(k)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tefKind === k ? 'bg-[var(--accent-fill)] text-white' : 'text-[var(--color-text-secondary)]'}`}>{k === 'debito' ? 'Débito' : 'Crédito'}</button>
                    ))}
                  </div>
                  {tefKind === 'credito' && (
                    <label className="text-xs text-[var(--color-text-secondary)]">Parcelas
                      <select className={`${field} mt-1 w-28`} value={installments} onChange={(e) => setInstallments(e.target.value)}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}x</option>)}</select></label>
                  )}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-[var(--color-text-secondary)]">Valor nesta forma
                  <input className={`${field} mt-1 h-12 text-lg font-semibold`} inputMode="numeric" value={amount} onChange={(e) => setAmount(maskMoney(e.target.value))} /></label>
                {group === 'dinheiro' && (
                  <label className="text-xs text-[var(--color-text-secondary)]">Recebido (para o troco)
                    <input className={`${field} mt-1 h-12 text-lg`} inputMode="numeric" placeholder={amount} value={received} autoFocus onChange={(e) => setReceived(maskMoney(e.target.value))}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void addLine(); }} /></label>
                )}
              </div>
              {liveChange > 0 && <p className="text-lg font-bold text-[var(--color-success)]">Troco: {brl(liveChange)}</p>}
              {group === 'pix' && <p className="text-xs text-[var(--color-text-secondary)]">Confira o Pix recebido no app/maquininha antes de confirmar.</p>}
              {(group === 'credito' || group === 'debito') && <p className="text-xs text-[var(--color-text-secondary)]">Passe na maquininha e confirme aqui depois de aprovado.</p>}
              {amt < rest && amt > 0 && <p className="text-xs text-[var(--color-text-secondary)]">Pagamento dividido: depois deste, falta {brl(rest - amt)} em outra forma.</p>}
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-3 rounded-2xl border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
          <h3 className="flex items-center gap-2 text-lg font-bold"><ReceiptText className="h-5 w-5 text-[var(--accent-primary)]" />Resumo do pagamento</h3>
          <div className="divide-y divide-[var(--color-border-soft,var(--color-border-card))]">
            <p className="flex justify-between py-2.5"><span className="text-[var(--color-text-secondary)]">Total da venda</span><b className="tabular-nums">{brl(total)}</b></p>
            {lines.map((l, i) => (
              <div key={i} className="flex items-center gap-2 py-2.5">
                <span className="min-w-0 flex-1 truncate text-[var(--color-text-secondary)]">{l.method === 'cartao_parque' ? 'AMAI PASS' : METHOD_LABEL[l.method]}{l.tef ? ` · NSU ${l.tef.nsu}` : l.card_code ? ` · ${l.card_code.slice(-4)}` : ''}</span>
                <b className="tabular-nums">{brl(l.amount_cents)}</b>
                <button type="button" aria-label="Tirar pagamento" disabled={!!busy} onClick={() => void removeLine(i)}><X className="h-4 w-4 text-[var(--color-text-muted)]" /></button>
              </div>
            ))}
            {change > 0 && <p className="flex justify-between py-2.5 text-[var(--color-success)]"><span>Troco</span><b className="tabular-nums">{brl(change)}</b></p>}
          </div>
          <div className="mt-auto flex items-center justify-between rounded-2xl bg-[var(--color-accent-subtle)] px-4 py-4">
            <span className="text-base font-bold">{rest > 0 ? 'Total a pagar' : 'Pago'}</span>
            <span className="text-2xl font-bold tabular-nums text-[var(--accent-primary)]">{brl(rest > 0 ? rest : paid)}</span>
          </div>
          <button type="button" disabled={!!busy || (rest > 0 ? amt <= 0 : rest !== 0)} onClick={() => void (rest > 0 ? addLine() : finish())}
            className="inline-flex h-14 items-center justify-center gap-2 rounded-full bg-[#16a34a] px-5 text-lg font-bold text-white shadow-md transition hover:bg-[#15803d] disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : rest > 0 ? <G.icon className="h-5 w-5" /> : <Check className="h-5 w-5" />}{busy === 'save' ? 'Gravando a venda…' : cta}
          </button>
        </aside>
      </div>
    </Dialog>
  );
}

// Venda concluída (04/12/2026): sem a janela grande — aviso curto + impressão sozinha; com troco, uma caixa só com o troco.
function saleDone(r: SaleResult, tefMerchant: string[], settings: Settings | null, setTroco: (c: number | null) => void) {
  const again = () => void printSale(r.sale_id, settings, { tefMerchant }).catch((e) => toast.error((e as Error).message));
  if (printPrefs.auto()) again();
  const card = r.cards.map((c) => `Cartão ${c.code}: saldo ${brl(c.balance_cents)}`).join(' · ');
  toast.success(`Venda nº ${r.number} concluída · ${brl(r.total_cents)}`, {
    description: [r.tickets.length ? `${r.tickets.length} ingresso(s)/ticket(s) impresso(s)` : '', card].filter(Boolean).join(' · ') || undefined,
    action: { label: printPrefs.auto() ? 'Imprimir de novo' : 'Imprimir', onClick: again }, duration: 8000,
  });
  if (r.change_cents > 0) setTroco(r.change_cents);
}

function TrocoDialog({ cents, onClose }: { cents: number; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title="Venda concluída" widthClass="max-w-sm">
      <div className="grid gap-4 text-center">
        <p className="text-sm text-[var(--color-text-secondary)]">Entregue o troco ao cliente</p>
        <p className="text-4xl font-bold tabular-nums text-[var(--color-success)]">{brl(cents)}</p>
        <Button size="lg" onClick={onClose} autoFocus>OK · Nova venda</Button>
      </div>
    </Dialog>
  );
}

// Histórico das vendas DESTE caixa (sessão aberta): reimprimir e cancelar (supervisor ou PIN do supervisor)
function SessionSalesDialog({ session, settings, onClose }: { session: Session; settings: Settings | null; onClose: () => void }) {
  const perms = usePermission();
  const canManage = perms.can('pdv.manage');
  const [rows, setRows] = useState<Sale[] | null>(null);
  const [pays, setPays] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<{ sale: Sale; cancel?: boolean } | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(async () => {
    const { data } = await db().from('pdv_sales').select('*').eq('session_id', session.id).order('number', { ascending: false }).limit(300);
    const list = (data ?? []) as Sale[];
    setRows(list);
    if (list.length) {
      const { data: p } = await db().from('pdv_payments').select('sale_id, method').in('sale_id', list.map((x) => x.id));
      const m: Record<string, Set<string>> = {};
      for (const x of (p ?? []) as Array<{ sale_id: string; method: PayMethod }>) (m[x.sale_id] ??= new Set()).add(METHOD_LABEL[x.method] ?? x.method);
      setPays(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [...v].join(' + ')])));
    }
  }, [session.id]);
  useEffect(() => { void load(); }, [load]);
  const ql = q.trim().toLowerCase().replace(/^n[ºo°]?\s*/, '');
  const shown = (rows ?? []).filter((r) => !ql || String(r.number) === ql || (r.customer_name ?? '').toLowerCase().includes(ql) || brl(r.total_cents).includes(ql));
  const ok = (rows ?? []).filter((r) => r.status === 'concluida');
  return (
    <Dialog open onClose={onClose} title="Vendas deste caixa" description={`Aberto às ${fmtT(session.opened_at)} · ${ok.length} venda(s) · ${brl(ok.reduce((a, r) => a + r.total_cents, 0))}`} widthClass="max-w-3xl">
      <div className="grid gap-3 text-sm">
        <input className={field} placeholder="Buscar por nº, cliente ou valor" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {rows === null ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : !shown.length ? <p className="p-6 text-center text-[var(--color-text-muted)]">Nenhuma venda{q ? ' encontrada' : ' neste caixa ainda'}.</p> : (
          <ul className="max-h-[60vh] divide-y divide-[var(--color-border-soft,var(--color-border-card))] overflow-auto rounded-xl border border-[var(--color-border-card)]">
            {shown.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen({ sale: r })}>
                  <span className="font-semibold">Nº {r.number}</span> <span className="text-[var(--color-text-muted)]">· {fmtT(r.created_at)}{r.customer_name ? ` · ${r.customer_name}` : ''}</span>
                  <span className="block truncate text-xs text-[var(--color-text-secondary)]">{pays[r.id] ?? '—'}</span>
                </button>
                {r.status === 'cancelada' ? <Chip tone="bad">Cancelada</Chip> : <Chip tone="ok">Concluída</Chip>}
                <b className={`w-24 text-right tabular-nums ${r.status === 'cancelada' ? 'text-[var(--color-text-muted)] line-through' : ''}`}>{brl(r.total_cents)}</b>
                <span className="flex gap-1">
                  <Button size="sm" variant="outline" aria-label={`Reimprimir venda ${r.number}`} onClick={() => void printSale(r.id, settings).catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" /></Button>
                  {r.status !== 'cancelada' && (canManage || settings?.cancel_pin_enabled) && <Button size="sm" variant="outline" className="text-[var(--color-error)]" onClick={() => setOpen({ sale: r, cancel: true })}><Ban className="h-4 w-4" />Cancelar</Button>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open && <SaleDialog sale={open.sale} canManage={canManage} pinEnabled={!!settings?.cancel_pin_enabled} focusCancel={open.cancel} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void load(); }} />}
    </Dialog>
  );
}

function CardDialog({ pointId, session, pointName, onRefunded, onClose }: { pointId: string; session?: Session; pointName?: string; onRefunded?: () => void; onClose: () => void }) {
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [refund, setRefund] = useState(false);
  // pdv_card_read: a consulta fica registrada (Central de Cartões → últimas leituras)
  const look = async () => { if (code.length === 10) try { setInfo(await rpc<CardInfo>('pdv_card_read', { p_code: code, p_point: pointId })); } catch (e) { toast.error((e as Error).message); } };
  return (
    <Dialog open onClose={onClose} title="Consultar cartão do parque">
      <div className="grid gap-3 text-sm">
        <CardInput value={code} onChange={(c) => { setCode(c); setInfo(null); }} onEnter={() => void look()} />
        <Button variant="outline" onClick={() => void look()} disabled={code.length !== 10}>Consultar</Button>
        {info && (!info.found ? <p>Cartão sem cadastro (nunca recebeu carga).</p> : (
          <div className="grid gap-2">
            <p className="text-2xl font-bold">{brl(info.balance_cents ?? 0)} {info.status === 'bloqueado' && <span className="text-sm text-[var(--color-error)]">bloqueado</span>}</p>
            {session && (info.balance_cents ?? 0) > 0 && <Button variant="outline" onClick={() => setRefund(true)}><Undo2 className="h-4 w-4" />Devolver saldo ao cliente</Button>}
            <ul className="divide-y divide-[var(--color-border-soft,var(--color-border-card))] text-xs">
              {(info.moves ?? []).map((m, i) => <li key={i} className="flex justify-between py-1.5"><span>{new Date(m.at).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco' })} · {m.kind.replace('_', ' ')}</span><b className="tabular-nums">{brl(m.amount_cents)}</b></li>)}
            </ul>
          </div>
        ))}
      </div>
      {refund && info?.found && session && <RefundDialog session={session} pointName={pointName ?? ''} card={info} onClose={() => setRefund(false)}
        onDone={() => { setRefund(false); onRefunded?.(); void look(); }} />}
    </Dialog>
  );
}

export function TicketCheckDialog({ onClose, settings = null }: { onClose: () => void; settings?: Settings | null }) {
  const [code, setCode] = useState('');
  const [res, setRes] = useState<{ ok: boolean; motivo?: string; kind?: string } | null>(null);
  const [resched, setResched] = useState(false);
  const check = async () => {
    if (!/^\d{15}$/.test(code)) { toast.error('Código de 15 números.'); return; }
    try { setRes(await rpc('pdv_ticket_check', { p_code: code })); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <Dialog open onClose={onClose} title="Conferir ingresso (QR)" description="Use quando o leitor/catraca estiver parado: libera UMA vez e marca como usado.">
      <div className="grid gap-3">
        <input className={`${field} h-12 text-center font-mono text-lg`} inputMode="numeric" placeholder="Código do QR" value={code} autoFocus onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 15)); setRes(null); }} onKeyDown={(e) => e.key === 'Enter' && void check()} />
        <Button onClick={() => void check()}>Conferir</Button>
        {res && <p className={`rounded-xl p-4 text-center text-lg font-bold ${res.ok ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]'}`}>{res.ok ? `Liberado · ${res.kind === 'day_use' ? 'Day Use' : 'Estacionamento'}` : res.motivo}</p>}
        {res && !res.ok && /^Vale só em/.test(res.motivo ?? '') && <Button variant="outline" onClick={() => setResched(true)}><CalendarClock className="h-4 w-4" />Trocar a data deste ingresso</Button>}
        {!res && <button type="button" className="text-xs font-semibold text-[var(--accent-primary)] underline" onClick={() => setResched(true)}>Trocar a data de um ingresso (remarcar)</button>}
      </div>
      {resched && <RescheduleDialog initialCode={code.length === 15 ? code : undefined} settings={settings} onClose={() => { setResched(false); setRes(null); }} />}
    </Dialog>
  );
}

function CashMoveDialog({ session, point, onClose }: { session: Session; point: Point; onClose: () => void }) {
  const [kind, setKind] = useState<'sangria' | 'suprimento'>('sangria');
  const [v, setV] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const amount = parseBRL(v) ?? 0;
      await rpc('pdv_cash_move', { p_session: session.id, p_kind: kind, p_amount: amount, p_reason: reason });
      toast.success(kind === 'sangria' ? 'Sangria registrada.' : 'Suprimento registrado.');
      void printCashMove({ kind, amount_cents: amount, reason, session_id: session.id, point: point.name }).catch((e) => toast.error((e as Error).message));
      onClose();
    }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Sangria / suprimento">
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-2">
          <Button variant={kind === 'sangria' ? 'default' : 'secondary'} onClick={() => setKind('sangria')}><ArrowUpFromLine className="h-4 w-4" />Sangria (retirada)</Button>
          <Button variant={kind === 'suprimento' ? 'default' : 'secondary'} onClick={() => setKind('suprimento')}><ArrowDownToLine className="h-4 w-4" />Suprimento (troco)</Button>
        </div>
        <input className={`${field} h-12 text-center text-xl font-bold`} inputMode="numeric" placeholder="R$ 0,00" value={v} onChange={(e) => setV(maskMoney(e.target.value))} autoFocus />
        <input className={field} placeholder="Motivo (ex.: depósito no cofre)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button loading={busy} disabled={!(parseBRL(v) ?? 0) || reason.trim().length < 3} onClick={() => void save()}>Registrar</Button>
      </div>
    </Dialog>
  );
}

// Fechamento CEGO (05/12/2026): o operador conta a gaveta sem ver quanto deveria ter; o banco confere. Diferença acima do limite
// (PDV → Configurações) pede justificativa e, para quem só vende, o supervisor (cartão ou PIN). Parcial com o esperado: só supervisor.
function CloseDialog({ session, point, onClose, onClosed }: { session: Session; point: Point; onClose: () => void; onClosed: () => void }) {
  const canManage = usePermission().can('pdv.manage');
  const [sum, setSum] = useState<Summary | null>(null);
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Summary | null>(null);
  const [need, setNeed] = useState<{ mismatch: boolean; needs_supervisor: boolean; difference_cents?: number; limit_cents?: number } | null>(null);
  const [auth, setAuth] = useState(false);
  useEffect(() => { void rpc<Summary>('pdv_session_summary', { p_session: session.id }).then(setSum).catch((e) => toast.error((e as Error).message)); }, [session.id]);
  const close = async (token?: string) => {
    setBusy(true);
    try {
      const r = await rpc<Summary & { ok?: boolean; mismatch?: boolean; needs_supervisor?: boolean; needs_note?: boolean; limit_cents?: number }>('pdv_session_close',
        { p_session: session.id, p_counted_cents: parseBRL(counted) ?? 0, p_notes: notes, p_auth: token ?? null });
      if (r && r.ok === false) {
        // quem só vende NÃO fica sabendo de quanto é a diferença (o banco nem manda) — só que não bate
        setNeed((n) => ({ mismatch: !!r.mismatch || !!n?.mismatch, needs_supervisor: !!r.needs_supervisor, difference_cents: r.difference_cents, limit_cents: r.limit_cents }));
        if (!r.needs_note && r.needs_supervisor) setAuth(true);
        return;
      }
      setDone(r);
      void printClosing(session.id).catch((e) => toast.error((e as Error).message));
    }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const s = done ?? sum;
  const diffTxt = (d: number) => `${d > 0 ? 'sobra' : 'falta'} de ${brl(Math.abs(d))}`;
  return (
    <Dialog open onClose={() => { if (done) onClosed(); onClose(); }} title={done ? 'Caixa fechado' : `Fechar caixa — ${point.name}`} widthClass="max-w-lg">
      {!s ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : (
        <div className="grid gap-3 text-sm">
          {done ? <ClosingView sessionId={session.id} /> : null}
          {done ? null : (<>
            <div className="grid grid-cols-2 gap-2"><Kpi label="Vendas no caixa" value={String(s.sales)} /><Kpi label="Aberto com fundo de" value={brl(s.opening_cents)} /></div>
            <p className="rounded-xl bg-[var(--color-surface-hover)] p-3 text-xs text-[var(--color-text-secondary)]">Conte <b>todo o dinheiro da gaveta</b> (fundo + vendas em dinheiro + suprimentos − sangrias) e digite abaixo. O sistema confere sozinho e mostra o resultado depois de fechar.</p>
            <label className="text-xs text-[var(--color-text-secondary)]">Dinheiro contado na gaveta
              <input className={`${field} mt-1 h-12 text-center text-xl font-bold`} inputMode="numeric" placeholder="R$ 0,00" value={counted} onChange={(e) => setCounted(maskMoney(e.target.value))} autoFocus /></label>
            {need && (
              <p role="alert" className="rounded-xl bg-[rgba(239,68,68,0.1)] p-3 text-sm font-semibold text-[var(--color-error)]">
                {need.difference_cents != null ? `Deu ${diffTxt(need.difference_cents)} (limite ${brl(need.limit_cents ?? 0)}). ` : 'O valor contado não bate com o sistema. '}
                Conte de novo com calma{need.needs_supervisor ? ' e chame o supervisor para fechar' : ''}; se a diferença continuar, escreva o motivo.
              </p>
            )}
            <input className={field} placeholder={need?.mismatch ? 'Motivo da diferença (obrigatório se não bater)' : 'Observação (opcional)'} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <Button size="lg" loading={busy} disabled={!counted} onClick={() => void close()}>{need?.needs_supervisor ? 'Fechar com o supervisor' : 'Fechar caixa'}</Button>
            {canManage && <Button variant="outline" onClick={() => void printClosing(session.id).catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" />Imprimir parcial do caixa</Button>}
          </>)}
        </div>
      )}
      {auth && need && <SupervisorAuth action="fechamento" title="Fechar o caixa" 
        onClose={() => setAuth(false)} onAuthorized={(t) => { setAuth(false); void close(t); }} />}
    </Dialog>
  );
}

// Relatório do fechamento na tela (05/12/2026): o mesmo da impressão — dinheiro (esperado × contado), formas de pagamento e movimento.
// Sem "total vendido" (o operador não precisa saber quanto o caixa vendeu).
function ClosingView({ sessionId }: { sessionId: string }) {
  const [c, setC] = useState<ClosingReport | null>(null);
  useEffect(() => { void closingReport(sessionId).then(setC).catch((e) => toast.error((e as Error).message)); }, [sessionId]);
  if (!c) return <Loader2 className="mx-auto h-6 w-6 animate-spin" />;
  const diff = c.counted_cents != null ? c.counted_cents - c.expected_cents : 0;
  const Row = ({ l, v, b }: { l: string; v: string; b?: boolean }) => <p className={`flex justify-between gap-3 ${b ? 'font-semibold' : ''}`}><span>{l}</span><span className="tabular-nums">{v}</span></p>;
  return (
    <div className="grid gap-3">
      <p className={`rounded-xl p-3 text-center text-base font-bold ${diff === 0 ? 'bg-[rgba(34,197,94,0.12)] text-[var(--color-success)]' : 'bg-[rgba(239,68,68,0.1)] text-[var(--color-error)]'}`}>
        {diff === 0 ? 'Caixa conferido, sem diferença' : `${diff > 0 ? 'Sobra' : 'Falta'} de ${brl(Math.abs(diff))}`}</p>
      <section className="grid gap-0.5 rounded-xl bg-[var(--color-surface-hover)] p-3">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">Dinheiro na gaveta</p>
        <Row l="Fundo de troco" v={brl(c.opening_cents)} /><Row l="+ Vendas em dinheiro" v={brl(c.cash_sales_cents)} />
        {c.suprimento_cents > 0 && <Row l="+ Suprimentos" v={brl(c.suprimento_cents)} />}{c.sangria_cents > 0 && <Row l="− Sangrias" v={brl(c.sangria_cents)} />}
        {c.devolucao_cents > 0 && <Row l="− Devoluções de saldo" v={brl(c.devolucao_cents)} />}
        <div className="mt-1 border-t border-[var(--color-border-card)] pt-1"><Row l="Esperado" v={brl(c.expected_cents)} b /><Row l="Contado" v={brl(c.counted_cents ?? 0)} b /></div>
      </section>
      <section className="grid gap-0.5 rounded-xl border border-[var(--color-border-card)] p-3">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">Recebido por forma de pagamento</p>
        {c.by_method.length ? c.by_method.map(([m, v]) => <Row key={m} l={METHOD_LABEL[m as PayMethod] ?? m} v={brl(v)} />) : <p className="text-[var(--color-text-muted)]">Nenhum recebimento.</p>}
      </section>
      <section className="grid gap-0.5 rounded-xl border border-[var(--color-border-card)] p-3">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">Movimento</p>
        <Row l="Vendas concluídas" v={String(c.sales)} />
        <Row l="Cancelamentos" v={c.canceled.n ? `${c.canceled.n} · ${brl(c.canceled.cents)}` : '0'} />
        {c.discounts.n > 0 && <Row l="Descontos" v={`${c.discounts.n} · ${brl(c.discounts.cents)}`} />}
        {c.recargas_cents > 0 && <Row l="Recargas de cartão" v={brl(c.recargas_cents)} />}
        {c.day_use > 0 && <Row l="Ingressos Day Use" v={String(c.day_use)} />}{c.parking > 0 && <Row l="Tickets de estacionamento" v={String(c.parking)} />}
      </section>
      <Button variant="outline" onClick={() => void printClosing(sessionId).catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" />Imprimir de novo (2ª via)</Button>
    </div>
  );
}

export function Kpi({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[var(--color-border-card)] p-3"><p className="text-xs text-[var(--color-text-secondary)]">{label}</p><p className="text-lg font-bold tabular-nums">{value}</p></div>;
}
