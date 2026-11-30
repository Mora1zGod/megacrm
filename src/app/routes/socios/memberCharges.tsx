// Cobrança das parcelas do sócio pelo ASAAS (30/11/2026): Pix ou boleto por parcela, baixa automática pelo webhook.
// Emitir/cancelar = Edge Function soc-cobranca (socios.finance). A tela só lê soc_charges (socios.view).
// Enviar ao sócio = link wa.me com o texto pronto (nunca envia sozinho).
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Ban, Copy, ExternalLink, Loader2, MessageCircle, QrCode, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { brl, copyText, fmtDate, type Installment, type Member } from './sociosShared';

export interface SocCharge {
  id: string; installment_id: string; billing_type: 'PIX' | 'BOLETO'; status: 'pending' | 'open' | 'paid' | 'canceled' | 'failed' | 'refunded' | 'expired';
  value_cents: number; due_date: string; invoice_url: string | null; bank_slip_url: string | null; pix_payload: string | null;
  paid_at: string | null; error_message: string | null; created_at: string;
}
const CHARGE_COLS = 'id, installment_id, billing_type, status, value_cents, due_date, invoice_url, bank_slip_url, pix_payload, paid_at, error_message, created_at';
const STATUS: Record<SocCharge['status'], string> = { pending: 'gerando…', open: 'em aberto', paid: 'paga no ASAAS', canceled: 'cancelada', failed: 'falhou', refunded: 'estornada', expired: 'vencida' };

export function useMemberCharges(memberId: string) {
  const [charges, setCharges] = useState<SocCharge[]>([]);
  const [missing, setMissing] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await getSupabase().from('soc_charges').select(CHARGE_COLS).eq('member_id', memberId).order('created_at', { ascending: false });
    if (error) { setMissing(/soc_charges|schema cache|does not exist/i.test(error.message)); return; }
    setMissing(false); setCharges((data ?? []) as SocCharge[]);
  }, [memberId]);
  useEffect(() => { void load(); }, [load]);
  return { charges, missing, reload: load };
}

async function callCharge(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string } & Partial<SocCharge>> {
  const { data, error } = await getSupabase().functions.invoke('soc-cobranca', { body });
  if (error) {
    let msg = 'Não foi possível falar com o servidor.';
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* sem corpo */ }
    return { ok: false, error: msg };
  }
  return data as { ok: boolean; error?: string };
}

function whatsText(m: Member, i: Installment, c: SocCharge): string {
  const parc = i.number === 0 ? 'a entrada' : `a parcela ${i.number}`;
  const link = c.invoice_url ?? c.bank_slip_url ?? '';
  return `Olá, ${m.holder_name.split(' ')[0]}! Segue ${parc} do seu título AMAI PARK${m.titulo ? ` nº ${m.titulo}` : ''}, no valor de ${brl(c.value_cents)}, `
    + `com vencimento em ${fmtDate(c.due_date)}.${c.pix_payload ? `\n\nPix copia e cola:\n${c.pix_payload}` : ''}${link ? `\n\nLink para pagar: ${link}` : ''}\n\nQualquer dúvida, é só responder aqui.`;
}

// botões da linha da parcela
export function InstallmentCharge({ member, inst, charges, canFinance, onChanged }: {
  member: Member; inst: Installment; charges: SocCharge[]; canFinance: boolean; onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const mine = charges.filter((c) => c.installment_id === inst.id);
  const open = mine.find((c) => c.status === 'open' || c.status === 'pending');
  const last = mine[0];
  async function create(type: 'PIX' | 'BOLETO') {
    setBusy(type);
    const r = await callCharge({ action: 'create', installment_id: inst.id, billing_type: type });
    setBusy(null);
    if (!r.ok) { toast.error('Cobrança não gerada', { description: r.error }); return; }
    toast.success(type === 'PIX' ? 'Pix gerado' : 'Boleto gerado', { description: 'Quando o sócio pagar, a parcela é baixada sozinha.' });
    onChanged();
  }
  async function cancel(c: SocCharge) {
    setBusy('cancel');
    const r = await callCharge({ action: 'cancel', charge_id: c.id });
    setBusy(null);
    if (!r.ok) { toast.error('Não foi possível cancelar', { description: r.error }); return; }
    toast.success('Cobrança cancelada no ASAAS');
    onChanged();
  }
  const phone = (member.holder_phone ?? '').replace(/\D/g, '');
  const wa = (c: SocCharge) => `https://wa.me/${phone.startsWith('55') ? phone : `55${phone}`}?text=${encodeURIComponent(whatsText(member, inst, c))}`;

  if (open) {
    return (
      <span className="flex w-full flex-wrap items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--color-accent-subtle)] px-2 py-1.5 text-xs text-[var(--color-text-secondary)]">
        <Receipt className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
        <b className="text-[var(--color-text-primary)]">{open.billing_type === 'PIX' ? 'Pix' : 'Boleto'} {STATUS[open.status]}</b> · vence {fmtDate(open.due_date)}
        <span className="ml-auto flex flex-wrap gap-1">
          {open.pix_payload && <Button size="sm" variant="outline" onClick={() => void copyText(open.pix_payload!, 'Pix copia e cola copiado')}><QrCode className="h-3.5 w-3.5" /> Copiar Pix</Button>}
          {(open.invoice_url || open.bank_slip_url) && <Button size="sm" variant="outline" onClick={() => void copyText((open.invoice_url ?? open.bank_slip_url)!, 'Link da cobrança copiado')}><Copy className="h-3.5 w-3.5" /> Copiar link</Button>}
          {open.invoice_url && <a href={open.invoice_url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-2.5 font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><ExternalLink className="h-3.5 w-3.5" /> Abrir</a>}
          {phone.length >= 10 && <a href={wa(open)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-2.5 font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]" title="Abre o WhatsApp com a mensagem pronta — você confere e envia"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a>}
          {canFinance && <Button size="sm" variant="ghost" disabled={busy === 'cancel'} onClick={() => void cancel(open)}>{busy === 'cancel' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />} Cancelar</Button>}
        </span>
      </span>
    );
  }
  if (inst.status !== 'aberta') {
    return last?.status === 'paid' ? <span className="text-xs text-[var(--color-success)]">Paga pelo ASAAS ({last.billing_type === 'PIX' ? 'Pix' : 'boleto'}{last.paid_at ? ` em ${fmtDate(last.paid_at)}` : ''})</span> : null;
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      {last && ['failed', 'refunded', 'canceled'].includes(last.status) && <span className="text-xs text-[var(--color-text-muted)]" title={last.error_message ?? undefined}>Última cobrança {STATUS[last.status]}</span>}
      {canFinance && <>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void create('PIX')}>{busy === 'PIX' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <QrCode className="h-3.5 w-3.5" />} Pix</Button>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void create('BOLETO')}>{busy === 'BOLETO' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Receipt className="h-3.5 w-3.5" />} Boleto</Button>
      </>}
    </span>
  );
}
