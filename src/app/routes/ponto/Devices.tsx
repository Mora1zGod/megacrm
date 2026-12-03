// Configurações → Comunicação e integrações → Aparelhos Control iD (03/12/2026, tela nova no modelo enviado pelo Gabriel).
// Indicadores do topo, filtros e uma linha por aparelho (ponto, catraca de sócios, estacionamento) que abre o detalhe:
// resumo, "Enviar sócios", reenviar, ajustar hora, testar conexão, logs recentes e informações/configuração (endereço Push,
// PowerShell, mensagens da tela). Tudo vem do banco: nada de número inventado — o que o aparelho não tem fica "—".
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDown, ArrowRight, ArrowUp, Camera, Car, CheckCircle2, ChevronDown, ChevronRight, Clock, Copy, DoorOpen, Fingerprint, Hash, Loader2, LogIn,
  MapPin, MonitorSmartphone, Plus, Power, RefreshCw, ScanFace, Search, Settings2, UserMinus, Users, Wifi, WifiOff, XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getSupabase } from '@/lib/supabase';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { fmtDateTime, friendlyError } from '../finance/data';
import { CompanySelect, Field, inputCls } from '../finance/ui';
import {
  CMD_LABEL, EVENT_LABEL, dayStartIso, fmtInTz, isGate, isPark, pushUrl, todayIn, usePontoLookups,
  type Device, type DeviceCmd, type PontoLookups,
} from './data';

const TZ = 'America/Rio_Branco';
const OFFLINE_MS = 3 * 60_000;

