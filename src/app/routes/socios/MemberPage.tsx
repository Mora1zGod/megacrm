import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '../../providers/PermissionsProvider';
import { useOperators, operatorLabel } from '@/hooks/useOperators';
import MemberDetail from './MemberDetail';
import MemberFormDialog from './MemberFormDialog';
import { MEMBER_COLS, boxCls, dbError, type Member, type Plan } from './sociosShared';

// /socios/:id — ficha do sócio. ?aba=dependentes|parcelas|historico rola até a seção.
// (A tela 3 do PROMPT MESTRE troca esta ficha pelo cadastro com abas; a rota fica a mesma.)
export default function MemberPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const aba = params.get('aba');
  const navigate = useNavigate();
  const canManage = usePermission().can('socios.manage');
  const { allOperators } = useOperators();
  const nameOf = useCallback((uid: string | null) => operatorLabel(allOperators.find((o) => o.user_id === uid)) || 'alguém', [allOperators]);
  const [member, setMember] = useState<Member | null | undefined>(undefined);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const sb = getSupabase();
    const [{ data, error: e }, { data: p }] = await Promise.all([
      sb.from('soc_members').select(MEMBER_COLS).eq('id', id).maybeSingle(),
      sb.from('soc_plans').select('id, name, family, lote, people_max, price_cents, term_months, is_active').order('family').order('lote', { nullsFirst: true }),
    ]);
    if (e) { setError(dbError(e.message)); return; }
    setMember((data as Member | null) ?? null);
    setPlans((p ?? []) as Plan[]);
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!member || !aba) return;
    const t = setTimeout(() => document.getElementById(`soc-${aba}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250);
    return () => clearTimeout(t);
  }, [member, aba]);

  const crumb = (
    <nav className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]" aria-label="Caminho">
      <Link to="/socios" className="hover:text-[var(--color-text-primary)] hover:underline">Sócios</Link>
      <ChevronRight className="h-3.5 w-3.5" />
      <span className="truncate text-[var(--color-text-secondary)]">{member?.holder_name ?? 'Sócio'}</span>
    </nav>
  );

  if (error) {
    return (
      <div className={`${boxCls} m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center`}>
        <AlertTriangle className="h-7 w-7 text-[var(--color-error)]" />
        <div className="text-sm text-[var(--color-text-primary)]">Não foi possível abrir o sócio.</div>
        <div className="text-xs text-[var(--color-text-muted)]">{error}</div>
        <Button variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Tentar de novo</Button>
      </div>
    );
  }
  if (member === undefined) return <div className="flex items-center gap-2 p-6 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>;
  if (member === null) {
    return (
      <div className={`${boxCls} m-auto max-w-md p-6 text-center text-sm text-[var(--color-text-secondary)]`}>
        Sócio não encontrado (ou sem permissão). <Link to="/socios" className="font-semibold text-[var(--accent-primary)] underline">Voltar à lista</Link>
      </div>
    );
  }
  return (
    <div className="@container/soc mx-auto flex w-full max-w-[1200px] flex-col gap-3">
      {crumb}
      <MemberDetail member={member} plan={member.plan_id ? plans.find((p) => p.id === member.plan_id) ?? null : null} canManage={canManage}
        nameOf={nameOf} onBack={() => navigate('/socios')} onEdit={() => setEdit(true)} onChanged={(m) => setMember(m)} />
      {edit && <MemberFormDialog member={member} plans={plans} onClose={() => setEdit(false)} onSaved={(m) => { setEdit(false); setMember(m); }} />}
    </div>
  );
}
