import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Activity, AlertCircle, AlertTriangle, ArrowLeft, ArrowLeftRight, CalendarClock, CalendarDays, CheckCircle2, CreditCard, Eye, FileText, Hash, History, Home, Info, Layers, Loader2, Lock, Mail,
  MapPin, MessageCircle, MessageSquare, MoreHorizontal, Pencil, Phone, Plus, Receipt, RefreshCw, Save, ScanFace, ShieldCheck, StickyNote, UserRound, UsersRound, Wallet,
  UploadCloud, Globe2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TransferDialog } from './TransferDialog';
import { getSupabase } from '@/lib/supabase';
import { lookupCep } from '@/lib/cnpj-lookup';
import { formatPhoneDisplay, maskPhoneBR } from '@/lib/phone';
import { useOperators, operatorLabel } from '@/hooks/useOperators';
import { usePermission } from '../../providers/PermissionsProvider';
import { Card, Field, Notice, SaveBar, Select, TabsBar } from './formParts';
import { NoteDialog } from './SociosListParts';
import { PocketTab } from './PocketTab';
import { MemberPortalTab } from '../site/admin/PortalPage';
import {
  AddendumTab, ContractStatusDialog, ContractTab, DependentDialog, DependentsTab, DocumentsTab, FacialTab, HistoryTab, InstallmentsTab, MEMBER_SELECT, type Ctx,
} from './MemberTabs';
import { ageOn, isFreeChild, payingPeople } from './socRules';
import {
  ACCESS, ADDENDUM, ADDENDUM_COLS, CONTRACT, DEP_COLS, FAMILY, FINANCIAL, PLAN_COLS, Pill, REGISTRATION, accessOf, accessReason, boxCls, brl,
  REL, cpfValid, dbError, fmtCpf, fmtDate, financialOf, inputCls, instState, maskCpf, onlyDigits, todayAcre, waLink, withReason, fmtDateTime,
  type Addendum, type ContractStatus, type Dependent, type Installment, type Member, type Plan, type PlanPrice, type SocEvent,
} from './sociosShared';
import { maskMoney } from '@/lib/money';

// Tela 3 — cadastro e edição do sócio. /socios/novo cria; /socios/:id abre com abas (?aba=…).
type Tab = 'resumo' | 'titular' | 'dependentes' | 'contrato' | 'parcelas' | 'documentos' | 'aditivos' | 'facial' | 'portal' | 'pocket' | 'historico';
const TABS: { key: Tab; label: string; icon: React.ReactNode }[] = [
  { key: 'resumo', label: 'Resumo', icon: <Layers className="h-4 w-4" /> }, { key: 'titular', label: 'Titular', icon: <UserRound className="h-4 w-4" /> },
  { key: 'dependentes', label: 'Dependentes', icon: <UsersRound className="h-4 w-4" /> }, { key: 'contrato', label: 'Contrato', icon: <ShieldCheck className="h-4 w-4" /> },
  { key: 'parcelas', label: 'Parcelas', icon: <Receipt className="h-4 w-4" /> }, { key: 'documentos', label: 'Documentos', icon: <FileText className="h-4 w-4" /> },
  { key: 'aditivos', label: 'Aceites/Aditivos', icon: <StickyNote className="h-4 w-4" /> }, { key: 'facial', label: 'Acesso facial', icon: <ScanFace className="h-4 w-4" /> },
  { key: 'portal', label: 'Portal', icon: <Globe2 className="h-4 w-4" /> },
  { key: 'pocket', label: 'Pocket', icon: <UploadCloud className="h-4 w-4" /> },
  { key: 'historico', label: 'Histórico', icon: <History className="h-4 w-4" /> },
];
const LEGACY_TAB: Record<string, Tab> = { dependentes: 'dependentes', parcelas: 'parcelas', historico: 'historico' };

type Holder = {
  holder_name: string; holder_cpf: string; holder_birth: string; holder_rg: string; holder_rg_issuer: string; holder_phone: string; holder_email: string;
  address_cep: string; address_street: string; address_number: string; address_district: string; address_city: string; address_uf: string; address: string;
  fin_resp_name: string; fin_resp_phone: string; notes: string;
  holder_phone2: string; process_number: string; payment_day: string; maintenance_frequency: string; maintenance_value: string; payment_method_note: string;
};
const holderOf = (m: Member | null): Holder => ({
  holder_name: m?.holder_name ?? '', holder_cpf: '', holder_birth: m?.holder_birth ?? '', holder_rg: m?.holder_rg ?? '', holder_rg_issuer: m?.holder_rg_issuer ?? '',
  holder_phone: m?.holder_phone ? maskPhoneBR(m.holder_phone) : '', holder_email: m?.holder_email ?? '', address_cep: m?.address_cep ?? '',
  address_street: m?.address_street ?? '', address_number: m?.address_number ?? '', address_district: m?.address_district ?? '', address_city: m?.address_city ?? '',
  address_uf: m?.address_uf ?? '', address: m?.address ?? '', fin_resp_name: m?.fin_resp_name ?? '', fin_resp_phone: m?.fin_resp_phone ? maskPhoneBR(m.fin_resp_phone) : '', notes: m?.notes ?? '',
  holder_phone2: m?.holder_phone2 ? maskPhoneBR(m.holder_phone2) : '', process_number: m?.process_number ?? '', payment_day: m?.payment_day != null ? String(m.payment_day) : '',
  maintenance_frequency: m?.maintenance_frequency ?? '', maintenance_value: m?.maintenance_cents != null ? maskMoney(String(m.maintenance_cents)) : '',
  payment_method_note: m?.payment_method_note ?? '',
});
const moneyCents = (s: string): number | null => {
  const t = s.trim(); if (!t) return null;
  const n = Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};
const ORIGIN: Record<string, string> = { crm: 'Cadastro no CRM', recadastro: 'Recadastramento', importacao: 'Importação', pocket: 'Pocket', site: 'Site' };
const FREQ: Record<string, string> = { mensal: 'Mensal', anual: 'Anual', vitalicia: 'Vitalícia' };
const dash = (v: string | null | undefined) => (v && String(v).trim() ? String(v) : '—');

