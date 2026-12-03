import { useCallback, useEffect, useRef, useState } from 'react';
import { useScreenState } from '@/lib/screenCache';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle, ArrowLeftRight, ArrowDown, ArrowUp, ArrowUpDown, Ban, BadgeCheck, CheckCircle2, CheckCheck, ChevronLeft, ChevronRight, Clock, Columns3, Download,
  FileText, Info, Layers, Loader2, Mail, PanelRightOpen, Printer, RefreshCw, Search, SlidersHorizontal, Users, Wallet, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { exportExcel } from '@/lib/table-export';
import { usePermission } from '../../providers/PermissionsProvider';
import { Dialog } from '@/components/ui/dialog';
import { TransferDialog } from './TransferDialog';
import { ActionBar, AdvancedFilter, RowButtons, StatusDot, type AdvField, type AdvValue, type BarAction } from './ActionBar';
import { FiltersDrawer, NoteDialog, RowMenu, SidePanel, filterCount, type Filters, type RowAction } from './SociosListParts';
import { useResizableColumns } from '@/hooks/useResizableColumns';
import {
  ACCESS, ADDENDUM, CONTRACT, FACIAL, FAMILY, FINANCIAL, ORIGIN, REGISTRATION, Pill, boxCls, copyText, dbError, fmtDate, waLink,
  inputCls, labelCls, POCKET_STATUS, type ContractStatus, type MemberRow, type Plan, type Summary,
} from './sociosShared';

// Situação em 4 grupos (03/12/2026, pedido do Gabriel): Ativo · Inativo · Inadimplente · Cancelado — mesma regra do banco
// (20261203220000_socios_situacao_simples.sql). Contrato decidido no CRM vence; o Pocket só conta enquanto o contrato no CRM está em aberto.
const DOTS = { ativo: '#2E7D32', inativo: '#B0B7C3', inadimplente: '#E53935', cancelado: '#7F1D1D' };
// a bolinha de cada cartão é a legenda da cor da linha na lista
const KPI_DOT: Partial<Record<string, string>> = { ativos: DOTS.ativo, inativos: DOTS.inativo, inadimplentes: DOTS.inadimplente, cancelados: DOTS.cancelado };
const OPEN = ['rascunho', 'aguardando_documentos', 'aguardando_aceite'];
function memberSit(r: MemberRow): 'ativo' | 'inativo' | 'inadimplente' | 'cancelado' {
  const open = OPEN.includes(r.contract_status);
  if (r.contract_status === 'rescindido' || r.contract_status === 'transferido' || (open && (r.pocket_status === 'rescindido' || r.pocket_status === 'transferido'))) return 'cancelado';
  if ((r.contract_status === 'vigente' && r.financial_status === 'inadimplente') || (open && r.pocket_status === 'inadimplente')) return 'inadimplente';
  if (r.contract_status === 'vigente' || (open && r.pocket_status === 'ativo')) return 'ativo';
  return 'inativo';
}
const SIT_LABEL = { ativo: 'Ativo', inativo: 'Inativo', inadimplente: 'Inadimplente', cancelado: 'Cancelado' } as const;
function memberDot(r: MemberRow): { color: string; label: string } {
  const k = memberSit(r);
  const why = k === 'inativo' ? ` — ${CONTRACT[r.contract_status]?.label ?? r.contract_status}` : k === 'cancelado' ? ` — ${r.contract_status === 'transferido' || r.pocket_status === 'transferido' ? 'transferido' : 'rescindido'}` : '';
  const pocket = OPEN.includes(r.contract_status) && r.pocket_status ? ' (pelo Pocket)' : '';
  return { color: DOTS[k], label: `${SIT_LABEL[k]}${why}${pocket}` };
}

// Sócios — tela 1 (listagem). Lista paginada no servidor (soc_members_page), indicadores (soc_members_summary),
// situações separadas, CPF mascarado, painel do selecionado e ações por linha.

type Quick = 'todos' | 'ativos' | 'inativos' | 'cancelados' | 'vigentes' | 'pendentes' | 'inadimplentes' | 'bloqueados' | 'facial_pendente' | 'transferidos' | 'encerrados' | 'divergencia' | 'pocket_ativos' | 'nao_lancados';
type Sort = 'numero_desc' | 'numero' | 'nome' | 'nome_desc' | 'vencimento' | 'vencimento_desc' | 'recentes' | 'contrato' | 'contrato_desc';
const SORTS: Record<Sort, string> = { numero_desc: 'Nº (maior primeiro)', numero: 'Nº (menor primeiro)', nome: 'Nome (A–Z)', nome_desc: 'Nome (Z–A)', vencimento: 'Próximo vencimento', vencimento_desc: 'Vencimento (mais distante)', recentes: 'Cadastrados por último', contrato: 'Situação do contrato', contrato_desc: 'Situação do contrato (Z–A)' };
// clique no título da coluna: 1º clique = ordem crescente, 2º = decrescente (Nº começa decrescente, como no Pocket)
const COL_SORT: Record<string, [Sort, Sort]> = { numero: ['numero_desc', 'numero'], nome: ['nome', 'nome_desc'], vencimento: ['vencimento', 'vencimento_desc'], contrato: ['contrato', 'contrato_desc'] };
function SortHead({ col, label, sort, setSort, className, title, dataCol }: { col: keyof typeof COL_SORT; label: string; sort: Sort; setSort: (s: Sort) => void; className: string; title?: string; dataCol?: string }) {
  const [first, second] = COL_SORT[col];
  const on = sort === first || sort === second;
  const asc = sort === 'numero' || sort === 'nome' || sort === 'vencimento' || sort === 'contrato';
  return (
    <th className={className} title={title} data-col={dataCol ?? col} aria-sort={on ? (asc ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => setSort(sort === first ? second : first)} className={`inline-flex items-center gap-1 font-medium hover:text-[var(--color-text-primary)] ${on ? 'text-[var(--color-text-primary)]' : ''}`}>
        {label}{on ? (asc ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />) : <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />}
      </button>
    </th>
  );
}
const PAGE_SIZES = [10, 25, 50, 100, 250, 500, 1000];

type ColKey = 'plano' | 'composicao' | 'contrato' | 'financeiro' | 'aditivo' | 'vencimento' | 'acesso' | 'cadastro' | 'origem';
const COLS: { key: ColKey; label: string; def: boolean }[] = [
  { key: 'plano', label: 'Plano', def: true },
  { key: 'composicao', label: 'Composição', def: true },
  { key: 'contrato', label: 'Contrato', def: true },
  { key: 'financeiro', label: 'Financeiro', def: true },
  { key: 'aditivo', label: 'Aditivo', def: true },
  { key: 'vencimento', label: 'Próx. vencimento', def: true },
  { key: 'acesso', label: 'Acesso / facial', def: true },
  { key: 'cadastro', label: 'Cadastro', def: false },
  { key: 'origem', label: 'Origem', def: false },
];
const LS_COLS = 'megacrm_socios_cols';
const LS_PANEL = 'megacrm_socios_panel';
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } },
};

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

