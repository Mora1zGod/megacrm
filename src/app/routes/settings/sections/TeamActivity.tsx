// Configurações → Equipe e acessos → Atividades da equipe (04/12/2026, pedido do Gabriel: "ver tudo que cada um está fazendo, cada login,
// o IP"). Linha do tempo única do banco (activity_feed: telas e cliques do ActivityTracker + logins/saídas com IP e aparelho + financeiro,
// sócios, recadastramento, PDV, site, login com código e acesso por rede) e resumo por pessoa (activity_summary). Só com audit.view.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Download, Globe, Loader2, LogIn, MousePointerClick, MonitorSmartphone, Search, ShoppingCart, UserRound, Users, Wallet, FileCheck2, ShieldAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/Avatar';
import { getSupabase } from '@/lib/supabase';
import { useOperators, operatorLabel, type Operator } from '@/hooks/useOperators';
import { exportExcel } from '@/lib/table-export';

type Row = { at: string; user_id: string | null; source: string; action: string; detail: string | null; path: string | null; ip: string | null };
type Sum = { user_id: string; telas: number; cliques: number; acoes: number; primeira: string; ultima: string };

const SOURCES: Array<{ v: string; t: string; icon: typeof Globe }> = [
  { v: '', t: 'Tudo', icon: Globe },
  { v: 'login', t: 'Entradas e logins', icon: LogIn },
  { v: 'tela', t: 'Telas abertas', icon: MonitorSmartphone },
  { v: 'clique', t: 'Cliques', icon: MousePointerClick },
  { v: 'acesso', t: 'Usuários e acessos', icon: Users },
  { v: 'financeiro', t: 'Financeiro e compras', icon: Wallet },
  { v: 'socios', t: 'Sócios e planos', icon: UserRound },
  { v: 'recad', t: 'Recadastramento', icon: FileCheck2 },
  { v: 'pdv', t: 'PDV', icon: ShoppingCart },
  { v: 'site', t: 'Site', icon: Globe },
];
const ICON: Record<string, typeof Globe> = Object.fromEntries(SOURCES.filter((s) => s.v).map((s) => [s.v, s.icon]));
const PERIODS = [{ v: 'hoje', t: 'Hoje' }, { v: 'ontem', t: 'Ontem' }, { v: '7d', t: '7 dias' }, { v: '30d', t: '30 dias' }, { v: 'dia', t: 'Escolher dia' }] as const;
type Period = (typeof PERIODS)[number]['v'];
const PAGE = 100;

