// Abas do cadastro do sócio (tela 3): Dependentes, Contrato, Parcelas, Documentos, Aceites/Aditivos, Acesso facial, Histórico.
import { MemberDocsGenerator } from './docTemplates';
import { InstallmentCharge, useMemberCharges } from './memberCharges';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CalendarPlus, Check, FileText, History, Pencil, Plus, RotateCcw, ScanFace, ShieldCheck, StickyNote, Upload, UserMinus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '../../providers/PermissionsProvider';
import { Card, Field, Notice, Select } from './formParts';
import { NoteDialog } from './SociosListParts';
import { addendumApplicability, ageOn, birthdayAt, firstChargeMonth, fmtMonth, isFreeChild, maintenanceCents, payingPeople } from './socRules';
import {
  ACCEPT_METHOD, ADDENDUM, ADDENDUM_DOC, CONTRACT, DOC_STATUS, FACIAL, FAMILY, MEMBER_DOC_KIND, MILESTONE, Pill, REGISTRATION, REL, TRI, boxCls, brl,
  cpfValid, currentOrgId, dbError, fmtCnpj, fmtCpf, fmtDate, fmtDateTime, hideCpf, inputCls, instState, labelCls, maskCnpj, maskCpf, onlyDigits,
  openSocFile, parseBRL, todayAcre, uploadSocFile, withReason, DEP_COLS, FIELD,
  type Acceptance, type Addendum, type ContractStatus, type Dependent, type FacialStatus, type Installment, type Member, type Plan, type PlanPrice,
  type RegistrationStatus, type SocDoc, type SocEvent,
  MEMBER_COLS,
} from './sociosShared';
import { maskMoney } from '@/lib/money';

export interface Ctx {
  member: Member; plan: Plan | null; plans: Plan[]; deps: Dependent[]; inst: Installment[]; events: SocEvent[];
  canManage: boolean; canFinance: boolean; canCpf: boolean; nameOf: (u: string | null) => string; reload: () => void;
}

// ------------------------------------------------------------------------------------------------ dependentes
export function DependentsTab({ ctx }: { ctx: Ctx }) {
  const { member, plan, deps, canManage, canCpf } = ctx;
  const [edit, setEdit] = useState<Dependent | 'new' | null>(null);
  const [remove, setRemove] = useState<Dependent | null>(null);
  const [reason, setReason] = useState('');
  const [showOld, setShowOld] = useState(false);
  const today = todayAcre();
  const ref = member.contract_date ?? today;
  const active = deps.filter((d) => d.status === 'ativo');
  const removed = deps.filter((d) => d.status === 'retirado');
  // limite = pessoas COMPRADAS pelo sócio (o máximo do plano só vale quando a compra não diz)
  const limit = member.people_count ?? plan?.paying_people_max ?? null;
  const freeAge = plan?.child_free_age ?? null;
  const paying = payingPeople(active, freeAge, today);

  async function doRemove() {
    if (!remove) return;
    const { error } = await getSupabase().from('soc_dependents').update({ status: 'retirado', removed_reason: reason.trim() }).eq('id', remove.id);
    if (error) { toast.error('Não foi possível retirar', { description: dbError(error.message) }); return; }
    toast.success('Dependente retirado (fica no histórico)');
    setRemove(null); setReason('');
    ctx.reload();
  }
  async function setDoc(d: Dependent, doc_status: Dependent['doc_status']) {
    const { error } = await getSupabase().from('soc_dependents').update({ doc_status }).eq('id', d.id);
    if (error) { toast.error('Não foi possível alterar', { description: dbError(error.message) }); return; }
    ctx.reload();
  }
  return (
    <Card title={`Dependentes (${active.length})`} actions={canManage && <Button size="sm" onClick={() => setEdit('new')}><Plus className="h-3.5 w-3.5" /> Novo dependente</Button>}>
      {limit != null ? (
        <Notice tone={paying > limit ? 'bad' : 'info'}>
          {plan?.name}: <b>{paying} de {limit}</b> {limit === 1 ? 'pessoa' : 'pessoas'} compradas (contando o titular){freeAge ? ` · crianças abaixo de ${freeAge} anos são isentas (com comprovação), cadastradas fora do limite` : ''}.
        </Notice>
      ) : plan && <Notice>{FAMILY[plan.family]}: sem limite de pagantes no sistema (o limite do PRIME não se aplica a este produto). {plan.family === 'amai10' ? 'Cada dependente tem passaporte individual conforme o contrato.' : ''}</Notice>}
      {active.length === 0 ? <div className="mt-3 text-sm text-[var(--color-text-muted)]">Nenhum dependente ativo.</div> : (
        <ul className="mt-3 grid gap-2 @min-[900px]/mem:grid-cols-2">
          {active.map((d) => {
            const age = ageOn(d.birth_date, today);
            const free = isFreeChild(d.birth_date, freeAge, today);
            const turns = free && d.birth_date && freeAge != null ? birthdayAt(d.birth_date, freeAge) : null;
            return (
              <li key={d.id} className="rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="break-words font-semibold text-[var(--color-text-primary)]">{d.name}</div>
                    <div className="text-xs text-[var(--color-text-muted)]">{REL[d.relationship] ?? d.relationship} · {age != null ? `${age} ano(s)` : 'idade não informada'}{d.birth_date ? ` (${fmtDate(d.birth_date)})` : ''}{d.cpf ? ` · CPF ${canCpf ? fmtCpf(d.cpf) : hideCpf(d.cpf)}` : ''}</div>
                  </div>
                  {canManage && <div className="flex shrink-0 gap-1">
                    <Button size="icon" variant="ghost" aria-label={`Editar ${d.name}`} onClick={() => setEdit(d)}><Pencil /></Button>
                    <Button size="icon" variant="ghost" aria-label={`Retirar ${d.name}`} onClick={() => { setRemove(d); setReason(''); }}><UserMinus /></Button>
                  </div>}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {limit != null && <Pill l={free ? { label: 'Isento', tone: 'info' } : { label: 'Pagante', tone: 'muted' }} title={free ? 'Criança abaixo da idade de isenção do plano' : undefined} />}
                  <Pill l={DOC_STATUS[d.doc_status]} />
                  {canManage && (
                    <select aria-label={`Documentação de ${d.name}`} className="h-7 rounded-[8px] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-1 text-xs text-[var(--color-text-primary)]" value={d.doc_status}
                      onChange={(e) => void setDoc(d, e.target.value as Dependent['doc_status'])}>
                      <option value="pendente">Doc. pendente</option><option value="conferido">Doc. conferido</option><option value="faltante">Doc. faltante</option>
                    </select>
                  )}
                </div>
                {turns && <div className="mt-1.5 text-xs text-[var(--color-text-secondary)]">Completa {freeAge} anos em {fmtDate(turns)}: passa a pagante conforme o contrato (diferença + taxa).</div>}
              </li>
            );
          })}
        </ul>
      )}
      {removed.length > 0 && (
        <div className="mt-3">
          <button type="button" className="text-xs font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => setShowOld((v) => !v)}>{showOld ? 'Esconder' : 'Ver'} retirados ({removed.length})</button>
          {showOld && <ul className="mt-2 flex flex-col gap-1 text-sm text-[var(--color-text-secondary)]">
            {removed.map((d) => <li key={d.id}>{d.name} · retirado em {fmtDate(d.removed_at)} — {d.removed_reason}</li>)}
          </ul>}
        </div>
      )}
      <p className="mt-3 text-xs text-[var(--color-text-muted)]">Idade calculada na data de hoje ({fmtDate(today)}); data do contrato: {member.contract_date ? fmtDate(ref) : 'não informada'}.</p>
      {edit && <DependentDialog memberId={member.id} dep={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); ctx.reload(); }} />}
      {remove && (
        <Dialog open onClose={() => setRemove(null)} title={`Retirar ${remove.name}`}>
          <p className="text-sm text-[var(--color-text-secondary)]">O dependente sai do grupo, mas nada é apagado: fica no histórico com o motivo. Não volta — se precisar, inclua de novo.</p>
          <label className={`${labelCls} mt-3`}>Motivo<input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus /></label>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setRemove(null)}>Cancelar</Button><Button variant="destructive" disabled={reason.trim().length < 3} onClick={() => void doRemove()}>Retirar</Button></div>
        </Dialog>
      )}
    </Card>
  );
}

