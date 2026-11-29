// Sócios — tipos, rótulos e formatação compartilhados pelas telas do módulo.
// Banco: 20261129100000_socios.sql + 20261129120000_socios_lista.sql.
// Situações SEPARADAS (PROMPT MESTRE): contrato, cadastro, financeiro (calculado das parcelas), acesso (calculado),
// cadastro facial (informado pela equipe até a integração), aditivo e o espelho do Pocket. Nunca juntar num enum só.
import { toast } from 'sonner';

export type ContractStatus = 'rascunho' | 'aguardando_documentos' | 'aguardando_aceite' | 'vigente' | 'encerrado' | 'rescindido' | 'transferido';
export type RegistrationStatus = 'pendente_analise' | 'conferido' | 'documentos_faltantes';
export type FinancialStatus = 'sem_lancamentos' | 'em_dia' | 'inadimplente' | 'acordo';
export type AccessStatus = 'apto' | 'facial_pendente' | 'bloqueado';
export type FacialStatus = 'nao_cadastrado' | 'pendente' | 'cadastrado';
export type AddendumStatus = 'nao_aplicavel' | 'disponivel' | 'enviado' | 'aceito' | 'recusado' | 'revogado';
export type Origin = 'crm' | 'recadastro' | 'importacao' | 'pocket';
export type PlanFamily = 'amai10' | 'infinity' | 'prime' | 'outro';

export interface Plan {
  id: string; name: string; family: PlanFamily; lote: number | null; people_max: number | null;
  price_cents: number | null; term_months: number | null; is_active: boolean;
}
// O CPF do titular NÃO vem na leitura da tabela (privilégio de coluna): só mascarado na lista ou pelo soc_member_cpf.
export interface Member {
  id: string; titulo: string | null; plan_id: string | null;
  contract_status: ContractStatus; registration_status: RegistrationStatus; has_agreement: boolean;
  facial_status: FacialStatus; addendum_status: AddendumStatus; origin: Origin; external_ref: string | null;
  last_sync_at: string | null; pocket_status: string | null;
  holder_name: string; holder_birth: string | null; holder_phone: string | null; holder_email: string | null;
  address: string | null; start_date: string | null; renewal_date: string | null; people_count: number | null; notes: string | null;
  contact_id: string | null; recad_submission_id: string | null; created_at: string; updated_at: string;
}
// Linha calculada da lista (soc_members_page).
export interface MemberRow {
  id: string; titulo: string | null; holder_name: string; cpf_masked: string | null; holder_phone: string | null;
  contact_id: string | null; recad_submission_id: string | null;
  plan_id: string | null; plan_name: string | null; plan_family: PlanFamily | null; plan_lote: number | null;
  people_count: number | null; dep_count: number;
  contract_status: ContractStatus; registration_status: RegistrationStatus; financial_status: FinancialStatus;
  access_status: AccessStatus; facial_status: FacialStatus; addendum_status: AddendumStatus;
  origin: Origin; pocket_status: string | null; divergence: string | null;
  inst_total: number; inst_paid: number; inst_late: number; next_due: string | null; created_at: string;
}
export interface Summary {
  total: number; vigentes: number; pendentes: number; inadimplentes: number; transferidos: number; encerrados: number;
  facial_pendente: number; bloqueados: number; divergencia: number; com_pocket: number;
}
export interface Dependent { id: string; member_id: string; name: string; cpf: string | null; birth_date: string | null; relationship: string }
export interface Installment { id: string; member_id: string; number: number; due_date: string; amount_cents: number; status: 'aberta' | 'paga' | 'cancelada'; paid_at: string | null }
export interface SocEvent { id: string; kind: string; meta: Record<string, unknown>; actor: string | null; at: string }

