// Pedidos: filtros (período, situação, plano, lote, forma de pagamento), busca, detalhe com linha do tempo e conciliação,
// conferência segura no gateway (site-admin reconcile: só baixa se o ASAAS/Getnet confirmar) e exportação (site.manage).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Copy, Download, ExternalLink, Loader2, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { boxCls } from '../../socios/sociosShared';
import { brl, ORDER_STATUS, type SiteOrder } from '../siteApi';
import { fmtDT } from './cms';
import { btn, F, fieldCls, Pill } from './ui';

type Order = SiteOrder & {
  id: string; holder_cpf: string; holder_email: string; holder_phone: string; member_id: string | null; error_message: string | null;
  last_event: string | null; asaas_payment_id: string | null; getnet_payment_id: string | null; getnet_intent_at: string | null; updated_at: string;
  accepted_docs: Record<string, unknown> | null; paid_cents?: number | null; card_installments?: number | null;
};
const COLS = 'id, code, status, plan_name, people, amount_cents, list_cents, lote, payment_method, holder_name, holder_cpf, holder_email, holder_phone, created_at, due_date, paid_at, paid_cents, member_id, error_message, last_event, asaas_payment_id, getnet_payment_id, getnet_intent_at, card_installments, updated_at, accepted_docs';
const REFUND = /REFUND|CHARGEBACK/;
const maskCpf = (c: string) => `***.***.${c.slice(6, 9)}-${c.slice(9)}`;
type Period = 'hoje' | '7' | '30' | '90' | 'tudo';

function statusOf(o: Order) {
  if (o.status === 'pago' && o.last_event && REFUND.test(o.last_event)) return { label: 'Estornado / contestado', tone: 'bad' as const };
  const t = { pago: 'ok', aguardando_pagamento: 'warn', cancelado: 'off', expirado: 'off', falhou: 'bad' } as const;
  return { label: ORDER_STATUS[o.status].label, tone: t[o.status] };
}

