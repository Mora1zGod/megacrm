// Configurações → Equipe e acessos → Acesso por rede (04/12/2026, pedido do Gabriel).
// Com a trava ligada, a equipe só usa o CRM conectada à internet do parque; fora dela, só os aparelhos que o dono liberar
// (o "lembrar este computador" do login com código). Só o dono (super admin) vê e mexe — tudo pela Edge Function staff-mfa.
// A trava de verdade é no banco (_mfa_ok / _staff_access_state, migração 20261204170000).
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Laptop, Loader2, MapPin, Plus, ShieldAlert, ShieldCheck, Trash2, Wifi, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CodeForm } from '@/app/MfaGate';
import { deviceToken, mfaCall, type MfaStatus } from '@/lib/staffMfa';

type Net = { id: string; cidr: string; label: string | null; created_at: string };
type Device = { id: string; user_id: string; user_name: string; label: string | null; created_at: string; last_used_at: string | null; expires_at: string; remote_ok: boolean };
type Blocked = { user_id: string | null; user_name: string; ip: string | null; at: string };
type Info = { lock: boolean; mfa_required: boolean; ip: string | null; ip_allowed: boolean; current_device: string | null; networks: Net[]; devices: Device[]; blocked: Blocked[] };

const card = 'rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-5';
const when = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
// "Mozilla/5.0 (Windows NT 10.0…) Chrome/…" → "Windows · Chrome"
function deviceName(ua: string | null) {
  const s = ua ?? '';
  const os = /iPhone|iPad/.test(s) ? 'iPhone/iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  const br = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return [os, br].filter(Boolean).join(' · ') || (s.slice(0, 40) || 'Aparelho');
}

