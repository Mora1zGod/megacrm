import { useState } from 'react';
import { toast } from 'sonner';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { maskPhoneBR } from '@/lib/phone';
import {
  CONTRACT, FAMILY, MEMBER_COLS, cpfValid, dbError, inputCls, labelCls, maskCpf, onlyDigits,
  type ContractStatus, type Member, type Plan,
} from './sociosShared';

// Cadastro / edição do titular (dependentes e parcelas ficam no detalhe).
// CPF: a tela nunca lê o CPF gravado (protegido). No cadastro é obrigatório; na edição, só se preenche para CORRIGIR.
// Situação do contrato: no cadastro escolhe-se a inicial (nunca "vigente" sozinho); depois muda na ficha, com histórico.
const START_CONTRACT: ContractStatus[] = ['rascunho', 'aguardando_documentos', 'aguardando_aceite'];
export default function MemberFormDialog({ member, plans, onClose, onSaved }: {
  member: Member | null; plans: Plan[]; onClose: () => void; onSaved: (m: Member) => void;
}) {
  const [f, setF] = useState({
    holder_name: member?.holder_name ?? '',
    holder_cpf: '',
    holder_birth: member?.holder_birth ?? '',
    holder_phone: maskPhoneBR(member?.holder_phone ?? ''),
    holder_email: member?.holder_email ?? '',
    address: member?.address ?? '',
    titulo: member?.titulo ?? '',
    plan_id: member?.plan_id ?? '',
    people_count: member?.people_count ? String(member.people_count) : '',
    contract_status: 'aguardando_documentos' as ContractStatus,
    start_date: member?.start_date ?? '',
    renewal_date: member?.renewal_date ?? '',
    notes: member?.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  // Ao escolher um plano com vigência, sugere a renovação a partir do início.
  function pickPlan(id: string) {
    const p = plans.find((x) => x.id === id);
    setF((prev) => {
      const next = { ...prev, plan_id: id };
      if (p?.people_max && !prev.people_count && p.family === 'prime') next.people_count = String(p.people_max);
      if (p?.term_months && prev.start_date && !prev.renewal_date) {
        const d = new Date(`${prev.start_date}T12:00:00`);
        d.setMonth(d.getMonth() + p.term_months);
        next.renewal_date = d.toISOString().slice(0, 10);
      }
      return next;
    });
  }

  async function save() {
    const cpf = onlyDigits(f.holder_cpf);
    const phone = onlyDigits(f.holder_phone);
    if (f.holder_name.trim().length < 3) { toast.error('Informe o nome do titular.'); return; }
    if ((!member || cpf) && !cpfValid(cpf)) { toast.error(member ? 'CPF novo inválido.' : 'CPF inválido.'); return; }
    if (phone && (phone.length < 10 || phone.length > 13)) { toast.error('Celular inválido.'); return; }
    const people = f.people_count ? Number(f.people_count) : null;
    if (people != null && (!Number.isInteger(people) || people < 1 || people > 50)) { toast.error('Número de pessoas inválido.'); return; }
    const row: Record<string, unknown> = {
      holder_name: f.holder_name.trim(), holder_birth: f.holder_birth || null, holder_phone: phone || null,
      holder_email: f.holder_email.trim() || null, address: f.address.trim() || null, titulo: f.titulo.trim() || null,
      plan_id: f.plan_id || null, people_count: people, start_date: f.start_date || null,
      renewal_date: f.renewal_date || null, notes: f.notes.trim() || null,
    };
    if (cpf) row.holder_cpf = cpf;
    if (!member) row.contract_status = f.contract_status;
    setSaving(true);
    const sb = getSupabase();
    const q = member
      ? sb.from('soc_members').update(row).eq('id', member.id).select(MEMBER_COLS).single()
      : sb.from('soc_members').insert(row).select(MEMBER_COLS).single();
    const { data, error } = await q;
    setSaving(false);
    if (error) { toast.error('Não foi possível salvar', { description: dbError(error.message) }); return; }
    toast.success(member ? 'Sócio atualizado' : 'Sócio cadastrado');
    onSaved(data as Member);
  }

  const activePlans = plans.filter((p) => p.is_active || p.id === f.plan_id);
  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} title={member ? 'Editar sócio' : 'Novo sócio'} widthClass="max-w-2xl">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={`${labelCls} sm:col-span-2`}>Nome do titular
          <input className={inputCls} value={f.holder_name} onChange={set('holder_name')} maxLength={120} autoFocus />
        </label>
        <label className={labelCls}>{member ? 'Corrigir CPF (deixe vazio para manter)' : 'CPF'}
          <input className={inputCls} inputMode="numeric" autoComplete="off" value={f.holder_cpf} onChange={(e) => setF((p) => ({ ...p, holder_cpf: maskCpf(e.target.value) }))} placeholder={member ? 'CPF protegido' : '000.000.000-00'} />
        </label>
        <label className={labelCls}>Nascimento
          <input className={inputCls} type="date" value={f.holder_birth} onChange={set('holder_birth')} />
        </label>
        <label className={labelCls}>Celular / WhatsApp
          <input className={inputCls} inputMode="tel" value={f.holder_phone} onChange={(e) => setF((p) => ({ ...p, holder_phone: maskPhoneBR(e.target.value) }))} placeholder="(68) 99999-0000" />
        </label>
        <label className={labelCls}>E-mail
          <input className={inputCls} type="email" value={f.holder_email} onChange={set('holder_email')} maxLength={254} />
        </label>
        <label className={`${labelCls} sm:col-span-2`}>Endereço
          <input className={inputCls} value={f.address} onChange={set('address')} maxLength={300} />
        </label>

        <div className="sm:col-span-2 mt-1 border-t border-[var(--color-border-card)] pt-3 text-sm font-semibold text-[var(--color-text-primary)]">Passaporte e contrato</div>
        <label className={labelCls}>Nº do título / passaporte
          <input className={inputCls} value={f.titulo} onChange={set('titulo')} maxLength={40} />
        </label>
        <label className={labelCls}>Plano
          <select className={inputCls} value={f.plan_id} onChange={(e) => pickPlan(e.target.value)}>
            <option value="">— sem plano —</option>
            {activePlans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className={labelCls}>Pessoas no plano
          <input className={inputCls} inputMode="numeric" value={f.people_count} onChange={(e) => setF((p) => ({ ...p, people_count: onlyDigits(e.target.value).slice(0, 2) }))} />
        </label>
        {!member && (
          <label className={labelCls}>Situação inicial do contrato
            <select className={inputCls} value={f.contract_status} onChange={set('contract_status')}>
              {START_CONTRACT.map((c) => <option key={c} value={c}>{CONTRACT[c].label}</option>)}
            </select>
          </label>
        )}
        <label className={labelCls}>Início do plano
          <input className={inputCls} type="date" value={f.start_date} onChange={set('start_date')} />
        </label>
        <label className={labelCls}>Renovação / fim da vigência
          <input className={inputCls} type="date" value={f.renewal_date} onChange={set('renewal_date')} />
        </label>
        <label className={`${labelCls} sm:col-span-2`}>Observações internas
          <textarea className={`${inputCls} h-20 py-2`} value={f.notes} onChange={set('notes')} maxLength={2000} />
        </label>
      </div>
      <p className="mt-2 text-xs text-[var(--color-text-muted)]">Planos: {Object.values(FAMILY).join(', ')}. Para criar ou mudar preço de plano, use “Planos” na tela de Sócios.</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button onClick={() => void save()} loading={saving}>{member ? 'Salvar' : 'Cadastrar'}</Button>
      </div>
    </Dialog>
  );
}