// ============================================================================ dados por aparelho
interface Stat { users?: number; photos?: number; queue?: number; want?: number; onDevice?: number; paidToday?: number; usedToday?: number }
type Health = 'ok' | 'warn' | 'off' | 'disabled' | 'new';
const KIND_LABEL = (d: Device) => (isGate(d) ? 'Catraca' : isPark(d) ? 'Estacionamento' : 'Relógio de ponto');
const n = (v: number | undefined) => (v === undefined ? '—' : v.toLocaleString('pt-BR'));
const ago = (iso: string | null | undefined) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h} h ${m % 60} min` : `há ${Math.floor(h / 24)} dia(s)`;
};

function useDevicesData(devices: Device[]) {
  const [cmds, setCmds] = useState<DeviceCmd[]>([]);
  const [entries, setEntries] = useState<{ today: Record<string, number>; yesterday: number }>({ today: {}, yesterday: 0 });
  const [stats, setStats] = useState<Record<string, Stat>>({});
  const load = useCallback(async () => {
    const sb = getSupabase();
    const today = todayIn(TZ);
    const t0 = dayStartIso(today, TZ);
    const y0 = new Date(Date.parse(t0) - 86400_000).toISOString();
    const [c, lt, ly] = await Promise.all([
      sb.from('ponto_device_cmds').select('id, device_id, kind, employee_id, status, error, created_at, done_at').neq('kind', 'load_logs').order('id', { ascending: false }).limit(400),
      sb.from('ponto_device_logs').select('device_id').eq('event', 7).gte('marked_at', t0).limit(20000),
      sb.from('ponto_device_logs').select('id', { count: 'exact', head: true }).eq('event', 7).gte('marked_at', y0).lt('marked_at', t0),
    ]);
    setCmds((c.data ?? []) as DeviceCmd[]);
    const per: Record<string, number> = {};
    for (const r of (lt.data ?? []) as { device_id: string }[]) per[r.device_id] = (per[r.device_id] ?? 0) + 1;
    setEntries({ today: per, yesterday: ly.count ?? 0 });
    const out: Record<string, Stat> = {};
    await Promise.all(devices.filter((d) => isGate(d) || isPark(d)).map(async (d) => {
      if (isGate(d)) {
        const { data } = await sb.rpc('soc_gate_status', { p_device: d.id });
        const s = data as { users: number; photos: number; queue: number; want: number } | null;
        if (s) out[d.id] = { users: s.users, photos: s.photos, queue: s.queue, want: s.want };
      } else {
        const { data } = await sb.rpc('park_gate_status', { p_device: d.id });
        const s = data as { on_device: number; paid_today: number; used_today: number } | null;
        if (s) out[d.id] = { onDevice: s.on_device, paidToday: s.paid_today, usedToday: s.used_today };
      }
    }));
    setStats(out);
  }, [devices]);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 20_000); return () => clearInterval(t); }, [load]);
  return { cmds, entries, stats, reload: load };
}

function health(d: Device, cmds: DeviceCmd[]): Health {
  if (!d.is_active) return 'disabled';
  if (!d.last_seen_at) return 'new';
  if (Date.now() - Date.parse(d.last_seen_at) > OFFLINE_MS) return 'off';
  const recentErr = cmds.some((c) => c.status === 'error' && Date.now() - Date.parse(c.done_at ?? c.created_at) < 6 * 3600_000);
  const stuck = cmds.some((c) => (c.status === 'pending' || c.status === 'sent') && Date.now() - Date.parse(c.created_at) > 10 * 60_000);
  return recentErr || stuck ? 'warn' : 'ok';
}
const H: Record<Health, { label: string; dot: string; chip: string }> = {
  ok: { label: 'Ativo', dot: 'bg-[var(--color-success)]', chip: 'bg-[rgba(34,197,94,0.14)] text-[#15803d] [[data-theme=dark]_&]:text-[#4ade80]' },
  warn: { label: 'Atenção', dot: 'bg-[#f59e0b]', chip: 'bg-[rgba(245,158,11,0.16)] text-[#b45309] [[data-theme=dark]_&]:text-[#fbbf24]' },
  off: { label: 'Offline', dot: 'bg-[var(--color-error)]', chip: 'bg-[rgba(239,68,68,0.12)] text-[#b91c1c] [[data-theme=dark]_&]:text-[#f87171]' },
  disabled: { label: 'Desativado', dot: 'bg-[var(--color-text-muted)]', chip: 'bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]' },
  new: { label: 'Aguardando 1ª conexão', dot: 'bg-[var(--accent-primary)]', chip: 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' },
};
const Chip = ({ h }: { h: Health }) => <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold', H[h].chip)}>{H[h].label}</span>;

// ============================================================================ tela
export function DevicesSettings() {
  const lookups = usePontoLookups();
  if (lookups.missing) return <p className="text-sm text-[var(--color-text-secondary)]">O módulo de aparelhos ainda não foi instalado no banco.</p>;
  return (
    <div className="space-y-4">
      {lookups.error && <p className="text-sm text-[var(--color-error)]">{lookups.error}</p>}
      <DevicesBoard lookups={lookups} />
    </div>
  );
}

type SortKey = 'name' | 'seen' | 'entries';
function DevicesBoard({ lookups }: { lookups: PontoLookups }) {
  const { devices, companies } = lookups;
  const { cmds, entries, stats, reload } = useDevicesData(devices);
  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState<'' | Health>('');
  const [fCompany, setFCompany] = useState('');
  const [fKind, setFKind] = useState<'' | 'catraca' | 'ponto' | 'estacionamento'>('');
  const [sort, setSort] = useState<SortKey>('name');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(t); }, []); // "há X min" anda sozinho
  const byDev = useMemo(() => {
    const m = new Map<string, DeviceCmd[]>();
    for (const c of cmds) { const a = m.get(c.device_id) ?? []; a.push(c); m.set(c.device_id, a); }
    return m;
  }, [cmds]);
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  const rows = devices.map((d) => ({ d, h: health(d, byDev.get(d.id) ?? []), e: entries.today[d.id] ?? 0 }));
  const shown = rows
    .filter(({ d, h }) => (!fStatus || h === fStatus) && (!fCompany || d.company_id === fCompany) && (!fKind || (d.purpose ?? 'ponto') === fKind)
      && (!q || `${d.name} ${d.device_serial ?? ''} ${d.id}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (sort === 'name' ? a.d.name.localeCompare(b.d.name) : sort === 'entries' ? b.e - a.e
      : (Date.parse(b.d.last_seen_at ?? '0') || 0) - (Date.parse(a.d.last_seen_at ?? '0') || 0)));
  const activeN = rows.filter((r) => r.d.is_active).length;
  const offN = rows.filter((r) => r.h === 'off').length;
  const pendDevs = new Set(cmds.filter((c) => c.status === 'pending' || c.status === 'sent').map((c) => c.device_id)).size;
  const todayTotal = Object.values(entries.today).reduce((a, b) => a + b, 0);
  const diffPct = entries.yesterday ? Math.round(((todayTotal - entries.yesterday) / entries.yesterday) * 100) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi icon={<MonitorSmartphone className="h-5 w-5" />} tone="blue" label="Aparelhos ativos" value={activeN} sub={`de ${rows.length} aparelho${rows.length === 1 ? '' : 's'}`}
          badge={rows.length ? `${Math.round((activeN / rows.length) * 100)}%` : undefined} />
        <Kpi icon={<WifiOff className="h-5 w-5" />} tone="red" label="Offline" value={offN} sub={offN ? `${offN} sem contato há +3 min` : 'todos respondendo'} />
        <Kpi icon={<RefreshCw className="h-5 w-5" />} tone="blue" label="Sincronização pendente" value={pendDevs} sub={pendDevs ? 'aguardando envio de dados' : 'fila vazia'} />
        <Kpi icon={<Users className="h-5 w-5" />} tone="blue" label="Entradas hoje" value={todayTotal}
          sub={`vs. ${entries.yesterday} ontem`} badge={diffPct === null ? undefined : `${diffPct >= 0 ? '+' : ''}${diffPct}%`} badgeUp={diffPct !== null && diffPct >= 0} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar aparelho por nome, ID ou serial…" className={cn(inputCls, 'pl-9')} />
        </div>
        <select aria-label="Status" value={fStatus} onChange={(e) => setFStatus(e.target.value as Health | '')} className={cn(inputCls, 'w-auto')}>
          <option value="">Status: Todos</option>{(['ok', 'warn', 'off', 'new', 'disabled'] as Health[]).map((h) => <option key={h} value={h}>{H[h].label}</option>)}
        </select>
        <select aria-label="Local / Unidade" value={fCompany} onChange={(e) => setFCompany(e.target.value)} className={cn(inputCls, 'w-auto')}>
          <option value="">Local / Unidade: Todos</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Tipo" value={fKind} onChange={(e) => setFKind(e.target.value as typeof fKind)} className={cn(inputCls, 'w-auto')}>
          <option value="">Tipo: Todos</option><option value="catraca">Catracas</option><option value="ponto">Relógios de ponto</option><option value="estacionamento">Estacionamento</option>
        </select>
        <select aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={cn(inputCls, 'w-auto')}>
          <option value="name">Ordenar: Nome (A–Z)</option><option value="seen">Ordenar: Última consulta</option><option value="entries">Ordenar: Entradas hoje</option>
        </select>
        <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Novo aparelho</Button>
      </div>

      <div className="@container overflow-x-auto rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)]">
        <div className="min-w-[780px]">
          <div className="grid grid-cols-[minmax(170px,1.5fr)_minmax(110px,1fr)_minmax(120px,1fr)_76px_52px_64px_auto] @[1180px]:grid-cols-[minmax(200px,1.5fr)_minmax(120px,1fr)_minmax(140px,1fr)_minmax(130px,1fr)_96px_64px_80px_auto] items-center gap-3 border-b border-[var(--color-border-card)] px-4 py-2.5 text-xs font-semibold text-[var(--color-text-secondary)]">
            <span className="pl-8">Aparelho</span><span>Tipo / Local</span><span className="hidden @[1180px]:block">ID / Serial</span><span>Última consulta</span>
            <span className="text-right">Sócios</span><span className="text-right">Fotos</span><span className="text-right">Entradas</span><span className="pr-1 text-center">Ações</span>
          </div>
          {shown.map(({ d, h, e }) => (
            <DeviceRow key={d.id} d={d} h={h} entriesToday={e} stat={stats[d.id]} cmds={byDev.get(d.id) ?? []} company={coName(d.company_id)}
              open={open === d.id} onToggle={() => setOpen((x) => (x === d.id ? null : d.id))} lookups={lookups} reload={() => { void lookups.reload(); void reload(); }} />
          ))}
          {!shown.length && <p className="p-8 text-center text-sm text-[var(--color-text-muted)]">{lookups.loading ? 'Carregando…' : devices.length ? 'Nenhum aparelho com esses filtros.' : 'Nenhum aparelho cadastrado.'}</p>}
        </div>
      </div>
      {adding && <DeviceDialog lookups={lookups} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Kpi({ icon, tone, label, value, sub, badge, badgeUp = true }: { icon: React.ReactNode; tone: 'blue' | 'red'; label: string; value: number; sub: string; badge?: string; badgeUp?: boolean }) {
  return (
    <div className="flex items-start gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4">
      <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl', tone === 'red' ? 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]' : 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]')}>{icon}</span>
      <div className="min-w-0">
        <p className="text-sm text-[var(--color-text-secondary)]">{label}</p>
        <p className="flex items-center gap-2 text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">{value}
          {badge && <span className={cn('inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold', badgeUp ? 'bg-[rgba(34,197,94,0.14)] text-[#15803d] [[data-theme=dark]_&]:text-[#4ade80]' : 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]')}>{badgeUp ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}{badge}</span>}</p>
        <p className="truncate text-xs text-[var(--color-text-muted)]">{sub}</p>
      </div>
    </div>
  );
}

function DeviceRow({ d, h, entriesToday, stat, cmds, company, open, onToggle, lookups, reload }: {
  d: Device; h: Health; entriesToday: number; stat?: Stat; cmds: DeviceCmd[]; company: string; open: boolean; onToggle: () => void; lookups: PontoLookups; reload: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'logs' | 'info'>('logs');
  const gate = isGate(d), park = isPark(d);
  const sb = getSupabase();
  const sync = async () => {
    setBusy('sync');
    const fn = gate ? 'soc_gate_resync' : park ? 'park_gate_resync' : 'ponto_device_resync';
    const { error } = await sb.rpc(fn, { p_device: d.id });
    setBusy(null);
    if (error) return toast.error('Não foi possível', { description: friendlyError(error) });
    toast.success(gate ? 'Vai mandar todos os sócios de novo na próxima consulta.' : park ? 'Vai mandar os tickets de hoje de novo.' : 'Funcionários na fila para o aparelho.');
    reload();
  };
  const setTime = async () => {
    setBusy('time');
    const { error } = await sb.rpc('ponto_device_set_time', { p_device: d.id });
    setBusy(null);
    if (error) return toast.error('Não foi possível', { description: friendlyError(error) });
    toast.success('Hora vai ser acertada na próxima consulta.');
  };
  // teste de verdade: espera o aparelho consultar o CRM de novo (catraca/estacionamento ~3 s, ponto ~30 s)
  const test = async () => {
    setBusy('test');
    const before = d.last_seen_at ? Date.parse(d.last_seen_at) : 0;
    const limit = Date.now() + (gate || park ? 15_000 : 45_000);
    while (Date.now() < limit) {
      await new Promise((r) => setTimeout(r, 2500));
      const { data } = await sb.from('ponto_devices').select('last_seen_at').eq('id', d.id).maybeSingle();
      const seen = (data as { last_seen_at: string | null } | null)?.last_seen_at;
      if (seen && Date.parse(seen) > before) { setBusy(null); toast.success(`Conexão OK — o aparelho consultou o CRM às ${fmtInTz(seen, TZ)}.`); reload(); return; }
    }
    setBusy(null);
    toast.error('O aparelho não consultou o CRM nesse tempo. Confira energia, rede e o endereço Push (Informações e configuração).');
  };
  const toggleSync = async (on: boolean) => {
    setBusy('toggle');
    const { error } = await sb.from('ponto_devices').update({ gate_sync: on }).eq('id', d.id);
    setBusy(null);
    if (error) return toast.error('Não foi possível salvar', { description: friendlyError(error) });
    toast.success(on ? (gate ? 'Ligado: os sócios vão para a catraca nas próximas consultas.' : 'Ligado: os tickets pagos de hoje vão para o aparelho.') : 'Desligado: o CRM para de mexer neste aparelho.');
    reload();
  };
  const toggleActive = async () => {
    if (d.is_active && !window.confirm(`Desativar "${d.name}"? O CRM para de responder a este aparelho.`)) return;
    const { error } = await sb.from('ponto_devices').update({ is_active: !d.is_active }).eq('id', d.id);
    if (error) return toast.error('Não foi possível salvar', { description: friendlyError(error) });
    reload();
  };
  const seenColor = h === 'off' ? 'text-[var(--color-error)]' : h === 'warn' ? 'text-[#b45309] [[data-theme=dark]_&]:text-[#fbbf24]' : 'text-[var(--color-success)]';
  const sent = gate ? stat?.users : park ? stat?.onDevice : undefined;
  const iconBtn = 'inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-2.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50';

  return (
    <div className={cn('border-b border-[var(--color-border-soft)] last:border-b-0', open && 'bg-[var(--color-bg-primary)]/40')}>
      <div className="grid grid-cols-[minmax(170px,1.5fr)_minmax(110px,1fr)_minmax(120px,1fr)_76px_52px_64px_auto] @[1180px]:grid-cols-[minmax(200px,1.5fr)_minmax(120px,1fr)_minmax(140px,1fr)_minmax(130px,1fr)_96px_64px_80px_auto] items-center gap-3 px-4 py-3 text-sm">
        <button type="button" onClick={onToggle} className="flex min-w-0 items-center gap-2 text-left" aria-expanded={open}>
          {open ? <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" /> : <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />}
          <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', H[h].dot)} />
          <span className="min-w-0"><span className="block truncate font-semibold text-[var(--color-text-primary)]">{d.name}</span><Chip h={h} /></span>
        </button>
        <span className="min-w-0 text-xs"><span className="block text-[var(--color-text-primary)]">{KIND_LABEL(d)}</span><span className="block truncate text-[var(--color-text-muted)]">{company}</span></span>
        <span className="hidden min-w-0 text-xs text-[var(--color-text-secondary)] @[1180px]:block"><span className="block truncate">ID: {d.id.slice(0, 8)}</span><span className="block truncate">S/N: {d.device_serial ?? '—'}</span></span>
        <span className="text-xs">{d.last_seen_at ? (<><span className="flex items-center gap-1 text-[var(--color-text-primary)]"><Clock className={cn('h-3.5 w-3.5', seenColor)} />{fmtInTz(d.last_seen_at, TZ, false)}</span><span className={seenColor}>({ago(d.last_seen_at)})</span></>) : <span className="text-[var(--color-text-muted)]">Nunca se conectou</span>}</span>
        <span className="text-right tabular-nums">{n(sent)}</span>
        <span className="text-right tabular-nums">{gate ? n(stat?.photos) : '—'}</span>
        <span className="text-right font-semibold tabular-nums">{entriesToday}</span>
        <span className="flex items-center justify-end gap-1.5">
          <button type="button" className={iconBtn} disabled={!!busy || !d.is_active || ((gate || park) && !d.gate_sync)} onClick={() => void sync()} title={gate ? 'Reenviar todos os sócios' : park ? 'Reenviar os tickets de hoje' : 'Reenviar funcionários'}>
            {busy === 'sync' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}<span className="hidden @[1180px]:inline">Sincronizar</span></button>
          <button type="button" className={iconBtn} onClick={() => { setTab('logs'); if (!open) onToggle(); }}><span className="hidden @[1180px]:inline">Ver logs</span><span className="@[1180px]:hidden">Logs</span></button>
          <button type="button" className={cn(iconBtn, 'w-8 justify-center px-0')} aria-label="Configuração" onClick={() => { setTab('info'); if (!open) onToggle(); }}><Settings2 className="h-4 w-4" /></button>
          <button type="button" className={cn(iconBtn, 'w-8 justify-center px-0', d.is_active ? 'text-[var(--color-error)]' : 'text-[var(--color-success)]')} aria-label={d.is_active ? 'Desativar' : 'Ativar'} title={d.is_active ? 'Desativar' : 'Ativar'} onClick={() => void toggleActive()}><Power className="h-4 w-4" /></button>
        </span>
      </div>

      {open && (
        <div className="mx-4 mb-4 grid gap-4 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 @[1000px]:grid-cols-[250px_minmax(0,1fr)]">
          <div className="flex gap-4 @[1000px]:flex-col @[1000px]:border-r @[1000px]:border-[var(--color-border-soft)] @[1000px]:pr-4">
            <DeviceArt d={d} />
            <div className="min-w-0 space-y-1.5 text-sm">
              <p className="text-lg font-semibold text-[var(--color-text-primary)]">{d.name}</p>
              <p className="flex flex-wrap items-center gap-2"><Chip h={h} /><span className="text-xs text-[var(--color-text-secondary)]">· {KIND_LABEL(d)} Control iD{d.model ? ` (${d.model})` : ''}</span></p>
              <p className="flex items-center gap-2 text-[var(--color-text-secondary)]"><MapPin className="h-4 w-4 shrink-0" />{company}</p>
              <p className="flex items-center gap-2 text-[var(--color-text-secondary)]"><Hash className="h-4 w-4 shrink-0" />ID: {d.id.slice(0, 8)}</p>
              <p className="flex items-center gap-2 text-[var(--color-text-secondary)]"><Fingerprint className="h-4 w-4 shrink-0" />Serial: {d.device_serial ?? '—'}</p>
              <p className="flex items-center gap-2 text-[var(--color-text-secondary)]"><RefreshCw className="h-4 w-4 shrink-0" />Última consulta: {d.last_seen_at ? fmtInTz(d.last_seen_at, TZ, false) : '—'}</p>
              <p className="flex items-center gap-2 text-[var(--color-text-secondary)]"><span className={cn('h-2.5 w-2.5 rounded-full', H[h].dot)} />Conexão: {h === 'off' ? 'Offline' : h === 'new' ? 'Ainda não conectou' : h === 'disabled' ? 'Desativado' : 'Online'}</p>
            </div>
          </div>
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              {(gate || park) ? (
                <label className="flex cursor-pointer items-start gap-3">
                  <button type="button" role="switch" aria-checked={!!d.gate_sync} disabled={!!busy || !d.is_active} onClick={() => void toggleSync(!d.gate_sync)}
                    className={cn('relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', d.gate_sync ? 'bg-[var(--accent-fill)]' : 'bg-[var(--color-border-card)]')}>
                    <span className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', d.gate_sync ? 'translate-x-[22px]' : 'translate-x-0.5')} />
                  </button>
                  <span><span className="block font-semibold text-[var(--color-text-primary)]">{gate ? 'Enviar sócios para esta catraca' : 'Liberar tickets pagos neste aparelho'}</span>
                    <span className="text-xs text-[var(--color-text-secondary)]">{gate ? 'Mantém o cadastro dos sócios sincronizado com este aparelho.' : 'Os tickets pagos de hoje viram QR no leitor.'}</span></span>
                </label>
              ) : <p className="text-sm text-[var(--color-text-secondary)]">Relógio de ponto: recebe os funcionários da empresa e registra as batidas.</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={!!busy || !d.is_active || ((gate || park) && !d.gate_sync)} onClick={() => void sync()}>
                  {busy === 'sync' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{gate ? 'Reenviar sócios' : park ? 'Reenviar tickets' : 'Reenviar funcionários'}</Button>
                <Button size="sm" variant="outline" disabled={!!busy || !d.is_active} onClick={() => void setTime()}>{busy === 'time' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4" />}Ajustar hora</Button>
                <Button size="sm" variant="outline" disabled={!!busy || !d.is_active} onClick={() => void test()}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}{busy === 'test' ? 'Aguardando o aparelho…' : 'Testar conexão'}</Button>
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-[var(--color-text-primary)]">Resumo do aparelho</p>
              <div className="grid grid-cols-2 gap-2 @[900px]:grid-cols-4">
                {gate && <Mini icon={<Users className="h-4 w-4" />} label="Sócios enviados" value={n(stat?.users)} sub={stat?.want !== undefined ? `${n(stat.want)} podem entrar` : undefined} />}
                {gate && <Mini icon={<Camera className="h-4 w-4" />} label="Fotos na catraca" value={n(stat?.photos)} />}
                {park && <Mini icon={<Car className="h-4 w-4" />} label="QRs no aparelho" value={stat?.onDevice ?? '—'} sub={stat?.paidToday !== undefined ? `${stat.paidToday} pagos hoje` : undefined} />}
                {park && <Mini icon={<CheckCircle2 className="h-4 w-4" />} label="Tickets usados hoje" value={stat?.usedToday ?? '—'} />}
                {!gate && !park && <Mini icon={<ScanFace className="h-4 w-4" />} label="Funcionários" value={lookups.employees.filter((x) => x.company_id === d.company_id && x.status === 'active').length} />}
                {!gate && !park && <Mini icon={<RefreshCw className="h-4 w-4" />} label="Na fila" value={cmds.filter((c) => c.status === 'pending' || c.status === 'sent').length} />}
                <Mini icon={<LogIn className="h-4 w-4" />} label={gate ? 'Entradas hoje' : park ? 'Saídas liberadas hoje' : 'Batidas hoje'} value={entriesToday} />
                <Mini icon={<RefreshCw className="h-4 w-4" />} label="Última sincronização" value={d.gate_synced_at ? fmtInTz(d.gate_synced_at, TZ, false) : d.last_seen_at ? fmtInTz(d.last_seen_at, TZ, false) : '—'}
                  sub={d.gate_synced_at ? `(${ago(d.gate_synced_at)})` : d.last_seen_at ? `(${ago(d.last_seen_at)})` : undefined} small />
              </div>
            </div>
            <div>
              <div className="flex gap-1 border-b border-[var(--color-border-card)]">
                {([['logs', 'Logs recentes'], ['info', 'Informações e configuração']] as const).map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]')}>{l}</button>
                ))}
              </div>
              {tab === 'logs' ? <DeviceLogs d={d} cmds={cmds} employees={lookups.employees} /> : <DeviceInfo d={d} onChanged={reload} hasUsers={!!stat?.users} />}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Mini({ icon, label, value, sub, small }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: string; small?: boolean }) {
  return (
    <div className="flex gap-2.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] p-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]">{icon}</span>
      <div className="min-w-0"><p className="text-xs text-[var(--color-text-secondary)]">{label}</p>
        <p className={cn('font-bold tabular-nums text-[var(--color-text-primary)]', small ? 'text-sm' : 'text-lg')}>{value}</p>
        {sub && <p className="truncate text-[11px] text-[var(--color-text-muted)]">{sub}</p>}</div>
    </div>
  );
}

// Ilustração do aparelho (desenho próprio — nada de foto de fabricante)
function DeviceArt({ d }: { d: Device }) {
  return (
    <div className="grid h-32 w-32 shrink-0 place-items-center rounded-[var(--radius-card)] bg-[var(--color-surface-hover)] @[1000px]:h-36 @[1000px]:w-full">
      {isGate(d) ? (
        <svg viewBox="0 0 120 120" className="h-28 w-28" aria-hidden="true">
          <rect x="44" y="18" width="26" height="86" rx="5" fill="#8b98ad" /><rect x="48" y="22" width="18" height="14" rx="2" fill="#2e3a4e" />
          <rect x="51" y="25" width="12" height="8" rx="1" fill="#5aa2ff" /><circle cx="70" cy="58" r="6" fill="#5c6b82" />
          <path d="M70 58 L104 48 M70 58 L104 70 M70 58 L86 86" stroke="#a9b6c9" strokeWidth="5" strokeLinecap="round" />
          <rect x="38" y="102" width="40" height="6" rx="3" fill="#6b7a91" />
        </svg>
      ) : isPark(d) ? (
        <svg viewBox="0 0 120 120" className="h-28 w-28" aria-hidden="true">
          <rect x="22" y="30" width="22" height="76" rx="4" fill="#8b98ad" /><rect x="26" y="36" width="14" height="18" rx="2" fill="#2e3a4e" />
          <rect x="29" y="40" width="8" height="10" rx="1" fill="#5aa2ff" /><rect x="40" y="58" width="70" height="7" rx="3" fill="#ef4444" />
          <rect x="54" y="58" width="10" height="7" fill="#fff" /><rect x="78" y="58" width="10" height="7" fill="#fff" />
        </svg>
      ) : (
        <svg viewBox="0 0 120 120" className="h-28 w-28" aria-hidden="true">
          <rect x="34" y="14" width="52" height="92" rx="10" fill="#2e3a4e" /><rect x="40" y="22" width="40" height="52" rx="4" fill="#5aa2ff" />
          <circle cx="60" cy="44" r="10" fill="#dbe8ff" /><rect x="48" y="58" width="24" height="8" rx="4" fill="#dbe8ff" /><circle cx="60" cy="90" r="6" fill="#8b98ad" />
        </svg>
      )}
    </div>
  );
}

interface LogLine { at: string; ok: boolean; text: string }
function DeviceLogs({ d, cmds, employees }: { d: Device; cmds: DeviceCmd[]; employees: PontoLookups['employees'] }) {
  const [all, setAll] = useState(false);
  const [logs, setLogs] = useState<Array<{ received_at: string; marked_at: string | null; event: number | null; note: string | null; device_user_id: number | null }>>([]);
  useEffect(() => {
    void getSupabase().from('ponto_device_logs').select('received_at, marked_at, event, note, device_user_id').eq('device_id', d.id)
      .order('received_at', { ascending: false }).limit(60).then(({ data }) => setLogs((data ?? []) as typeof logs));
  }, [d.id, cmds.length]);
  const emp = new Map(employees.map((e) => [e.id, e.name]));
  const lines: LogLine[] = [
    ...(d.last_seen_at ? [{ at: d.last_seen_at, ok: true, text: 'Consulta realizada com sucesso.' }] : []),
    ...cmds.filter((c) => c.status === 'done' || c.status === 'error').map((c) => ({
      at: c.done_at ?? c.created_at, ok: c.status === 'done',
      text: `${CMD_LABEL[c.kind] ?? c.kind}${c.employee_id ? ` · ${emp.get(c.employee_id) ?? ''}` : ''}${c.status === 'done' ? ' — concluído.' : ` — erro: ${c.error ?? 'sem detalhe'}`}`,
    })),
    ...cmds.filter((c) => c.status === 'pending' || c.status === 'sent').slice(0, 3).map((c) => ({ at: c.created_at, ok: true, text: `${CMD_LABEL[c.kind] ?? c.kind} — na fila.` })),
    ...logs.map((l) => ({
      at: l.marked_at ?? l.received_at, ok: l.event === 7,
      text: `${l.event === 7 ? (isGate(d) ? 'Entrada liberada' : isPark(d) ? 'Saída liberada' : 'Batida registrada') : EVENT_LABEL[l.event ?? 0] ?? `Evento ${l.event}`}${l.device_user_id ? ` · usuário ${l.device_user_id}` : ''}${l.note ? ` · ${l.note}` : ''}`,
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const show = all ? lines.slice(0, 80) : lines.slice(0, 6);
  return (
    <div className="pt-3">
      <ul className="divide-y divide-[var(--color-border-soft)] text-sm">
        {show.map((l, i) => (
          <li key={i} className="flex gap-3 py-2">
            {l.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success)]" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-error)]" />}
            <span className="w-36 shrink-0 tabular-nums text-[var(--color-text-secondary)]">{fmtInTz(l.at, TZ, false)}</span>
            <span className="min-w-0 text-[var(--color-text-primary)]">{l.text}</span>
          </li>
        ))}
        {!show.length && <li className="py-4 text-[var(--color-text-muted)]">Sem registros ainda.</li>}
      </ul>
      {lines.length > 6 && <button type="button" onClick={() => setAll((x) => !x)} className="mt-2 flex items-center gap-1 text-sm font-semibold text-[var(--accent-primary)] hover:underline">{all ? 'Ver menos' : 'Ver todos os logs'}<ArrowRight className="h-4 w-4" /></button>}
    </div>
  );
}

function DeviceInfo({ d, onChanged, hasUsers }: { d: Device; onChanged: () => void; hasUsers: boolean }) {
  const [busy, setBusy] = useState(false);
  const gate = isGate(d), park = isPark(d);
  const url = pushUrl(d.push_token);
  const copy = (t: string) => { void navigator.clipboard.writeText(t).then(() => toast.success('Copiado.')); };
  const ps = [
    '# Rode no PowerShell de um computador na MESMA rede do aparelho. Troque o IP e a senha do aparelho.',
    '$ip = "192.168.0.50"',
    '$senha = Read-Host "Senha do admin do aparelho"',
    '$s = (Invoke-RestMethod -Method Post -Uri "http://$ip/login.fcgi" -ContentType "application/json" -Body (@{ login = "admin"; password = $senha } | ConvertTo-Json)).session',
    `$cfg = '{"push_server":{"push_remote_address":"${url}","push_request_timeout":"30000","push_request_period":"${gate || park ? 3 : 30}"}}'`,
    'Invoke-RestMethod -Method Post -Uri "http://$ip/set_configuration.fcgi?session=$s" -ContentType "application/json" -Body $cfg',
  ].join('\n');
  const clear = async () => {
    if (!window.confirm('Tirar TODOS os sócios desta catraca? O envio fica desligado. Ninguém entra por ela até ligar de novo.')) return;
    setBusy(true);
    const { data, error } = await getSupabase().rpc('soc_gate_clear', { p_device: d.id });
    setBusy(false);
    if (error) return toast.error('Não foi possível', { description: friendlyError(error) });
    toast.success(`${data ?? 0} sócio(s) na fila para sair da catraca.`); onChanged();
  };
  return (
    <div className="space-y-3 pt-3 text-sm">
      <p className="text-[var(--color-text-secondary)]">Endereço Push deste aparelho (é secreto — quem tiver o endereço fala com o CRM como se fosse o aparelho):</p>
      <div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all rounded bg-[var(--color-bg-primary)] px-2 py-1 text-xs">{url}</code><Button size="sm" variant="outline" onClick={() => copy(url)}><Copy className="h-4 w-4" /></Button></div>
      <p className="text-[var(--color-text-secondary)]">Para gravar no aparelho, rode no PowerShell (computador na rede do parque):</p>
      <div className="flex items-start gap-2"><pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre rounded bg-[var(--color-bg-primary)] p-2 text-[11px] leading-relaxed">{ps}</pre><Button size="sm" variant="outline" onClick={() => copy(ps)}><Copy className="h-4 w-4" /></Button></div>
      {gate && <GateMessages device={d} onChanged={onChanged} />}
      {park && <ParkPanel device={d} onChanged={onChanged} />}
      {gate && <Button size="sm" variant="ghost" disabled={busy || !hasUsers} onClick={() => void clear()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserMinus className="h-4 w-4" />}Tirar todos os sócios desta catraca</Button>}
      {gate && <p className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]"><DoorOpen className="h-3.5 w-3.5" />Grupo de acesso no aparelho: {(d as Device & { gate_group_id?: number }).gate_group_id ?? 1}</p>}
    </div>
  );
}

// ============================================================================ (mantidos da tela anterior)
function DeviceDialog({ lookups, onClose }: { lookups: PontoLookups; onClose: () => void }) {
  const active = lookups.companies.filter((c) => c.is_active);
  const [name, setName] = useState('');
  const [company, setCompany] = useState((active.find((c) => c.is_default) ?? active[0])?.id ?? '');
  const [purpose, setPurpose] = useState<'ponto' | 'catraca' | 'estacionamento'>('ponto');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (name.trim().length < 2) return toast.error('Dê um nome ao aparelho (ex.: Portaria).');
    if (!company) return toast.error('Escolha a empresa.');
    setBusy(true);
    const { error } = await getSupabase().from('ponto_devices')
      .insert({ name: name.trim(), company_id: company, ...(purpose !== 'ponto' ? { purpose } : {}) });
    setBusy(false);
    if (error) return toast.error('Não foi possível salvar', { description: friendlyError(error) });
    toast.success('Aparelho cadastrado. Agora configure o endereço Push nele.');
    void lookups.reload();
    onClose();
  };
  return (
    <Dialog open onClose={onClose} title="Novo aparelho">
      <div className="space-y-3">
        <Field label="Nome" htmlFor="pd-name" required><input id="pd-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={purpose === 'catraca' ? 'Catraca 5 (teste)' : purpose === 'estacionamento' ? 'Entrada do estacionamento' : 'Portaria'} className={inputCls} /></Field>
        <Field label="Uso" htmlFor="pd-purpose" required hint={purpose === 'catraca'
          ? 'Recebe os sócios em dia com foto do rosto. Não recebe funcionários e não registra ponto. Não dá para trocar depois de usado.'
          : purpose === 'estacionamento' ? 'Abre com o QR do ticket de estacionamento pago no portal (uma vez, só no dia). Não recebe sócios nem funcionários.'
          : 'Registra o ponto dos funcionários (batida legal).'}>
          <select id="pd-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value as 'ponto' | 'catraca' | 'estacionamento')} className={inputCls}>
            <option value="ponto">Ponto dos funcionários</option>
            <option value="catraca">Catraca de sócios</option>
            <option value="estacionamento">Estacionamento (QR do ticket)</option>
          </select>
        </Field>
        <Field label="Empresa (estabelecimento)" htmlFor="pd-co" required hint={purpose !== 'ponto' ? 'Empresa dona do aparelho.' : 'Funcionários desta empresa são enviados para este aparelho.'}>
          <CompanySelect id="pd-co" companies={lookups.companies} value={company} onChange={setCompany} allLabel={null} onlyActive />
        </Field>
      </div>
      <div className="flex justify-end gap-2 pt-4">
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={busy} onClick={() => void save()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Salvar</Button>
      </div>
    </Dialog>
  );
}

// ============================================================================ Catraca de sócios
type ParkStatus = { on_device: number; paid_today: number; used_today: number; synced_at: string | null; qr_ready: boolean };
function ParkPanel({ device: d, onChanged }: { device: Device; onChanged: () => void }) {
  const [st, setSt] = useState<ParkStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await getSupabase().rpc('park_gate_status', { p_device: d.id });
    if (error) { setErr(friendlyError(error)); return; }
    setErr(null);
    setSt(data as ParkStatus);
  }, [d.id]);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 15_000); return () => clearInterval(t); }, [load]);
  const setSync = async (on: boolean) => {
    setBusy('sync');
    const { error } = await getSupabase().from('ponto_devices').update({ gate_sync: on }).eq('id', d.id);
    setBusy(null);
    if (error) return toast.error('Não foi possível salvar', { description: friendlyError(error) });
    toast.success(on ? 'Ligado. Em até 2 minutos o aparelho passa a ler QR e recebe os tickets pagos de hoje.' : 'Desligado. O CRM para de mandar tickets para este aparelho.');
    onChanged(); void load();
  };
  const resync = async () => {
    setBusy('resync');
    const { error } = await getSupabase().rpc('park_gate_resync', { p_device: d.id });
    setBusy(null);
    if (error) return toast.error('Não foi possível', { description: friendlyError(error) });
    toast.success('Vai mandar tudo de novo em até 2 minutos.');
    onChanged(); void load();
  };
  return (
    <div className="mt-3 space-y-2 rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 font-medium text-[var(--color-text-primary)]">
          <input type="checkbox" checked={d.gate_sync ?? false} disabled={busy === 'sync' || !d.is_active} onChange={(e) => void setSync(e.target.checked)} />
          Liberar tickets pagos neste aparelho
        </label>
        <Button size="sm" variant="outline" disabled={!!busy || !d.gate_sync} onClick={() => void resync()}>
          {busy === 'resync' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Reenviar tudo
        </Button>
      </div>
      {err ? <p className="text-xs text-[var(--color-error)]">{err}</p> : st && (
        <p className="text-[var(--color-text-secondary)]">
          Hoje: <b>{st.paid_today}</b> ticket(s) pago(s) esperando · <b>{st.used_today}</b> já entraram · <b>{st.on_device}</b> QR(s) no aparelho
          {!st.qr_ready && d.gate_sync ? ' · configurando a leitura de QR…' : ''}
        </p>
      )}
      <p className="text-xs text-[var(--color-text-muted)]">
        Cada ticket abre UMA vez e só no dia escolhido. Depois de pago, leva até ~1 minuto para o QR passar a abrir; depois de usado, sai do aparelho em ~1 minuto.
      </p>
    </div>
  );
}

// Mensagens que aparecem na tela da catraca (iDFace: set_configuration → identifier.custom_*_message)
const MSG_DEFAULT = { auth: 'Autorizado', deny: 'Não autorizado', unknown: 'Não identificado' };
function GateMessages({ device: d, onChanged }: { device: Device; onChanged: () => void }) {
  const cur = d.gate_messages ?? null;
  const [open, setOpen] = useState(false);
  const [auth, setAuth] = useState(cur?.auth ?? MSG_DEFAULT.auth);
  const [deny, setDeny] = useState(cur?.deny ?? MSG_DEFAULT.deny);
  const [unknown, setUnknown] = useState(cur?.unknown ?? MSG_DEFAULT.unknown);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const { error } = await getSupabase().rpc('soc_gate_set_messages', { p_device: d.id, p_auth: auth, p_deny: deny, p_unknown: unknown });
    setBusy(false);
    if (error) return toast.error('Não foi possível', { description: friendlyError(error) });
    toast.success('Mensagens na fila: a catraca troca em até 30 segundos.');
    onChanged();
  };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-[var(--accent-primary)] hover:underline">
        Mensagens da tela da catraca{cur?.at ? ` (enviadas ${fmtDateTime(cur.at)})` : ''}
      </button>
    );
  }
  const field = (id: string, label: string, v: string, set: (x: string) => void) => (
    <Field label={label} htmlFor={id}>
      <input id={id} value={v} maxLength={20} onChange={(e) => set(e.target.value)} className={inputCls} placeholder="Vazio = mensagem de fábrica" />
    </Field>
  );
  return (
    <div className="space-y-2 rounded-[var(--radius-control)] bg-[var(--color-bg-primary)] p-3">
      <p className="text-xs text-[var(--color-text-secondary)]">
        A catraca mostra a mesma mensagem para qualquer bloqueio (sem agendamento, parcela em atraso…) — ela não sabe o motivo. Use mensagem CURTA (até 20 letras): o aparelho desenha o
        primeiro nome da pessoa e a mensagem no mesmo quadro, e texto longo fica um por cima do outro.
      </p>
      {field(`gm-a-${d.id}`, 'Liberado', auth, setAuth)}
      {field(`gm-d-${d.id}`, 'Não autorizado', deny, setDeny)}
      {field(`gm-u-${d.id}`, 'Não reconhecido', unknown, setUnknown)}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Enviar para a catraca</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Fechar</Button>
      </div>
    </div>
  );
}
