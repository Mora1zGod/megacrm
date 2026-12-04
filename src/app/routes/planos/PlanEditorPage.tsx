import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle, ChevronRight, Copy, Eye, FileText, History, Info, Layers, Loader2, Lock, Pencil, Plug, Plus, Receipt, RefreshCw, Rocket, Save,
  ScrollText, ShieldCheck, Upload, Users, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getSupabase } from '@/lib/supabase';
import { useOperators, operatorLabel } from '@/hooks/useOperators';
import { usePermission } from '../../providers/PermissionsProvider';
import { Card, Field, Notice, Select, TabsBar } from '../socios/formParts';
import { TemplateEditor } from '../socios/docTemplates';
import { addendumApplicability, firstChargeMonth, fmtMonth, maintenanceCents } from '../socios/socRules';
import {
  ADDENDUM_COLS, ADDENDUM_DOC, CHANNEL, COMMERCIAL, DEPRULE, FAMILY, MILESTONE, PLAN_COLS, PLAN_DOC_KIND, Pill, TERM, TRI, boxCls, brl, centsInput,
  currentOrgId, dbError, fmtCnpj, fmtDate, fmtDateTime, inputCls, labelCls, maskCnpj, onlyDigits, openSocFile, parseBRL, todayAcre, uploadSocFile,
  type Addendum, type Plan, type PlanPrice, type SaleChannel, type SocDoc,
} from '../socios/sociosShared';
import { PlanStatusDialog, termText } from './PlanosPage';
import { maskMoney } from '@/lib/money';

// Tela 4 — editor de plano (/planos/:id). Serve para todas as famílias; o aditivo fica separado das regras efetivas.
// Plano publicado: regra de contrato travada (duplicar versão). Aditivo: minuta → jurídico → publicado → aceite → aplicável.

type Tab = 'dados' | 'composicao' | 'valores' | 'contrato' | 'cobranca' | 'aditivo' | 'documentos' | 'integracoes' | 'historico';
interface PlanEvent { id: string; kind: string; meta: Record<string, unknown>; actor: string | null; at: string }

const LOCKED_FIELDS: (keyof Plan)[] = ['family', 'term_kind', 'term_value', 'has_maintenance', 'auto_renew', 'transfer_rule', 'dependents_rule',
  'paying_people_max', 'child_free_age', 'cedente_name', 'cedente_cnpj', 'start_milestone', 'contract_version', 'default_rules'];
const EDIT_FIELDS: (keyof Plan)[] = ['name', ...LOCKED_FIELDS, 'rules_status', 'summary', 'internal_notes', 'pocket_instructions', 'sale_channels', 'site_order'];
const FIELD_LABEL: Record<string, string> = {
  name: 'Nome', family: 'Família', term_kind: 'Tipo de vigência', term_value: 'Duração', has_maintenance: 'Manutenção mensal', auto_renew: 'Renovação automática',
  transfer_rule: 'Transferência', dependents_rule: 'Regra de dependentes', paying_people_max: 'Máx. pessoas pagantes', child_free_age: 'Idade de isenção',
  cedente_name: 'Cedente', cedente_cnpj: 'CNPJ do cedente', start_milestone: 'Marco de início', contract_version: 'Versão contratual',
  default_rules: 'Inadimplência', rules_status: 'Regras', summary: 'Resumo contratual', internal_notes: 'Observações internas', pocket_instructions: 'Instruções para o Pocket',
  commercial_status: 'Estado comercial', holder_cents: 'Manutenção do titular', dependent_cents: 'Valor por dependente', status: 'Situação',
  cleared_clauses: 'Cláusulas liberadas', document_id: 'Documento', phase1_opened_on: 'Abertura da 1ª fase', adjust_pct: 'Reajuste', fixed_months: 'Meses fixos',
  legal_notes: 'Notas jurídicas', sale_channels: 'Canais de venda', site_order: 'Ordem no site', price_cents: 'Valor', valid_to: 'Fim da vigência', approved_at: 'Aprovado em', published_at: 'Publicado em',
};
const fmtVal = (k: string, v: unknown): string => {
  if (v == null || v === '') return '—';
  if (/_cents$/.test(k) || k === 'valor') return brl(Number(v));
  if (k === 'cedente_cnpj') return fmtCnpj(String(v));
  if (k === 'commercial_status') return COMMERCIAL[v as keyof typeof COMMERCIAL]?.label ?? String(v);
  if (k === 'status') return ADDENDUM_DOC[v as keyof typeof ADDENDUM_DOC]?.label ?? String(v);
  if (['has_maintenance', 'auto_renew', 'transfer_rule'].includes(k)) return TRI[v as keyof typeof TRI] ?? String(v);
  if (k === 'term_kind') return TERM[v as keyof typeof TERM] ?? String(v);
  if (k === 'dependents_rule') return DEPRULE[v as keyof typeof DEPRULE] ?? String(v);
  if (k === 'start_milestone') return MILESTONE[v as keyof typeof MILESTONE] ?? String(v);
  if (k === 'sale_channels' && Array.isArray(v)) return v.map((c) => CHANNEL[c as SaleChannel] ?? c).join(', ') || 'nenhum';
  if (Array.isArray(v)) return v.join(', ') || '—';
  if (/_at$/.test(k)) return fmtDateTime(String(v));
  return String(v);
};
function planEventText(e: PlanEvent): string {
  const m = e.meta ?? {};
  const changes = (obj: Record<string, unknown>) => Object.entries(obj).filter(([k]) => !['titulo', 'motivo', 'mudou'].includes(k) && typeof obj[k] === 'object' && obj[k] && 'para' in (obj[k] as object))
    .map(([k, v]) => `${FIELD_LABEL[k] ?? k}: ${fmtVal(k, (v as { de: unknown }).de)} → ${fmtVal(k, (v as { para: unknown }).para)}`).join('; ');
  const motivo = m.motivo ? ` — motivo: ${String(m.motivo)}` : '';
  switch (e.kind) {
    case 'plano_criado': return `Plano criado (versão ${m.versao ?? 1})`;
    case 'estado_comercial': return `Estado comercial: ${changes(m)}${motivo}`;
    case 'plano_alterado': return `Alterado — ${changes(m)}${motivo}`;
    case 'preco_incluido': return `Preço incluído: lote ${m.lote ?? '—'} · ${m.pessoas ?? '—'} pessoa(s) · ${brl(Number(m.valor))} desde ${fmtDate(String(m.de))}`;
    case 'preco_alterado': return `Preço lote ${m.lote ?? '—'} · ${m.pessoas ?? '—'} pessoa(s): ${changes((m.mudou ?? {}) as Record<string, unknown>)}`;
    case 'preco_removido': return `Preço removido (rascunho): lote ${m.lote ?? '—'} · ${m.pessoas ?? '—'} pessoa(s)`;
    case 'documento_incluido': return `Documento incluído: ${m.titulo} (SHA-256 ${String(m.sha256).slice(0, 12)}…)`;
    case 'documento_excluido': return `Documento excluído: ${m.titulo}`;
    case 'aditivo_criado': return `Aditivo criado: ${m.titulo}`;
    case 'aditivo_situacao': return `Aditivo ${m.titulo}: ${changes(m)}${motivo}`;
    case 'aditivo_clausula': return `Aditivo ${m.titulo}: ${String(m.motivo ?? 'cláusula liberada')}`;
    case 'aditivo_alterado': return `Aditivo ${m.titulo}: ${changes(m)}${motivo}`;
    default: return e.kind;
  }
}