export function StaffNetworkSettings() {
  const [info, setInfo] = useState<Info | null>(null);
  const [st, setSt] = useState<MfaStatus | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [cidr, setCidr] = useState('');
  const [label, setLabel] = useState('');
  const [remembering, setRemembering] = useState(false);

  const load = useCallback(async () => {
    setErr('');
    try {
      const dev = deviceToken.get();
      const [s, i] = await Promise.all([mfaCall<MfaStatus>('status', dev ? { device: dev } : {}), mfaCall<Info>('net_info')]);
      setSt(s); setInfo(i);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (key: string, action: string, body: Record<string, unknown>, ok: string) => {
    setBusy(key);
    try { setInfo(await mfaCall<Info>(action, body)); toast.success(ok); return true; }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); return false; }
    finally { setBusy(null); }
  };

  if (err) return <p className="rounded-lg bg-[var(--color-surface-hover)] p-4 text-sm">{err}</p>;
  if (!info || !st) return <div className="grid place-items-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  const here = info.devices.find((d) => d.id === info.current_device) ?? null;
  const canLock = info.mfa_required && info.networks.length > 0;
  const myWay = info.ip_allowed ? 'na rede do parque' : here?.remote_ok ? 'fora do parque, neste aparelho liberado' : 'fora da rede do parque';

  return (
    <div className="grid max-w-4xl gap-4">
      {/* trava */}
      <section className={card}>
        <div className="flex flex-wrap items-start gap-4">
          <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full ${info.lock ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[rgba(245,158,11,0.16)] text-[#b45309]'}`}>
            {info.lock ? <ShieldCheck className="h-6 w-6" /> : <ShieldAlert className="h-6 w-6" />}
          </span>
          <div className="min-w-[220px] flex-1">
            <p className="text-base font-semibold">{info.lock ? 'Só na rede do parque: LIGADO' : 'Só na rede do parque: desligado'}</p>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
              Ligado, ninguém da equipe usa o CRM fora da internet do parque — a não ser nos aparelhos que você liberar abaixo.
              Quem tentar de fora vê "Acesso só na rede do parque" e a tentativa fica registrada. Site, loja, portal do associado, totens e catracas não mudam.
            </p>
            <ul className="mt-3 space-y-1 text-sm">
              <li>{info.mfa_required ? '✓' : '✗'} Login com código ligado {info.mfa_required ? '' : '(ligue em "Login com código" — é ele que reconhece o aparelho liberado)'}</li>
              <li>{info.networks.length ? '✓' : '✗'} Rede do parque cadastrada {info.networks.length ? `(${info.networks.length})` : ''}</li>
              <li>• Você está agora: <b>{myWay}</b></li>
            </ul>
          </div>
          <Button loading={busy === 'lock'} variant={info.lock ? 'outline' : 'default'} disabled={!info.lock && !canLock}
            onClick={() => void run('lock', 'net_lock', { on: !info.lock }, info.lock ? 'Trava desligada: o CRM volta a abrir de qualquer lugar.' : 'Pronto: o CRM só abre na rede do parque.')}>
            {info.lock ? 'Desligar' : 'Ligar a trava'}
          </Button>
        </div>
      </section>

      {/* redes */}
      <section className={card}>
        <p className="flex items-center gap-2 font-semibold"><Wifi className="h-5 w-5 text-[var(--accent-primary)]" />Rede do parque</p>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
          Seu endereço agora: <span className="font-mono font-semibold">{info.ip ?? '—'}</span>{' '}
          {info.ip_allowed ? <span className="text-[var(--color-success)]">(é da rede do parque)</span> : <span>(não está cadastrado)</span>}.
          Estando no parque, clique em "Usar o endereço de agora". Se a internet do parque trocar de endereço, a equipe fica sem acesso até você cadastrar o novo.
        </p>
        {!info.ip_allowed && info.ip && (
          <Button className="mt-3" loading={busy === 'here'} onClick={() => void run('here', 'net_add', { label: 'Internet do parque' }, 'Endereço de agora cadastrado como rede do parque.')}>
            <MapPin className="h-4 w-4" />Usar o endereço de agora ({info.ip})
          </Button>
        )}
        <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run('add', 'net_add', { cidr, label }, 'Rede cadastrada.').then((ok) => { if (ok) { setCidr(''); setLabel(''); } }); }}>
          <label className="grid gap-1 text-xs">Endereço ou faixa
            <input value={cidr} onChange={(e) => setCidr(e.target.value)} placeholder="177.10.20.30 ou 177.10.20.0/24" className="h-9 w-56 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-bg-primary)] px-2 font-mono text-sm" />
          </label>
          <label className="grid gap-1 text-xs">Nome
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex.: Link 2 (fibra)" maxLength={80} className="h-9 w-48 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-bg-primary)] px-2 text-sm" />
          </label>
          <Button type="submit" variant="outline" loading={busy === 'add'} disabled={!cidr.trim()}><Plus className="h-4 w-4" />Incluir</Button>
        </form>
        {info.networks.length > 0 && (
          <ul className="mt-4 divide-y divide-[var(--color-border-card)] rounded-lg border border-[var(--color-border-card)]">
            {info.networks.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="font-mono font-semibold">{n.cidr.replace(/\/32$/, '')}</span>
                <span className="flex-1 text-[var(--color-text-secondary)]">{n.label ?? ''}</span>
                <span className="text-xs text-[var(--color-text-muted)]">desde {when(n.created_at)}</span>
                <Button size="sm" variant="ghost" aria-label={`Tirar ${n.cidr}`} loading={busy === n.id} onClick={() => void run(n.id, 'net_remove', { id: n.id }, 'Rede retirada.')}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* aparelhos */}
      <section className={card}>
        <p className="flex items-center gap-2 font-semibold"><Laptop className="h-5 w-5 text-[var(--accent-primary)]" />Aparelhos liberados fora do parque</p>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
          São os computadores "lembrados" no login com código. Só os marcados como <b>liberado</b> entram fora do parque (enquanto forem usados, não vencem).
          Se o navegador for limpo, o aparelho some e precisa ser lembrado e liberado de novo — dentro do parque.
        </p>
        {!here && (
          <div className="mt-3 rounded-lg bg-[var(--color-surface-hover)] p-3 text-sm">
            <p className="font-semibold">Este computador ainda não está lembrado.</p>
            {remembering ? (
              <div className="mt-3 max-w-sm"><CodeForm st={st} inline rememberDefault onDone={() => { setRemembering(false); toast.success('Computador lembrado. Agora é só liberar.'); void load(); }} /></div>
            ) : (
              <Button className="mt-2" variant="outline" onClick={() => setRemembering(true)}>Lembrar este computador (código no WhatsApp)</Button>
            )}
          </div>
        )}
        {info.devices.length === 0 ? <p className="mt-3 text-sm text-[var(--color-text-muted)]">Nenhum aparelho lembrado ainda.</p> : (
          <ul className="mt-4 divide-y divide-[var(--color-border-card)] rounded-lg border border-[var(--color-border-card)]">
            {info.devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <div className="min-w-[200px] flex-1">
                  <p className="font-semibold">{d.user_name} <span className="font-normal text-[var(--color-text-secondary)]">· {deviceName(d.label)}</span>
                    {d.id === info.current_device && <span className="ml-2 rounded-full bg-[var(--color-accent-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-primary)]">este computador</span>}</p>
                  <p className="text-xs text-[var(--color-text-muted)]">Último uso {when(d.last_used_at ?? d.created_at)}{d.remote_ok ? '' : ` · vence ${when(d.expires_at)}`}</p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${d.remote_ok ? 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]' : 'bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]'}`}>
                  {d.remote_ok ? 'Liberado fora' : 'Só no parque'}
                </span>
                <Button size="sm" variant={d.remote_ok ? 'outline' : 'default'} loading={busy === d.id}
                  onClick={() => void run(d.id, 'net_device', { id: d.id, on: !d.remote_ok }, d.remote_ok ? 'Aparelho volta a entrar só no parque.' : 'Aparelho liberado fora do parque.')}>
                  {d.remote_ok ? 'Bloquear fora' : 'Liberar fora'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* tentativas */}
      <section className={card}>
        <p className="flex items-center gap-2 font-semibold"><WifiOff className="h-5 w-5 text-[var(--color-error)]" />Tentativas de fora do parque</p>
        {info.blocked.length === 0 ? <p className="mt-2 text-sm text-[var(--color-text-muted)]">Nenhuma tentativa barrada.</p> : (
          <ul className="mt-3 divide-y divide-[var(--color-border-card)] rounded-lg border border-[var(--color-border-card)]">
            {info.blocked.map((b, i) => (
              <li key={i} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-[160px] flex-1 font-semibold">{b.user_name}</span>
                <span className="font-mono text-xs">{b.ip ?? '—'}</span>
                <span className="text-xs text-[var(--color-text-muted)]">{when(b.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