export const MEMBER_COLS = 'id, titulo, plan_id, contract_status, registration_status, has_agreement, facial_status, addendum_status, origin, external_ref, last_sync_at, pocket_status, holder_name, holder_birth, holder_phone, holder_email, address, start_date, renewal_date, people_count, notes, contact_id, recad_submission_id, created_at, updated_at';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'violet';
type Lbl = { label: string; tone: Tone };
export const CONTRACT: Record<ContractStatus, Lbl> = {
  rascunho: { label: 'Rascunho', tone: 'muted' },
  aguardando_documentos: { label: 'Aguardando documentos', tone: 'warn' },
  aguardando_aceite: { label: 'Aguardando aceite', tone: 'warn' },
  vigente: { label: 'Vigente', tone: 'ok' },
  encerrado: { label: 'Encerrado', tone: 'muted' },
  rescindido: { label: 'Rescindido', tone: 'bad' },
  transferido: { label: 'Transferido', tone: 'violet' },
};
export const CONTRACT_ORDER = Object.keys(CONTRACT) as ContractStatus[];
export const REGISTRATION: Record<RegistrationStatus, Lbl> = {
  pendente_analise: { label: 'Pendente de análise', tone: 'warn' },
  conferido: { label: 'Conferido', tone: 'ok' },
  documentos_faltantes: { label: 'Documentos faltantes', tone: 'bad' },
};
export const FINANCIAL: Record<FinancialStatus, Lbl> = {
  sem_lancamentos: { label: 'Sem parcelas', tone: 'muted' },
  em_dia: { label: 'Em dia', tone: 'ok' },
  inadimplente: { label: 'Inadimplente', tone: 'bad' },
  acordo: { label: 'Acordo', tone: 'info' },
};
export const ACCESS: Record<AccessStatus, Lbl> = {
  apto: { label: 'Apto', tone: 'ok' },
  facial_pendente: { label: 'Facial pendente', tone: 'warn' },
  bloqueado: { label: 'Bloqueado', tone: 'bad' },
};
export const FACIAL: Record<FacialStatus, Lbl> = {
  nao_cadastrado: { label: 'Não cadastrado', tone: 'muted' },
  pendente: { label: 'Pendente', tone: 'warn' },
  cadastrado: { label: 'Cadastrado', tone: 'ok' },
};
export const ADDENDUM: Record<AddendumStatus, Lbl> = {
  nao_aplicavel: { label: 'Não se aplica', tone: 'muted' },
  disponivel: { label: 'Disponível para aceite', tone: 'info' },
  enviado: { label: 'Enviado', tone: 'warn' },
  aceito: { label: 'Aceito', tone: 'ok' },
  recusado: { label: 'Recusado', tone: 'bad' },
  revogado: { label: 'Revogado', tone: 'muted' },
};
export const ORIGIN: Record<Origin, string> = { crm: 'Cadastro no CRM', recadastro: 'Recadastramento', importacao: 'Importação', pocket: 'Pocket' };
export const FAMILY: Record<PlanFamily, string> = { amai10: 'AMAI 10', infinity: 'AMAI Infinity', prime: 'AMAI PRIME', outro: 'Outro / legado' };
export const REL: Record<string, string> = { pai: 'Pai', mae: 'Mãe', sogro: 'Sogro', sogra: 'Sogra', conjuge: 'Cônjuge', filho: 'Filho(a)', outro: 'Outro' };

const TONE_CLS: Record<Tone, string> = {
  ok: 'bg-[rgba(34,197,94,0.12)] text-[var(--color-success)]',
  warn: 'bg-[rgba(245,158,11,0.14)] text-[var(--color-warning,#B45309)]',
  bad: 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]',
  info: 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]',
  muted: 'bg-[var(--color-surface-raised)] text-[var(--color-text-secondary)]',
  violet: 'bg-[rgba(139,92,246,0.14)] text-[#7C3AED] [[data-theme=dark]_&]:text-[#C4B5FD]',
};
const DOT: Record<Tone, string> = { ok: '#22C55E', warn: '#F59E0B', bad: '#EF4444', info: '#3B82F6', muted: '#94A3B8', violet: '#8B5CF6' };

export function Pill({ l, title }: { l: Lbl; title?: string }) {
  return (
    <span title={title} className={`inline-flex max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE_CLS[l.tone]}`}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: DOT[l.tone] }} aria-hidden />
      <span className="truncate">{l.label}</span>
    </span>
  );
}

