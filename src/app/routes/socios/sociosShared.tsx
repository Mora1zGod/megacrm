// Sócios — tipos, rótulos e formatação compartilhados pelas telas do módulo.
// Banco: 20261129100000_socios.sql + 20261129120000_socios_lista.sql + 20261129140000_socios_completo.sql.
// Situações SEPARADAS (PROMPT MESTRE): contrato, cadastro, financeiro (calculado das parcelas), acesso (calculado),
// cadastro facial (informado pela equipe até a integração), aditivo e o espelho do Pocket. Nunca juntar num enum só.
import { toast } from 'sonner';
import { guessMime, viewDocs } from '@/components/doc-viewer/DocViewerHost';
import { getSupabase } from '@/lib/supabase';
import { maskMoney } from '@/lib/money';

export type ContractStatus = 'rascunho' | 'aguardando_documentos' | 'aguardando_aceite' | 'vigente' | 'encerrado' | 'rescindido' | 'transferido';
export type RegistrationStatus = 'pendente_analise' | 'conferido' | 'documentos_faltantes';
export type FinancialStatus = 'sem_lancamentos' | 'em_dia' | 'inadimplente' | 'acordo';
export type AccessStatus = 'apto' | 'facial_pendente' | 'bloqueado';
export type FacialStatus = 'nao_cadastrado' | 'pendente' | 'cadastrado';
export type AddendumStatus = 'nao_aplicavel' | 'disponivel' | 'enviado' | 'aceito' | 'recusado' | 'revogado';
export type Origin = 'crm' | 'recadastro' | 'importacao' | 'pocket' | 'site';
export type PlanFamily = 'amai10' | 'infinity' | 'prime' | 'vitalicio' | 'outro';
export type CommercialStatus = 'rascunho' | 'ativo' | 'inativo' | 'legado' | 'arquivado';
export type TriState = 'nao' | 'sim' | 'a_validar';
export type TermKind = 'meses' | 'anos_inauguracao' | 'vitalicio' | 'a_validar';
export type DepRule = 'prime_pagantes' | 'passaporte_individual' | 'conforme_contrato' | 'a_validar';
export type Milestone = 'contratacao' | 'inauguracao' | 'a_validar';
export type AddendumDocStatus = 'minuta_revisao' | 'aprovado_juridico' | 'publicado_aceite' | 'revogado';

export interface Plan {
  id: string; name: string; family: PlanFamily; lote: number | null; people_max: number | null;
  price_cents: number | null; term_months: number | null; is_active: boolean;
  commercial_status: CommercialStatus; version: number; root_id: string | null; contract_version: string | null;
  term_kind: TermKind; term_value: number | null; has_maintenance: TriState; auto_renew: TriState; transfer_rule: TriState;
  dependents_rule: DepRule; paying_people_max: number | null; child_free_age: number | null; cedente_name: string | null;
  cedente_cnpj: string | null; start_milestone: Milestone; default_rules: 'bloqueio_acesso' | 'a_validar'; rules_status: 'a_validar' | 'validado';
  summary: string | null; internal_notes: string | null; pocket_instructions: string | null; published_at: string | null;
  created_at: string; updated_at: string; sale_channels: SaleChannel[]; site_order: number | null;
}
export type SaleChannel = 'site' | 'bilheteria' | 'totem' | 'atendimento';
export const CHANNEL: Record<SaleChannel, string> = { site: 'Site', bilheteria: 'Bilheteria', totem: 'Totem', atendimento: 'Atendimento / AMAIA' };
export const PLAN_COLS = 'id, name, family, lote, people_max, price_cents, term_months, is_active, commercial_status, version, root_id, contract_version, term_kind, term_value, has_maintenance, auto_renew, transfer_rule, dependents_rule, paying_people_max, child_free_age, cedente_name, cedente_cnpj, start_milestone, default_rules, rules_status, summary, internal_notes, pocket_instructions, published_at, created_at, updated_at, sale_channels, site_order';
export interface PlanPrice { id: string; plan_id: string; lote: number | null; people: number | null; price_cents: number; valid_from: string; valid_to: string | null; note: string | null; created_at: string }
export interface Addendum {
  id: string; plan_id: string; title: string; version_label: string | null; status: AddendumDocStatus; cedente_name: string | null; cedente_cnpj: string | null;
  holder_cents: number | null; dependent_cents: number | null; fixed_months: number | null; adjust_pct: number | null; adjust_approved: boolean;
  charge_start_rule: 'mes_seguinte_abertura_fase1' | 'a_validar'; phase1_opened_on: string | null; pending_clauses: string[]; cleared_clauses: string[];
  legal_notes: string | null; document_id: string | null; approved_at: string | null; published_at: string | null; revoked_at: string | null; created_at: string; updated_at: string;
}
export const ADDENDUM_COLS = 'id, plan_id, title, version_label, status, cedente_name, cedente_cnpj, holder_cents, dependent_cents, fixed_months, adjust_pct, adjust_approved, charge_start_rule, phase1_opened_on, pending_clauses, cleared_clauses, legal_notes, document_id, approved_at, published_at, revoked_at, created_at, updated_at';
export interface SocDoc { id: string; kind: string; title: string; version_label?: string | null; path: string; sha256: string; size_bytes: number | null; mime: string | null; uploaded_by: string | null; uploaded_at: string; deleted_at: string | null; dependent_id?: string | null; delete_reason?: string | null }
export interface Acceptance { id: string; member_id: string; addendum_id: string; accepted_at: string; method: string; evidence: string; addendum_version: string | null; addendum_sha256: string | null; dependents_validated: number; registered_by: string | null; created_at: string; revoked_at: string | null; revoke_reason: string | null;
  signature_code?: string | null; sign_ip?: string | null; sign_user_agent?: string | null; sign_auth?: string | null; accept_text?: string | null; passport?: string | null; presented_sha256?: string | null; signed_sha256?: string | null; document_id?: string | null }
