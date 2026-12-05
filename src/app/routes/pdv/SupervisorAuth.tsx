// Autorização do supervisor (05/12/2026, pedido do Gabriel): para cancelar venda ou dar desconto, quem só vende chama o supervisor,
// que ENCOSTA O CARTÃO RFID dele no leitor (o leitor "digita" o código + Enter num campo escondido — o código nunca aparece na tela)
// ou, sem o cartão, escolhe o nome e digita o PIN. O banco confere e devolve um vale de uso único (pdv_sup_authorize).
import { useEffect, useRef, useState } from 'react';
import { KeyRound, Loader2, Nfc, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { brl, rpc } from './pdvApi';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
type Result = { ok: boolean; token?: string; supervisor?: string; error?: string };
export type SupAction = 'cancelar' | 'desconto' | 'fechamento' | 'devolucao' | 'remarcar' | 'entrada';
const WHAT: Record<Exclude<SupAction, 'desconto'>, string> = { cancelar: 'cancelar a venda', fechamento: 'fechar o caixa', devolucao: 'devolver o saldo do cartão', remarcar: 'trocar a data do ingresso', entrada: 'liberar a entrada' };

export function SupervisorAuth({ action, amountCents, title, onAuthorized, onClose }: {
  action: SupAction; amountCents?: number | null; title?: string;
  onAuthorized: (token: string, supervisor: string) => void; onClose: () => void;
}) {
  const [mode, setMode] = useState<'cartao' | 'pin'>('cartao');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sups, setSups] = useState<Array<{ user_id: string; name: string }> | null>(null);
  const [sup, setSup] = useState('');
  const [pin, setPin] = useState('');
  const cardRef = useRef<HTMLInputElement>(null);
  const buf = useRef('');
  const timer = useRef<number | null>(null);

  const send = async (p: { card?: string; supervisor?: string; pin?: string }) => {
    setBusy(true); setErr(null);
    try {
      const r = await rpc<Result>('pdv_sup_authorize', { p_action: action, p_amount: amountCents ?? null, p_supervisor: p.supervisor ?? null, p_pin: p.pin ?? null, p_card: p.card ?? null });
      if (r?.ok && r.token) { onAuthorized(r.token, r.supervisor ?? 'supervisor'); return; }
      setErr(r?.error ?? 'Não autorizado.');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); setPin(''); }
  };
  // leitor RFID = teclado: junta o que chega no campo escondido e manda no Enter (ou quando para de chegar)
  const flush = () => {
    const code = buf.current.trim(); buf.current = '';
    if (cardRef.current) cardRef.current.value = '';
    if (code.length >= 4) void send({ card: code });
  };
  useEffect(() => {
    if (mode !== 'cartao') return;
    const f = () => cardRef.current?.focus();
    f(); const t = window.setInterval(() => { if (document.activeElement !== cardRef.current && !busy) f(); }, 400);
    return () => window.clearInterval(t);
  }, [mode, busy]);
  useEffect(() => {
    if (mode !== 'pin' || sups) return;
    void rpc<Array<{ user_id: string; name: string }>>('pdv_supervisors', {}).then((r) => { setSups(r ?? []); if (r?.length === 1) setSup(r[0].user_id); }).catch(() => setSups([]));
  }, [mode, sups]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const what = action === 'desconto' ? `dar ${amountCents ? brl(amountCents) : 'o'} de desconto` : `${WHAT[action]}${action === 'devolucao' && amountCents ? ` (${brl(amountCents)})` : ''}`;
  return (
    <Dialog open onClose={onClose} title={title ?? 'Autorização do supervisor'} description={`Para ${what}, chame o supervisor.`} widthClass="max-w-md">
      <div className="grid gap-3 text-sm">
        <div role="tablist" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--color-surface-hover)] p-1">
          {([['cartao', 'Cartão do supervisor', Nfc], ['pin', 'PIN', KeyRound]] as const).map(([k, l, I]) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => { setMode(k); setErr(null); }}
              className={`flex items-center justify-center gap-2 rounded-lg py-2 font-semibold ${mode === k ? 'bg-[var(--color-surface)] text-[var(--accent-primary)] shadow-sm' : 'text-[var(--color-text-secondary)]'}`}><I className="h-4 w-4" />{l}</button>
          ))}
        </div>
        {mode === 'cartao' ? (
          <div onClick={() => cardRef.current?.focus()} className="relative grid cursor-pointer place-items-center gap-2 rounded-2xl border-2 border-dashed border-[var(--accent-primary)]/50 bg-[var(--color-accent-subtle)] px-4 py-7 text-center">
            {busy ? <Loader2 className="h-12 w-12 animate-spin text-[var(--accent-primary)]" /> : <Nfc className="h-12 w-12 text-[var(--accent-primary)]" />}
            <span className="text-base font-bold text-[var(--color-text-primary)]">{busy ? 'Conferindo…' : 'Encoste o cartão do supervisor no leitor'}</span>
            <span className="text-xs text-[var(--color-text-secondary)]">O código do cartão não aparece na tela.</span>
            {/* campo escondido que recebe o que o leitor "digita" — o valor nunca é mostrado */}
            <input ref={cardRef} type="password" aria-label="Cartão do supervisor" autoComplete="off" spellCheck={false}
              className="pointer-events-none absolute h-px w-px opacity-0" disabled={busy}
              onChange={(e) => { buf.current = e.target.value; if (timer.current) window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 250); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (timer.current) window.clearTimeout(timer.current); flush(); } }} />
          </div>
        ) : (
          <div className="grid gap-2">
            {sups === null ? <Loader2 className="h-5 w-5 animate-spin" /> : !sups.length
              ? <p className="text-xs text-[var(--color-error)]">Nenhum supervisor com PIN cadastrado (PDV → Configurações → Autorização do supervisor).</p>
              : (
                <>
                  <select className={field} value={sup} onChange={(e) => setSup(e.target.value)} aria-label="Supervisor">
                    <option value="">Supervisor…</option>{sups.map((s) => <option key={s.user_id} value={s.user_id}>{s.name}</option>)}
                  </select>
                  <input type="password" inputMode="numeric" autoComplete="off" aria-label="PIN do supervisor" placeholder="PIN" className={`${field} font-mono tracking-[0.3em]`}
                    value={pin} maxLength={8} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && sup && pin.length >= 4 && !busy) void send({ supervisor: sup, pin }); }} />
                  <Button loading={busy} disabled={!sup || pin.length < 4} onClick={() => void send({ supervisor: sup, pin })}><ShieldCheck className="h-4 w-4" />Autorizar</Button>
                </>
              )}
          </div>
        )}
        {err && <p role="alert" className="rounded-lg bg-[rgba(239,68,68,0.1)] px-3 py-2 text-sm font-semibold text-[var(--color-error)]">{err}</p>}
        <Button variant="outline" onClick={onClose}>Voltar</Button>
      </div>
    </Dialog>
  );
}