const composition = (r: MemberRow) => `1 + ${r.dep_count}`;

export default function SociosPage() {
  const perms = usePermission();
  const canManage = perms.can('socios.manage');
  const canExport = perms.can('socios.export');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const legacyId = params.get('id');

  const [quick, setQuick] = useScreenState<Quick>('socios.quick', 'todos');
  const [qRaw, setQRaw] = useScreenState('socios.q', '');
  const q = useDebounced(qRaw.trim(), 300);
  const [filters, setFilters] = useScreenState<Filters>('socios.filters', {});
  const [sort, setSort] = useScreenState<Sort>('socios.sort', 'numero_desc');
  const [page, setPage] = useScreenState('socios.page', 0);
  const [pageSize, setPageSize] = useScreenState('socios.pageSize', 25);

  const [rows, setRows] = useScreenState<MemberRow[] | null>('socios.rows', null);
  const [total, setTotal] = useScreenState('socios.total', 0);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useScreenState<Summary | null>('socios.summary', null);
  const [plans, setPlans] = useScreenState<Plan[]>('socios.plans', []);
  const [tick, setTick] = useState(0);

  const [selId, setSelId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Map<string, MemberRow>>(new Map());
  const [panelOpen, setPanelOpen] = useState(() => ls.get(LS_PANEL) !== '0');
  const [sheetRow, setSheetRow] = useState<MemberRow | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);
  const [cols, setCols] = useState<Set<ColKey>>(() => {
    const saved = ls.get(LS_COLS);
    try { if (saved) return new Set(JSON.parse(saved) as ColKey[]); } catch { /* padrão */ }
    return new Set(COLS.filter((c) => c.def).map((c) => c.key));
  });
  const [noteFor, setNoteFor] = useState<MemberRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const [adv, setAdv] = useState<AdvValue | null>(null);
  const [batch, setBatch] = useState<{ to: ContractStatus; list: MemberRow[] } | null>(null);
  const [transfer, setTransfer] = useState<MemberRow | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  useResizableColumns(tableRef, 'socios');

  // Filtros mudaram → volta para a 1ª página.
  const filterKey = JSON.stringify([quick, q, filters, sort, pageSize]);
  const lastKey = useRef(filterKey);
  useEffect(() => { if (lastKey.current !== filterKey) { lastKey.current = filterKey; setPage(0); } }, [filterKey]);

  const payload = useCallback((extra: Record<string, unknown>) => {
    const p: Record<string, unknown> = { sort, ...filters, ...extra };
    if (q) p.q = q;
    if (quick !== 'todos') p.quick = quick;
    for (const k of Object.keys(p)) if (p[k] === undefined || p[k] === '') delete p[k];
    return p;
  }, [sort, filters, q, quick]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void (async () => {
      const { data, error: e } = await getSupabase().rpc('soc_members_page', { p: payload({ limit: pageSize, offset: page * pageSize }) });
      if (!alive) return;
      setLoading(false);
      if (e) {
        if (/soc_members_page|function .* does not exist|schema cache/i.test(e.message)) setMissing(true);
        else setError(dbError(e.message));
        setRows((r) => r ?? []);
        return;
      }
      setError(null);
      const d = data as { total: number; rows: MemberRow[] };
      setRows(d.rows);
      setTotal(d.total);
    })();
    return () => { alive = false; };
  }, [payload, page, pageSize, tick]);

  useEffect(() => {
    void getSupabase().rpc('soc_members_summary').then(({ data }) => { if (data) setSummary(data as Summary); });
  }, [tick]);
  const loadPlans = useCallback(async () => {
    const { data } = await getSupabase().from('soc_plans').select('id, name, family, lote, people_max, price_cents, term_months, is_active, commercial_status').order('family').order('lote', { nullsFirst: true }).order('people_max', { nullsFirst: true });
    setPlans((data ?? []) as Plan[]);
  }, []);
  useEffect(() => { void loadPlans(); }, [loadPlans]);

  const sel = rows?.find((r) => r.id === selId) ?? null;
  const reload = () => setTick((t) => t + 1);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  function toggleCol(k: ColKey) {
    setCols((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k); else n.add(k);
      ls.set(LS_COLS, JSON.stringify([...n]));
      return n;
    });
  }
  function togglePanel(open: boolean) { setPanelOpen(open); ls.set(LS_PANEL, open ? '1' : '0'); }
  function openRow(r: MemberRow) {
    setSelId(r.id);
    // Painel ao lado só cabe com a área ≥ 1280 px (mesma medida do @container); abaixo, gaveta à direita / folha de baixo.
    if ((rootRef.current?.clientWidth ?? 0) >= 1280) { if (!panelOpen) togglePanel(true); } else setSheetRow(r);
  }
  function check(r: MemberRow, on: boolean) {
    setChecked((prev) => { const n = new Map(prev); if (on) n.set(r.id, r); else n.delete(r.id); return n; });
  }
  const allOnPage = !!rows?.length && rows.every((r) => checked.has(r.id));
  function checkPage(on: boolean) {
    setChecked((prev) => { const n = new Map(prev); for (const r of rows ?? []) { if (on) n.set(r.id, r); else n.delete(r.id); } return n; });
  }

  function onAction(r: MemberRow, a: RowAction) {
    switch (a) {
      case 'abrir': navigate(`/socios/${r.id}`); break;
      case 'dependentes': navigate(`/socios/${r.id}?aba=dependentes`); break;
      case 'parcelas': navigate(`/socios/${r.id}?aba=parcelas`); break;
      case 'historico': navigate(`/socios/${r.id}?aba=historico`); break;
      case 'documentos': if (r.recad_submission_id) navigate(`/recadastramentos?id=${r.recad_submission_id}`); break;
      case 'copiar': if (r.titulo) void copyText(r.titulo, 'Nº do passaporte copiado'); break;
      case 'contato': { const w = waLink(r.holder_phone); if (w) window.open(w, '_blank', 'noopener'); break; }
      case 'observacao': setSheetRow(null); setNoteFor(r); break;
    }
  }

  // Exportar: selecionados (o que está marcado) ou tudo do filtro atual, página a página no servidor. CPF sempre mascarado.
  async function doExport(onlyChecked: boolean) {
    setExporting(true);
    try {
      let list: MemberRow[] = [];
      if (onlyChecked) list = [...checked.values()];
      else {
        for (let off = 0; off < 20000; off += 200) {
          const { data, error: e } = await getSupabase().rpc('soc_members_page', { p: payload({ limit: 200, offset: off }) });
          if (e) throw new Error(dbError(e.message));
          const d = data as { total: number; rows: MemberRow[] };
          list.push(...d.rows);
          if (d.rows.length < 200) break;
        }
      }
      if (!list.length) { toast.error('Nada para exportar.'); return; }
      const header = ['Passaporte', 'Titular', 'CPF (mascarado)', 'Celular', 'Plano', 'Produto', 'Pessoas no contrato', 'Dependentes', 'Contrato', 'Cadastro', 'Financeiro', 'Parcelas pagas', 'Parcelas lançadas', 'Vencidas', 'Próx. vencimento', 'Acesso', 'Cadastro facial', 'Aditivo', 'Origem', 'Situação no Pocket', 'Divergência'];
      const data = list.map((r) => [r.titulo, r.holder_name, r.cpf_masked, r.holder_phone, r.plan_name, r.plan_family ? FAMILY[r.plan_family] : '', r.people_count, r.dep_count,
        CONTRACT[r.contract_status].label, REGISTRATION[r.registration_status].label, FINANCIAL[r.financial_status].label, r.inst_paid, r.inst_total, r.inst_late,
        fmtDate(r.next_due), ACCESS[r.access_status].label, FACIAL[r.facial_status].label, ADDENDUM[r.addendum_status].label, ORIGIN[r.origin], r.pocket_status, r.divergence]);
      await exportExcel(`socios-${new Date().toISOString().slice(0, 10)}`, 'Sócios', header, data);
      toast.success(`${list.length} sócio(s) exportado(s)`);
    } catch (e) {
      toast.error('Não foi possível exportar', { description: e instanceof Error ? e.message : String(e) });
    } finally { setExporting(false); }
  }

  if (legacyId) return <Navigate to={`/socios/${legacyId}`} replace />;
  if (missing) {
    return (
      <div className={`${boxCls} m-auto max-w-lg p-6 text-center`}>
        <BadgeCheck className="mx-auto mb-2 h-8 w-8 text-[var(--accent-primary)]" />
        <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">Atualização do banco pendente</h1>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">A nova listagem de Sócios precisa da atualização “socios lista” no servidor (VPS). Nada foi alterado nos dados.</p>
      </div>
    );
  }

  const s = summary;
  const pct = (n: number | undefined) => (s && s.total && n != null ? `${((n / s.total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '');
  const kpis: { key: Quick; label: string; value: number | undefined; icon: React.ReactNode; tone: string }[] = [
    { key: 'todos', label: 'Total de sócios', value: s?.total, icon: <Users className="h-5 w-5" />, tone: 'text-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' },
    { key: 'ativos', label: 'Ativos', value: s?.ativos, icon: <CheckCircle2 className="h-5 w-5" />, tone: 'text-[var(--color-success)] bg-[rgba(34,197,94,0.12)]' },
    { key: 'inativos', label: 'Inativos', value: s?.inativos, icon: <Clock className="h-5 w-5" />, tone: 'text-[var(--color-text-secondary)] bg-[var(--color-surface-hover)]' },
    { key: 'inadimplentes', label: 'Inadimplentes', value: s?.inadimplentes, icon: <AlertTriangle className="h-5 w-5" />, tone: 'text-[var(--color-error)] bg-[rgba(239,68,68,0.12)]' },
    { key: 'cancelados', label: 'Cancelados', value: s?.cancelados, icon: <Ban className="h-5 w-5" />, tone: 'text-[#7F1D1D] bg-[rgba(127,29,29,0.10)] [[data-theme=dark]_&]:text-[#FCA5A5]' },
  ];
  const moreQuick: Array<{ key: Quick; label: string; count?: number }> = [
    { key: 'pendentes', label: 'Aguardando documentos / conferência', count: s?.pendentes },
    { key: 'facial_pendente', label: 'Facial pendente', count: s?.facial_pendente },
    { key: 'bloqueados', label: 'Acesso bloqueado', count: s?.bloqueados },
    { key: 'divergencia', label: 'Divergência com o Pocket', count: s?.divergencia },
    ...(s?.nao_lancados != null ? [
      { key: 'pocket_ativos' as Quick, label: 'Ativos no Pocket', count: s.pocket_ativos },
      { key: 'nao_lancados' as Quick, label: 'Não lançados no Pocket', count: s.nao_lancados },
    ] : []),
  ];
  const nf = filterCount(filters);
  const show = (k: ColKey) => cols.has(k);
  const from = total ? page * pageSize + 1 : 0;
  const to = Math.min(total, (page + 1) * pageSize);
  const empty = !loading && !error && rows?.length === 0;
  const anyFilter = quick !== 'todos' || !!q || nf > 0;
  // alvo das ações: os marcados; sem marcados, o sócio aberto no resumo
  const targets: MemberRow[] = checked.size ? [...checked.values()] : sel ? [sel] : [];
  const one = targets.length === 1 ? targets[0] : null;
  const needMany = !canManage ? 'Sem permissão para mudar sócios' : !targets.length ? 'Marque um ou mais sócios na lista' : false;
  const needOne = !one ? 'Marque um sócio só' : false;
  const contractAct = (key: string, label: string, to: ContractStatus, icon: React.ReactNode): BarAction =>
    ({ key, label, icon, disabled: needMany, onClick: () => setBatch({ to, list: targets }) });
  async function markLaunched(list: MemberRow[]) {
    let ok = 0; const fail: string[] = [];
    for (const m of list) {
      const { error: e } = await getSupabase().rpc('soc_member_pocket_launched', { p_member: m.id, p_undo: false });
      if (e) fail.push(`${m.holder_name}: ${dbError(e.message)}`); else ok++;
    }
    if (ok) toast.success(`${ok} marcado(s) como lançado no Pocket`);
    if (fail.length) toast.error(`${fail.length} não marcado(s)`, { description: fail.slice(0, 3).join(' · ') });
    setChecked(new Map()); reload();
  }
  // lupa: abre o Portal do Associado como o sócio (sessão da equipe, 1 h, tudo registrado) numa aba nova
  async function viewAsMember(r: MemberRow) {
    const w = window.open('', '_blank');
    const { data, error: e } = await getSupabase().functions.invoke('site-admin', { body: { action: 'portal_view_as', member_id: r.id } });
    let msg = data?.error as string | undefined;
    if (!data?.ok && e && 'context' in e) { try { msg = (await (e as { context: Response }).context.json())?.error; } catch { /* */ } }
    if (!data?.ok) { w?.close(); toast.error('Não foi possível abrir o portal', { description: msg }); return; }
    const url = `/site/${encodeURIComponent(data.slug)}/portal#equipe=${data.token}`;
    if (w) { w.opener = null; w.location.href = url; } else window.location.assign(url);
  }
  // e-mail de boas-vindas (nº + caminho do portal) para o e-mail que está no cadastro agora — corrige o e-mail e reenvia
  async function sendWelcome(list: MemberRow[]) {
    const t = toast.loading('Enviando boas-vindas…');
    const { data, error: e } = await getSupabase().functions.invoke('site-admin', { body: { action: 'member_welcome', member_ids: list.map((m) => m.id) } });
    toast.dismiss(t);
    let msg = data?.error as string | undefined;
    if (!data?.ok && e && 'context' in e) { try { msg = (await (e as { context: Response }).context.json())?.error; } catch { /* */ } }
    if (!data?.ok) { toast.error('Não foi possível enviar', { description: msg }); return; }
    const res = (data.results ?? []) as Array<{ ok: boolean; to?: string; error?: string; warn?: string }>;
    const ok = res.filter((r) => r.ok);
    const bad = res.filter((r) => !r.ok);
    if (ok.length) toast.success(ok.length === 1 ? `Boas-vindas enviadas (${ok[0].to})` : `${ok.length} boas-vindas enviadas`);
    const warns = ok.filter((r) => r.warn);
    if (warns.length) toast.warning('Parte não foi', { description: warns.slice(0, 3).map((r) => r.warn).join(' · '), duration: 12000 });
    if (bad.length) toast.error(`${bad.length} não enviado(s)`, { description: bad.slice(0, 3).map((r) => r.error).join(' · ') });
  }
  const barActions: BarAction[] = [
    { key: 'lancado', label: 'Marcar como lançado no Pocket', icon: <CheckCheck className="h-4 w-4" />, disabled: needMany, onClick: () => void markLaunched(targets) },
    contractAct('pendente', 'Contrato pendente (aguardando documentos)', 'aguardando_documentos', <AlertTriangle className="h-4 w-4" />),
    contractAct('ativar', 'Ativar contrato', 'vigente', <CheckCheck className="h-4 w-4" />),
    contractAct('inativar', 'Inativar (encerrar contrato)', 'encerrado', <Ban className="h-4 w-4" />),
    { key: 'baixa', label: 'Baixa manual (parcelas)', icon: <Wallet className="h-4 w-4" />, disabled: needOne, onClick: () => one && navigate(`/socios/${one.id}?aba=parcelas`) },
    { key: 'transferir', label: 'Transferir para outra pessoa (mesmo nº)', icon: <ArrowLeftRight className="h-4 w-4" />, disabled: needOne, onClick: () => one && setTransfer(one) },
    contractAct('rescindir', 'Rescindir', 'rescindido', <FileText className="h-4 w-4" />),
    { key: 'boasvindas', label: 'Reenviar boas-vindas (e-mail e WhatsApp)', icon: <Mail className="h-4 w-4" />, disabled: needMany, onClick: () => void sendWelcome(targets) },
    { key: 'planos', label: 'Planos e passaportes', icon: <Layers className="h-4 w-4" />, disabled: false, onClick: () => navigate('/planos') },
    { key: 'contrato', label: 'Contrato e documentos', icon: <Printer className="h-4 w-4" />, disabled: needOne, onClick: () => one && navigate(`/socios/${one.id}?aba=documentos`) },
    ...(canExport ? [{ key: 'exportar', label: checked.size ? 'Exportar marcados' : 'Exportar lista (Excel)', icon: <Download className="h-4 w-4" />, disabled: total ? false as const : 'Nada para exportar', onClick: () => void doExport(checked.size > 0) }] : []),
  ];
  const advFields: AdvField[] = [
    { key: 'q', label: 'Nome, CPF, nº ou celular', kind: 'text', conds: ['contem'] },
    { key: 'plan_id', label: 'Plano', kind: 'select', conds: ['igual'], options: plans.map((p) => [p.id, p.name]) },
    { key: 'contract', label: 'Situação do contrato', kind: 'select', conds: ['igual'], options: Object.entries(CONTRACT).map(([k, v]) => [k, v.label]) },
    { key: 'financial', label: 'Financeiro', kind: 'select', conds: ['igual'], options: Object.entries(FINANCIAL).map(([k, v]) => [k, v.label]) },
    { key: 'access', label: 'Acesso', kind: 'select', conds: ['igual'], options: Object.entries(ACCESS).map(([k, v]) => [k, v.label]) },
    { key: 'registration', label: 'Cadastro', kind: 'select', conds: ['igual'], options: Object.entries(REGISTRATION).map(([k, v]) => [k, v.label]) },
    { key: 'addendum', label: 'Aditivo', kind: 'select', conds: ['igual'], options: Object.entries(ADDENDUM).map(([k, v]) => [k, v.label]) },
    { key: 'origin', label: 'Origem', kind: 'select', conds: ['igual'], options: Object.entries(ORIGIN) },
    { key: 'pocket', label: 'Situação no Pocket', kind: 'select', conds: ['igual'], options: [...Object.entries(POCKET_STATUS), ['sem', 'Sem dado do Pocket']] },
    { key: 'launched', label: 'Lançado no Pocket', kind: 'select', conds: ['igual'], options: [['sim', 'Sim'], ['nao', 'Não']] },
  ];
  const applyAdv = (v: AdvValue) => {
    if (adv && adv.field !== 'q') setFilters((f) => ({ ...f, [adv.field]: undefined }));
    if (v.field === 'q') setQRaw(v.value); else setFilters((f) => ({ ...f, [v.field]: v.value }));
    setAdv(v);
  };
  const clearAdv = () => { if (adv) { if (adv.field === 'q') setQRaw(''); else setFilters((f) => ({ ...f, [adv.field]: undefined })); } setAdv(null); };
  const panelVisible = panelOpen && !!sel;

  const pageNums = (() => {
    const out: (number | '…')[] = [];
    const add = (n: number) => { if (!out.includes(n)) out.push(n); };
    add(0);
    for (let i = page - 1; i <= page + 1; i += 1) if (i > 0 && i < pages - 1) { if (typeof out[out.length - 1] === 'number' && (out[out.length - 1] as number) < i - 1) out.push('…'); add(i); }
    if (pages > 1) { if ((out[out.length - 1] as number) < pages - 2) out.push('…'); add(pages - 1); }
    return out;
  })();

  return (
    <div ref={rootRef} className="@container/soc flex h-full min-h-0 flex-col gap-2 [&>*]:shrink-0">
      <ActionBar actions={barActions}
        left={<h1 className="mr-1 flex items-center gap-1.5 pl-1 text-lg font-bold text-[var(--color-text-primary)]"><Users className="h-5 w-5 text-[var(--accent-primary)]" />Sócios
          <span className="inline-flex cursor-help text-[var(--accent-primary)]" title={`Titulares, dependentes, planos e parcelas — roda em paralelo com o Pocket (sem integração homologada)${s && s.com_pocket > 0 ? `; ${s.com_pocket.toLocaleString('pt-BR')} sócio(s) importado(s) do Pocket` : ''}. Cadastro facial é informado pela equipe até a integração com o relógio.`}><Info className="h-3.5 w-3.5" /><span className="sr-only">Sobre esta tela</span></span></h1>}
        onNew={canManage ? () => navigate('/socios/novo') : undefined}
        onEdit={() => one && navigate(`/socios/${one.id}`)} editDisabled={needOne}
        right={<AdvancedFilter fields={advFields} active={adv} onApply={applyAdv} onClear={clearAdv} />} />

      <div className="grid grid-cols-2 gap-2 @min-[760px]/soc:grid-cols-3 @min-[1100px]/soc:grid-cols-5">
        {kpis.map((k) => (
          <button key={k.key} type="button" onClick={() => setQuick(k.key)} aria-pressed={quick === k.key}
            className={`${boxCls} flex min-w-0 items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-[var(--color-surface-hover)] ${quick === k.key ? 'ring-2 ring-[var(--accent-primary)]' : ''} ${k.key === 'todos' ? 'col-span-2 @min-[760px]/soc:col-span-1' : ''}`}>
            <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${k.tone}`}>{k.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 truncate text-xs text-[var(--color-text-secondary)]">{KPI_DOT[k.key] && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KPI_DOT[k.key] }} aria-hidden />}{k.label}</span>
              <span className="flex items-baseline gap-2">
                <span className="text-lg font-bold leading-tight tabular-nums text-[var(--color-text-primary)]">{k.value == null ? '—' : k.value.toLocaleString('pt-BR')}</span>
                {k.key !== 'todos' && <span className="text-xs font-semibold text-[var(--color-text-muted)]">{pct(k.value)}</span>}
              </span>
            </span>
          </button>
        ))}
      </div>

      <div className={`grid min-h-[320px] flex-1 !shrink gap-2 ${panelVisible ? '@min-[1280px]/soc:grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
        <section className={`${boxCls} flex min-h-0 min-w-0 flex-col overflow-hidden`}>
          <div className="flex flex-col gap-2 border-b border-[var(--color-border-soft)] p-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative min-w-[200px] flex-1">
                <span className="sr-only">Buscar sócio</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                <input value={qRaw} onChange={(e) => setQRaw(e.target.value)} placeholder="Nome, CPF, nº do passaporte ou celular" enterKeyHint="search"
                  className="h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] pl-9 pr-9 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none" />
                {qRaw && <button type="button" aria-label="Limpar busca" onClick={() => setQRaw('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"><X className="h-4 w-4" /></button>}
              </label>
              <select aria-label="Mais filtros de situação" value={moreQuick.some((m) => m.key === quick) ? quick : ''} onChange={(e) => setQuick((e.target.value || 'todos') as Quick)}
                className={`h-10 w-[150px] max-w-full rounded-[var(--radius-control)] border px-2 text-xs font-semibold ${moreQuick.some((m) => m.key === quick) ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' : 'border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-secondary)]'}`}>
                <option value="">Mais filtros…</option>
                {moreQuick.map((m) => <option key={m.key} value={m.key}>{m.label}{m.count != null ? ` (${m.count.toLocaleString('pt-BR')})` : ''}</option>)}
              </select>
              <Button variant="outline" onClick={() => setFiltersOpen(true)}>
                <SlidersHorizontal className="h-4 w-4" /> Filtros{nf ? <span className="ml-1 rounded-full bg-[var(--accent-fill)] px-1.5 text-[11px] text-white">{nf}</span> : null}
              </Button>
              <label className="relative">
                <span className="sr-only">Ordenar</span>
                <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Ordenar"
                  className="h-10 max-w-[200px] appearance-none rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] pl-9 pr-3 text-sm text-[var(--color-text-primary)] focus:border-[var(--accent-primary)] focus:outline-none">
                  {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <div className="relative hidden @min-[900px]/soc:block">
                <Button variant="outline" onClick={() => setColsOpen((o) => !o)} aria-expanded={colsOpen}><Columns3 className="h-4 w-4" /> Colunas</Button>
                {colsOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setColsOpen(false)} />
                    <div className="absolute right-0 top-11 z-40 w-56 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface-raised)] p-2 shadow-xl">
                      <div className="px-2 pb-1 text-[11px] text-[var(--color-text-muted)]">Titular e ações ficam sempre</div>
                      {COLS.map((c) => (
                        <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]">
                          <input type="checkbox" checked={cols.has(c.key)} onChange={() => toggleCol(c.key)} /> {c.label}
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {sel && !panelOpen && <Button variant="ghost" className="hidden @min-[1280px]/soc:inline-flex" onClick={() => togglePanel(true)}><PanelRightOpen className="h-4 w-4" /> Resumo</Button>}
            </div>
            {nf > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[var(--color-text-muted)]">Filtros:</span>
                {Object.entries(filters).filter(([, v]) => v).map(([k, v]) => (
                  <button key={k} type="button" onClick={() => setFilters((f) => ({ ...f, [k]: undefined }))}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--color-accent-subtle)] px-2 py-0.5 font-medium text-[var(--accent-primary)]">
                    {filterLabel(k, String(v), plans)} <X className="h-3 w-3" />
                  </button>
                ))}
                <button type="button" onClick={() => setFilters({})} className="ml-1 font-medium text-[var(--color-text-secondary)] underline">limpar</button>
              </div>
            )}
          </div>

          {checked.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border-soft)] bg-[var(--color-accent-subtle)] px-3 py-2 text-sm">
              <b className="text-[var(--color-text-primary)]">{checked.size} selecionado{checked.size > 1 ? 's' : ''}</b>
              {canExport && <Button size="sm" variant="outline" onClick={() => void doExport(true)} loading={exporting}><Download className="h-3.5 w-3.5" /> Exportar selecionados</Button>}
              <Button size="sm" variant="ghost" onClick={() => setChecked(new Map())}>Limpar seleção</Button>
            </div>
          )}

          <div className="relative min-h-[200px] flex-1 overflow-auto overscroll-contain">
            {loading && rows !== null && <div className="absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-[var(--accent-fill)]" aria-hidden />}
            {rows === null ? (
              <div className="flex items-center justify-center gap-2 p-10 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando sócios…</div>
            ) : error ? (
              <div className="flex flex-col items-center gap-3 p-10 text-center">
                <AlertTriangle className="h-7 w-7 text-[var(--color-error)]" />
                <div className="text-sm text-[var(--color-text-primary)]">Não foi possível buscar os sócios.</div>
                <div className="text-xs text-[var(--color-text-muted)]">{error}</div>
                <Button variant="outline" onClick={reload}><RefreshCw className="h-4 w-4" /> Tentar de novo</Button>
              </div>
            ) : empty ? (
              <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-[var(--color-text-muted)]">
                <Users className="h-7 w-7" />
                {anyFilter ? (
                  <>
                    <span>Nenhum sócio encontrado com esta busca/filtro.</span>
                    <Button variant="outline" size="sm" onClick={() => { setQRaw(''); setFilters({}); setQuick('todos'); }}>Limpar busca e filtros</Button>
                  </>
                ) : (
                  <span>Nenhum sócio cadastrado ainda. Use “Novo sócio” ou “Criar sócio no CRM” num recadastramento conferido.</span>
                )}
              </div>
            ) : (
              <>
                {/* Computador/tablet largo: tabela */}
                <div className="hidden @min-[900px]/soc:block">
                  <table ref={tableRef} className="w-full table-fixed text-sm">
                    <thead className="sticky top-0 z-10 bg-[var(--color-surface)] shadow-[0_1px_0_var(--color-border-soft)]">
                      <tr className="border-b border-[var(--color-border-soft)] text-left text-xs text-[var(--color-text-muted)]">
                        <th className="w-[70px] px-1.5 py-2.5"><span className="sr-only">Editar / ver</span></th>
                        <th className="w-8 px-1 py-2.5"><input type="checkbox" aria-label="Selecionar todos da página" checked={allOnPage} onChange={(e) => checkPage(e.target.checked)} /></th>
                        <th className="w-7 px-1 py-2.5"><span className="sr-only">Situação</span></th>
                        <SortHead col="numero" label="Nº" sort={sort} setSort={setSort} className="w-[64px] px-2 py-2.5" title="Nº do passaporte (título do Pocket)" />
                        <SortHead col="nome" label="Titular" sort={sort} setSort={setSort} className="px-2 py-2.5" />
                        {show('plano') && <th data-col="plano" className="w-[10%] px-2 py-2.5 font-medium">Plano</th>}
                        {show('composicao') && <th data-col="composicao" className="w-[6%] px-2 py-2.5 font-medium" title="Titular + dependentes cadastrados">Tit./Dep.</th>}
                        {show('contrato') && <SortHead col="contrato" label="Contrato" sort={sort} setSort={setSort} className="w-[11%] px-2 py-2.5" />}
                        {show('financeiro') && <th data-col="financeiro" className="w-[9%] px-2 py-2.5 font-medium">Financeiro</th>}
                        {show('aditivo') && <th data-col="aditivo" className="w-[8%] px-2 py-2.5 font-medium">Aditivo</th>}
                        {show('vencimento') && <SortHead col="vencimento" label="Próx. venc." sort={sort} setSort={setSort} className="w-[8%] px-2 py-2.5" />}
                        {show('acesso') && <th data-col="acesso" className="w-[10%] px-2 py-2.5 font-medium">Acesso</th>}
                        {show('cadastro') && <th data-col="cadastro" className="w-[11%] px-2 py-2.5 font-medium">Cadastro</th>}
                        {show('origem') && <th data-col="origem" className="w-[9%] px-2 py-2.5 font-medium">Origem</th>}
                        <th className="w-12 px-2 py-2.5"><span className="sr-only">Ações</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows!.map((r) => (
                        <tr key={r.id} onClick={() => openRow(r)} aria-selected={r.id === selId}
                          className={`cursor-pointer border-b border-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-surface-hover)] ${r.id === selId ? 'bg-[var(--color-accent-subtle)]' : ''}`}>
                          <td className="px-1.5 py-2"><RowButtons label={r.holder_name} onEdit={() => navigate(`/socios/${r.id}`)} onView={() => void viewAsMember(r)} viewTitle="Ver o portal como o associado" /></td>
                          <td className="px-1 py-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Selecionar ${r.holder_name}`} checked={checked.has(r.id)} onChange={(e) => check(r, e.target.checked)} /></td>
                          <td className="px-1 py-2"><StatusDot {...(({ color, label }) => ({ color, title: label }))(memberDot(r))} /></td>
                          <td className="truncate px-2 py-2 font-semibold tabular-nums text-[var(--color-text-primary)]" title={r.titulo ?? 'Sem nº'}>{r.titulo ?? <span className="font-normal text-[var(--color-text-muted)]">—</span>}{r.pocket_launched_at && <span className="block text-[10px] font-medium text-[var(--color-success)]" title={`Lançado no Pocket em ${fmtDate(r.pocket_launched_at)}`}>✓ Pocket</span>}</td>
                          <td className="px-2 py-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-[var(--color-text-primary)]" title={r.holder_name}>{r.holder_name}</div>
                                <div className="truncate text-xs text-[var(--color-text-muted)]">{r.cpf_masked ?? (r.titulo ? '' : 'Sem nº')}</div>
                              </div>
                              {r.divergence && <span title={`Divergência com o Pocket: ${r.divergence}`} className="h-2 w-2 shrink-0 rounded-full bg-[#EAB308]" />}
                            </div>
                          </td>
                          {show('plano') && <td className="truncate px-2 py-2 text-[var(--color-text-primary)]" title={r.plan_name ?? ''}>{r.plan_name ?? <span className="text-[var(--color-text-muted)]">Sem plano</span>}</td>}
                          {show('composicao') && <td className="px-2 py-2 tabular-nums text-[var(--color-text-secondary)]">{composition(r)}</td>}
                          {show('contrato') && <td className="px-2 py-2"><Pill l={CONTRACT[r.contract_status]} /></td>}
                          {show('financeiro') && <td className="px-2 py-2"><Pill l={FINANCIAL[r.financial_status]} title={r.inst_total ? `${r.inst_paid}/${r.inst_total} pagas${r.inst_late ? ` · ${r.inst_late} vencida(s)` : ''}` : undefined} /></td>}
                          {show('aditivo') && <td className="px-2 py-2 text-xs text-[var(--color-text-secondary)]">{ADDENDUM[r.addendum_status].label}</td>}
                          {show('vencimento') && <td className="px-2 py-2 tabular-nums text-[var(--color-text-secondary)]">{r.next_due ? fmtDate(r.next_due) : '—'}</td>}
                          {show('acesso') && <td className="px-2 py-2"><Pill l={ACCESS[r.access_status]} /></td>}
                          {show('cadastro') && <td className="px-2 py-2"><Pill l={REGISTRATION[r.registration_status]} /></td>}
                          {show('origem') && <td className="truncate px-2 py-2 text-xs text-[var(--color-text-secondary)]">{ORIGIN[r.origin]}</td>}
                          <td className="px-1 py-1 text-right" onClick={(e) => e.stopPropagation()}><RowMenu row={r} onAction={(a) => onAction(r, a)} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Celular/tablet estreito: cartões */}
                <ul className="flex flex-col gap-2 p-2 @min-[900px]/soc:hidden">
                  {rows!.map((r) => (
                    <li key={r.id} className={`rounded-[var(--radius-card)] border p-3 ${r.id === selId ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)]' : 'border-[var(--color-border-soft)]'}`}>
                      <div className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1.5" aria-label={`Selecionar ${r.holder_name}`} checked={checked.has(r.id)} onChange={(e) => check(r, e.target.checked)} />
                        <button type="button" onClick={() => openRow(r)} className="min-w-0 flex-1 text-left">
                          <div className="break-words text-[15px] font-semibold leading-snug text-[var(--color-text-primary)]"><StatusDot color={memberDot(r).color} title={memberDot(r).label} /> {r.holder_name}</div>
                          <div className="text-xs text-[var(--color-text-muted)]">{r.titulo ? `Nº ${r.titulo}` : 'Sem nº'} · {r.plan_name ?? 'Sem plano'} · 1 + {r.dep_count} dep.</div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <Pill l={CONTRACT[r.contract_status]} />
                            <Pill l={FINANCIAL[r.financial_status]} />
                            <Pill l={ACCESS[r.access_status]} />
                          </div>
                          {r.next_due && <div className="mt-1.5 text-xs text-[var(--color-text-secondary)]">Próx. vencimento {fmtDate(r.next_due)}</div>}
                        </button>
                        <RowMenu row={r} onAction={(a) => onAction(r, a)} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          {rows !== null && !error && total > 0 && (
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-soft)] px-3 py-2.5 text-sm text-[var(--color-text-secondary)]">
              <span>Mostrando {from}–{to} de {total.toLocaleString('pt-BR')} sócio{total === 1 ? '' : 's'}</span>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5">Por página
                  <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="h-9 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-2 text-sm text-[var(--color-text-primary)]">
                    {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <nav className="flex items-center gap-1" aria-label="Páginas">
                  <Button size="icon" variant="ghost" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft /></Button>
                  {pageNums.map((n, i) => n === '…'
                    ? <span key={`e${i}`} className="px-1">…</span>
                    : <button key={n} type="button" onClick={() => setPage(n)} aria-current={n === page ? 'page' : undefined}
                        className={`hidden h-9 min-w-9 rounded-[var(--radius-control)] px-2 text-sm font-semibold @min-[520px]/soc:inline-block ${n === page ? 'bg-[var(--accent-fill)] text-white' : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]'}`}>{n + 1}</button>)}
                  <span className="px-1 @min-[520px]/soc:hidden">{page + 1}/{pages}</span>
                  <Button size="icon" variant="ghost" aria-label="Próxima página" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}><ChevronRight /></Button>
                </nav>
              </div>
            </footer>
          )}
        </section>

        {panelVisible && (
          <div className="hidden min-h-0 @min-[1280px]/soc:block">
            <div className="sticky top-0 max-h-[calc(100dvh-140px)]">
              <SidePanel row={sel!} onClose={() => togglePanel(false)} onAction={(a) => onAction(sel!, a)} />
            </div>
          </div>
        )}
      </div>

      {sheetRow && <SidePanel sheet row={rows?.find((r) => r.id === sheetRow.id) ?? sheetRow} onClose={() => setSheetRow(null)} onAction={(a) => onAction(sheetRow, a)} />}
      {filtersOpen && <FiltersDrawer value={filters} plans={plans} onClose={() => setFiltersOpen(false)} onApply={(f) => { setFilters(f); setFiltersOpen(false); }} />}
      {noteFor && <NoteDialog row={noteFor} onClose={() => setNoteFor(null)} />}
      {transfer && <TransferDialog member={transfer} onClose={() => setTransfer(null)} onDone={() => { setTransfer(null); setChecked(new Map()); reload(); }} />}
      {batch && <BatchContractDialog to={batch.to} list={batch.list} onClose={() => setBatch(null)} onDone={() => { setBatch(null); setChecked(new Map()); reload(); }} />}
    </div>
  );
}

function filterLabel(k: string, v: string, plans: Plan[]): string {
  switch (k) {
    case 'family': return v === 'sem_plano' ? 'Sem plano' : FAMILY[v as keyof typeof FAMILY] ?? v;
    case 'plan_id': return plans.find((p) => p.id === v)?.name ?? 'Plano';
    case 'contract': return `Contrato: ${CONTRACT[v as keyof typeof CONTRACT]?.label ?? v}`;
    case 'financial': return `Financeiro: ${FINANCIAL[v as keyof typeof FINANCIAL]?.label ?? v}`;
    case 'registration': return `Cadastro: ${REGISTRATION[v as keyof typeof REGISTRATION]?.label ?? v}`;
    case 'access': return `Acesso: ${ACCESS[v as keyof typeof ACCESS]?.label ?? v}`;
    case 'addendum': return `Aditivo: ${ADDENDUM[v as keyof typeof ADDENDUM]?.label ?? v}`;
    case 'origin': return `Origem: ${ORIGIN[v as keyof typeof ORIGIN] ?? v}`;
    case 'pocket': return `Pocket: ${v === 'sem' ? 'sem dado' : POCKET_STATUS[v] ?? v}`;
    case 'launched': return v === 'sim' ? 'Lançado no Pocket' : 'Não lançado no Pocket';
    case 'due_from': return `Venc. a partir de ${fmtDate(v)}`;
    case 'due_to': return `Venc. até ${fmtDate(v)}`;
    default: return v;
  }
}

// Mudar a situação do contrato de um ou vários sócios (Ações). Cada um passa pela função do banco com o motivo (fica no histórico);
// o banco recusa o que a regra não permite (ex.: transferir plano que não transfere) e a tela mostra quem falhou.
const NEEDS_REASON: ContractStatus[] = ['encerrado', 'rescindido', 'transferido'];
function BatchContractDialog({ to, list, onClose, onDone }: { to: ContractStatus; list: MemberRow[]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState<{ name: string; msg: string }[] | null>(null);
  const need = NEEDS_REASON.includes(to);
  const ok = !need || reason.trim().length >= 5;
  async function go() {
    setBusy(true);
    const bad: { name: string; msg: string }[] = [];
    for (const m of list) {
      const { error } = await getSupabase().rpc('soc_member_set_contract', { p_member: m.id, p_status: to, p_reason: reason.trim() || null });
      if (error) bad.push({ name: m.holder_name, msg: dbError(error.message) });
    }
    setBusy(false);
    const done = list.length - bad.length;
    if (done) toast.success(`${done} sócio(s): contrato ${CONTRACT[to].label.toLowerCase()}`);
    if (bad.length) setFails(bad); else onDone();
  }
  return (
    <Dialog open onClose={() => { if (!busy) (fails ? onDone() : onClose()); }} title={`Contrato: ${CONTRACT[to].label}`}>
      {fails ? (
        <>
          <p className="text-sm text-[var(--color-text-secondary)]">Estes não mudaram:</p>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto text-sm">{fails.map((f) => <li key={f.name}><b className="text-[var(--color-text-primary)]">{f.name}</b> — <span className="text-[var(--color-error)]">{f.msg}</span></li>)}</ul>
          <div className="mt-4 flex justify-end"><Button onClick={onDone}>Fechar</Button></div>
        </>
      ) : (
        <>
          <p className="text-sm text-[var(--color-text-secondary)]">
            {list.length === 1 ? <>Sócio: <b className="text-[var(--color-text-primary)]">{list[0].holder_name}</b></> : <><b className="text-[var(--color-text-primary)]">{list.length} sócios</b> marcados</>}.
            {' '}A mudança fica no histórico de cada um, com o motivo.
          </p>
          <label className={`${labelCls} mt-3`}>Motivo{need ? ' (obrigatório, mínimo 5 letras)' : ' (opcional)'}
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button variant={to === 'rescindido' || to === 'encerrado' ? 'destructive' : 'default'} disabled={!ok} loading={busy} onClick={() => void go()}>Confirmar</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