export default function PlanEditorPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('aba') as Tab) || 'dados';
  const setTab = (t: Tab) => setParams((p) => { p.set('aba', t); return p; }, { replace: true });
  const navigate = useNavigate();
  const perms = usePermission();
  const canPlans = perms.can('socios.plans');
  const canApprove = perms.can('socios.addendum_approve');
  const { allOperators } = useOperators();
  const nameOf = useCallback((uid: string | null) => operatorLabel(allOperators.find((o) => o.user_id === uid)) || 'alguém', [allOperators]);

  const [plan, setPlan] = useState<Plan | null | undefined>(undefined);
  const [form, setForm] = useState<Partial<Plan>>({});
  const [prices, setPrices] = useState<PlanPrice[]>([]);
  const [docs, setDocs] = useState<SocDoc[]>([]);
  const [addenda, setAddenda] = useState<Addendum[]>([]);
  const [events, setEvents] = useState<PlanEvent[]>([]);
  const [counts, setCounts] = useState<{ members: number; vigentes: number; accepted: number }>({ members: 0, vigentes: 0, accepted: 0 });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [statusTo, setStatusTo] = useState<'ativo' | 'inativo' | 'legado' | 'arquivado' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const sb = getSupabase();
    const [p, pr, d, a, ev, mc, mv] = await Promise.all([
      sb.from('soc_plans').select(PLAN_COLS).eq('id', id).maybeSingle(),
      sb.from('soc_plan_prices').select('id, plan_id, lote, people, price_cents, valid_from, valid_to, note, created_at').eq('plan_id', id).order('lote', { nullsFirst: true }).order('people', { nullsFirst: true }).order('valid_from'),
      sb.from('soc_plan_documents').select('id, kind, title, version_label, path, sha256, size_bytes, mime, uploaded_by, uploaded_at, deleted_at').eq('plan_id', id).order('uploaded_at', { ascending: false }),
      sb.from('soc_addenda').select(ADDENDUM_COLS).eq('plan_id', id).order('created_at', { ascending: false }),
      sb.from('soc_plan_events').select('id, kind, meta, actor, at').eq('plan_id', id).order('at', { ascending: false }).limit(60),
      sb.from('soc_members').select('id', { count: 'exact', head: true }).eq('plan_id', id),
      sb.from('soc_members').select('id', { count: 'exact', head: true }).eq('plan_id', id).eq('contract_status', 'vigente'),
    ]);
    if (p.error) { setError(dbError(p.error.message)); return; }
    const pl = (p.data as Plan | null) ?? null;
    setPlan(pl);
    if (pl) setForm(Object.fromEntries(EDIT_FIELDS.map((k) => [k, pl[k]])) as Partial<Plan>);
    setPrices((pr.data ?? []) as PlanPrice[]);
    setDocs((d.data ?? []) as SocDoc[]);
    const ad = (a.data ?? []) as Addendum[];
    setAddenda(ad);
    setEvents((ev.data ?? []) as PlanEvent[]);
    let accepted = 0;
    if (ad.length) {
      const { count } = await sb.from('soc_addendum_acceptances').select('id', { count: 'exact', head: true }).in('addendum_id', ad.map((x) => x.id)).is('revoked_at', null);
      accepted = count ?? 0;
    }
    setCounts({ members: mc.count ?? 0, vigentes: mv.count ?? 0, accepted });
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const draft = plan?.commercial_status === 'rascunho';
  // 04/12/2026: regra de contrato só trava se alguém já está vinculado (o banco confere também os pedidos do site)
  const lockedRules = !canPlans || (!draft && counts.members > 0);
  const changed = useMemo(() => (plan ? EDIT_FIELDS.filter((k) => JSON.stringify(form[k] ?? null) !== JSON.stringify(plan[k] ?? null)) : []), [form, plan]);
  const dirty = changed.length > 0;
  const set = <K extends keyof Plan>(k: K) => (v: Plan[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    if (!plan || !dirty) return;
    if ((form.name ?? '').trim().length < 2) { toast.error('Informe o nome do plano.'); return; }
    if (form.cedente_cnpj && !/^\d{14}$/.test(form.cedente_cnpj)) { toast.error('CNPJ do cedente deve ter 14 números.'); return; }
    setSaving(true);
    const row = Object.fromEntries(changed.map((k) => [k, form[k] === '' ? null : form[k]]));
    const { data, error: e } = await getSupabase().from('soc_plans').update(row).eq('id', plan.id).eq('updated_at', plan.updated_at).select(PLAN_COLS).maybeSingle();
    setSaving(false);
    if (e) { toast.error('Não foi possível salvar', { description: dbError(e.message) }); return; }
    if (!data) { toast.error('Outra pessoa alterou este plano agora. Recarregue para ver a versão atual.'); return; }
    toast.success('Rascunho salvo');
    void load();
  }
  async function duplicate() {
    const { data, error: e } = await getSupabase().rpc('soc_plan_duplicate', { p_plan: id });
    if (e) { toast.error('Não foi possível duplicar', { description: dbError(e.message) }); return; }
    toast.success('Nova versão criada como rascunho');
    navigate(`/planos/${String(data)}`);
  }

  if (error) {
    return (
      <div className={`${boxCls} m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center`}>
        <AlertTriangle className="h-7 w-7 text-[var(--color-error)]" /><div className="text-sm text-[var(--color-text-primary)]">Não foi possível abrir o plano.</div>
        <div className="text-xs text-[var(--color-text-muted)]">{error}</div><Button variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Tentar de novo</Button>
      </div>
    );
  }
  if (plan === undefined) return <div className="flex items-center gap-2 p-6 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>;
  if (plan === null) return <div className={`${boxCls} m-auto max-w-md p-6 text-center text-sm`}>Plano não encontrado. <Link className="font-semibold text-[var(--accent-primary)] underline" to="/planos">Voltar</Link></div>;

  const f = form as Plan;
  const tabs: { key: Tab; label: string }[] = [
    { key: 'dados', label: 'Dados' }, { key: 'composicao', label: 'Composição e dependentes' }, { key: 'valores', label: 'Valores' },
    { key: 'contrato', label: 'Vigência e contrato' }, { key: 'cobranca', label: 'Cobrança' }, { key: 'aditivo', label: 'Aditivo' },
    { key: 'documentos', label: 'Documentos' }, { key: 'integracoes', label: 'Integrações' }, { key: 'historico', label: 'Histórico' },
  ];
  const activeAdd = addenda.find((a) => a.status !== 'revogado') ?? null;

  return (
    <div className="@container/pe mx-auto flex w-full max-w-[1400px] flex-col gap-4">
      <nav className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]" aria-label="Caminho">
        <Link to="/planos" className="hover:text-[var(--color-text-primary)] hover:underline">Planos</Link><ChevronRight className="h-3.5 w-3.5" />
        <span className="truncate text-[var(--color-text-secondary)]">{plan.name}</span>
      </nav>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--color-accent-subtle)] text-[var(--accent-primary)] @min-[520px]/pe:inline-flex"><Layers className="h-6 w-6" /></span>
          <div className="min-w-0">
            <h1 className="break-words text-xl font-bold text-[var(--color-text-primary)]">{canPlans && (draft || !lockedRules) ? 'Editar plano' : 'Plano'} · {plan.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Pill l={COMMERCIAL[plan.commercial_status]} /><Pill l={plan.rules_status === 'validado' ? { label: 'Regras validadas', tone: 'ok' } : { label: 'Regras a validar', tone: 'warn' }} />
              <span className="text-xs text-[var(--color-text-muted)]">{FAMILY[plan.family]} · versão {plan.version}{plan.published_at ? ` · publicado em ${fmtDate(plan.published_at)}` : ''}</span>
            </div>
          </div>
        </div>
        <div className="flex max-w-full flex-wrap gap-2">
          {canPlans && <Button variant="outline" onClick={() => setDiffOpen(true)} disabled={!dirty}><Eye className="h-4 w-4" /> Ver mudanças{dirty ? ` (${changed.length})` : ''}</Button>}
          {canPlans && <Button variant="outline" onClick={() => void duplicate()}><Copy className="h-4 w-4" /> Duplicar versão</Button>}
          {canPlans && plan.commercial_status !== 'ativo' && plan.commercial_status !== 'arquivado' && (
            <Button variant="outline" disabled={dirty} title={dirty ? 'Salve antes de publicar' : undefined} onClick={() => setStatusTo('ativo')}><Rocket className="h-4 w-4" /> Publicar versão</Button>
          )}
          {canPlans && <Button onClick={() => void save()} disabled={!dirty} loading={saving}><Save className="h-4 w-4" /> Salvar rascunho</Button>}
        </div>
      </header>

      {!draft && canPlans && lockedRules && <Notice tone="info"><Lock className="mr-1 inline h-3.5 w-3.5" /> Plano {COMMERCIAL[plan.commercial_status].label.toLowerCase()}: as regras de contrato ficam travadas (quem já assinou não muda). Para mudar regra, use <b>Duplicar versão</b> e publique a nova. Resumo, observações e instruções continuam editáveis.</Notice>}
      {plan.rules_status === 'a_validar' && <Notice tone="warn">Regras <b>a validar</b>: o que o contrato de referência não diz fica “A validar” — nada é preenchido por suposição. Só quem aprova pelo jurídico marca como validado.</Notice>}

      <div className="grid gap-4 @min-[1100px]/pe:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <TabsBar tabs={tabs} value={tab} onChange={setTab} />

          {tab === 'dados' && (
            <Card title="Informações do plano" icon={<Info className="h-4 w-4" />}>
              <div className="grid gap-3 @min-[700px]/pe:grid-cols-2">
                <Field label="Nome do plano" required><input className={inputCls} value={f.name ?? ''} onChange={(e) => set('name')(e.target.value)} disabled={!canPlans} maxLength={80} /></Field>
                <Field label="Família do produto" help="AMAI 10, Infinity, PRIME e Vitalício são famílias distintas: regras de uma não valem para outra.">
                  <Select value={f.family} onChange={set('family')} options={FAMILY} disabled={lockedRules} />
                </Field>
                <Field label="Versão contratual" help="Identificação do modelo de contrato desta versão do plano (ex.: “PRIME 2026-v1”).">
                  <input className={inputCls} value={f.contract_version ?? ''} onChange={(e) => set('contract_version')(e.target.value || null)} disabled={lockedRules} maxLength={80} />
                </Field>
                <Field label="Situação das regras" help="Só quem tem a permissão de aprovar aditivos (jurídico) marca como validadas.">
                  <Select value={f.rules_status} onChange={set('rules_status')} options={{ a_validar: 'A validar', validado: 'Validadas pelo jurídico' }} disabled={!canApprove || lockedRules} />
                </Field>
                <Field label="Resumo contratual" className="@min-[700px]/pe:col-span-2"><textarea className={`${inputCls} h-24 py-2`} value={f.summary ?? ''} onChange={(e) => set('summary')(e.target.value || null)} disabled={!canPlans} maxLength={3000} /></Field>
                <Field label="Observações internas" className="@min-[700px]/pe:col-span-2"><textarea className={`${inputCls} h-20 py-2`} value={f.internal_notes ?? ''} onChange={(e) => set('internal_notes')(e.target.value || null)} disabled={!canPlans} maxLength={3000} /></Field>
              </div>
              <div className="mt-4 border-t border-[var(--color-border-soft)] pt-4">
                <div className="text-sm font-semibold text-[var(--color-text-primary)]">Onde este plano é vendido</div>
                {plan.commercial_status !== 'ativo' ? (
                  <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{plan.commercial_status === 'legado'
                    ? 'Legado: não aparece para venda em canal nenhum, mas continua existindo — os sócios dele mantêm acesso e benefícios.'
                    : 'Só plano “ativo para venda” aparece em canal de venda. Publique o plano para escolher os canais.'}</p>
                ) : (
                  <>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(Object.keys(CHANNEL) as SaleChannel[]).map((c) => {
                        const on = (f.sale_channels ?? []).includes(c);
                        return (
                          <label key={c} className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border px-3 py-2 text-sm ${on ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] text-[var(--color-text-primary)]' : 'border-[var(--color-border-card)] text-[var(--color-text-secondary)]'}`}>
                            <input type="checkbox" checked={on} disabled={!canPlans} onChange={(e) => set('sale_channels')(e.target.checked ? [...(f.sale_channels ?? []), c] : (f.sale_channels ?? []).filter((x) => x !== c))} /> {CHANNEL[c]}
                          </label>
                        );
                      })}
                    </div>
                    {(f.sale_channels ?? []).includes('site') && (
                      <Field label="Ordem no site (menor aparece primeiro)" className="mt-3 max-w-[220px]"><input className={inputCls} inputMode="numeric" value={f.site_order ?? ''} disabled={!canPlans} onChange={(e) => set('site_order')(onlyDigits(e.target.value) ? Number(onlyDigits(e.target.value).slice(0, 3)) : null)} /></Field>
                    )}
                    <p className="mt-2 text-xs text-[var(--color-text-muted)]">No site só aparece com preço vigente cadastrado na aba Valores.</p>
                  </>
                )}
              </div>
            </Card>
          )}

          {tab === 'composicao' && (
            <Card title="Composição e dependentes" icon={<Users className="h-4 w-4" />}>
              <div className="grid gap-3 @min-[700px]/pe:grid-cols-2">
                <Field label="Regra de dependentes" className="@min-[700px]/pe:col-span-2"><Select value={f.dependents_rule} onChange={set('dependents_rule')} options={DEPRULE} disabled={lockedRules} /></Field>
                <Field label="Máximo de pessoas pagantes (com o titular)" help="PRIME: 6 (titular + 5). Vazio = sem limite no sistema (o limite do PRIME não se aplica a outros produtos).">
                  <input className={inputCls} inputMode="numeric" value={f.paying_people_max ?? ''} onChange={(e) => set('paying_people_max')(onlyDigits(e.target.value) ? Number(onlyDigits(e.target.value).slice(0, 2)) : null)} disabled={lockedRules} />
                </Field>
                <Field label="Crianças isentas abaixo de (anos)" help="PRIME: menores de 4 anos isentos (com comprovação), fora do limite, mas cadastrados. Ao completar a idade passam a pagantes conforme contrato.">
                  <input className={inputCls} inputMode="numeric" value={f.child_free_age ?? ''} onChange={(e) => set('child_free_age')(onlyDigits(e.target.value) ? Number(onlyDigits(e.target.value).slice(0, 2)) : null)} disabled={lockedRules} />
                </Field>
              </div>
              <p className="mt-3 text-xs text-[var(--color-text-muted)]">O banco confere o limite ao incluir dependente (só quando o plano tem limite). Dependente sem data de nascimento conta como pagante.</p>
            </Card>
          )}

          {tab === 'valores' && <PricesCard plan={plan} prices={prices} canPlans={canPlans} onChanged={() => void load()} />}

          {tab === 'contrato' && (
            <Card title="Vigência e regras do contrato" icon={<ScrollText className="h-4 w-4" />}>
              <div className="grid gap-3 @min-[700px]/pe:grid-cols-2">
                <Field label="Tipo de vigência" required><Select value={f.term_kind} onChange={set('term_kind')} options={TERM} disabled={lockedRules} /></Field>
                <Field label={f.term_kind === 'anos_inauguracao' ? 'Duração (anos)' : 'Duração (meses)'}>
                  <input className={inputCls} inputMode="numeric" value={f.term_value ?? ''} disabled={lockedRules || !['meses', 'anos_inauguracao'].includes(f.term_kind)}
                    onChange={(e) => set('term_value')(onlyDigits(e.target.value) ? Number(onlyDigits(e.target.value).slice(0, 3)) : null)} />
                </Field>
                <Field label="Marco de início" help="Quando começa a contar: na contratação ou na inauguração do parque."><Select value={f.start_milestone} onChange={set('start_milestone')} options={MILESTONE} disabled={lockedRules} /></Field>
                <Field label="Renovação automática"><Select value={f.auto_renew} onChange={set('auto_renew')} options={TRI} disabled={lockedRules} /></Field>
                <Field label="Transferência" help="Nunca presumir: “Não” ou “A validar” bloqueiam a situação Transferido no sócio."><Select value={f.transfer_rule} onChange={set('transfer_rule')} options={TRI} disabled={lockedRules} /></Field>
                <Field label="Inadimplência"><Select value={f.default_rules} onChange={set('default_rules')} options={{ bloqueio_acesso: 'Suspende o acesso ao parque', a_validar: 'A validar' }} disabled={lockedRules} /></Field>
                <Field label="Cedente (razão social)" help="Conforme o instrumento realmente assinado. O sistema nunca troca AMAI PARK LTDA por AMAZON EVENTOS LTDA sozinho.">
                  <input className={inputCls} value={f.cedente_name ?? ''} onChange={(e) => set('cedente_name')(e.target.value || null)} disabled={lockedRules} maxLength={160} />
                </Field>
                <Field label="CNPJ do cedente"><input className={inputCls} inputMode="numeric" value={maskCnpj(f.cedente_cnpj ?? '')} onChange={(e) => set('cedente_cnpj')(onlyDigits(e.target.value) || null)} disabled={lockedRules} /></Field>
              </div>
              <p className="mt-3 text-xs text-[var(--color-text-muted)]">Vigência atual: <b className="text-[var(--color-text-primary)]">{termText(f)}</b>. Contratos já assinados guardam a versão e o preço deles; publicar versão nova não muda contrato antigo.</p>
            </Card>
          )}
          {tab === 'contrato' && (
            <TemplateEditor planId={plan.id} kind="contrato" canEdit={canPlans} canPublish={canPlans} nameOf={nameOf}
              defaultTitle={`INSTRUMENTO PARTICULAR DE CESSÃO DE DIREITO DE USO — ${plan.name}`} />
          )}

          {tab === 'cobranca' && (
            <Card title="Cobrança" icon={<Receipt className="h-4 w-4" />}>
              <div className="grid gap-3 @min-[700px]/pe:grid-cols-2">
                <Field label="Manutenção mensal" help="PRIME não tem manutenção mensal. Aquisição (parcelas) e manutenção ficam sempre separadas."><Select value={f.has_maintenance} onChange={set('has_maintenance')} options={TRI} disabled={lockedRules} /></Field>
              </div>
              <div className="mt-3"><Notice>Este módulo só lança <b>parcelas de aquisição</b>. Mensalidade de manutenção não é gerada por aqui; a do Infinity é proposta do aditivo (aba Aditivo) e só vale depois de aprovação jurídica, publicação, aceite individual e abertura da 1ª fase.</Notice></div>
            </Card>
          )}

          {tab === 'aditivo' && (
            <AddendaCard plan={plan} addenda={addenda} docs={docs.filter((d) => !d.deleted_at && d.kind === 'aditivo')} canPlans={canPlans} canApprove={canApprove} accepted={counts.accepted} onChanged={() => void load()} />
          )}
          {tab === 'aditivo' && addenda.filter((a) => a.status !== 'revogado').map((a) => (
            <TemplateEditor key={a.id} planId={plan.id} kind="aditivo" addendumId={a.id} canEdit={canPlans || canApprove} canPublish={canApprove} nameOf={nameOf}
              defaultTitle={`TERMO DE ADITAMENTO — ${a.title}`} />
          ))}

          {tab === 'documentos' && <PlanDocsCard plan={plan} docs={docs} canPlans={canPlans} nameOf={nameOf} onChanged={() => void load()} />}

          {tab === 'integracoes' && (
            <Card title="Instruções e integrações" icon={<Plug className="h-4 w-4" />}>
              <Notice tone="warn">Pocket: <b>sem integração homologada</b>. O CRM não envia nada ao Pocket. O texto abaixo é só instrução para a equipe cadastrar lá à mão, enquanto os dois sistemas rodam em paralelo.</Notice>
              <Field label="Instruções para o Pocket" className="mt-3"><textarea className={`${inputCls} h-28 py-2`} value={f.pocket_instructions ?? ''} onChange={(e) => set('pocket_instructions')(e.target.value || null)} disabled={!canPlans} maxLength={3000} /></Field>
            </Card>
          )}

          {tab === 'historico' && (
            <Card title="Histórico do plano" icon={<History className="h-4 w-4" />}>
              {events.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Sem registros.</div> : (
                <ul className="flex flex-col gap-2 text-sm">
                  {events.map((e) => (
                    <li key={e.id} className="border-b border-[var(--color-border-soft)] pb-2 last:border-b-0">
                      <div className="text-xs text-[var(--color-text-muted)]">{fmtDateTime(e.at)} · {e.actor ? nameOf(e.actor) : 'sistema'}</div>
                      <div className="break-words text-[var(--color-text-primary)]">{planEventText(e)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {dirty && (
            <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3 shadow-lg">
              <span className="mr-auto text-xs text-[var(--color-text-secondary)]">{changed.length} campo(s) alterado(s)</span>
              <Button variant="outline" onClick={() => setForm(Object.fromEntries(EDIT_FIELDS.map((k) => [k, plan[k]])) as Partial<Plan>)}>Descartar</Button>
              <Button onClick={() => void save()} loading={saving}><Save className="h-4 w-4" /> Salvar rascunho</Button>
            </div>
          )}
        </div>

        <aside className="flex flex-col gap-4">
          <section className={`${boxCls} p-4`}>
            <div className="text-base font-bold text-[var(--color-text-primary)]">{plan.name}</div>
            <div className="mt-1"><Pill l={COMMERCIAL[plan.commercial_status]} /></div>
            <dl className="mt-3 divide-y divide-[var(--color-border-soft)] text-sm">
              {[
                ['Sócios vinculados', String(counts.members)], ['Contratos vigentes', String(counts.vigentes)], ['Vigência', termText(plan)],
                ['Preços cadastrados', String(prices.length)], ['Aditivo', activeAdd ? ADDENDUM_DOC[activeAdd.status].label : 'Não há'], ['Aceites registrados', String(counts.accepted)],
              ].map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-2"><dt className="text-[var(--color-text-secondary)]">{k}</dt><dd className="text-right font-semibold text-[var(--color-text-primary)]">{v}</dd></div>)}
            </dl>
            {canPlans && plan.commercial_status === 'arquivado' && (
              <div className="mt-3"><Button size="sm" variant="outline" className="w-full" onClick={() => setStatusTo('inativo')}>Desarquivar</Button></div>
            )}
            {canPlans && plan.commercial_status !== 'arquivado' && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                {plan.commercial_status === 'ativo' && <Button size="sm" variant="outline" onClick={() => setStatusTo('inativo')}>Tirar de venda</Button>}
                {plan.commercial_status !== 'legado' && <Button size="sm" variant="outline" onClick={() => setStatusTo('legado')}>Marcar legado</Button>}
                <Button size="sm" variant="outline" onClick={() => setStatusTo('arquivado')}>Arquivar</Button>
              </div>
            )}
          </section>
          <section className={`${boxCls} p-4`}>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--color-text-primary)]"><History className="h-4 w-4" /> Últimas alterações</h3>
            {events.slice(0, 4).map((e) => (
              <div key={e.id} className="border-l-2 border-[var(--accent-primary)] py-1 pl-3 text-xs">
                <div className="text-[var(--color-text-muted)]">{fmtDateTime(e.at)} · {e.actor ? nameOf(e.actor) : 'sistema'}</div>
                <div className="line-clamp-2 text-[var(--color-text-primary)]">{planEventText(e)}</div>
              </div>
            ))}
            {events.length === 0 && <div className="text-xs text-[var(--color-text-muted)]">Sem registros.</div>}
            <button type="button" onClick={() => setTab('historico')} className="mt-2 text-xs font-semibold text-[var(--accent-primary)] hover:underline">Ver histórico completo</button>
          </section>
        </aside>
      </div>

      {diffOpen && (
        <Dialog open onClose={() => setDiffOpen(false)} title="Mudanças não salvas">
          <ul className="flex flex-col gap-2 text-sm">
            {changed.map((k) => <li key={k}><b className="text-[var(--color-text-primary)]">{FIELD_LABEL[k] ?? k}:</b> <span className="text-[var(--color-text-secondary)]">{fmtVal(k, plan[k])} → {fmtVal(k, form[k])}</span></li>)}
          </ul>
          <div className="mt-4 flex justify-end"><Button onClick={() => setDiffOpen(false)}>Fechar</Button></div>
        </Dialog>
      )}
      {statusTo && <PlanStatusDialog plan={{ id: plan.id, name: plan.name, members: counts.members }} to={statusTo} onClose={() => setStatusTo(null)} onDone={() => { setStatusTo(null); void load(); }} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ preços versionados
const addDaysIso = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function PricesCard({ plan, prices, canPlans, onChanged }: { plan: Plan; prices: PlanPrice[]; canPlans: boolean; onChanged: () => void }) {
  const today = todayAcre();
  const [form, setForm] = useState({ lote: '', people: '', value: '', from: today, to: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<PlanPrice | null>(null);
  const [closeDate, setCloseDate] = useState(today);
  const [noEnd, setNoEnd] = useState(false);
  const yesterday = addDaysIso(today, -1);
  // fim que ainda não chegou muda (encurtar até ontem ou voltar a "sem fim"); fim passado fica no histórico — 04/12/2026
  const canEnd = (p: PlanPrice) => !p.valid_to || p.valid_to >= today;
  const openEnd = (p: PlanPrice) => { setClosing(p); setNoEnd(false); setCloseDate(p.valid_to ?? today); };
  const [changing, setChanging] = useState(false);
  const draft = plan.commercial_status === 'rascunho';
  // mesmo lote/pessoas juntos, o mais novo em cima
  const list = [...prices].sort((a, b) => (a.lote ?? 0) - (b.lote ?? 0) || (a.people ?? 0) - (b.people ?? 0) || b.valid_from.localeCompare(a.valid_from));
  const state = (p: PlanPrice) => (p.valid_from > today ? 'futuro' : p.valid_to && p.valid_to < today ? 'encerrado' : 'vigente');
  async function add() {
    const v = parseBRL(form.value);
    if (v == null) { toast.error('Informe o valor.'); return; }
    if (!form.from) { toast.error('Informe o início da vigência.'); return; }
    setBusy(true);
    const { error } = await getSupabase().from('soc_plan_prices').insert({
      plan_id: plan.id, lote: form.lote ? Number(form.lote) : null, people: form.people ? Number(form.people) : null, price_cents: v,
      valid_from: form.from, valid_to: form.to || null, note: form.note.trim() || null,
    });
    setBusy(false);
    if (error) { toast.error('Não foi possível incluir o preço', { description: dbError(error.message) }); return; }
    toast.success('Preço incluído');
    setForm((f) => ({ ...f, value: '', note: '' }));
    onChanged();
  }
  async function close() {
    if (!closing) return;
    if (!noEnd && !closeDate) { toast.error('Informe o último dia.'); return; }
    const { error } = await getSupabase().from('soc_plan_prices').update({ valid_to: noEnd ? null : closeDate }).eq('id', closing.id);
    if (error) { toast.error('Não foi possível mudar a vigência', { description: dbError(error.message) }); return; }
    toast.success(noEnd ? 'Preço volta a valer sem fim' : 'Fim da vigência gravado');
    setClosing(null);
    onChanged();
  }
  async function remove(p: PlanPrice) {
    const { error } = await getSupabase().from('soc_plan_prices').delete().eq('id', p.id);
    if (error) { toast.error('Não foi possível remover', { description: dbError(error.message) }); return; }
    onChanged();
  }
  return (
    <Card title="Tabela de preços de aquisição (por lote, pessoas e vigência)" icon={<Receipt className="h-4 w-4" />}>
      <Notice>Preço nunca vem das imagens de referência. Cadastre o valor aprovado pela diretoria com a data de início. Em plano publicado use <b>Alterar valores</b>: o preço atual fica guardado até a véspera e o novo vale a partir da data escolhida — quem já contratou guarda o preço dele.</Notice>
      {canPlans && !draft && plan.commercial_status !== 'arquivado' && prices.some((p) => state(p) === 'vigente') && (
        <div className="mt-3 flex justify-end"><Button onClick={() => setChanging(true)}><Pencil className="h-4 w-4" /> Alterar valores</Button></div>
      )}
      {prices.length === 0 ? <div className="mt-3 text-sm text-[var(--color-text-muted)]">Nenhum preço cadastrado.</div> : (
        <>
          <table className="mt-3 hidden w-full text-sm @min-[700px]/pe:table">
            <thead><tr className="text-left text-xs text-[var(--color-text-muted)]"><th className="py-2 font-medium">Lote</th><th className="py-2 font-medium">Pessoas</th><th className="py-2 text-right font-medium">Valor</th><th className="py-2 pl-3 font-medium">Vigência</th><th className="py-2 font-medium">Situação</th><th className="py-2 font-medium">Nota</th><th /></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className="border-t border-[var(--color-border-soft)]">
                  <td className="py-2">{p.lote ? `${p.lote}º` : '—'}</td><td className="py-2">{p.people ?? '—'}</td>
                  <td className="py-2 text-right font-semibold tabular-nums text-[var(--color-text-primary)]">{brl(p.price_cents)}</td>
                  <td className="py-2 pl-3 text-[var(--color-text-secondary)]">{fmtDate(p.valid_from)} → {p.valid_to ? fmtDate(p.valid_to) : 'sem fim'}</td>
                  <td className="py-2"><Pill l={state(p) === 'vigente' ? { label: 'Vigente', tone: 'ok' } : state(p) === 'futuro' ? { label: 'Futuro', tone: 'info' } : { label: 'Encerrado', tone: 'muted' }} /></td>
                  <td className="max-w-[220px] truncate py-2 text-xs text-[var(--color-text-muted)]" title={p.note ?? ''}>{p.note}</td>
                  <td className="py-1 text-right">{canPlans && (draft
                    ? <Button size="sm" variant="ghost" onClick={() => void remove(p)}>Remover</Button>
                    : canEnd(p) && <Button size="sm" variant="ghost" onClick={() => openEnd(p)}>{p.valid_to ? 'Mudar fim' : 'Encerrar'}</Button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-3 flex flex-col gap-2 @min-[700px]/pe:hidden">
            {list.map((p) => (
              <li key={p.id} className="rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><b className="text-[var(--color-text-primary)]">{brl(p.price_cents)}</b><Pill l={state(p) === 'vigente' ? { label: 'Vigente', tone: 'ok' } : state(p) === 'futuro' ? { label: 'Futuro', tone: 'info' } : { label: 'Encerrado', tone: 'muted' }} /></div>
                <div className="text-xs text-[var(--color-text-secondary)]">Lote {p.lote ?? '—'} · {p.people ?? '—'} pessoa(s) · {fmtDate(p.valid_from)} → {p.valid_to ? fmtDate(p.valid_to) : 'sem fim'}</div>
                {canPlans && (draft ? <Button size="sm" variant="ghost" onClick={() => void remove(p)}>Remover</Button> : canEnd(p) && <Button size="sm" variant="ghost" onClick={() => openEnd(p)}>{p.valid_to ? 'Mudar fim da vigência' : 'Encerrar vigência'}</Button>)}
              </li>
            ))}
          </ul>
        </>
      )}
      {canPlans && plan.commercial_status !== 'arquivado' && (
        <div className="mt-4 grid gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] p-3 @min-[700px]/pe:grid-cols-6">
          <Field label="Lote"><input className={inputCls} inputMode="numeric" value={form.lote} onChange={(e) => setForm((x) => ({ ...x, lote: onlyDigits(e.target.value).slice(0, 2) }))} /></Field>
          <Field label="Pessoas"><input className={inputCls} inputMode="numeric" value={form.people} onChange={(e) => setForm((x) => ({ ...x, people: onlyDigits(e.target.value).slice(0, 2) }))} /></Field>
          <Field label="Valor (R$)" required><input className={inputCls} inputMode="decimal" value={form.value} onChange={(e) => setForm((x) => ({ ...x, value: maskMoney(e.target.value) }))} placeholder="0,00" /></Field>
          <Field label="Vale de" required><input className={inputCls} type="date" value={form.from} onChange={(e) => setForm((x) => ({ ...x, from: e.target.value }))} /></Field>
          <Field label="Até (opcional)"><input className={inputCls} type="date" value={form.to} onChange={(e) => setForm((x) => ({ ...x, to: e.target.value }))} /></Field>
          <div className="flex items-end"><Button className="w-full" onClick={() => void add()} loading={busy}><Plus className="h-4 w-4" /> Incluir</Button></div>
          <Field label="Nota (origem do valor, aprovação)" className="@min-[700px]/pe:col-span-6"><input className={inputCls} value={form.note} onChange={(e) => setForm((x) => ({ ...x, note: e.target.value }))} maxLength={300} /></Field>
        </div>
      )}
      {changing && <ChangePricesDialog plan={plan} prices={prices.filter((p) => state(p) === 'vigente')} onClose={() => setChanging(false)} onDone={() => { setChanging(false); onChanged(); }} />}
      {closing && (
        <Dialog open onClose={() => setClosing(null)} title={closing.valid_to ? 'Mudar fim da vigência do preço' : 'Encerrar vigência do preço'}>
          <p className="text-sm text-[var(--color-text-secondary)]">{brl(closing.price_cents)} · lote {closing.lote ?? '—'} · {closing.people ?? '—'} pessoa(s). Quem já contratou continua com este preço.</p>
          <label className={`${labelCls} mt-3`}>Último dia de vigência<input className={inputCls} type="date" value={closeDate} disabled={noEnd} min={closing.valid_from > yesterday ? closing.valid_from : yesterday} onChange={(e) => setCloseDate(e.target.value)} /></label>
          {closing.valid_to && <label className="mt-2 flex items-center gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" checked={noEnd} onChange={(e) => setNoEnd(e.target.checked)} /> Voltar a valer sem fim</label>}
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">Para trocar o valor, use <b>Alterar valores</b>: o atual vale até a véspera e o novo começa na data escolhida, sem fim.</p>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setClosing(null)}>Cancelar</Button><Button onClick={() => void close()}>Salvar</Button></div>
        </Dialog>
      )}
    </Card>
  );
}

// Alterar valores de plano publicado: tudo numa transação (soc_plan_price_change) — encerra na véspera e cria o novo a partir da data.
function ChangePricesDialog({ plan, prices, onClose, onDone }: { plan: Plan; prices: PlanPrice[]; onClose: () => void; onDone: () => void }) {
  const today = todayAcre();
  const fmt = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(prices.map((p) => [p.id, fmt(p.price_cents)])));
  const [from, setFrom] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = [...prices].sort((a, b) => (a.lote ?? 0) - (b.lote ?? 0) || (a.people ?? 0) - (b.people ?? 0));
  const parsed = rows.map((p) => ({ p, cents: parseBRL(vals[p.id] ?? '') }));
  const changed = parsed.filter((x) => x.cents != null && x.cents !== x.p.price_cents);
  const invalid = parsed.some((x) => x.cents == null || x.cents <= 0);
  async function save() {
    if (invalid) { toast.error('Confira os valores: todos precisam ser maiores que zero.'); return; }
    if (!changed.length) { toast.error('Nenhum valor mudou.'); return; }
    if (!from || from < today) { toast.error('A data não pode ser no passado.'); return; }
    setBusy(true);
    const { data, error } = await getSupabase().rpc('soc_plan_price_change', {
      p_plan: plan.id, p_from: from, p_note: note.trim() || null,
      p_items: changed.map((x) => ({ price_id: x.p.id, price_cents: x.cents })),
    });
    setBusy(false);
    if (error) {
      const m = /soc_plan_price_change|function .* does not exist|schema cache/i.test(error.message) ? 'A atualização do banco ainda não foi aplicada no servidor.' : dbError(error.message);
      toast.error('Não foi possível alterar', { description: m }); return;
    }
    toast.success(`${data ?? changed.length} valor(es) alterado(s). O site já usa o novo a partir de ${fmtDate(from)}.`);
    onDone();
  }
  return (
    <Dialog open onClose={onClose} title={`Alterar valores · ${plan.name}`}>
      <p className="text-sm text-[var(--color-text-secondary)]">Mude só os que precisam. O valor antigo fica valendo até a véspera da data abaixo e continua no histórico; quem já contratou mantém o preço dele.</p>
      <table className="mt-3 w-full text-sm">
        <thead><tr className="text-left text-xs text-[var(--color-text-muted)]"><th className="py-1.5 font-medium">Lote</th><th className="py-1.5 font-medium">Pessoas</th><th className="py-1.5 text-right font-medium">Atual</th><th className="py-1.5 pl-3 font-medium">Novo valor (R$)</th></tr></thead>
        <tbody>
          {parsed.map(({ p, cents }) => (
            <tr key={p.id} className="border-t border-[var(--color-border-soft)]">
              <td className="py-1.5">{p.lote ? `${p.lote}º` : '—'}</td><td className="py-1.5">{p.people ?? '—'}</td>
              <td className="py-1.5 text-right tabular-nums text-[var(--color-text-secondary)]">{brl(p.price_cents)}</td>
              <td className="py-1.5 pl-3"><input aria-label={`Novo valor para ${p.people ?? '—'} pessoa(s)`} className={`${inputCls} h-9 ${cents == null || cents <= 0 ? 'border-[var(--color-error)]' : cents !== p.price_cents ? 'border-[var(--accent-primary)] font-semibold' : ''}`} inputMode="decimal" value={vals[p.id] ?? ''} onChange={(e) => setVals((v) => ({ ...v, [p.id]: maskMoney(e.target.value) }))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Novo valor vale a partir de<input className={inputCls} type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className={labelCls}>Nota (aprovação, motivo)<input className={inputCls} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: aprovado pela diretoria em 02/12" /></label>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-xs text-[var(--color-text-muted)]">{changed.length} valor(es) mudando</span>
        <div className="flex gap-2"><Button variant="outline" onClick={onClose}>Cancelar</Button><Button onClick={() => void save()} loading={busy} disabled={!changed.length || invalid}>Salvar novos valores</Button></div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------ documentos do plano
function PlanDocsCard({ plan, docs, canPlans, nameOf, onChanged }: { plan: Plan; docs: SocDoc[]; canPlans: boolean; nameOf: (u: string | null) => string; onChanged: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState('contrato');
  const [title, setTitle] = useState('');
  const [ver, setVer] = useState('');
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<SocDoc | null>(null);
  async function upload() {
    if (!file) { toast.error('Escolha o arquivo.'); return; }
    if (title.trim().length < 2) { toast.error('Dê um título ao documento.'); return; }
    setBusy(true);
    try {
      const org = await currentOrgId();
      if (!org) throw new Error('Sessão sem organização.');
      const up = await uploadSocFile(org, 'planos', plan.id, file);
      const { error } = await getSupabase().from('soc_plan_documents').insert({ plan_id: plan.id, kind, title: title.trim(), version_label: ver.trim() || null, ...up });
      if (error) throw new Error(dbError(error.message));
      toast.success('Documento anexado (com SHA-256)');
      setFile(null); setTitle(''); setVer('');
      onChanged();
    } catch (e) { toast.error('Não foi possível anexar', { description: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!del) return;
    const { error } = await getSupabase().from('soc_plan_documents').update({ deleted_at: new Date().toISOString() }).eq('id', del.id);
    if (error) { toast.error('Não foi possível excluir', { description: dbError(error.message) }); return; }
    setDel(null); onChanged();
  }
  const live = docs.filter((d) => !d.deleted_at);
  return (
    <Card title="Documentos vinculados" icon={<FileText className="h-4 w-4" />}>
      {live.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhum documento anexado.</div> : (
        <ul className="flex flex-col gap-2">
          {live.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] px-3 py-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-[var(--color-text-primary)]">{d.title}{d.version_label ? ` · ${d.version_label}` : ''}</div>
                <div className="truncate text-xs text-[var(--color-text-muted)]">{PLAN_DOC_KIND[d.kind] ?? d.kind} · {fmtDateTime(d.uploaded_at)} · {nameOf(d.uploaded_by)} · SHA-256 {d.sha256.slice(0, 16)}…</div>
              </div>
              <Button size="sm" variant="outline" onClick={() => void openSocFile(d.path, d.title)}>Abrir</Button>
              {canPlans && <Button size="sm" variant="ghost" onClick={() => setDel(d)}>Excluir</Button>}
            </li>
          ))}
        </ul>
      )}
      {canPlans && (
        <div className="mt-4 grid gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] p-3 @min-[700px]/pe:grid-cols-4">
          <Field label="Tipo"><Select value={kind} onChange={setKind} options={PLAN_DOC_KIND} /></Field>
          <Field label="Título" required><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} /></Field>
          <Field label="Versão"><input className={inputCls} value={ver} onChange={(e) => setVer(e.target.value)} maxLength={80} placeholder="ex.: final 2026-12" /></Field>
          <Field label="Arquivo (PDF/imagem, até 15 MB)"><input className="text-xs text-[var(--color-text-secondary)]" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          <div className="@min-[700px]/pe:col-span-4 flex justify-end"><Button onClick={() => void upload()} loading={busy}><Upload className="h-4 w-4" /> Anexar</Button></div>
        </div>
      )}
      {del && (
        <Dialog open onClose={() => setDel(null)} title="Excluir documento">
          <p className="text-sm text-[var(--color-text-secondary)]">“{del.title}” sai da lista, mas o arquivo e o registro ficam guardados (exclusão lógica, no histórico).</p>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setDel(null)}>Cancelar</Button><Button variant="destructive" onClick={() => void remove()}>Excluir</Button></div>
        </Dialog>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ aditivo
const STEPS = ['Minuta em revisão', 'Aprovado pelo jurídico', 'Publicado para aceite', 'Aceite individual registrado', 'Aplicável ao contrato'];

function AddendaCard({ plan, addenda, docs, canPlans, canApprove, accepted, onChanged }: { plan: Plan; addenda: Addendum[]; docs: SocDoc[]; canPlans: boolean; canApprove: boolean; accepted: number; onChanged: () => void }) {
  async function newDraft() {
    const { error } = await getSupabase().from('soc_addenda').insert({ plan_id: plan.id, title: `Aditivo ${plan.name}`, version_label: `Minuta ${fmtDate(todayAcre())}` });
    if (error) { toast.error('Não foi possível criar', { description: dbError(error.message) }); return; }
    toast.success('Minuta criada');
    onChanged();
  }
  const active = addenda.filter((a) => a.status !== 'revogado');
  return (
    <div className="flex flex-col gap-4">
      {active.length === 0 && (
        <Card title="Aditivo" icon={<ShieldCheck className="h-4 w-4" />}>
          <p className="text-sm text-[var(--color-text-secondary)]">Este plano não tem aditivo em andamento. O aditivo é uma proposta separada: não muda o contrato original de ninguém.</p>
          {canPlans && <Button className="mt-3" variant="outline" onClick={() => void newDraft()}><Plus className="h-4 w-4" /> Nova minuta de aditivo</Button>}
        </Card>
      )}
      {active.map((a) => <AddendumEditor key={a.id} a={a} docs={docs} canPlans={canPlans} canApprove={canApprove} accepted={accepted} onChanged={onChanged} />)}
      {addenda.filter((a) => a.status === 'revogado').map((a) => (
        <div key={a.id} className={`${boxCls} p-3 text-sm text-[var(--color-text-secondary)]`}>{a.title} · <Pill l={ADDENDUM_DOC.revogado} /> {a.revoked_at ? `em ${fmtDate(a.revoked_at)}` : ''}</div>
      ))}
    </div>
  );
}

function AddendumEditor({ a, docs, canPlans, canApprove, accepted, onChanged }: { a: Addendum; docs: SocDoc[]; canPlans: boolean; canApprove: boolean; accepted: number; onChanged: () => void }) {
  const minuta = a.status === 'minuta_revisao';
  const editable = canPlans && minuta;
  const [v, setV] = useState({ title: a.title, version_label: a.version_label ?? '', holder: centsInput(a.holder_cents), dep: centsInput(a.dependent_cents), fixed: a.fixed_months ? String(a.fixed_months) : '', adjust: a.adjust_pct != null ? String(a.adjust_pct) : '', notes: a.legal_notes ?? '', doc: a.document_id ?? '', cedente: a.cedente_name ?? '', cnpj: a.cedente_cnpj ?? '' });
  const [phase1, setPhase1] = useState(a.phase1_opened_on ?? '');
  const [deps, setDeps] = useState('3');
  const [busy, setBusy] = useState(false);
  const [clause, setClause] = useState<string | null>(null);
  const [clauseNote, setClauseNote] = useState('');
  const [action, setAction] = useState<'aprovado_juridico' | 'publicado_aceite' | 'revogado' | null>(null);
  const [reason, setReason] = useState('');
  const [adjustOk, setAdjustOk] = useState(false);
  const [ack, setAck] = useState(false);

  useEffect(() => {
    setV({ title: a.title, version_label: a.version_label ?? '', holder: centsInput(a.holder_cents), dep: centsInput(a.dependent_cents), fixed: a.fixed_months ? String(a.fixed_months) : '', adjust: a.adjust_pct != null ? String(a.adjust_pct) : '', notes: a.legal_notes ?? '', doc: a.document_id ?? '', cedente: a.cedente_name ?? '', cnpj: a.cedente_cnpj ?? '' });
    setPhase1(a.phase1_opened_on ?? '');
  }, [a]);

  const holder = parseBRL(v.holder) ?? 0;
  const dep = parseBRL(v.dep) ?? 0;
  const n = Math.max(0, Math.min(50, Number(onlyDigits(deps)) || 0));
  const total = maintenanceCents(holder, dep, n);
  const pending = a.pending_clauses.filter((c) => !a.cleared_clauses.includes(c));
  const step = a.status === 'minuta_revisao' ? 0 : a.status === 'aprovado_juridico' ? 1 : accepted > 0 ? (a.phase1_opened_on ? 4 : 3) : 2;
  const app = addendumApplicability(a.status, accepted > 0, a.phase1_opened_on);
  const first = firstChargeMonth(a.phase1_opened_on, null);

  async function saveValues() {
    setBusy(true);
    const { error } = await getSupabase().from('soc_addenda').update({
      title: v.title.trim(), version_label: v.version_label.trim() || null, holder_cents: parseBRL(v.holder), dependent_cents: parseBRL(v.dep),
      fixed_months: v.fixed ? Number(v.fixed) : null, adjust_pct: v.adjust ? Number(v.adjust.replace(',', '.')) : null, legal_notes: v.notes.trim() || null,
      document_id: v.doc || null, cedente_name: v.cedente.trim() || null, cedente_cnpj: onlyDigits(v.cnpj) || null,
    }).eq('id', a.id);
    setBusy(false);
    if (error) { toast.error('Não foi possível salvar a minuta', { description: dbError(error.message) }); return; }
    toast.success('Minuta salva');
    onChanged();
  }
  async function savePhase1() {
    const { error } = await getSupabase().from('soc_addenda').update({ phase1_opened_on: phase1 || null }).eq('id', a.id);
    if (error) { toast.error('Não foi possível salvar', { description: dbError(error.message) }); return; }
    toast.success('Data de abertura registrada');
    onChanged();
  }
  async function clearClause() {
    if (!clause) return;
    const { error } = await getSupabase().rpc('soc_addendum_clear_clause', { p_addendum: a.id, p_clause: clause, p_note: clauseNote });
    if (error) { toast.error('Não foi possível liberar', { description: dbError(error.message) }); return; }
    toast.success(`Cláusula ${clause} liberada`);
    setClause(null); setClauseNote('');
    onChanged();
  }
  async function doAction() {
    if (!action) return;
    setBusy(true);
    const { data, error } = await getSupabase().rpc('soc_addendum_set_status', { p_addendum: a.id, p_status: action, p_reason: reason.trim() || null, p_adjust_approved: adjustOk });
    setBusy(false);
    if (error) { toast.error('Não foi possível', { description: dbError(error.message) }); return; }
    const n2 = (data as { socios_afetados?: number } | null)?.socios_afetados ?? 0;
    toast.success(`${ADDENDUM_DOC[action].label}${n2 ? ` · ${n2} sócio(s) atualizados` : ''}`);
    setAction(null); setReason(''); setAck(false);
    onChanged();
  }
  const dirty = editable && (v.title !== a.title || (v.version_label || null) !== a.version_label || parseBRL(v.holder) !== a.holder_cents || parseBRL(v.dep) !== a.dependent_cents
    || (v.fixed ? Number(v.fixed) : null) !== a.fixed_months || (v.adjust ? Number(v.adjust.replace(',', '.')) : null) !== (a.adjust_pct != null ? Number(a.adjust_pct) : null)
    || (v.notes.trim() || null) !== a.legal_notes || (v.doc || null) !== a.document_id || (v.cedente.trim() || null) !== a.cedente_name || (onlyDigits(v.cnpj) || null) !== a.cedente_cnpj);

  return (
    <section className={`${boxCls} overflow-hidden`}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--color-border-soft)] bg-[var(--color-accent-subtle)] p-4">
        <div className="min-w-0">
          <div className="text-base font-bold text-[var(--color-text-primary)]">{a.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2"><Pill l={ADDENDUM_DOC[a.status]} /><span className="text-xs text-[var(--color-text-secondary)]">{a.version_label}</span></div>
        </div>
        {app !== 'aplicavel' && <span className="rounded-full bg-[rgba(245,158,11,0.18)] px-3 py-1 text-xs font-bold text-[var(--color-text-primary)]">SIMULAÇÃO — sem cobrança real</span>}
      </div>
      <div className="flex flex-col gap-4 p-4">
        <ol className="grid gap-2 @min-[800px]/pe:grid-cols-5" aria-label="Etapas do aditivo">
          {STEPS.map((s, i) => (
            <li key={s} className={`rounded-[var(--radius-control)] border px-2 py-2 text-xs ${i <= step ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] font-semibold text-[var(--color-text-primary)]' : 'border-[var(--color-border-soft)] text-[var(--color-text-muted)]'}`}>
              <span className="mr-1">{i + 1}.</span>{s}{i === 3 && accepted > 0 ? ` (${accepted})` : ''}
            </li>
          ))}
        </ol>

        {minuta && (
          <Notice tone="warn">
            <b>MINUTA pendente de revisão jurídica.</b> Enquanto não for aprovada: só simulação e rascunho, nenhuma cobrança.
            Cláusulas pendentes: {a.pending_clauses.length ? a.pending_clauses.join(', ') : 'nenhuma'}. Multa, cancelamento, quitação e sucessão não são automatizados.
          </Notice>
        )}

        <div className="grid gap-3 @min-[700px]/pe:grid-cols-2">
          <Field label="Título"><input className={inputCls} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} disabled={!editable} maxLength={160} /></Field>
          <Field label="Versão / identificação"><input className={inputCls} value={v.version_label} onChange={(e) => setV({ ...v, version_label: e.target.value })} disabled={!editable} maxLength={80} /></Field>
          <Field label="Manutenção do titular (R$/mês)" help="Proposta da minuta. Só vale após aprovação, publicação, aceite e abertura da 1ª fase."><input className={inputCls} inputMode="decimal" value={v.holder} onChange={(e) => setV({ ...v, holder: maskMoney(e.target.value) })} disabled={!editable} /></Field>
          <Field label="Por dependente ativo e validado (R$/mês)"><input className={inputCls} inputMode="decimal" value={v.dep} onChange={(e) => setV({ ...v, dep: maskMoney(e.target.value) })} disabled={!editable} /></Field>
          <Field label="Meses com valor fixo (cobrança efetiva)"><input className={inputCls} inputMode="numeric" value={v.fixed} onChange={(e) => setV({ ...v, fixed: onlyDigits(e.target.value).slice(0, 3) })} disabled={!editable} /></Field>
          <Field label="Reajuste após cada ciclo (%)" help="Aparece na minuta; só vale se a versão final aprovar (marcado na aprovação)."><input className={inputCls} inputMode="decimal" value={v.adjust} onChange={(e) => setV({ ...v, adjust: e.target.value })} disabled={!editable} /></Field>
          <Field label="Cedente do aditivo" help="Conforme o documento. A minuta traz AMAZON EVENTOS LTDA no cabeçalho — confirmar com o jurídico. O sistema não troca sozinho."><input className={inputCls} value={v.cedente} onChange={(e) => setV({ ...v, cedente: e.target.value })} disabled={!editable} maxLength={160} /></Field>
          <Field label="CNPJ do cedente do aditivo"><input className={inputCls} inputMode="numeric" value={maskCnpj(v.cnpj)} onChange={(e) => setV({ ...v, cnpj: onlyDigits(e.target.value) })} disabled={!editable} /></Field>
          <Field label="Documento da versão final (PDF com hash)" className="@min-[700px]/pe:col-span-2">
            <select className={inputCls} value={v.doc} onChange={(e) => setV({ ...v, doc: e.target.value })} disabled={!editable}>
              <option value="">— anexe na aba Documentos com tipo “Aditivo” —</option>
              {docs.map((d) => <option key={d.id} value={d.id}>{d.title}{d.version_label ? ` · ${d.version_label}` : ''} · {d.sha256.slice(0, 10)}…</option>)}
            </select>
          </Field>
          <Field label="Notas jurídicas" className="@min-[700px]/pe:col-span-2"><textarea className={`${inputCls} h-24 py-2`} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} disabled={!editable} maxLength={3000} /></Field>
        </div>
        {dirty && <div className="flex justify-end"><Button onClick={() => void saveValues()} loading={busy}><Save className="h-4 w-4" /> Salvar minuta</Button></div>}

        <div>
          <div className="mb-2 text-sm font-semibold text-[var(--color-text-primary)]">Cláusulas que dependem do jurídico</div>
          {a.pending_clauses.length === 0 ? <div className="text-sm text-[var(--color-text-muted)]">Nenhuma marcada.</div> : (
            <ul className="flex flex-wrap gap-2">
              {a.pending_clauses.map((c) => {
                const ok = a.cleared_clauses.includes(c);
                return (
                  <li key={c} className="flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-soft)] px-3 py-1.5 text-sm">
                    Cláusula {c} <Pill l={ok ? { label: 'Liberada', tone: 'ok' } : { label: 'Pendente', tone: 'warn' }} />
                    {!ok && canApprove && minuta && <Button size="sm" variant="ghost" onClick={() => { setClause(c); setClauseNote(''); }}>Liberar</Button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--accent-primary)] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[var(--color-text-primary)]">{app === 'aplicavel' ? 'Cálculo (aditivo aplicável)' : 'Simulação de minuta'}</div>
            <span className="text-xs text-[var(--color-text-muted)]">Só cálculo — não gera cobrança</span>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <Field label="Dependentes ativos e validados"><input className={`${inputCls} w-28`} inputMode="numeric" value={deps} onChange={(e) => setDeps(onlyDigits(e.target.value).slice(0, 2))} /></Field>
            <div className="text-sm text-[var(--color-text-secondary)]">{brl(holder)} + {brl(dep)} × {n} =</div>
            <div className="text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">{brl(total)}<span className="text-sm font-normal text-[var(--color-text-muted)]">/mês</span></div>
          </div>
          <ul className="mt-3 grid gap-1 text-xs text-[var(--color-text-secondary)] @min-[700px]/pe:grid-cols-2">
            <li>• Início: mês seguinte à abertura real da 1ª fase — {first ? <b className="text-[var(--color-text-primary)]">{fmtMonth(first)}</b> : 'abertura ainda não registrada (nada exigível)'}</li>
            <li>• Sem cobrança retroativa; só para quem aceitar individualmente</li>
            <li>• Valores fixos por {a.fixed_months ?? '—'} meses de cobrança efetiva</li>
            <li>• Reajuste {a.adjust_pct != null ? `${a.adjust_pct}%` : '—'}: {a.adjust_approved ? 'aprovado na versão final' : 'proposta da minuta, NÃO aprovado'}</li>
          </ul>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Field label="Abertura real da 1ª fase" help="Informada por quem aprova aditivos, quando o parque abrir de fato."><input className={`${inputCls} w-44`} type="date" value={phase1} onChange={(e) => setPhase1(e.target.value)} disabled={!canApprove} /></Field>
          {canApprove && (phase1 || null) !== a.phase1_opened_on && <Button variant="outline" onClick={() => void savePhase1()}>Registrar data</Button>}
        </div>

        {canApprove && (
          <div className="flex flex-wrap gap-2 border-t border-[var(--color-border-soft)] pt-3">
            {minuta && <Button disabled={dirty || pending.length > 0 || !a.document_id} title={pending.length ? 'Libere as cláusulas pendentes' : !a.document_id ? 'Anexe e escolha o documento final' : undefined} onClick={() => setAction('aprovado_juridico')}><ShieldCheck className="h-4 w-4" /> Aprovar pelo jurídico</Button>}
            {a.status === 'aprovado_juridico' && <Button onClick={() => setAction('publicado_aceite')}><Rocket className="h-4 w-4" /> Publicar para aceite</Button>}
            <Button variant="outline" onClick={() => setAction('revogado')}><X className="h-4 w-4" /> Revogar</Button>
          </div>
        )}
        {!canApprove && <p className="text-xs text-[var(--color-text-muted)]">Aprovar, publicar e liberar cláusulas exige a permissão “Aprovar e publicar aditivos (jurídico)”.</p>}
      </div>

      {clause && (
        <Dialog open onClose={() => setClause(null)} title={`Liberar cláusula ${clause}`}>
          <p className="text-sm text-[var(--color-text-secondary)]">Registre a conclusão do jurídico. Fica no histórico com seu nome.</p>
          <label className={`${labelCls} mt-3`}>Conclusão<textarea className={`${inputCls} h-24 py-2`} value={clauseNote} onChange={(e) => setClauseNote(e.target.value)} maxLength={500} /></label>
          <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setClause(null)}>Cancelar</Button><Button disabled={clauseNote.trim().length < 5} onClick={() => void clearClause()}>Liberar</Button></div>
        </Dialog>
      )}
      {action && (
        <Dialog open onClose={() => { if (!busy) setAction(null); }} title={action === 'aprovado_juridico' ? 'Aprovar aditivo pelo jurídico' : action === 'publicado_aceite' ? 'Publicar aditivo para aceite' : 'Revogar aditivo'}>
          <div className="flex flex-col gap-2 text-sm text-[var(--color-text-secondary)]">
            {action === 'aprovado_juridico' && <>
              <p>Confirma que a versão anexada é a <b className="text-[var(--color-text-primary)]">versão jurídica final</b> e que as cláusulas {a.pending_clauses.join(', ')} foram revisadas.</p>
              <label className="flex items-start gap-2 text-[var(--color-text-primary)]"><input type="checkbox" className="mt-1" checked={adjustOk} onChange={(e) => setAdjustOk(e.target.checked)} /> A versão final APROVA o reajuste de {a.adjust_pct ?? '—'}% (deixe desmarcado se não aprova).</label>
            </>}
            {action === 'publicado_aceite' && <p>Os sócios do mesmo produto (com contrato ativo e situação “não se aplica”) passam a <b className="text-[var(--color-text-primary)]">“Disponível para aceite”</b>. Nada é cobrado: o aceite é individual e registrado com evidência.</p>}
            {action === 'revogado' && <p>Revoga o aditivo e os aceites registrados (ficam no histórico). Sócios com o aditivo disponível/enviado/aceito passam a “Revogado”.</p>}
            <label className={labelCls}>Motivo / observação{action === 'revogado' ? ' (obrigatório)' : ''}<input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
            <label className="flex items-start gap-2 text-[var(--color-text-primary)]"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Conferi o impacto (confirmação dupla).</label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAction(null)} disabled={busy}>Cancelar</Button>
            <Button variant={action === 'revogado' ? 'destructive' : 'default'} disabled={!ack || (action === 'revogado' && reason.trim().length < 5)} loading={busy} onClick={() => void doAction()}>Confirmar</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
