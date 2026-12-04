// Detalhe de uma venda do PDV (itens, pagamentos, ingressos) com Reimprimir e Cancelar. Usado em Vendas e caixas e no histórico do
// caixa (04/12/2026). Cancelar: quem gerencia o PDV cancela direto; com "Operador cancela com o PIN do supervisor" ligado, quem só vende
// escolhe o supervisor e ele digita o PIN (pdv_sale_cancel_pin — o banco confere o hash; 5 erros travam 15 min).
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Ban, Loader2, Printer, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { brl, db, fmtD, fmtT, METHOD_LABEL, rpc, type PayMethod, type Sale } from './pdvApi';
import { printCancel, printSale } from './receipts';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';

export function SaleDialog({ sale, canManage, pinEnabled = false, focusCancel, onClose, onChanged }: {
  sale: Sale; canManage: boolean; pinEnabled?: boolean; focusCancel?: boolean; onClose: () => void; onChanged: () => void;
}) {
  const [d, setD] = useState<{ items: Array<{ description: string; qty: number; total_cents: number; visit_date: string | null }>; pays: Array<{ method: PayMethod; amount_cents: number; change_cents: number; tef_nsu: string | null; tef_brand: string | null }>; tickets: Array<{ code: string; kind: string; visit_date: string; status: string }> } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sups, setSups] = useState<Array<{ user_id: string; name: string }> | null>(null);
  const [sup, setSup] = useState('');
  const [pin, setPin] = useState('');
  const viaPin = !canManage && pinEnabled;
  useEffect(() => {
    void Promise.all([
      db().from('pdv_sale_items').select('description, qty, total_cents, visit_date').eq('sale_id', sale.id),
      db().from('pdv_payments').select('method, amount_cents, change_cents, tef_nsu, tef_brand').eq('sale_id', sale.id),
      db().from('pdv_tickets').select('code, kind, visit_date, status').eq('sale_id', sale.id),
    ]).then(([i, p, t]) => setD({ items: (i.data ?? []) as never, pays: (p.data ?? []) as never, tickets: (t.data ?? []) as never }));
  }, [sale.id]);
  useEffect(() => {
    if (!viaPin || sale.status === 'cancelada') return;
    void rpc<Array<{ user_id: string; name: string }>>('pdv_supervisors', {}).then((r) => { setSups(r ?? []); if (r?.length === 1) setSup(r[0].user_id); }).catch(() => setSups([]));
  }, [viaPin, sale.status]);
  const done = () => {
    toast.success('Venda cancelada. Devolva o dinheiro/estorne o cartão de crédito se for o caso.');
    void printCancel(sale.id).catch((e) => toast.error((e as Error).message));
    onChanged();
  };
  const cancel = async () => {
    if (!window.confirm(`Cancelar a venda nº ${sale.number}? Ingressos não usados deixam de valer e o cartão é estornado.`)) return;
    setBusy(true);
    try {
      if (viaPin) {
        const r = await rpc<{ ok: boolean; error?: string }>('pdv_sale_cancel_pin', { p_sale: sale.id, p_reason: reason, p_supervisor: sup, p_pin: pin });
        setPin('');
        if (!r?.ok) { toast.error(r?.error ?? 'Não autorizado.'); return; }
      } else await rpc('pdv_sale_cancel', { p_sale: sale.id, p_reason: reason });
      done();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const canCancel = canManage || pinEnabled;
  const ready = reason.trim().length >= 5 && (!viaPin || (!!sup && pin.length >= 4));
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
            : canCancel ? (
              <div className="grid gap-2 rounded-xl border border-[var(--color-border-card)] p-3">
                <input className={field} placeholder="Motivo do cancelamento" autoFocus={focusCancel} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                {viaPin && (
                  <div className="grid gap-2 rounded-lg bg-[var(--color-surface-hover)] p-2.5">
                    <p className="flex items-center gap-1.5 text-xs font-semibold"><ShieldCheck className="h-4 w-4 text-[var(--accent-primary)]" />Autorização do supervisor</p>
                    {sups === null ? <Loader2 className="h-4 w-4 animate-spin" /> : !sups.length
                      ? <p className="text-xs text-[var(--color-error)]">Nenhum supervisor com PIN cadastrado. O supervisor cadastra em PDV → Configurações → Cancelamento.</p>
                      : (
                        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px]">
                          <select className={field} value={sup} onChange={(e) => setSup(e.target.value)} aria-label="Supervisor">
                            <option value="">Supervisor…</option>
                            {sups.map((s) => <option key={s.user_id} value={s.user_id}>{s.name}</option>)}
                          </select>
                          <input type="password" inputMode="numeric" autoComplete="off" aria-label="PIN do supervisor" placeholder="PIN" className={`${field} font-mono tracking-[0.3em]`}
                            value={pin} maxLength={8} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && ready && !busy) void cancel(); }} />
                        </div>
                      )}
                  </div>
                )}
                <Button variant="destructive" loading={busy} disabled={!ready} onClick={() => void cancel()}><Ban className="h-4 w-4" />Cancelar venda</Button>
                <p className="text-xs text-[var(--color-text-muted)]">Só no caixa ainda aberto. TEF/maquininha: faça o estorno no pinpad/maquininha.</p>
              </div>
            ) : <p className="text-xs text-[var(--color-text-muted)]">Para cancelar, chame o supervisor do caixa.</p>}
        </div>
      )}
    </Dialog>
  );
}