// cartão de indicador do Resumo (ícone em bloco azul-claro + rótulo + valor)
function Kpi({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className={`${boxCls} flex min-w-0 items-center gap-2.5 px-3 py-2`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-subtle)] text-[var(--accent-primary)] [&>svg]:h-4 [&>svg]:w-4">{icon}</span>
      <div className="min-w-0"><div className="truncate text-xs text-[var(--color-text-secondary)]">{label}</div><div className="truncate text-base font-bold leading-tight text-[var(--color-text-primary)]">{value}</div>
        {sub && <div className="truncate text-xs text-[var(--color-text-muted)]">{sub}</div>}</div>
    </div>
  );
}
// campo de leitura com ícone (Dados principais, Contato, Pagamento)
function InfoItem({ icon, label, value, className = '' }: { icon: React.ReactNode; label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={`flex min-w-0 items-start gap-2.5 ${className}`}>
      <span className="mt-0.5 shrink-0 text-[var(--color-text-muted)] [&>svg]:h-[18px] [&>svg]:w-[18px]">{icon}</span>
      <div className="min-w-0"><dt className="text-xs text-[var(--color-text-muted)]">{label}</dt><dd className="break-words text-sm font-semibold text-[var(--color-text-primary)]">{value}</dd></div>
    </div>
  );
}

function validateHolder(h: Holder, isNew: boolean): string | null {
  if (h.holder_name.trim().length < 3) return 'Informe o nome completo do titular.';
  const cpf = onlyDigits(h.holder_cpf);
  if ((isNew || cpf) && !cpfValid(cpf)) return isNew ? 'CPF inválido.' : 'CPF novo inválido.';
  if (h.holder_birth && h.holder_birth > todayAcre()) return 'Nascimento no futuro.';
  const ph = onlyDigits(h.holder_phone);
  if (ph && (ph.length < 10 || ph.length > 11)) return 'Celular com DDD (10 ou 11 números).';
  if (h.holder_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(h.holder_email.trim())) return 'E-mail inválido.';
  if (h.address_cep && onlyDigits(h.address_cep).length !== 8) return 'CEP com 8 números.';
  if (h.address_uf && !/^[A-Za-z]{2}$/.test(h.address_uf)) return 'UF com 2 letras.';
  const fp = onlyDigits(h.fin_resp_phone);
  if (fp && (fp.length < 10 || fp.length > 11)) return 'Celular do responsável com DDD.';
  const p2 = onlyDigits(h.holder_phone2);
  if (p2 && (p2.length < 10 || p2.length > 11)) return 'Telefone fixo com DDD (10 ou 11 números).';
  if (h.payment_day && !(Number(h.payment_day) >= 1 && Number(h.payment_day) <= 31)) return 'Dia de pagamento entre 1 e 31.';
  if (Number.isNaN(moneyCents(h.maintenance_value))) return 'Valor da manutenção inválido.';
  return null;
}
function holderRow(h: Holder): Record<string, unknown> {
  const n = (s: string) => s.trim() || null;
  return {
    holder_name: h.holder_name.trim(), holder_birth: h.holder_birth || null, holder_rg: n(h.holder_rg), holder_rg_issuer: n(h.holder_rg_issuer)?.toUpperCase() ?? null,
    holder_phone: onlyDigits(h.holder_phone) || null, holder_email: n(h.holder_email)?.toLowerCase() ?? null, address_cep: onlyDigits(h.address_cep) || null,
    address_street: n(h.address_street), address_number: n(h.address_number), address_district: n(h.address_district), address_city: n(h.address_city),
    address_uf: n(h.address_uf)?.toUpperCase() ?? null, address: n(h.address), fin_resp_name: n(h.fin_resp_name), fin_resp_phone: onlyDigits(h.fin_resp_phone) || null, notes: n(h.notes),
    holder_phone2: onlyDigits(h.holder_phone2) || null, process_number: n(h.process_number), payment_day: h.payment_day ? Number(h.payment_day) : null,
    maintenance_frequency: h.maintenance_frequency || null, maintenance_cents: moneyCents(h.maintenance_value), payment_method_note: n(h.payment_method_note),
  };
}

export default function MemberEditorPage() {
  const { id = '' } = useParams();
  const isNew = id === 'novo';
  return isNew ? <NewMember /> : <ExistingMember id={id} />;
}

