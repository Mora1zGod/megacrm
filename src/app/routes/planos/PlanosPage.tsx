import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle, Archive, Box, CheckCircle2, Copy, Crown, Download, FileText, Layers, Loader2, Pencil, RefreshCw, Search,
  ShieldCheck, Users, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getSupabase } from '@/lib/supabase';
import { exportExcel } from '@/lib/table-export';
import { usePermission } from '../../providers/PermissionsProvider';
import { ChipsBar, type Chip } from '../socios/SociosListParts';
import { ActionBar, AdvancedFilter, type BarAction, RowButtons, StatusDot, StatusLegend, advMatch, type AdvField, type AdvValue } from '../socios/ActionBar';
import {
  ADDENDUM_DOC, CHANNEL, COMMERCIAL, DEPRULE, FAMILY, Pill, TERM, TRI, boxCls, brl, dbError, inputCls, labelCls,
  type AddendumDocStatus, type CommercialStatus, type Plan, type PlanFamily,
} from '../socios/sociosShared';

// Tela 2 — catálogo de Planos (/planos). Dados de soc_plans_overview(); preços vêm da tabela versionada (nunca das imagens).
export type PlanRow = Plan & {
  members: number; members_active: number; prices_current: number; price_min: number | null; price_max: number | null;
  lotes: number[]; people_range: [number | null, number | null] | null; docs: number;
  addendum: { id: string; status: AddendumDocStatus; title: string } | null;
};

type Quick = 'todos' | PlanFamily | 'legados' | 'ativos' | 'site' | 'inativos' | 'rascunhos' | 'arquivados';

export function termText(p: Pick<Plan, 'term_kind' | 'term_value'>): string {
  if (p.term_kind === 'meses') return p.term_value ? `${p.term_value} meses` : 'Meses (a definir)';
  if (p.term_kind === 'anos_inauguracao') return p.term_value ? `${p.term_value} anos da inauguração` : 'Anos da inauguração';
  return TERM[p.term_kind];
}
export function priceText(r: Pick<PlanRow, 'price_min' | 'price_max'>): string {
  if (r.price_min == null) return '—';
  return r.price_min === r.price_max ? brl(r.price_min) : `${brl(r.price_min)} a ${brl(r.price_max)}`;
}
export function peopleText(r: Pick<PlanRow, 'people_range' | 'paying_people_max'>): string {
  const [a, b] = r.people_range ?? [null, null];
  if (a != null) return a === b ? `${a}` : `${a} a ${b}`;
  return r.paying_people_max ? `até ${r.paying_people_max}` : '—';
}

const FAM_ICON: Record<PlanFamily, string> = { prime: '👑', amai10: '💧', infinity: '∞', vitalicio: '✦', outro: '•' };
// cor da bolinha de situação (legenda no topo da lista, como no Pocket)
const STATUS_DOT: Record<CommercialStatus, string> = { ativo: '#2E7D32', legado: '#7C3AED', inativo: '#F59E0B', rascunho: '#94A3B8', arquivado: '#475569' };
const ADV_FIELDS: AdvField[] = [
  { key: 'name', label: 'Plano', kind: 'text' },
  { key: 'family', label: 'Família', kind: 'select', options: Object.entries(FAMILY) },
  { key: 'status', label: 'Situação', kind: 'select', options: Object.entries(COMMERCIAL).map(([k, v]) => [k, v.label]) },
  { key: 'lote', label: 'Lote', kind: 'number', conds: ['igual'] },
  { key: 'price', label: 'R$ aquisição (a partir de)', kind: 'number' },
  { key: 'members', label: 'Nº de sócios', kind: 'number' },
  { key: 'channel', label: 'Vende em', kind: 'select', options: Object.entries(CHANNEL), conds: ['igual'] },
];
function advPlan(r: PlanRow, v: AdvValue): boolean {
  switch (v.field) {
    case 'name': return advMatch(v, r.name, 'text');
    case 'family': return advMatch(v, r.family, 'select');
    case 'status': return advMatch(v, r.commercial_status, 'select');
    case 'lote': return r.lotes.some((l) => advMatch(v, l, 'number'));
    case 'price': return r.price_min != null && advMatch(v, r.price_min / 100, 'number');
    case 'members': return advMatch(v, r.members, 'number');
    case 'channel': return (r.sale_channels ?? []).includes(v.value as never);
    default: return true;
  }
}

