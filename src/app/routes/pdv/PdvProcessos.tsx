// PDV — processos do dia a dia para a abertura (05/12/2026, pedido do Gabriel: "o sistema é um formador de processos").
// Cada ação que mexe em dinheiro ou em entrada passa pelo supervisor (cartão RFID ou PIN; quem gerencia o PDV passa direto) e fica
// registrada no banco: fechar o caixa de outra pessoa, gaveta cheia (sangria), devolver saldo do cartão, remarcar ingresso, liberar
// entrada na mão e a tela de pedidos do quiosque.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, ArrowUpFromLine, Banknote, CalendarClock, Check, CheckCheck, Clock, DoorOpen, Loader2, Lock, QrCode, RefreshCw, RotateCcw, Store, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { maskMoney, parseBRL } from '@/lib/money';
import { SupervisorAuth, type SupAction } from './SupervisorAuth';
import { brl, db, fmtD, fmtT, kg, rpc, todayAcre, type CardInfo, type Point, type Session, type Settings, type Summary } from './pdvApi';
import { printRefund, printSale } from './receipts';
import { Chip, Panel } from './pdvUi';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
const lbl = 'grid gap-1 text-xs font-medium text-[var(--color-text-secondary)]';
const errMsg = (e: unknown) => (e as Error).message;

/** Pede o supervisor só para quem não gerencia o PDV; quem gerencia executa direto (token null). */
function useSupervised() {
  const perms = usePermission();
  const mgr = perms.can('pdv.manage');
  const [ask, setAsk] = useState<{ action: SupAction; amount?: number | null; title: string; run: (token: string | null) => Promise<void> } | null>(null);
  const run = (action: SupAction, title: string, fn: (token: string | null) => Promise<void>, amount?: number | null) => {
    if (mgr) { void fn(null); return; }
    setAsk({ action, amount, title, run: fn });
  };
  const node = ask && (
    <SupervisorAuth action={ask.action} amountCents={ask.amount ?? null} title={ask.title} onClose={() => setAsk(null)}
      onAuthorized={(token) => { const a = ask; setAsk(null); void a.run(token); }} />
  );
  return { run, node, mgr };
}

/** horas que o caixa está aberto */
export const openHours = (s: Pick<Session, 'opened_at'>) => (Date.now() - Date.parse(s.opened_at)) / 3600e3;
const hoursLabel = (h: number) => (h >= 48 ? `${Math.floor(h / 24)} dias` : `${Math.floor(h)} h`);

// ---------------------------------------------------------------- caixa esquecido aberto
export function StaleSessionBanner({ session, settings, onClose }: { session: Session; settings: Settings | null; onClose: () => void }) {
  const h = openHours(session);
  if (h < (settings?.session_max_hours ?? 12)) return null;
  return (
    <div role="alert" className="col-span-full flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-[#f59e0b] bg-[rgba(245,158,11,0.12)] p-3 text-sm">
      <Clock className="h-5 w-5 shrink-0 text-[#b45309]" />
      <span className="min-w-0 flex-1"><b>Este caixa está aberto há {hoursLabel(h)}</b> (desde {fmtD(session.opened_at)} às {fmtT(session.opened_at)}). Feche o caixa e abra um novo para o turno de hoje.</span>
      <Button size="sm" variant="outline" onClick={onClose}><Lock className="h-4 w-4" />Fechar caixa</Button>
    </div>
  );
}

