// Parque → Portal do associado (equipe): agendamentos do dia, conferir QR do estacionamento, fotos do rosto para conferir e
// configurações do portal (ligar, regras de agendamento, estacionamento, modelo do código no WhatsApp oficial).
// Também exporta MemberPortalTab (aba "Portal" no cadastro do sócio).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BellRing, CalendarDays, Camera, Car, Check, KeyRound, Loader2, ScanLine, Settings2, ShieldCheck, UserRound, Wrench, X } from 'lucide-react';
import { MaintenancePanel } from './MaintenancePanel';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { saveSettings, siteUrl, SETTINGS_COLS, type SiteSettingsRow } from './cms';
import { btn, btnPrimary, F, fieldCls, Modal, Panel, Pill, Toggle } from './ui';

const SOC_BUCKET = 'whatsapp-hub-socios';
const todayAcre = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const fmtD = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const fmtDT = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco' }) : '—');
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const VISIT: Record<string, [string, 'info' | 'ok' | 'off' | 'bad']> = { agendada: ['Agendada', 'info'], compareceu: ['Compareceu', 'ok'], faltou: ['Faltou', 'bad'], cancelada: ['Cancelada', 'off'] };
const errMsg = (m: string) => (/function .* does not exist|schema cache|relation .* does not exist/i.test(m) ? 'O banco ainda não tem o Portal do Associado (rode o script da VPS).' : m);

type Tab = 'agenda' | 'estacionamento' | 'fotos' | 'manutencao' | 'config';
export default function PortalPage() {
  const perms = usePermission();
  const canManage = perms.can('socios.manage');
  const [sp, setSp] = useSearchParams();
  const tab = (['agenda', 'estacionamento', 'fotos', 'manutencao', 'config'].includes(sp.get('aba') ?? '') ? sp.get('aba') : 'agenda') as Tab;
  const TABS: Array<[Tab, string, typeof CalendarDays]> = [['agenda', 'Agendamentos', CalendarDays], ['estacionamento', 'Estacionamento', Car], ['fotos', 'Fotos para conferir', Camera], ['manutencao', 'Manutenção', Wrench], ['config', 'Configurações', Settings2]];
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <UserRound className="h-7 w-7 text-[var(--accent-primary)]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-page-title text-[var(--color-text-primary)]">Portal do associado</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">Visitas agendadas, estacionamento, fotos para o reconhecimento facial e regras do portal.</p>
        </div>
      </div>
      <div role="tablist" className="flex max-w-full flex-wrap gap-1 border-b border-[var(--color-border-card)]">
        {TABS.map(([k, l, I]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setSp({ aba: k })}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${tab === k ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>
            <I className="h-4 w-4" />{l}
          </button>
        ))}
      </div>
      {tab === 'agenda' && <Agenda canManage={canManage} />}
      {tab === 'estacionamento' && <Parking />}
      {tab === 'fotos' && <Photos canManage={canManage} />}
      {tab === 'manutencao' && <MaintenancePanel />}
      {tab === 'config' && <Config canManage={perms.can('site.manage')} />}
    </div>
  );
}

