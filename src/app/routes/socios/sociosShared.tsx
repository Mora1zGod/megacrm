// Sócios (29/11/2026) — tipos, rótulos e formatação compartilhados pelas telas do módulo.
// Banco: 20261129100000_socios.sql (soc_plans, soc_members, soc_dependents, soc_installments, soc_events).

export type MemberStatus = 'pendente' | 'ativo' | 'inadimplente' | 'inativo' | 'transferido' | 'rescindido';
export type PlanFamily = 'amai10' | 'infinity' | 'prime' | 'outro';

export interface Plan {
  id: string; name: string; family: PlanFamily; lote: number | null; people_max: number | null;
  price_cents: number | null; term_months: number | null; is_active: boolean;
}
export interface Member {
  id: string; titulo: string | null; plan_id: string | null; status: MemberStatus;
  holder_name: string; holder_cpf: string; holder_birth: string | null; holder_phone: string | null; holder_email: string | null;
  address: string | null; start_date: string | null; renewal_date: string | null; people_count: number | null; notes: string | null;
  contact_id: string | null; recad_submission_id: string | null; created_at: string; updated_at: string;
}
export interface Dependent { id: string; member_id: string; name: string; cpf: string | null; birth_date: string | null; relationship: string }
export interface Installment { id: string; member_id: string; number: number; due_date: string; amount_cents: number; status: 'aberta' | 'paga' | 'cancelada'; paid_at: string | null }
export interface SocEvent { id: string; kind: string; meta: Record<string, unknown>; actor: string | null; at: string }

export const MEMBER_COLS = 'id, titulo, plan_id, status, holder_name, holder_cpf, holder_birth, holder_phone, holder_email, address, start_date, renewal_date, people_count, notes, contact_id, recad_submission_id, created_at, updated_at';

// Mesmas situações do Pocket (tela Sócios › Associados).
export const STATUS_ORDER: MemberStatus[] = ['ativo', 'pendente', 'inadimplente', 'inativo', 'transferido', 'rescindido'];
export const MSTATUS: Record<MemberStatus, { label: string; dot: string }> = {
  pendente: { label: 'Pendente', dot: '#94A3B8' },
  ativo: { label: 'Ativo', dot: '#22C55E' },
  inadimplente: { label: 'Inadimplente', dot: '#EF4444' },
  inativo: { label: 'Inativo', dot: '#64748B' },
  transferido: { label: 'Transferido', dot: '#EC4899' },
  rescindido: { label: 'Rescindido', dot: '#B45309' },
};
export const FAMILY: Record<PlanFamily, string> = { amai10: 'AMAI 10', infinity: 'AMAI Infinity', prime: 'AMAI PRIME', outro: 'Outro' };
export const REL: Record<string, string> = { pai: 'Pai', mae: 'Mãe', sogro: 'Sogro', sogra: 'Sogra', conjuge: 'Cônjuge', filho: 'Filho(a)', outro: 'Outro' };

export const onlyDigits = (s: string) => s.replace(/\D/g, '');
export const fmtCpf = (c: string | null) => (c && c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c ?? '');
export const maskCpf = (raw: string) => {
  const d = onlyDigits(raw).slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1-$2');
};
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

// Erro do banco → frase em português.
export function dbError(msg: string): string {
  if (/holder_cpf/.test(msg) && /duplicate|unique/i.test(msg)) return 'Já existe um sócio com esse CPF.';
  if (/titulo_uq/.test(msg)) return 'Já existe um sócio com esse número de título.';
  if (/soc_installments_member_id_number_key/.test(msg)) return 'Já existe uma parcela com esse número.';
  if (/row-level security|permission denied/i.test(msg)) return 'Você não tem permissão para isso.';
  if (/soc_plans_org_id_name_key/.test(msg)) return 'Já existe um plano com esse nome.';
  return msg;
}

export function eventText(e: SocEvent): string {
  const m = e.meta ?? {};
  const st = (k: unknown) => MSTATUS[k as MemberStatus]?.label ?? String(k ?? '');
  switch (e.kind) {
    case 'criado': return 'Sócio cadastrado';
    case 'criado_do_recadastro': return 'Sócio criado a partir do recadastramento';
    case 'status': return `Situação: ${st(m.de)} → ${st(m.para)}`;
    case 'plano': return 'Plano alterado';
    case 'dados': return 'Dados do titular alterados';
    case 'dependente_incluido': return `Dependente incluído: ${m.nome ?? ''}`;
    case 'dependente_editado': return `Dependente alterado: ${m.nome ?? ''}`;
    case 'dependente_retirado': return `Dependente retirado: ${m.nome ?? ''}`;
    case 'parcela_criada': return `Parcela ${m.numero === 0 ? 'de entrada' : `nº ${m.numero}`} criada (${brl(Number(m.valor))})`;
    case 'parcela_paga': return `Parcela ${m.numero === 0 ? 'de entrada' : `nº ${m.numero}`} paga`;
    case 'parcela_cancelada': return `Parcela ${m.numero === 0 ? 'de entrada' : `nº ${m.numero}`} cancelada`;
    case 'parcela_aberta': return `Parcela ${m.numero === 0 ? 'de entrada' : `nº ${m.numero}`} voltou para aberta`;
    case 'parcela_editada': return `Parcela ${m.numero === 0 ? 'de entrada' : `nº ${m.numero}`} alterada`;
    default: return e.kind;
  }
}

export function StatusBadge({ status }: { status: MemberStatus }) {
  const s = MSTATUS[status];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-border-card)] bg-[var(--color-surface-raised)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-text-primary)]">
      <span className="h-2 w-2 rounded-full" style={{ background: s.dot }} aria-hidden />
      {s.label}
    </span>
  );
}

export const inputCls = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
export const labelCls = 'flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]';
export const boxCls = 'rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]';