/** Supervisor fecha o caixa de outra pessoa: conta a gaveta e explica o motivo. Ele vê o esperado e a diferença. */
export function ForceCloseDialog({ session, pointName, onClose, onDone }: { session: Session; pointName: string; onClose: () => void; onDone: () => void }) {
  const [sum, setSum] = useState<Summary | null>(null);
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Summary | null>(null);
  useEffect(() => { void rpc<Summary>('pdv_session_summary', { p_session: session.id }).then(setSum).catch((e) => toast.error(errMsg(e))); }, [session.id]);
  const save = async () => {
    setBusy(true);
    try {
      const r = await rpc<Summary>('pdv_session_force_close', { p_session: session.id, p_counted_cents: parseBRL(counted) ?? 0, p_reason: reason });
      setDone(r); toast.success('Caixa fechado.'); onDone();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const diff = done?.difference_cents ?? 0;
  return (
    <Dialog open onClose={onClose} title={`Fechar o caixa — ${pointName}`} description={`Aberto em ${fmtD(session.opened_at)} às ${fmtT(session.opened_at)} (há ${hoursLabel(openHours(session))}). Conte o dinheiro da gaveta.`}>
      {done ? (
        <div className="grid gap-3 text-sm">
          <p className={`rounded-xl p-4 text-center text-lg font-bold ${diff === 0 ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]'}`}>
            {diff === 0 ? 'Conferido, sem diferença' : `${diff > 0 ? 'Sobra' : 'Falta'} de ${brl(Math.abs(diff))}`}</p>
          <Button onClick={onClose}>Pronto</Button>
        </div>
      ) : (
        <div className="grid gap-3 text-sm">
          {sum && (
            <div className="grid gap-1 rounded-xl bg-[var(--color-surface-hover)] p-3 text-xs">
              <p className="flex justify-between"><span>Vendas</span><b>{sum.sales} · {brl(sum.total_cents)}</b></p>
              <p className="flex justify-between"><span>Dinheiro esperado na gaveta</span><b className="tabular-nums">{brl(sum.expected_cash_cents)}</b></p>
            </div>
          )}
          <label className={lbl}>Dinheiro contado na gaveta
            <input className={`${field} h-12 text-center text-xl font-bold`} inputMode="numeric" placeholder="R$ 0,00" value={counted} onChange={(e) => setCounted(maskMoney(e.target.value))} autoFocus /></label>
          <label className={lbl}>Por que o supervisor está fechando
            <input className={field} maxLength={300} placeholder="Ex.: operador foi embora sem fechar" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <Button loading={busy} disabled={!counted || reason.trim().length < 5} onClick={() => void save()}><Lock className="h-4 w-4" />Fechar caixa</Button>
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- gaveta cheia
/** Pergunta ao banco (sim/não, nunca o valor) se a gaveta passou do limite. `tick` muda depois de cada venda/sangria. */
export function useCashAlert(sessionId: string, tick: number) {
  const [alert, setAlert] = useState(false);
  useEffect(() => {
    let off = false;
    void rpc<{ alert: boolean }>('pdv_cash_alert', { p_session: sessionId }).then((r) => { if (!off) setAlert(!!r?.alert); }).catch(() => null);
    return () => { off = true; };
  }, [sessionId, tick]);
  return alert;
}
export function CashAlertBanner({ onSangria }: { onSangria: () => void }) {
  return (
    <div role="alert" className="col-span-full flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-[#dc2626]/50 bg-[rgba(239,68,68,0.08)] p-3 text-sm">
      <AlertTriangle className="h-5 w-5 shrink-0 text-[var(--color-error)]" />
      <span className="min-w-0 flex-1"><b>Muito dinheiro na gaveta.</b> Chame o supervisor e faça uma sangria.</span>
      <Button size="sm" onClick={onSangria}><ArrowUpFromLine className="h-4 w-4" />Fazer sangria</Button>
    </div>
  );
}

// ---------------------------------------------------------------- devolver saldo do cartão
export function RefundDialog({ session, pointName, card, onClose, onDone }: { session: Session; pointName: string; card: CardInfo; onClose: () => void; onDone: () => void }) {
  const bal = card.balance_cents ?? 0;
  const [v, setV] = useState(maskMoney(String(bal)));
  const [method, setMethod] = useState<'dinheiro' | 'pix'>('dinheiro');
  const [pix, setPix] = useState('');
  const [name, setName] = useState(card.holder_name ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const sup = useSupervised();
  const amount = parseBRL(v) ?? 0;
  const valid = amount > 0 && amount <= bal && reason.trim().length >= 5 && (method === 'dinheiro' || pix.trim().length >= 5);
  const go = async (token: string | null) => {
    setBusy(true);
    try {
      const r = await rpc<{ refund_id: string; balance_cents: number }>('pdv_card_refund', { p_session: session.id, p_code: card.code, p_amount: amount, p_method: method,
        p_reason: reason, p_auth: token, p: { pix_key: method === 'pix' ? pix.trim() : null, customer_name: name.trim() || null } });
      toast.success(method === 'dinheiro' ? `Devolva ${brl(amount)} em dinheiro ao cliente.` : `Devolução de ${brl(amount)} por Pix registrada para o financeiro pagar.`);
      void printRefund({ id: r.refund_id, card: card.code, amount_cents: amount, method, pix_key: method === 'pix' ? pix.trim() : null, customer: name.trim() || null,
        reason, balance_cents: r.balance_cents, point: pointName, session_id: session.id }).catch((e) => toast.error(errMsg(e)));
      onDone();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Devolver saldo do cartão" description={`Cartão ${card.code} · saldo ${brl(bal)}`}>
      <div className="grid gap-3 text-sm">
        <div className="grid grid-cols-2 gap-2">
          <Button variant={method === 'dinheiro' ? 'default' : 'secondary'} onClick={() => setMethod('dinheiro')}><Banknote className="h-4 w-4" />Em dinheiro</Button>
          <Button variant={method === 'pix' ? 'default' : 'secondary'} onClick={() => setMethod('pix')}><QrCode className="h-4 w-4" />Por Pix</Button>
        </div>
        <label className={lbl}>Valor a devolver
          <input className={`${field} h-12 text-center text-xl font-bold`} inputMode="numeric" value={v} onChange={(e) => setV(maskMoney(e.target.value))} /></label>
        {amount > bal && <p className="-mt-2 text-xs text-[var(--color-error)]">Maior que o saldo do cartão.</p>}
        {method === 'pix' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={lbl}>Chave Pix do cliente<input className={field} maxLength={120} placeholder="CPF, celular, e-mail…" value={pix} onChange={(e) => setPix(e.target.value)} /></label>
            <label className={lbl}>Nome do cliente<input className={field} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
          </div>
        )}
        <label className={lbl}>Motivo<input className={field} maxLength={300} placeholder="Ex.: cliente vai embora e quer o resto do saldo" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <p className="rounded-lg bg-[var(--color-surface-hover)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
          {method === 'dinheiro' ? 'O dinheiro sai da gaveta deste caixa (entra no fechamento). Sai um comprovante para o cliente assinar.' : 'O Pix fica na lista "Devoluções por Pix a pagar" (Vendas e caixas) para o financeiro pagar. Sai um comprovante para o cliente assinar.'}
          {!sup.mgr && ' Precisa do supervisor.'}</p>
        <Button loading={busy} disabled={!valid} onClick={() => sup.run('devolucao', `Devolver ${brl(amount)}`, go, amount)}><Undo2 className="h-4 w-4" />Devolver {brl(amount)}</Button>
      </div>
      {sup.node}
    </Dialog>
  );
}

// ---------------------------------------------------------------- remarcar ingresso
interface TicketInfo { found: boolean; id?: string; code?: string; kind?: 'day_use' | 'estacionamento'; status?: 'valido' | 'usado' | 'cancelado'; visit_date?: string; used_at?: string | null;
  sale_id?: string; sale_number?: number; customer_name?: string | null; events?: Array<{ from: string; to: string; reason: string; at: string }> }
export function RescheduleDialog({ initialCode, settings, onClose }: { initialCode?: string; settings: Settings | null; onClose: () => void }) {
  const [code, setCode] = useState(initialCode ?? '');
  const [info, setInfo] = useState<TicketInfo | null>(null);
  const [date, setDate] = useState(todayAcre());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sale_id: string; to: string } | null>(null);
  const sup = useSupervised();
  const look = useCallback(async (c: string) => {
    if (!/^\d{15}$/.test(c)) { toast.error('Código de 15 números.'); return; }
    try { setInfo(await rpc<TicketInfo>('pdv_ticket_info', { p_code: c })); } catch (e) { toast.error(errMsg(e)); }
  }, []);
  useEffect(() => { if (initialCode) void look(initialCode); }, [initialCode, look]);
  const maxDate = (() => { const d = new Date(`${todayAcre()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + (settings?.dayuse_days_ahead ?? 60)); return d.toISOString().slice(0, 10); })();
  const go = async (token: string | null) => {
    setBusy(true);
    try {
      const r = await rpc<{ sale_id: string; to: string }>('pdv_ticket_reschedule', { p_code: code, p_date: date, p_reason: reason, p_auth: token });
      setDone(r); toast.success(`Ingresso remarcado para ${fmtD(r.to)}.`);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const can = info?.found && info.status === 'valido';
  return (
    <Dialog open onClose={onClose} title="Trocar a data do ingresso" description="O QR continua o mesmo: só muda o dia em que ele vale.">
      {done ? (
        <div className="grid gap-3 text-sm">
          <p className="rounded-xl bg-[rgba(34,197,94,0.14)] p-4 text-center text-lg font-bold text-[var(--color-success)]">Vale agora em {fmtD(done.to)}</p>
          <Button variant="outline" onClick={() => void printSale(done.sale_id, settings).catch((e) => toast.error(errMsg(e)))}>Imprimir o ingresso com a data nova</Button>
          <Button onClick={onClose}>Pronto</Button>
        </div>
      ) : (
        <div className="grid gap-3 text-sm">
          <input className={`${field} h-12 text-center font-mono text-lg`} inputMode="numeric" placeholder="Código do QR (15 números)" value={code} autoFocus={!initialCode}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 15)); setInfo(null); }} onKeyDown={(e) => e.key === 'Enter' && void look(code)} />
          {!info && <Button variant="outline" disabled={code.length !== 15} onClick={() => void look(code)}>Buscar ingresso</Button>}
          {info && !info.found && <p className="rounded-lg bg-[rgba(239,68,68,0.1)] p-3 text-center font-semibold text-[var(--color-error)]">Ingresso não encontrado.</p>}
          {info?.found && (
            <div className="grid gap-1 rounded-xl border border-[var(--color-border-card)] p-3">
              <p className="flex items-center justify-between font-semibold">{info.kind === 'day_use' ? 'Day Use' : 'Estacionamento'} · venda nº {info.sale_number}
                {info.status === 'valido' ? <Chip tone="ok">Válido</Chip> : info.status === 'usado' ? <Chip tone="muted">Usado</Chip> : <Chip tone="bad">Cancelado</Chip>}</p>
              <p className="text-xs text-[var(--color-text-secondary)]">Vale em <b>{fmtD(info.visit_date)}</b>{info.customer_name ? ` · ${info.customer_name}` : ''}</p>
              {(info.events ?? []).map((e, i) => <p key={i} className="text-[11px] text-[var(--color-text-muted)]">Remarcado de {fmtD(e.from)} para {fmtD(e.to)} · {e.reason}</p>)}
            </div>
          )}
          {can && (
            <>
              <label className={lbl}>Nova data<input type="date" className={field} value={date} min={todayAcre()} max={maxDate} onChange={(e) => setDate(e.target.value || todayAcre())} /></label>
              <label className={lbl}>Motivo<input className={field} maxLength={300} placeholder="Ex.: choveu no dia / cliente não pôde vir" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <Button loading={busy} disabled={reason.trim().length < 5 || date === info?.visit_date} onClick={() => sup.run('remarcar', 'Trocar a data do ingresso', go)}>
                <CalendarClock className="h-4 w-4" />Remarcar para {fmtD(date)}</Button>
            </>
          )}
        </div>
      )}
      {sup.node}
    </Dialog>
  );
}

// ---------------------------------------------------------------- entrada liberada na mão
const ENTRY_KINDS: Array<[string, string]> = [['problema_ingresso', 'Problema no ingresso / QR'], ['socio', 'Sócio sem acesso na catraca'], ['cortesia', 'Cortesia / convidado'], ['outro', 'Outro']];
export function ManualEntryDialog({ point, onClose }: { point: Point; onClose: () => void }) {
  const [people, setPeople] = useState(1);
  const [kind, setKind] = useState('problema_ingresso');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ capacity: number | null; used: number } | null>(null);
  const sup = useSupervised();
  const go = async (token: string | null) => {
    setBusy(true);
    try {
      setDone(await rpc<{ capacity: number | null; used: number }>('pdv_manual_entry', { p_people: people, p_kind: kind, p_reason: reason, p_auth: token, p_point: point.id }));
      toast.success(`Entrada de ${people} pessoa${people > 1 ? 's' : ''} registrada. Libere a catraca pelo botão.`);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Liberar entrada" description="Quando alguém precisa entrar sem passar o QR/rosto. Fica registrado com o motivo e conta na lotação do dia.">
      {done ? (
        <div className="grid gap-3 text-sm">
          <p className="rounded-xl bg-[rgba(34,197,94,0.14)] p-4 text-center text-lg font-bold text-[var(--color-success)]">Registrado · libere {people} na catraca</p>
          {done.capacity != null && <p className="text-center text-xs text-[var(--color-text-secondary)]">Lotação de hoje: {done.used} de {done.capacity}</p>}
          <Button onClick={onClose}>Pronto</Button>
        </div>
      ) : (
        <div className="grid gap-3 text-sm">
          <div className={lbl}>Quantas pessoas
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setPeople((n) => Math.max(1, n - 1))} aria-label="Menos">−</Button>
              <span className="w-12 text-center text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">{people}</span>
              <Button variant="outline" onClick={() => setPeople((n) => Math.min(50, n + 1))} aria-label="Mais">+</Button>
            </div>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {ENTRY_KINDS.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
                className={`rounded-lg border px-3 py-2 text-left text-sm font-medium ${kind === k ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' : 'border-[var(--color-border-card)]'}`}>{l}</button>
            ))}
          </div>
          <label className={lbl}>Motivo (quem é e o que aconteceu)<input className={field} maxLength={300} placeholder="Ex.: QR da família Silva não leu, venda nº 120" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <Button loading={busy} disabled={reason.trim().length < 5} onClick={() => sup.run('entrada', `Liberar ${people} pessoa${people > 1 ? 's' : ''}`, go)}><DoorOpen className="h-4 w-4" />Liberar {people} pessoa{people > 1 ? 's' : ''}</Button>
        </div>
      )}
      {sup.node}
    </Dialog>
  );
}

// ---------------------------------------------------------------- Vendas e caixas: devoluções e liberações do dia
interface RefundRow { id: string; card_id: string; amount_cents: number; method: 'dinheiro' | 'pix'; pix_key: string | null; customer_name: string | null; reason: string; created_at: string; paid_at: string | null }
interface EntryRow { id: string; people: number; kind: string; reason: string; created_at: string; created_by: string; authorized_by: string | null }
export function RefundsEntriesPanel({ day, canManage, opName }: { day: string; canManage: boolean; opName: (id: string | null | undefined) => string }) {
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [pending, setPending] = useState<RefundRow[]>([]);
  const [entries, setEntries] = useState<EntryRow[]>([]);
  const load = useCallback(async () => {
    const from = new Date(`${day}T05:00:00Z`).toISOString(), to = new Date(Date.parse(`${day}T05:00:00Z`) + 86400e3).toISOString();
    const sb = db();
    const [r, p, e] = await Promise.all([
      sb.from('pdv_card_refunds').select('*').gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }),
      sb.from('pdv_card_refunds').select('*').eq('method', 'pix').is('paid_at', null).order('created_at'),
      sb.from('pdv_manual_entries').select('*').eq('day', day).order('created_at', { ascending: false }),
    ]);
    setRefunds((r.data ?? []) as RefundRow[]); setPending((p.data ?? []) as RefundRow[]); setEntries((e.data ?? []) as EntryRow[]);
  }, [day]);
  useEffect(() => { void load(); }, [load]);
  const paid = async (id: string) => { try { await rpc('pdv_card_refund_paid', { p_id: id }); toast.success('Marcado como pago.'); void load(); } catch (e) { toast.error(errMsg(e)); } };
  const kindLabel = Object.fromEntries(ENTRY_KINDS);
  if (!refunds.length && !pending.length && !entries.length) return null;
  return (
    <Panel icon={RotateCcw} title="Devoluções e entradas liberadas" desc="Saldo devolvido do cartão e entradas liberadas na mão, com quem autorizou.">
      <div className="grid gap-4 text-sm lg:grid-cols-2">
        <div className="grid content-start gap-2">
          {pending.length > 0 && (
            <div className="grid gap-1.5 rounded-xl border border-[#f59e0b]/60 bg-[rgba(245,158,11,0.08)] p-3">
              <p className="font-semibold">Devoluções por Pix a pagar ({pending.length})</p>
              {pending.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1"><b>{brl(r.amount_cents)}</b> · {r.customer_name ?? 'cliente'} · chave <span className="font-mono">{r.pix_key}</span> · {fmtD(r.created_at)}</span>
                  {canManage && <Button size="sm" variant="outline" onClick={() => void paid(r.id)}><Check className="h-3.5 w-3.5" />Pago</Button>}
                </div>
              ))}
            </div>
          )}
          <p className="text-xs font-semibold text-[var(--color-text-secondary)]">Devoluções de saldo no dia</p>
          {refunds.length ? refunds.map((r) => (
            <p key={r.id} className="flex items-center justify-between gap-2 text-xs"><span className="min-w-0 truncate">{fmtT(r.created_at)} · {r.method === 'pix' ? 'Pix' : 'Dinheiro'} · {r.reason}</span><b className="tabular-nums">{brl(r.amount_cents)}</b></p>
          )) : <p className="text-xs text-[var(--color-text-muted)]">Nenhuma.</p>}
        </div>
        <div className="grid content-start gap-2">
          <p className="text-xs font-semibold text-[var(--color-text-secondary)]">Entradas liberadas na mão ({entries.reduce((a, e) => a + e.people, 0)} pessoas)</p>
          {entries.length ? entries.map((e) => (
            <p key={e.id} className="text-xs"><span className="tabular-nums">{fmtT(e.created_at)}</span> · <b>{e.people}</b> · {kindLabel[e.kind] ?? e.kind} · {e.reason}
              <span className="text-[var(--color-text-muted)]"> · por {opName(e.created_by)}{e.authorized_by && e.authorized_by !== e.created_by ? `, autorizado por ${opName(e.authorized_by)}` : ''}</span></p>
          )) : <p className="text-xs text-[var(--color-text-muted)]">Nenhuma.</p>}
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- pedidos do quiosque
interface Order { sale_id: string; number: number; created_at: string; customer_name: string | null; from_totem: boolean; delivered_at: string | null;
  items: Array<{ description: string; qty: number; weight_g: number | null }> }
const ORDER_POINT_KEY = 'megacrm_pdv_orders_point';
export function OrdersTab({ points }: { points: Point[] }) {
  const perms = usePermission();
  const kiosks = points.filter((p) => p.is_active && p.kind === 'quiosque');
  const [pointId, setPointId] = useState(() => { try { return localStorage.getItem(ORDER_POINT_KEY) ?? ''; } catch { return ''; } });
  const point = kiosks.find((p) => p.id === pointId) ?? kiosks[0] ?? null;
  const [showDone, setShowDone] = useState(false);
  const [data, setData] = useState<{ kds_counter: boolean; orders: Order[] } | null>(null);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    if (!point) return;
    try { setData(await rpc<{ kds_counter: boolean; orders: Order[] }>('pdv_orders', { p_point: point.id, p_delivered: showDone })); } catch (e) { toast.error(errMsg(e)); }
  }, [point?.id, showDone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); void load(); const t = window.setInterval(() => { void load(); setNow(Date.now()); }, 5000); return () => window.clearInterval(t); }, [load]);
  useEffect(() => { try { if (point) localStorage.setItem(ORDER_POINT_KEY, point.id); } catch { /* ok */ } }, [point?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const deliver = async (o: Order, undo = false) => {
    if (!point) return;
    setData((d) => d && { ...d, orders: d.orders.filter((x) => x.sale_id !== o.sale_id) });
    try { await rpc('pdv_order_deliver', { p_sale: o.sale_id, p_point: point.id, p_undo: undo }); } catch (e) { toast.error(errMsg(e)); void load(); }
  };
  const setCounter = async (on: boolean) => {
    if (!point) return;
    try { await rpc('pdv_point_kds_set', { p_point: point.id, p_on: on }); void load(); } catch (e) { toast.error(errMsg(e)); }
  };
  if (!kiosks.length) return <p className="py-10 text-center text-sm text-[var(--color-text-muted)]">Nenhum quiosque ativo.</p>;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {kiosks.map((p) => (
          <button key={p.id} type="button" onClick={() => setPointId(p.id)}
            className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium ${point?.id === p.id ? 'border-[var(--accent-fill)] bg-[var(--accent-fill)] text-white' : 'border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-secondary)]'}`}>
            <Store className="h-4 w-4" />{p.name}</button>
        ))}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {perms.can('pdv.manage') && data && (
            <label className="inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-card)] px-3 py-1.5 text-xs font-medium">
              <input type="checkbox" checked={data.kds_counter} onChange={(e) => void setCounter(e.target.checked)} />Incluir as vendas do balcão deste quiosque</label>
          )}
          <Button size="sm" variant={showDone ? 'default' : 'outline'} onClick={() => setShowDone((v) => !v)}><CheckCheck className="h-4 w-4" />{showDone ? 'Ver a preparar' : 'Ver entregues'}</Button>
          <Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        </span>
      </div>
      <p className="text-xs text-[var(--color-text-secondary)]">{data?.kds_counter ? 'Pedidos do totem para retirar aqui e as vendas do balcão.' : 'Pedidos feitos no totem para retirar neste quiosque.'} Atualiza sozinho a cada 5 segundos.</p>
      {!data ? <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-[var(--accent-primary)]" /> : !data.orders.length ? (
        <p className="rounded-[var(--radius-card)] border border-dashed border-[var(--color-border-card)] py-16 text-center text-sm text-[var(--color-text-muted)]">{showDone ? 'Nenhum pedido entregue nas últimas horas.' : 'Nenhum pedido esperando. 🎉'}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {data.orders.map((o) => {
            const min = Math.floor((now - Date.parse(o.created_at)) / 60000);
            const tone = showDone ? 'border-[var(--color-border-card)]' : min >= 15 ? 'border-[#dc2626]' : min >= 8 ? 'border-[#f59e0b]' : 'border-[var(--color-border-card)]';
            return (
              <li key={o.sale_id} className={`flex flex-col gap-2 rounded-2xl border-2 bg-[var(--color-surface)] p-4 ${tone}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-3xl font-black tabular-nums leading-none">Nº {o.number}</p>
                  <span className="text-right text-xs text-[var(--color-text-secondary)]">{fmtT(o.created_at)}<br />{showDone ? `entregue ${o.delivered_at ? fmtT(o.delivered_at) : ''}` : <b className={min >= 15 ? 'text-[var(--color-error)]' : ''}>{min} min</b>}</span>
                </div>
                <p className="text-xs text-[var(--color-text-muted)]">{o.from_totem ? 'Totem' : 'Balcão'}{o.customer_name ? ` · ${o.customer_name}` : ''}</p>
                <ul className="grid flex-1 gap-1 text-base">
                  {o.items.map((it, i) => <li key={i}><b className="tabular-nums">{it.weight_g ? kg(it.weight_g) : `${it.qty}×`}</b> {it.description}</li>)}
                </ul>
                {showDone
                  ? <Button variant="outline" onClick={() => void deliver(o, true)}><Undo2 className="h-4 w-4" />Voltar para a preparar</Button>
                  : <button type="button" onClick={() => void deliver(o)} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#16a34a] text-base font-bold text-white hover:bg-[#15803d]"><Check className="h-5 w-5" />Entregue</button>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
