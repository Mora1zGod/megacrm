// Portão do login com código (04/12/2026). Fica logo depois do RequireSession: com a exigência ligada na organização, a sessão
// nova só passa depois do código de 6 números (WhatsApp oficial / e-mail) ou de um "computador lembrado" (30 dias).
// A trava de verdade é no banco (current_org_id() = NULL sem a sessão confirmada); esta tela só conduz a pessoa.
// Depois de confirmar recarrega a página: os provedores (usuário, permissões) leem de novo já com a sessão liberada.
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Loader2, LogOut, Mail, MessageCircle, ShieldCheck, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/app/providers/AuthProvider';
import { deviceToken, mfaCall, sessionIdOf, sessionOk, type MfaSent, type MfaStatus } from '@/lib/staffMfa';

type Phase = { s: 'checking' } | { s: 'ok' } | { s: 'need'; st: MfaStatus } | { s: 'error'; msg: string } | { s: 'net'; ip: string | null };

export function MfaGate({ children }: { children: ReactElement }) {
  const { session } = useAuth();
  const sid = sessionIdOf(session?.access_token);
  const [phase, setPhase] = useState<Phase>(() => (sessionOk.get(sid) ? { s: 'ok' } : { s: 'checking' }));
  const token = session?.access_token ?? '';
  const key = sid ?? token;

  useEffect(() => {
    if (!key) return;
    // sessão já confirmada nesta aba: a tela abre na hora e a conferência roda por trás (rede do parque pode ter mudado)
    const cached = sessionOk.get(sid);
    let alive = true;
    (async () => {
      try {
        const dev = deviceToken.get();
        const st = await mfaCall<MfaStatus>('status', dev ? { device: dev } : {});
        if (!alive) return;
        if (st.net_blocked) { setPhase({ s: 'net', ip: st.ip ?? null }); return; }
        if (cached) return;
        if (!st.required || st.verified) {
          sessionOk.set(sid, st.required);
          if (st.method === 'aparelho') { window.location.reload(); return; }   // confirmou agora: recarrega com os dados liberados
          setPhase({ s: 'ok' });
          return;
        }
        if (dev) deviceToken.clear();   // token de aparelho vencido/revogado
        setPhase({ s: 'need', st });
      } catch (e) {
        if (!alive || cached) return;
        // função ainda não instalada no servidor = como antes (sem código)
        const msg = e instanceof Error ? e.message : '';
        if (/not found|404|Function not found|Failed to send a request/i.test(msg)) { setPhase({ s: 'ok' }); return; }
        setPhase({ s: 'error', msg });
      }
    })();
    return () => { alive = false; };
    // a conferência é por SESSÃO (key), não a cada troca do objeto de sessão (refresh do token)
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (phase.s === 'ok') return children;
  if (phase.s === 'checking') return <Shell><div className="grid place-items-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[#00C6E6]" /></div></Shell>;
  if (phase.s === 'error') return <Shell><ErrorBox msg={phase.msg} /></Shell>;
  if (phase.s === 'net') return <Shell><NetBlocked ip={phase.ip} /></Shell>;
  return <Shell><CodeForm st={phase.st} onDone={() => { sessionOk.set(sid); window.location.reload(); }} /></Shell>;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#071A3D] px-4 py-8 text-white" style={{ fontFamily: 'Inter, system-ui, sans-serif' }}>
      <div className="w-full max-w-[420px] rounded-[28px] border border-[#5AC8FF]/40 bg-[#0A2350]/90 p-7 shadow-[0_20px_60px_rgba(0,0,0,0.45)] sm:p-9">
        <img src="/site/logo.png" alt="AMAI Park" className="mx-auto h-20 w-auto" />
        {children}
      </div>
    </div>
  );
}

// Acesso por rede (04/12/2026): fora da rede do parque e este aparelho não está liberado pelo dono
function NetBlocked({ ip }: { ip: string | null }) {
  const { signOut } = useAuth();
  return (
    <div className="mt-6 space-y-4 text-center" role="alert">
      <WifiOff className="mx-auto h-10 w-10 text-[#FFC700]" />
      <h1 className="text-[22px] font-bold" style={{ fontFamily: 'Fredoka, Inter, sans-serif' }}>Acesso só na rede do parque</h1>
      <p className="text-sm text-[#C9D7F0]">O CRM do AMAI Park só pode ser usado conectado à internet do parque. Para usar fora, o administrador precisa liberar este aparelho.</p>
      {ip && <p className="text-xs text-[#9FB4D9]">Seu endereço agora: <span className="font-mono">{ip}</span></p>}
      <button type="button" className="h-11 w-full rounded-xl border border-white/30 font-semibold hover:bg-white/10" onClick={() => window.location.reload()}>Tentar de novo</button>
      <button type="button" className="inline-flex items-center gap-1 text-sm text-[#9FB4D9] hover:underline" onClick={() => void signOut()}><LogOut className="h-4 w-4" />Sair</button>
    </div>
  );
}

function ErrorBox({ msg }: { msg: string }) {
  const { signOut } = useAuth();
  return (
    <div className="mt-6 space-y-4 text-center">
      <p className="text-sm text-[#FFE38A]">{msg || 'Não foi possível conferir o seu acesso.'}</p>
      <button type="button" className="h-11 w-full rounded-xl border border-white/30 font-semibold hover:bg-white/10" onClick={() => window.location.reload()}>Tentar de novo</button>
      <button type="button" className="text-sm text-[#9FB4D9] hover:underline" onClick={() => void signOut()}>Sair</button>
    </div>
  );
}

export function CodeForm({ st, onDone, inline = false, rememberDefault }: { st: MfaStatus; onDone: () => void; inline?: boolean; rememberDefault?: boolean }) {
  const { signOut } = useAuth();
  const [sent, setSent] = useState<MfaSent | null>(null);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(rememberDefault ?? !inline);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [now, setNow] = useState(Date.now());
  const first = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const send = async (channel?: 'whatsapp' | 'email') => {
    setSending(true); setErr('');
    try {
      const r = await mfaCall<MfaSent>('send', channel ? { channel } : {});
      setSent(r); setCode(''); setTimeout(() => inputRef.current?.focus(), 50);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Não foi possível enviar o código.'); }
    finally { setSending(false); }
  };
  useEffect(() => { if (!first.current) { first.current = true; void send(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const verify = async (c = code) => {
    if (c.length !== 6 || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await mfaCall<{ device: string | null }>('verify', { code: c, remember, label: navigator.userAgent.slice(0, 120) });
      if (r.device) deviceToken.set(r.device);
      toast.success('Acesso confirmado.');
      onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Código não confirmado.'); setCode(''); inputRef.current?.focus(); }
    finally { setBusy(false); }
  };
  const wait = sent ? Math.max(0, Math.ceil((Date.parse(sent.resend_at) - now) / 1000)) : 0;
  const tone = inline ? 'text-[var(--color-text-secondary)]' : 'text-[#C9D7F0]';
  const muted = inline ? 'text-[var(--color-text-muted)]' : 'text-[#9FB4D9]';

  return (
    <div className={inline ? 'space-y-3' : 'mt-5 space-y-4'}>
      {!inline && (
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-[22px] font-bold" style={{ fontFamily: 'Fredoka, Inter, sans-serif' }}><ShieldCheck className="h-6 w-6 text-[#27B24A]" />Confirme que é você</h1>
          <p className={`mt-1 text-sm ${tone}`}>Por segurança, todo computador novo precisa de um código.</p>
        </div>
      )}
      <p className={`text-center text-sm ${tone}`} role="status">
        {sending ? 'Enviando o código…' : sent ? <>Mandamos um código de 6 números {sent.channel === 'whatsapp' ? 'no WhatsApp' : 'no e-mail'} <b>{sent.sent_to}</b>.</> : ' '}
      </p>
      <input ref={inputRef} inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-label="Código de 6 números" placeholder="000000" value={code} disabled={busy}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); if (v.length === 6) void verify(v); }}
        className={`h-14 w-full rounded-xl border text-center font-mono text-3xl tracking-[0.5em] outline-none ${inline ? 'border-[var(--color-border-card)] bg-[var(--color-surface)]' : 'border-white/25 bg-white/[0.06] text-white focus:border-[#00C6E6]'}`} />
      {err && <p className={`text-center text-sm ${inline ? 'text-[var(--color-error)]' : 'text-[#FF9C94]'}`} role="alert">{err}</p>}
      <label className={`flex items-center gap-2 text-sm ${tone}`}>
        <input type="checkbox" className="h-4 w-4" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Lembrar este computador por 30 dias {inline && '(não marque em computador compartilhado)'}
      </label>
      <button type="button" disabled={code.length !== 6 || busy} onClick={() => void verify()}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#00C6E6] to-[#0057D6] text-lg font-bold text-white disabled:opacity-60">
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ShieldCheck className="h-5 w-5" />}Confirmar
      </button>
      <div className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm ${muted}`}>
        <button type="button" disabled={wait > 0 || sending} className="inline-flex items-center gap-1 hover:underline disabled:opacity-60" onClick={() => void send(sent?.channel)}>
          <MessageCircle className="h-4 w-4" />{wait > 0 ? `Reenviar em ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` : 'Reenviar código'}
        </button>
        {st.channels.email && sent?.channel !== 'email' && (
          <button type="button" disabled={sending} className="inline-flex items-center gap-1 hover:underline" onClick={() => void send('email')}><Mail className="h-4 w-4" />Mandar por e-mail</button>
        )}
        {!inline && <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => void signOut()}><LogOut className="h-4 w-4" />Sair</button>}
      </div>
    </div>
  );
}