// O CPF do titular NÃO vem na leitura da tabela (privilégio de coluna): só mascarado na lista ou pelo soc_member_cpf.
export interface Member {
  id: string; titulo: string | null; plan_id: string | null;
  contract_status: ContractStatus; registration_status: RegistrationStatus; has_agreement: boolean;
  facial_status: FacialStatus; addendum_status: AddendumStatus; origin: Origin; external_ref: string | null;
  last_sync_at: string | null; pocket_status: string | null;
  holder_name: string; holder_birth: string | null; holder_phone: string | null; holder_email: string | null;
  address: string | null; start_date: string | null; renewal_date: string | null; people_count: number | null; notes: string | null;
  contact_id: string | null; recad_submission_id: string | null; created_at: string; updated_at: string;
  holder_rg: string | null; holder_rg_issuer: string | null; address_cep: string | null; address_street: string | null; address_number: string | null;
  address_district: string | null; address_city: string | null; address_uf: string | null; fin_resp_name: string | null; fin_resp_phone: string | null;
  contract_date: string | null; start_milestone: Milestone; contract_version: string | null; cedente_name: string | null; cedente_cnpj: string | null;
  price_id: string | null; acquisition_cents: number | null; contract_lote: number | null;
  holder_phone2: string | null; process_number: string | null; payment_day: number | null;
  maintenance_frequency: 'mensal' | 'anual' | 'vitalicia' | null; maintenance_cents: number | null; payment_method_note: string | null;
  pocket_launched_at: string | null; pocket_launched_by: string | null;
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
  pocket_launched_at?: string | null;
}
export interface Summary {
  total: number; vigentes: number; pendentes: number; inadimplentes: number; transferidos: number; encerrados: number;
  facial_pendente: number; bloqueados: number; divergencia: number; com_pocket: number;
  pocket_ativos?: number; nao_lancados?: number; ativos?: number; inativos?: number; cancelados?: number;
}
// situação do sócio no Pocket (bolinha da lista do Pocket; vem da importação)
export const POCKET_STATUS: Record<string, string> = { pendente: 'Pendente', ativo: 'Ativo', inadimplente: 'Inadimplente', inativo: 'Inativo', transferido: 'Transferido', rescindido: 'Rescindido' };
export interface Dependent { id: string; member_id: string; name: string; cpf: string | null; birth_date: string | null; relationship: string; status: 'ativo' | 'retirado'; doc_status: 'pendente' | 'conferido' | 'faltante'; removed_at: string | null; removed_reason: string | null; created_at: string }
export const DEP_COLS = 'id, member_id, name, cpf, birth_date, relationship, status, doc_status, removed_at, removed_reason, created_at';
export interface Installment { id: string; member_id: string; number: number; due_date: string; amount_cents: number; status: 'aberta' | 'paga' | 'cancelada'; paid_at: string | null; source?: string; label?: string | null; kind?: string; ref_month?: string | null } // kind 'aquisicao' | 'manutencao'
export interface SocEvent { id: string; kind: string; meta: Record<string, unknown>; actor: string | null; at: string }