// ------------------------------------------------------------------------------------------------ formulário do titular
function HolderForm({ h, setH, isNew, canEdit, canCpf, onRevealCpf }: { h: Holder; setH: React.Dispatch<React.SetStateAction<Holder>>; isNew: boolean; canEdit: boolean; canCpf: boolean; onRevealCpf?: () => void }) {
  const set = (k: keyof Holder) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setH({ ...h, [k]: e.target.value });
  async function cep() {
    const c = onlyDigits(h.address_cep);
    if (c.length !== 8) return;
    const r = await lookupCep(c).catch(() => null);
    if (!r) { toast.error('CEP não encontrado.'); return; }
    // 05/12/2026: usa o valor ATUAL do formulário — antes, o que a pessoa digitou enquanto o CEP era consultado (ex.: o número) sumia
    setH((x) => ({ ...x, address_street: x.address_street || r.street || '', address_district: x.address_district || r.district || '', address_city: r.city || x.address_city, address_uf: r.state || x.address_uf }));
  }
  return (
    <div className="grid gap-4 @min-[1000px]/mem:grid-cols-2">
      <Card title="Dados pessoais" icon={<UserRound className="h-4 w-4" />}>
        <div className="grid gap-3 @min-[560px]/mem:grid-cols-2">
          <Field label="Nome completo" required className="@min-[560px]/mem:col-span-2"><input className={`${inputCls} uppercase`} value={h.holder_name} onChange={(e) => setH({ ...h, holder_name: e.target.value.toUpperCase() })} disabled={!canEdit} maxLength={120} autoComplete="off" /></Field>
          <Field label={isNew ? 'CPF' : 'Corrigir CPF'} required={isNew} help={isNew ? 'Validado pelos dígitos. Bloqueia duplicidade na organização.' : 'O CPF gravado é protegido. Preencha só para corrigir (fica no histórico).'}>
            <input className={inputCls} inputMode="numeric" value={h.holder_cpf} onChange={(e) => setH({ ...h, holder_cpf: maskCpf(e.target.value) })} disabled={!canEdit} placeholder={isNew ? '000.000.000-00' : 'CPF protegido'} autoComplete="off" />
            {!isNew && canCpf && onRevealCpf && <button type="button" onClick={onRevealCpf} className="mt-1 inline-flex items-center gap-1 self-start text-xs font-medium text-[var(--accent-primary)] hover:underline"><Eye className="h-3.5 w-3.5" /> Ver CPF atual (fica registrado)</button>}
          </Field>
          <Field label="Nascimento"><input className={inputCls} type="date" value={h.holder_birth} max={todayAcre()} onChange={set('holder_birth')} disabled={!canEdit} /></Field>
          <Field label="RG"><input className={inputCls} value={h.holder_rg} onChange={set('holder_rg')} disabled={!canEdit} maxLength={20} /></Field>
          <Field label="Órgão emissor"><input className={inputCls} value={h.holder_rg_issuer} onChange={set('holder_rg_issuer')} disabled={!canEdit} maxLength={20} placeholder="SSP/AC" /></Field>
        </div>
      </Card>
      <Card title="Contato" icon={<Phone className="h-4 w-4" />}>
        <div className="grid gap-3 @min-[560px]/mem:grid-cols-2">
          <Field label="Celular / WhatsApp"><input className={inputCls} inputMode="tel" value={h.holder_phone} onChange={(e) => setH({ ...h, holder_phone: maskPhoneBR(e.target.value) })} disabled={!canEdit} placeholder="(68) 99999-9999" /></Field>
          <Field label="Telefone fixo"><input className={inputCls} inputMode="tel" value={h.holder_phone2} onChange={(e) => setH({ ...h, holder_phone2: maskPhoneBR(e.target.value) })} disabled={!canEdit} placeholder="(68) 3222-0000" /></Field>
          <Field label="E-mail"><input className={inputCls} type="email" value={h.holder_email} onChange={set('holder_email')} disabled={!canEdit} maxLength={254} /></Field>
          <Field label="Responsável financeiro (se não for o titular)"><input className={inputCls} value={h.fin_resp_name} onChange={set('fin_resp_name')} disabled={!canEdit} maxLength={120} /></Field>
          <Field label="Celular do responsável"><input className={inputCls} inputMode="tel" value={h.fin_resp_phone} onChange={(e) => setH({ ...h, fin_resp_phone: maskPhoneBR(e.target.value) })} disabled={!canEdit} /></Field>
        </div>
      </Card>
      <Card title="Endereço" icon={<MapPin className="h-4 w-4" />} className="@min-[1000px]/mem:col-span-2">
        <div className="grid gap-3 @min-[560px]/mem:grid-cols-6">
          <Field label="CEP" className="@min-[560px]/mem:col-span-2"><input className={inputCls} inputMode="numeric" value={h.address_cep.replace(/^(\d{5})(\d)/, '$1-$2')} onChange={(e) => setH({ ...h, address_cep: onlyDigits(e.target.value).slice(0, 8) })} onBlur={() => void cep()} disabled={!canEdit} /></Field>
          <Field label="Rua" className="@min-[560px]/mem:col-span-3"><input className={inputCls} value={h.address_street} onChange={set('address_street')} disabled={!canEdit} maxLength={160} /></Field>
          <Field label="Número"><input className={inputCls} value={h.address_number} onChange={set('address_number')} disabled={!canEdit} maxLength={20} /></Field>
          <Field label="Bairro" className="@min-[560px]/mem:col-span-2"><input className={inputCls} value={h.address_district} onChange={set('address_district')} disabled={!canEdit} maxLength={80} /></Field>
          <Field label="Cidade" className="@min-[560px]/mem:col-span-3"><input className={inputCls} value={h.address_city} onChange={set('address_city')} disabled={!canEdit} maxLength={80} /></Field>
          <Field label="UF"><input className={inputCls} value={h.address_uf} onChange={(e) => setH({ ...h, address_uf: e.target.value.toUpperCase().slice(0, 2) })} disabled={!canEdit} /></Field>
          <Field label="Complemento" className="@min-[560px]/mem:col-span-6"><input className={inputCls} value={h.address} onChange={set('address')} disabled={!canEdit} maxLength={300} /></Field>
        </div>
      </Card>
      <Card title="Pagamento e manutenção" icon={<Receipt className="h-4 w-4" />} className="@min-[1000px]/mem:col-span-2">
        <div className="grid gap-3 @min-[560px]/mem:grid-cols-4">
          <Field label="Dia de pagamento"><input className={inputCls} inputMode="numeric" value={h.payment_day} onChange={(e) => setH({ ...h, payment_day: onlyDigits(e.target.value).slice(0, 2) })} disabled={!canEdit} placeholder="1 a 31" /></Field>
          <Field label="Frequência da manutenção">
            <select className={inputCls} value={h.maintenance_frequency} onChange={(e) => setH({ ...h, maintenance_frequency: e.target.value })} disabled={!canEdit}>
              <option value="">—</option><option value="mensal">Mensal</option><option value="anual">Anual</option><option value="vitalicia">Vitalícia</option>
            </select>
          </Field>
          <Field label="R$ manutenção (titular + dependentes)" help="Valor combinado com o sócio. Não gera cobrança sozinho."><input className={inputCls} inputMode="decimal" value={h.maintenance_value} onChange={(e) => setH({ ...h, maintenance_value: maskMoney(e.target.value) })} disabled={!canEdit} placeholder="0,00" /></Field>
          <Field label="Nº do processo"><input className={inputCls} value={h.process_number} onChange={set('process_number')} disabled={!canEdit} maxLength={60} /></Field>
          <Field label="Forma de pagamento" className="@min-[560px]/mem:col-span-4"><textarea aria-label="Forma de pagamento" className={`${inputCls} h-16 py-2`} value={h.payment_method_note} onChange={set('payment_method_note')} disabled={!canEdit} maxLength={500} /></Field>
        </div>
      </Card>
      <Card title="Observações internas" icon={<StickyNote className="h-4 w-4" />} className="@min-[1000px]/mem:col-span-2">
        <textarea aria-label="Observações internas" className={`${inputCls} h-24 py-2`} value={h.notes} onChange={set('notes')} disabled={!canEdit} maxLength={2000} />
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ novo sócio
function NewMember() {
  const navigate = useNavigate();
  const canManage = usePermission().can('socios.manage');
  const [h, setH] = useState<Holder>(holderOf(null));
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState('');
  const [prices, setPrices] = useState<PlanPrice[]>([]);
  const [priceId, setPriceId] = useState('');
  const [acq, setAcq] = useState('');
  const [titulo, setTitulo] = useState('');
  const [contractDate, setContractDate] = useState('');
  const [status, setStatus] = useState<ContractStatus>('aguardando_documentos');
  const [saving, setSaving] = useState(false);
  const [plansErr, setPlansErr] = useState<string | null>(null);
  useEffect(() => {
    void getSupabase().from('soc_plans').select(PLAN_COLS).in('commercial_status', ['ativo', 'legado']).order('family').order('name')
      .then(({ data, error }) => { setPlans((data ?? []) as Plan[]); setPlansErr(error ? error.message : null); });
  }, []);
  useEffect(() => {
    setPriceId('');
    if (!planId) { setPrices([]); return; }
    const t = todayAcre();
    void getSupabase().from('soc_plan_prices').select('id, plan_id, lote, people, price_cents, valid_from, valid_to, note, created_at').eq('plan_id', planId).lte('valid_from', t).order('lote').order('people')
      .then(({ data }) => setPrices(((data ?? []) as PlanPrice[]).filter((p) => !p.valid_to || p.valid_to >= t)));
  }, [planId]);
  const plan = plans.find((p) => p.id === planId) ?? null;
  const price = prices.find((p) => p.id === priceId) ?? null;
  async function save() {
    const err = validateHolder(h, true);
    if (err) { toast.error(err); return; }
    setSaving(true);
    const row: Record<string, unknown> = {
      ...holderRow(h), holder_cpf: onlyDigits(h.holder_cpf), plan_id: planId || null, price_id: priceId || null,
      acquisition_cents: acq ? Math.round(Number(acq.replace(/\./g, '').replace(',', '.')) * 100) : price?.price_cents ?? null,
      contract_lote: price?.lote ?? null, people_count: price?.people ?? null, titulo: titulo.trim() || null, contract_date: contractDate || null,
      contract_status: status, contract_version: plan?.contract_version ?? null, cedente_name: plan?.cedente_name ?? null, cedente_cnpj: plan?.cedente_cnpj ?? null,
      start_milestone: plan?.start_milestone ?? 'a_validar',
    };
    const { data, error } = await getSupabase().from('soc_members').insert(row).select('id').single();
    setSaving(false);
    if (error) { toast.error('Não foi possível cadastrar', { description: dbError(error.message) }); return; }
    toast.success('Sócio cadastrado. Inclua os dependentes.');
    navigate(`/socios/${(data as { id: string }).id}?aba=dependentes`, { replace: true });
  }
  if (!canManage) return <div className={`${boxCls} m-auto max-w-md p-6 text-center text-sm text-[var(--color-text-secondary)]`}>Você não tem permissão para cadastrar sócios.</div>;
  return (
    <div className="@container/mem mx-auto flex w-full max-w-[1200px] flex-col gap-4">
      <Link to="/socios" className="inline-flex items-center gap-1 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"><ArrowLeft className="h-3.5 w-3.5" /> Voltar para a lista de sócios</Link>
      <h1 className="text-xl font-bold text-[var(--color-text-primary)]">Novo sócio</h1>
      <Notice>Dados do titular e do contrato. Dependentes, documentos e parcelas entram depois, nas abas do cadastro. O contrato começa como rascunho/aguardando — nunca “vigente” sozinho.</Notice>
      <HolderForm h={h} setH={setH} isNew canEdit canCpf={false} />
      <Card title="Plano e contrato" icon={<ShieldCheck className="h-4 w-4" />}>
        <div className="grid gap-3 @min-[700px]/mem:grid-cols-3">
          <Field label="Plano" help="Só planos ativos para venda ou legados (associados antigos).">
            <select className={inputCls} value={planId} onChange={(e) => setPlanId(e.target.value)}><option value="">— sem plano por enquanto —</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {FAMILY[p.family]}{p.commercial_status === 'legado' ? ' (legado)' : ''}</option>)}</select>
            {plansErr && <p className="mt-1 text-xs text-[var(--color-error)]">Não foi possível carregar os planos: {plansErr}</p>}
          </Field>
          <Field label="Preço de tabela (lote × pessoas)"><select className={inputCls} value={priceId} onChange={(e) => setPriceId(e.target.value)} disabled={!prices.length}>
            <option value="">{prices.length ? '— escolha —' : 'sem preço vigente cadastrado'}</option>{prices.map((p) => <option key={p.id} value={p.id}>Lote {p.lote ?? '—'} · {p.people ?? '—'} pessoa(s) · {brl(p.price_cents)}</option>)}</select></Field>
          <Field label="Valor de aquisição (se diferente da tabela)"><input className={inputCls} inputMode="decimal" value={acq} onChange={(e) => setAcq(maskMoney(e.target.value))} placeholder={price ? brl(price.price_cents) : '0,00'} /></Field>
          <Field label="Nº do passaporte / contrato"><input className={inputCls} value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={40} /></Field>
          <Field label="Data do contrato"><input className={inputCls} type="date" value={contractDate} onChange={(e) => setContractDate(e.target.value)} /></Field>
          <Field label="Situação inicial"><Select value={status} onChange={setStatus} options={{ rascunho: 'Rascunho', aguardando_documentos: 'Aguardando documentos', aguardando_aceite: 'Aguardando aceite' }} /></Field>
        </div>
        {plan && <p className="mt-2 text-xs text-[var(--color-text-muted)]">Cedente e versão contratual vêm do plano ({plan.cedente_name ?? 'cedente a validar'}); confira na aba Contrato com o documento assinado.</p>}
      </Card>
      <div className="sticky bottom-0 z-20 flex justify-end gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg">
        <Button variant="outline" onClick={() => navigate('/socios')} disabled={saving}>Cancelar</Button>
        <Button onClick={() => void save()} loading={saving}>Cadastrar sócio</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ sócio existente
function ExistingMember({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('aba') ?? 'resumo';
  const tab: Tab = (TABS.some((t) => t.key === raw) ? raw : LEGACY_TAB[raw] ?? 'resumo') as Tab;
  const setTab = (t: Tab) => setParams((p) => { p.set('aba', t); return p; }, { replace: true });
  const perms = usePermission();
  const canManage = perms.can('socios.manage');
  const canFinance = perms.can('socios.finance');
  const canCpf = perms.can('socios.cpf');
  const { allOperators } = useOperators();
  const nameOf = useCallback((uid: string | null) => operatorLabel(allOperators.find((o) => o.user_id === uid)) || 'alguém', [allOperators]);

  const [member, setMember] = useState<Member | null | undefined>(undefined);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [deps, setDeps] = useState<Dependent[]>([]);
  const [inst, setInst] = useState<Installment[]>([]);
  const [events, setEvents] = useState<SocEvent[]>([]);
  const [addendum, setAddendum] = useState<Addendum | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [h, setH] = useState<Holder>(holderOf(null));
  const [saving, setSaving] = useState(false);
  const [cpf, setCpf] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [newDep, setNewDep] = useState(false);
  const [editNotes, setEditNotes] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const sb = getSupabase();
    const [m, p, d, i, e] = await Promise.all([
      sb.from('soc_members').select(MEMBER_SELECT).eq('id', id).maybeSingle(),
      sb.from('soc_plans').select(PLAN_COLS).order('family').order('name'),
      sb.from('soc_dependents').select(DEP_COLS).eq('member_id', id).order('created_at'),
      sb.from('soc_installments').select('id, member_id, number, due_date, amount_cents, status, paid_at, source, label, kind, ref_month').eq('member_id', id).order('number'),
      sb.from('soc_events').select('id, kind, meta, actor, at').eq('member_id', id).order('at', { ascending: false }).limit(80),
    ]);
    if (m.error) { setError(dbError(m.error.message)); return; }
    const mem = (m.data as Member | null) ?? null;
    setMember(mem);
    setH(holderOf(mem));
    const pl = (p.data ?? []) as Plan[];
    setPlans(pl);
    setDeps((d.data ?? []) as Dependent[]);
    setInst((i.data ?? []) as Installment[]);
    setEvents((e.data ?? []) as SocEvent[]);
    const fam = pl.find((x) => x.id === mem?.plan_id)?.family;
    if (fam) {
      const famPlans = pl.filter((x) => x.family === fam).map((x) => x.id);
      const { data: ad } = await sb.from('soc_addenda').select(ADDENDUM_COLS).in('plan_id', famPlans).neq('status', 'revogado').order('created_at', { ascending: false }).limit(1);
      setAddendum(((ad ?? []) as Addendum[])[0] ?? null);
    } else setAddendum(null);
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const plan = member?.plan_id ? plans.find((p) => p.id === member.plan_id) ?? null : null;
  const base = useMemo(() => holderOf(member ?? null), [member]);
  const dirty = !!member && JSON.stringify(h) !== JSON.stringify(base);

  async function saveHolder() {
    if (!member) return;
    const err = validateHolder(h, false);
    if (err) { toast.error(err); return; }
    setSaving(true);
    const row = holderRow(h);
    if (onlyDigits(h.holder_cpf)) row.holder_cpf = onlyDigits(h.holder_cpf);
    const { data, error: e } = await getSupabase().from('soc_members').update(row).eq('id', member.id).eq('updated_at', member.updated_at).select(MEMBER_SELECT).maybeSingle();
    setSaving(false);
    if (e) { toast.error('Não foi possível salvar', { description: dbError(e.message) }); return; }
    if (!data) { toast.error('Outra pessoa alterou este cadastro agora. Recarregue para ver a versão atual (suas mudanças não foram gravadas).'); return; }
    toast.success('Titular salvo');
    setEditNotes(false);
    if (row.holder_cpf) setCpf(null);
    void load();
  }
  async function revealCpf() {
    const { data, error: e } = await getSupabase().rpc('soc_member_cpf', { p_member: id });
    if (e) { toast.error('Não foi possível mostrar o CPF', { description: dbError(e.message) }); return; }
    setCpf(String(data));
    void load();
  }

  if (error) {
    return (
      <div className={`${boxCls} m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center`}>
        <AlertTriangle className="h-7 w-7 text-[var(--color-error)]" /><div className="text-sm text-[var(--color-text-primary)]">Não foi possível abrir o sócio.</div>
        <div className="text-xs text-[var(--color-text-muted)]">{error}</div><Button variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Tentar de novo</Button>
      </div>
    );
  }
  if (member === undefined) return <div className="flex items-center gap-2 p-6 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>;
  if (member === null) return <div className={`${boxCls} m-auto max-w-md p-6 text-center text-sm text-[var(--color-text-secondary)]`}>Sócio não encontrado (ou sem permissão). <Link to="/socios" className="font-semibold text-[var(--accent-primary)] underline">Voltar à lista</Link></div>;

  const fin = financialOf(inst, member.has_agreement);
  const acc = accessOf(member.contract_status, fin, member.facial_status);
  const reason = accessReason(member.contract_status, fin);
  const late = inst.filter((x) => instState(x) === 'vencida');
  const next = inst.filter((x) => x.status === 'aberta').sort((a, b) => a.due_date.localeCompare(b.due_date))[0] ?? null;
  const activeDeps = deps.filter((d) => d.status === 'ativo');
  const paying = payingPeople(activeDeps, plan?.child_free_age ?? null, todayAcre());
  const bought = member.people_count ?? plan?.paying_people_max ?? null;   // o que o sócio comprou
  const wa = waLink(member.holder_phone);
  const ctx: Ctx = { member, plan, plans, deps, inst, events, canManage, canFinance, canCpf, nameOf, reload: () => void load() };
  const alerts: string[] = [];
  if (late.length) alerts.push(`${late.length} parcela(s) vencida(s)`);
  if (member.registration_status !== 'conferido') alerts.push(`Cadastro: ${REGISTRATION[member.registration_status].label.toLowerCase()}`);
  if (bought && paying > bought) alerts.push('Mais pessoas pagantes do que o comprado');
  if (activeDeps.some((d) => d.doc_status !== 'conferido')) alerts.push('Dependente com documentação não conferida');
  if (!plan) alerts.push('Sem plano vinculado');

  const situation = (
    <section className={`${boxCls} p-4`} aria-label="Situação do sócio">
      <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-[var(--color-text-primary)]"><Info className="h-5 w-5 text-[var(--accent-primary)]" /> Situação do sócio</h3>
      <div className={`flex items-center gap-3 rounded-[var(--radius-control)] p-3 ${acc === 'apto' ? 'bg-[rgba(34,197,94,0.12)]' : acc === 'bloqueado' ? 'bg-[rgba(239,68,68,0.12)]' : 'bg-[rgba(245,158,11,0.14)]'}`}>
        <span className={`shrink-0 ${acc === 'apto' ? 'text-[var(--color-success)]' : acc === 'bloqueado' ? 'text-[var(--color-error)]' : 'text-[#B45309]'}`}>
          {acc === 'apto' ? <CheckCircle2 className="h-6 w-6" /> : acc === 'bloqueado' ? <Lock className="h-6 w-6" /> : <AlertCircle className="h-6 w-6" />}
        </span>
        <div className="min-w-0">
          <div className="text-lg font-bold text-[var(--color-text-primary)]">{ACCESS[acc].label}</div>
          <div className="text-xs text-[var(--color-text-secondary)]">{reason || (acc === 'apto' ? 'Contrato vigente, sem parcela vencida e facial cadastrado.' : 'Falta o cadastro facial.')}</div>
        </div>
      </div>
      <dl className="mt-2 divide-y divide-[var(--color-border-soft)] text-sm">
        {([
          ['Contrato', <Pill key="c" l={CONTRACT[member.contract_status]} />], ['Plano', plan?.name ?? '—'],
          ['Parcelas', inst.length ? `${inst.filter((x) => x.status === 'paga').length}/${inst.filter((x) => x.status !== 'cancelada').length} pagas` : 'Sem parcelas'],
          ['Financeiro', <Pill key="f" l={FINANCIAL[fin]} />], ['Próximo vencimento', next ? fmtDate(next.due_date) : '—'],
          ['Aditivo', <Pill key="a" l={ADDENDUM[member.addendum_status]} />], ['Dependentes', `${activeDeps.length} ativo(s)`],
          ['Cadastro facial', member.facial_status === 'cadastrado' ? 'Cadastrado' : member.facial_status === 'pendente' ? 'Pendente' : 'Não cadastrado'],
        ] as [string, React.ReactNode][]).map(([k, v]) => <div key={k} className="flex items-center justify-between gap-3 py-2"><dt className="text-[var(--color-text-secondary)]">{k}</dt><dd className="text-right font-semibold text-[var(--color-text-primary)]">{v}</dd></div>)}
      </dl>
    </section>
  );

  return (
    <div className="@container/mem flex w-full flex-col gap-3">
      <Link to="/socios" className="inline-flex items-center gap-1 self-start text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"><ArrowLeft className="h-3.5 w-3.5" /> Voltar para a lista de sócios</Link>
      <header className="flex flex-wrap items-start justify-between gap-3 @min-[1100px]/mem:flex-nowrap">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-xl font-bold text-[var(--color-text-primary)] @min-[700px]/mem:text-2xl">{member.holder_name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-[var(--color-text-secondary)]">
              <span className="inline-flex items-center gap-1.5"><Layers className="h-4 w-4" />{plan ? plan.name : 'Sem plano'}</span>
              <span className="hidden h-4 w-px bg-[var(--color-border-card)] @min-[560px]/mem:block" aria-hidden />
              <span className="inline-flex items-center gap-1.5"><FileText className="h-4 w-4" />{member.titulo ? `Passaporte ${member.titulo}` : 'Sem nº de passaporte'}</span>
              <span className="hidden h-4 w-px bg-[var(--color-border-card)] @min-[560px]/mem:block" aria-hidden />
              <span className="inline-flex items-center gap-1.5"><UserRound className="h-4 w-4" />CPF {cpf ? fmtCpf(cpf) : canCpf ? <button type="button" onClick={() => void revealCpf()} className="font-semibold text-[var(--accent-primary)] hover:underline">ver</button> : 'protegido'}</span>
              <Pill l={CONTRACT[member.contract_status]} />
              {alerts.map((a) => <span key={a} className="inline-flex items-center gap-1 rounded-full bg-[rgba(245,158,11,0.16)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-text-primary)]"><AlertTriangle className="h-3.5 w-3.5" /> {a}</span>)}
            </div>
          </div>
        </div>
        <div className="relative flex max-w-full shrink-0 flex-wrap gap-2">
          {canManage && <Button onClick={() => void saveHolder()} disabled={!dirty} loading={saving}><Save className="h-4 w-4" /> Salvar alterações</Button>}
          <Button variant="outline" onClick={() => setTab('documentos')}><FileText className="h-4 w-4" /> Documentos</Button>
          <Button variant="outline" onClick={() => setTab('historico')}><History className="h-4 w-4" /> Histórico</Button>
          <Button variant="outline" size="icon" aria-label="Mais ações" aria-expanded={menu} onClick={() => setMenu((v) => !v)}><MoreHorizontal /></Button>
          {menu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 top-11 z-40 w-60 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface-raised)] p-1 shadow-xl">
                {wa && <a role="menuitem" href={wa} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><MessageCircle className="h-4 w-4" /> Iniciar contato (WhatsApp)</a>}
                {member.contact_id && <Link role="menuitem" to={`/contacts/${member.contact_id}`} className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><UserRound className="h-4 w-4" /> Abrir contato</Link>}
                <button type="button" role="menuitem" onClick={() => { setMenu(false); setNote(true); }} className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><StickyNote className="h-4 w-4" /> Registrar observação</button>
                {canManage && <button type="button" role="menuitem" onClick={() => { setMenu(false); setStatusOpen(true); }} className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><ShieldCheck className="h-4 w-4" /> Mudar situação do contrato</button>}
                {canManage && <button type="button" role="menuitem" onClick={() => { setMenu(false); setTransferOpen(true); }} className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><ArrowLeftRight className="h-4 w-4" /> Transferir para outra pessoa</button>}
                {plan && <Link role="menuitem" to={`/planos/${plan.id}`} className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><Layers className="h-4 w-4" /> Ver plano</Link>}
              </div>
            </>
          )}
        </div>
      </header>

      <div className="grid gap-3 @min-[1150px]/mem:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-3">
          <TabsBar tabs={TABS} value={tab} onChange={setTab} />
          {tab === 'resumo' && (
            <div className="flex flex-col gap-4">
              <div className="@min-[1150px]/mem:hidden">{situation}</div>
              <div className="grid gap-2 @min-[620px]/mem:grid-cols-2 @min-[1000px]/mem:grid-cols-4">
                <Kpi icon={<Wallet />} label="Aquisição contratada" value={member.acquisition_cents != null ? brl(member.acquisition_cents) : '—'} />
                <Kpi icon={<Receipt />} label="Parcelas" value={inst.length ? `${inst.filter((x) => x.status === 'paga').length} de ${inst.length} pagas` : 'Sem parcelas'} sub={inst.length ? (late.length ? `${late.length} vencida(s)` : 'nenhuma vencida') : undefined} />
                <Kpi icon={<CalendarClock />} label="Próximo vencimento" value={next ? fmtDate(next.due_date) : '—'} sub={next ? brl(next.amount_cents) : undefined} />
                <Kpi icon={<UsersRound />} label="Pessoas" value={bought ? `${paying} de ${bought}` : `1 + ${activeDeps.length}`} sub={bought ? 'cadastradas / compradas' : undefined} />
              </div>

              <Card title="Dados principais" icon={<UserRound className="h-5 w-5" />}>
                <dl className="grid gap-x-6 gap-y-4 @min-[560px]/mem:grid-cols-2 @min-[860px]/mem:grid-cols-3">
                  <InfoItem icon={<Phone />} label="Celular" value={member.holder_phone ? formatPhoneDisplay(member.holder_phone) : '—'} />
                  <InfoItem icon={<Mail />} label="E-mail" value={dash(member.holder_email)} />
                  <InfoItem icon={<CalendarDays />} label="Nascimento" value={fmtDate(member.holder_birth) || '—'} />
                  <InfoItem icon={<MapPin />} label="Cidade" value={member.address_city ? `${member.address_city}${member.address_uf ? `/${member.address_uf}` : ''}` : '—'} />
                  <InfoItem icon={<Layers />} label="Cadastro" value={REGISTRATION[member.registration_status].label} />
                  <InfoItem icon={<Layers />} label="Origem" value={ORIGIN[member.origin] ?? member.origin} />
                  <InfoItem icon={<CalendarDays />} label="Data do contrato" value={fmtDate(member.contract_date) || '—'} />
                  <InfoItem icon={<CalendarDays />} label="Vigência" value={member.start_date ? `${fmtDate(member.start_date)} → ${fmtDate(member.renewal_date) || '—'}` : '—'} />
                  <InfoItem icon={<ShieldCheck />} label="Situação no Pocket" value={dash(member.pocket_status)} />
                </dl>
              </Card>

              <div className="grid gap-4 @min-[900px]/mem:grid-cols-2">
                <Card title="Contato e Endereço" icon={<MapPin className="h-5 w-5" />}>
                  <dl className="grid gap-x-5 gap-y-4 @min-[460px]/mem:grid-cols-3">
                    <InfoItem icon={<Phone />} label="Telefone / WhatsApp" value={member.holder_phone ? formatPhoneDisplay(member.holder_phone) : '—'} />
                    <InfoItem icon={<Phone />} label="Telefone fixo" value={member.holder_phone2 ? formatPhoneDisplay(member.holder_phone2) : '—'} />
                    <InfoItem icon={<Mail />} label="E-mail" value={dash(member.holder_email)} />
                  </dl>
                  <dl className="mt-4 border-t border-[var(--color-border-soft)] pt-4">
                    <InfoItem icon={<Home />} label="Endereço" value={[
                      [member.address_street, member.address_number].filter(Boolean).join(', '), member.address_district,
                      member.address_city ? `${member.address_city}${member.address_uf ? `/${member.address_uf}` : ''}` : null,
                      member.address_cep ? `CEP ${member.address_cep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}` : null, member.address,
                    ].filter((x) => x && String(x).trim()).join(' · ') || '—'} />
                  </dl>
                </Card>
                <Card title="Pagamento e manutenção" icon={<CreditCard className="h-5 w-5" />}>
                  <dl className="grid gap-x-5 gap-y-4 @min-[460px]/mem:grid-cols-2">
                    <InfoItem icon={<CalendarDays />} label="Frequência da manutenção" value={`${member.maintenance_frequency ? FREQ[member.maintenance_frequency] ?? member.maintenance_frequency : '—'}${member.payment_day ? ` · dia ${member.payment_day}` : ''}`} />
                    <InfoItem icon={<Wallet />} label="R$ manutenção" value={member.maintenance_cents != null ? brl(member.maintenance_cents) : '—'} />
                    <InfoItem icon={<Hash />} label="Nº do processo" value={dash(member.process_number)} />
                    <InfoItem icon={<CreditCard />} label="Forma de pagamento" value={dash(member.payment_method_note)} />
                  </dl>
                </Card>
              </div>

              <div className="grid gap-4 @min-[900px]/mem:grid-cols-2">
                <Card title={`Dependentes (${activeDeps.length})`} icon={<UsersRound className="h-5 w-5" />}
                  actions={canManage && <Button size="sm" onClick={() => setNewDep(true)}><Plus className="h-3.5 w-3.5" /> Novo dependente</Button>}>
                  {plan && bought != null && (
                    <Notice tone={paying > bought ? 'bad' : 'info'}>
                      <span className="flex items-start gap-2"><Info className="mt-px h-4 w-4 shrink-0 text-[var(--accent-primary)]" /><span><b>{plan.name}</b>: {paying} de {bought} {bought === 1 ? 'pessoa' : 'pessoas'} compradas (contando o titular){plan.child_free_age ? ` · crianças abaixo de ${plan.child_free_age} anos são isentas (com comprovação), cadastradas fora do limite` : ''}.</span></span>
                    </Notice>
                  )}
                  {activeDeps.length === 0 ? <div className="mt-3 text-sm text-[var(--color-text-secondary)]">Nenhum dependente ativo.</div> : (
                    <ul className="mt-3 flex flex-col divide-y divide-[var(--color-border-soft)]">
                      {activeDeps.slice(0, 5).map((d) => {
                        const age = ageOn(d.birth_date, todayAcre());
                        const free = isFreeChild(d.birth_date, plan?.child_free_age ?? null, todayAcre());
                        return (
                          <li key={d.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                            <span className="min-w-0"><span className="block truncate font-semibold text-[var(--color-text-primary)]">{d.name}</span>
                              <span className="text-xs text-[var(--color-text-muted)]">{REL[d.relationship] ?? d.relationship} · {age != null ? `${age} ano(s)` : 'idade não informada'}</span></span>
                            {plan?.paying_people_max != null && <Pill l={free ? { label: 'Isento', tone: 'info' } : { label: 'Pagante', tone: 'muted' }} />}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {activeDeps.length > 5 && <button type="button" className="mt-2 text-xs font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => setTab('dependentes')}>Ver todos ({activeDeps.length})</button>}
                </Card>
                <Card title="Últimas ações" icon={<Activity className="h-5 w-5" />} actions={<button type="button" className="text-xs font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => setTab('historico')}>Ver tudo</button>}>
                  {events.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Sem registros.</div> : (
                    <ul className="flex flex-col gap-2 text-[13px]">
                      {events.slice(0, 5).map((e) => (
                        <li key={e.id} className="flex min-w-0 items-start gap-2.5">
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--accent-primary)]" aria-hidden />
                          <span className="min-w-0 truncate" title={withReason(e)}><span className="text-[var(--color-text-muted)]">{fmtDateTime(e.at)} · </span><span className="text-[var(--color-text-primary)]">{withReason(e)}</span></span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              <Card title="Observações internas" icon={<MessageSquare className="h-5 w-5" />}>
                {editNotes && canManage ? (
                  <div className="flex flex-col gap-2">
                    <textarea aria-label="Observações internas" autoFocus className={`${inputCls} h-28 py-2`} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} maxLength={2000} />
                    <p className="text-xs text-[var(--color-text-muted)]">Grave com “Salvar alterações”.</p>
                  </div>
                ) : (
                  <div className="flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3 py-2.5">
                    <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm text-[var(--color-text-primary)]">{h.notes.trim() || <span className="text-[var(--color-text-muted)]">Sem observações.</span>}</p>
                    {canManage && <button type="button" aria-label="Editar observações" onClick={() => setEditNotes(true)} className="shrink-0 rounded p-1 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"><Pencil className="h-4 w-4" /></button>}
                  </div>
                )}
              </Card>
            </div>
          )}
          {tab === 'titular' && <HolderForm h={h} setH={setH} isNew={false} canEdit={canManage} canCpf={canCpf} onRevealCpf={() => void revealCpf()} />}
          {tab === 'dependentes' && <DependentsTab ctx={ctx} />}
          {tab === 'contrato' && <ContractTab ctx={ctx} onChanged={(m) => { setMember(m); void load(); }} />}
          {tab === 'parcelas' && <InstallmentsTab ctx={ctx} addendum={addendum} onChanged={(m) => { setMember(m); void load(); }} />}
          {tab === 'documentos' && <DocumentsTab ctx={ctx} addendum={addendum} />}
          {tab === 'aditivos' && <AddendumTab ctx={ctx} addendum={addendum} />}
          {tab === 'facial' && <FacialTab ctx={ctx} onChanged={(m) => { setMember(m); void load(); }} />}
          {tab === 'portal' && <MemberPortalTab memberId={member.id} canManage={canManage} />}
          {tab === 'pocket' && <PocketTab ctx={ctx} onChanged={(p) => setMember((m) => (m ? { ...m, ...p } : m))} />}
          {tab === 'historico' && <HistoryTab ctx={ctx} />}
          {canManage && <SaveBar dirty={dirty} saving={saving} onSave={() => void saveHolder()} onDiscard={() => { setH(base); setEditNotes(false); }} />}
        </div>
        <div className="hidden @min-[1150px]/mem:block">{situation}</div>
      </div>
      {newDep && <DependentDialog memberId={member.id} dep={null} onClose={() => setNewDep(false)} onSaved={() => { setNewDep(false); void load(); }} />}
      {note && <NoteDialog row={member} onClose={() => setNote(false)} onSaved={() => void load()} />}
      {transferOpen && <TransferDialog member={member} onClose={() => setTransferOpen(false)} onDone={() => { setTransferOpen(false); setCpf(null); void load(); }} />}
      {statusOpen && <ContractStatusDialog member={member} plan={plan} onClose={() => setStatusOpen(false)} onDone={() => { setStatusOpen(false); void load(); }} />}
    </div>
  );
}