// início do dia no Acre (UTC-5), em ISO
function acreDay(offsetDays: number, base?: string) {
  const d = base ? new Date(`${base}T00:00:00-05:00`) : new Date(new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00-05:00');
  return new Date(d.getTime() + offsetDays * 86400_000);
}
function range(p: Period, day: string): [Date, Date] {
  if (p === 'hoje') return [acreDay(0), acreDay(1)];
  if (p === 'ontem') return [acreDay(-1), acreDay(0)];
  if (p === '7d') return [acreDay(-6), acreDay(1)];
  if (p === '30d') return [acreDay(-29), acreDay(1)];
  return [acreDay(0, day), acreDay(1, day)];
}
const hhmm = (s: string) => new Date(s).toLocaleTimeString('pt-BR', { timeZone: 'America/Rio_Branco', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dayLabel = (s: string) => new Date(s).toLocaleDateString('pt-BR', { timeZone: 'America/Rio_Branco', weekday: 'long', day: '2-digit', month: '2-digit' });
const dayKey = (s: string) => new Date(new Date(s).getTime() - 5 * 3600_000).toISOString().slice(0, 10);

export function TeamActivity() {
  const { allOperators } = useOperators();
  const ops = useMemo(() => new Map(allOperators.map((o) => [o.user_id, o])), [allOperators]);
  const [period, setPeriod] = useState<Period>('hoje');
  const [day, setDay] = useState(() => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10));
  const [person, setPerson] = useState('');
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [qLive, setQLive] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [sum, setSum] = useState<Sum[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(qLive.trim()), 350); return () => clearTimeout(t); }, [qLive]);

  const load = useCallback(async (offset = 0) => {
    const [from, to] = range(period, day);
    setLoading(true); setErr('');
    const db = getSupabase();
    const [f, s] = await Promise.all([
      db.rpc('activity_feed', { p_from: from.toISOString(), p_to: to.toISOString(), p_user: person || null, p_source: source || null, p_q: q || null, p_limit: PAGE, p_offset: offset }),
      offset ? Promise.resolve({ data: null, error: null }) : db.rpc('activity_summary', { p_from: from.toISOString(), p_to: to.toISOString() }),
    ]);
    setLoading(false);
    if (f.error) { setErr(/activity_feed|schema cache|function/i.test(f.error.message) ? 'O banco ainda não tem a Central de atividades.' : f.error.message); return; }
    const list = (f.data ?? []) as Row[];
    setRows((r) => (offset ? [...r, ...list] : list));
    setMore(list.length === PAGE);
    if (!offset && s.data) setSum(s.data as Sum[]);
  }, [period, day, person, source, q]);
  useEffect(() => { void load(0); }, [load]);

  const name = (id: string | null) => (id ? operatorLabel(ops.get(id)) || 'Pessoa removida' : 'Sistema / associado');
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) { const k = dayKey(r.at); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()];
  }, [rows]);
  const totals = useMemo(() => ({
    pessoas: sum.length, telas: sum.reduce((a, s) => a + Number(s.telas), 0), cliques: sum.reduce((a, s) => a + Number(s.cliques), 0), acoes: sum.reduce((a, s) => a + Number(s.acoes), 0),
  }), [sum]);
  const exportRows = () => void exportExcel(`atividades-equipe-${day}`, 'Atividades', ['Data e hora', 'Pessoa', 'Tipo', 'O que fez', 'Detalhe', 'Tela', 'IP'],
    rows.map((r) => [new Date(r.at).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco' }), name(r.user_id), SOURCES.find((s) => s.v === r.source)?.t ?? r.source, r.action, r.detail ?? '', r.path ?? '', r.ip ?? '']));
  const card = 'rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]';
  const sel = 'h-9 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-bg-primary)] px-2 text-sm';

  return (
    <div className="grid min-w-0 gap-4">
      {/* filtros */}
      <section className={`${card} flex flex-wrap items-end gap-3 p-4`}>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Período">
          {PERIODS.map((p) => (
            <button key={p.v} type="button" onClick={() => setPeriod(p.v)} aria-pressed={period === p.v}
              className={`h-9 rounded-full px-3 text-sm font-semibold ${period === p.v ? 'bg-[var(--accent-fill)] text-white' : 'border border-[var(--color-border-card)] hover:bg-[var(--color-surface-hover)]'}`}>{p.t}</button>
          ))}
          {period === 'dia' && <label className="flex items-center gap-1 text-sm"><CalendarDays className="h-4 w-4" /><input type="date" aria-label="Dia" value={day} onChange={(e) => setDay(e.target.value)} className={sel} /></label>}
        </div>
        <label className="grid gap-1 text-xs">Pessoa
          <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${sel} min-w-44`}>
            <option value="">Toda a equipe</option>
            {[...allOperators].sort((a, b) => operatorLabel(a).localeCompare(operatorLabel(b))).map((o) => <option key={o.user_id} value={o.user_id}>{operatorLabel(o)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs">Tipo
          <select value={source} onChange={(e) => setSource(e.target.value)} className={`${sel} min-w-44`}>
            {SOURCES.map((s) => <option key={s.v} value={s.v}>{s.t}</option>)}
          </select>
        </label>
        <label className="grid min-w-48 flex-1 gap-1 text-xs">Buscar
          <span className="relative"><Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-[var(--color-text-muted)]" />
            <input value={qLive} onChange={(e) => setQLive(e.target.value)} placeholder="Botão, tela, nome do sócio, nº da venda…" className={`${sel} w-full pl-8`} /></span>
        </label>
        <Button variant="outline" onClick={exportRows} disabled={!rows.length}><Download className="h-4 w-4" />Exportar</Button>
      </section>

      {err ? <p className="rounded-lg bg-[var(--color-surface-hover)] p-4 text-sm">{err}</p> : (
        <div className="grid min-w-0 gap-4 @container lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* resumo por pessoa */}
          <aside className={`${card} h-fit p-3`}>
            <div className="mb-2 grid grid-cols-2 gap-2 text-center text-xs">
              {[['Pessoas', totals.pessoas], ['Telas', totals.telas], ['Cliques', totals.cliques], ['Ações', totals.acoes]].map(([t, v]) => (
                <div key={t} className="rounded-lg bg-[var(--color-surface-hover)] px-2 py-2"><p className="text-lg font-bold tabular-nums">{v}</p><p className="text-[var(--color-text-secondary)]">{t}</p></div>
              ))}
            </div>
            {person && <button type="button" onClick={() => setPerson('')} className="mb-2 flex w-full items-center justify-center gap-1 rounded-lg border border-[var(--color-border-card)] py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-hover)]"><X className="h-3.5 w-3.5" />Ver toda a equipe</button>}
            <ul className="grid gap-1">
              {sum.length === 0 && !loading && <li className="p-3 text-center text-sm text-[var(--color-text-muted)]">Ninguém usou o CRM no período.</li>}
              {sum.map((s) => {
                const o: Operator | undefined = ops.get(s.user_id);
                return (
                  <li key={s.user_id}>
                    <button type="button" onClick={() => setPerson(person === s.user_id ? '' : s.user_id)} aria-pressed={person === s.user_id}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left ${person === s.user_id ? 'bg-[var(--color-accent-subtle)]' : 'hover:bg-[var(--color-surface-hover)]'}`}>
                      <Avatar src={o?.avatar_url} name={name(s.user_id)} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{name(s.user_id)}</span>
                        <span className="block text-xs text-[var(--color-text-muted)]">{hhmm(s.primeira).slice(0, 5)}–{hhmm(s.ultima).slice(0, 5)} · {s.telas} telas · {s.cliques} cliques · {s.acoes} ações</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* linha do tempo */}
          <section className={`${card} min-w-0 p-0`}>
            {loading && rows.length === 0 ? <div className="grid place-items-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>
              : rows.length === 0 ? <p className="p-10 text-center text-sm text-[var(--color-text-muted)]">Nada encontrado com esses filtros.</p>
              : groups.map(([k, list]) => (
                <div key={k}>
                  <p className="sticky top-0 z-10 border-b border-[var(--color-border-card)] bg-[var(--color-surface)] px-4 py-2 text-xs font-bold uppercase tracking-wide text-[var(--color-text-secondary)]">{dayLabel(list[0].at)}</p>
                  <ul className="divide-y divide-[var(--color-border-card)]">
                    {list.map((r, i) => {
                      const Icon = ICON[r.source] ?? Globe;
                      const alert = /FORA DA REDE|DESLIGOU|Errou|Cancelou/i.test(r.action);
                      return (
                        <li key={`${r.at}-${i}`} className="flex min-w-0 items-start gap-3 px-4 py-2.5 text-sm">
                          <span className="w-16 shrink-0 pt-0.5 font-mono text-xs tabular-nums text-[var(--color-text-muted)]">{hhmm(r.at)}</span>
                          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${alert ? 'bg-[rgba(239,68,68,0.14)] text-[var(--color-error)]' : 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]'}`}>
                            {alert ? <ShieldAlert className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="break-words"><b>{name(r.user_id)}</b> · {r.action}{r.detail ? <span className="text-[var(--color-text-secondary)]"> — {r.detail}</span> : null}</p>
                            {(r.path || r.ip) && <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[var(--color-text-muted)]">
                              {r.path && <span className="break-all">tela {r.path}</span>}{r.ip && <span className="font-mono">IP {r.ip}</span>}</p>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            {more && <div className="border-t border-[var(--color-border-card)] p-3 text-center"><Button variant="outline" loading={loading} onClick={() => void load(rows.length)}>Carregar mais</Button></div>}
          </section>
        </div>
      )}
    </div>
  );
}