export function DependentDialog({ memberId, dep, onClose, onSaved }: { memberId: string; dep: Dependent | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(dep?.name ?? '');
  const [cpf, setCpf] = useState(maskCpf(dep?.cpf ?? ''));
  const [birth, setBirth] = useState(dep?.birth_date ?? '');
  const [rel, setRel] = useState(dep?.relationship ?? 'filho');
  const [saving, setSaving] = useState(false);
  async function save() {
    const c = onlyDigits(cpf);
    if (name.trim().length < 3) { toast.error('Informe o nome completo.'); return; }
    if (c && !cpfValid(c)) { toast.error('CPF inválido.'); return; }
    if (birth && birth > todayAcre()) { toast.error('Data de nascimento no futuro.'); return; }
    setSaving(true);
    const row = { name: name.trim(), cpf: c || null, birth_date: birth || null, relationship: rel };
    const sb = getSupabase();
    const { error } = dep ? await sb.from('soc_dependents').update(row).eq('id', dep.id) : await sb.from('soc_dependents').insert({ ...row, member_id: memberId });
    setSaving(false);
    if (error) { toast.error('Não foi possível salvar', { description: dbError(error.message) }); return; }
    toast.success(dep ? 'Dependente atualizado' : 'Dependente incluído');
    onSaved();
  }
  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} title={dep ? 'Editar dependente' : 'Novo dependente'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={`${labelCls} sm:col-span-2`}>Nome completo<input className={`${inputCls} uppercase`} value={name} onChange={(e) => setName(e.target.value.toUpperCase())} maxLength={120} autoFocus /></label>
        <label className={labelCls}>Parentesco<select className={inputCls} value={rel} onChange={(e) => setRel(e.target.value)}>{Object.entries(REL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={labelCls}>Nascimento<input className={inputCls} type="date" value={birth} max={todayAcre()} onChange={(e) => setBirth(e.target.value)} /></label>
        <label className={`${labelCls} sm:col-span-2`}>CPF (opcional)<input className={inputCls} inputMode="numeric" value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} /></label>
      </div>
      <p className="mt-2 text-xs text-[var(--color-text-muted)]">Sem data de nascimento o dependente conta como pagante no limite do plano.</p>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button><Button onClick={() => void save()} loading={saving}>Salvar</Button></div>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------ contrato
const CRITICAL: ContractStatus[] = ['encerrado', 'rescindido', 'transferido'];
export function ContractTab({ ctx, onChanged }: { ctx: Ctx; onChanged: (m: Member) => void }) {
  const { member, plan, canManage } = ctx;
  const [price, setPrice] = useState<PlanPrice | null>(null);
  const [f, setF] = useState(() => pick(member));
  const [saving, setSaving] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [migrate, setMigrate] = useState(false);
  // contrato ativo: dados do instrumento travados (o banco também trava); vazio ainda pode preencher; corrigir = administrador com motivo
  const perms = usePermission();
  const canFix = perms.can('socios.addendum_approve');
  const locked = !['rascunho', 'aguardando_documentos', 'aguardando_aceite'].includes(member.contract_status);
  const [fixing, setFixing] = useState(false);
  const [fixReason, setFixReason] = useState('');
  const orig = pick(member);
  const lock = (k: keyof typeof orig) => !canManage || (locked && !fixing && orig[k] !== '' && orig[k] !== 'a_validar');
  useEffect(() => { setF(pick(member)); setFixing(false); setFixReason(''); }, [member]);
  useEffect(() => {
    if (!member.price_id) { setPrice(null); return; }
    void getSupabase().from('soc_plan_prices').select('id, plan_id, lote, people, price_cents, valid_from, valid_to, note, created_at').eq('id', member.price_id).maybeSingle()
      .then(({ data }) => setPrice((data as PlanPrice | null) ?? null));
  }, [member.price_id]);
  const changed = (Object.keys(f) as (keyof typeof f)[]).filter((k) => (f[k] || null) !== ((member as unknown as Record<string, unknown>)[k] ?? null));
  async function save() {
    if (f.cedente_cnpj && f.cedente_cnpj.length !== 14) { toast.error('CNPJ do cedente com 14 números.'); return; }
    if (f.start_date && f.renewal_date && f.renewal_date < f.start_date) { toast.error('Fim da vigência antes do início.'); return; }
    setSaving(true);
    const row = Object.fromEntries(changed.map((k) => [k, f[k] || null]));
    if (fixing) {
      if (fixReason.trim().length < 5) { setSaving(false); toast.error('Informe o motivo da correção (mínimo 5 letras).'); return; }
      const { error: fe } = await getSupabase().rpc('soc_member_contract_fix', { p_member: member.id, p: Object.fromEntries(changed.map((k) => [k, f[k] || ''])), p_reason: fixReason.trim() });
      setSaving(false);
      if (fe) { toast.error('Não foi possível corrigir', { description: dbError(fe.message) }); return; }
      toast.success('Dados do contrato corrigidos (com motivo no histórico)');
      ctx.reload(); return;
    }
    const { data, error } = await getSupabase().from('soc_members').update(row).eq('id', member.id).eq('updated_at', member.updated_at).select(MEMBER_SELECT).maybeSingle();
    setSaving(false);
    if (error) { toast.error('Não foi possível salvar', { description: dbError(error.message) }); return; }
    if (!data) { toast.error('Outra pessoa alterou este cadastro agora. Recarregue a página.'); return; }
    toast.success('Contrato salvo');
    onChanged(data as Member);
  }
  async function setRegistration(r: RegistrationStatus) {
    const { data, error } = await getSupabase().from('soc_members').update({ registration_status: r }).eq('id', member.id).select(MEMBER_SELECT).single();
    if (error) { toast.error('Não foi possível alterar', { description: dbError(error.message) }); return; }
    toast.success(`Cadastro: ${REGISTRATION[r].label}`);
    onChanged(data as Member);
  }
  const ced = plan?.cedente_cnpj && f.cedente_cnpj && plan.cedente_cnpj !== f.cedente_cnpj;
  return (
    <div className="flex flex-col gap-4">
      <Card title="Plano e contrato" icon={<ShieldCheck className="h-4 w-4" />} actions={canManage && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setStatusOpen(true)}>Mudar situação</Button>
        <Button size="sm" variant="outline" onClick={() => setMigrate(true)}>Migrar plano</Button>
      </div>}>
        <dl className="grid gap-x-6 gap-y-3 text-sm @min-[700px]/mem:grid-cols-3">
          {([
            ['Situação do contrato', <Pill key="c" l={CONTRACT[member.contract_status]} />],
            ['Plano', plan ? `${plan.name} (v${plan.version})` : 'Sem plano'],
            ['Família', plan ? FAMILY[plan.family] : '—'],
            ['Lote', member.contract_lote ? `${member.contract_lote}º` : price?.lote ? `${price.lote}º` : '—'],
            ['Valor de aquisição contratado', member.acquisition_cents != null ? brl(member.acquisition_cents) : '—'],
            ['Preço de tabela usado', price ? `${brl(price.price_cents)} · ${price.people ?? '—'} pessoa(s) · desde ${fmtDate(price.valid_from)}` : '—'],
            ['Transferência pelo plano', plan ? TRI[plan.transfer_rule] : '—'],
            ['Manutenção mensal pelo plano', plan ? TRI[plan.has_maintenance] : '—'],
            ['Cadastro', <select key="r" aria-label="Situação do cadastro" disabled={!canManage} value={member.registration_status} onChange={(e) => void setRegistration(e.target.value as RegistrationStatus)}
              className="h-8 rounded-[8px] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-2 text-sm text-[var(--color-text-primary)]">{Object.entries(REGISTRATION).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>],
          ] as [string, React.ReactNode][]).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-[var(--color-text-muted)]">{k}</dt><dd className="break-words font-medium text-[var(--color-text-primary)]">{v}</dd></div>)}
        </dl>
        <p className="mt-3 text-xs text-[var(--color-text-muted)]">Trocar o plano é migração (com motivo e histórico), nunca troca simples. O preço contratado fica guardado mesmo se a tabela mudar.</p>
      </Card>

      <Card title="Dados do instrumento assinado" icon={<FileText className="h-4 w-4" />}
        actions={locked && canManage && canFix && !fixing && <Button size="sm" variant="outline" onClick={() => setFixing(true)}><Pencil className="h-3.5 w-3.5" /> Corrigir dados do contrato</Button>}>
        {locked && !fixing && <div className="mb-3"><Notice>Contrato ativo: os dados já preenchidos ficam travados. Campo vazio ainda pode ser preenchido. {canFix ? 'Para corrigir um erro, use "Corrigir dados do contrato" (fica no histórico com o motivo).' : 'Para corrigir um erro, peça a um administrador.'}</Notice></div>}
        {fixing && <div className="mb-3"><Notice tone="warn">Correção de contrato ativo: altere o que estiver errado e informe o motivo. Fica no histórico do sócio.</Notice></div>}
        <div className="grid gap-3 @min-[700px]/mem:grid-cols-3">
          <Field label="Nº do passaporte / contrato"><input className={inputCls} value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} disabled={lock('titulo')} maxLength={40} /></Field>
          <Field label="Data do contrato"><input className={inputCls} type="date" value={f.contract_date} onChange={(e) => setF({ ...f, contract_date: e.target.value })} disabled={lock('contract_date')} /></Field>
          <Field label="Marco de início" help="Contratação ou inauguração, conforme o contrato."><Select value={(f.start_milestone || 'a_validar') as string} onChange={(v) => setF({ ...f, start_milestone: v })} options={MILESTONE as Record<string, string>} disabled={lock('start_milestone')} /></Field>
          <Field label="Início da vigência"><input className={inputCls} type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} disabled={lock('start_date')} /></Field>
          <Field label="Fim da vigência"><input className={inputCls} type="date" value={f.renewal_date} onChange={(e) => setF({ ...f, renewal_date: e.target.value })} disabled={lock('renewal_date')} /></Field>
          <Field label="Pessoas no contrato"><input className={inputCls} inputMode="numeric" value={f.people_count} onChange={(e) => setF({ ...f, people_count: onlyDigits(e.target.value).slice(0, 2) })} disabled={lock('people_count')} /></Field>
          <Field label="Versão contratual"><input className={inputCls} value={f.contract_version} onChange={(e) => setF({ ...f, contract_version: e.target.value })} disabled={lock('contract_version')} maxLength={80} /></Field>
          <Field label="Cedente (conforme o instrumento)" help="O sistema nunca troca o cedente sozinho."><input className={inputCls} value={f.cedente_name} onChange={(e) => setF({ ...f, cedente_name: e.target.value })} disabled={lock('cedente_name')} maxLength={160} /></Field>
          <Field label="CNPJ do cedente"><input className={inputCls} inputMode="numeric" value={maskCnpj(f.cedente_cnpj)} onChange={(e) => setF({ ...f, cedente_cnpj: onlyDigits(e.target.value) })} disabled={lock('cedente_cnpj')} /></Field>
        </div>
        {ced && <div className="mt-3"><Notice tone="warn">O CNPJ deste contrato ({fmtCnpj(f.cedente_cnpj)}) é diferente do cedente do plano ({fmtCnpj(plan?.cedente_cnpj ?? null)}). Confira com o documento assinado.</Notice></div>}
        {fixing && <label className="mt-3 flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]">Motivo da correção (obrigatório)
          <input className={inputCls} value={fixReason} maxLength={300} placeholder="Ex.: nº digitado errado, conferido com o contrato assinado" onChange={(e) => setFixReason(e.target.value)} /></label>}
        {canManage && (changed.length > 0 || fixing) && <div className="mt-3 flex justify-end gap-2"><Button variant="outline" onClick={() => { setF(pick(member)); setFixing(false); setFixReason(''); }}>{fixing ? 'Cancelar correção' : 'Descartar'}</Button><Button onClick={() => void save()} loading={saving} disabled={!changed.length}>{fixing ? 'Salvar correção' : 'Salvar contrato'}</Button></div>}
      </Card>
      {statusOpen && <ContractStatusDialog member={member} plan={plan} onClose={() => setStatusOpen(false)} onDone={() => { setStatusOpen(false); ctx.reload(); }} />}
      {migrate && <MigratePlanDialog member={member} plans={ctx.plans} current={plan} onClose={() => setMigrate(false)} onDone={() => { setMigrate(false); ctx.reload(); }} />}
    </div>
  );
}
export const MEMBER_SELECT = MEMBER_COLS;
function pick(m: Member) {
  return {
    titulo: m.titulo ?? '', contract_date: m.contract_date ?? '', start_milestone: (m.start_milestone ?? 'a_validar') as string, start_date: m.start_date ?? '',
    renewal_date: m.renewal_date ?? '', people_count: m.people_count ? String(m.people_count) : '', contract_version: m.contract_version ?? '',
    cedente_name: m.cedente_name ?? '', cedente_cnpj: m.cedente_cnpj ?? '',
  };
}

export function ContractStatusDialog({ member, plan, onClose, onDone }: { member: Member; plan: Plan | null; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState<ContractStatus>(member.contract_status);
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const crit = CRITICAL.includes(to);
  const transferBlocked = to === 'transferido' && plan?.transfer_rule !== 'sim';
  async function go() {
    setBusy(true);
    const { error } = await getSupabase().rpc('soc_member_set_contract', { p_member: member.id, p_status: to, p_reason: reason.trim() || null });
    setBusy(false);
    if (error) { toast.error('Não foi possível mudar', { description: dbError(error.message) }); return; }
    toast.success(`Contrato: ${CONTRACT[to].label}`);
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title="Mudar situação do contrato">
      <div className="flex flex-col gap-3">
        <label className={labelCls}>Nova situação<select className={inputCls} value={to} onChange={(e) => { setTo(e.target.value as ContractStatus); setAck(false); }}>
          {Object.entries(CONTRACT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
        {to !== member.contract_status && (
          <div className="text-sm text-[var(--color-text-secondary)]">
            <b className="text-[var(--color-text-primary)]">{member.holder_name}</b>: {CONTRACT[member.contract_status].label} → <b className="text-[var(--color-text-primary)]">{CONTRACT[to].label}</b>.
            {to === 'vigente' ? ' O acesso só fica apto se não houver parcela vencida e o facial estiver cadastrado.' : ' O acesso ao parque fica bloqueado.'} Parcelas e dependentes não são apagados.
          </div>
        )}
        {transferBlocked && <Notice tone="bad">Transferência {plan ? `do ${plan.name}` : ''}: {plan?.transfer_rule === 'nao' ? 'o contrato não permite (intransferível).' : 'regra ainda a validar pelo jurídico.'} O sistema não deixa marcar.</Notice>}
        <label className={labelCls}>Motivo{crit ? ' (obrigatório)' : ''}<input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
        {crit && <label className="flex items-start gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Conferi o impacto (confirmação dupla).</label>}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button variant={crit ? 'destructive' : 'default'} loading={busy} disabled={to === member.contract_status || transferBlocked || (crit && (!ack || reason.trim().length < 5))} onClick={() => void go()}>Confirmar</Button>
      </div>
    </Dialog>
  );
}

function MigratePlanDialog({ member, plans, current, onClose, onDone }: { member: Member; plans: Plan[]; current: Plan | null; onClose: () => void; onDone: () => void }) {
  const avail = plans.filter((p) => ['ativo', 'legado'].includes(p.commercial_status) && p.id !== member.plan_id);
  const [planId, setPlanId] = useState(avail[0]?.id ?? '');
  const [prices, setPrices] = useState<PlanPrice[]>([]);
  const [priceId, setPriceId] = useState('');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPriceId('');
    if (!planId) { setPrices([]); return; }
    const t = todayAcre();
    void getSupabase().from('soc_plan_prices').select('id, plan_id, lote, people, price_cents, valid_from, valid_to, note, created_at').eq('plan_id', planId).lte('valid_from', t).order('lote').order('people')
      .then(({ data }) => setPrices(((data ?? []) as PlanPrice[]).filter((p) => !p.valid_to || p.valid_to >= t)));
  }, [planId]);
  const target = avail.find((p) => p.id === planId) ?? null;
  async function go() {
    setBusy(true);
    const { error } = await getSupabase().rpc('soc_member_change_plan', { p_member: member.id, p_plan: planId, p_reason: reason.trim(), p_price: priceId || null, p_acquisition_cents: parseBRL(value) });
    setBusy(false);
    if (error) { toast.error('Não foi possível migrar', { description: dbError(error.message) }); return; }
    toast.success('Plano migrado (no histórico)');
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title="Migrar plano do sócio" widthClass="max-w-xl">
      {avail.length === 0 ? <p className="text-sm text-[var(--color-text-secondary)]">Não há outro plano ativo ou legado para migrar.</p> : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-[var(--color-text-secondary)]">De <b className="text-[var(--color-text-primary)]">{current?.name ?? 'sem plano'}</b> para:</p>
          <label className={labelCls}>Plano novo<select className={inputCls} value={planId} onChange={(e) => setPlanId(e.target.value)}>{avail.map((p) => <option key={p.id} value={p.id}>{p.name} · {FAMILY[p.family]}</option>)}</select></label>
          {prices.length > 0 && <label className={labelCls}>Preço de tabela (vigente hoje)<select className={inputCls} value={priceId} onChange={(e) => setPriceId(e.target.value)}>
            <option value="">— sem preço de tabela —</option>{prices.map((p) => <option key={p.id} value={p.id}>Lote {p.lote ?? '—'} · {p.people ?? '—'} pessoa(s) · {brl(p.price_cents)}</option>)}</select></label>}
          <label className={labelCls}>Valor de aquisição negociado (opcional)<input className={inputCls} inputMode="decimal" value={value} onChange={(e) => setValue(maskMoney(e.target.value))} placeholder="0,00" /></label>
          {target && current && target.family !== current.family && <Notice tone="warn">Mudança de família ({FAMILY[current.family]} → {FAMILY[target.family]}): as regras de um produto não valem para o outro. Precisa de instrumento próprio assinado.</Notice>}
          <label className={labelCls}>Motivo (obrigatório)<input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
          <label className="flex items-start gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Conferi: parcelas já lançadas continuam; a versão contratual passa a ser a do plano novo.</label>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button loading={busy} disabled={!planId || !ack || reason.trim().length < 5} onClick={() => void go()}>Migrar</Button></div>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------ parcelas
const INST_LABEL = { paga: 'Paga', cancelada: 'Cancelada', vencida: 'Vencida', aberta: 'A vencer' } as const;
const INST_COLOR = { paga: 'text-[var(--color-success)]', cancelada: 'text-[var(--color-text-muted)] line-through', vencida: 'text-[var(--color-error)]', aberta: 'text-[var(--color-text-secondary)]' } as const;
export function InstallmentsTab({ ctx, addendum, onChanged }: { ctx: Ctx; addendum: Addendum | null; onChanged: (m: Member) => void }) {
  const { member, inst, canFinance } = ctx;
  const { charges, missing: chargesMissing, reload: reloadCharges } = useMemberCharges(member.id);
  const [gen, setGen] = useState(false);
  const [redo, setRedo] = useState(false);
  const [editInst, setEditInst] = useState<Installment | null>(null);
  const [cancel, setCancel] = useState<Installment | null>(null);
  // parcela com cobrança Pix/Boleto em aberto não se mexe (cancele a cobrança antes)
  const hasOpenCharge = (i: Installment) => charges.some((c) => c.installment_id === i.id && (c.status === 'open' || c.status === 'pending'));
  const redoable = inst.filter((i) => i.status === 'aberta' && i.kind !== 'manutencao' && !hasOpenCharge(i)); // manutenção não entra no refazer
  const paidSum = inst.filter((i) => i.status === 'paga').reduce((s, i) => s + i.amount_cents, 0);
  const open = inst.filter((i) => ['aberta', 'vencida'].includes(instState(i)));
  const late = inst.filter((i) => instState(i) === 'vencida');
  async function setStatus(i: Installment, status: Installment['status']) {
    const { error } = await getSupabase().from('soc_installments').update({ status }).eq('id', i.id);
    if (error) { toast.error('Não foi possível alterar a parcela', { description: dbError(error.message) }); return; }
    setCancel(null);
    ctx.reload();
  }
  async function agreement(v: boolean) {
    const { data, error } = await getSupabase().from('soc_members').update({ has_agreement: v }).eq('id', member.id).select(MEMBER_SELECT).single();
    if (error) { toast.error('Não foi possível alterar', { description: dbError(error.message) }); return; }
    toast.success(v ? 'Marcado como acordo' : 'Acordo retirado');
    onChanged(data as Member);
  }
  return (
    <div className="flex flex-col gap-4">
      <Card title="Parcelas de aquisição" icon={<CalendarPlus className="h-4 w-4" />} actions={canFinance && <span className="flex flex-wrap gap-2">
        {redoable.length > 0 && <Button size="sm" variant="outline" onClick={() => setRedo(true)}><RotateCcw className="h-3.5 w-3.5" /> Refazer parcelas em aberto</Button>}
        <Button size="sm" variant="outline" onClick={() => setGen(true)}><CalendarPlus className="h-3.5 w-3.5" /> Gerar parcelas</Button></span>}>
        <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-[var(--color-text-secondary)]">
          <span>Pago <b className="text-[var(--color-text-primary)]">{brl(paidSum)}</b></span>
          <span>Em aberto <b className="text-[var(--color-text-primary)]">{brl(open.reduce((s, i) => s + i.amount_cents, 0))}</b></span>
          <span>Vencidas <b className={late.length ? 'text-[var(--color-error)]' : 'text-[var(--color-text-primary)]'}>{late.length}</b></span>
          {canFinance && <label className="flex items-center gap-1.5"><input type="checkbox" checked={member.has_agreement} onChange={(e) => void agreement(e.target.checked)} /> Acordo de pagamento</label>}
        </div>
        {inst.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhuma parcela lançada. Situação financeira: “sem parcelas” (não é “em dia”).</div> : (
          <ul className="flex flex-col divide-y divide-[var(--color-border-soft)]">
            {inst.map((i) => {
              const st = instState(i);
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                  <span className="w-24 font-medium text-[var(--color-text-primary)]">{i.label || (i.number === 0 ? 'Entrada' : `${i.number}ª`)}</span>
                  <span className="w-24 text-[var(--color-text-secondary)]">{fmtDate(i.due_date)}</span>
                  <span className="w-28 text-right font-semibold tabular-nums text-[var(--color-text-primary)]">{brl(i.amount_cents)}</span>
                  <span className={`min-w-[110px] font-semibold ${INST_COLOR[st]}`}>{INST_LABEL[st]}{i.paid_at ? ` em ${fmtDate(i.paid_at)}` : ''}</span>
                  <span className="text-xs text-[var(--color-text-muted)]">Origem: {i.source === 'importacao' ? 'importação' : i.source === 'pocket' ? 'Pocket' : 'CRM'}</span>
                  {!chargesMissing && <span className="ml-auto"><InstallmentCharge member={member} inst={i} charges={charges} canFinance={canFinance} onChanged={() => { void reloadCharges(); ctx.reload(); }} /></span>}
                  {canFinance && !charges.some((c) => c.installment_id === i.id && (c.status === 'open' || c.status === 'pending')) && <span className={`${chargesMissing ? 'ml-auto ' : ''}flex gap-1`}>
                    {i.status === 'aberta' ? <>
                      <Button size="sm" variant="outline" onClick={() => void setStatus(i, 'paga')}><Check className="h-3.5 w-3.5" /> Paga</Button>
                      <Button size="icon" variant="ghost" aria-label="Alterar valor ou vencimento" onClick={() => setEditInst(i)}><Pencil /></Button>
                      <Button size="icon" variant="ghost" aria-label="Cancelar parcela" onClick={() => setCancel(i)}><X /></Button>
                    </> : <Button size="sm" variant="ghost" onClick={() => void setStatus(i, 'aberta')}><RotateCcw className="h-3.5 w-3.5" /> Reabrir</Button>}
                  </span>}
                </li>
              );
            })}
          </ul>
        )}
        {!canFinance && <p className="mt-2 text-xs text-[var(--color-text-muted)]">Lançar, cobrar e baixar parcelas exige a permissão financeira dos sócios.</p>}
        {canFinance && !chargesMissing && inst.some((i) => i.status === 'aberta') && <p className="mt-2 text-xs text-[var(--color-text-muted)]">Pix/Boleto gera a cobrança no ASAAS (mesma conta do Financeiro). Quando o sócio pagar, a parcela é baixada sozinha.</p>}
      </Card>
      <Card title="Manutenção mensal (separada da aquisição)">
        {addendum ? (
          <Notice tone="warn">Nenhuma mensalidade é gerada pelo CRM. Aditivo do produto: <b>{ADDENDUM_DOC[addendum.status].label}</b>; situação deste sócio: <b>{ADDENDUM[member.addendum_status].label}</b>. Veja a simulação na aba Aceites/Aditivos.</Notice>
        ) : <div className="text-sm text-[var(--color-text-muted)]">Sem manutenção mensal cadastrada para este produto.</div>}
      </Card>
      {gen && <GenerateDialog member={member} existing={inst} onClose={() => setGen(false)} onDone={() => { setGen(false); ctx.reload(); }} />}
      {redo && <GenerateDialog member={member} existing={inst} replace={redoable} onClose={() => setRedo(false)} onDone={() => { setRedo(false); ctx.reload(); }} />}
      {editInst && <EditInstallmentDialog inst={editInst} onClose={() => setEditInst(null)} onDone={() => { setEditInst(null); ctx.reload(); }} />}
      {cancel && (
        <Dialog open onClose={() => setCancel(null)} title="Cancelar parcela">
          <p className="text-sm text-[var(--color-text-secondary)]">Cancelar a parcela {cancel.number === 0 ? 'de entrada' : `${cancel.number}ª`} de {brl(cancel.amount_cents)} ({fmtDate(cancel.due_date)})? Ela não é apagada: fica cancelada no histórico e pode ser reaberta.</p>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setCancel(null)}>Voltar</Button><Button variant="destructive" onClick={() => void setStatus(cancel, 'cancelada')}>Cancelar parcela</Button></div>
        </Dialog>
      )}
    </div>
  );
}

// Alterar uma parcela em aberto (valor, vencimento, nome que aparece no portal). Fica no histórico do sócio.
function EditInstallmentDialog({ inst, onClose, onDone }: { inst: Installment; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(maskMoney(String(inst.amount_cents)));
  const [due, setDue] = useState(inst.due_date);
  const [label, setLabel] = useState(inst.label ?? '');
  const [saving, setSaving] = useState(false);
  async function save() {
    const v = parseBRL(value);
    if (!v || v <= 0) { toast.error('Informe o valor.'); return; }
    if (!due) { toast.error('Informe o vencimento.'); return; }
    setSaving(true);
    const { error } = await getSupabase().from('soc_installments')
      .update({ amount_cents: v, due_date: due, label: label.trim() ? label.trim().slice(0, 40) : null }).eq('id', inst.id).eq('status', 'aberta');
    setSaving(false);
    if (error) { toast.error('Não foi possível alterar', { description: dbError(error.message) }); return; }
    toast.success('Parcela alterada.');
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} title={`Alterar ${inst.label || (inst.number === 0 ? 'entrada' : `${inst.number}ª parcela`)}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Valor<input className={inputCls} inputMode="decimal" value={value} onChange={(x) => setValue(maskMoney(x.target.value))} /></label>
        <label className={labelCls}>Vencimento<input className={inputCls} type="date" value={due} onChange={(x) => setDue(x.target.value)} /></label>
        <label className={`${labelCls} sm:col-span-2`}>Nome no portal (opcional)<input className={inputCls} maxLength={40} value={label} onChange={(x) => setLabel(x.target.value)} placeholder="Ex.: Parcela 1/10" /></label>
      </div>
      <p className="mt-2 text-xs text-[var(--color-text-muted)]">O Pix/boleto gerado depois já sai com o valor novo. O banco só gera Pix a partir de R$ 5,00.</p>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Voltar</Button><Button onClick={() => void save()} loading={saving}>Salvar</Button></div>
    </Dialog>
  );
}

function GenerateDialog({ member, existing, replace, onClose, onDone }: { member: Member; existing: Installment[]; replace?: Installment[]; onClose: () => void; onDone: () => void }) {
  // replace = "Refazer parcelas em aberto": cancela essas (ficam no histórico como canceladas) e lança as novas no lugar
  const replaceSum = (replace ?? []).reduce((s, i) => s + i.amount_cents, 0);
  const total = replace ? replaceSum : member.acquisition_cents ?? null;
  const [entrada, setEntrada] = useState('');
  const [entradaDue, setEntradaDue] = useState('');
  const [count, setCount] = useState('10');
  const [value, setValue] = useState('');
  const [first, setFirst] = useState('');
  const [saving, setSaving] = useState(false);
  const start = existing.reduce((m, i) => Math.max(m, i.number), 0) + 1;
  const [entPct, setEntPct] = useState(replace ? '0' : '25');
  const n = Math.max(0, Math.min(120, Number(count) || 0));
  const v = parseBRL(value);
  const e = parseBRL(entrada);
  const sum = (e ?? 0) + (v ?? 0) * n;
  function fillFromContract() {
    if (!total) return;
    const nn = Math.max(1, Math.min(120, Number(count) || 10));
    const pct = Math.max(0, Math.min(100, Number(entPct) || 0)) / 100;
    const ent = Math.round(total * pct);
    const per = Math.floor((total - ent) / nn);
    // centavos que sobram vão para a entrada (ou para a 1ª parcela, sem entrada) — soma exata = total
    const sobra = total - ent - per * nn;
    if (ent > 0) { setEntrada(maskMoney(String(ent + sobra))); setValue(maskMoney(String(per))); }
    else { setEntrada(''); setValue(maskMoney(String(per + (sobra ? 0 : 0)))); if (sobra) toast.message(`Sobram ${brl(sobra)} de arredondamento: ajuste a 1ª parcela pelo lápis depois.`); }
    setCount(String(nn));
  }
  async function save() {
    if (n > 0 && (!v || !first)) { toast.error('Informe o valor e o 1º vencimento das parcelas.'); return; }
    if (e && !entradaDue) { toast.error('Informe o vencimento da entrada.'); return; }
    if (e && existing.some((i) => i.number === 0 && !(replace ?? []).some((r) => r.id === i.id))) { toast.error('Este sócio já tem parcela de entrada.'); return; }
    const rows: { member_id: string; number: number; due_date: string; amount_cents: number; label?: string }[] = [];
    if (e) rows.push({ member_id: member.id, number: replace?.some((r) => r.number === 0) ? start + n : 0, due_date: entradaDue, amount_cents: e, label: 'Entrada' });
    for (let k = 0; k < n; k += 1) {
      const d = new Date(`${first}T12:00:00`);
      const day = d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + k);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
      rows.push({ member_id: member.id, number: start + k, due_date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, amount_cents: v!, label: `Parcela ${k + 1}/${n}` });
    }
    if (!rows.length) { toast.error('Nada para gerar.'); return; }
    setSaving(true);
    if (replace?.length) {
      const { error: ce } = await getSupabase().from('soc_installments').update({ status: 'cancelada' }).in('id', replace.map((r) => r.id)).eq('status', 'aberta');
      if (ce) { setSaving(false); toast.error('Não foi possível cancelar as parcelas antigas', { description: dbError(ce.message) }); return; }
    }
    const { error } = await getSupabase().from('soc_installments').insert(rows);
    setSaving(false);
    if (error) { toast.error('Não foi possível gerar', { description: dbError(error.message) }); return; }
    toast.success(`${rows.length} parcela(s) lançada(s)`);
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} title={replace ? 'Refazer parcelas em aberto' : 'Gerar parcelas de aquisição'} widthClass="max-w-xl">
      {replace && (
        <Notice tone="warn">{replace.length} parcela(s) em aberto, total <b>{brl(replaceSum)}</b>, vão ficar <b>canceladas</b> (continuam no histórico) e as novas entram no lugar.
          Parcela com Pix/boleto em aberto não entra aqui: cancele a cobrança antes.</Notice>
      )}
      {total != null && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] p-3 text-sm">
          <span className="text-[var(--color-text-secondary)]">Valor contratado: <b className="text-[var(--color-text-primary)]">{brl(total)}</b></span>
          <span className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-xs text-[var(--color-text-secondary)]">Entrada<input className={`${inputCls} h-8 w-16`} inputMode="numeric" value={entPct} onChange={(x) => setEntPct(onlyDigits(x.target.value).slice(0, 3))} />%</label>
            <Button size="sm" variant="outline" onClick={fillFromContract}>Dividir em {count || 10}x</Button>
          </span>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Entrada (opcional)<input className={inputCls} inputMode="decimal" value={entrada} onChange={(x) => setEntrada(maskMoney(x.target.value))} placeholder="R$ 0,00" /></label>
        <label className={labelCls}>Vencimento da entrada<input className={inputCls} type="date" value={entradaDue} onChange={(x) => setEntradaDue(x.target.value)} /></label>
        <label className={labelCls}>Quantidade de parcelas<input className={inputCls} inputMode="numeric" value={count} onChange={(x) => setCount(onlyDigits(x.target.value).slice(0, 3))} /></label>
        <label className={labelCls}>Valor de cada parcela<input className={inputCls} inputMode="decimal" value={value} onChange={(x) => setValue(maskMoney(x.target.value))} placeholder="R$ 0,00" /></label>
        <label className={labelCls}>1º vencimento<input className={inputCls} type="date" value={first} onChange={(x) => setFirst(x.target.value)} /></label>
        <div className="flex flex-col justify-end text-sm text-[var(--color-text-secondary)]">Total: <b className="text-lg text-[var(--color-text-primary)]">{brl(sum)}</b>{total != null && sum !== total && sum > 0 && <span className="text-xs text-[var(--color-error)]">Diferente do contratado ({brl(total)})</span>}</div>
      </div>
      <p className="mt-2 text-xs text-[var(--color-text-muted)]">Começam no nº {start}. Vencimento mensal no mesmo dia (último dia do mês quando o dia não existir).</p>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button><Button onClick={() => void save()} loading={saving}>Lançar parcelas</Button></div>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------ documentos
export function DocumentsTab({ ctx, addendum }: { ctx: Ctx; addendum?: Addendum | null }) {
  const { member, deps, canManage, nameOf } = ctx;
  const [docs, setDocs] = useState<SocDoc[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState('contrato_assinado');
  const [title, setTitle] = useState('');
  const [dep, setDep] = useState('');
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<SocDoc | null>(null);
  const [reason, setReason] = useState('');
  async function load() {
    const { data } = await getSupabase().from('soc_member_documents').select('id, kind, title, path, sha256, size_bytes, mime, uploaded_by, uploaded_at, deleted_at, dependent_id, delete_reason').eq('member_id', member.id).order('uploaded_at', { ascending: false });
    setDocs((data ?? []) as SocDoc[]);
  }
  useEffect(() => { void load(); }, [member.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function upload() {
    if (!file) { toast.error('Escolha o arquivo.'); return; }
    const t = title.trim() || MEMBER_DOC_KIND[kind];
    setBusy(true);
    try {
      const org = await currentOrgId();
      if (!org) throw new Error('Sessão sem organização.');
      const up = await uploadSocFile(org, 'socios', member.id, file);
      const { error } = await getSupabase().from('soc_member_documents').insert({ member_id: member.id, kind, title: t, dependent_id: dep || null, ...up });
      if (error) throw new Error(dbError(error.message));
      toast.success('Documento anexado');
      setFile(null); setTitle(''); setDep('');
      void load(); ctx.reload();
    } catch (e) { toast.error('Não foi possível anexar', { description: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  }
  async function open(d: SocDoc) {
    void getSupabase().rpc('soc_doc_opened', { p_doc: d.id });
    await openSocFile(d.path, d.title);
  }
  async function remove() {
    if (!del) return;
    const { error } = await getSupabase().from('soc_member_documents').update({ deleted_at: new Date().toISOString(), delete_reason: reason.trim() }).eq('id', del.id);
    if (error) { toast.error('Não foi possível excluir', { description: dbError(error.message) }); return; }
    setDel(null); setReason(''); void load(); ctx.reload();
  }
  const live = (docs ?? []).filter((d) => !d.deleted_at);
  return (
    <Card title="Documentos" icon={<FileText className="h-4 w-4" />}>
      <MemberDocsGenerator member={member} plan={ctx.plan} deps={deps} addendum={addendum ?? null} canCpf={ctx.canCpf} />
      {member.recad_submission_id && <div className="mb-3"><Notice>Fotos e documentos enviados no recadastramento: <Link className="font-semibold text-[var(--accent-primary)] underline" to={`/recadastramentos?id=${member.recad_submission_id}`}>abrir na Central de Recadastramento</Link>.</Notice></div>}
      {docs === null ? <div className="text-sm text-[var(--color-text-muted)]">Carregando…</div> : live.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhum documento anexado aqui.</div> : (
        <ul className="flex flex-col gap-2">
          {live.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] px-3 py-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-[var(--color-text-primary)]">{d.title}</div>
                <div className="truncate text-xs text-[var(--color-text-muted)]">{MEMBER_DOC_KIND[d.kind] ?? d.kind}{d.dependent_id ? ` · ${deps.find((x) => x.id === d.dependent_id)?.name ?? 'dependente'}` : ''} · {fmtDateTime(d.uploaded_at)} · {nameOf(d.uploaded_by)} · SHA-256 {d.sha256.slice(0, 12)}…</div>
              </div>
              <Button size="sm" variant="outline" onClick={() => void open(d)}>Abrir</Button>
              {canManage && <Button size="sm" variant="ghost" onClick={() => { setDel(d); setReason(''); }}>Excluir</Button>}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <div className="mt-4 grid gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] p-3 @min-[800px]/mem:grid-cols-4">
          <Field label="Tipo"><Select value={kind} onChange={setKind} options={MEMBER_DOC_KIND} /></Field>
          <Field label="Título"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={MEMBER_DOC_KIND[kind]} /></Field>
          <Field label="Dependente (opcional)"><select className={inputCls} value={dep} onChange={(e) => setDep(e.target.value)}><option value="">—</option>{deps.filter((d) => d.status === 'ativo').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <Field label="Arquivo (PDF/imagem, até 15 MB)"><input className="text-xs text-[var(--color-text-secondary)]" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          <div className="flex justify-end @min-[800px]/mem:col-span-4"><Button onClick={() => void upload()} loading={busy}><Upload className="h-4 w-4" /> Anexar</Button></div>
        </div>
      )}
      <p className="mt-2 text-xs text-[var(--color-text-muted)]">Cada arquivo guarda o SHA-256; abrir um documento fica registrado no histórico.</p>
      {del && (
        <Dialog open onClose={() => setDel(null)} title="Excluir documento">
          <p className="text-sm text-[var(--color-text-secondary)]">“{del.title}” sai da lista; o arquivo e o registro ficam guardados (exclusão lógica).</p>
          <label className={`${labelCls} mt-3`}>Motivo<input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setDel(null)}>Cancelar</Button><Button variant="destructive" disabled={reason.trim().length < 3} onClick={() => void remove()}>Excluir</Button></div>
        </Dialog>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ aceites / aditivos
export function AddendumTab({ ctx, addendum }: { ctx: Ctx; addendum: Addendum | null }) {
  const { member, deps, canManage, nameOf } = ctx;
  const [acc, setAcc] = useState<Acceptance[]>([]);
  const [act, setAct] = useState<'enviado' | 'recusado' | 'aceito' | 'revogar_aceite' | null>(null);
  const [form, setForm] = useState({ method: 'assinatura_digital', at: '', evidence: '', motivo: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getSupabase().from('soc_addendum_acceptances').select('id, member_id, addendum_id, accepted_at, method, evidence, addendum_version, addendum_sha256, dependents_validated, registered_by, created_at, revoked_at, revoke_reason, signature_code, sign_ip, sign_user_agent, sign_auth, accept_text, passport, presented_sha256, signed_sha256, document_id').eq('member_id', member.id).order('created_at', { ascending: false })
      .then(({ data }) => setAcc((data ?? []) as Acceptance[]));
  }, [member.id, member.addendum_status]);
  const validated = deps.filter((d) => d.status === 'ativo' && d.doc_status === 'conferido').length;
  const notValidated = deps.filter((d) => d.status === 'ativo' && d.doc_status !== 'conferido').length;
  const activeAcc = acc.find((a) => !a.revoked_at && a.addendum_id === addendum?.id) ?? null;
  const app = addendum ? addendumApplicability(addendum.status, !!activeAcc, addendum.phase1_opened_on) : 'simulacao';
  const total = addendum?.holder_cents != null && addendum.dependent_cents != null ? maintenanceCents(addendum.holder_cents, addendum.dependent_cents, validated) : null;
  const first = addendum ? firstChargeMonth(addendum.phase1_opened_on, activeAcc?.accepted_at ?? null) : null;
  const APP_TEXT = { simulacao: 'Simulação (aditivo não publicado)', aguardando_aceite: 'Aguardando aceite individual', aguardando_abertura: 'Aceito — aguardando abertura da 1ª fase', aplicavel: 'Aplicável ao contrato' };
  async function go() {
    if (!addendum || !act) return;
    setBusy(true);
    const p: Record<string, unknown> = act === 'aceito' ? { method: form.method, evidence: form.evidence, accepted_at: form.at ? new Date(form.at).toISOString() : null } : { motivo: form.motivo };
    const { error } = await getSupabase().rpc('soc_member_addendum', { p_member: member.id, p_addendum: addendum.id, p_action: act, p });
    setBusy(false);
    if (error) { toast.error('Não foi possível registrar', { description: dbError(error.message) }); return; }
    toast.success('Registrado no histórico');
    setAct(null); setForm({ method: 'assinatura_digital', at: '', evidence: '', motivo: '' });
    ctx.reload();
  }
  if (!addendum) {
    return <Card title="Aceites / aditivos"><div className="text-sm text-[var(--color-text-secondary)]">Situação: <Pill l={ADDENDUM[member.addendum_status]} /> — não há aditivo em andamento para o produto deste sócio. O contrato original continua valendo.</div></Card>;
  }
  const published = addendum.status === 'publicado_aceite';
  return (
    <div className="flex flex-col gap-4">
      <Card title="Aditivo do produto" actions={<Pill l={ADDENDUM_DOC[addendum.status]} />}>
        <div className="text-sm font-semibold text-[var(--color-text-primary)]">{addendum.title}</div>
        <div className="text-xs text-[var(--color-text-muted)]">{addendum.version_label}</div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm"><span className="text-[var(--color-text-secondary)]">Situação deste sócio:</span><Pill l={ADDENDUM[member.addendum_status]} /><span className="text-[var(--color-text-secondary)]">· {APP_TEXT[app]}</span></div>
        {!published && <div className="mt-3"><Notice tone="warn">{addendum.status === 'minuta_revisao' ? 'MINUTA pendente de revisão jurídica.' : 'Aprovado pelo jurídico, ainda não publicado.'} Não é possível registrar aceite nem cobrar. Quem não aderir continua só com o contrato original.</Notice></div>}
        {/* revogar vale também com o aditivo em minuta (aceite feito pelo portal), 05/12/2026 */}
        {canManage && !published && activeAcc && <div className="mt-3"><Button size="sm" variant="outline" onClick={() => setAct('revogar_aceite')}>Revogar aceite</Button></div>}
        {canManage && published && (
          <div className="mt-3 flex flex-wrap gap-2">
            {!activeAcc && <Button size="sm" variant="outline" onClick={() => setAct('enviado')}>Marcar como enviado</Button>}
            {!activeAcc && <Button size="sm" onClick={() => setAct('aceito')}><Check className="h-3.5 w-3.5" /> Registrar aceite</Button>}
            {!activeAcc && <Button size="sm" variant="outline" onClick={() => setAct('recusado')}>Registrar recusa</Button>}
            {activeAcc && <Button size="sm" variant="outline" onClick={() => setAct('revogar_aceite')}>Revogar aceite</Button>}
          </div>
        )}
      </Card>
      <Card title={app === 'aplicavel' ? 'Manutenção calculada' : 'Simulação da manutenção (não é cobrança)'}>
        {total == null ? <div className="text-sm text-[var(--color-text-muted)]">Valores do aditivo não cadastrados.</div> : (
          <>
            <div className="flex flex-wrap items-baseline gap-3 text-sm text-[var(--color-text-secondary)]">
              {brl(addendum.holder_cents)} + {brl(addendum.dependent_cents)} × {validated} dependente(s) validado(s) =
              <span className="text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">{brl(total)}</span>/mês
            </div>
            <ul className="mt-2 flex flex-col gap-1 text-xs text-[var(--color-text-secondary)]">
              {notValidated > 0 && <li>• {notValidated} dependente(s) sem documentação conferida não entram na conta.</li>}
              <li>• Primeiro mês exigível: {first ? <b className="text-[var(--color-text-primary)]">{fmtMonth(first)}</b> : 'só depois da abertura real da 1ª fase (ainda não registrada)'}; sem cobrança retroativa.</li>
              <li>• O CRM não gera esta cobrança automaticamente.</li>
            </ul>
          </>
        )}
      </Card>
      <Card title="Aceites registrados">
        {acc.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhum.</div> : (
          <ul className="flex flex-col gap-2 text-sm">
            {acc.map((a) => (
              <li key={a.id} className="rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-3">
                <div className="flex flex-wrap items-center gap-2"><b className="text-[var(--color-text-primary)]">{ACCEPT_METHOD[a.method] ?? a.method}</b> em {fmtDateTime(a.accepted_at)} {a.revoked_at ? <Pill l={{ label: 'Revogado', tone: 'bad' }} /> : <Pill l={{ label: 'Válido', tone: 'ok' }} />}</div>
                <div className="text-xs text-[var(--color-text-secondary)]">Evidência: {a.evidence} · versão {a.addendum_version ?? '—'} · SHA-256 {a.addendum_sha256?.slice(0, 12) ?? '—'}… · {a.dependents_validated} dependente(s) validado(s) · registrado por {nameOf(a.registered_by)}</div>
                {a.revoked_at && <div className="text-xs text-[var(--color-error)]">Revogado em {fmtDateTime(a.revoked_at)}: {a.revoke_reason}</div>}
                {a.signature_code && (
                  <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] p-2 text-xs">
                    <dt className="text-[var(--color-text-muted)]">Assinatura eletrônica</dt><dd className="font-mono font-semibold">{a.signature_code}</dd>
                    <dt className="text-[var(--color-text-muted)]">Autenticação</dt><dd>{a.sign_auth === 'senha+codigo_email' ? 'Senha do portal + código por e-mail' : 'Senha do portal + código por WhatsApp'}</dd>
                    <dt className="text-[var(--color-text-muted)]">IP / navegador</dt><dd className="break-words">{a.sign_ip ?? '—'} · {a.sign_user_agent ?? '—'}</dd>
                    <dt className="text-[var(--color-text-muted)]">Passaporte</dt><dd>{a.passport ?? '—'}</dd>
                    <dt className="text-[var(--color-text-muted)]">Texto aceito</dt><dd>{a.accept_text}</dd>
                    <dt className="text-[var(--color-text-muted)]">SHA-256 apresentado</dt><dd className="break-all font-mono">{a.presented_sha256}</dd>
                    <dt className="text-[var(--color-text-muted)]">SHA-256 do PDF assinado</dt><dd className="break-all font-mono">{a.signed_sha256}</dd>
                    <dd className="col-span-2 text-[var(--color-text-muted)]">O PDF assinado (com o relatório de evidências na última página) está na aba Documentos do sócio.</dd>
                  </dl>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {act && (
        <Dialog open onClose={() => { if (!busy) setAct(null); }} title={act === 'aceito' ? 'Registrar aceite individual' : act === 'enviado' ? 'Aditivo enviado ao sócio' : act === 'recusado' ? 'Registrar recusa' : 'Revogar aceite'}>
          {act === 'aceito' ? (
            <div className="grid gap-3">
              <label className={labelCls}>Forma do aceite<select className={inputCls} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{Object.entries(ACCEPT_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className={labelCls}>Data e hora do aceite<input className={inputCls} type="datetime-local" value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} /></label>
              <label className={labelCls}>Evidência (protocolo, link da assinatura, nº do documento)<input className={inputCls} value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} maxLength={500} /></label>
              <p className="text-xs text-[var(--color-text-muted)]">Fica guardado com a versão e o hash do aditivo e a quantidade de dependentes validados hoje ({validated}).</p>
            </div>
          ) : <label className={labelCls}>Motivo / observação{act === 'revogar_aceite' ? ' (obrigatório)' : ''}<input className={inputCls} value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} maxLength={300} /></label>}
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setAct(null)} disabled={busy}>Cancelar</Button>
            <Button loading={busy} disabled={(act === 'aceito' && form.evidence.trim().length < 3) || (act === 'revogar_aceite' && form.motivo.trim().length < 5)} onClick={() => void go()}>Confirmar</Button></div>
        </Dialog>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ acesso facial
export function FacialTab({ ctx, onChanged }: { ctx: Ctx; onChanged: (m: Member) => void }) {
  const { member, canManage } = ctx;
  async function set(v: FacialStatus) {
    const { data, error } = await getSupabase().from('soc_members').update({ facial_status: v }).eq('id', member.id).select(MEMBER_SELECT).single();
    if (error) { toast.error('Não foi possível alterar', { description: dbError(error.message) }); return; }
    toast.success(`Cadastro facial: ${FACIAL[v].label}`);
    onChanged(data as Member);
  }
  return (
    <Card title="Acesso facial e QR" icon={<ScanFace className="h-4 w-4" />}>
      <Notice tone="warn">Integração com o controle de acesso (Control iD): <b>não configurada</b>. O status abaixo é informado pela equipe — o CRM não confirma cadastro no aparelho. QR/link de acesso não é publicado enquanto não houver endpoint autorizado.</Notice>
      <div className="mt-3 grid gap-3 @min-[700px]/mem:grid-cols-2">
        <Field label="Cadastro facial (informado pela equipe)"><Select value={member.facial_status} onChange={(v) => void set(v as FacialStatus)} options={Object.fromEntries(Object.entries(FACIAL).map(([k, v]) => [k, v.label]))} disabled={!canManage} /></Field>
        <Field label="QR / link de acesso"><input className={inputCls} value="Indisponível (sem integração)" disabled /></Field>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ histórico
export function HistoryTab({ ctx }: { ctx: Ctx }) {
  const { member, events, nameOf } = ctx;
  const [note, setNote] = useState(false);
  const fmt = (k: string, v: unknown) => (v == null || v === '' ? '—' : k === 'acquisition_cents' || k === 'amount_cents' ? brl(Number(v)) : String(v));
  return (
    <Card title="Histórico" icon={<History className="h-4 w-4" />} actions={<Button size="sm" variant="outline" onClick={() => setNote(true)}><StickyNote className="h-3.5 w-3.5" /> Registrar observação</Button>}>
      {events.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Sem registros.</div> : (
        <ul className="flex flex-col gap-2 text-sm">
          {events.map((e) => {
            const campos = (e.meta?.campos ?? null) as Record<string, { de: unknown; para: unknown }> | null;
            return (
              <li key={e.id} className="border-b border-[var(--color-border-soft)] pb-2 last:border-b-0">
                <div className="text-xs text-[var(--color-text-muted)]">{fmtDateTime(e.at)} · {e.actor ? nameOf(e.actor) : 'sistema'}</div>
                <div className="break-words text-[var(--color-text-primary)]">{withReason(e)}</div>
                {campos && <ul className="mt-1 text-xs text-[var(--color-text-secondary)]">{Object.entries(campos).map(([k, v]) => <li key={k}>{FIELD[k] ?? k}: {fmt(k, v?.de)} → {fmt(k, v?.para)}</li>)}</ul>}
              </li>
            );
          })}
        </ul>
      )}
      {note && <NoteDialog row={member} onClose={() => setNote(false)} onSaved={ctx.reload} />}
    </Card>
  );
}

export { DEP_COLS, boxCls };
