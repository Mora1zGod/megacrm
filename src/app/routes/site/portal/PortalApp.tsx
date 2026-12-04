// Portal do Associado (público, sem login do CRM) — mesma cara do portal atual: barra branca com o logo, "Minha Conta" com 6 atalhos
// (Início, Agendamento, Integrantes, Estacionamento, Pagamentos, Documentos) e o conteúdo embaixo.
// Tudo passa pela Edge Function portal-associado. O token da sessão fica só na aba (sessionStorage); o do "aparelho confiável" no
// localStorage. Sessão caiu (401) → volta para o login.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import qrcode from 'qrcode-generator';
import {
  ArrowLeft, ArrowLeftRight, ArrowRight, Bell, CalendarCheck, CalendarDays, CircleCheck, CreditCard, Headset, Menu, Camera, Car, ChevronRight, CircleAlert, Copy, Eye, EyeOff, FileCheck2, FileText, FolderOpen, Home, Loader2, Lock, LogOut,
  IdCard, Mail, Printer, RefreshCw, ShieldCheck, Star, Undo2, UserPlus, UserRound, Users, X,
} from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { brl, maskCpf, type SiteData } from '../siteApi';
import { LogoBox } from '../public/SiteChrome';
import { useCaptcha } from '@/components/Captcha';
import { publicHost, SITE_HOME } from '@/lib/publicHosts';
import { printHtml, renderDocHtml, renderPolicyHtml, type DocTemplate } from '../../socios/docTemplates';
import type { Dependent } from '../../socios/sociosShared';
import { ProtectedPdf, clampZoom } from '@/components/doc-viewer/DocViewer';

const TOKEN_KEY = 'amai_portal_token';
const DEVICE_KEY = 'amai_portal_device';
const store = {
  get: (s: Storage, k: string) => { try { return s.getItem(k); } catch { return null; } },
  set: (s: Storage, k: string, v: string | null) => { try { if (v) s.setItem(k, v); else s.removeItem(k); } catch { /* aba privada */ } },
};

type Resp<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
async function callPortal<T>(slug: string, body: Record<string, unknown>): Promise<Resp<T>> {
  try {
    const { data, error } = await getSupabase().functions.invoke('portal-associado', { body: { slug, ...body } });
    if (data?.ok) return data as Resp<T>;
    let status = 0; let msg = (data as { error?: string } | null)?.error;
    if (error && 'context' in error) {
      const res = (error as { context: Response }).context;
      status = res.status;
      try { msg = (await res.json())?.error ?? msg; } catch { /* sem corpo */ }
    }
    return { ok: false, error: msg ?? 'Não foi possível concluir agora. Tente de novo.', status };
  } catch {
    return { ok: false, error: 'Sem conexão. Confira sua internet e tente de novo.', status: 0 };
  }
}

interface Me {
  member: { first_name: string; name: string; titulo: string | null; plan: string | null; valid_until: string | null; people: number | null; contract_status: string; open_installments: number; overdue_installments: number };
  features: { visits: boolean; parking: boolean };
  whatsapp: string | null;
  staff?: boolean;
  family?: string;
  addendum_pending?: boolean;
}
const fmtD = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const inputCls = 'h-11 w-full rounded-lg border border-[#d3e2f0] bg-white px-3 text-sm text-[#12243d] outline-none focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20';
const RESEND_MS = 5 * 60_000;
const loginInput = 'h-[52px] [@media(max-height:820px)]:h-11 w-full rounded-xl border border-[#cfdbea] bg-white/95 px-4 text-[16px] text-[#12243d] shadow-[inset_0_1px_2px_rgba(10,35,80,0.06)] outline-none placeholder:text-[#5b6478] focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20';
const btnBlue = 'inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#1b5fc8] px-6 text-sm font-bold text-white transition-colors hover:bg-[#10366f] disabled:cursor-not-allowed disabled:opacity-50';