// ------------------------------------------------------------------ agendamentos
interface VisitRow { id: string; member_id: string; visit_date: string; people: Array<{ name: string }>; people_count: number; status: string; created_at: string }
function Agenda({ canManage }: { canManage: boolean }) {
  const [day, setDay] = useState(todayAcre());
  const [rows, setRows] = useState<VisitRow[] | null>(null);
  const [names, setNames] = useState<Record<string, { holder_name: string; titulo: string | null }>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const sb = getSupabase();
    const { data, error } = await sb.from('soc_visits').select('id, member_id, visit_date, people, people_count, status, created_at').eq('visit_date', day).order('created_at');
    if (error) { setErr(errMsg(error.message)); setRows([]); return; }
    const list = (data ?? []) as VisitRow[];
    setRows(list); setErr(null);
    const ids = [...new Set(list.map((v) => v.member_id))];
    if (ids.length) {
      const { data: m } = await sb.from('soc_members').select('id, holder_name, titulo').in('id', ids);
      setNames(Object.fromEntries(((m ?? []) as Array<{ id: string; holder_name: string; titulo: string | null }>).map((x) => [x.id, x])));
    }
  }, [day]);
  useEffect(() => { void load(); }, [load]);
  const setStatus = async (id: string, status: string) => {
    const { error } = await getSupabase().rpc('soc_visit_set_status', { p_visit: id, p_status: status });
    if (error) toast.error(errMsg(error.message)); else void load();
  };
  const active = (rows ?? []).filter((v) => v.status !== 'cancelada');
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(320px,420px)_1fr]">
      <MonthCalendar day={day} onPick={setDay} version={rows} />
    <Panel icon={<CalendarDays className="h-5 w-5" />} title={`Visitas de ${fmtD(day)}`} subtitle="O associado agenda pelo portal. Marque quem chegou."
      actions={<input type="date" className={`${fieldCls} !w-40 shrink-0`} value={day} onChange={(e) => setDay(e.target.value)} aria-label="Dia" />}>
      {err && <p className="mb-3 rounded-lg bg-[rgba(239,68,68,0.08)] px-3 py-2 text-sm text-[var(--color-error)]">{err}</p>}
      <p className="mb-3 text-sm text-[var(--color-text-secondary)]">{fmtD(day)}: <b>{active.length}</b> agendamento(s) · <b>{active.reduce((a, v) => a + v.people_count, 0)}</b> pessoa(s)</p>
      {!rows ? <Loader2 className="h-5 w-5 animate-spin" /> : rows.length === 0 ? <p className="text-sm text-[var(--color-text-muted)]">Nenhuma visita neste dia.</p> : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {rows.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
              <Link to={`/socios/${v.member_id}?aba=portal`} className="min-w-[200px] flex-1 font-medium text-[var(--accent-primary)] hover:underline">
                {names[v.member_id]?.titulo ? `${names[v.member_id].titulo} · ` : ''}{names[v.member_id]?.holder_name ?? 'Sócio'}
              </Link>
              <span className="text-[var(--color-text-secondary)]">{v.people.map((p) => p.name.split(' ')[0]).join(', ')}</span>
              <Pill tone={VISIT[v.status]?.[1] ?? 'off'}>{VISIT[v.status]?.[0] ?? v.status}</Pill>
              {canManage && v.status === 'agendada' && (
                <span className="flex gap-1">
                  <button type="button" className={btn} onClick={() => void setStatus(v.id, 'compareceu')}><Check className="h-4 w-4" />Chegou</button>
                  <button type="button" className={btn} onClick={() => void setStatus(v.id, 'faltou')}>Faltou</button>
                  <button type="button" className={btn} onClick={() => { if (window.confirm('Cancelar este agendamento? O associado poderá marcar outro.')) void setStatus(v.id, 'cancelada'); }}><X className="h-4 w-4" />Cancelar</button>
                </span>
              )}
              {canManage && v.status !== 'agendada' && <button type="button" className={btn} onClick={() => void setStatus(v.id, 'agendada')}>Desfazer</button>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
    </div>
  );
}

// Calendário do mês (03/12/2026): cada dia mostra quantos agendamentos e pessoas; clicar abre a lista do dia ao lado.
// Conta só o que não foi cancelado. Hoje com borda; dia escolhido em azul.
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function MonthCalendar({ day, onPick, version }: { day: string; onPick: (d: string) => void; version: unknown }) {
  const [ym, setYm] = useState(day.slice(0, 7));
  useEffect(() => { setYm(day.slice(0, 7)); }, [day]);
  const [counts, setCounts] = useState<Record<string, { n: number; p: number }>>({});
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${ym}-01`, end = `${ym}-${String(last).padStart(2, '0')}`;
  useEffect(() => {
    let alive = true;
    void getSupabase().from('soc_visits').select('visit_date, people_count, status').gte('visit_date', first).lte('visit_date', end).neq('status', 'cancelada')
      .then(({ data }) => {
        if (!alive) return;
        const c: Record<string, { n: number; p: number }> = {};
        for (const r of (data ?? []) as Array<{ visit_date: string; people_count: number }>) {
          const k = r.visit_date.slice(0, 10); c[k] = c[k] ?? { n: 0, p: 0 }; c[k].n += 1; c[k].p += r.people_count ?? 0;
        }
        setCounts(c);
      });
    return () => { alive = false; };
  }, [first, end, version]);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const cells: Array<string | null> = [...Array(lead).fill(null), ...Array.from({ length: last }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  const shift = (d: number) => { const t = new Date(Date.UTC(y, m - 1 + d, 1)); setYm(t.toISOString().slice(0, 7)); };
  const today = todayAcre();
  const totalN = Object.values(counts).reduce((a, c) => a + c.n, 0), totalP = Object.values(counts).reduce((a, c) => a + c.p, 0);
  return (
    <Panel icon={<CalendarDays className="h-5 w-5" />} title={`${MONTHS[m - 1]} de ${y}`} subtitle={`${totalN} agendamento(s) · ${totalP} pessoa(s) no mês`}
      actions={<span className="flex gap-1">
        <button type="button" className={btn} onClick={() => shift(-1)} aria-label="Mês anterior">‹</button>
        <button type="button" className={btn} onClick={() => { onPick(today); }}>Hoje</button>
        <button type="button" className={btn} onClick={() => shift(1)} aria-label="Próximo mês">›</button>
      </span>}>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase text-[var(--color-text-muted)]">
        {WD.map((w) => <span key={w} className="py-1">{w}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <span key={`v${i}`} />;
          const c = counts[d]; const sel = d === day; const isToday = d === today;
          return (
            <button key={d} type="button" onClick={() => onPick(d)} aria-pressed={sel} aria-label={`${fmtD(d)}: ${c?.n ?? 0} agendamento(s)`}
              className={`flex min-h-[58px] flex-col items-center justify-start gap-0.5 rounded-[var(--radius-control)] border p-1 text-xs transition-colors ${sel
                ? 'border-[var(--accent-fill)] bg-[var(--accent-fill)] text-white'
                : `${isToday ? 'border-[var(--accent-primary)]' : 'border-[var(--color-border-soft)]'} hover:bg-[var(--color-surface-hover)] ${c ? 'bg-[var(--color-accent-subtle)]' : ''}`}`}>
              <span className={`text-sm font-semibold ${sel ? '' : 'text-[var(--color-text-primary)]'}`}>{Number(d.slice(8))}</span>
              {c && <span className={`rounded-full px-1.5 text-[10px] font-bold leading-4 ${sel ? 'bg-white/25' : 'bg-[var(--accent-fill)] text-white'}`}>{c.n}</span>}
              {c && <span className={`text-[10px] ${sel ? 'text-white/85' : 'text-[var(--color-text-secondary)]'}`}>{c.p} pess.</span>}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ estacionamento: conferir QR
interface Check { ok: boolean; result: string; member_id: string | null; holder_name: string | null; titulo: string | null; plan: string | null; contract_status: string | null; plates: string[] | null; visit_today: boolean }
const RESULT: Record<string, string> = { ok: 'Liberado', nao_encontrado: 'QR não encontrado', cancelado: 'QR cancelado', contrato_rescindido: 'Contrato rescindido', contrato_transferido: 'Contrato transferido', contrato_encerrado: 'Contrato encerrado' };
function Parking() {
  const [code, setCode] = useState('');
  const [res, setRes] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const check = useCallback(async (c: string) => {
    if (!c.trim()) return;
    setBusy(true);
    const digits = c.replace(/\D/g, '');
    // QR do estacionamento PAGO (15 números): libera UMA vez, só no dia — mesma regra do leitor da cancela
    if (/^\d{15}$/.test(digits)) {
      const { data, error } = await getSupabase().rpc('park_ticket_check', { p_code: digits });
      setBusy(false);
      if (error) { toast.error(errMsg(error.message)); return; }
      const t = data as { ok: boolean; motivo?: string; nome?: string; titulo?: string };
      setRes({ ok: t.ok, result: t.ok ? 'ok' : (t.motivo ?? 'negado'), member_id: null, holder_name: t.nome ?? null, titulo: t.titulo ?? null, plan: null, contract_status: null, plates: null, visit_today: false });
      setCode(''); return;
    }
    const { data, error } = await getSupabase().rpc('soc_parking_check', { p_code: c.trim() });
    setBusy(false);
    if (error) { toast.error(errMsg(error.message)); return; }
    setRes(data as Check); setCode('');
  }, []);
  useEffect(() => {
    if (!scan) return;
    type BD = { detect: (v: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
    const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BD }).BarcodeDetector;
    if (!Ctor) { toast.error('Este navegador não lê QR pela câmera. Digite o código que aparece embaixo do QR.'); setScan(false); return; }
    let stream: MediaStream | null = null; let stop = false;
    const det = new Ctor({ formats: ['qr_code'] });
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
        while (!stop && videoRef.current) {
          const found = await det.detect(videoRef.current).catch(() => []);
          if (found[0]?.rawValue) { stop = true; setScan(false); void check(found[0].rawValue); break; }
          await new Promise((r) => setTimeout(r, 300));
        }
      } catch { toast.error('Não foi possível abrir a câmera.'); setScan(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [scan, check]);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel icon={<ScanLine className="h-5 w-5" />} title="Conferir QR do estacionamento" subtitle="Leia o QR do portal ou digite o número embaixo dele (15 números). Use quando o leitor da cancela estiver parado: libera a entrada uma vez.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void check(code); }}>
          <input className={`${fieldCls} font-mono uppercase`} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Código do QR" aria-label="Código do QR" />
          <button type="submit" className={btnPrimary} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Conferir</button>
        </form>
        <button type="button" className={`${btn} mt-3`} onClick={() => setScan((x) => !x)}><Camera className="h-4 w-4" />{scan ? 'Fechar câmera' : 'Ler com a câmera'}</button>
        {scan && <video ref={videoRef} className="mt-3 aspect-video w-full rounded-lg bg-black" muted playsInline />}
      </Panel>
      <Panel icon={<Car className="h-5 w-5" />} title="Resultado">
        {!res ? <p className="text-sm text-[var(--color-text-muted)]">Confira um QR para ver o resultado.</p> : (
          <div className={`rounded-xl border-2 p-4 ${res.ok ? 'border-[var(--color-success)]' : 'border-[var(--color-error)]'}`}>
            <p className={`text-xl font-bold ${res.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-error)]'}`}>{RESULT[res.result] ?? res.result}</p>
            {res.holder_name && <p className="mt-2 text-sm"><b>{res.holder_name}</b>{res.titulo ? ` · Título ${res.titulo}` : ''}{res.plan ? ` · ${res.plan}` : ''}</p>}
            {res.plates && res.plates.length > 0 && <p className="mt-1 text-sm">Placas: <b className="font-mono">{res.plates.join(', ')}</b></p>}
            {res.member_id && <p className="mt-1 text-sm">{res.visit_today ? 'Tem visita agendada para hoje.' : 'Sem visita agendada para hoje.'}</p>}
            {res.member_id && <Link to={`/socios/${res.member_id}`} className="mt-2 inline-block text-sm font-medium text-[var(--accent-primary)] hover:underline">Abrir cadastro do sócio</Link>}
          </div>
        )}
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ fotos do rosto
interface Photo { id: string; member_id: string; dependent_id: string | null; path: string; status: string; reject_reason: string | null; created_at: string }
export function usePhotoUrls(photos: Photo[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    const paths = photos.map((p) => p.path).filter((p) => !urls[p]);
    if (!paths.length) return;
    void getSupabase().storage.from(SOC_BUCKET).createSignedUrls(paths, 600).then(({ data }) => {
      if (data) setUrls((u) => ({ ...u, ...Object.fromEntries(data.filter((x) => x.signedUrl && x.path).map((x) => [x.path as string, x.signedUrl as string])) }));
    });
  }, [photos]); // eslint-disable-line react-hooks/exhaustive-deps
  return urls;
}
function PhotoCard({ p, url, who, canManage, onDone }: { p: Photo; url?: string; who: ReactNodeLike; canManage: boolean; onDone: () => void }) {
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState('');
  const review = async (approve: boolean) => {
    const { error } = await getSupabase().rpc('soc_face_review', { p_photo: p.id, p_approve: approve, p_reason: approve ? null : reason });
    if (error) { toast.error(errMsg(error.message)); return; }
    toast.success(approve ? 'Foto aprovada. Cadastre no reconhecimento facial.' : 'Foto recusada. O associado vê o motivo no portal.');
    setReject(false); onDone();
  };
  return (
    <li className="flex gap-3 rounded-xl border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3">
      {url ? <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt="Foto do rosto" className="h-28 w-28 rounded-lg object-cover" /></a> : <div className="grid h-28 w-28 place-items-center rounded-lg bg-[var(--color-surface-hover)]"><Loader2 className="h-5 w-5 animate-spin" /></div>}
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-medium">{who}</div>
        <p className="text-xs text-[var(--color-text-muted)]">Enviada em {fmtDT(p.created_at)}</p>
        <div className="mt-1"><Pill tone={p.status === 'aprovada' ? 'ok' : p.status === 'recusada' ? 'bad' : 'warn'}>{p.status === 'enviada' ? 'Para conferir' : p.status === 'aprovada' ? 'Aprovada' : 'Recusada'}</Pill></div>
        {p.reject_reason && <p className="mt-1 text-xs text-[var(--color-error)]">{p.reject_reason}</p>}
        {canManage && (p.status === 'enviada' || p.status === 'aprovada') && (
          <div className="mt-2 flex flex-wrap gap-1">
            {p.status === 'enviada' && <button type="button" className={btn} onClick={() => void review(true)}><Check className="h-4 w-4" />Aprovar</button>}
            <button type="button" className={btn} onClick={() => setReject(true)}><X className="h-4 w-4" />Recusar</button>
          </div>
        )}
      </div>
      {reject && (
        <Modal title="Recusar foto" onClose={() => setReject(false)}>
          <F label="Motivo (o associado vê no portal)"><input className={fieldCls} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: rosto cortado, use foto de frente com boa luz" /></F>
          <div className="mt-3 flex justify-end gap-2"><button type="button" className={btn} onClick={() => setReject(false)}>Cancelar</button><button type="button" className={btnPrimary} onClick={() => void review(false)}>Recusar</button></div>
        </Modal>
      )}
    </li>
  );
}
type ReactNodeLike = React.ReactNode;
function Photos({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Photo[] | null>(null);
  const [who, setWho] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const sb = getSupabase();
    const { data, error } = await sb.from('soc_face_photos').select('id, member_id, dependent_id, path, status, reject_reason, created_at').in('status', ['enviada', 'aprovada']).gte('created_at', new Date(Date.now() - 30 * 86400_000).toISOString()).order('created_at', { ascending: false }).limit(60);
    if (error) { setErr(errMsg(error.message)); setRows([]); return; }
    const list = (data ?? []) as Photo[];
    setRows(list); setErr(null);
    const mids = [...new Set(list.map((p) => p.member_id))];
    const dids = list.map((p) => p.dependent_id).filter(Boolean) as string[];
    const [{ data: m }, { data: d }] = await Promise.all([
      mids.length ? sb.from('soc_members').select('id, holder_name, titulo').in('id', mids) : Promise.resolve({ data: [] }),
      dids.length ? sb.from('soc_dependents').select('id, name').in('id', dids) : Promise.resolve({ data: [] }),
    ]);
    const map: Record<string, string> = {};
    for (const x of (m ?? []) as Array<{ id: string; holder_name: string; titulo: string | null }>) map[x.id] = `${x.titulo ? `${x.titulo} · ` : ''}${x.holder_name}`;
    for (const x of (d ?? []) as Array<{ id: string; name: string }>) map[x.id] = x.name;
    setWho(map);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const urls = usePhotoUrls(rows ?? []);
  return (
    <Panel icon={<Camera className="h-5 w-5" />} title="Fotos recebidas (30 dias)" subtitle="A foto vale na hora (o servidor refaz a imagem — arquivo com código não passa). Se não servir, clique Recusar: o associado vê o motivo e manda outra. Depois cadastre na catraca e marque a situação facial do sócio.">
      {err && <p className="mb-3 rounded-lg bg-[rgba(239,68,68,0.08)] px-3 py-2 text-sm text-[var(--color-error)]">{err}</p>}
      {!rows ? <Loader2 className="h-5 w-5 animate-spin" /> : rows.length === 0 ? <p className="text-sm text-[var(--color-text-muted)]">Nenhuma foto esperando conferência.</p> : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <PhotoCard key={p.id} p={p} url={urls[p.path]} canManage={canManage} onDone={() => void load()}
              who={<Link to={`/socios/${p.member_id}?aba=portal`} className="text-[var(--accent-primary)] hover:underline">{p.dependent_id ? `${who[p.dependent_id] ?? 'Dependente'} (dependente de ${who[p.member_id] ?? 'sócio'})` : `${who[p.member_id] ?? 'Sócio'} (titular)`}</Link>} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ configurações do portal
function Config({ canManage }: { canManage: boolean }) {
  const [s, setS] = useState<SiteSettingsRow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tpl, setTpl] = useState<{ name: string; status: string } | null>(null);
  const [rtpl, setRtpl] = useState<{ name: string; status: string } | null>(null);
  const [wtpl, setWtpl] = useState<{ name: string; status: string; reason?: string | null } | null>(null);
  const [gateUrl, setGateUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getSupabase().from('site_settings').select(SETTINGS_COLS).maybeSingle().then(({ data, error }) => { if (error) setErr(errMsg(error.message)); else setS(data as SiteSettingsRow | null); });
    void getSupabase().functions.invoke('site-admin', { body: { action: 'otp_template_status' } }).then(({ data }) => { if (data?.ok) setTpl({ name: data.name, status: data.status }); });
    void getSupabase().functions.invoke('site-admin', { body: { action: 'reminder_template_status' } }).then(({ data }) => { if (data?.ok) setRtpl({ name: data.name, status: data.status }); });
    void getSupabase().functions.invoke('site-admin', { body: { action: 'welcome_template_status' } }).then(({ data }) => { if (data?.ok) setWtpl({ name: data.name, status: data.status, reason: data.reason ?? null }); });
  }, []);
  if (err) return <Panel title="Configurações"><p className="text-sm text-[var(--color-error)]">{err}</p></Panel>;
  if (!s) return <Panel title="Configurações"><Loader2 className="h-5 w-5 animate-spin" /></Panel>;
  const ro = !canManage;
  const patch = async (p: Partial<SiteSettingsRow>, msg: string) => {
    try { setS(await saveSettings(s, p)); toast.success(msg); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const createTpl = async (kind: 'otp' | 'reminder' | 'welcome' = 'otp') => {
    setBusy(true);
    const { data, error } = await getSupabase().functions.invoke('site-admin', { body: { action: `${kind === 'otp' ? 'otp' : kind}_template_create` } });
    setBusy(false);
    let m = data?.error as string | undefined;
    if (!data?.ok && error && 'context' in error) { try { m = (await (error as { context: Response }).context.json())?.error; } catch { /* */ } }
    if (!data?.ok) { toast.error('Não foi possível enviar o modelo', { description: m }); return; }
    (kind === 'otp' ? setTpl : kind === 'reminder' ? setRtpl : setWtpl)({ name: data.name, status: data.status }); toast.success('Modelo enviado para aprovação da Meta.');
  };
  const st = (tpl?.status ?? '').toUpperCase();
  const cents = (v: string) => { const d = v.replace(/[^\d,]/g, '').replace(',', '.'); return d ? Math.round(Number(d) * 100) : null; };
  const genGate = async () => {
    if (s.parking_gate_token_hash && !window.confirm('Trocar o endereço do leitor? O endereço antigo para de funcionar.')) return;
    const raw = new Uint8Array(32); crypto.getRandomValues(raw);
    const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), (b) => b.toString(16).padStart(2, '0')).join('');
    await patch({ parking_gate_token_hash: hash }, 'Endereço do leitor gerado.');
    setGateUrl(`https://api-crm.amaipark.com/functions/v1/parking-gate/${token}`);
  };
  const rst = (rtpl?.status ?? '').toUpperCase();
  const pill = (x: string) => <Pill tone={x === 'APPROVED' ? 'ok' : x === 'REJECTED' ? 'bad' : x === 'NAO_CRIADO' ? 'off' : 'warn'}>{x === 'APPROVED' ? 'Aprovado' : x === 'REJECTED' ? 'Recusado pela Meta' : x === 'NAO_CRIADO' ? 'Ainda não criado' : x === 'DESCONHECIDO' ? 'Não consegui consultar' : 'Em análise na Meta'}</Pill>;
  const closed = s.visit_closed_weekdays ?? [];
  const portalAddr = s.portal_domain ? `https://${s.portal_domain}` : `${siteUrl(s.public_slug)}/portal`;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel icon={<ShieldCheck className="h-5 w-5" />} title="Acesso ao portal" subtitle="CPF + senha + código de 6 números no WhatsApp oficial em aparelho novo.">
        <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1 font-medium">Portal do associado ligado</span><Toggle label="Portal ligado" on={!!s.portal_enabled} disabled={ro} onChange={(v) => void patch({ portal_enabled: v }, v ? 'Portal ligado.' : 'Portal desligado.')} /></div>
        <p className="mt-2 text-sm">Endereço: <a className="font-medium text-[var(--accent-primary)]" href={portalAddr} target="_blank" rel="noreferrer">{portalAddr}</a></p>
        <label className="mt-3 block text-sm">
          <span className="font-medium">Domínio do portal</span>
          <select className="mt-1 h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm" disabled={ro} value={s.portal_domain ?? ''} onChange={(e) => void patch({ portal_domain: e.target.value || null }, 'Domínio do portal salvo.')}>
            <option value="">Não usar (fica em crm.amaipark.com/site/…/portal)</option>
            <option value="associado.amaipark.com">associado.amaipark.com</option>
          </select>
          <span className="mt-1 block text-xs text-[var(--color-text-muted)]">Com o domínio escolhido, o portal só abre nele (o endereço antigo leva para lá) e é ele que vai nos links de boas-vindas e avisos. Escolha só depois do DNS e da Vercel prontos.</span>
        </label>
        <div className="mt-4 rounded-lg border border-[var(--color-border-card)] p-3 text-sm">
          <p className="flex items-center gap-2 font-medium"><KeyRound className="h-4 w-4" />Modelo do código no WhatsApp oficial</p>
          <p className="mt-1 text-[var(--color-text-secondary)]">A Meta exige um modelo de <b>Autenticação</b> aprovado (<span className="font-mono">{tpl?.name ?? s.portal_otp_template ?? 'amai_codigo_portal'}</span>). Enquanto não for aprovado, o código vai pelo e-mail do associado.</p>
          <p className="mt-2">Situação: {tpl ? <Pill tone={st === 'APPROVED' ? 'ok' : st === 'REJECTED' ? 'bad' : st === 'NAO_CRIADO' ? 'off' : 'warn'}>{st === 'APPROVED' ? 'Aprovado' : st === 'REJECTED' ? 'Recusado pela Meta' : st === 'NAO_CRIADO' ? 'Ainda não criado' : st === 'DESCONHECIDO' ? 'Não consegui consultar' : 'Em análise na Meta'}</Pill> : <Loader2 className="inline h-4 w-4 animate-spin" />}</p>
          {canManage && (!tpl || st === 'NAO_CRIADO') && <button type="button" className={`${btnPrimary} mt-3`} disabled={busy} onClick={() => void createTpl('otp')}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Criar modelo na Meta</button>}
        </div>
      </Panel>
      <Panel icon={<BellRing className="h-5 w-5" />} title="Aviso de vencimento" subtitle="3 dias antes e no dia do vencimento de cada parcela, às 8h20. A baixa continua automática quando o Pix/boleto cai.">
        <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1 font-medium">Avisar o associado do vencimento</span><Toggle label="Aviso de vencimento" on={!!s.portal_reminders_enabled} disabled={ro} onChange={(v) => void patch({ portal_reminders_enabled: v }, v ? 'Aviso de vencimento ligado.' : 'Aviso de vencimento desligado.')} /></div>
        <div className="mt-4 rounded-lg border border-[var(--color-border-card)] p-3 text-sm">
          <p className="flex items-center gap-2 font-medium"><KeyRound className="h-4 w-4" />Modelo do aviso no WhatsApp oficial</p>
          <p className="mt-1 text-[var(--color-text-secondary)]">Modelo de <b>Utilidade</b> (<span className="font-mono">{rtpl?.name ?? s.portal_reminder_template ?? 'amai_lembrete_parcela'}</span>) com nome, parcela, valor, data e o link do portal. Enquanto não for aprovado, o aviso vai pelo e-mail do associado.</p>
          <p className="mt-2">Situação: {rtpl ? pill(rst) : <Loader2 className="inline h-4 w-4 animate-spin" />}</p>
          {canManage && (!rtpl || rst === 'NAO_CRIADO' || rst === 'REJECTED') && <button type="button" className={`${btnPrimary} mt-3`} disabled={busy} onClick={() => void createTpl('reminder')}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{rst === 'REJECTED' ? 'Mandar texto novo para a Meta' : 'Criar modelo na Meta'}</button>}
        </div>
        <div className="mt-3 rounded-lg border border-[var(--color-border-card)] p-3 text-sm">
          <p className="flex items-center gap-2 font-medium"><KeyRound className="h-4 w-4" />Boas-vindas no WhatsApp</p>
          <p className="mt-1 text-[var(--color-text-secondary)]">Modelo de <b>Utilidade</b> (<span className="font-mono">{wtpl?.name ?? 'amai_boas_vindas'}</span>) com nome, plano, nº do passaporte e o botão "Acessar o portal". Vai junto com o e-mail na compra e no "Reenviar boas-vindas".</p>
          <p className="mt-2">Situação: {wtpl ? pill((wtpl.status ?? '').toUpperCase()) : <Loader2 className="inline h-4 w-4 animate-spin" />}</p>
          {wtpl?.reason && (wtpl.status ?? '').toUpperCase() === 'REJECTED' && <p className="mt-1 text-xs text-[var(--color-error)]">Motivo da Meta: {wtpl.reason}</p>}
          {canManage && (!wtpl || ['NAO_CRIADO', 'REJECTED'].includes((wtpl.status ?? '').toUpperCase())) && <button type="button" className={`${btnPrimary} mt-3`} disabled={busy} onClick={() => void createTpl('welcome')}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{(wtpl?.status ?? '').toUpperCase() === 'REJECTED' ? 'Mandar texto novo para a Meta' : 'Criar modelo na Meta'}</button>}
        </div>
      </Panel>
      <Panel icon={<ScanLine className="h-5 w-5" />} title="QR Code do sócio" subtitle="As catracas sempre leem QR Code (o Day Use entra por QR). Esta chave decide só o SÓCIO: ligada, cada pessoa ganha um QR no portal (Início), com as mesmas regras do rosto — em dia e, com agendamento, só no dia da visita.">
        <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1 font-medium">Sócio pode entrar com QR Code (mostrar no portal)</span><Toggle label="QR Code" on={!!s.gate_qr_enabled} disabled={ro} onChange={(v) => void patch({ gate_qr_enabled: v }, v ? 'QR do sócio ligado: aparece no portal e vai para as catracas em até 30 segundos.' : 'QR do sócio desligado: fica oculto no portal e é apagado das catracas.')} /></div>
        <p className="mt-2 text-xs text-[var(--color-text-secondary)]">Desligada: o QR fica oculto no portal e os QRs dos sócios são apagados das catracas (o rosto continua valendo). O QR do Day Use não depende desta chave.</p>
      </Panel>
      <Panel icon={<ScanLine className="h-5 w-5" />} title="Intervalo entre entradas" subtitle="Depois que o sócio passa em uma catraca, ele fica bloqueado em TODAS por alguns minutos — assim não dá para liberar as outras catracas para quem não é sócio. Passado o intervalo, ele entra de novo normalmente (ex.: foi ao carro e voltou).">
        <div className="mb-3 flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1"><span className="font-medium">Só uma entrada por dia</span><span className="block text-xs text-[var(--color-text-secondary)]">Passou uma vez hoje (rosto ou QR) → bloqueado em todas as catracas até a meia-noite. Quem sai e volta entra pela pulseira.</span></span><Toggle label="Uma entrada por dia" on={!!s.gate_once_per_day} disabled={ro} onChange={(v) => void patch({ gate_once_per_day: v }, v ? 'Uma entrada por dia: quem passou hoje fica bloqueado até a meia-noite.' : 'Uma entrada por dia desligada (vale só o intervalo em minutos).')} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Minutos de bloqueio depois de passar (0 = desligado)"><input type="number" className={fieldCls} disabled={ro} min={0} max={60} defaultValue={s.gate_cooldown_min ?? 3}
            onBlur={(e) => { const v = Math.min(60, Math.max(0, Math.round(Number(e.target.value) || 0))); if (v !== (s.gate_cooldown_min ?? 3)) void patch({ gate_cooldown_min: v }, v ? `Intervalo de ${v} min entre entradas.` : 'Intervalo entre entradas desligado.'); }} /></F>
        </div>
        <p className="mt-2 text-xs text-[var(--color-text-secondary)]">O bloqueio chega às outras catracas em cerca de 10 segundos e é liberado até 2 minutos depois do fim do intervalo. Vale para rosto e QR do sócio.</p>
      </Panel>
      <Panel icon={<CalendarDays className="h-5 w-5" />} title="Agendamento de visitas">
        <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1 font-medium">Agendamento pelo portal</span><Toggle label="Agendamento" on={!!s.visit_enabled} disabled={ro} onChange={(v) => void patch({ visit_enabled: v }, v ? 'Agendamento ligado.' : 'Agendamento desligado.')} /></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <F label="Agendar até quantos dias à frente"><input type="number" className={fieldCls} disabled={ro} min={1} max={365} defaultValue={s.visit_days_ahead ?? 30}
            onBlur={(e) => { const v = Math.min(365, Math.max(1, Math.round(Number(e.target.value) || 30))); if (v !== s.visit_days_ahead) void patch({ visit_days_ahead: v }, 'Salvo.'); }} /></F>
          <F label="Vagas por dia (pessoas)" help="Vazio = sem limite."><input type="number" className={fieldCls} disabled={ro} min={1} defaultValue={s.visit_daily_capacity ?? ''}
            onBlur={(e) => { const v = e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null; if (v !== (s.visit_daily_capacity ?? null)) void patch({ visit_daily_capacity: v }, 'Salvo.'); }} /></F>
        </div>
        <F label="Taxa para reagendar (R$)" help="Vazio ou 0 = reagendar é grátis. Com taxa, o associado paga um Pix e a nova data só vale quando o Pix cai.">
          <input className={`${fieldCls} mt-3 max-w-[180px]`} inputMode="numeric" disabled={ro} defaultValue={s.visit_reschedule_fee_cents ? (s.visit_reschedule_fee_cents / 100).toFixed(2).replace('.', ',') : ''}
            onBlur={(e) => { const c = cents(e.target.value); if (c !== (s.visit_reschedule_fee_cents ?? null)) void patch({ visit_reschedule_fee_cents: c }, 'Salvo.'); }} /></F>
        <p className="mt-3 text-sm font-medium">Dias em que o parque NÃO abre</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {WD.map((w, i) => {
            const on = closed.includes(i);
            return <button key={w} type="button" disabled={ro} aria-pressed={on} onClick={() => void patch({ visit_closed_weekdays: on ? closed.filter((x) => x !== i) : [...closed, i].sort() }, 'Salvo.')}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? 'border-[var(--color-error)] bg-[rgba(239,68,68,0.08)] text-[var(--color-error)]' : 'border-[var(--color-border-card)]'}`}>{w}</button>;
          })}
        </div>
      </Panel>
      <Panel icon={<Car className="h-5 w-5" />} title="Estacionamento pago" subtitle="O sócio escolhe o dia e paga pelo Pix; o QR vale UMA entrada, só naquele dia. O leitor Control iD da cancela libera sozinho.">
        <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm"><span className="flex-1 font-medium">Vender estacionamento no portal</span><Toggle label="Estacionamento" on={!!s.parking_enabled} disabled={ro} onChange={(v) => void patch({ parking_enabled: v }, v ? 'Estacionamento ligado.' : 'Estacionamento desligado.')} /></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <F label="Valor da entrada (R$)"><input className={fieldCls} inputMode="numeric" disabled={ro} defaultValue={s.parking_price_cents != null ? (s.parking_price_cents / 100).toFixed(2).replace('.', ',') : ''}
            onBlur={(e) => { const c = cents(e.target.value); if (c !== (s.parking_price_cents ?? null)) void patch({ parking_price_cents: c }, 'Salvo.'); }} /></F>
          <F label="Comprar até quantos dias à frente"><input type="number" className={fieldCls} disabled={ro} min={0} max={365} defaultValue={s.parking_days_ahead ?? 30}
            onBlur={(e) => { const v = Math.min(365, Math.max(0, Math.round(Number(e.target.value) || 0))); if (v !== s.parking_days_ahead) void patch({ parking_days_ahead: v }, 'Salvo.'); }} /></F>
        </div>
        <p className="mt-3 text-sm font-medium">Desconto por passaporte (%)</p>
        <div className="mt-1 grid gap-2 sm:grid-cols-3">
          {([['prime', 'AMAI PRIME'], ['amai10', 'AMAI 10'], ['infinity', 'AMAI Infinity']] as const).map(([k, l]) => (
            <F key={k} label={l}><input type="number" className={fieldCls} disabled={ro} min={0} max={100} defaultValue={(s.parking_discounts ?? {})[k] ?? 0}
              onBlur={(e) => { const v = Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))); if (v !== ((s.parking_discounts ?? {})[k] ?? 0)) void patch({ parking_discounts: { ...(s.parking_discounts ?? {}), [k]: v } }, 'Salvo.'); }} /></F>
          ))}
        </div>
        <div className="mt-4 rounded-lg border border-[var(--color-border-card)] p-3 text-sm">
          <p className="flex items-center gap-2 font-medium"><ScanLine className="h-4 w-4" />Leitor da cancela (Control iD, modo online)</p>
          <F label="Modelo do aparelho"><select className={`${fieldCls} mt-1 max-w-[260px]`} disabled={ro} value={s.parking_gate_action ?? 'sec_box'} onChange={(e) => void patch({ parking_gate_action: e.target.value as 'door' | 'sec_box' }, 'Salvo.')}>
            <option value="sec_box">iDAccess Nano / iDAccess Pro / iDFlex</option><option value="door">iDAccess (porta 1)</option></select></F>
          <p className="mt-2 text-[var(--color-text-secondary)]">{s.parking_gate_token_hash ? 'Endereço do leitor já gerado. Gerar de novo troca o endereço (o leitor antigo para de funcionar).' : 'Ainda sem endereço para o leitor.'}</p>
          {gateUrl && <p className="mt-2 break-all rounded-lg bg-[var(--color-surface-hover)] p-2 font-mono text-xs">{gateUrl}</p>}
          {gateUrl && <p className="mt-1 text-xs text-[var(--color-error)]">Copie agora: este endereço não aparece de novo. Cadastre no aparelho como servidor do modo online.</p>}
          {canManage && <button type="button" className={`${btn} mt-2`} onClick={() => void genGate()}>Gerar endereço do leitor</button>}
        </div>
      </Panel>
      <Panel icon={<Settings2 className="h-5 w-5" />} title="Carnê do site">
        <p className="text-sm text-[var(--color-text-secondary)]">Entrada {s.carne_entry_pct ?? 25}% + {s.carne_installments ?? 10} parcelas no boleto — {s.carne_enabled ? 'ligado' : 'desligado'}. Ajuste em <Link className="font-medium text-[var(--accent-primary)]" to="/parque/site?aba=checkout">Site e vendas → Checkout</Link>.</p>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ aba "Portal" no cadastro do sócio
interface PStatus { has_password: boolean; password_set_at: string | null; last_login_at: string | null; locked_until: string | null; disabled: boolean; active_sessions: number; events: Array<{ kind: string; ok: boolean; at: string; ip: string | null }> }
const EV: Record<string, string> = { login: 'Entrou', senha_errada: 'Senha errada', codigo_enviado: 'Código enviado', codigo_errado: 'Código errado', senha_criada: 'Criou a senha', pedido_codigo: 'Pediu código', logout: 'Saiu', cobranca_gerada: 'Gerou cobrança', visita_agendada: 'Agendou visita', visita_cancelada: 'Cancelou visita', foto_enviada: 'Enviou foto', placas_alteradas: 'Alterou placas', documento_aberto: 'Abriu documento', equipe_reset_password: 'Equipe zerou a senha', equipe_disable: 'Equipe bloqueou', equipe_enable: 'Equipe liberou', equipe_unlock: 'Equipe desbloqueou' };
export function MemberPortalTab({ memberId, canManage }: { memberId: string; canManage: boolean }) {
  const [st, setSt] = useState<PStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [pass, setPass] = useState<{ code: string; plates: string[] } | null>(null);
  const load = useCallback(async () => {
    const sb = getSupabase();
    const { data, error } = await sb.rpc('portal_member_status', { p_member: memberId });
    if (error) { setErr(errMsg(error.message)); return; }
    setSt(data as PStatus); setErr(null);
    const [{ data: ph }, { data: vi }, { data: pk }] = await Promise.all([
      sb.from('soc_face_photos').select('id, member_id, dependent_id, path, status, reject_reason, created_at').eq('member_id', memberId).neq('status', 'substituida').order('created_at', { ascending: false }),
      sb.from('soc_visits').select('id, member_id, visit_date, people, people_count, status, created_at').eq('member_id', memberId).order('visit_date', { ascending: false }).limit(20),
      sb.from('soc_parking_passes').select('code, plates').eq('member_id', memberId).is('revoked_at', null).maybeSingle(),
    ]);
    setPhotos((ph ?? []) as Photo[]); setVisits((vi ?? []) as VisitRow[]); setPass(pk as typeof pass);
  }, [memberId]);
  useEffect(() => { void load(); }, [load]);
  const urls = usePhotoUrls(photos);
  const act = async (a: string, confirmText: string) => {
    if (!window.confirm(confirmText)) return;
    const { error } = await getSupabase().rpc('portal_member_admin', { p_member: memberId, p_action: a });
    if (error) toast.error(errMsg(error.message)); else { toast.success('Feito.'); void load(); }
  };
  if (err) return <Panel title="Portal do associado"><p className="text-sm text-[var(--color-error)]">{err}</p></Panel>;
  if (!st) return <Panel title="Portal do associado"><Loader2 className="h-5 w-5 animate-spin" /></Panel>;
  return (
    <div className="flex flex-col gap-4">
      <Panel icon={<ShieldCheck className="h-5 w-5" />} title="Acesso ao portal" subtitle="A equipe nunca vê nem define a senha. Zerar a senha faz o associado criar outra com o código no WhatsApp.">
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          <li>Senha: <b>{st.has_password ? `criada em ${fmtDT(st.password_set_at)}` : 'ainda não criou (primeiro acesso)'}</b></li>
          <li>Último acesso: <b>{fmtDT(st.last_login_at)}</b></li>
          <li>Situação: {st.disabled ? <Pill tone="bad">Bloqueado pela equipe</Pill> : st.locked_until ? <Pill tone="warn">Bloqueado por tentativas até {fmtDT(st.locked_until)}</Pill> : <Pill tone="ok">Liberado</Pill>}</li>
          <li>Sessões abertas: <b>{st.active_sessions}</b></li>
        </ul>
        {canManage && (
          <div className="mt-3 flex flex-wrap gap-2">
            {st.has_password && <button type="button" className={btn} onClick={() => void act('reset_password', 'Zerar a senha do portal? O associado vai criar outra pelo "Primeiro acesso / Esqueci minha senha".')}>Zerar senha</button>}
            {st.locked_until && <button type="button" className={btn} onClick={() => void act('unlock', 'Desbloquear agora?')}>Desbloquear</button>}
            {st.disabled ? <button type="button" className={btn} onClick={() => void act('enable', 'Liberar o acesso ao portal?')}>Liberar acesso</button>
              : <button type="button" className={btn} onClick={() => void act('disable', 'Bloquear o acesso ao portal? Derruba as sessões abertas.')}>Bloquear acesso</button>}
          </div>
        )}
        {st.events.length > 0 && (
          <ul className="mt-3 max-h-56 overflow-auto text-xs text-[var(--color-text-secondary)]">
            {st.events.map((e, i) => <li key={i} className="flex gap-2 py-0.5"><span className="w-36 shrink-0">{fmtDT(e.at)}</span><span className={e.ok ? '' : 'text-[var(--color-error)]'}>{EV[e.kind] ?? e.kind}</span>{e.ip && <span className="text-[var(--color-text-muted)]">· {e.ip}</span>}</li>)}
          </ul>
        )}
      </Panel>
      <Panel icon={<Camera className="h-5 w-5" />} title="Fotos do rosto">
        {photos.length === 0 ? <p className="text-sm text-[var(--color-text-muted)]">Nenhuma foto enviada pelo portal.</p> : (
          <ul className="grid gap-3 md:grid-cols-2">{photos.map((p) => <PhotoCard key={p.id} p={p} url={urls[p.path]} canManage={canManage} onDone={() => void load()} who={p.dependent_id ? 'Dependente' : 'Titular'} />)}</ul>
        )}
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel icon={<CalendarDays className="h-5 w-5" />} title="Visitas agendadas">
          {visits.length === 0 ? <p className="text-sm text-[var(--color-text-muted)]">Nenhuma.</p> : (
            <ul className="text-sm">{visits.map((v) => <li key={v.id} className="flex items-center gap-2 py-1"><b>{fmtD(v.visit_date)}</b><span className="flex-1">{v.people_count} pessoa(s)</span><Pill tone={VISIT[v.status]?.[1] ?? 'off'}>{VISIT[v.status]?.[0] ?? v.status}</Pill></li>)}</ul>
          )}
        </Panel>
        <Panel icon={<Car className="h-5 w-5" />} title="Estacionamento">
          {pass ? <p className="text-sm">QR: <b className="font-mono">{pass.code}</b>{pass.plates.length ? <> · Placas: <b className="font-mono">{pass.plates.join(', ')}</b></> : ''}</p> : <p className="text-sm text-[var(--color-text-muted)]">O associado ainda não abriu o QR no portal.</p>}
        </Panel>
      </div>
    </div>
  );
}
