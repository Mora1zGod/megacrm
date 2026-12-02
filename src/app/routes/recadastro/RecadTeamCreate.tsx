// "Novo pela equipe" (02/12/2026): para quem não consegue usar o link. A atendente abre o recadastramento aqui (RPC recad_team_create,
// 20261202100000_recad_equipe_seguranca.sql) e ele nasce "Incompleto": depois ela anexa os documentos, inclui os dependentes e clica em
// "Concluir envio" no próprio cadastro. Não passa pelo limite de envios por IP do formulário público.
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getSupabase } from '@/lib/supabase';
import { maskDoc, maskPhoneInput } from '@/lib/format';

const field = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
const lbl = 'flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]';

export default function RecadTeamCreate({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string, protocol: number) => void }) {
  const [f, setF] = useState({
    plan: 'infinity', people_count: '', passport_number: '', holder_name: '', holder_cpf: '', holder_birth: '', holder_email: '', holder_phone: '',
    portal_access: 'email', authorized: false,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  async function create() {
    setBusy(true);
    const { data, error } = await getSupabase().rpc('recad_team_create', {
      p: { ...f, holder_cpf: f.holder_cpf.replace(/\D/g, ''), holder_phone: f.holder_phone.replace(/\D/g, ''), people_count: f.plan === 'amai10' ? f.people_count : null },
    });
    setBusy(false);
    if (error) {
      toast.error('Não foi possível abrir o recadastramento', { description: /recad_team_create|schema cache/.test(error.message) ? 'Falta rodar a atualização do banco (recadequipe).' : error.message });
      return;
    }
    const r = data as { id: string; protocol: number };
    toast.success(`Protocolo ${r.protocol} aberto como "Incompleto"`, { description: 'Agora anexe os documentos, inclua os dependentes e clique em "Concluir envio".', duration: 9000 });
    onCreated(r.id, r.protocol);
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title="Novo recadastramento pela equipe" widthClass="max-w-2xl"
      description="Para o associado que não consegue usar o link. Os documentos e dependentes você inclui no próximo passo.">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={lbl}>Passaporte
          <select className={field} value={f.plan} onChange={(e) => set('plan', e.target.value)}>
            <option value="infinity">AMAI INFINITY</option><option value="amai10">AMAI 10</option><option value="nao_sei">Não sabe</option>
          </select></label>
        {f.plan === 'amai10'
          ? <label className={lbl}>Pessoas (contando o titular)
              <input className={field} inputMode="numeric" value={f.people_count} onChange={(e) => set('people_count', e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="1 a 10" /></label>
          : <span className="hidden sm:block" />}
        <label className={`${lbl} sm:col-span-2`}>Nome completo do titular *
          <input className={field} value={f.holder_name} onChange={(e) => set('holder_name', e.target.value)} maxLength={120} /></label>
        <label className={lbl}>CPF do titular *
          <input className={field} inputMode="numeric" value={maskDoc(f.holder_cpf)} onChange={(e) => set('holder_cpf', e.target.value.replace(/\D/g, '').slice(0, 11))} placeholder="000.000.000-00" /></label>
        <label className={lbl}>Nascimento
          <input className={field} type="date" value={f.holder_birth} onChange={(e) => set('holder_birth', e.target.value)} /></label>
        <label className={lbl}>WhatsApp
          <input className={field} inputMode="tel" value={maskPhoneInput(f.holder_phone)} onChange={(e) => set('holder_phone', e.target.value.replace(/\D/g, '').slice(0, 13))} placeholder="(68) 99999-9999" /></label>
        <label className={lbl}>E-mail
          <input className={field} type="email" value={f.holder_email} onChange={(e) => set('holder_email', e.target.value)} maxLength={254} /></label>
        <label className={lbl}>Nº do passaporte / contrato
          <input className={field} value={f.passport_number} onChange={(e) => set('passport_number', e.target.value)} maxLength={40} placeholder="se souber" /></label>
        <label className={lbl}>Acesso ao Portal chega por
          <select className={field} value={f.portal_access} onChange={(e) => set('portal_access', e.target.value)}>
            <option value="email">E-mail</option><option value="whatsapp">WhatsApp</option>
          </select></label>
        <label className="flex items-start gap-2 rounded-[var(--radius-control)] bg-[var(--color-accent-subtle)] p-3 text-sm text-[var(--color-text-primary)] sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={f.authorized} onChange={(e) => set('authorized', e.target.checked)} />
          <span>O associado <b>autorizou</b> a equipe a fazer o recadastramento por ele (por ligação, no balcão ou por mensagem) e passou estes dados.</span>
        </label>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button onClick={() => void create()} loading={busy} disabled={!f.authorized || !f.holder_name.trim() || f.holder_cpf.length !== 11}>Abrir recadastramento</Button>
      </div>
    </Dialog>
  );
}