export const MEMBER_COLS = 'id, titulo, plan_id, contract_status, registration_status, has_agreement, facial_status, addendum_status, origin, external_ref, last_sync_at, pocket_status, holder_name, holder_birth, holder_phone, holder_email, address, start_date, renewal_date, people_count, notes, contact_id, recad_submission_id, created_at, updated_at, holder_rg, holder_rg_issuer, address_cep, address_street, address_number, address_district, address_city, address_uf, fin_resp_name, fin_resp_phone, contract_date, start_milestone, contract_version, cedente_name, cedente_cnpj, price_id, acquisition_cents, contract_lote, holder_phone2, process_number, payment_day, maintenance_frequency, maintenance_cents, payment_method_note, pocket_launched_at, pocket_launched_by';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'violet';
type Lbl = { label: string; tone: Tone };
export const CONTRACT: Record<ContractStatus, Lbl> = {
  rascunho: { label: 'Rascunho', tone: 'muted' },
  aguardando_documentos: { label: 'Aguardando documentos', tone: 'warn' },
  aguardando_aceite: { label: 'Aguardando aceite', tone: 'warn' },
  vigente: { label: 'Ativo', tone: 'ok' },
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
  pendente: { label: 'Foto recebida (falta catraca)', tone: 'warn' },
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
export const ORIGIN: Record<Origin, string> = { crm: 'Cadastro no CRM', recadastro: 'Recadastramento', importacao: 'Importação', pocket: 'Pocket', site: 'Compra no site' };
export const FAMILY: Record<PlanFamily, string> = { amai10: 'AMAI 10', infinity: 'AMAI Infinity', prime: 'AMAI PRIME', vitalicio: 'Passaporte Vitalício', outro: 'Outro / legado' };
export const COMMERCIAL: Record<CommercialStatus, Lbl> = {
  rascunho: { label: 'Rascunho', tone: 'muted' },
  ativo: { label: 'Ativo para venda', tone: 'ok' },
  inativo: { label: 'Inativo (fora de venda)', tone: 'warn' },
  legado: { label: 'Legado (não vende)', tone: 'violet' },
  arquivado: { label: 'Arquivado', tone: 'muted' },
};
export const TRI: Record<TriState, string> = { nao: 'Não', sim: 'Sim', a_validar: 'A validar' };
export const TERM: Record<TermKind, string> = { meses: 'Meses', anos_inauguracao: 'Anos contados da inauguração', vitalicio: 'Vitalício', a_validar: 'A validar' };
export const DEPRULE: Record<DepRule, string> = {
  prime_pagantes: 'Titular + dependentes pagantes (limite do plano; crianças isentas fora do limite)',
  passaporte_individual: 'Cada dependente com passaporte individual',
  conforme_contrato: 'Conforme contrato original de cada titular',
  a_validar: 'A validar',
};
export const MILESTONE: Record<Milestone, string> = { contratacao: 'Contratação', inauguracao: 'Inauguração do parque', a_validar: 'A validar' };
export const ADDENDUM_DOC: Record<AddendumDocStatus, Lbl> = {
  minuta_revisao: { label: 'Minuta em revisão', tone: 'warn' },
  aprovado_juridico: { label: 'Aprovado pelo jurídico', tone: 'info' },
  publicado_aceite: { label: 'Publicado para aceite', tone: 'ok' },
  revogado: { label: 'Revogado', tone: 'bad' },
};
export const DOC_STATUS: Record<'pendente' | 'conferido' | 'faltante', Lbl> = {
  pendente: { label: 'Doc. pendente', tone: 'warn' }, conferido: { label: 'Doc. conferido', tone: 'ok' }, faltante: { label: 'Doc. faltante', tone: 'bad' },
};
export const MEMBER_DOC_KIND: Record<string, string> = {
  contrato_assinado: 'Contrato assinado', aditivo_assinado: 'Aditivo assinado', documento_titular: 'Documento do titular',
  documento_dependente: 'Documento de dependente', comprovante: 'Comprovante de pagamento', outro: 'Outro',
};
export const PLAN_DOC_KIND: Record<string, string> = { contrato: 'Contrato-modelo', aditivo: 'Aditivo', regulamento: 'Regulamento', anexo: 'Anexo' };
export const ACCEPT_METHOD: Record<string, string> = { assinatura_digital: 'Assinatura digital', assinatura_fisica: 'Assinatura em papel', aceite_eletronico: 'Aceite eletrônico' };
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

export const fmtCnpj = (c: string | null) => (c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c ?? '');
export const maskCnpj = (raw: string) => {
  const d = onlyDigits(raw).slice(0, 14);
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
};
export const centsInput = (c: number | null | undefined) => (c == null ? '' : maskMoney(String(c)));

// ------------------------------------------------------------------ arquivos (bucket privado whatsapp-hub-socios)
export const SOC_BUCKET = 'whatsapp-hub-socios';
const OK_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
// Sobe o arquivo em <org>/<planos|socios>/<id>/<uuid>.<ext> e devolve caminho + hash. O banco confere caminho e existência.
export async function uploadSocFile(orgId: string, area: 'planos' | 'socios', ownerId: string, file: File) {
  if (!OK_MIME.includes(file.type)) throw new Error('Envie PDF, JPG, PNG ou WEBP.');
  if (file.size > 15 * 1024 * 1024) throw new Error('Arquivo maior que 15 MB.');
  const buf = await file.arrayBuffer();
  const sha256 = await sha256Hex(buf);
  const ext = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1].replace('jpeg', 'jpg');
  const path = `${orgId}/${area}/${ownerId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await getSupabase().storage.from(SOC_BUCKET).upload(path, new Blob([buf], { type: file.type }), { contentType: file.type, upsert: false });
  if (error) throw new Error(dbError(error.message));
  return { path, sha256, size_bytes: file.size, mime: file.type };
}
// Documento do sócio/plano abre no visualizador do CRM (zoom, seleção de texto) — sem nova aba e sem baixar.
export async function openSocFile(path: string, name?: string | null) {
  const { data, error } = await getSupabase().storage.from(SOC_BUCKET).createSignedUrl(path, 600);
  if (error || !data) { toast.error('Não foi possível abrir o arquivo.'); return; }
  viewDocs([{ url: data.signedUrl, mime: guessMime(path), name: name ?? path.split('/').pop() ?? null }]);
}
// org em uso (claim do token)
export async function currentOrgId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getSession();
  const tok = data.session?.access_token;
  if (!tok) return null;
  try {
    const p = JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return p.app_metadata?.org_id ?? null;
  } catch { return null; }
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
  if (/soc_addendum_acc_active_uq/.test(msg)) return 'Este sócio já tem aceite registrado deste aditivo.';
  if (/_chk|check constraint/i.test(msg)) return 'Algum campo está fora do formato permitido.';
  if (/Failed to fetch|NetworkError|timeout|aborted/i.test(msg)) return 'Sem conexão com o servidor. Tente de novo.';
  return msg;
}

export function eventText(e: SocEvent): string {
  const m = e.meta ?? {};
  const de = (map: Record<string, Lbl>) => `${map[String(m.de)]?.label ?? m.de ?? '—'} → ${map[String(m.para)]?.label ?? m.para}`;
  const parc = () => (m.numero === 0 ? 'de entrada' : `nº ${m.numero}`);
  switch (e.kind) {
    case 'criado': return 'Sócio cadastrado';
    case 'lancado_pocket': return 'Marcado como lançado no Pocket';
    case 'pocket_lancamento_desfeito': return 'Desfeita a marcação de lançado no Pocket';
    case 'criado_do_recadastro': return 'Sócio criado a partir do recadastramento';
    case 'status': return `Situação (antiga): ${m.de} → ${m.para}`;
    case 'contrato': return `Contrato: ${de(CONTRACT)}`;
    case 'cadastro': return `Cadastro: ${de(REGISTRATION)}`;
    case 'facial': return `Cadastro facial: ${de(FACIAL)}`;
    case 'aditivo': return `Aditivo: ${de(ADDENDUM)}`;
    case 'acordo': return m.para ? 'Marcado como acordo financeiro' : 'Acordo financeiro retirado';
    case 'plano': return m.de || m.para ? `Plano migrado: ${m.de ?? '—'} → ${m.para ?? '—'}` : 'Plano alterado';
    case 'dados': return m.campos ? `Dados alterados: ${Object.keys(m.campos as object).map((k) => FIELD[k] ?? k).join(', ')}` : 'Dados do titular alterados';
    case 'documento_incluido': return `Documento incluído: ${m.titulo ?? ''}`;
    case 'documento_excluido': return `Documento excluído: ${m.titulo ?? ''}${m.motivo ? ` (${m.motivo})` : ''}`;
    case 'documento_aberto': return `Documento aberto: ${m.titulo ?? ''}`;
    case 'aceite_registrado': return `Aceite do aditivo registrado (${ACCEPT_METHOD[String(m.forma)] ?? m.forma}) — evidência: ${m.evidencia ?? ''}`;
    case 'aceite_revogado': return `Aceite do aditivo revogado${m.motivo ? `: ${m.motivo}` : ''}`;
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
    case 'cobranca_emitida': return `Cobrança ${m.forma === 'BOLETO' ? 'por boleto' : 'Pix'} emitida (parcela ${m.parcela === 0 ? 'de entrada' : `nº ${m.parcela}`}, ${brl(Number(m.valor))})`;
    case 'cobranca_cancelada': return `Cobrança ${m.forma === 'BOLETO' ? 'por boleto' : 'Pix'} cancelada`;
    case 'cobranca_paga': return `Parcela ${m.parcela === 0 ? 'de entrada' : `nº ${m.parcela}`} paga pelo ASAAS (${m.forma === 'BOLETO' ? 'boleto' : 'Pix'}, ${brl(Number(m.valor))})`;
    case 'cobranca_estornada': return `Pagamento da parcela ${m.parcela === 0 ? 'de entrada' : `nº ${m.parcela}`} estornado no ASAAS`;
    default: return e.kind;
  }
}
export function withReason(e: SocEvent): string {
  const r = e.meta?.motivo;
  return r && !['dependente_retirado', 'documento_excluido', 'aceite_revogado'].includes(e.kind) ? `${eventText(e)} — motivo: ${String(r)}` : eventText(e);
}
// rótulos dos campos no histórico (antes/depois)
export const FIELD: Record<string, string> = {
  holder_name: 'nome', holder_cpf: 'CPF', holder_birth: 'nascimento', holder_phone: 'celular', holder_email: 'e-mail', holder_rg: 'RG',
  holder_rg_issuer: 'órgão emissor', address: 'complemento', address_cep: 'CEP', address_street: 'rua', address_number: 'número',
  address_district: 'bairro', address_city: 'cidade', address_uf: 'UF', fin_resp_name: 'responsável financeiro', fin_resp_phone: 'celular do responsável',
  titulo: 'nº do passaporte', start_date: 'início da vigência', renewal_date: 'fim da vigência', people_count: 'pessoas no contrato', notes: 'observações',
  contract_date: 'data do contrato', start_milestone: 'marco de início', contract_version: 'versão contratual', cedente_name: 'cedente',
  cedente_cnpj: 'CNPJ do cedente', price_id: 'preço contratado', acquisition_cents: 'valor de aquisição', contract_lote: 'lote', holder_phone2: 'telefone fixo', process_number: 'nº do processo', payment_day: 'dia de pagamento', maintenance_frequency: 'frequência da manutenção', maintenance_cents: 'valor da manutenção', payment_method_note: 'forma de pagamento',
  name: 'nome', cpf: 'CPF', birth_date: 'nascimento', relationship: 'parentesco', doc_status: 'documentação', status: 'situação',
  due_date: 'vencimento', amount_cents: 'valor', number: 'número',
};

export const inputCls = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none';
export const labelCls = 'flex flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)]';
export const boxCls = 'rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]';