export const onlyDigits = (s: string) => s.replace(/\D/g, '');
export const fmtCpf = (c: string | null) => (c && c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c ?? '');
export const maskCpf = (raw: string) => {
  const d = onlyDigits(raw).slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1-$2');
};
// CPF de dependente na tela: escondido por padrão como o do titular.
export const hideCpf = (c: string | null) => (c && c.length === 11 ? `•••.${c.slice(3, 6)}.${c.slice(6, 9)}-••` : '');
export const fmtDate = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
export const fmtDateTime = (d: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const brl = (cents: number | null | undefined) =>
  cents == null ? '' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// "1.234,56" / "1234.56" / "450" → centavos
export function parseBRL(t: string): number | null {
  const s = t.replace(/[^\d,.]/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

// CPF válido (dígitos verificadores).
export function cpfValid(raw: string): boolean {
  const c = onlyDigits(raw);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i += 1) s += Number(c[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

// Hoje no fuso do parque (Acre).
export function todayAcre(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Rio_Branco' });
}
// Parcela aberta com vencimento passado = vencida (calculado; no banco só aberta/paga/cancelada).
export function instState(i: Installment): 'paga' | 'cancelada' | 'vencida' | 'aberta' {
  if (i.status !== 'aberta') return i.status;
  return i.due_date < todayAcre() ? 'vencida' : 'aberta';
}
// Mesmas regras do _soc_rows no banco.
export function financialOf(inst: Installment[], hasAgreement: boolean): FinancialStatus {
  if (hasAgreement) return 'acordo';
  if (inst.some((i) => instState(i) === 'vencida')) return 'inadimplente';
  return inst.some((i) => i.status !== 'cancelada') ? 'em_dia' : 'sem_lancamentos';
}
export function accessOf(contract: ContractStatus, fin: FinancialStatus, facial: FacialStatus): AccessStatus {
  if (contract !== 'vigente' || fin === 'inadimplente') return 'bloqueado';
  return facial === 'cadastrado' ? 'apto' : 'facial_pendente';
}
export function accessReason(contract: ContractStatus, fin: FinancialStatus): string {
  if (contract !== 'vigente') return `Contrato: ${CONTRACT[contract].label.toLowerCase()}`;
  if (fin === 'inadimplente') return 'Parcela vencida';
  return '';
}

export const waLink = (phone: string | null) => (phone ? `https://wa.me/${phone.length <= 11 ? `55${phone}` : phone}` : null);
export async function copyText(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast.success(what); } catch { toast.error('Não foi possível copiar.'); }
}

// Erro do banco → frase em português.
export function dbError(msg: string): string {
  if (/holder_cpf/.test(msg) && /duplicate|unique/i.test(msg)) return 'Já existe um sócio com esse CPF.';
  if (/titulo_uq/.test(msg)) return 'Já existe um sócio com esse número de título.';
  if (/soc_installments_member_id_number_key/.test(msg)) return 'Já existe uma parcela com esse número.';
  if (/row-level security|permission denied/i.test(msg)) return 'Você não tem permissão para isso.';
  if (/soc_plans_org_id_name_key/.test(msg)) return 'Já existe um plano com esse nome.';
  if (/Failed to fetch|NetworkError|timeout|aborted/i.test(msg)) return 'Sem conexão com o servidor. Tente de novo.';
  return msg;
}

export function eventText(e: SocEvent): string {
  const m = e.meta ?? {};
  const de = (map: Record<string, Lbl>) => `${map[String(m.de)]?.label ?? m.de ?? '—'} → ${map[String(m.para)]?.label ?? m.para}`;
  const parc = () => (m.numero === 0 ? 'de entrada' : `nº ${m.numero}`);
  switch (e.kind) {
    case 'criado': return 'Sócio cadastrado';
    case 'criado_do_recadastro': return 'Sócio criado a partir do recadastramento';
    case 'status': return `Situação (antiga): ${m.de} → ${m.para}`;
    case 'contrato': return `Contrato: ${de(CONTRACT)}`;
    case 'cadastro': return `Cadastro: ${de(REGISTRATION)}`;
    case 'facial': return `Cadastro facial: ${de(FACIAL)}`;
    case 'aditivo': return `Aditivo: ${de(ADDENDUM)}`;
    case 'acordo': return m.para ? 'Marcado como acordo financeiro' : 'Acordo financeiro retirado';
    case 'plano': return 'Plano alterado';
    case 'dados': return 'Dados do titular alterados';
    case 'cpf_visualizado': return 'CPF completo visualizado';
    case 'observacao': return `Observação: ${String(m.texto ?? '')}`;
    case 'dependente_incluido': return `Dependente incluído: ${m.nome ?? ''}`;
    case 'dependente_editado': return `Dependente alterado: ${m.nome ?? ''}`;
    case 'dependente_retirado': return `Dependente retirado: ${m.nome ?? ''}`;
    case 'parcela_criada': return `Parcela ${parc()} criada (${brl(Number(m.valor))})`;
    case 'parcela_paga': return `Parcela ${parc()} paga`;
    case 'parcela_cancelada': return `Parcela ${parc()} cancelada`;
    case 'parcela_aberta': return `Parcela ${parc()} voltou para aberta`;
    case 'parcela_editada': return `Parcela ${parc()} alterada`;
    default: return e.kind;
  }
}

export const inputCls = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
export const labelCls = 'flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]';
export const boxCls = 'rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]';
