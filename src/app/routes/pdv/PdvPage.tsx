// Parque → PDV (/pdv): Caixa (vender) · Vendas e caixas · Cartões · Cadastros · Configurações.
// Escrita só por funções do banco (pdv_*); a tela lê pelo RLS (pdv.view / pdv.sell).
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Ban, CreditCard, Download, Loader2, Nfc, Plus, Printer, Receipt, Settings2, ShoppingBasket, Store, Wifi } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { useScreenState } from '@/lib/screenCache';
import { maskMoney, parseBRL } from '@/lib/money';
import { PdvCaixa, Kpi } from './PdvCaixa';
import {
  brl, cardCode, db, fmtD, fmtT, KIND_LABEL, METHOD_LABEL, POINT_LABEL, rpc, tef, tefToken, todayAcre,
  type CardInfo, type PayMethod, type Point, type PointKind, type Product, type ProductKind, type Sale, type Session, type Settings,
} from './pdvApi';
import { DEFAULT_TERMS, downloadCashierShortcut, printCancel, printClosing, printPrefs, printSale, printTest } from './receipts';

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
        {tab === 'cartoes' && <CardsTab canManage={canManage} />}
        {tab === 'cadastros' && <CatalogTab points={points} products={products} reload={() => void load()} />}
        {tab === 'config' && <ConfigTab key={settings?.updated_at ?? 'novo'} settings={settings} reload={() => void load()} />}
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- vendas e caixas do dia
function SalesTab({ points, canManage }: { points: Point[]; canManage: boolean }) {
  const [day, setDay] = useScreenState('pdv.sales.day', todayAcre());
  const [sales, setSales] = useScreenState<Sale[] | null>('pdv.sales.rows', null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [open, setOpen] = useState<Sale | null>(null);
  const pName = (id: string) => points.find((p) => p.id === id)?.name ?? '—';
  const load = useCallback(async () => {
    const from = new Date(`${day}T05:00:00Z`).toISOString(), to = new Date(Date.parse(`${day}T05:00:00Z`) + 86400e3).toISOString();
    const [s, ss] = await Promise.all([
      db().from('pdv_sales').select('*').gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(500),
      db().from('pdv_sessions').select('*').gte('opened_at', from).lt('opened_at', to).order('opened_at', { ascending: false }),
    ]);
    setSales((s.data ?? []) as Sale[]); setSessions((ss.data ?? []) as Session[]);
  }, [day, setSales]);
  useEffect(() => { void load(); }, [load]);
  const ok = (sales ?? []).filter((s) => s.status === 'concluida');
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-[var(--color-text-secondary)]">Dia<input type="date" className={`${field} mt-1 w-44`} value={day} onChange={(e) => setDay(e.target.value || todayAcre())} /></label>
        <Button variant="outline" onClick={() => void load()}>Atualizar</Button>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Kpi label="Vendas" value={String(ok.length)} /><Kpi label="Faturamento" value={brl(ok.reduce((a, s) => a + s.total_cents, 0))} />
        <Kpi label="Ticket médio" value={brl(ok.length ? Math.round(ok.reduce((a, s) => a + s.total_cents, 0) / ok.length) : 0)} />
        <Kpi label="Canceladas" value={String((sales ?? []).length - ok.length)} />
      </div>
      {sessions.length > 0 && (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3">
          <p className="mb-2 text-sm font-semibold">Caixas do dia</p>
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {sessions.map((s) => {
              const diff = s.counted_cents != null && s.expected_cents != null ? s.counted_cents - s.expected_cents : null;
              return (
                <li key={s.id} className="rounded-xl border border-[var(--color-border-card)] p-3 text-sm">
                  <p className="flex items-center justify-between font-medium">{pName(s.point_id)}<span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.status === 'aberto' ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]'}`}>{s.status === 'aberto' ? 'Aberto' : 'Fechado'}</span></p>
                  <p className="text-xs text-[var(--color-text-secondary)]">{fmtT(s.opened_at)}{s.closed_at ? ` – ${fmtT(s.closed_at)}` : ''} · fundo {brl(s.opening_cents)}</p>
                  <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => void printClosing(s.id).catch((e) => toast.error((e as Error).message))}><Printer className="h-3.5 w-3.5" />{s.status === 'aberto' ? 'Imprimir parcial' : 'Imprimir fechamento'}</button>
                  {s.summary && <p className="mt-1 text-xs">Vendido {brl(s.summary.total_cents)} · esperado {brl(s.expected_cents ?? 0)} · contado {brl(s.counted_cents ?? 0)}
                    {diff !== null && <b className={diff === 0 ? 'ml-1 text-[var(--color-success)]' : 'ml-1 text-[var(--color-error)]'}>{diff === 0 ? 'OK' : `${diff > 0 ? '+' : '−'}${brl(Math.abs(diff))}`}</b>}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="overflow-auto rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-[var(--color-text-muted)]"><tr><th className="px-3 py-2">Nº</th><th className="px-3 py-2">Hora</th><th className="px-3 py-2">Ponto</th><th className="px-3 py-2">Cliente</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2">Situação</th></tr></thead>
          <tbody>
            {(sales ?? []).map((s) => (
              <tr key={s.id} className="cursor-pointer border-t border-[var(--color-border-soft,var(--color-border-card))] hover:bg-[var(--color-surface-hover)]" onClick={() => setOpen(s)}>
                <td className="px-3 py-2 font-medium">{s.number}</td><td className="px-3 py-2">{fmtT(s.created_at)}</td><td className="px-3 py-2">{pName(s.point_id)}</td>
                <td className="px-3 py-2">{s.customer_name ?? '—'}</td><td className="px-3 py-2 text-right font-semibold tabular-nums">{brl(s.total_cents)}</td>
                <td className="px-3 py-2">{s.status === 'cancelada' ? <span className="text-[var(--color-error)]">Cancelada</span> : 'Concluída'}</td>
              </tr>
            ))}
            {sales && !sales.length && <tr><td colSpan={6} className="p-6 text-center text-[var(--color-text-muted)]">Nenhuma venda neste dia.</td></tr>}
            {!sales && <tr><td colSpan={6} className="p-6 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
          </tbody>
        </table>
      </section>
      {open && <SaleDialog sale={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void load(); }} />}
    </div>
  );
}

function SaleDialog({ sale, canManage, onClose, onChanged }: { sale: Sale; canManage: boolean; onClose: () => void; onChanged: () => void }) {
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
                <input className={field} placeholder="Motivo do cancelamento" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                <Button variant="destructive" loading={busy} disabled={reason.trim().length < 5} onClick={() => void cancel()}><Ban className="h-4 w-4" />Cancelar venda</Button>
                <p className="text-xs text-[var(--color-text-muted)]">Só no caixa ainda aberto. TEF/maquininha: faça o estorno no pinpad/maquininha.</p>
              </div>
            )}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- cartões do parque
function CardsTab({ canManage }: { canManage: boolean }) {
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [name, setName] = useState('');
  const [adj, setAdj] = useState('');
  const [adjNeg, setAdjNeg] = useState(false);
  const [reason, setReason] = useState('');
  const look = async (c = code) => { if (c.length !== 10) return; try { const r = await rpc<CardInfo>('pdv_card_lookup', { p_code: c }); setInfo(r); setName(r.holder_name ?? ''); } catch (e) { toast.error((e as Error).message); } };
  const act = async (action: string, p: Record<string, unknown> = {}) => {
    try { const r = await rpc<CardInfo>('pdv_card_admin', { p_code: code, p_action: action, p }); setInfo(r); toast.success('Feito.'); setAdj(''); setReason(''); }
    catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="grid max-w-2xl gap-3">
      <div className="flex gap-2">
        <input className={`${field} h-12 font-mono text-lg tracking-widest`} placeholder="Passe o cartão no leitor" value={code} autoFocus maxLength={20}
          onChange={(e) => { setCode(cardCode(e.target.value).slice(0, 10)); setInfo(null); }} onKeyDown={(e) => e.key === 'Enter' && void look()} />
        <Button className="h-12" onClick={() => void look()} disabled={code.length !== 10}>Consultar</Button>
      </div>
      {info && (!info.found ? <p className="text-sm text-[var(--color-text-secondary)]">Cartão sem cadastro — ele é criado na primeira recarga, no Caixa.</p> : (
        <section className="grid gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-lg font-bold">{info.code}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${info.status === 'ativo' ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]'}`}>{info.status}</span>
            <span className="ml-auto text-2xl font-bold tabular-nums">{brl(info.balance_cents ?? 0)}</span>
          </div>
          {canManage && (
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <input className={field} placeholder="Nome de quem usa o cartão (opcional)" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              <Button variant="outline" onClick={() => void act('dados', { holder_name: name })}>Salvar nome</Button>
              <Button variant={info.status === 'ativo' ? 'destructive' : 'secondary'} className="sm:col-span-2" onClick={() => void act(info.status === 'ativo' ? 'bloquear' : 'desbloquear')}>{info.status === 'ativo' ? 'Bloquear (perda/roubo)' : 'Desbloquear'}</Button>
              <div className="grid gap-2 rounded-xl bg-[var(--color-surface-hover)] p-3 sm:col-span-2">
                <p className="text-xs font-semibold">Ajuste de saldo (fica no extrato com o motivo)</p>
                <div className="flex gap-2">
                  <select className={`${field} w-28`} value={adjNeg ? '-' : '+'} onChange={(e) => setAdjNeg(e.target.value === '-')}><option value="+">Somar</option><option value="-">Tirar</option></select>
                  <input className={field} inputMode="numeric" placeholder="R$ 0,00" value={adj} onChange={(e) => setAdj(maskMoney(e.target.value))} />
                </div>
                <input className={field} placeholder="Motivo (mín. 5 letras)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                <Button variant="outline" disabled={!(parseBRL(adj) ?? 0) || reason.trim().length < 5} onClick={() => void act('ajuste', { amount_cents: (adjNeg ? -1 : 1) * (parseBRL(adj) ?? 0), reason })}>Lançar ajuste</Button>
              </div>
            </div>
          )}
          <ul className="divide-y divide-[var(--color-border-soft,var(--color-border-card))] text-xs">
            {(info.moves ?? []).map((m, i) => <li key={i} className="flex justify-between gap-2 py-1.5"><span>{new Date(m.at).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco' })} · {m.kind.replace('_', ' ')}{m.note ? ` · ${m.note}` : ''}</span><b className="tabular-nums">{brl(m.amount_cents)} → {brl(m.balance_after)}</b></li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- cadastros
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
            </li>
          ))}
        </ul>
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_130px] gap-2">
          <input className={field} placeholder="Novo ponto (ex.: Quiosque 2)" value={pname} onChange={(e) => setPname(e.target.value)} />
          <select className={field} value={pkind} onChange={(e) => setPkind(e.target.value as PointKind)}>{(['bilheteria', 'quiosque', 'estacionamento'] as PointKind[]).map((k) => <option key={k} value={k}>{POINT_LABEL[k]}</option>)}</select>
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
                <td className="px-3 py-2 font-medium">{p.name}{p.category && <span className="ml-1 text-xs text-[var(--color-text-muted)]">· {p.category}</span>}</td>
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
      await rpc('pdv_product_save', { p_id: product?.id ?? null, p: { name, kind, category, price_cents: kind === 'recarga' ? 0 : parseBRL(price) ?? 0, point_kinds: pk,
        point_ids: pids.length ? pids : null, is_active: active, sold_by_weight: kind === 'produto' && weight, track_stock: kind === 'produto' && track } });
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
        <label className="text-xs text-[var(--color-text-secondary)]">Nome<input className={`${field} mt-1`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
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
function ConfigTab({ settings, reload }: { settings: Settings | null; reload: () => void }) {
  const [cap, setCap] = useState(settings?.dayuse_daily_capacity ? String(settings.dayuse_daily_capacity) : '');
  const [ahead, setAhead] = useState(String(settings?.dayuse_days_ahead ?? 60));
  const [tefOn, setTefOn] = useState(settings?.tef_enabled ?? false);
  const [url, setUrl] = useState(settings?.tef_agent_url ?? 'http://127.0.0.1:7171');
  const [footer, setFooter] = useState(settings?.receipt_footer ?? '');
  const [token, setToken] = useState(tefToken.get());
  const [paper, setPaper] = useState(printPrefs.paper());
  const [auto, setAuto] = useState(printPrefs.auto());
  const [tSale, setTSale] = useState(settings?.terms_sale ?? DEFAULT_TERMS.sale);
  const [tDay, setTDay] = useState(settings?.terms_dayuse ?? DEFAULT_TERMS.dayuse);
  const [tPark, setTPark] = useState(settings?.terms_parking ?? DEFAULT_TERMS.parking);
  const [tCard, setTCard] = useState(settings?.terms_card ?? DEFAULT_TERMS.card);
  const [test, setTest] = useState<string | null>(null);
  const save = async () => {
    try { await rpc('pdv_settings_save', { p: { dayuse_daily_capacity: cap, dayuse_days_ahead: Number(ahead) || 60, tef_enabled: tefOn, tef_agent_url: url, receipt_footer: footer, terms_sale: tSale, terms_dayuse: tDay, terms_parking: tPark, terms_card: tCard } }); toast.success('Configurações salvas.'); reload(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const ping = async () => {
    tefToken.set(token.trim()); setTest('…');
    try { const r = await tef.status(url); setTest(r.ok ? `Agente OK${r.version ? ` v${r.version}` : ''} · pinpad ${r.pinpad ?? '?'}${r.acquirer ? ` · ${r.acquirer}` : ''}` : 'Agente respondeu com erro'); }
    catch (e) { setTest((e as Error).message); }
  };
  return (
    <div className="grid max-w-3xl gap-4">
      <section className="grid gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
        <p className="font-semibold">Day Use</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-[var(--color-text-secondary)]">Lotação por dia (vazio = sem limite)<input className={`${field} mt-1`} inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">Vender até quantos dias à frente<input className={`${field} mt-1`} inputMode="numeric" value={ahead} onChange={(e) => setAhead(e.target.value.replace(/\D/g, ''))} /></label>
        </div>
        <label className="text-xs text-[var(--color-text-secondary)]">Rodapé do comprovante<input className={`${field} mt-1`} maxLength={300} value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Ex.: Ingresso de uso único, válido só na data." /></label>
      </section>
      <section className="grid gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold"><Wifi className="h-4 w-4" />TEF (pinpad no computador do caixa)</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={tefOn} onChange={(e) => setTefOn(e.target.checked)} />Usar TEF nas vendas (formas "TEF · débito/crédito")</label>
        <label className="text-xs text-[var(--color-text-secondary)]">Endereço do agente local<input className={`${field} mt-1 font-mono`} value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label className="text-xs text-[var(--color-text-secondary)]">Token de pareamento DESTE computador (gerado pelo agente; fica só neste navegador)
          <input className={`${field} mt-1 font-mono`} value={token} onChange={(e) => setToken(e.target.value)} /></label>
        <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={() => void ping()}>Salvar token e testar agente</Button>{test && <span className="text-xs">{test}</span>}</div>
        <p className="text-xs text-[var(--color-text-muted)]">O agente fala com o pinpad e com a adquirente/TEF (ex.: SiTef, PayGo). Contrato da integração: docs/TEF-agente.md no repositório.</p>
      </section>
      <section className="grid gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold"><Printer className="h-4 w-4" />Impressora térmica DESTE computador (Elgin i9)</p>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2">Bobina
            <select className={`${field} w-32`} value={paper} onChange={(e) => { const v = Number(e.target.value) as 80 | 58; setPaper(v); printPrefs.setPaper(v); }}><option value={80}>80 mm</option><option value={58}>58 mm</option></select></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); printPrefs.setAuto(e.target.checked); }} />Imprimir sozinho ao concluir a venda</label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void printTest(paper)}><Printer className="h-4 w-4" />Imprimir página de teste</Button>
          <Button variant="outline" size="sm" onClick={() => downloadCashierShortcut()}><Download className="h-4 w-4" />Baixar atalho do caixa (Windows)</Button>
        </div>
        <div className="grid gap-1.5 rounded-lg bg-[var(--color-surface-hover)] p-3 text-xs text-[var(--color-text-secondary)]">
          <p className="font-semibold text-[var(--color-text-primary)]">Como deixar imprimindo direto, sem janela (uma vez por computador)</p>
          <p><b>A impressora quem escolhe é o Windows, não o CRM:</b> o navegador não deixa um site escolher impressora nem imprimir sozinho. O CRM manda para a impressora <b>padrão</b> do Windows.</p>
          <ol className="ml-4 list-decimal space-y-1">
            <li>Instale o driver da Elgin i9 (site da Elgin) e ligue a impressora no USB.</li>
            <li>Windows → Configurações → Impressoras: desligue "Permitir que o Windows gerencie minha impressora padrão" e marque a <b>Elgin i9 como padrão</b>.</li>
            <li>Preferências de impressão da Elgin i9: papel <b>80 × 297 mm</b> (ou "Roll Paper 80 mm"), margens zero e <b>corte de papel ao fim de cada página</b> (cada ingresso sai destacado).</li>
            <li>Saiu <b>apagado/cinza</b>? Nas Preferências de impressão da Elgin i9, aumente a <b>densidade</b> (pode aparecer como "Densidade", "Darkness" ou "Escurecimento") e deixe a qualidade em <b>preto e branco/texto</b>, sem "economia" nem meio-tom. Na janela de impressão do Chrome, Escala <b>100%</b>.</li>
            <li>Clique em <b>Baixar atalho do caixa</b>, coloque o arquivo na Área de Trabalho e abra o caixa sempre por ele. Ele abre o PDV num Chrome só do caixa com impressão direta (<code>--kiosk-printing</code>).</li>
            <li>Nesse Chrome do caixa, entre no CRM (o login é separado do seu Chrome normal), volte aqui, marque "Imprimir sozinho" e clique em <b>Imprimir página de teste</b>: tem que sair 2 papéis separados, sem abrir janela.</li>
          </ol>
          <p>Bobina, "imprimir sozinho" e o token do TEF ficam guardados em cada computador (e no Chrome do caixa, separados do Chrome normal).</p>
        </div>
      </section>
      <section className="grid gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-sm">
        <p className="font-semibold">Textos dos comprovantes</p>
        <p className="text-xs text-[var(--color-text-muted)]">Saem no rodapé de cada comprovante. Texto inicial sugerido — revise com o jurídico antes de usar.</p>
        {([['Comprovante de venda', tSale, setTSale], ['Ingresso Day Use', tDay, setTDay], ['Ticket de estacionamento', tPark, setTPark], ['Recarga do cartão do parque', tCard, setTCard]] as const).map(([l, v, set]) => (
          <label key={l} className="text-xs text-[var(--color-text-secondary)]">{l}
            <textarea className={`${field} mt-1 h-24 py-2`} maxLength={1500} value={v} onChange={(e) => set(e.target.value)} /></label>
        ))}
      </section>
      <div><Button onClick={() => void save()}>Salvar configurações</Button></div>
    </div>
  );
}
