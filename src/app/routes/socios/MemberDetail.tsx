import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, CalendarPlus, Check, History, MessageCircle, Pencil, Plus, RotateCcw, Trash2, UserRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getSupabase } from '@/lib/supabase';
import { formatPhoneDisplay } from '@/lib/phone';
import {
  MEMBER_COLS, MSTATUS, REL, STATUS_ORDER, StatusBadge, boxCls, brl, cpfValid, dbError, eventText, fmtCpf, fmtDate, fmtDateTime,
  inputCls, instState, labelCls, maskCpf, onlyDigits, parseBRL,
  type Dependent, type Installment, type Member, type MemberStatus, type Plan, type SocEvent,
} from './sociosShared';

const INST_LABEL = { paga: 'Paga', cancelada: 'Cancelada', vencida: 'Vencida', aberta: 'A vencer' } as const;
const INST_COLOR = { paga: 'text-[var(--color-success)]', cancelada: 'text-[var(--color-text-muted)] line-through', vencida: 'text-[var(--color-error)]', aberta: 'text-[var(--color-text-secondary)]' } as const;

export default function MemberDetail({ member, plan, canManage, nameOf, onBack, onEdit, onChanged }: {
  member: Member; plan: Plan | null; canManage: boolean; nameOf: (uid: string | null) => string;
  onBack: () => void; onEdit: () => void; onChanged: (m: Member) => void;
}) {
  const [deps, setDeps] = useState<Dependent[] | null>(null);
  const [inst, setInst] = useState<Installment[]>([]);
  const [events, setEvents] = useState<SocEvent[]>([]);
  const [depEdit, setDepEdit] = useState<Dependent | 'new' | null>(null);
  const [depDelete, setDepDelete] = useState<Dependent | null>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sb = getSupabase();
    const [{ data: d }, { data: i }, { data: e }] = await Promise.all([
      sb.from('soc_dependents').select('id, member_id, name, cpf, birth_date, relationship').eq('member_id', member.id).order('created_at'),
      sb.from('soc_installments').select('id, member_id, number, due_date, amount_cents, status, paid_at').eq('member_id', member.id).order('number'),
      sb.from('soc_events').select('id, kind, meta, actor, at').eq('member_id', member.id).order('at', { ascending: false }).limit(30),
    ]);
    setDeps((d ?? []) as Dependent[]);
    setInst((i ?? []) as Installment[]);
    setEvents((e ?? []) as SocEvent[]);
  }, [member.id]);
  useEffect(() => { void load(); }, [load, member.updated_at]);

  async function setStatus(status: MemberStatus) {
    if (status === member.status) return;
    setBusy(true);
    const { data, error } = await getSupabase().from('soc_members').update({ status }).eq('id', member.id).select(MEMBER_COLS).single();
    setBusy(false);
    if (error) { toast.error('Não foi possível mudar a situação', { description: dbError(error.message) }); return; }
    toast.success(`Situação: ${MSTATUS[status].label}`);
    onChanged(data as Member);
  }

  async function setInstStatus(i: Installment, status: Installment['status']) {
    const { error } = await getSupabase().from('soc_installments').update({ status }).eq('id', i.id);
    if (error) { toast.error('Não foi possível alterar a parcela', { description: dbError(error.message) }); return; }
    void load();
  }

  async function removeDep(d: Dependent) {
    const { error } = await getSupabase().from('soc_dependents').delete().eq('id', d.id);
    if (error) { toast.error('Não foi possível retirar', { description: dbError(error.message) }); return; }
    setDepDelete(null);
    toast.success('Dependente retirado');
    void load();
  }

  const open = inst.filter((i) => ['aberta', 'vencida'].includes(instState(i)));
  const late = inst.filter((i) => instState(i) === 'vencida');
  const paidSum = inst.filter((i) => i.status === 'paga').reduce((s, i) => s + i.amount_cents, 0);
  const openSum = open.reduce((s, i) => s + i.amount_cents, 0);
  const wa = member.holder_phone ? `https://wa.me/${member.holder_phone.length <= 11 ? `55${member.holder_phone}` : member.holder_phone}` : null;

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <button type="button" onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] @min-[1000px]/soc:hidden">
            <ArrowLeft className="h-3.5 w-3.5" /> Voltar à lista
          </button>
          <div className="text-xs text-[var(--color-text-muted)]">{member.titulo ? `Título ${member.titulo}` : 'Sem nº de título'}</div>
          <h2 className="truncate text-xl font-bold text-[var(--color-text-primary)]">{member.holder_name}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge status={member.status} />
            {member.recad_submission_id && <span className="rounded-full bg-[var(--color-accent-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-primary)]">Veio do recadastramento</span>}
            {late.length > 0 && <span className="rounded-full bg-[rgba(239,68,68,0.12)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-error)]">{late.length} parcela{late.length > 1 ? 's' : ''} vencida{late.length > 1 ? 's' : ''}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {wa && <a href={wa} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><MessageCircle className="h-4 w-4" /> WhatsApp</a>}
          {member.contact_id && <Link to={`/contacts/${member.contact_id}`} className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><UserRound className="h-4 w-4" /> Contato</Link>}
          {canManage && <Button variant="outline" onClick={onEdit}><Pencil className="h-4 w-4" /> Editar</Button>}
        </div>
      </div>

      {canManage && (
        <div className={`${boxCls} flex flex-wrap items-center gap-2 p-3`}>
          <span className="text-sm font-medium text-[var(--color-text-secondary)]">Mudar situação:</span>
          {STATUS_ORDER.map((s) => (
            <button key={s} type="button" disabled={busy} onClick={() => void setStatus(s)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${s === member.status ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] text-[var(--color-text-primary)]' : 'border-[var(--color-border-card)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]'}`}>
              <span className="h-2 w-2 rounded-full" style={{ background: MSTATUS[s].dot }} aria-hidden />{MSTATUS[s].label}
            </button>
          ))}
        </div>
      )}

      <div className={`${boxCls} grid gap-x-6 gap-y-3 p-4 text-sm @min-[640px]/soc:grid-cols-3`}>
        {[
          ['CPF', fmtCpf(member.holder_cpf)], ['Nascimento', fmtDate(member.holder_birth) || '—'],
          ['Celular', member.holder_phone ? formatPhoneDisplay(member.holder_phone) : '—'], ['E-mail', member.holder_email || '—'],
          ['Plano', plan?.name ?? '—'], ['Pessoas', member.people_count ? String(member.people_count) : '—'],
          ['Início', fmtDate(member.start_date) || '—'], ['Renovação', fmtDate(member.renewal_date) || '—'], ['Endereço', member.address || '—'],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0"><div className="text-xs text-[var(--color-text-muted)]">{k}</div><div className="break-words font-medium text-[var(--color-text-primary)]">{v}</div></div>
        ))}
        {member.notes && <div className="@min-[640px]/soc:col-span-3"><div className="text-xs text-[var(--color-text-muted)]">Observações internas</div><div className="whitespace-pre-wrap text-[var(--color-text-primary)]">{member.notes}</div></div>}
      </div>

      <section className={`${boxCls} p-4`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Dependentes {deps && <span className="font-normal text-[var(--color-text-muted)]">({deps.length})</span>}</h3>
          {canManage && <Button size="sm" variant="outline" onClick={() => setDepEdit('new')}><Plus className="h-3.5 w-3.5" /> Incluir</Button>}
        </div>
        {deps === null ? <div className="text-sm text-[var(--color-text-muted)]">Carregando…</div>
          : deps.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhum dependente.</div>
          : (
            <div className="flex flex-col gap-2">
              {deps.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1"><div className="font-medium text-[var(--color-text-primary)]">{d.name}</div>
                    <div className="text-xs text-[var(--color-text-muted)]">{REL[d.relationship] ?? d.relationship}{d.birth_date ? ` · ${fmtDate(d.birth_date)}` : ''}{d.cpf ? ` · CPF ${fmtCpf(d.cpf)}` : ''}</div></div>
                  {canManage && <div className="flex gap-1">
                    <Button size="icon" variant="ghost" aria-label={`Editar ${d.name}`} onClick={() => setDepEdit(d)}><Pencil /></Button>
                    <Button size="icon" variant="ghost" aria-label={`Retirar ${d.name}`} onClick={() => setDepDelete(d)}><Trash2 /></Button>
                  </div>}
                </div>
              ))}
            </div>
          )}
      </section>

      <section className={`${boxCls} p-4`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Parcelas do contrato</h3>
            {inst.length > 0 && <div className="text-xs text-[var(--color-text-muted)]">Pago {brl(paidSum)} · Em aberto {brl(openSum)}{late.length ? ` · ${late.length} vencida(s)` : ''}</div>}
          </div>
          {canManage && <Button size="sm" variant="outline" onClick={() => setGenOpen(true)}><CalendarPlus className="h-3.5 w-3.5" /> Gerar parcelas</Button>}
        </div>
        {inst.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhuma parcela lançada.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead><tr className="text-left text-xs text-[var(--color-text-muted)]"><th className="py-2 pr-2 font-medium">Parcela</th><th className="py-2 pr-2 font-medium">Vencimento</th><th className="py-2 pr-2 text-right font-medium">Valor</th><th className="py-2 pr-2 font-medium">Situação</th><th className="py-2" /></tr></thead>
              <tbody>
                {inst.map((i) => {
                  const st = instState(i);
                  return (
                    <tr key={i.id} className="border-t border-[var(--color-border-soft)]">
                      <td className="py-2 pr-2 text-[var(--color-text-primary)]">{i.number === 0 ? 'Entrada' : `${i.number}ª`}</td>
                      <td className="py-2 pr-2 text-[var(--color-text-secondary)]">{fmtDate(i.due_date)}</td>
                      <td className="py-2 pr-2 text-right font-medium text-[var(--color-text-primary)]">{brl(i.amount_cents)}</td>
                      <td className={`py-2 pr-2 font-semibold ${INST_COLOR[st]}`}>{INST_LABEL[st]}{i.paid_at ? ` em ${fmtDate(i.paid_at)}` : ''}</td>
                      <td className="py-1 text-right">
                        {canManage && (i.status === 'aberta' ? (
                          <span className="inline-flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => void setInstStatus(i, 'paga')}><Check className="h-3.5 w-3.5" /> Paga</Button>
                            <Button size="icon" variant="ghost" aria-label="Cancelar parcela" onClick={() => void setInstStatus(i, 'cancelada')}><X /></Button>
                          </span>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => void setInstStatus(i, 'aberta')}><RotateCcw className="h-3.5 w-3.5" /> Reabrir</Button>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${boxCls} p-4`}>
        <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--color-text-primary)]"><History className="h-4 w-4" /> Histórico</h3>
        {events.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Sem registros.</div> : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2"><span className="text-[var(--color-text-muted)]">{fmtDateTime(e.at)}</span><span className="text-[var(--color-text-primary)]">{eventText(e)}</span>{e.actor && <span className="text-[var(--color-text-muted)]">· {nameOf(e.actor)}</span>}</li>
            ))}
          </ul>
        )}
      </section>

      {depEdit && <DependentDialog memberId={member.id} dep={depEdit === 'new' ? null : depEdit} onClose={() => setDepEdit(null)} onSaved={() => { setDepEdit(null); void load(); }} />}
      {depDelete && (
        <Dialog open onClose={() => setDepDelete(null)} title="Retirar dependente">
          <p className="text-sm text-[var(--color-text-secondary)]">Retirar <b className="text-[var(--color-text-primary)]">{depDelete.name}</b> deste sócio? Fica registrado no histórico.</p>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setDepDelete(null)}>Cancelar</Button><Button variant="destructive" onClick={() => void removeDep(depDelete)}>Retirar</Button></div>
        </Dialog>
      )}
      {genOpen && <GenerateDialog member={member} plan={plan} existing={inst} onClose={() => setGenOpen(false)} onDone={() => { setGenOpen(false); void load(); }} />}
    </div>
  );
}

function DependentDialog({ memberId, dep, onClose, onSaved }: { memberId: string; dep: Dependent | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(dep?.name ?? '');
  const [cpf, setCpf] = useState(maskCpf(dep?.cpf ?? ''));
  const [birth, setBirth] = useState(dep?.birth_date ?? '');
  const [rel, setRel] = useState(dep?.relationship ?? 'filho');
  const [saving, setSaving] = useState(false);
  async function save() {
    const c = onlyDigits(cpf);
    if (name.trim().length < 3) { toast.error('Informe o nome.'); return; }
    if (c && !cpfValid(c)) { toast.error('CPF inválido.'); return; }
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
    <Dialog open onClose={() => { if (!saving) onClose(); }} title={dep ? 'Editar dependente' : 'Incluir dependente'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={`${labelCls} sm:col-span-2`}>Nome<input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus /></label>
        <label className={labelCls}>Parentesco
          <select className={inputCls} value={rel} onChange={(e) => setRel(e.target.value)}>{Object.entries(REL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className={labelCls}>Nascimento<input className={inputCls} type="date" value={birth} onChange={(e) => setBirth(e.target.value)} /></label>
        <label className={`${labelCls} sm:col-span-2`}>CPF (opcional)<input className={inputCls} inputMode="numeric" value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} /></label>
      </div>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button><Button onClick={() => void save()} loading={saving}>Salvar</Button></div>
    </Dialog>
  );
}

// Gera entrada (opcional) + N parcelas mensais a partir do 1º vencimento.
function GenerateDialog({ member, plan, existing, onClose, onDone }: { member: Member; plan: Plan | null; existing: Installment[]; onClose: () => void; onDone: () => void }) {
  const total = plan?.price_cents ?? null;
  const [entrada, setEntrada] = useState('');
  const [entradaDue, setEntradaDue] = useState('');
  const [count, setCount] = useState('10');
  const [value, setValue] = useState('');
  const [first, setFirst] = useState('');
  const [saving, setSaving] = useState(false);
  const start = existing.reduce((m, i) => Math.max(m, i.number), 0) + 1;
  const n = Math.max(0, Math.min(120, Number(count) || 0));
  const v = parseBRL(value);
  const e = parseBRL(entrada);
  const sum = (e ?? 0) + (v ?? 0) * n;

  function fillFromPlan() {
    if (!total) return;
    const ent = Math.round(total * 0.25);
    setEntrada((ent / 100).toFixed(2).replace('.', ','));
    setValue((Math.round((total - ent) / 10) / 100).toFixed(2).replace('.', ','));
    setCount('10');
  }
  async function save() {
    if (n > 0 && (!v || !first)) { toast.error('Informe o valor e o 1º vencimento das parcelas.'); return; }
    if (e && !entradaDue) { toast.error('Informe o vencimento da entrada.'); return; }
    if (e && existing.some((i) => i.number === 0)) { toast.error('Este sócio já tem parcela de entrada.'); return; }
    const rows: { member_id: string; number: number; due_date: string; amount_cents: number }[] = [];
    if (e) rows.push({ member_id: member.id, number: 0, due_date: entradaDue, amount_cents: e });
    for (let k = 0; k < n; k += 1) {
      const d = new Date(`${first}T12:00:00`);
      const day = d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + k);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
      rows.push({ member_id: member.id, number: start + k, due_date: d.toISOString().slice(0, 10), amount_cents: v! });
    }
    if (!rows.length) { toast.error('Nada para gerar.'); return; }
    setSaving(true);
    const { error } = await getSupabase().from('soc_installments').insert(rows);
    setSaving(false);
    if (error) { toast.error('Não foi possível gerar', { description: dbError(error.message) }); return; }
    toast.success(`${rows.length} parcela(s) lançada(s)`);
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} title="Gerar parcelas" widthClass="max-w-xl">
      {total != null && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] p-3 text-sm">
          <span className="text-[var(--color-text-secondary)]">{plan?.name}: <b className="text-[var(--color-text-primary)]">{brl(total)}</b></span>
          <Button size="sm" variant="outline" onClick={fillFromPlan}>Boleto: entrada 25% + 10x</Button>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Entrada (opcional)<input className={inputCls} inputMode="decimal" value={entrada} onChange={(x) => setEntrada(x.target.value)} placeholder="R$ 0,00" /></label>
        <label className={labelCls}>Vencimento da entrada<input className={inputCls} type="date" value={entradaDue} onChange={(x) => setEntradaDue(x.target.value)} /></label>
        <label className={labelCls}>Quantidade de parcelas<input className={inputCls} inputMode="numeric" value={count} onChange={(x) => setCount(onlyDigits(x.target.value).slice(0, 3))} /></label>
        <label className={labelCls}>Valor de cada parcela<input className={inputCls} inputMode="decimal" value={value} onChange={(x) => setValue(x.target.value)} placeholder="R$ 0,00" /></label>
        <label className={labelCls}>1º vencimento<input className={inputCls} type="date" value={first} onChange={(x) => setFirst(x.target.value)} /></label>
        <div className="flex flex-col justify-end text-sm text-[var(--color-text-secondary)]">Total: <b className="text-lg text-[var(--color-text-primary)]">{brl(sum)}</b></div>
      </div>
      <p className="mt-2 text-xs text-[var(--color-text-muted)]">As parcelas novas começam no nº {start}. Vencimento mensal no mesmo dia (último dia do mês quando o dia não existir).</p>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button><Button onClick={() => void save()} loading={saving}>Lançar parcelas</Button></div>
    </Dialog>
  );
}