export function OrdersTab({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Order[] | null>(null);
  const [period, setPeriod] = useState<Period>('30');
  const [status, setStatus] = useState('todos');
  const [plan, setPlan] = useState('todos');
  const [lote, setLote] = useState('todos');
  const [method, setMethod] = useState('todos');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Order | null>(null);
  const load = useCallback(async () => {
    let qb = getSupabase().from('site_orders').select(COLS).order('created_at', { ascending: false }).limit(1000);
    if (period !== 'tudo') {
      const since = period === 'hoje' ? new Date(new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10) + 'T05:00:00Z') : new Date(Date.now() - Number(period) * 86400_000);
      qb = qb.gte('created_at', since.toISOString());
    }
    const { data, error } = await qb;
    if (error) { toast.error(`Não foi possível carregar os pedidos: ${error.message}`); setRows([]); return; }
    setRows((data ?? []) as Order[]);
  }, [period]);
  useEffect(() => { void load(); }, [load]);
  const plans = useMemo(() => [...new Set((rows ?? []).map((o) => o.plan_name))].sort(), [rows]);
  const lotes = useMemo(() => [...new Set((rows ?? []).map((o) => o.lote).filter((x) => x != null))].sort(), [rows]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase(); const dg = t.replace(/\D/g, '');
    return (rows ?? []).filter((o) =>
      (status === 'todos' || (status === 'estornado' ? !!(o.last_event && REFUND.test(o.last_event)) : o.status === status))
      && (plan === 'todos' || o.plan_name === plan) && (lote === 'todos' || String(o.lote) === lote)
      && (method === 'todos' || (o.payment_method ?? 'pix') === method)
      && (!t || o.code.toLowerCase().includes(t) || o.holder_name.toLowerCase().includes(t) || o.holder_email.toLowerCase().includes(t) || (dg.length >= 3 && (o.holder_cpf.includes(dg) || o.holder_phone.includes(dg)))));
  }, [rows, q, status, plan, lote, method]);
  const paid = shown.filter((o) => o.status === 'pago');
  const exportCsv = () => {
    const head = ['Pedido', 'Criado em', 'Situação', 'Plano', 'Pessoas', 'Lote', 'Forma', 'Valor tabela', 'Valor cobrado', 'Pago em', 'Titular', 'CPF', 'E-mail', 'Celular', 'Último evento'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = shown.map((o) => [o.code, fmtDT(o.created_at), statusOf(o).label, o.plan_name, o.people, o.lote ?? '', o.payment_method === 'card' ? 'Cartão' : 'Pix',
      ((o.list_cents ?? o.amount_cents) / 100).toFixed(2).replace('.', ','), (o.amount_cents / 100).toFixed(2).replace('.', ','), fmtDT(o.paid_at), o.holder_name, o.holder_cpf, o.holder_email, o.holder_phone, o.last_event ?? ''].map(esc).join(';'));
    const blob = new Blob(['﻿' + [head.map(esc).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `pedidos-site-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className={`${boxCls} grid gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6`}>
        <F label="Período"><select className={fieldCls} value={period} onChange={(e) => setPeriod(e.target.value as Period)}><option value="hoje">Hoje</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option><option value="tudo">Tudo</option></select></F>
        <F label="Situação"><select className={fieldCls} value={status} onChange={(e) => setStatus(e.target.value)}><option value="todos">Todas</option>{Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}<option value="estornado">Estornado / contestado</option></select></F>
        <F label="Plano"><select className={fieldCls} value={plan} onChange={(e) => setPlan(e.target.value)}><option value="todos">Todos</option>{plans.map((p) => <option key={p}>{p}</option>)}</select></F>
        <F label="Lote"><select className={fieldCls} value={lote} onChange={(e) => setLote(e.target.value)}><option value="todos">Todos</option>{lotes.map((l) => <option key={String(l)} value={String(l)}>Lote {l}</option>)}</select></F>
        <F label="Forma"><select className={fieldCls} value={method} onChange={(e) => setMethod(e.target.value)}><option value="todos">Todas</option><option value="pix">Pix</option><option value="card">Cartão</option></select></F>
        <F label="Buscar"><span className="relative"><Search className="pointer-events-none absolute left-2.5 top-3 h-4 w-4 text-[var(--color-text-muted)]" /><input className={`${fieldCls} pl-8`} placeholder="Pedido, nome, CPF, e-mail" value={q} onChange={(e) => setQ(e.target.value)} /></span></F>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-[var(--color-text-secondary)]">{shown.length} pedido(s) · {paid.length} pago(s) · {brl(paid.reduce((a, o) => a + o.amount_cents, 0))}</span>
        <button type="button" className={`${btn} ml-auto`} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Atualizar</button>
        {canManage && <button type="button" className={btn} onClick={exportCsv} disabled={!shown.length}><Download className="h-4 w-4" /> Exportar CSV</button>}
      </div>
      {!rows ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--accent-primary)]" /></div> : !shown.length ? (
        <p className={`${boxCls} p-6 text-sm text-[var(--color-text-secondary)]`}>Nenhum pedido com esses filtros.</p>
      ) : (
        <div className={`${boxCls} overflow-x-auto`}>
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="border-b border-[var(--color-border-card)] text-left text-xs text-[var(--color-text-secondary)]">
              <th className="px-3 py-2.5">Pedido</th><th className="px-3 py-2.5">Titular</th><th className="px-3 py-2.5">Plano</th><th className="px-3 py-2.5">Forma</th><th className="px-3 py-2.5 text-right">Valor</th><th className="px-3 py-2.5">Situação</th><th className="px-3 py-2.5">Criado</th>
            </tr></thead>
            <tbody className="divide-y divide-[var(--color-border-soft)]">
              {shown.map((o) => {
                const st = statusOf(o);
                return (
                  <tr key={o.id} className="cursor-pointer hover:bg-[var(--color-surface-hover)]" onClick={() => setOpen(o)}>
                    <td className="px-3 py-2.5 font-mono text-xs font-semibold">{o.code}</td>
                    <td className="px-3 py-2.5"><span className="font-medium text-[var(--color-text-primary)]">{o.holder_name}</span><span className="block text-xs text-[var(--color-text-muted)]">CPF {maskCpf(o.holder_cpf)}</span></td>
                    <td className="px-3 py-2.5">{o.plan_name}<span className="block text-xs text-[var(--color-text-muted)]">{o.people} pessoa(s){o.lote != null ? ` · lote ${o.lote}` : ''}</span></td>
                    <td className="px-3 py-2.5">{o.payment_method === 'card' ? 'Cartão' : 'Pix'}</td>
                    <td className="px-3 py-2.5 text-right font-semibold">{brl(o.amount_cents)}</td>
                    <td className="px-3 py-2.5"><Pill tone={st.tone}>{st.label}</Pill>{o.error_message && <span className="mt-1 block max-w-[220px] truncate text-xs text-[var(--color-error)]" title={o.error_message}>{o.error_message}</span>}</td>
                    <td className="px-3 py-2.5 text-xs text-[var(--color-text-secondary)]">{fmtDT(o.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && <OrderDrawer o={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void load(); }} />}
    </div>
  );
}

function OrderDrawer({ o, canManage, onClose, onChanged }: { o: Order; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const st = statusOf(o);
  const slugUrl = `${window.location.origin}/site/amai/pedido/${o.code}`;
  const timeline = [
    { at: o.created_at, t: `Pedido criado (${o.payment_method === 'card' ? 'cartão' : 'Pix'}) e aceite registrado${o.accepted_docs?.contract_version ? ` — contrato ${String(o.accepted_docs.contract_version)}` : ''}` },
    o.asaas_payment_id && { at: o.created_at, t: `Cobrança Pix gerada no ASAAS (${o.asaas_payment_id})` },
    o.getnet_intent_at && { at: o.getnet_intent_at, t: 'Link de pagamento com cartão gerado na Getnet' },
    o.paid_at && { at: o.paid_at, t: `Pagamento confirmado${o.paid_cents != null ? ` — ${brl(o.paid_cents)}` : ''}${o.card_installments ? ` em ${o.card_installments}x` : ''}` },
    o.member_id && { at: o.paid_at ?? o.updated_at, t: 'Sócio criado em Sócios (aguardando documentos)' },
    o.last_event && { at: o.updated_at, t: `Último aviso do gateway: ${o.last_event}` },
    o.status === 'cancelado' && { at: o.updated_at, t: 'Pedido cancelado' },
    o.status === 'expirado' && { at: o.updated_at, t: 'Pedido vencido sem pagamento' },
  ].filter(Boolean) as Array<{ at: string; t: string }>;
  const reconcile = async () => {
    setBusy('rec');
    const { data, error } = await getSupabase().functions.invoke('site-admin', { body: { action: 'reconcile', order_id: o.id } });
    setBusy(null);
    let msg = data?.message ?? data?.error;
    if (!msg && error && 'context' in error) { try { msg = (await (error as { context: Response }).context.json())?.error; } catch { /* */ } }
    if (data?.ok) { toast[data.result === 'pago' ? 'success' : 'info'](msg); if (data.result === 'pago') onChanged(); } else toast.error(msg ?? 'Não foi possível conferir agora.');
  };
  const cancel = async () => {
    if (!window.confirm(`Cancelar o pedido ${o.code}? A cobrança não deve mais ser paga.`)) return;
    setBusy('cancel');
    const { data, error } = await getSupabase().from('site_orders').update({ status: 'cancelado' }).eq('id', o.id).eq('status', 'aguardando_pagamento').select('id');
    setBusy(null);
    if (error || !data?.length) { toast.error(error?.message ?? 'O pedido mudou de situação. Recarregue.'); return; }
    toast.success(`Pedido ${o.code} cancelado.`); onChanged();
  };
  const diverge = o.status === 'pago' && o.paid_cents != null && o.paid_cents !== o.amount_cents;
  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/40" role="dialog" aria-modal aria-label={`Pedido ${o.code}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-[var(--color-surface)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--color-border-card)] px-4 py-3">
          <p className="flex-1 font-mono text-base font-bold text-[var(--color-text-primary)]">{o.code}</p>
          <Pill tone={st.tone}>{st.label}</Pill>
          <button type="button" aria-label="Fechar" onClick={onClose} className="rounded p-1 hover:bg-[var(--color-surface-hover)]"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-col gap-4 p-4 text-sm">
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-[var(--color-text-secondary)]">Titular</dt><dd className="font-medium">{o.holder_name}</dd>
            <dt className="text-[var(--color-text-secondary)]">CPF</dt><dd>{maskCpf(o.holder_cpf)}</dd>
            <dt className="text-[var(--color-text-secondary)]">E-mail</dt><dd className="break-all">{o.holder_email}</dd>
            <dt className="text-[var(--color-text-secondary)]">Celular</dt><dd>{o.holder_phone}</dd>
            <dt className="text-[var(--color-text-secondary)]">Plano</dt><dd>{o.plan_name} · {o.people} pessoa(s){o.lote != null ? ` · lote ${o.lote}` : ''}</dd>
            <dt className="text-[var(--color-text-secondary)]">Tabela</dt><dd>{brl(o.list_cents ?? o.amount_cents)}</dd>
            <dt className="text-[var(--color-text-secondary)]">Cobrado</dt><dd className="font-semibold">{brl(o.amount_cents)} ({o.payment_method === 'card' ? 'cartão' : 'Pix'})</dd>
            {o.due_date && <><dt className="text-[var(--color-text-secondary)]">Vence</dt><dd>{o.due_date.split('-').reverse().join('/')}</dd></>}
          </dl>
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">Conciliação</p>
            <ul className="space-y-1 text-xs text-[var(--color-text-secondary)]">
              <li>ASAAS: {o.asaas_payment_id ?? '—'}</li>
              <li>Getnet: {o.getnet_payment_id ?? (o.getnet_intent_at ? 'link gerado, sem pagamento' : '—')}</li>
              <li>Valor recebido: {o.paid_cents != null ? brl(o.paid_cents) : '—'}{diverge && <span className="ml-1 font-semibold text-[var(--color-error)]">diferente do cobrado</span>}</li>
            </ul>
            {o.error_message && <p className="mt-2 rounded bg-[rgba(239,68,68,0.10)] px-2 py-1.5 text-xs text-[var(--color-error)]">{o.error_message}</p>}
          </div>
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">Linha do tempo</p>
            <ol className="relative ml-2 border-l border-[var(--color-border-card)] pl-4">
              {timeline.map((x, i) => <li key={i} className="mb-3"><span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-[var(--accent-fill)]" /><p className="text-xs text-[var(--color-text-muted)]">{fmtDT(x.at)}</p><p>{x.t}</p></li>)}
            </ol>
          </div>
          <div className="flex flex-wrap gap-2">
            {canManage && (o.status === 'aguardando_pagamento' || o.status === 'expirado') && (
              <button type="button" className={btn} disabled={!!busy} onClick={() => void reconcile()}>{busy === 'rec' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Conferir no {o.payment_method === 'card' ? 'Getnet' : 'ASAAS'}</button>
            )}
            {o.member_id && <Link to={`/socios/${o.member_id}`} className={btn}><ExternalLink className="h-4 w-4" /> Ver sócio</Link>}
            <button type="button" className={btn} onClick={() => { void navigator.clipboard.writeText(slugUrl); toast.success('Link do pedido copiado (o cliente confirma com o CPF).'); }}><Copy className="h-4 w-4" /> Link do pedido</button>
            {canManage && o.status === 'aguardando_pagamento' && <button type="button" className={`${btn} text-[var(--color-error)]`} disabled={!!busy} onClick={() => void cancel()}>Cancelar pedido</button>}
          </div>
          <p className="text-[11px] text-[var(--color-text-muted)]">“Conferir” pergunta ao gateway; só marca pago se ele confirmar o pagamento com o valor certo. Nunca baixa na mão.</p>
        </div>
      </aside>
    </div>
  );
}
