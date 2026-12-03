// Transferir o passaporte para OUTRA pessoa, com o MESMO número (03/12/2026).
// O sócio (nº, plano, vigência, parcelas) continua o mesmo; muda o titular. Tudo pela função soc_member_transfer (motivo obrigatório,
// titular anterior guardado em soc_transfers, dependentes antigos retirados, acesso ao portal zerado).
import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getSupabase } from '@/lib/supabase';
import { dbError, inputCls, labelCls, maskCpf } from './sociosShared';

const digits = (s: string) => s.replace(/\D/g, '');
const maskPhone = (v: string) => {
  const d = digits(v).slice(0, 11);
  return d.length <= 2 ? d : d.length <= 7 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

export function TransferDialog({ member, onClose, onDone }: {
  member: { id: string; holder_name: string; titulo: string | null };
  onClose: () => void; onDone: () => void;
}) {
  const [f, setF] = useState({ name: '', cpf: '', birth: '', phone: '', email: '', reason: '', override: false, welcome: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = f.name.trim().split(/\s+/).length >= 2 && digits(f.cpf).length === 11 && f.reason.trim().length >= 5;
  async function go() {
    setBusy(true); setErr(null);
    const { error } = await getSupabase().rpc('soc_member_transfer', {
      p_member: member.id,
      p: { name: f.name, cpf: digits(f.cpf), birth: f.birth || null, phone: digits(f.phone) || null, email: f.email.trim() || null, override: f.override },
      p_reason: f.reason.trim(),
    });
    if (error) { setBusy(false); setErr(dbError(error.message)); return; }
    toast.success(`Passaporte nº ${member.titulo ?? '—'} transferido para ${f.name.trim().toUpperCase()}`);
    if (f.welcome && (f.email.trim() || digits(f.phone))) {
      const { data } = await getSupabase().functions.invoke('site-admin', { body: { action: 'member_welcome', member_ids: [member.id] } });
      const r = (data?.results ?? [])[0] as { ok: boolean; to?: string; error?: string } | undefined;
      if (r?.ok) toast.success(`Boas-vindas enviadas para ${r.to}`); else toast.error('Boas-vindas não enviadas', { description: r?.error ?? data?.error });
    }
    setBusy(false);
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title={`Transferir passaporte nº ${member.titulo ?? '—'}`}>
      <p className="text-sm text-[var(--color-text-secondary)]">
        Sai: <b className="text-[var(--color-text-primary)]">{member.holder_name}</b>. O passaporte continua com o <b>mesmo número</b>, plano, vigência e
        parcelas; muda só o titular. Os dependentes atuais saem, o acesso ao portal é zerado (o novo titular faz o primeiro acesso) e tudo fica no histórico.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={`${labelCls} sm:col-span-2`}>Nome completo do novo titular
          <input className={`${inputCls} uppercase`} value={f.name} maxLength={120} autoFocus onChange={(e) => setF({ ...f, name: e.target.value.toUpperCase() })} /></label>
        <label className={labelCls}>CPF<input className={inputCls} inputMode="numeric" value={f.cpf} onChange={(e) => setF({ ...f, cpf: maskCpf(e.target.value) })} /></label>
        <label className={labelCls}>Nascimento<input className={inputCls} type="date" value={f.birth} onChange={(e) => setF({ ...f, birth: e.target.value })} /></label>
        <label className={labelCls}>Celular / WhatsApp<input className={inputCls} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: maskPhone(e.target.value) })} /></label>
        <label className={labelCls}>E-mail<input className={inputCls} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className={`${labelCls} sm:col-span-2`}>Motivo (obrigatório)
          <input className={inputCls} value={f.reason} maxLength={300} placeholder="Ex.: venda do passaporte, autorizada pelo titular" onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm text-[var(--color-text-secondary)]">
        <input type="checkbox" className="mt-0.5" checked={f.override} onChange={(e) => setF({ ...f, override: e.target.checked })} />
        <span><b className="text-[var(--color-text-primary)]">Autorizado pela diretoria</b> — marque só se o contrato do plano não prevê transferência (só administrador; fica no histórico).</span>
      </label>
      <label className="mt-2 flex items-center gap-2 text-sm text-[var(--color-text-secondary)]">
        <input type="checkbox" checked={f.welcome} onChange={(e) => setF({ ...f, welcome: e.target.checked })} /> Mandar as boas-vindas para o novo titular
      </label>
      {err && <p role="alert" className="mt-3 rounded-[var(--radius-control)] bg-[rgba(239,68,68,0.1)] px-3 py-2 text-sm text-[var(--color-error)]">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button onClick={() => void go()} disabled={!ok || busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Transferir</Button>
      </div>
    </Dialog>
  );
}
