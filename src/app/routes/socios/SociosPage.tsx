import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BadgeCheck, Layers, Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '../../providers/PermissionsProvider';
import { useOperators, operatorLabel } from '@/hooks/useOperators';
import MemberDetail from './MemberDetail';
import MemberFormDialog from './MemberFormDialog';
import PlansDialog from './PlansDialog';
import {
  MEMBER_COLS, MSTATUS, STATUS_ORDER, StatusBadge, boxCls, fmtCpf, onlyDigits, todayAcre,
  type Member, type MemberStatus, type Plan,
} from './sociosShared';

type Filter = 'todos' | MemberStatus | 'vencida';
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Sócios (29/11/2026): cadastro próprio de associados — lista à esquerda, ficha à direita (≥1000 px da área).
export default function SociosPage() {
  const perms = usePermission();
  const canManage = perms.can('socios.manage');
  const { allOperators } = useOperators();
  const nameOf = useCallback((uid: string | null) => operatorLabel(allOperators.find((o) => o.user_id === uid)) || 'alguém', [allOperators]);
  const [params, setParams] = useSearchParams();
  const selId = params.get('id');

  const [members, setMembers] = useState<Member[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [late, setLate] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>('todos');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Member | 'new' | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
  const [missing, setMissing] = useState(false);

  const loadPlans = useCallback(async () => {
    const { data } = await getSupabase().from('soc_plans').select('id, name, family, lote, people_max, price_cents, term_months, is_active').order('family').order('lote', { nullsFirst: true }).order('people_max', { nullsFirst: true });
    setPlans((data ?? []) as Plan[]);
  }, []);
  const load = useCallback(async () => {
    const sb = getSupabase();
    const all: Member[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('soc_members').select(MEMBER_COLS).order('holder_name').range(from, from + 999);
      if (error) {
        if (/soc_members|relation|schema cache/i.test(error.message)) setMissing(true);
        else toast.error('Não foi possível carregar os sócios', { description: error.message });
        setMembers([]);
        return;
      }
      all.push(...((data ?? []) as Member[]));
      if (!data || data.length < 1000) break;
    }
    setMembers(all);
    const { data: li } = await sb.from('soc_installments').select('member_id').eq('status', 'aberta').lt('due_date', todayAcre()).limit(10000);
    setLate(new Set(((li ?? []) as { member_id: string }[]).map((x) => x.member_id)));
  }, []);
  useEffect(() => { void load(); void loadPlans(); }, [load, loadPlans]);

  const planOf = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { todos: members?.length ?? 0, vencida: 0 };
    for (const m of members ?? []) { c[m.status] = (c[m.status] ?? 0) + 1; if (late.has(m.id)) c.vencida += 1; }
    return c;
  }, [members, late]);
  const rows = useMemo(() => {
    const t = norm(q.trim());
    const dq = onlyDigits(q);
    return (members ?? []).filter((m) => {
      if (filter === 'vencida' ? !late.has(m.id) : filter !== 'todos' && m.status !== filter) return false;
      if (!t) return true;
      return norm(m.holder_name).includes(t) || (m.titulo ?? '').toLowerCase().includes(t)
        || (dq.length >= 3 && (m.holder_cpf.includes(dq) || (m.holder_phone ?? '').includes(dq)));
    });
  }, [members, filter, q, late]);
  const sel = members?.find((m) => m.id === selId) ?? null;
  const select = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('id', id); else n.delete('id'); return n; }, { replace: true });
  const upsert = (m: Member) => setMembers((prev) => {
    const list = prev ?? [];
    return list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [m, ...list];
  });

  if (missing) {
    return (
      <div className={`${boxCls} m-auto max-w-lg p-6 text-center`}>
        <BadgeCheck className="mx-auto mb-2 h-8 w-8 text-[var(--accent-primary)]" />
        <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">Módulo Sócios ainda não instalado</h1>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">Falta rodar a atualização do banco (socios) na VPS.</p>
      </div>
    );
  }

  const chips: { key: Filter; label: string; dot?: string }[] = [
    { key: 'todos', label: 'Todos' },
    ...STATUS_ORDER.map((s) => ({ key: s as Filter, label: MSTATUS[s].label, dot: MSTATUS[s].dot })),
    { key: 'vencida', label: 'Parcela vencida', dot: '#F97316' },
  ];

  const list = (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button key={c.key} type="button" onClick={() => setFilter(c.key)}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${filter === c.key ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] text-[var(--color-text-primary)]' : 'border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]'}`}>
            {c.dot && <span className="h-2 w-2 rounded-full" style={{ background: c.dot }} aria-hidden />}{c.label}
            <span className="opacity-70">{counts[c.key] ?? 0}</span>
          </button>
        ))}
      </div>
      <label className="relative block">
        <span className="sr-only">Buscar sócio</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, CPF, nº do título ou celular"
          className="h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] pl-9 pr-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none" />
      </label>
      <div className={`${boxCls} min-h-[260px] flex-1 overflow-y-auto`}>
        {members === null ? <div className="flex items-center gap-2 p-4 text-sm text-[var(--color-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>
          : rows.length === 0 ? <div className="p-6 text-center text-sm text-[var(--color-text-muted)]">{members.length === 0 ? 'Nenhum sócio cadastrado ainda. Use “Novo sócio” ou o botão “Criar sócio” num recadastramento conferido.' : 'Nenhum sócio neste filtro.'}</div>
          : (
            <ul>
              {rows.map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => select(m.id)}
                    className={`flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--color-surface-hover)] ${m.id === selId ? 'bg-[var(--color-accent-subtle)]' : ''}`}>
                    <span className="w-14 shrink-0 truncate text-xs text-[var(--color-text-muted)]">{m.titulo ?? '—'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[var(--color-text-primary)]">{m.holder_name}</span>
                      <span className="block truncate text-xs text-[var(--color-text-muted)]">{fmtCpf(m.holder_cpf)} · {m.plan_id ? planOf.get(m.plan_id)?.name ?? '' : 'sem plano'}</span>
                    </span>
                    {late.has(m.id) && <span className="h-2 w-2 shrink-0 rounded-full bg-[#F97316]" title="Parcela vencida" aria-label="Parcela vencida" />}
                    <StatusBadge status={m.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className="text-xs text-[var(--color-text-muted)]">{rows.length} de {members?.length ?? 0} sócio(s)</div>
    </div>
  );

  return (
    <div className="@container/soc flex h-full min-h-0 flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--color-text-primary)]"><BadgeCheck className="h-5 w-5 text-[var(--accent-primary)]" /> Sócios</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">Titulares, dependentes, plano e parcelas. Roda em paralelo com o Pocket.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setPlansOpen(true)}><Layers className="h-4 w-4" /> Planos</Button>
          {canManage && <Button onClick={() => setForm('new')}><Plus className="h-4 w-4" /> Novo sócio</Button>}
        </div>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 @min-[1000px]/soc:grid-cols-[minmax(340px,420px)_minmax(0,1fr)]">
        <div className={`min-h-0 ${sel ? 'hidden @min-[1000px]/soc:flex' : 'flex'} flex-col`}>{list}</div>
        <div className={`min-h-0 overflow-y-auto ${sel ? 'block' : 'hidden @min-[1000px]/soc:block'}`}>
          {sel ? (
            <MemberDetail key={sel.id} member={sel} plan={sel.plan_id ? planOf.get(sel.plan_id) ?? null : null} canManage={canManage} nameOf={nameOf}
              onBack={() => select(null)} onEdit={() => setForm(sel)} onChanged={(m) => { upsert(m); void load(); }} />
          ) : (
            <div className={`${boxCls} flex h-full min-h-[260px] items-center justify-center p-6 text-sm text-[var(--color-text-muted)]`}>Escolha um sócio na lista.</div>
          )}
        </div>
      </div>

      {form && <MemberFormDialog member={form === 'new' ? null : form} plans={plans} onClose={() => setForm(null)}
        onSaved={(m) => { setForm(null); upsert(m); select(m.id); }} />}
      {plansOpen && <PlansDialog plans={plans} canManage={canManage} onClose={() => setPlansOpen(false)} onChanged={() => void loadPlans()} />}
    </div>
  );
}