export function PortalApp({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const [token, setToken] = useState<string | null>(() => {
    // "ver como o associado" (lupa do CRM): o token chega no # (não vai para servidor nem histórico) e passa para a aba
    const m = /(?:^#|&)equipe=([A-Za-z0-9_-]{40,60})/.exec(window.location.hash);
    if (m) {
      store.set(sessionStorage, TOKEN_KEY, m[1]);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      return m[1];
    }
    return store.get(sessionStorage, TOKEN_KEY);
  });
  const portalBase = `${base}/portal`;
  const logo = data.org.logo_url || '/site/logo.png';
  const signIn = (t: string, device?: string | null) => { store.set(sessionStorage, TOKEN_KEY, t); if (device) store.set(localStorage, DEVICE_KEY, device); setToken(t); };
  // sessão derrubada porque entrou em outro aparelho (um aparelho por vez — 04/12/2026): o login mostra o motivo
  const [outMsg, setOutMsg] = useState<string | null>(null);
  const signOut = useCallback((msg?: string) => { store.set(sessionStorage, TOKEN_KEY, null); setOutMsg(msg && /outro aparelho/i.test(msg) ? msg : null); setToken(null); }, []);
  useEffect(() => { document.title = `Portal do Associado — ${data.org.name}`; }, [data.org.name]);
  if (!data.portal) {
    return <Shell logo={logo} base={base}><Panel><p className="text-sm text-[#12243d]/70">O Portal do Associado ainda não está disponível. Fale com a Central de Atendimento.</p></Panel></Shell>;
  }
  if (!token) {
    // Tela de entrada no modelo da arte oficial (mascotes no parque à esquerda, cartão de login à direita)
    return (
      <div className="amai-site relative isolate flex min-h-dvh flex-col overflow-hidden lg:block" style={{ background: '#0b6fc4' }}>
        {/* fundo: a mesma arte desfocada (preenche a área do cartão sem esconder os mascotes) */}
        <img src="/portal/arte-p.jpg" alt="" aria-hidden="true" className="absolute inset-0 -z-10 h-full w-full scale-110 object-cover opacity-90 blur-xl" />
        <picture className="relative block h-[38vh] min-h-[220px] w-full overflow-hidden lg:absolute lg:inset-y-0 lg:left-0 lg:h-full lg:w-[66%] lg:[mask-image:linear-gradient(to_right,#000_78%,transparent)]">
          <source media="(min-width: 768px)" srcSet="/portal/arte.jpg" />
          <img src="/portal/arte-p.jpg" alt="Mascotes do AMAI Park no parque aquático" className="h-full w-full object-cover object-[38%_62%] lg:object-[0%_60%]" />
        </picture>
        <div className="relative z-10 -mt-10 flex flex-1 justify-center px-4 pb-8 lg:mt-0 lg:min-h-dvh lg:items-center lg:justify-end lg:px-[6vw] lg:py-10 lg:[@media(max-height:820px)]:py-3">
          <LoginBox slug={slug} onDone={signIn} notice={outMsg} logo={logo} homeHref={publicHost()?.area === 'portal' ? SITE_HOME : (base || '/')} />
        </div>
      </div>
    );
  }
  // key = token: trocar de passaporte recarrega tudo com o passaporte novo
  return <Account key={token} slug={slug} token={token} logo={logo} base={base} portalBase={portalBase} onSignOut={signOut}
    onToken={(t) => { store.set(sessionStorage, TOKEN_KEY, t); setToken(t); }} />;
}

function Shell({ logo, base, children, right, bareMobile }: { logo: string; base: string; children: ReactNode; right?: ReactNode; bareMobile?: boolean }) {
  return (
    <div className="amai-site amai-portal min-h-dvh bg-[#f6f7fb]">
      <header className={`sticky top-0 z-40 border-b border-[#e6ebf2] bg-white ${bareMobile ? 'hidden sm:block' : ''}`}>
        <div className="mx-auto flex h-16 w-full max-w-[1600px] items-center gap-3 px-3 sm:gap-4 sm:px-6">
          <Link to={publicHost()?.area === 'portal' ? '/portal' : (base || '/')} aria-label="Ir para o site"><LogoBox src={logo} className="h-11" /></Link>
          <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3">{right}</div>
        </div>
      </header>
      <main className={`mx-auto w-full max-w-[1600px] px-3 sm:px-6 sm:py-5 ${bareMobile ? 'pb-28 pt-0' : 'py-5'}`}>{children}</main>
    </div>
  );
}
const Panel = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-[#e6ebf2] bg-[#f2f6fb] p-5 sm:p-7 ${className}`}>{children}</section>
);
const Title = ({ t, s }: { t: string; s?: string }) => (
  <div className="mb-5"><h1 className="font-display text-2xl font-bold text-[#0a2350] sm:text-[28px]">{t}</h1>{s && <p className="mt-1 text-sm text-[#12243d]/65">{s}</p>}</div>
);
const Err = ({ m }: { m: string | null }) => (m ? <p role="alert" className="flex items-start gap-2 rounded-lg bg-[#ef5b35]/10 px-3 py-2.5 text-sm font-semibold text-[#b53a1d]"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{m}</p> : null);

// ---------------------------------------------------------------- login
function LoginBox({ slug, onDone, logo, homeHref, notice }: { slug: string; onDone: (t: string, device?: string | null) => void; logo: string; homeHref: string; notice?: string | null }) {
  const [show, setShow] = useState(false);
  const [mode, setMode] = useState<'login' | 'code' | 'first' | 'first_code'>('login');
  const [cpf, setCpf] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState('');
  const [trust, setTrust] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice ?? null);
  // captcha (Turnstile) no login e no pedido de código — a chave pública vem do servidor (null = desligado). 03/12/2026
  const [capKey, setCapKey] = useState<string | null>(null);
  useEffect(() => { void callPortal<{ site_key: string | null }>(slug, { action: 'captcha' }).then((r) => { if (r.ok) setCapKey(r.site_key ?? null); }); }, [slug]);
  const captcha = useCaptcha(capKey);
  const withCap = async (body: Record<string, unknown>) => { const c = await captcha.get(); captcha.reset(); return { ...body, captcha: c }; };
  // "Reenviar código": liberado 5 min depois do último envio (o servidor devolve o mesmo código antes disso)
  // O prazo vem do SERVIDOR (resend_at): voltar à tela de vendas e entrar de novo não zera a contagem — o servidor devolve o mesmo código.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [canEmail, setCanEmail] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!sentAt) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [sentAt]);
  const waitS = sentAt ? Math.max(0, Math.ceil((sentAt - now) / 1000)) : 0;
  const markSent = (resendAt?: string, email?: boolean) => {
    const t = resendAt ? Date.parse(resendAt) : NaN;
    setSentAt(Number.isFinite(t) ? t : Date.now() + RESEND_MS); setNow(Date.now());
    if (email !== undefined) setCanEmail(!!email);
  };
  const go = (m: typeof mode) => { setMode(m); setErr(null); setInfo(null); setCode(''); setSentAt(null); setCanEmail(false); };
  const sendByEmail = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await callPortal<{ ticket: string; resend_at?: string; message?: string }>(slug, { action: 'code_email', ticket });
      if (!r.ok) return setErr(r.error);
      setTicket(r.ticket); setCode(''); setInfo(r.message ?? 'Enviamos o código para o seu e-mail cadastrado.'); markSent(r.resend_at, false);
    } finally { setBusy(false); }
  };
  const channelMsg = (c?: string) => (c === 'email' ? 'Enviamos um código de 6 números para o seu e-mail cadastrado.' : 'Enviamos um código de 6 números para o seu WhatsApp cadastrado.');
  const resend = async () => {
    setErr(null); setBusy(true);
    try {
      if (mode === 'code') {
        const r = await callPortal<{ token?: string; ticket?: string; channel?: string; reused?: boolean; resend_at?: string; email?: boolean }>(slug, await withCap({ action: 'login', cpf, password: pass, device: store.get(localStorage, DEVICE_KEY) }));
        if (!r.ok) return setErr(r.error);
        if (r.token) return onDone(r.token);
        setTicket(r.ticket ?? ''); setInfo(r.reused ? `O último código ainda vale (10 minutos). ${r.channel === 'email' ? 'Confira de novo o e-mail (e a caixa de spam).' : 'Confira de novo o WhatsApp.'}` : `Código novo enviado. ${channelMsg(r.channel)}`);
        markSent(r.resend_at, r.email);
      } else {
        const r = await callPortal<{ ticket: string; message: string; resend_at?: string; email?: boolean }>(slug, await withCap({ action: 'request_code', cpf }));
        if (!r.ok) return setErr(r.error);
        setTicket(r.ticket); setInfo(r.message); markSent(r.resend_at, r.email);
      }
      setCode('');
    } finally { setBusy(false); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      if (mode === 'login') {
        const r = await callPortal<{ token?: string; next?: string; ticket?: string; channel?: string; reused?: boolean; resend_at?: string; email?: boolean }>(slug, await withCap({ action: 'login', cpf, password: pass, device: store.get(localStorage, DEVICE_KEY) }));
        if (!r.ok) return setErr(r.error);
        if (r.token) return onDone(r.token);
        setTicket(r.ticket ?? ''); setMode('code'); markSent(r.resend_at, r.email);
        setInfo(r.reused ? `Já enviamos um código há pouco e ele ainda vale. ${r.channel === 'email' ? 'Confira o e-mail (e a caixa de spam).' : 'Confira o WhatsApp.'}` : channelMsg(r.channel));
      } else if (mode === 'code') {
        const r = await callPortal<{ token: string; device?: string }>(slug, { action: 'verify', ticket, code, trust });
        if (!r.ok) return setErr(r.error);
        onDone(r.token, r.device);
      } else if (mode === 'first') {
        const r = await callPortal<{ ticket: string; message: string; resend_at?: string; email?: boolean }>(slug, await withCap({ action: 'request_code', cpf }));
        if (!r.ok) return setErr(r.error);
        setTicket(r.ticket); setInfo(r.message); setMode('first_code'); markSent(r.resend_at, r.email);
      } else {
        if (pass !== pass2) return setErr('As duas senhas não são iguais.');
        const r = await callPortal<{ token: string; device?: string }>(slug, { action: 'set_password', ticket, code, password: pass, trust });
        if (!r.ok) return setErr(r.error);
        onDone(r.token, r.device);
      }
    } finally { setBusy(false); }
  };

  const step = mode !== 'login';   // nas etapas do código o logo encolhe em tela baixa
  const title = { login: 'Portal do Associado', code: 'Confirme que é você', first: 'Primeiro acesso ou nova senha', first_code: 'Crie sua senha' }[mode];
  return (
    <div className="relative w-full max-w-[440px] overflow-hidden rounded-[2rem] border-2 border-white/80 bg-white/92 px-6 pb-14 pt-6 [@media(max-height:820px)]:pb-10 [@media(max-height:820px)]:pt-3 lg:max-h-[calc(100dvh-1.5rem)] lg:overflow-y-auto shadow-[0_24px_60px_rgba(6,40,90,0.35)] backdrop-blur-md sm:px-9">
      <a href={homeHref} aria-label="Ir para o site do AMAI Park" className="mx-auto block w-fit"><img src={logo} alt="AMAI Park" className={`mx-auto h-24 w-auto drop-shadow-md sm:h-28 [@media(max-height:820px)]:h-14 sm:[@media(max-height:820px)]:h-14 ${step ? `[@media(max-height:820px)]:!h-10` : ''}`} /></a>
      <div className="mb-5 mt-2 text-center [@media(max-height:820px)]:mb-3 [@media(max-height:820px)]:mt-0">
        <h1 className="font-display text-[26px] font-bold leading-tight [@media(max-height:820px)]:text-xl text-[#0a2350]">{title}</h1>
        <p className="font-display text-lg font-semibold uppercase tracking-wide text-[#0a2350]/85 [@media(max-height:820px)]:text-sm">AMAI PARK</p>
      </div>
      <form className="flex flex-col gap-3.5 [@media(max-height:820px)]:gap-2.5" onSubmit={submit} noValidate>
        {(mode === 'login' || mode === 'first') && (
          <label className="relative block">
            <span className="sr-only">CPF do titular</span>
            <IdCard aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#1b5fc8]" />
            <input className={`${loginInput} pl-12`} inputMode="numeric" autoComplete="username" value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} placeholder="CPF do titular" />
          </label>
        )}
        {mode === 'login' && (<>
          <div className="relative">
            <Lock aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#0a2350]/70" />
            <input className={`${loginInput} pl-12 pr-12`} type={show ? 'text' : 'password'} autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Senha" aria-label="Senha" />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Esconder a senha' : 'Mostrar a senha'} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-[#0a2350]/60 hover:bg-[#0a2350]/5">
              {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
          <button type="button" className="-mt-1 self-end text-sm font-semibold text-[#1b5fc8] hover:underline" onClick={() => go('first')}>Primeiro acesso / Esqueci minha senha</button>
        </>)}
        {info && <p className="rounded-lg bg-[#1b5fc8]/8 px-3 py-2.5 text-sm text-[#10366f] [@media(max-height:820px)]:py-1.5 [@media(max-height:820px)]:text-xs">{info}</p>}
        {(mode === 'code' || mode === 'first_code') && (
          <label className="text-sm font-semibold text-[#0a2350]">Código de 6 números
            <input className={`${inputCls} [@media(max-height:820px)]:h-10 mt-1 text-center font-mono text-xl tracking-[0.5em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
          </label>
        )}
        {(mode === 'code' || mode === 'first_code') && (
          <p className="-mt-1 text-xs text-[#12243d]/60">
            {waitS > 0 ? <>Não chegou? Você pode pedir outro em <b className="tabular-nums">{Math.floor(waitS / 60)}:{String(waitS % 60).padStart(2, '0')}</b>.</>
              : <button type="button" disabled={busy} onClick={() => void resend()} className="font-semibold text-[#1b5fc8] hover:underline disabled:opacity-50">Reenviar código</button>}
          </p>
        )}
        {(mode === 'code' || mode === 'first_code') && canEmail && (
          <button type="button" disabled={busy} onClick={() => void sendByEmail()} className="-mt-1 inline-flex items-center gap-1.5 self-start rounded-lg border border-[#1b5fc8]/30 px-3 py-1.5 text-xs font-semibold text-[#1b5fc8] hover:bg-[#1b5fc8]/5 disabled:opacity-50">
            <Mail aria-hidden="true" className="h-3.5 w-3.5" /> Não chegou no WhatsApp? Enviar por e-mail
          </button>
        )}
        {mode === 'first_code' && (
          <>
            <label className="text-sm font-semibold text-[#0a2350]">Nova senha
              <input className={`${inputCls} [@media(max-height:820px)]:h-10 mt-1`} type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
              <span className="mt-1 block text-xs font-normal text-[#12243d]/55 [@media(max-height:820px)]:mt-0.5 [@media(max-height:820px)]:text-[11px]">No mínimo 8 caracteres, com letras e números.</span>
            </label>
            <label className="text-sm font-semibold text-[#0a2350]">Repita a senha
              <input className={`${inputCls} [@media(max-height:820px)]:h-10 mt-1`} type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
            </label>
          </>
        )}
        {(mode === 'code' || mode === 'first_code') && (
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#12243d]/80">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#1b5fc8]" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
            Este aparelho é meu — não pedir código aqui por 30 dias
          </label>
        )}
        <Err m={err} />
        {captcha.node}
        <button type="submit" className="flex h-[52px] [@media(max-height:820px)]:h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-gradient-to-b from-[#1f6be0] to-[#0b4cc0] font-display text-lg font-bold text-white shadow-[0_8px_18px_rgba(11,76,192,0.35)] transition-opacity hover:opacity-95 disabled:opacity-60" disabled={busy}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowRight className="h-5 w-5" />}
          {{ login: 'Entrar', code: 'Confirmar', first: 'Enviar código', first_code: 'Salvar senha e entrar' }[mode]}
        </button>
      </form>
      <div className="mt-4 flex flex-col items-center gap-2 text-sm [@media(max-height:820px)]:mt-2">
        {mode !== 'login' && <button type="button" className="font-semibold text-[#12243d]/60 hover:underline" onClick={() => go('login')}>Voltar</button>}
        <a href={homeHref} className="inline-flex items-center gap-1.5 font-semibold text-[#1b5fc8] hover:underline">← Voltar para o site do AMAI Park</a>
      </div>
      <p className="mt-5 [@media(max-height:820px)]:mt-3 flex items-center justify-center gap-2 text-sm text-[#12243d]/75"><ShieldCheck className="h-4 w-4 shrink-0 text-[#5b6478]" />Ambiente seguro e criptografado</p>
      <p className="mt-1.5 text-center text-xs text-[#12243d]/55 [@media(max-height:820px)]:hidden">A equipe do parque nunca pede sua senha nem o código.</p>
      <svg aria-hidden="true" viewBox="0 0 440 60" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-12 w-full">
        <path d="M0 34 C 90 8, 170 52, 260 30 S 400 6, 440 18 L440 60 L0 60 Z" fill="#f6c60e" />
        <path d="M0 42 C 110 20, 190 62, 290 40 S 410 22, 440 32 L440 60 L0 60 Z" fill="#1b5fc8" />
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- conta
const MENU = [
  { to: 'inicio', icon: Home, t: 'Início', s: 'Resumo do seu plano' },
  { to: 'agendamento', icon: CalendarDays, t: 'Agendamento', s: 'Agende sua visita' },
  { to: 'integrantes', icon: Users, t: 'Integrantes', s: 'Dependentes e acessos' },
  { to: 'estacionamento', icon: Car, t: 'Estacionamento', s: 'QRCode de acesso' },
  { to: 'pagamentos', icon: FolderOpen, t: 'Pagamentos', s: 'Cobranças e histórico' },
  { to: 'documentos', icon: FileCheck2, t: 'Documentos', s: 'Termos e regulamentos' },
] as const;

function Account({ slug, token, logo, base, portalBase, onSignOut, onToken }: { slug: string; token: string; logo: string; base: string; portalBase: string; onSignOut: (msg?: string) => void; onToken: (t: string) => void }) {
  const loc = useLocation();
  const [me, setMe] = useState<Me | null>(null);
  const [passports, setPassports] = useState<Array<{ id: string; titulo: string | null; plan: string | null }>>([]);
  const [current, setCurrent] = useState<string>('');
  const [switching, setSwitching] = useState(false);
  const api = useCallback(async <T,>(body: Record<string, unknown>) => {
    const r = await callPortal<T>(slug, { ...body, token });
    if (!r.ok && r.status === 401) onSignOut(r.error);
    return r;
  }, [slug, token, onSignOut]);
  useEffect(() => { void api<Me>({ action: 'me' }).then((r) => { if (r.ok) setMe(r); }); }, [api]);
  // mesmo CPF com mais de um passaporte: escolhe qual ver (troca sem pedir a senha de novo)
  useEffect(() => { void api<{ current: string; passports: Array<{ id: string; titulo: string | null; plan: string | null }> }>({ action: 'passports' }).then((r) => { if (r.ok) { setPassports(r.passports); setCurrent(r.current); } }); }, [api]);
  const switchTo = async (id: string) => {
    if (!id || id === current) return;
    setSwitching(true);
    const r = await api<{ token: string }>({ action: 'switch_passport', member_id: id });
    setSwitching(false);
    if (r.ok) onToken(r.token);
  };
  const logout = async () => { await api({ action: 'logout' }); onSignOut(); };
  const active = loc.pathname.split('/portal/')[1]?.split('/')[0] || 'inicio';
  // celular: topo próprio (herói no Início, barra azul nas outras) + barra de navegação embaixo, no modelo de app
  const mobileActions = <MobileActions me={me} api={api} portalBase={portalBase} passports={passports} current={current} switching={switching} onSwitch={switchTo} onLogout={logout} />;
  const title = MENU.find((m) => m.to === active)?.t ?? '';
  return (
    <div className="amai-site amai-portal min-h-dvh bg-[#f6f7fb]">
      <DesktopBar logo={logo} me={me} api={api} portalBase={portalBase} active={active} passports={passports} current={current} switching={switching} onSwitch={switchTo} onLogout={logout} />
      <div className="min-w-0">
      <main className="mx-auto w-full max-w-[1400px] px-3 pb-28 pt-0 sm:px-6 sm:pb-10 sm:pt-6 lg:px-8">
      {me?.staff && (
        <p role="status" className="mb-3 flex items-center gap-2 rounded-xl border border-[#f6c60e] bg-[#fff8db] px-3 py-2 text-sm font-semibold text-[#5c4500]">
          <ShieldCheck className="h-4 w-4 shrink-0" />Modo equipe: você está vendo o portal como {me.member.name}. Tudo o que fizer aqui fica registrado com o seu usuário.
        </p>
      )}
      {active !== 'inicio' && (
        <div className="sticky top-0 z-30 -mx-3 mb-4 flex items-center gap-3 bg-gradient-to-r from-[#0a3a8c] to-[#1b5fc8] px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white shadow-md sm:hidden">
          <Link to={`${portalBase}/inicio`} aria-label="Voltar ao início" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/95"><LogoBox src={logo} className="h-7" /></Link>
          <p className="min-w-0 flex-1 truncate font-display text-lg font-bold">{title}</p>
          {mobileActions}
        </div>
      )}
      {/* computador: saudação, cartão do plano e atalhos ficam FIXOS; clicar num atalho só troca o conteúdo de baixo */}
      {me && <DesktopHeader me={me} api={api} portalBase={portalBase} active={active} />}
      <div className="sm:mt-6">
        <Routes>
          <Route index element={<Navigate to="inicio" replace />} />
          <Route path="inicio" element={<Inicio me={me} api={api} logo={logo} actions={mobileActions} />} />
          <Route path="agendamento" element={<Agendamento api={api} me={me} />} />
          <Route path="integrantes" element={<Integrantes api={api} me={me} />} />
          <Route path="estacionamento" element={<Estacionamento api={api} me={me} />} />
          <Route path="pagamentos" element={<Pagamentos api={api} />} />
          <Route path="documentos" element={<Documentos api={api} base={base} />} />
          <Route path="*" element={<Navigate to="inicio" replace />} />
        </Routes>
      </div>
      {me?.addendum_pending && <AddendumGate api={api} me={me} onDone={() => setMe((x) => (x ? { ...x, addendum_pending: false } : x))} />}
      <BottomNav portalBase={portalBase} active={active} me={me} passports={passports} current={current} switching={switching} onSwitch={switchTo} onLogout={logout} />
      </main>
      </div>
    </div>
  );
}

// PDF vindo do servidor em base64 → endereço local (blob) só para o visualizador desta aba
function pdfBlobUrl(b64: string) {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}

// Termo de Aditamento do AMAI INFINITY (tela nova 04/12/2026, modelos do Gabriel): pop-up por cima de tudo, SEM sair e sem fechar —
// só aceitando. O PDF não aparece no pop-up: "Visualizar termo completo" abre o termo por cima, na mesma página (sem outra janela),
// só o desenho das páginas (não dá para selecionar/copiar), sem baixar/imprimir. Depois do aceite some do portal; a data fica no CRM.
function AddendumArt({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 110" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="adb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5aa9ff" /><stop offset="1" stopColor="#1b5fc8" /></linearGradient>
        <linearGradient id="adg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3fd06a" /><stop offset="1" stopColor="#17a548" /></linearGradient>
      </defs>
      <rect x="10" y="14" width="62" height="80" rx="10" fill="#8cc4ff" transform="rotate(-10 41 54)" />
      <rect x="24" y="8" width="64" height="84" rx="10" fill="url(#adb)" />
      <path d="M32 12h44l10 10v62a6 6 0 0 1-6 6H32a6 6 0 0 1-6-6V18a6 6 0 0 1 6-6z" fill="#f4f8ff" />
      <rect x="36" y="26" width="38" height="5" rx="2.5" fill="#2f7ae5" /><rect x="36" y="38" width="44" height="5" rx="2.5" fill="#2f7ae5" /><rect x="36" y="50" width="40" height="5" rx="2.5" fill="#2f7ae5" />
      <path d="M38 76c4-8 7-8 8-2s4 4 7-2 5 0 6 2" fill="none" stroke="#1b5fc8" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="88" cy="76" r="17" fill="url(#adg)" stroke="#fff" strokeWidth="3" />
      <path d="M80 76l5.5 5.5L96 70" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
const NO_COPY = { onContextMenu: (e: React.SyntheticEvent) => e.preventDefault(), onCopy: (e: React.SyntheticEvent) => e.preventDefault(), onCut: (e: React.SyntheticEvent) => e.preventDefault(), onDragStart: (e: React.SyntheticEvent) => e.preventDefault() };

function AddendumGate({ api, me, onDone }: { api: Api; me: Me | null; onDone: () => void }) {
  const [doc, setDoc] = useState<{ title: string; url: string } | null>(null);
  const [docErr, setDocErr] = useState<string | null>(null);
  const [view, setView] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    let url = '';
    setDocErr(null);
    void api<{ title: string; pdf: string }>({ action: 'addendum_doc' }).then((r) => {
      if (!r.ok) { setDocErr(r.error); return; }
      url = pdfBlobUrl(r.pdf); setDoc({ title: r.title, url });
    });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [api, tries]);
  // nada de salvar/imprimir/copiar pelo teclado enquanto o termo está na tela; Esc no termo volta para o aceite
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['s', 'p', 'c', 'a'].includes(e.key.toLowerCase())) e.preventDefault();
      if (e.key === 'Escape' && view) setView(false);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [view]);
  const accept = async () => {
    setBusy(true); setErr(null);
    const r = await api({ action: 'addendum_accept', agree: true });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onDone();
  };
  const m = me?.member;
  const waves = (
    <>
      <span aria-hidden="true" className="pointer-events-none absolute -left-10 -top-12 h-32 w-48 rounded-[50%] bg-gradient-to-br from-[#2f8cff] to-[#1b5fc8] sm:h-36 sm:w-56" />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-12 -left-8 h-24 w-56 rounded-[50%] bg-[#ffc700]" />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-12 -right-10 h-28 w-60 rounded-[50%] bg-gradient-to-l from-[#1b8bff] to-[#5ab4ff]" />
    </>
  );
  return (
    <div className="addendum-gate fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-[#0a2350]/70 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-labelledby="ad-title" {...NO_COPY}>
      <style>{'@media print{.addendum-gate,.addendum-view{display:none!important}} .addendum-gate,.addendum-view{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}'}</style>
      <div className="relative my-auto w-full max-w-[460px] overflow-hidden rounded-[28px] border-2 border-white bg-gradient-to-b from-white to-[#eef5ff] px-5 pb-16 pt-6 text-[#0a2350] shadow-2xl sm:max-w-[780px] sm:px-10 sm:pb-20 sm:pt-7 [@media(max-height:760px)]:pb-12 [@media(max-height:760px)]:pt-4">
        {waves}
        <div className="relative">
          <img src="/site/logo.png" alt="AMAI Park" className="mx-auto h-16 w-auto sm:h-20 [@media(max-height:760px)]:h-12" />
          <div className="mt-4 flex flex-col items-center gap-4 text-center sm:flex-row sm:gap-7 sm:text-left">
            <AddendumArt className="h-28 w-28 shrink-0 sm:h-36 sm:w-36 [@media(max-height:760px)]:h-24 [@media(max-height:760px)]:w-24" />
            <div>
              <h2 id="ad-title" className="font-display text-[28px] font-bold leading-tight sm:text-[34px]">
                <span className="sm:hidden">Termo de Aditamento Contratual</span><span className="hidden sm:inline">Aditivo Contratual</span>
              </h2>
              <p className="mt-2 text-[15px] leading-snug text-[#12243d]/75 sm:text-[17px]">Confirme a leitura e o aceite do aditivo contratual para dar continuidade ao seu plano no AMAI PARK.</p>
            </div>
          </div>
          {m && (
            <dl className="mt-5 hidden grid-cols-3 divide-x divide-[#d3e2f0] rounded-2xl bg-[#e8f1fd] px-2 py-4 text-sm sm:grid">
              {[
                { icon: Star, t: 'Plano', v: m.plan ?? 'AMAI PASS INFINITY' },
                { icon: CalendarDays, t: 'Válido até', v: m.valid_until ? fmtD(m.valid_until) : 'Vitalício' },
                { icon: Users, t: 'Pessoas no plano', v: `${m.people ?? 1} pessoa(s)` },
              ].map(({ icon: Icon, t: label, v }) => (
                <div key={label} className="flex min-w-0 items-start gap-3 px-4">
                  <Icon className="mt-0.5 h-6 w-6 shrink-0 text-[#1b5fc8]" strokeWidth={1.7} />
                  <div className="min-w-0"><dt className="text-[#12243d]/70">{label}</dt><dd className="font-bold uppercase leading-tight">{v}</dd></div>
                </div>
              ))}
            </dl>
          )}
          <button type="button" onClick={() => setView(true)} disabled={!doc}
            className="mx-auto mt-5 flex w-full max-w-[520px] cursor-pointer items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#7fb0ec] bg-white/70 px-4 py-3.5 text-lg font-bold text-[#1b5fc8] hover:bg-white disabled:cursor-wait disabled:opacity-60">
            {doc ? <Eye className="h-6 w-6" /> : <Loader2 className="h-5 w-5 animate-spin" />}<span className="underline decoration-2 underline-offset-4">Visualizar termo completo</span>
          </button>
          {docErr && (
            <p role="alert" className="mt-2 text-center text-sm font-semibold text-[#b53a1d]">
              {docErr} <button type="button" className="underline" onClick={() => setTries((n) => n + 1)}>Tentar de novo</button>
            </p>
          )}
          <label className="mx-auto mt-5 flex max-w-[520px] cursor-pointer items-start gap-3 text-[16px] sm:text-[17px]">
            <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 cursor-pointer accent-[#1b5fc8]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>Li e concordo com os termos do aditivo.<span className="mt-0.5 block text-xs text-[#12243d]/60">Termo de Aditamento ao Instrumento Particular de Cessão de Direito de Uso — AMAI PASS INFINITY.</span></span>
          </label>
          {err && <p role="alert" className="mt-3 text-center text-sm font-semibold text-[#b53a1d]">{err}</p>}
          <button type="button" disabled={!agree || busy} onClick={() => void accept()}
            className="mx-auto mt-5 flex h-16 w-full max-w-[520px] cursor-pointer items-center justify-center gap-3 rounded-full bg-gradient-to-b from-[#2fbf4f] to-[#169a3c] text-xl font-bold text-white shadow-lg transition disabled:cursor-not-allowed disabled:from-[#a9bfe6] disabled:to-[#a9bfe6] disabled:shadow-none sm:text-2xl">
            {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <CircleCheck className="h-8 w-8" strokeWidth={1.8} />}Aceitar e continuar
          </button>
        </div>
      </div>

      {view && doc && (
        <div className="addendum-view fixed inset-0 z-[1010] flex items-center justify-center bg-[#0a2350]/60 sm:p-6" role="dialog" aria-modal="true" aria-label="Termo de Aditamento Contratual" {...NO_COPY}>
          <div className="relative flex h-full w-full max-w-[920px] flex-col overflow-hidden bg-gradient-to-b from-[#f4f8ff] to-[#eaf2fd] sm:h-[94dvh] sm:rounded-[28px] sm:border-2 sm:border-white sm:shadow-2xl">
            <span aria-hidden="true" className="pointer-events-none absolute -left-12 -top-14 h-28 w-48 rounded-[50%] bg-gradient-to-br from-[#2f8cff] to-[#1b5fc8]" />
            <span aria-hidden="true" className="pointer-events-none absolute -right-12 -top-14 h-28 w-48 rounded-[50%] bg-[#ffc700]" />
            <div className="relative shrink-0 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6">
              <img src="/site/logo.png" alt="AMAI Park" className="mx-auto h-12 w-auto sm:h-14" />
              <div className="mt-2 flex items-center gap-3">
                <button type="button" onClick={() => setView(false)} aria-label="Voltar para o aceite" className="grid h-12 w-12 shrink-0 cursor-pointer place-items-center rounded-2xl border border-[#d3e2f0] bg-white text-[#0a2350] shadow-sm hover:bg-[#eef4fc]"><ArrowLeft className="h-6 w-6" /></button>
                <h2 className="min-w-0 flex-1 border-l-2 border-[#d3e2f0] pl-3 font-display text-xl font-bold leading-tight text-[#0a2350] sm:text-2xl">Termo de Aditamento Contratual</h2>
                <div className="flex shrink-0 items-center gap-1 rounded-2xl border border-[#d3e2f0] bg-white p-1 shadow-sm">
                  <button type="button" aria-label="Diminuir" onClick={() => setZoom((z) => clampZoom(z / 1.25))} className="grid h-9 w-9 cursor-pointer place-items-center rounded-xl text-xl font-bold text-[#1b5fc8] hover:bg-[#eef4fc]">−</button>
                  <button type="button" aria-label="Ampliar" onClick={() => setZoom((z) => clampZoom(z * 1.25))} className="grid h-9 w-9 cursor-pointer place-items-center rounded-xl text-xl font-bold text-[#1b5fc8] hover:bg-[#eef4fc]">+</button>
                </div>
              </div>
              <p className="mt-3 flex items-center gap-3 rounded-2xl bg-[#dfeafb] px-4 py-2.5 text-sm text-[#12243d]/85 sm:text-[15px]">
                <ShieldCheck className="h-7 w-7 shrink-0 text-[#1b5fc8]" />Visualização protegida. Este documento não pode ser copiado, impresso ou baixado.
              </p>
            </div>
            <div className="relative mx-2 min-h-0 flex-1 overflow-hidden rounded-2xl bg-white/80 shadow-inner sm:mx-6">
              <ProtectedPdf url={doc.url} zoom={zoom} setZoom={setZoom} />
            </div>
            <div className="relative shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
              <button type="button" onClick={() => setView(false)}
                className="mx-auto flex h-14 w-full max-w-[420px] cursor-pointer items-center justify-center gap-3 rounded-full bg-gradient-to-b from-[#2fbf4f] to-[#169a3c] text-lg font-bold text-white shadow-lg sm:text-xl">
                <Undo2 className="h-6 w-6" />Voltar para o aceite
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- celular: perfil, barra de baixo e "Mais"
type PassportOpt = { id: string; titulo: string | null; plan: string | null };
type NavProps = { me: Me | null; portalBase: string; passports: PassportOpt[]; current: string; switching: boolean; onSwitch: (id: string) => void; onLogout: () => void };
// ---------------------------------------------------------------- computador (≥ 640 px): barra branca no topo (como o cabeçalho do site) + faixa com a foto
// (04/12/2026: a barra azul da esquerda saiu a pedido do Gabriel; o menu virou o cabeçalho, o sino abre os avisos e o menu do sócio
// fica fora de qualquer overflow-hidden — antes ele abria por trás do conteúdo)
function useEscClose(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [open, close]);
}
// 04/12/2026: sem o menu de texto (as telas trocam pelos atalhos do topo fixo — DesktopHeader); logo = Início, ícone de suporte (WhatsApp)
// ao lado do sino; menu do sócio só com o passaporte (trocar) e Sair.
function DesktopBar({ logo, me, api, portalBase, passports, current, switching, onSwitch, onLogout }: NavProps & { logo: string; api: Api; active: string }) {
  const [open, setOpen] = useState(false);
  useEscClose(open, useCallback(() => setOpen(false), []));
  const wa = supportHref(me);
  return (
    <header className="sticky top-0 z-50 hidden border-b border-[#e6ebf2] bg-white/95 backdrop-blur sm:block">
      <div className="mx-auto flex h-16 w-full max-w-[1400px] items-center gap-3 px-6 lg:px-8">
        <Link to={`${portalBase}/inicio`} aria-label="Início" className="flex shrink-0 items-center gap-4"><LogoBox src={logo} className="h-11" />
          <span className="hidden h-8 w-px bg-[#d3e2f0] md:block" /><span className="hidden font-display text-xl font-bold text-[#0a2350] md:block">Portal do Associado</span></Link>
        <div className="flex-1" />
        <div className="flex shrink-0 items-center gap-2.5">
          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="Suporte no WhatsApp" title="Suporte no WhatsApp"
              className="grid h-11 w-11 place-items-center rounded-full border border-[#d3e2f0] bg-white text-[#0a2350] hover:bg-[#eef4fc]"><Headset className="h-5 w-5" /></a>
          )}
          <NotifBell me={me} api={api} portalBase={portalBase} />
          <div className="relative">
            <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} aria-haspopup="menu" className="flex h-11 max-w-[220px] cursor-pointer items-center gap-2 rounded-full border border-[#d3e2f0] bg-white pl-1.5 pr-3 text-[#0a2350] hover:bg-[#eef4fc]">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#1b5fc8] text-sm font-bold text-white">{(me?.member.first_name ?? '?').slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 truncate text-sm font-bold">{me?.member.first_name ?? ''}</span>
              <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {open && (
              <>
                <button type="button" aria-label="Fechar" className="fixed inset-0 z-[60] cursor-default" onClick={() => setOpen(false)} />
                <div role="menu" className="absolute right-0 top-full z-[70] mt-2 w-80 rounded-2xl border border-[#e1e8f1] bg-white p-2 text-[#0a2350] shadow-2xl">
                  {me && <p className="px-3 pb-2 pt-1 text-sm"><span className="block font-bold">{me.member.name}</span><span className="text-[#12243d]/60">{me.member.plan ?? 'AMAI'}{me.member.titulo ? ` · nº ${me.member.titulo}` : ''}</span></p>}
                  {passports.length > 1 && (
                    <label className="mx-1 mb-1 flex items-center gap-2 rounded-xl border border-[#d3e2f0] px-3 py-2 text-sm font-semibold"><ArrowLeftRight className="h-4 w-4 shrink-0" />
                      <select aria-label="Trocar de passaporte" value={current} disabled={switching} onChange={(e) => { onSwitch(e.target.value); setOpen(false); }} className="min-w-0 flex-1 bg-transparent">
                        {passports.map((p) => <option key={p.id} value={p.id}>Passaporte nº {p.titulo ?? '—'}{p.plan ? ` · ${p.plan}` : ''}</option>)}
                      </select></label>
                  )}
                  <button type="button" onClick={() => { setOpen(false); onLogout(); }} className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#b53a1d] hover:bg-[#fdeee9]"><LogOut className="h-4 w-4" />Sair</button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
// Sino: avisos de verdade (parcela vencida/vencendo, visita de hoje/próxima, contrato) — não leva mais direto para Pagamentos
type Aviso = { k: string; tone: 'bad' | 'warn' | 'info'; t: string; s?: string; to: string };
function NotifBell({ me, api, portalBase, mobile = false }: { me: Me | null; api: Api; portalBase: string; mobile?: boolean }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Aviso[] | null>(null);
  const overdue = me?.member.overdue_installments ?? 0;
  useEscClose(open, useCallback(() => setOpen(false), []));
  useEffect(() => {
    if (!open || list || !me) return;
    void (async () => {
      const out: Aviso[] = [];
      const [pr, vr] = await Promise.all([
        api<{ today: string; installments: Inst[] }>({ action: 'payments' }),
        me.features.visits ? api<{ today: string; visits: Visit[] }>({ action: 'visits' }) : Promise.resolve(null),
      ]);
      const today = (pr.ok ? pr.today : null) ?? new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
      if (overdue > 0) out.push({ k: 'venc', tone: 'bad', t: `${overdue} parcela(s) vencida(s)`, s: 'Pague para continuar entrando no parque.', to: 'pagamentos' });
      if (pr.ok) {
        const lim = new Date(Date.parse(`${today}T12:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
        for (const i of pr.installments.filter((x) => x.status === 'aberta' && x.due_date >= today && x.due_date <= lim).slice(0, 3)) {
          out.push({ k: `p${i.id}`, tone: 'warn', t: `${i.label || `Parcela ${i.number}`} vence ${i.due_date === today ? 'hoje' : `em ${fmtD(i.due_date)}`}`, s: brl(i.amount_cents), to: 'pagamentos' });
        }
      }
      if (vr && vr.ok) {
        const nx = vr.visits.filter((v) => v.status === 'agendada' && v.visit_date >= vr.today).sort((a, b) => a.visit_date.localeCompare(b.visit_date))[0];
        if (nx) out.push({ k: 'vis', tone: 'info', t: nx.visit_date === vr.today ? 'Sua visita é hoje!' : `Próxima visita: ${fmtD(nx.visit_date)}`, s: `${nx.people_count} pessoa(s)`, to: 'agendamento' });
      }
      if (me.member.contract_status && me.member.contract_status !== 'vigente') out.push({ k: 'ct', tone: 'warn', t: 'Contrato ainda não está ativo', s: 'Fale com a Central de Atendimento.', to: 'documentos' });
      setList(out);
    })();
  }, [open, list, me, api, overdue]);
  const dot = { bad: 'bg-[#ef3b30]', warn: 'bg-[#f6a400]', info: 'bg-[#1b5fc8]' };
  return (
    <div className={mobile ? '' : 'relative'}>
      <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} aria-label={overdue ? 'Avisos: parcela vencida' : 'Avisos'}
        className={`relative grid h-11 w-11 cursor-pointer place-items-center rounded-full text-[#0a2350] ${mobile ? 'bg-white shadow-md' : 'border border-[#d3e2f0] bg-white hover:bg-[#eef4fc]'}`}>
        <Bell className="h-5 w-5" />{overdue > 0 && <span className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-[#ef3b30] ring-2 ring-white" />}
      </button>
      {open && (
        <>
          <button type="button" aria-label="Fechar" className="fixed inset-0 z-[60] cursor-default" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Avisos" className={`z-[70] rounded-2xl border border-[#e1e8f1] bg-white p-2 text-[#0a2350] shadow-2xl ${mobile ? 'fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.5rem)]' : 'absolute right-0 top-full mt-2 w-80'}`}>
            <p className="px-3 pb-1 pt-1.5 font-display text-base font-bold">Avisos</p>
            {!list ? <div className="grid h-20 place-items-center"><Loader2 className="h-5 w-5 animate-spin text-[#1b5fc8]" /></div>
              : !list.length ? <p className="px-3 py-4 text-sm text-[#12243d]/65">Nenhum aviso por enquanto. Está tudo em dia! ✅</p>
                : list.map((a) => (
                  <Link key={a.k} to={`${portalBase}/${a.to}`} onClick={() => setOpen(false)} className="flex items-start gap-3 rounded-xl px-3 py-2.5 hover:bg-[#eef4fc]">
                    <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot[a.tone]}`} />
                    <span className="min-w-0"><span className="block text-sm font-bold">{a.t}</span>{a.s && <span className="block text-xs text-[#12243d]/65">{a.s}</span>}</span>
                  </Link>
                ))}
          </div>
        </>
      )}
    </div>
  );
}

function supportHref(me: Me | null) {
  const d = (me?.whatsapp ?? '').replace(/\D/g, '');
  return d.length >= 10 ? `https://wa.me/${d.startsWith('55') ? d : `55${d}`}` : null;
}
function MobileActions({ me, api, portalBase, ...rest }: NavProps & { api: Api }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex shrink-0 items-center gap-2 sm:hidden">
      <NotifBell me={me} api={api} portalBase={portalBase} mobile />
      <button type="button" aria-label="Minha conta" onClick={() => setOpen(true)} className="grid h-11 w-11 place-items-center rounded-full bg-white text-[#0a2350] shadow-md"><UserRound className="h-5 w-5" /></button>
      {open && <MoreSheet me={me} portalBase={portalBase} {...rest} onClose={() => setOpen(false)} />}
    </div>
  );
}
function MoreSheet({ me, portalBase, passports, current, switching, onSwitch, onLogout, onClose }: NavProps & { onClose: () => void }) {
  const wa = supportHref(me);
  const item = 'flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] font-semibold text-[#0a2350] active:bg-[#eef4fc]';
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-[#0a2350]/50 sm:hidden" onClick={onClose} role="dialog" aria-modal="true" aria-label="Mais opções">
      <div className="w-full rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[#d3e2f0]" />
        {me && <p className="px-3 pb-2 text-sm text-[#12243d]/60">{me.member.name}{me.member.titulo ? ` · nº ${me.member.titulo}` : ''}</p>}
        {passports.length > 1 && (
          <label className="mx-3 mb-2 flex items-center gap-2 rounded-xl border border-[#d3e2f0] px-3 py-2 text-sm font-semibold text-[#0a2350]"><ArrowLeftRight className="h-4 w-4 shrink-0" />
            <select aria-label="Trocar de passaporte" value={current} disabled={switching} onChange={(e) => { onSwitch(e.target.value); onClose(); }} className="min-w-0 flex-1 bg-transparent">
              {passports.map((p) => <option key={p.id} value={p.id}>Passaporte nº {p.titulo ?? '—'}{p.plan ? ` · ${p.plan}` : ''}</option>)}
            </select></label>
        )}
        <Link to={`${portalBase}/estacionamento`} onClick={onClose} className={item}><Car className="h-5 w-5 text-[#1b5fc8]" />Estacionamento</Link>
        <Link to={`${portalBase}/documentos`} onClick={onClose} className={item}><FileText className="h-5 w-5 text-[#1b5fc8]" />Meus documentos</Link>
        {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className={item}><Headset className="h-5 w-5 text-[#1b5fc8]" />Suporte e ajuda (WhatsApp)</a>}
        <button type="button" onClick={() => { onClose(); onLogout(); }} className={`${item} w-full text-[#b53a1d]`}><LogOut className="h-5 w-5" />Sair</button>
      </div>
    </div>
  );
}
function BottomNav({ active, ...p }: NavProps & { active: string }) {
  const [more, setMore] = useState(false);
  const tabs = [
    { to: 'inicio', t: 'Início', icon: Home },
    { to: 'agendamento', t: 'Agenda', icon: CalendarDays },
    { to: 'integrantes', t: 'Integrantes', icon: Users },
    { to: 'pagamentos', t: 'Pagamentos', icon: CreditCard },
  ] as const;
  const inMore = !tabs.some((t) => t.to === active);
  return (
    <>
      <nav aria-label="Navegação" className="fixed inset-x-0 bottom-0 z-50 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:hidden">
        <ul className="mx-auto grid max-w-md grid-cols-5 gap-0.5 rounded-3xl border border-[#e1e8f1] bg-white/95 p-1.5 shadow-[0_-4px_24px_rgba(10,35,80,.12)] backdrop-blur">
          {tabs.map((t) => {
            const on = active === t.to; const Icon = t.icon;
            return (
              <li key={t.to}>
                <Link to={`${p.portalBase}/${t.to}`} aria-current={on ? 'page' : undefined}
                  className={`flex flex-col items-center gap-0.5 rounded-2xl px-0.5 py-2 text-[10px] font-semibold leading-tight tracking-tight ${on ? 'bg-[#1b5fc8] text-white' : 'text-[#0a2350]'}`}>
                  <Icon className="h-5 w-5" strokeWidth={on ? 2.2 : 1.8} /><span className="w-full overflow-hidden text-clip whitespace-nowrap text-center">{t.t}</span>
                </Link>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setMore(true)} className={`flex w-full flex-col items-center gap-0.5 rounded-2xl px-0.5 py-2 text-[10px] font-semibold leading-tight tracking-tight ${inMore ? 'bg-[#1b5fc8] text-white' : 'text-[#0a2350]'}`}>
              <Menu className="h-5 w-5" /><span>Mais</span>
            </button>
          </li>
        </ul>
      </nav>
      {more && <MoreSheet {...p} onClose={() => setMore(false)} />}
    </>
  );
}
type Api = <T>(body: Record<string, unknown>) => Promise<Resp<T>>;
const Loading = () => <div className="grid h-40 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-[#1b5fc8]" /></div>;

// ---------------------------------------------------------------- início
function Inicio({ me, api, logo, actions }: { me: Me | null; api: Api; logo: string; actions: ReactNode }) {
  const nav = useNavigate();
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    if (window.matchMedia('(min-width: 640px)').matches) return; // computador: a foto vem do topo fixo (DesktopHeader)
    void api<{ people: Array<{ id: string; photo: { url: string | null; status: string } | null }> }>({ action: 'people' }).then((r) => { if (r.ok) setPhoto(r.people.find((p) => p.id === 'titular')?.photo?.url ?? null); });
  }, [api]);
  if (!me) return <div className="pt-4 sm:pt-0"><Panel><Loading /></Panel></div>;
  const m = me.member;
  const valid = !!m.valid_until && m.valid_until >= new Date().toISOString().slice(0, 10) && !['encerrado'].includes(m.contract_status);
  const wa = supportHref(me);
  const tiles: Array<{ t: string; icon: typeof Home; to?: string; href?: string | null; off?: string }> = [
    { t: 'Meus Agendamentos', icon: CalendarDays, to: 'agendamento' },
    { t: 'Integrantes do Plano', icon: Users, to: 'integrantes' },
    { t: 'Pagamentos e Faturas', icon: CreditCard, to: 'pagamentos' },
    { t: 'Meus Documentos', icon: FileText, to: 'documentos' },
    { t: 'Estacionamento', icon: Car, to: 'estacionamento', off: me.features.parking ? undefined : 'Em breve' },
    { t: 'Suporte e Ajuda', icon: Headset, href: wa, off: wa ? undefined : 'Em breve' },
  ];
  return (
    <>
    {/* ------------------------------ celular: no modelo de app (herói com foto do parque, cartão do plano, atalhos, barra embaixo) */}
    <div className="sm:hidden">
      <div className="relative -mx-3 overflow-hidden px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <img src="/site/img/complexo-toboaguas-p.jpg" alt="" className="absolute inset-0 h-full w-full object-cover object-[70%_center]" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0a3a8c]/95 via-[#1b5fc8]/70 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#f6f7fb] to-transparent" />
        <div className="relative flex items-start justify-between gap-3">
          <LogoBox src={logo} className="h-14 drop-shadow-lg" />
          {actions}
        </div>
        <p className="relative mt-4 font-display text-[28px] font-bold leading-tight drop-shadow">Olá, {m.first_name}! 👋</p>
        <p className="relative text-[15px] text-white/90">Bem-vindo ao Portal do Associado</p>
      </div>
      <div className="relative -mt-12 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0a3a8c] to-[#1b5fc8] p-4 text-white shadow-xl">
        <div className="flex items-center gap-3">
          <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl border border-white/40 bg-white/10">
            {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-8 w-8" strokeWidth={1.5} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 font-display text-lg font-bold leading-tight">{m.name}</p>
            <p className="mt-0.5 flex items-start gap-1.5 text-sm font-bold leading-tight text-[#f6c60e]"><Star className="h-4 w-4 shrink-0 fill-[#f6c60e]" /><span>{m.plan ?? 'AMAI'}</span></p>
          </div>
          {m.titulo && <span className="shrink-0 self-start whitespace-nowrap rounded-full border-2 border-[#f6c60e] px-2 py-0.5 text-xs font-bold text-[#f6c60e]">Título: {m.titulo}</span>}
        </div>
        <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-2xl bg-white px-3 py-3 text-[#0a2350]">
          <div className="flex min-w-0 items-center gap-2">
            <CalendarDays className="h-6 w-6 shrink-0 text-[#1b5fc8]" />
            <div className="min-w-0"><p className="text-xs text-[#12243d]/60">Válido até</p><p className="font-bold">{fmtD(m.valid_until)}</p>
              <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold text-white ${valid ? 'bg-[#27b24a]' : 'bg-[#8a9dc4]'}`}><span className="h-1.5 w-1.5 rounded-full bg-white" />{valid ? 'Ativo' : 'Inativo'}</span></div>
          </div>
          <span className="h-10 w-px bg-[#e1e8f1]" />
          <div className="flex min-w-0 items-center gap-2">
            <Users className="h-6 w-6 shrink-0 text-[#1b5fc8]" />
            <div className="min-w-0"><p className="text-xs text-[#12243d]/60">Pessoas no plano</p><p className="font-bold">{m.people ?? 1} {(m.people ?? 1) === 1 ? 'pessoa' : 'pessoas'}</p></div>
          </div>
        </div>
      </div>
      {m.overdue_installments > 0 && (
        <button type="button" onClick={() => nav('../pagamentos')} className="mt-4 flex w-full items-center gap-2 rounded-2xl border border-[#ef5b35]/30 bg-[#ef5b35]/10 px-4 py-3 text-left text-sm font-semibold text-[#b53a1d]">
          <CircleAlert className="h-4 w-4 shrink-0" />Você tem {m.overdue_installments} parcela(s) vencida(s). Toque para pagar.
        </button>
      )}
      {me.features.visits && (
        <button type="button" onClick={() => nav('../agendamento')} className="mt-4 flex h-16 w-full items-center gap-3 rounded-2xl bg-gradient-to-b from-[#2fbf4f] to-[#1f9a3c] px-5 font-display text-xl font-bold text-white shadow-lg active:scale-[.99]">
          <CalendarCheck className="h-7 w-7" /><span className="flex-1 text-center">Agendar Visita</span><ChevronRight className="h-6 w-6" />
        </button>
      )}
      <ul className="mt-4 grid grid-cols-3 gap-2.5">
        {tiles.map((t) => {
          const Icon = t.icon;
          const body = (<><Icon className={`h-8 w-8 ${t.off ? 'text-[#8a9dc4]' : 'text-[#1b5fc8]'}`} strokeWidth={1.6} />
            <span className={`text-[13px] font-bold leading-tight ${t.off ? 'text-[#12243d]/55' : 'text-[#0a2350]'}`}>{t.t}</span>
            {t.off && <span className="text-[11px] text-[#12243d]/50">({t.off})</span>}</>);
          const cls = `flex h-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-[#e6ebf2] px-1.5 py-3.5 text-center shadow-sm ${t.off ? 'bg-[#f2f4f8]' : 'bg-white active:bg-[#eef4fc]'}`;
          return (
            <li key={t.t}>
              {t.off ? <div className={cls} aria-disabled="true">{body}</div>
                : t.href ? <a href={t.href} target="_blank" rel="noopener noreferrer" className={cls}>{body}</a>
                  : <Link to={`../${t.to}`} className={cls}>{body}</Link>}
            </li>
          );
        })}
      </ul>
    </div>
    {/* ------------------------------ computador (≥ 640 px): saudação, cartão do plano, atalhos, próximas visitas e últimos pagamentos */}
    <DesktopHome me={me} api={api} />
    <EntryQr api={api} />
    {/* faixa do plano: só no celular — no computador repetia o que o cartão e os quadros já mostram (04/12/2026) */}
    <div className="relative mt-4 overflow-hidden rounded-3xl bg-[#0a3a8c] p-5 text-white shadow-lg sm:hidden">
      <img src="/portal/faixa-p.jpg" srcSet="/portal/faixa-p.jpg 640w, /portal/faixa.jpg 1086w" sizes="(min-width: 640px) 60vw, 100vw" alt="" className="absolute inset-y-0 right-0 h-full w-3/5 object-cover object-[30%_45%]" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#0a3a8c] via-[#0a3a8c]/90 to-transparent" />
      <div className="relative max-w-[70%] sm:max-w-[55%]">
        <p className="font-display text-xl font-bold leading-tight sm:text-2xl">Aproveite ao máximo o seu <span className="text-[#f6c60e]">{m.plan ?? 'AMAI'}</span>!</p>
        <ul className="mt-2 space-y-1.5 text-sm">
          {['Agendamento online', 'QR Code de entrada', 'Pagamento pelo Pix'].map((x) => <li key={x} className="flex items-center gap-2 sm:text-[15px]"><CircleCheck className="h-5 w-5 shrink-0 fill-[#27b24a] text-white" />{x}</li>)}
        </ul>
      </div>
    </div>
    </>
  );
}

type HomeTile = { t: string; icon: typeof Home; to?: string; href?: string | null; off?: string };
// Topo FIXO do portal no computador: saudação, cartão do plano e atalhos. Fica em todas as telas — clicar num atalho só troca
// o conteúdo de baixo (sem tela nova e sem botão de voltar). O atalho da tela aberta fica marcado.
function DesktopHeader({ me, api, portalBase, active }: { me: Me; api: Api; portalBase: string; active: string }) {
  const m = me.member;
  const [photo, setPhoto] = useState<string | null>(null);
  // busca a foto de novo ao trocar de tela (troca/aprovação da foto em Integrantes aparece no cartão)
  useEffect(() => {
    if (!window.matchMedia('(min-width: 640px)').matches) return;
    void api<{ people: Array<{ id: string; photo: { url: string | null; status: string } | null }> }>({ action: 'people' }).then((r) => { if (r.ok) setPhoto(r.people.find((p) => p.id === 'titular')?.photo?.url ?? null); });
  }, [api, active]);
  const valid = !!m.valid_until && m.valid_until >= new Date().toISOString().slice(0, 10) && !['encerrado'].includes(m.contract_status);
  const tileList: HomeTile[] = [
    ...(me.features.visits ? [{ t: 'Agendar Visita', icon: CalendarCheck, to: 'agendamento' }] : []),
    { t: 'Integrantes do Plano', icon: Users, to: 'integrantes' },
    { t: 'Pagamentos e Faturas', icon: CreditCard, to: 'pagamentos' },
    { t: 'Meus Documentos', icon: FileText, to: 'documentos' },
    { t: 'Estacionamento', icon: Car, to: 'estacionamento', off: me.features.parking ? undefined : 'Em breve' },
  ];
  return (
    <div className="hidden sm:block">
      <div className="relative">
        {/* foto do parque atrás da saudação e à direita do cartão (04/12/2026, modelo do Gabriel) */}
        <img src="/site/img/complexo-toboaguas.jpg" alt="" aria-hidden="true"
          className="pointer-events-none absolute -right-6 -top-6 hidden h-[calc(100%+1.5rem)] w-[36%] rounded-bl-[56px] object-cover object-[center_45%] [mask-image:linear-gradient(to_right,transparent,black_45%)] lg:block lg:-right-8" />
        <div className="relative">
          <p className="font-display text-[28px] font-bold text-[#0a2350]">Olá, {m.first_name}! 👋</p>
          <p className="text-[15px] text-[#12243d]/65">Confira o resumo do seu plano AMAI Park.</p>
        </div>
        {m.overdue_installments > 0 && active !== 'pagamentos' && (
          <Link to={`${portalBase}/pagamentos`} className="relative mt-4 flex w-full items-center gap-2 rounded-2xl border border-[#ef5b35]/30 bg-[#ef5b35]/10 px-4 py-3 text-left text-sm font-semibold text-[#b53a1d] lg:max-w-[72%]">
            <CircleAlert className="h-4 w-4 shrink-0" />Você tem {m.overdue_installments} parcela(s) vencida(s). Clique para pagar.
          </Link>
        )}
        {/* cartão do plano: foto, nome, plano e título | válido até e pessoas (o plano já está em amarelo — não repete) */}
        <div className="relative mt-5 flex flex-col gap-5 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0a3a8c] via-[#1452b4] to-[#1b5fc8] p-6 text-white shadow-xl md:flex-row md:items-center lg:max-w-[72%] lg:p-7">
          <div className="flex min-w-0 flex-1 items-center gap-5">
            <span className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-3xl border-2 border-white/40 bg-white/10">
              {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-11 w-11" strokeWidth={1.4} />}
            </span>
            <div className="min-w-0">
              <p className="line-clamp-2 font-display text-2xl font-bold leading-tight">{m.name}</p>
              <p className="mt-1 flex items-center gap-1.5 text-[15px] font-bold text-[#f6c60e]"><Star className="h-4 w-4 shrink-0 fill-[#f6c60e]" />{m.plan ?? 'AMAI'}</p>
              {m.titulo && <span className="mt-2 inline-block rounded-full border-2 border-[#f6c60e] px-2.5 py-0.5 text-xs font-bold text-[#f6c60e]">Título: {m.titulo}</span>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-4 md:border-l md:border-white/25 md:pl-6">
            <div className="flex items-center gap-3">
              <CalendarDays className="h-8 w-8 shrink-0 text-white/90" strokeWidth={1.6} />
              <div><p className="text-xs text-white/75">Válido até</p><p className="text-xl font-bold">{fmtD(m.valid_until)}</p>
                <span className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold text-white ${valid ? 'bg-[#27b24a]' : 'bg-[#8a9dc4]'}`}>{valid ? <CircleCheck className="h-3 w-3" /> : null}{valid ? 'Ativo' : 'Inativo'}</span></div>
            </div>
            <div className="flex items-center gap-3">
              <Users className="h-8 w-8 shrink-0 text-white/90" strokeWidth={1.6} />
              <div><p className="text-xs text-white/75">Pessoas no plano</p><p className="text-xl font-bold">{m.people ?? 1} {(m.people ?? 1) === 1 ? 'pessoa' : 'pessoas'}</p></div>
            </div>
          </div>
        </div>
      </div>
      {/* atalhos */}
      <ul className="mt-5 grid grid-cols-3 gap-3 lg:grid-cols-5">
        {tileList.map((t, i) => {
          const Icon = t.icon;
          const green = i === 0 && t.to === 'agendamento';
          const on = t.to === active;
          const cls = `flex h-full min-h-[118px] flex-col items-center justify-center gap-2 rounded-2xl border px-3 py-4 text-center shadow-sm transition-colors ${green ? `border-transparent bg-gradient-to-b from-[#2fbf4f] to-[#1f9a3c] text-white hover:brightness-105 ${on ? 'ring-4 ring-[#1f9a3c]/30' : ''}` : t.off ? 'border-[#e6ebf2] bg-[#f2f4f8]' : on ? 'border-2 border-[#1b5fc8] bg-[#eaf1fb]' : 'border-[#e6ebf2] bg-white hover:border-[#1b5fc8]/50'}`;
          const body = (<><Icon className={`h-8 w-8 ${green ? 'text-white' : t.off ? 'text-[#8a9dc4]' : 'text-[#1b5fc8]'}`} strokeWidth={1.6} />
            <span className={`text-sm font-bold leading-tight ${green ? 'text-white' : t.off ? 'text-[#12243d]/55' : 'text-[#0a2350]'}`}>{t.t}</span>
            {t.off && <span className="text-xs text-[#12243d]/50">({t.off})</span>}</>);
          return <li key={t.t}>{t.off ? <div className={cls} aria-disabled="true">{body}</div> : <Link to={`${portalBase}/${t.to}`} state={{ keepScroll: true }} aria-current={on ? 'page' : undefined} className={cls}>{body}</Link>}</li>;
        })}
      </ul>
    </div>
  );
}

// Início (computador): quadros de baixo (04/12/2026, modelos do Gabriel, sem repetir o que já está no topo):
// Próxima visita + Integrantes do plano | Pagamentos (pago + próximas, com "Pagar agora") | Meus documentos (abre aqui mesmo)
function DesktopHome({ me, api }: { me: Me; api: Api }) {
  const [visits, setVisits] = useState<{ today: string; list: Visit[] } | null>(null);
  const [pays, setPays] = useState<{ today: string; list: Inst[] } | null>(null);
  const [people, setPeople] = useState<PersonPhoto[] | null>(null);
  const [docs, setDocs] = useState<PortalDoc[] | null>(null);
  const viewer = useDocOpener(api);
  useEffect(() => {
    if (!window.matchMedia('(min-width: 640px)').matches) return; // celular não mostra estes quadros
    if (me.features.visits) void api<{ visits: Visit[]; today: string }>({ action: 'visits' }).then((r) => { if (r.ok) setVisits({ today: r.today, list: r.visits }); });
    else setVisits({ today: '', list: [] });
    void api<{ installments: Inst[]; today?: string }>({ action: 'payments' }).then((r) => { if (r.ok) setPays({ today: r.today ?? new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10), list: r.installments }); });
    void api<{ people: PersonPhoto[] }>({ action: 'people' }).then((r) => { if (r.ok) setPeople(r.people); });
    void api<{ docs: PortalDoc[] }>({ action: 'docs' }).then((r) => { if (r.ok) setDocs(r.docs); });
  }, [api, me.features.visits]);
  const next = visits ? visits.list.filter((v) => v.status === 'agendada' && v.visit_date >= visits.today).sort((a, b) => a.visit_date.localeCompare(b.visit_date)).slice(0, 2) : null;
  // último pago + as próximas em aberto (a vencida primeiro)
  const payRows = pays ? [
    ...pays.list.filter((i) => i.status === 'paga').sort((a, b) => (b.paid_at ?? b.due_date).localeCompare(a.paid_at ?? a.due_date)).slice(0, 1),
    ...pays.list.filter((i) => i.status === 'aberta').sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 3),
  ] : null;
  const hasOpen = !!pays?.list.some((i) => i.status === 'aberta');
  const month = (d: string) => { const t = new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
  const card = 'rounded-3xl border border-[#e6ebf2] bg-white p-5 shadow-sm lg:p-6';
  const head = (icon: ReactNode, t: string, link?: { to: string; t: string }) => (
    <div className="flex items-center gap-2">{icon}<h2 className="min-w-0 flex-1 font-display text-lg font-bold text-[#0a2350]">{t}</h2>
      {link && <Link to={link.to} state={{ keepScroll: true }} className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-[#1b5fc8] hover:underline">{link.t}<ArrowRight className="h-4 w-4" /></Link>}</div>
  );
  const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  return (
    <div className="hidden sm:block">
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4">
          {/* próxima visita */}
          <section className={card}>
            {head(<CalendarDays className="h-5 w-5 text-[#1b5fc8]" />, 'Próxima visita', next?.length ? { to: '../agendamento', t: 'Ver todas' } : undefined)}
            {!me.features.visits ? <p className="mt-4 text-sm text-[#12243d]/60">O agendamento de visitas ainda não está ligado.</p>
              : next === null ? <Loading />
                : next.length === 0 ? (
                  <div className="mt-3">
                    <p className="text-sm text-[#12243d]/65">Você ainda não possui um agendamento.</p>
                    <Link to="../agendamento" state={{ keepScroll: true }} className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#1b5fc8] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#10366f]"><CalendarCheck className="h-4 w-4" />Agendar visita</Link>
                  </div>
                ) : (
                  <ul className="mt-4 flex flex-col gap-2.5">
                    {next.map((v) => (
                      <li key={v.id} className="flex items-center gap-3 rounded-2xl border border-[#e1e8f1] px-4 py-3">
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#1b5fc8] text-white"><span className="text-center leading-none"><span className="block text-lg font-bold">{v.visit_date.slice(8, 10)}</span><span className="text-[10px] uppercase">{new Date(`${v.visit_date}T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' }).replace('.', '')}</span></span></span>
                        <div className="min-w-0 flex-1"><p className="font-bold capitalize text-[#0a2350]">{weekday(v.visit_date)}{v.visit_date === visits?.today ? ' · hoje' : ''}</p><p className="truncate text-xs text-[#12243d]/60">{v.people_count} {v.people_count === 1 ? 'pessoa' : 'pessoas'}{v.people?.length ? ` · ${v.people.map((x) => x.name.split(' ')[0]).join(', ')}` : ''}</p></div>
                      </li>
                    ))}
                  </ul>
                )}
          </section>
          {/* integrantes */}
          <section className={card}>
            {head(<Users className="h-5 w-5 text-[#1b5fc8]" />, 'Integrantes do plano', { to: '../integrantes', t: 'Gerenciar' })}
            {people === null ? <Loading /> : (
              <>
                <p className="mt-1 text-sm text-[#12243d]/60">{people.length} {people.length === 1 ? 'pessoa cadastrada' : 'pessoas cadastradas'}</p>
                <ul className="mt-4 flex flex-wrap gap-4">
                  {people.slice(0, 5).map((p) => (
                    <li key={p.id} className="flex w-[76px] flex-col items-center text-center">
                      <span className="relative grid h-14 w-14 place-items-center overflow-hidden rounded-full bg-[#eaf1fb] text-sm font-bold text-[#1b5fc8]">
                        {p.photo?.url ? <img src={p.photo.url} alt="" className="h-full w-full object-cover" /> : initials(p.name)}
                      </span>
                      <span className="mt-1.5 line-clamp-2 text-xs font-semibold leading-tight text-[#0a2350]">{p.name.split(' ')[0]}</span>
                      <span className={`mt-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${p.id === 'titular' ? 'bg-[#27b24a]/12 text-[#1f7a37]' : 'bg-[#eaf1fb] text-[#1b5fc8]'}`}>{p.id === 'titular' ? 'Titular' : 'Dependente'}</span>
                    </li>
                  ))}
                  {people.length > 5 && <li className="grid h-14 w-14 place-items-center rounded-full bg-[#f2f6fb] text-sm font-bold text-[#12243d]/60">+{people.length - 5}</li>}
                </ul>
              </>
            )}
          </section>
        </div>
        {/* pagamentos */}
        <section className={card}>
          {head(<CreditCard className="h-5 w-5 text-[#1b5fc8]" />, 'Pagamentos', { to: '../pagamentos', t: 'Ver todos' })}
          {payRows === null ? <Loading /> : payRows.length === 0 ? (
            <div className="mt-4 flex flex-col items-center rounded-2xl bg-[#f6f9fd] px-4 py-7 text-center">
              <FolderOpen className="h-8 w-8 text-[#12243d]/35" strokeWidth={1.5} />
              <p className="mt-2 text-sm font-bold text-[#0a2350]">Nenhuma parcela</p>
              <p className="text-xs text-[#12243d]/60">Suas parcelas e pagamentos aparecem aqui.</p>
            </div>
          ) : (
            <ul className="mt-4 flex flex-col gap-2.5">
              {payRows.map((i) => {
                const paid = i.status === 'paga';
                const late = !paid && !!pays && i.due_date < pays.today;
                return (
                  <li key={i.id} className="flex items-center gap-3 rounded-2xl border border-[#e1e8f1] px-3.5 py-3">
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${paid ? 'bg-[#43a83c]/12 text-[#2b7a26]' : late ? 'bg-[#ef5b35]/12 text-[#b53a1d]' : 'bg-[#f6c60e]/20 text-[#a26b00]'}`}>{paid ? <CircleCheck className="h-5 w-5" /> : late ? <CircleAlert className="h-5 w-5" /> : <CalendarDays className="h-4 w-4" />}</span>
                    <div className="min-w-0 flex-1"><p className="truncate font-bold text-[#0a2350]">{i.label ?? month(i.due_date)}</p><p className="text-xs text-[#12243d]/60">{paid ? `Pago em ${fmtD(i.paid_at ?? i.due_date)}` : `Vence em ${fmtD(i.due_date)}`}</p></div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="font-bold tabular-nums text-[#0a2350]">{brl(i.amount_cents)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${paid ? 'bg-[#43a83c]/10 text-[#2b7a26]' : late ? 'bg-[#ef5b35]/10 text-[#b53a1d]' : 'bg-[#eaf1fb] text-[#1b5fc8]'}`}>{paid ? 'Pago' : late ? 'Vencida' : 'Em aberto'}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {hasOpen && <Link to="../pagamentos" state={{ keepScroll: true }} className="mt-4 flex h-11 items-center justify-center gap-2 rounded-full border-2 border-[#1b5fc8] text-sm font-bold text-[#1b5fc8] hover:bg-[#eaf1fb]"><CreditCard className="h-4 w-4" />Pagar agora</Link>}
        </section>
        {/* documentos: abre aqui mesmo */}
        <section className={card}>
          {head(<FileText className="h-5 w-5 text-[#1b5fc8]" />, 'Meus documentos', { to: '../documentos', t: 'Ver todos' })}
          <Err m={viewer.err} />
          {docs === null ? <Loading /> : docs.length === 0 ? <p className="mt-4 text-sm text-[#12243d]/60">Nenhum documento disponível ainda.</p> : (
            <ul className="mt-4 flex flex-col gap-2.5">
              {docs.map((d) => (
                <li key={d.kind} className="flex items-center gap-3 rounded-2xl border border-[#e1e8f1] px-3.5 py-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#eaf1fb] text-[#1b5fc8]">{docIcon(d.kind)}</span>
                  <div className="min-w-0 flex-1"><p className="truncate font-bold text-[#0a2350]">{d.title}</p><p className="line-clamp-1 text-xs text-[#12243d]/60">{d.description}</p></div>
                  <button type="button" onClick={() => void viewer.open(d.kind)} className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[#b9d0ee] px-3.5 py-1.5 text-xs font-bold text-[#1b5fc8] hover:bg-[#eaf1fb]">
                    {viewer.busy === d.kind ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}Visualizar</button>
                </li>
              ))}
            </ul>
          )}
          {viewer.node}
        </section>
      </div>
    </div>
  );
}

// QR de entrada na catraca (só aparece com "Entrada por QR Code" ligado no CRM)
type EntryPerson = { id: string; name: string; qr: string | null; when: string; can_issue: boolean; expires_at: string | null; used_today: boolean };
// QR de entrada de USO ÚNICO: o sócio gera no dia da visita, passa na catraca e ele acaba (gerar de novo troca o código).
function EntryQr({ api }: { api: Api }) {
  const [d, setD] = useState<{ today: string; people: EntryPerson[] } | null>(null);
  const [open, setOpen] = useState<{ name: string; qr: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    void api<{ enabled: boolean; today: string; people: EntryPerson[] }>({ action: 'entry_qr' }).then((r) => { if (r.ok && r.enabled) setD({ today: r.today, people: r.people }); });
  }, [api]);
  useEffect(load, [load]);
  if (!d?.people.length) return null;
  const whenTxt = (p: EntryPerson) => p.when === 'free' ? 'Pode gerar hoje' : p.when === 'no_visit' ? 'Marque uma visita para usar'
    : p.when === 'blocked' ? 'Bloqueado — fale com o parque' : p.when === d.today ? 'Visita hoje' : `Visita em ${p.when.split('-').reverse().join('/')} — gere no dia`;
  const issue = async (p: EntryPerson) => {
    if (p.qr && !window.confirm('Gerar um QR novo? O anterior deixa de valer.')) return;
    setBusy(p.id); setMsg(null);
    const r = await api<{ qr: string }>({ action: 'entry_qr_issue', person: p.id });
    setBusy(null);
    if (!r.ok) return setMsg(r.error);
    setOpen({ name: p.name, qr: r.qr });
    load();
  };
  return (
    <div className="mt-4 rounded-2xl border border-[#e1e8f1] bg-white p-4 sm:p-5">
      <p className="font-display text-lg font-bold text-[#0a2350]">QR Code de entrada</p>
      <p className="mt-0.5 text-sm text-[#12243d]/60">Gere no dia da visita, na hora de entrar. Cada QR vale UMA entrada, só hoje, e só para a pessoa dele — depois de passar na catraca ele deixa de valer.</p>
      {msg && <p className="mt-2 rounded-lg bg-[#fdeee9] px-3 py-2 text-sm text-[#b53a1d]">{msg}</p>}
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {d.people.map((p) => (
          <li key={p.id} className="flex items-center gap-3 rounded-xl border border-[#e1e8f1] px-3 py-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#eaf1fb] text-[#1b5fc8]"><IdCard className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1"><span className="line-clamp-2 block break-words text-sm font-bold text-[#0a2350]">{p.name}</span>
              <span className={`block text-xs ${p.can_issue ? 'text-[#2f8a2a]' : 'text-[#b53a1d]'}`}>{p.qr ? 'QR ativo — vale 1 entrada hoje' : p.used_today ? 'Já entrou hoje' : whenTxt(p)}</span></span>
            {p.qr ? (
              <button type="button" onClick={() => setOpen({ name: p.name, qr: p.qr! })} className="shrink-0 rounded-full bg-[#1b5fc8] px-3 py-1.5 text-xs font-bold text-white">Mostrar</button>
            ) : p.can_issue ? (
              <button type="button" disabled={busy === p.id} onClick={() => void issue(p)} className="shrink-0 rounded-full bg-[#1b5fc8] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">{busy === p.id ? 'Gerando…' : 'Gerar QR'}</button>
            ) : null}
          </li>
        ))}
      </ul>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#0a2350]/70 p-4" onClick={() => setOpen(null)} role="dialog" aria-modal="true" aria-label={`QR de ${open.name}`}>
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <p className="font-display text-lg font-bold text-[#0a2350]">{open.name}</p>
            <p className="text-sm text-[#12243d]/60">Vale 1 entrada, só hoje</p>
            <EntryQrCode code={open.qr} />
            <p className="text-xs text-[#12243d]/55">Aumente o brilho da tela e aproxime da câmera da catraca. Acabou de gerar? Espere uns 30 segundos para a catraca reconhecer.</p>
            <button type="button" onClick={() => setOpen(null)} className="mt-4 h-11 w-full rounded-full bg-[#1b5fc8] font-bold text-white">Fechar</button>
          </div>
        </div>
      )}
    </div>
  );
}
function EntryQrCode({ code }: { code: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(code); q.make(); return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }); }, [code]);
  return <div className="mx-auto my-4 w-64 max-w-full [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// ---------------------------------------------------------------- agendamento
interface Person { id: string; name: string; kind: string; relationship: string }
interface Visit { id: string; visit_date: string; people: Array<{ name: string }>; people_count: number; status: string; reschedule_to?: string | null; reschedule_fee_cents?: number | null; reschedule_pix?: string | null; rescheduled_from?: string | null }
function Agendamento({ api, me }: { api: Api; me: Me | null }) {
  const [tab, setTab] = useState<'novo' | 'meus'>('novo');
  const [d, setD] = useState<{ visits: Visit[]; today: string; rules: { enabled: boolean; days_ahead: number; closed_weekdays: number[]; reschedule_fee_cents?: number }; people: Person[] } | null>(null);
  const [newDate, setNewDate] = useState('');
  const [resch, setResch] = useState(false);
  const [date, setDate] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const load = useCallback(() => { void api<NonNullable<typeof d>>({ action: 'visits' }).then((r) => { if (r.ok) { setD(r); setDate((x) => x || r.today); setSel((s) => (s.length ? s : r.people.map((p) => p.id))); } }); }, [api]);
  useEffect(load, [load]);
  if (!d) return <Panel><Loading /></Panel>;
  const max = new Date(Date.parse(`${d.today}T12:00:00Z`) + d.rules.days_ahead * 86400e3).toISOString().slice(0, 10);
  const book = async () => {
    setBusy(true); setMsg(null);
    const r = await api({ action: 'book_visit', date, people: sel });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, t: r.error });
    setMsg({ ok: true, t: `Visita agendada para ${fmtD(date)}.` }); load();
  };
  const cancel = async (id: string) => {
    if (!window.confirm('Cancelar esta visita?')) return;
    const r = await api({ action: 'cancel_visit', id });
    setMsg(r.ok ? { ok: true, t: 'Visita cancelada. Você já pode marcar outra.' } : { ok: false, t: r.error }); setResch(false); load();
  };
  const reschedule = async (id: string) => {
    setBusy(true); setMsg(null);
    const r = await api<{ done: boolean; pix_payload: string | null; fee_cents: number }>({ action: 'reschedule_visit', id, date: newDate });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, t: r.error });
    setResch(false);
    setMsg(r.done ? { ok: true, t: `Visita reagendada para ${fmtD(newDate)}.` } : { ok: true, t: `Pague o Pix da taxa (${brl(r.fee_cents)}) para confirmar a nova data ${fmtD(newDate)}.` });
    load();
  };
  // um agendamento por vez: a visita marcada (hoje ou à frente) aparece no lugar do formulário
  const next = d.visits.filter((v) => v.status === 'agendada' && v.visit_date >= d.today).sort((a, b) => a.visit_date.localeCompare(b.visit_date))[0] ?? null;
  const fee = d.rules.reschedule_fee_cents ?? 0;
  const ST: Record<string, string> = { agendada: 'Agendada', cancelada: 'Cancelada', compareceu: 'Compareceu', faltou: 'Não compareceu' };
  return (
    <Panel>
      <Title t="Agendamento" s="Realize o agendamento para a sua visita. É um agendamento por vez: depois da visita (a partir do dia seguinte) você marca a próxima." />
      <div className="rounded-2xl border border-[#e1e8f1] bg-white p-4 sm:p-6">
        <div role="tablist" className="mb-5 flex gap-6 border-b border-[#eef2f7]">
          {([['novo', 'Novo Agendamento'], ['meus', 'Meus Agendamentos']] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => { setTab(k); setMsg(null); }}
              className={`-mb-px cursor-pointer border-t-[3px] px-1.5 pb-2.5 pt-2 text-sm ${tab === k ? 'border-[#f07c1e] text-[#f07c1e]' : 'border-transparent text-[#12243d]/80'}`}>{l}</button>
          ))}
        </div>
        {tab === 'novo' ? (
          !d.rules.enabled || !me?.features.visits ? <p className="text-sm text-[#12243d]/70">O agendamento pelo portal está fechado no momento. Fale com a Central de Atendimento.</p> : next ? (
            <div className="max-w-xl">
              <div className="rounded-xl border border-[#1b5fc8]/25 bg-[#f2f6fb] p-4">
                <p className="text-sm text-[#12243d]/70">Sua visita marcada</p>
                <p className="mt-0.5 font-display text-2xl font-bold text-[#0a2350]">{fmtD(next.visit_date)}</p>
                <p className="mt-1 text-sm text-[#12243d]/70">{next.people.map((p) => p.name.split(' ')[0]).join(', ')}</p>
                {next.reschedule_to && next.reschedule_pix && (
                  <div className="mt-3 rounded-lg bg-white p-3 text-sm">
                    <p className="font-semibold text-[#0a2350]">Reagendamento para {fmtD(next.reschedule_to)} aguardando o Pix da taxa ({brl(next.reschedule_fee_cents ?? 0)}).</p>
                    <PixBox payload={next.reschedule_pix} />
                  </div>
                )}
                {!resch ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={`${btnBlue} h-9 px-5 text-xs`} onClick={() => { setResch(true); setNewDate(''); setMsg(null); }}>Reagendar{fee > 0 ? ` (taxa ${brl(fee)})` : ''}</button>
                    <button type="button" className="inline-flex h-9 cursor-pointer items-center rounded-full border border-[#ef5b35]/50 px-5 text-xs font-bold text-[#b53a1d] hover:bg-[#ef5b35]/5" onClick={() => void cancel(next.id)}>Cancelar visita</button>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <label className="text-sm text-[#12243d]">Nova data
                      <input type="date" className={`${inputCls} mt-1 h-10 max-w-[200px]`} min={d.today} max={max} value={newDate} onChange={(e) => setNewDate(e.target.value)} /></label>
                    <button type="button" className={`${btnBlue} h-10 px-5 text-xs`} disabled={busy || !newDate} onClick={() => void reschedule(next.id)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{fee > 0 ? `Gerar Pix da taxa (${brl(fee)})` : 'Confirmar nova data'}</button>
                    <button type="button" className="h-10 px-3 text-xs font-bold text-[#12243d]/70" onClick={() => setResch(false)}>Voltar</button>
                  </div>
                )}
              </div>
              {msg && <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm font-semibold ${msg.ok ? 'bg-[#43a83c]/10 text-[#2b7a26]' : 'bg-[#ef5b35]/10 text-[#b53a1d]'}`}>{msg.t}</p>}
              <p className="mt-3 text-xs text-[#12243d]/55">É um agendamento por vez. Depois da visita (a partir do dia seguinte) você marca a próxima.</p>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <label className="text-sm text-[#12243d]">Data agendamento
                <input type="date" className={`${inputCls} [@media(max-height:820px)]:h-10 mt-1 max-w-sm`} min={d.today} max={max} value={date} onChange={(e) => { setDate(e.target.value); setMsg(null); }} />
                {d.rules.closed_weekdays.length > 0 && <span className="mt-1 block text-xs text-[#12243d]/55">O parque não abre: {d.rules.closed_weekdays.map((w) => ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][w]).join(', ')}.</span>}
              </label>
              <div>
                <p className="flex items-center gap-2 border-b border-[#eef2f7] pb-2 text-sm font-bold text-[#0a2350]"><Users className="h-4 w-4" />Integrantes presentes nessa visita</p>
                <ul className="mt-2 flex flex-col">
                  {d.people.map((p) => {
                    const on = sel.includes(p.id);
                    return (
                      <li key={p.id} className="flex items-center gap-3 py-2">
                        <button type="button" role="switch" aria-checked={on} aria-label={p.name} onClick={() => setSel((s) => (on ? s.filter((x) => x !== p.id) : [...s, p.id]))}
                          className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${on ? 'bg-[#43a83c]' : 'bg-[#d3dbe6]'}`}>
                          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
                        </button>
                        <span className="text-sm text-[#0a2350]">{p.name}<span className="ml-1.5 text-xs text-[#12243d]/50">{p.kind === 'titular' ? 'titular' : p.relationship}</span></span>
                      </li>
                    );
                  })}
                </ul>
                {msg && <p role="status" className={`mt-2 rounded-lg px-3 py-2 text-sm font-semibold ${msg.ok ? 'bg-[#43a83c]/10 text-[#2b7a26]' : 'bg-[#ef5b35]/10 text-[#b53a1d]'}`}>{msg.t}</p>}
                <button type="button" onClick={() => void book()} disabled={busy || !sel.length || !date}
                  className="mt-3 flex h-10 w-full max-w-md cursor-pointer items-center justify-center gap-2 rounded-full bg-[#28a745] text-sm font-bold text-white hover:bg-[#22913c] disabled:opacity-50">
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}Agendar visita
                </button>
              </div>
            </div>
          )
        ) : d.visits.length === 0 ? <p className="py-6 text-center text-sm text-[#12243d]/60">Nenhum agendamento ainda.</p> : (
          <ul className="divide-y divide-[#eef2f7]">
            {d.visits.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="font-bold text-[#0a2350]">{fmtD(v.visit_date)}</span>
                <span className="min-w-0 flex-1 text-[#12243d]/70">{v.people.map((p) => p.name.split(' ')[0]).join(', ')}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${v.status === 'agendada' ? 'bg-[#1b5fc8]/10 text-[#1b5fc8]' : v.status === 'compareceu' ? 'bg-[#43a83c]/10 text-[#2b7a26]' : 'bg-[#12243d]/5 text-[#12243d]/60'}`}>{ST[v.status] ?? v.status}</span>
                {v.status === 'agendada' && v.visit_date >= d.today && <button type="button" className="text-xs font-bold text-[#b53a1d] hover:underline" onClick={() => void cancel(v.id)}>Cancelar</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- integrantes (foto do rosto)
interface PersonPhoto extends Person { photo: { status: string; reject_reason: string | null; url: string | null } | null }
// Foto SÓ pela câmera (pedido do Gabriel, 03/12/2026): não abre a galeria/arquivos, então não dá para mandar arquivo
// pronto. O servidor ainda refaz a imagem do zero (safe-image) — dupla proteção.
function CameraShot({ name, onShot, onClose }: { name: string; onShot: (dataUrl: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let stream: MediaStream | null = null; let dead = false;
    setReady(false); setErr(null);
    if (!navigator.mediaDevices?.getUserMedia) { setErr('Este navegador não abre a câmera. Abra o portal pelo celular.'); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      .then((s) => { if (dead) { s.getTracks().forEach((t) => t.stop()); return; } stream = s; if (video.current) { video.current.srcObject = s; void video.current.play(); } })
      .catch((e: { name?: string }) => setErr(e?.name === 'NotAllowedError' ? 'Você não liberou a câmera. Toque no cadeado ao lado do endereço e permita a câmera.' : 'Não encontramos uma câmera. Abra o portal pelo celular.'));
    return () => { dead = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [facing]);
  const shoot = () => {
    const v = video.current; if (!v || !v.videoWidth) return;
    const scale = Math.min(1, 1000 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
    const g = c.getContext('2d')!;
    if (facing === 'user') { g.translate(c.width, 0); g.scale(-1, 1); }   // a pré-visualização é espelhada; a foto sai igual ao que a pessoa viu
    g.drawImage(v, 0, 0, c.width, c.height);
    onShot(c.toDataURL('image/jpeg', 0.85));
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a2350]/70 p-3" role="dialog" aria-modal="true" aria-label={`Foto de ${name}`}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[#e1e8f1] px-4 py-3">
          <p className="min-w-0 flex-1 truncate font-display font-bold text-[#0a2350]">Foto de {name}</p>
          <button type="button" onClick={onClose} aria-label="Fechar" className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-[#12243d]/60 hover:bg-[#f2f6fb]"><X className="h-4 w-4" /></button>
        </div>
        {err ? <div className="p-4"><Err m={err} /></div> : (
          <div className="relative bg-black">
            <video ref={video} playsInline muted onLoadedData={() => setReady(true)} className={`aspect-[3/4] w-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
            <div className="pointer-events-none absolute inset-0 grid place-items-center"><div className="h-[62%] w-[58%] rounded-[50%] border-4 border-white/70" /></div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 p-4">
          {!err && <button type="button" className={btnBlue} disabled={!ready} onClick={shoot}><Camera className="h-4 w-4" />Tirar foto</button>}
          <button type="button" className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border border-[#d3e2f0] px-4 text-sm font-bold text-[#1b5fc8]" onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}><RefreshCw className="h-4 w-4" />Virar câmera</button>
          <p className="w-full text-xs text-[#12243d]/60">Rosto inteiro dentro do círculo, de frente, com boa luz, sem boné nem óculos escuros.</p>
        </div>
      </div>
    </div>
  );
}
const REL: Record<string, string> = { conjuge: 'Cônjuge', filho: 'Filho(a)', pai: 'Pai', mae: 'Mãe', sogro: 'Sogro', sogra: 'Sogra', outro: 'Outro' };
function AddPerson({ api, onDone }: { api: Api; onDone: (ok: boolean) => void }) {
  const [f, setF] = useState({ name: '', relationship: '', birth_date: '', cpf: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    if (f.name.trim().split(/\s+/).length < 2) { setErr('Informe o nome completo.'); return; }
    if (!f.relationship) { setErr('Escolha o parentesco.'); return; }
    if (!f.birth_date) { setErr('Informe a data de nascimento.'); return; }
    setBusy(true);
    const r = await api({ action: 'add_person', ...f, cpf: f.cpf.replace(/\D/g, '') });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    onDone(true);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 rounded-xl border border-[#1b5fc8]/30 bg-white p-4">
      <p className="mb-3 flex items-center gap-2 font-display font-bold text-[#0a2350]"><UserPlus className="h-5 w-5 text-[#1b5fc8]" />Novo integrante</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-[#12243d]/70 sm:col-span-2">Nome completo
          <input className={`${inputCls} mt-1 uppercase`} autoCapitalize="characters" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toUpperCase() })} /></label>
        <label className="text-xs font-semibold text-[#12243d]/70">Parentesco
          <select className={`${inputCls} mt-1`} value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })}>
            <option value="">Escolha…</option>{Object.entries(REL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
        <label className="text-xs font-semibold text-[#12243d]/70">Data de nascimento
          <input type="date" className={`${inputCls} mt-1`} max={new Date().toISOString().slice(0, 10)} value={f.birth_date} onChange={(e) => setF({ ...f, birth_date: e.target.value })} /></label>
        <label className="text-xs font-semibold text-[#12243d]/70 sm:col-span-2">CPF (opcional)
          <input className={`${inputCls} mt-1`} inputMode="numeric" value={f.cpf} onChange={(e) => setF({ ...f, cpf: maskCpf(e.target.value) })} /></label>
      </div>
      <div className="mt-3"><Err m={err} /></div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" className={btnBlue} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Salvar integrante</button>
        <button type="button" className="inline-flex h-11 cursor-pointer items-center rounded-full px-5 text-sm font-bold text-[#12243d]/70 hover:bg-[#f2f6fb]" disabled={busy} onClick={() => onDone(false)}>Cancelar</button>
      </div>
      <p className="mt-2 text-xs text-[#12243d]/55">Depois de salvar, cadastre a foto do rosto. Para trocar ou retirar alguém depois, fale com o parque.</p>
    </form>
  );
}
function Integrantes({ api, me }: { api: Api; me: Me | null }) {
  const [list, setList] = useState<PersonPhoto[] | null>(null);
  const [planPeople, setPlanPeople] = useState(1);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cam, setCam] = useState<{ id: string; name: string } | null>(null);
  const load = useCallback(() => { void api<{ people: PersonPhoto[]; plan_people: number | null }>({ action: 'people' }).then((r) => { if (r.ok) { setList(r.people); setPlanPeople(Math.max(1, r.plan_people ?? 1)); } }); }, [api]);
  useEffect(load, [load]);
  const pick = (id: string, name: string) => { setErr(null); setCam({ id, name }); };
  const clearPhoto = async (id: string) => {
    setBusy(id); setErr(null);
    const r = await api({ action: 'clear_photo', person: id });
    setBusy(null);
    if (!r.ok) setErr(r.error); else load();
  };
  const onShot = async (image: string) => {
    const id = cam?.id ?? ''; setCam(null); setBusy(id);
    try {
      const r = await api({ action: 'upload_photo', person: id, image });
      if (!r.ok) setErr(r.error); else load();
    } catch { setErr('Não foi possível enviar a foto. Tente de novo.'); } finally { setBusy(null); }
  };
  const PH: Record<string, [string, string]> = { enviada: ['Em análise', 'bg-[#f6c60e]/20 text-[#7a5d00]'], aprovada: ['Aprovada', 'bg-[#43a83c]/10 text-[#2b7a26]'], recusada: ['Recusada', 'bg-[#ef5b35]/10 text-[#b53a1d]'] };
  return (
    <Panel>
      <Title t="Integrantes" s="A entrada é por reconhecimento facial: cadastre a foto do rosto de cada integrante. Ela é conferida pela equipe e usada como identificação na catraca." />
      {cam && <CameraShot name={cam.name} onShot={(d) => void onShot(d)} onClose={() => setCam(null)} />}
      {!list ? <Loading /> : (
        <>
          <div className="mb-3 flex items-center justify-between rounded-xl border border-[#e1e8f1] bg-white px-4 py-3">
            <p className="font-display font-bold text-[#0a2350]">{me?.member.plan ?? 'AMAI'}</p>
            <p className="text-xs text-[#12243d]/55">{list.length} de {Math.max(planPeople, list.length)} {Math.max(planPeople, list.length) === 1 ? 'pessoa cadastrada' : 'pessoas cadastradas'}</p>
          </div>
          <Err m={err} />
          <ul className="mt-3 grid gap-3 md:grid-cols-2">
            {list.map((p) => (
              <li key={p.id} className="flex items-center gap-4 rounded-xl border border-[#e1e8f1] bg-white p-4">
                <span className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-[#63c3e6]/60 bg-[#f2f6fb]">
                  {p.photo?.url ? <img src={p.photo.url} alt={`Foto de ${p.name}`} className="h-full w-full object-cover" /> : <UserRound className="h-10 w-10 text-[#1b5fc8]/60" strokeWidth={1.5} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-[#12243d]/55">{p.kind === 'titular' ? 'Titular' : `Dependente · ${REL[p.relationship] ?? p.relationship}`}</p>
                  <p className="truncate font-semibold text-[#0a2350]">{p.name}</p>
                  {p.photo && PH[p.photo.status] && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${PH[p.photo.status][1]}`}>{PH[p.photo.status][0]}</span>}
                  {p.photo?.status === 'recusada' && p.photo.reject_reason && <p className="mt-1 text-xs text-[#b53a1d]">{p.photo.reject_reason}</p>}
                  {(!p.photo || p.photo.status === 'recusada' || me?.staff) ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button type="button" disabled={!!busy} onClick={() => pick(p.id, p.name)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#1b5fc8]/40 px-3 py-1 text-xs font-bold text-[#1b5fc8] hover:bg-[#1b5fc8]/5 disabled:opacity-50">
                        {busy === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}{p.photo && p.photo.status !== 'recusada' ? 'Trocar foto' : p.photo ? 'Mandar outra foto' : 'Foto'}
                      </button>
                      {me?.staff && p.photo && p.photo.status !== 'recusada' && (
                        <button type="button" disabled={!!busy} onClick={() => void clearPhoto(p.id)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#ef5b35]/50 px-3 py-1 text-xs font-bold text-[#b53a1d] hover:bg-[#ef5b35]/5 disabled:opacity-50">
                          <X className="h-3.5 w-3.5" />Limpar foto (liberar para o associado)
                        </button>
                      )}
                    </div>
                  ) : <p className="mt-2 text-[11px] text-[#12243d]/55">Para trocar a foto, fale com o parque.</p>}
                </div>
              </li>
            ))}
            {list.length < planPeople && !adding && (
              <li>
                <button type="button" onClick={() => setAdding(true)} className="flex h-full min-h-[112px] w-full cursor-pointer items-center justify-center gap-3 rounded-xl border-2 border-dashed border-[#1b5fc8]/40 bg-white p-4 text-left text-[#1b5fc8] transition-colors hover:bg-[#1b5fc8]/5">
                  <UserPlus className="h-7 w-7 shrink-0" />
                  <span><span className="block font-bold">Adicionar integrante</span><span className="block text-xs text-[#12243d]/60">Seu plano tem {planPeople - list.length} {planPeople - list.length === 1 ? 'vaga livre' : 'vagas livres'}</span></span>
                </button>
              </li>
            )}
          </ul>
          {adding && <AddPerson api={api} onDone={(ok) => { setAdding(false); if (ok) load(); }} />}
          <p className="mt-3 text-xs text-[#12243d]/60">Foto de frente, rosto inteiro, boa luz, sem boné nem óculos escuros. Para trocar ou retirar um integrante, fale com o parque — a alteração é feita pelo atendimento.</p>
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- Pix (QR + copia e cola)
function PixBox({ payload }: { payload: string }) {
  const [copied, setCopied] = useState(false);
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(payload); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }, [payload]);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <div className="w-[150px] shrink-0 [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: svg }} />
      <button type="button" onClick={() => { void navigator.clipboard?.writeText(payload); setCopied(true); setTimeout(() => setCopied(false), 2500); }} className={`${btnBlue} h-9 px-4 text-xs`}>
        <Copy className="h-4 w-4" />{copied ? 'Copiado!' : 'Copiar Pix copia e cola'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- estacionamento (pago, por dia, QR de uso único)
interface ParkTicket { id: string; visit_date: string; status: string; amount_cents: number; code: string | null; pix_payload: string | null; invoice_url: string | null; used_at: string | null }
function ParkQrCard({ tickets, name, titulo }: { tickets: ParkTicket[]; name: string; titulo: string | null }) {
  const [i, setI] = useState(0);
  const k = Math.min(i, tickets.length - 1);
  const t = tickets[k];
  const n = tickets.length;
  return (
    <div className="rounded-2xl border border-[#e1e8f1] bg-white p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold text-[#0a2350]">{n > 1 ? `Seus QRs (${n})` : 'Seu QR'}</p>
        <span className="rounded-full bg-[#43a83c]/10 px-2.5 py-0.5 text-xs font-bold text-[#2b7a26]">Pago — vale 1 entrada</span>
      </div>
      {n > 1 && (
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Escolha o QR">
          {tickets.map((x, j) => (
            <button key={x.id} type="button" role="tab" aria-selected={j === k} onClick={() => setI(j)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold ${j === k ? 'border-[#1b5fc8] bg-[#1b5fc8] text-white' : 'border-[#d3e2f0] text-[#1b5fc8]'}`}>
              {n > 1 ? `${j + 1}ª entrada · ` : ''}{fmtD(x.visit_date).slice(0, 5)}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 flex items-center gap-2">
        {n > 1 && <button type="button" aria-label="QR anterior" disabled={k === 0} onClick={() => setI(k - 1)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#d3e2f0] text-[#1b5fc8] disabled:opacity-30"><ArrowLeft className="h-4 w-4" /></button>}
        <div className="min-w-0 flex-1 text-center">
          <TicketQr code={t.code!} />
          <p className="mt-1 font-mono text-sm font-bold tracking-wider text-[#0a2350]">{t.code}</p>
        </div>
        {n > 1 && <button type="button" aria-label="Próximo QR" disabled={k === n - 1} onClick={() => setI(k + 1)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#d3e2f0] text-[#1b5fc8] disabled:opacity-30"><ArrowRight className="h-4 w-4" /></button>}
      </div>
      <p className="mt-1 text-center text-xs text-[#12243d]/60">{n > 1 ? `${k + 1} de ${n} · ` : ''}Vale 1 entrada em <b>{fmtD(t.visit_date)}</b> · {name}{titulo ? ` · Passaporte ${titulo}` : ''}</p>
    </div>
  );
}
function TicketQr({ code }: { code: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(code); q.make(); return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); }, [code]);
  return <div className="mx-auto w-full max-w-[220px] [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="QR Code do estacionamento" dangerouslySetInnerHTML={{ __html: svg }} />;
}
function Estacionamento({ api }: { api: Api; me: Me | null }) {
  const [d, setD] = useState<{ today: string; days_ahead: number; price_cents: number | null; discount_pct: number; amount_cents: number | null; tickets: ParkTicket[]; name: string; titulo: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { void api<NonNullable<typeof d>>({ action: 'parking' }).then((r) => { if (r.ok) { setD(r); setDate((x) => x || r.today); } else setErr(r.error); }); }, [api]);
  useEffect(load, [load]);
  // enquanto tem Pix aguardando, confere a cada 8 s (o QR aparece sozinho quando o pagamento cai)
  const waiting = !!d?.tickets?.some((t) => t.status === 'aguardando');
  // QR pago de hoje na tela: confere a cada 15 s — passou na cancela, o cartão vai sozinho para o histórico
  const paidToday = !!d?.tickets?.some((t) => t.status === 'pago' && t.visit_date === d.today);
  useEffect(() => { if (!waiting && !paidToday) return; const t = setInterval(load, waiting ? 8000 : 15000); return () => clearInterval(t); }, [waiting, paidToday, load]);
  const [showQr, setShowQr] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const buy = async () => {
    setBusy(true); setErr(null);
    const r = await api<NonNullable<typeof d>>({ action: 'parking_buy', date });
    setBusy(false);
    if (!r.ok) setErr(r.error); else setD(r);
  };
  const ST: Record<string, [string, string]> = { aguardando: ['Aguardando o Pix', 'bg-[#f6c60e]/20 text-[#7a5d00]'], pago: ['Pago — vale 1 entrada', 'bg-[#43a83c]/10 text-[#2b7a26]'],
    usado: ['Usado', 'bg-[#12243d]/5 text-[#12243d]/60'], expirado: ['Vencido', 'bg-[#12243d]/5 text-[#12243d]/60'] };
  if (!d && !err) return <Panel><Loading /></Panel>;
  if (!d) return <Panel><Title t="Estacionamento" s="" /><Err m={err} /></Panel>;
  const max = new Date(Date.parse(`${d.today}T12:00:00Z`) + d.days_ahead * 86400e3).toISOString().slice(0, 10);
  const active = (d.tickets ?? []).filter((t) => t.status === 'aguardando' || t.status === 'pago');
  const old = (d.tickets ?? []).filter((t) => t.status === 'usado' || t.status === 'expirado');
  // QRs pagos num cartão só (um QR por vez, com seletor) — antes cada entrada era um cartão com QR grande, um embaixo do outro
  const paid = active.filter((t) => t.status === 'pago' && t.code).sort((x, y) => x.visit_date.localeCompare(y.visit_date));
  const pending = active.filter((t) => !(t.status === 'pago' && t.code));
  return (
    <Panel>
      <Title t="Estacionamento" s="Escolha o dia, pague pelo Pix e use o QR Code na cancela. Cada QR vale UMA entrada, só no dia escolhido." />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-2xl border border-[#e1e8f1] bg-white p-5">
          <p className="font-bold text-[#0a2350]">Comprar entrada</p>
          {d.price_cents == null ? <p className="mt-2 text-sm text-[#12243d]/70">O valor do estacionamento ainda não foi definido. Fale com a Central de Atendimento.</p> : (
            <>
              <p className="mt-1 text-sm text-[#12243d]/70">
                Valor: <b className="text-[#0a2350]">{brl(d.amount_cents ?? 0)}</b>
                {d.discount_pct > 0 && <span className="ml-1.5 text-xs">({brl(d.price_cents)} com {d.discount_pct}% de desconto do seu passaporte)</span>}
              </p>
              <label className="mt-3 block text-sm text-[#12243d]">Dia da visita
                <input type="date" className={`${inputCls} mt-1 max-w-[220px]`} min={d.today} max={max} value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <div className="mt-3"><Err m={err} /></div>
              <button type="button" className={`${btnBlue} mt-3`} disabled={busy || !date} onClick={() => void buy()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{(d.amount_cents ?? 0) > 0 ? 'Gerar Pix' : 'Gerar QR'}</button>
            </>
          )}
        </div>
        <div className={`flex flex-col gap-3 ${paid.length ? 'order-first lg:order-none' : ''}`}>
          {active.length === 0 && <div className="rounded-2xl border border-dashed border-[#d3e2f0] bg-white p-5 text-sm text-[#12243d]/60">Nenhuma entrada comprada para os próximos dias.</div>}
          {paid.length > 0 && <ParkQrCard tickets={paid} name={d.name} titulo={d.titulo} />}
          {pending.map((t) => (
            <div key={t.id} className="rounded-2xl border border-[#e1e8f1] bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-display text-lg font-bold text-[#0a2350]">{fmtD(t.visit_date)}</p>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${ST[t.status]?.[1] ?? ''}`}>{ST[t.status]?.[0] ?? t.status}</span>
              </div>
              {t.status === 'aguardando' && (t.pix_payload ? <><p className="mt-2 text-sm text-[#12243d]/70">Pague {brl(t.amount_cents)} pelo Pix. O QR da cancela aparece aqui assim que o pagamento cair.</p><PixBox payload={t.pix_payload} /></>
                : t.invoice_url ? <a href={t.invoice_url} target="_blank" rel="noopener noreferrer" className={`${btnBlue} mt-3 h-9 px-4 text-xs`}>Abrir o Pix</a> : null)}
              {t.status === 'pago' && t.code && (
                <div className="mt-3 text-center">
                  <TicketQr code={t.code} />
                  <p className="mt-1 font-mono text-sm font-bold tracking-wider text-[#0a2350]">{t.code}</p>
                  <p className="text-xs text-[#12243d]/60">{d.name}{d.titulo ? ` · Passaporte ${d.titulo}` : ''} · vale 1 entrada em {fmtD(t.visit_date)}</p>
                </div>
              )}
            </div>
          ))}
          {old.length > 0 && (
            <div className="rounded-2xl border border-[#e1e8f1] bg-white p-4 text-sm">
              <p className="font-semibold text-[#0a2350]">Histórico</p>
              <ul className="mt-1 divide-y divide-[#eef2f7]">
                {old.slice(0, showAll ? old.length : 5).map((t) => (
                  <li key={t.id} className="py-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[#0a2350]">{fmtD(t.visit_date)}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-[#12243d]/60">
                        {t.status === 'usado' ? `Usado${t.used_at ? ` às ${new Date(t.used_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Rio_Branco' })}` : ''}` : ST[t.status]?.[0] ?? t.status}
                      </span>
                      {t.code && (
                        <button type="button" onClick={() => setShowQr((x) => (x === t.id ? null : t.id))} className="shrink-0 rounded-full border border-[#d3e2f0] px-2.5 py-0.5 text-xs font-semibold text-[#1b5fc8]">
                          {showQr === t.id ? 'Ocultar QR' : 'Ver QR'}
                        </button>
                      )}
                    </div>
                    {showQr === t.id && t.code && (
                      <div className="mt-2 text-center opacity-60">
                        <div className="mx-auto w-28"><TicketQr code={t.code} /></div>
                        <p className="font-mono text-xs text-[#12243d]/70">{t.code} · já usado, não abre mais</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {old.length > 5 && <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 text-xs font-semibold text-[#1b5fc8]">{showAll ? 'Mostrar menos' : `Ver todos (${old.length})`}</button>}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- pagamentos
interface Inst { id: string; number: number; label: string | null; due_date: string; amount_cents: number; status: string; paid_at: string | null;
  charge: { billing_type: string; status: string; invoice_url: string | null; bank_slip_url: string | null; pix_payload: string | null; due_date: string } | null }
function Pagamentos({ api }: { api: Api }) {
  const [d, setD] = useState<{ today: string; installments: Inst[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const load = useCallback(() => { void api<NonNullable<typeof d>>({ action: 'payments' }).then((r) => { if (r.ok) setD(r); }); }, [api]);
  useEffect(load, [load]);
  const pay = async (i: Inst, type: 'BOLETO' | 'PIX') => {
    setBusy(`${i.id}:${type}`); setErr(null);
    const r = await api<{ charge: { invoice_url: string | null; bank_slip_url: string | null } }>({ action: 'pay', installment_id: i.id, billing_type: type });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    load();
    const url = type === 'BOLETO' ? r.charge.bank_slip_url ?? r.charge.invoice_url : null;
    if (url && /^https:\/\//.test(url)) window.open(url, '_blank', 'noopener');
  };
  const copy = (id: string, t: string) => { void navigator.clipboard?.writeText(t); setCopied(id); setTimeout(() => setCopied(null), 2500); };
  if (!d) return <Panel><Title t="Pagamentos" s="Suas cobranças e o histórico do que já foi pago." /><Loading /></Panel>;
  return (
    <Panel>
      <Title t="Pagamentos" s="Suas cobranças e o histórico do que já foi pago." />
      <Err m={err} />
      {d.installments.length === 0 ? (
        <div className="rounded-2xl border border-[#e1e8f1] bg-white px-4 py-8 text-center">
          <FolderOpen className="mx-auto h-7 w-7 text-[#12243d]/40" strokeWidth={1.5} />
          <p className="mt-2 text-sm font-bold text-[#0a2350]">Nenhum pagamento encontrado</p>
          <p className="text-xs text-[#12243d]/60">Quando houver cobranças ou pagamentos, eles aparecerão aqui.</p>
        </div>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {d.installments.map((i) => {
            const late = i.status === 'aberta' && i.due_date < d.today;
            const st = i.status === 'paga' ? ['Paga', 'bg-[#43a83c]/10 text-[#2b7a26]'] : i.status === 'cancelada' ? ['Cancelada', 'bg-[#12243d]/5 text-[#12243d]/60'] : late ? ['Vencida', 'bg-[#ef5b35]/10 text-[#b53a1d]'] : ['Em aberto', 'bg-[#1b5fc8]/10 text-[#1b5fc8]'];
            const c = i.charge;
            return (
              <li key={i.id} className="rounded-xl border border-[#e1e8f1] bg-white p-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="min-w-0 flex-1 font-semibold text-[#0a2350]">{i.label ?? `Parcela ${i.number}`}</p>
                  <p className="text-sm text-[#12243d]/70">{i.status === 'paga' ? `Paga em ${fmtD(i.paid_at)}` : `Vence ${fmtD(i.due_date)}`}</p>
                  <p className="font-display font-bold tabular-nums text-[#0a2350]">{brl(i.amount_cents)}</p>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${st[1]}`}>{st[0]}</span>
                </div>
                {i.status === 'aberta' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {c?.billing_type === 'BOLETO' && (c.bank_slip_url || c.invoice_url) && <a href={(c.bank_slip_url || c.invoice_url)!} target="_blank" rel="noopener noreferrer" className={`${btnBlue} h-9 px-4 text-xs`}><FileText className="h-4 w-4" />Abrir boleto</a>}
                    {c?.billing_type === 'PIX' && c.pix_payload && <button type="button" onClick={() => copy(i.id, c.pix_payload!)} className={`${btnBlue} h-9 px-4 text-xs`}><Copy className="h-4 w-4" />{copied === i.id ? 'Copiado!' : 'Copiar Pix copia e cola'}</button>}
                    {c?.billing_type === 'PIX' && c.invoice_url && <a href={c.invoice_url} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#d3e2f0] px-4 text-xs font-bold text-[#0a2350]"><Eye className="h-4 w-4" />Ver QR Code</a>}
                    {!c && (
                      <>
                        <button type="button" disabled={!!busy} onClick={() => void pay(i, 'PIX')} className={`${btnBlue} h-9 px-4 text-xs`}>{busy === `${i.id}:PIX` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}Pagar com Pix</button>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-[#12243d]/55">O pagamento por Pix é confirmado sozinho em alguns minutos.</p>
    </Panel>
  );
}

// ---------------------------------------------------------------- documentos
// impressão bloqueada dentro do documento (Ctrl+P no quadro sai em branco)
const noPrint = (html: string) => html.replace('</head>', '<style>@media print{html,body{display:none!important}}*{-webkit-user-select:none;user-select:none}</style></head>');
type PortalDoc = { kind: string; title: string; description: string };
// Visualizar documento do portal (sem baixar, sem imprimir, sem outra aba) — usado na tela Documentos e no quadro do Início
function useDocOpener(api: Api) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<{ title: string; html: string; print: boolean } | null>(null);
  const [pdf, setPdf] = useState<{ title: string; url: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => () => { if (pdf?.url.startsWith('blob:')) URL.revokeObjectURL(pdf.url); }, [pdf]);
  type DocResp = { url?: string; title?: string; pdf?: string; doc?: { title: string; subtitle?: string; version?: string; body: string; header_right?: string; footer?: string };
    contract?: { template: Pick<DocTemplate, 'title' | 'subtitle' | 'blocks' | 'version' | 'version_label' | 'status' | 'kind'>; vars: Record<string, string>; deps: Dependent[]; footer: string } };
  const open = async (kind: string) => {
    setBusy(kind); setErr(null);
    const r = await api<DocResp>({ action: 'doc_url', kind });
    setBusy(null);
    if (!r.ok) { setErr(r.error); return; }
    // PDF oficial (política): o próprio documento do jurídico, no visualizador — sem baixar e sem outra aba
    if (r.pdf) { setZoom(1); setPdf({ title: r.title ?? 'Documento', url: pdfBlobUrl(r.pdf) }); return; }
    // contrato: SÓ visualizar (Gabriel, 03/12/2026) — sem botão de imprimir e com a impressão bloqueada no quadro e na página
    if (r.contract) { setView({ title: 'Contrato', html: noPrint(renderDocHtml(r.contract.template, r.contract.vars, r.contract.deps, r.contract.footer)), print: false }); return; }
    // nenhum documento se imprime/baixa pelo portal (Gabriel, 03/12/2026) — só visualizar
    if (r.doc) { setView({ title: r.doc.title, html: noPrint(renderPolicyHtml(r.doc)), print: false }); return; }
    if (!r.url || !/^https:\/\//.test(r.url)) { setErr('Documento indisponível.'); return; }
    // PDF enviado pela equipe: também só no visualizador (nada se baixa pelo portal)
    setZoom(1); setPdf({ title: r.title ?? 'Documento', url: r.url });
  };
  // PDF (política oficial / PDF da equipe) abre no MESMO quadro dos outros documentos (04/12/2026, Gabriel) — só as páginas
  // desenhadas, sem texto selecionável, sem baixar, sem imprimir; −/+ de zoom
  const node = (
    <>
      {pdf && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a2350]/50 p-3" role="dialog" aria-modal="true" aria-label={pdf.title} onClick={() => setPdf(null)} {...NO_COPY}>
          <style>{'@media print{body{display:none!important}}'}</style>
          <div className="flex h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl [-webkit-user-select:none] [user-select:none]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 border-b border-[#e1e8f1] px-4 py-3">
              <p className="min-w-0 flex-1 truncate font-display font-bold text-[#0a2350]">{pdf.title}</p>
              <button type="button" aria-label="Diminuir" onClick={() => setZoom((z) => clampZoom(z / 1.25))} className="grid h-8 w-8 cursor-pointer place-items-center rounded-full border border-[#d3e2f0] text-lg font-bold text-[#1b5fc8] hover:bg-[#eef4fc]">−</button>
              <button type="button" aria-label="Ampliar" onClick={() => setZoom((z) => clampZoom(z * 1.25))} className="grid h-8 w-8 cursor-pointer place-items-center rounded-full border border-[#d3e2f0] text-lg font-bold text-[#1b5fc8] hover:bg-[#eef4fc]">+</button>
              <button type="button" onClick={() => setPdf(null)} aria-label="Fechar" className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-[#12243d]/60 hover:bg-[#f2f6fb]"><X className="h-4 w-4" /></button>
            </div>
            <div className="min-h-0 flex-1 bg-[#eef2f7]"><ProtectedPdf url={pdf.url} zoom={zoom} setZoom={setZoom} /></div>
          </div>
        </div>
      )}
      {view && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a2350]/50 p-3" role="dialog" aria-modal="true" aria-label={view.title} onClick={() => setView(null)}>
          <div className="flex h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 border-b border-[#e1e8f1] px-4 py-3">
              <p className="min-w-0 flex-1 truncate font-display font-bold text-[#0a2350]">{view.title}</p>
              {!view.print && <style>{'@media print{body{display:none!important}}'}</style>}
              {view.print && <button type="button" onClick={() => printHtml(view.html)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#d3e2f0] px-3.5 py-1.5 text-xs font-bold text-[#1b5fc8] hover:bg-[#1b5fc8]/5"><Printer className="h-3.5 w-3.5" />Imprimir / PDF</button>}
              <button type="button" onClick={() => setView(null)} aria-label="Fechar" className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-[#12243d]/60 hover:bg-[#f2f6fb]"><X className="h-4 w-4" /></button>
            </div>
            <iframe title={view.title} sandbox="" srcDoc={view.html} className="min-h-0 w-full flex-1 bg-white" />
          </div>
        </div>
      )}
    </>
  );
  return { open, busy, err, node };
}
const docIcon = (kind: string) => (kind === 'aditivo' ? <FileCheck2 className="h-5 w-5" /> : kind === 'contrato' ? <FileText className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />);

function Documentos({ api, base }: { api: Api; base: string }) {
  const [docs, setDocs] = useState<PortalDoc[] | null>(null);
  const viewer = useDocOpener(api);
  void base;
  useEffect(() => { void api<{ docs: PortalDoc[] }>({ action: 'docs' }).then((r) => { if (r.ok) setDocs(r.docs); }); }, [api]);
  return (
    <Panel>
      <Title t="Documentos" s="Consulte os documentos e termos do seu plano." />
      <Err m={viewer.err} />
      {!docs ? <Loading /> : docs.length === 0 ? <p className="text-sm text-[#12243d]/60">Nenhum documento disponível ainda.</p> : (
        <ul className="mt-2 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {docs.map((d) => (
            <li key={d.kind} className="flex flex-col rounded-xl border border-[#e1e8f1] bg-white p-5">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-[#eaf1fb] text-[#1b5fc8]">{docIcon(d.kind)}</span>
              <p className="mt-4 font-bold text-[#0a2350]">{d.title}</p>
              <p className="mt-1 flex-1 text-xs text-[#12243d]/60">{d.description}</p>
              <button type="button" onClick={() => void viewer.open(d.kind)} className={`${btnBlue} mt-5 h-9 w-fit px-5 text-xs`}>{viewer.busy === d.kind ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}Visualizar</button>
            </li>
          ))}
        </ul>
      )}
      {viewer.node}
    </Panel>
  );
}