export default function PlanosPage() {
  const perms = usePermission();
  const canPlans = perms.can('socios.plans');
  const canExport = perms.can('socios.export');
  const navigate = useNavigate();
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [quick, setQuick] = useState<Quick>('todos');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'familia' | 'nome' | 'socios'>('familia');
  const [selId, setSelId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ plan: PlanRow; to: CommercialStatus } | null>(null);
  const [adv, setAdv] = useState<AdvValue | null>(null);
  const [markId, setMarkId] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(100);
  // largura real da área (o painel ao lado só cabe com ≥ 1200 px; abaixo vira gaveta)
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [missing]);
  const wide = width >= 1200;

  const load = useCallback(async () => {
    setError(null);
    const { data, error: e } = await getSupabase().rpc('soc_plans_overview');
    if (e) {
      if (/soc_plans_overview|schema cache|does not exist/i.test(e.message)) setMissing(true); else setError(dbError(e.message));
      setRows((r) => r ?? []);
      return;
    }
    setRows((data ?? []) as PlanRow[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const all = rows ?? [];
  const visible = all.filter((r) => quick === 'arquivados' || r.commercial_status !== 'arquivado');
  const count = (f: (r: PlanRow) => boolean) => all.filter(f).length;
  const chips: Chip[] = [
    { key: 'todos', label: 'Todos', count: rows ? visible.length : null },
    { key: 'prime', label: 'AMAI PRIME', count: rows ? count((r) => r.family === 'prime' && r.commercial_status !== 'arquivado') : null },
    { key: 'amai10', label: 'AMAI 10', count: rows ? count((r) => r.family === 'amai10' && r.commercial_status !== 'arquivado') : null },
    { key: 'infinity', label: 'AMAI Infinity', count: rows ? count((r) => r.family === 'infinity' && r.commercial_status !== 'arquivado') : null },
    { key: 'legados', label: 'Vitalício / legados', count: rows ? count((r) => r.commercial_status === 'legado' || r.family === 'vitalicio') : null, dot: '#8B5CF6' },
    { key: 'ativos', label: 'Ativos para venda', count: rows ? count((r) => r.commercial_status === 'ativo') : null, dot: '#22C55E' },
    { key: 'site', label: 'No site', count: rows ? count((r) => (r.sale_channels ?? []).includes('site')) : null, dot: '#0057D6' },
    { key: 'inativos', label: 'Inativos', count: rows ? count((r) => r.commercial_status === 'inativo') : null, dot: '#F59E0B' },
    { key: 'rascunhos', label: 'Rascunhos', count: rows ? count((r) => r.commercial_status === 'rascunho') : null, dot: '#94A3B8' },
    { key: 'arquivados', label: 'Arquivados', count: rows ? count((r) => r.commercial_status === 'arquivado') : null },
  ];
  const filtered = useMemo(() => {
    const n = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    let list = all.filter((r) => {
      switch (quick) {
        case 'todos': return r.commercial_status !== 'arquivado';
        case 'legados': return r.commercial_status === 'legado' || (r.family === 'vitalicio' && r.commercial_status !== 'arquivado');
        case 'ativos': return r.commercial_status === 'ativo';
        case 'site': return (r.sale_channels ?? []).includes('site');
        case 'inativos': return r.commercial_status === 'inativo';
        case 'rascunhos': return r.commercial_status === 'rascunho';
        case 'arquivados': return r.commercial_status === 'arquivado';
        default: return r.family === quick && r.commercial_status !== 'arquivado';
      }
    });
    if (q.trim()) list = list.filter((r) => n(`${r.name} ${FAMILY[r.family]} ${r.contract_version ?? ''}`).includes(n(q.trim())));
    if (adv) list = list.filter((r) => advPlan(r, adv));
    return [...list].sort((a, b) => sort === 'nome' ? a.name.localeCompare(b.name)
      : sort === 'socios' ? b.members - a.members || a.name.localeCompare(b.name)
      : a.family.localeCompare(b.family) || a.name.localeCompare(b.name));
  }, [all, quick, q, sort, adv]);
  const sel = all.find((r) => r.id === selId) ?? null;
  const marked = all.find((r) => r.id === markId) ?? sel;
  const shown = filtered.slice(0, pageSize);
  const need = !canPlans ? 'Sem permissão para mudar planos' : !marked ? 'Marque um plano na lista' : false;
  const dis = (x: unknown): string | false => (typeof x === 'string' ? x : false);
  const barActions: BarAction[] = [
    { key: 'ativar', label: 'Ativar plano (publicar)', icon: <ShieldCheck className="h-4 w-4" />, onClick: () => marked && setConfirm({ plan: marked, to: 'ativo' }),
      disabled: dis(need || (marked!.commercial_status === 'ativo' ? 'Já está ativo' : marked!.commercial_status === 'arquivado' ? 'Plano arquivado' : false)) },
    { key: 'inativar', label: 'Inativar plano (tirar de venda)', icon: <X className="h-4 w-4" />, onClick: () => marked && setConfirm({ plan: marked, to: 'inativo' }),
      disabled: dis(need || (marked!.commercial_status !== 'ativo' ? 'Só plano ativo sai de venda' : false)) },
    { key: 'legado', label: 'Marcar como legado', icon: <Box className="h-4 w-4" />, onClick: () => marked && setConfirm({ plan: marked, to: 'legado' }),
      disabled: dis(need || (marked!.commercial_status === 'legado' || marked!.commercial_status === 'arquivado' ? 'Não se aplica' : false)) },
    { key: 'duplicar', label: 'Duplicar versão', icon: <Copy className="h-4 w-4" />, onClick: () => marked && void duplicate(marked), disabled: dis(need) },
    ...(canExport ? [{ key: 'exportar', label: 'Exportar lista (Excel)', icon: <Download className="h-4 w-4" />, onClick: () => void doExport(), disabled: filtered.length ? false as const : 'Nada para exportar' }] : []),
  ];

  const kpis = [
    { label: 'Produtos cadastrados', value: rows ? count((r) => r.commercial_status !== 'arquivado') : null, icon: <Layers className="h-5 w-5" />, tone: 'text-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' },
    { label: 'Ativos para venda', value: rows ? count((r) => r.commercial_status === 'ativo') : null, icon: <CheckCircle2 className="h-5 w-5" />, tone: 'text-[var(--color-success)] bg-[rgba(34,197,94,0.12)]' },
    { label: 'Legados', value: rows ? count((r) => r.commercial_status === 'legado') : null, icon: <Box className="h-5 w-5" />, tone: 'text-[#B45309] bg-[rgba(245,158,11,0.14)] [[data-theme=dark]_&]:text-[#FBBF24]' },
    { label: 'Lotes com preço vigente', value: rows ? new Set(all.flatMap((r) => r.lotes.map((l) => `${r.family}:${l}`))).size : null, icon: <Crown className="h-5 w-5" />, tone: 'text-[#7C3AED] bg-[rgba(139,92,246,0.14)] [[data-theme=dark]_&]:text-[#C4B5FD]' },
    { label: 'Com aditivo', value: rows ? count((r) => !!r.addendum) : null, icon: <FileText className="h-5 w-5" />, tone: 'text-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' },
  ];

  async function doExport() {
    const header = ['Produto', 'Família', 'Versão', 'Estado comercial', 'Vigência', 'Lotes', 'Composição', 'Aquisição vigente', 'Manutenção', 'Dependentes', 'Transferência', 'Versão contratual', 'Regras', 'Sócios', 'Contratos vigentes', 'Aditivo'];
    const data = filtered.map((r) => [r.name, FAMILY[r.family], r.version, COMMERCIAL[r.commercial_status].label, termText(r), r.lotes.join(', '), peopleText(r),
      priceText(r), TRI[r.has_maintenance], DEPRULE[r.dependents_rule], TRI[r.transfer_rule], r.contract_version, r.rules_status === 'validado' ? 'Validadas' : 'A validar',
      r.members, r.members_active, r.addendum ? ADDENDUM_DOC[r.addendum.status].label : '']);
    await exportExcel(`planos-${new Date().toISOString().slice(0, 10)}`, 'Planos', header, data);
    toast.success(`${data.length} plano(s) exportado(s)`);
  }
  async function duplicate(r: PlanRow) {
    const { data, error: e } = await getSupabase().rpc('soc_plan_duplicate', { p_plan: r.id });
    if (e) { toast.error('Não foi possível duplicar', { description: dbError(e.message) }); return; }
    toast.success('Nova versão criada como rascunho');
    navigate(`/planos/${String(data)}`);
  }

  if (missing) {
    return (
      <div className={`${boxCls} m-auto max-w-lg p-6 text-center`}>
        <Layers className="mx-auto mb-2 h-8 w-8 text-[var(--accent-primary)]" />
        <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">Atualização do banco pendente</h1>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">O catálogo de Planos precisa da atualização “sócios completo” no servidor (VPS). Nada foi alterado nos dados.</p>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="@container/pl flex min-h-full flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--color-accent-subtle)] text-[var(--accent-primary)] @min-[520px]/pl:inline-flex"><Layers className="h-6 w-6" /></span>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-[var(--color-text-primary)] @min-[700px]/pl:text-2xl">Planos</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">Produtos, versões, lotes, preços e regras de contrato. Preço vem da tabela com vigência — preço já contratado nunca muda.</p>
          </div>
        </div>
        <div className="flex max-w-full flex-wrap gap-2">
          <Link to="/socios" className="inline-flex h-10 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-3 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><Users className="h-4 w-4" /> Sócios</Link>
        </div>
      </header>

      <ActionBar actions={barActions}
        onNew={canPlans ? () => setNewOpen(true) : undefined} newLabel="Novo"
        onEdit={() => marked && navigate(`/planos/${marked.id}`)} editDisabled={marked ? false : 'Marque um plano na lista'}
        onDelete={canPlans ? () => marked && setConfirm({ plan: marked, to: 'arquivado' }) : undefined} deleteLabel="Arquivar"
        deleteDisabled={!marked ? 'Marque um plano na lista' : marked.commercial_status === 'arquivado' ? 'Já está arquivado' : false}
        right={<AdvancedFilter fields={ADV_FIELDS} active={adv} onApply={setAdv} onClear={() => setAdv(null)} />} />

      <div className="grid grid-cols-2 gap-3 @min-[760px]/pl:grid-cols-3 @min-[1100px]/pl:grid-cols-5">
        {kpis.map((k, i) => (
          <div key={k.label} className={`${boxCls} flex min-w-0 items-center gap-3 p-3 ${i === 0 ? 'col-span-2 @min-[760px]/pl:col-span-1' : ''}`}>
            <span className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${k.tone}`}>{k.icon}</span>
            <span className="min-w-0"><span className="block truncate text-xs text-[var(--color-text-secondary)]">{k.label}</span>
              <span className="text-xl font-bold tabular-nums text-[var(--color-text-primary)]">{k.value == null ? '—' : k.value}</span></span>
          </div>
        ))}
      </div>

      <div className={`grid min-h-0 flex-1 gap-4 ${sel && wide ? 'grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
        <section className={`${boxCls} flex min-w-0 flex-col`}>
          <div className="flex flex-col gap-3 border-b border-[var(--color-border-soft)] p-3">
            <StatusLegend items={(['ativo', 'legado', 'inativo', 'rascunho', 'arquivado'] as CommercialStatus[]).map((k) => ({ label: COMMERCIAL[k].label, color: STATUS_DOT[k] }))} />
            <ChipsBar chips={chips} value={quick} onChange={(k) => setQuick(k as Quick)} />
            {adv && <p className="text-xs font-medium text-[var(--accent-primary)]">Filtro avançado ligado: {ADV_FIELDS.find((f) => f.key === adv.field)?.label} · {adv.value}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-sm text-[var(--color-text-secondary)]">Exibir
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label="Quantos exibir"
                  className="h-10 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-2 text-sm text-[var(--color-text-primary)]">
                  {[25, 50, 100, 500].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="relative min-w-[200px] flex-1">
                <span className="sr-only">Buscar plano</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por produto, família ou versão contratual"
                  className="h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] pl-9 pr-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none" />
              </label>
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Ordenar"
                className="h-10 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)]">
                <option value="familia">Família</option><option value="nome">Nome (A–Z)</option><option value="socios">Mais sócios</option>
              </select>
            </div>
            <p className="text-xs text-[var(--color-text-muted)]">“Ativo para venda” é o estado comercial do produto. Contrato vigente é de cada sócio (coluna Sócios).</p>
          </div>
          {rows === null ? (
            <div className="flex items-center justify-center gap-2 p-10 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando planos…</div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 p-10 text-center">
              <AlertTriangle className="h-7 w-7 text-[var(--color-error)]" />
              <div className="text-sm text-[var(--color-text-primary)]">Não foi possível buscar os planos.</div>
              <div className="text-xs text-[var(--color-text-muted)]">{error}</div>
              <Button variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Tentar de novo</Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-[var(--color-text-muted)]">Nenhum plano neste filtro.</div>
          ) : (
            <>
              <div className="hidden @min-[960px]/pl:block">
                <table className="w-full table-fixed text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border-soft)] text-left text-xs text-[var(--color-text-muted)]">
                      <th className="w-[70px] px-1.5 py-2.5"><span className="sr-only">Editar / ver</span></th>
                      <th className="w-8 px-1 py-2.5"><span className="sr-only">Marcar</span></th>
                      <th className="w-7 px-1 py-2.5"><span className="sr-only">Situação</span></th>
                      <th className="px-3 py-2.5 font-medium">Produto / plano</th>
                      <th className="w-[9%] px-2 py-2.5 font-medium">Vigência</th>
                      <th className="w-[7%] px-2 py-2.5 font-medium" title="Pessoas pagantes com preço cadastrado">Pessoas</th>
                      <th className="w-[13%] px-2 py-2.5 font-medium">Aquisição vigente</th>
                      <th className="w-[8%] px-2 py-2.5 font-medium">Manutenção</th>
                      <th className="w-[8%] px-2 py-2.5 font-medium">Transfere</th>
                      <th className="w-[9%] px-2 py-2.5 font-medium">Aditivo</th>
                      <th className="w-[11%] px-2 py-2.5 font-medium">Estado</th>
                      <th className="w-[7%] px-2 py-2.5 text-right font-medium">Sócios</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id} onClick={() => { setSelId(r.id); setMarkId(r.id); }} aria-selected={r.id === selId}
                        className={`cursor-pointer border-b border-[var(--color-border-soft)] hover:bg-[var(--color-surface-hover)] ${r.id === selId ? 'bg-[var(--color-accent-subtle)]' : ''}`}>
                        <td className="px-1.5 py-2"><RowButtons label={r.name} onEdit={() => navigate(`/planos/${r.id}`)} onView={() => setSelId(r.id)} /></td>
                        <td className="px-1 py-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Marcar ${r.name}`} checked={r.id === markId} onChange={(e) => setMarkId(e.target.checked ? r.id : null)} /></td>
                        <td className="px-1 py-2"><StatusDot color={STATUS_DOT[r.commercial_status]} title={COMMERCIAL[r.commercial_status].label} /></td>
                        <td className="px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="w-5 shrink-0 text-center" aria-hidden>{FAM_ICON[r.family]}</span>
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-[var(--color-text-primary)]" title={r.name}>{r.name}</div>
                              <div className="truncate text-xs text-[var(--color-text-muted)]">{FAMILY[r.family]} · v{r.version}{r.lotes.length ? ` · lote ${r.lotes.join(', ')}` : ''}{(r.sale_channels ?? []).length ? ` · vende: ${r.sale_channels.map((c) => CHANNEL[c]).join(', ')}` : r.commercial_status === 'legado' ? ' · não vende (sócios mantêm acesso)' : ''}{r.rules_status === 'a_validar' ? ' · regras a validar' : ''}</div>
                            </div>
                          </div>
                        </td>
                        <td className="truncate px-2 py-2 text-[var(--color-text-secondary)]" title={termText(r)}>{termText(r)}</td>
                        <td className="px-2 py-2 text-[var(--color-text-secondary)]">{peopleText(r)}</td>
                        <td className="truncate px-2 py-2 tabular-nums text-[var(--color-text-primary)]">{priceText(r)}</td>
                        <td className="px-2 py-2 text-[var(--color-text-secondary)]">{TRI[r.has_maintenance]}</td>
                        <td className="px-2 py-2 text-[var(--color-text-secondary)]">{TRI[r.transfer_rule]}</td>
                        <td className="px-2 py-2">{r.addendum ? <Pill l={ADDENDUM_DOC[r.addendum.status]} /> : <span className="text-[var(--color-text-muted)]">—</span>}</td>
                        <td className="px-2 py-2"><Pill l={COMMERCIAL[r.commercial_status]} /></td>
                        <td className="px-2 py-2 text-right tabular-nums text-[var(--color-text-secondary)]" title={`${r.members_active} com contrato vigente`}>{r.members}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex flex-col gap-2 p-2 @min-[960px]/pl:hidden">
                {shown.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setSelId(r.id)} className={`w-full rounded-[var(--radius-card)] border p-3 text-left ${r.id === selId ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' : 'border-[var(--color-border-soft)]'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0"><div className="break-words text-[15px] font-semibold text-[var(--color-text-primary)]"><StatusDot color={STATUS_DOT[r.commercial_status]} title={COMMERCIAL[r.commercial_status].label} /> {r.name}</div>
                          <div className="text-xs text-[var(--color-text-muted)]">{FAMILY[r.family]} · v{r.version} · {termText(r)}</div></div>
                        <Pill l={COMMERCIAL[r.commercial_status]} />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-secondary)]">
                        <span>Aquisição: <b className="text-[var(--color-text-primary)]">{priceText(r)}</b></span>
                        <span>Pessoas: {peopleText(r)}</span><span>Manutenção: {TRI[r.has_maintenance]}</span><span>Sócios: {r.members}</span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              <footer className="border-t border-[var(--color-border-soft)] px-3 py-2.5 text-sm text-[var(--color-text-secondary)]">Mostrando {shown.length} de {filtered.length} plano(s){filtered.length !== visible.length ? ` (${visible.length} no total)` : ''}</footer>
            </>
          )}
        </section>

        {sel && <PlanPanel row={sel} wide={wide} canPlans={canPlans} onClose={() => setSelId(null)} onDuplicate={() => void duplicate(sel)}
          onStatus={(to) => { setConfirm({ plan: sel, to }); if (!wide) setSelId(null); }} />}
      </div>

      {newOpen && <NewPlanDialog onClose={() => setNewOpen(false)} onCreated={(id) => navigate(`/planos/${id}`)} />}
      {confirm && <PlanStatusDialog plan={confirm.plan} to={confirm.to} onClose={() => setConfirm(null)} onDone={() => { setConfirm(null); void load(); }} />}
    </div>
  );
}

function PlanPanel({ row, wide, canPlans, onClose, onDuplicate, onStatus }: { row: PlanRow; wide: boolean; canPlans: boolean; onClose: () => void; onDuplicate: () => void; onStatus: (to: CommercialStatus) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const item = (label: string, value: React.ReactNode) => (
    <div className="border-b border-[var(--color-border-soft)] py-2 last:border-b-0"><div className="text-[11px] text-[var(--color-text-muted)]">{label}</div><div className="text-sm font-medium text-[var(--color-text-primary)]">{value}</div></div>
  );
  const body = (
    <>
      <div className="flex items-start gap-3">
        <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-[var(--color-accent-subtle)] text-xl" aria-hidden>{FAM_ICON[row.family]}</span>
        <div className="min-w-0 flex-1">
          <div className="break-words text-base font-bold text-[var(--color-text-primary)]">{row.name}</div>
          <div className="mt-1 flex flex-wrap gap-1.5"><Pill l={COMMERCIAL[row.commercial_status]} />{row.rules_status === 'a_validar' && <Pill l={{ label: 'Regras a validar', tone: 'warn' }} />}</div>
          <div className="mt-1 text-xs text-[var(--color-text-muted)]">{FAMILY[row.family]} · versão {row.version}{row.contract_version ? ` · contrato ${row.contract_version}` : ''}</div>
        </div>
        <Button size="icon" variant="ghost" aria-label="Fechar" onClick={onClose}><X /></Button>
      </div>
      <div className="mt-3">
        {item('Vigência', termText(row))}
        {item('Composição / dependentes', <>{DEPRULE[row.dependents_rule]}{row.paying_people_max ? ` · até ${row.paying_people_max} pagantes` : ''}{row.child_free_age ? ` · isentos abaixo de ${row.child_free_age} anos` : ''}</>)}
        {item('Aquisição vigente', <>{priceText(row)}{row.prices_current ? <span className="text-xs text-[var(--color-text-muted)]"> · {row.prices_current} preço(s) vigente(s)</span> : null}</>)}
        {item('Onde vende', (row.sale_channels ?? []).length ? row.sale_channels.map((c) => CHANNEL[c]).join(', ') : row.commercial_status === 'legado' ? 'Não vende — sócios mantêm acesso' : 'Nenhum canal')}
        {item('Manutenção mensal', TRI[row.has_maintenance])}
        {item('Renovação automática', TRI[row.auto_renew])}
        {item('Transferência', TRI[row.transfer_rule])}
        {item('Cedente', row.cedente_name ? `${row.cedente_name}${row.cedente_cnpj ? ` · ${row.cedente_cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}` : ''}` : 'A validar')}
        {item('Documentos vinculados', row.docs ? `${row.docs} documento(s)` : 'Nenhum')}
        {item('Aditivo', row.addendum ? <span className="flex flex-wrap items-center gap-2">{row.addendum.title} <Pill l={ADDENDUM_DOC[row.addendum.status]} /></span> : 'Não há')}
        {item('Sócios', `${row.members} vinculado(s) · ${row.members_active} com contrato vigente`)}
        {row.summary && item('Regras (resumo)', <span className="whitespace-pre-wrap text-xs font-normal text-[var(--color-text-secondary)]">{row.summary}</span>)}
      </div>
      <div className="mt-4 flex flex-col gap-2">
        <Link to={`/planos/${row.id}`} className="inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)]"><Pencil className="h-4 w-4" /> {canPlans ? 'Editar plano' : 'Ver plano'}</Link>
        {canPlans && <Button variant="outline" onClick={onDuplicate}><Copy className="h-4 w-4" /> Duplicar versão</Button>}
        {canPlans && row.commercial_status !== 'arquivado' && (
          <div className="grid grid-cols-2 gap-2">
            {row.commercial_status !== 'ativo' && <Button variant="outline" onClick={() => onStatus('ativo')}><ShieldCheck className="h-4 w-4" /> Publicar</Button>}
            {row.commercial_status === 'ativo' && <Button variant="outline" onClick={() => onStatus('inativo')}>Tirar de venda</Button>}
            {row.commercial_status !== 'legado' && <Button variant="outline" onClick={() => onStatus('legado')}>Marcar legado</Button>}
            <Button variant="outline" onClick={() => onStatus('arquivado')}><Archive className="h-4 w-4" /> Arquivar</Button>
          </div>
        )}
        <Link to={`/socios`} className="text-center text-xs font-medium text-[var(--accent-primary)] hover:underline">Ver sócios</Link>
      </div>
    </>
  );
  if (wide) return <aside className={`${boxCls} sticky top-0 max-h-[calc(100dvh-140px)] overflow-y-auto p-4`} aria-label="Resumo do plano">{body}</aside>;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-end bg-black/40 md:items-stretch" onClick={onClose}>
      <div role="dialog" aria-label="Resumo do plano" onClick={(e) => e.stopPropagation()}
        className="max-h-[88dvh] w-full overflow-y-auto rounded-t-[18px] bg-[var(--color-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl md:h-full md:max-h-none md:w-[380px] md:rounded-none">{body}</div>
    </div>
  );
}

const STATUS_TEXT: Record<CommercialStatus, string> = {
  ativo: 'Publicar como ATIVO PARA VENDA. A equipe passa a poder vender e cadastrar sócios novos neste plano. Exige regras validadas pelo jurídico, cedente/CNPJ e preço vigente hoje.',
  inativo: 'Tirar de venda. Sócios já vinculados continuam com o contrato e o preço deles; o plano só deixa de aparecer para cadastro novo.',
  legado: 'Marcar como LEGADO: não vende, mas continua disponível para cadastrar associados antigos deste produto.',
  arquivado: 'ARQUIVAR. Some do catálogo e do cadastro. Nada é apagado; sócios vinculados continuam vinculados. Não volta: para usar de novo, duplique a versão.',
  rascunho: '',
};
export function PlanStatusDialog({ plan, to, onClose, onDone }: { plan: { id: string; name: string; members?: number }; to: CommercialStatus; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const { error } = await getSupabase().rpc('soc_plan_set_status', { p_plan: plan.id, p_status: to, p_reason: reason.trim() || null });
    setBusy(false);
    if (error) { toast.error('Não foi possível mudar o estado', { description: dbError(error.message) }); return; }
    toast.success(`Plano: ${COMMERCIAL[to].label}`);
    onDone();
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title={`${COMMERCIAL[to].label}: ${plan.name}`}>
      <p className="text-sm text-[var(--color-text-secondary)]">{STATUS_TEXT[to]}</p>
      {plan.members != null && <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Sócios vinculados: <b className="text-[var(--color-text-primary)]">{plan.members}</b> (não mudam).</p>}
      <label className={`${labelCls} mt-3`}>Motivo (fica no histórico)<input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
      <label className="mt-3 flex items-start gap-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Conferi o impacto acima.</label>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button variant={to === 'arquivado' ? 'destructive' : 'default'} disabled={!ack} loading={busy} onClick={() => void go()}>Confirmar</Button>
      </div>
    </Dialog>
  );
}

function NewPlanDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [family, setFamily] = useState<PlanFamily>('prime');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (name.trim().length < 2) { toast.error('Informe o nome do plano.'); return; }
    setBusy(true);
    const base: Record<string, unknown> = { name: name.trim(), family };
    // Pontos de partida só do que o PROMPT MESTRE/contratos dizem; o resto fica "a validar".
    if (family === 'prime') Object.assign(base, { term_kind: 'meses', term_value: 12, term_months: 12, has_maintenance: 'nao', auto_renew: 'nao', transfer_rule: 'nao', dependents_rule: 'prime_pagantes', paying_people_max: 6, child_free_age: 4, start_milestone: 'contratacao' });
    if (family === 'amai10') Object.assign(base, { term_kind: 'anos_inauguracao', term_value: 10, transfer_rule: 'nao', dependents_rule: 'passaporte_individual', start_milestone: 'inauguracao' });
    if (family === 'infinity') Object.assign(base, { term_kind: 'vitalicio' });
    const { data, error } = await getSupabase().from('soc_plans').insert(base).select('id').single();
    setBusy(false);
    if (error) { toast.error('Não foi possível criar', { description: dbError(error.message) }); return; }
    toast.success('Plano criado como rascunho');
    onCreated((data as { id: string }).id);
  }
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title="Novo plano (rascunho)">
      <div className="grid gap-3">
        <label className={labelCls}>Nome<input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus /></label>
        <label className={labelCls}>Família do produto
          <select className={inputCls} value={family} onChange={(e) => setFamily(e.target.value as PlanFamily)}>{Object.entries(FAMILY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <p className="text-xs text-[var(--color-text-muted)]">Nasce como rascunho com as regras da família preenchidas só onde o contrato é conhecido. Preços e o resto você cadastra no editor; para vender, publique depois da validação jurídica.</p>
      </div>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button><Button onClick={() => void save()} loading={busy}>Criar e abrir</Button></div>
    </Dialog>
  );
}
