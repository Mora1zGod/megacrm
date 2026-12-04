// Tela de login "Sistema AMAI Park" (01/12/2026) — arte oficial com os mascotes (public/login/arte.jpg) à esquerda e cartão
// de login azul-noite à direita; no celular a arte vira faixa no topo. Cores fixas da marca (não segue o tema claro/escuro).
// Login só por e-mail (a conta da equipe é por e-mail; não existe CPF cadastrado para a equipe). "Instalar app" usa o PWA do
// próprio CRM: Android pelo aviso de instalação do navegador (beforeinstallprompt), iPhone pelas instruções do Safari.
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, Eye, EyeOff, Loader2, Lock, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSupabase } from '@/lib/supabase';
import { takeLogoutReason } from '@/lib/idleLogout';
import { useCaptcha } from '@/components/Captcha';
import { mfaCall } from '@/lib/staffMfa';

interface InstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferredPrompt: InstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e as InstallPromptEvent; });
}

const FIELD = 'h-12 w-full rounded-xl border border-white/20 bg-white/[0.06] pl-11 pr-11 text-[15px] text-white placeholder:text-[#9FB4D9] outline-none transition focus:border-[#00C6E6] focus:bg-white/[0.09] focus:ring-2 focus:ring-[#00C6E6]/30 disabled:opacity-60';

function AndroidIcon() {
  return <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden><path d="M17.6 9.48l1.84-3.18a.38.38 0 10-.66-.38l-1.86 3.22A11.4 11.4 0 0012 8.1c-1.77 0-3.43.38-4.92 1.04L5.22 5.92a.38.38 0 10-.66.38L6.4 9.48A10.7 10.7 0 001 18h22a10.7 10.7 0 00-5.4-8.52zM7 15.25a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5zm10 0a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5z" /></svg>;
}
function AppleIcon() {
  return <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden><path d="M16.37 12.6c-.02-2.33 1.9-3.45 1.99-3.5-1.08-1.58-2.77-1.8-3.37-1.82-1.43-.15-2.8.84-3.53.84-.73 0-1.85-.82-3.04-.8-1.56.02-3 .91-3.8 2.31-1.62 2.81-.41 6.97 1.17 9.25.77 1.12 1.69 2.37 2.9 2.33 1.16-.05 1.6-.75 3.01-.75 1.4 0 1.8.75 3.03.73 1.25-.02 2.04-1.14 2.8-2.26.88-1.3 1.25-2.55 1.27-2.62-.03-.01-2.43-.93-2.43-3.71zM14.06 5.75c.64-.78 1.07-1.85.95-2.93-.92.04-2.04.61-2.7 1.39-.59.69-1.11 1.79-.97 2.85 1.03.08 2.08-.52 2.72-1.31z" /></svg>;
}

export default function LoginPage() {
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [idleMsg, setIdleMsg] = useState(false);
  const [iosHelp, setIosHelp] = useState(false);
  const [notifOn] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'granted');
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

  useEffect(() => { if (takeLogoutReason() === 'idle') setIdleMsg(true); }, []);
  // captcha (Cloudflare Turnstile) do login — 04/12/2026. Chave pública vem do servidor; sem chave cadastrada = sem captcha.
  const [capKey, setCapKey] = useState<string | null>(null);
  useEffect(() => { void mfaCall<{ captcha_site_key: string | null }>('config').then((r) => setCapKey(r.captcha_site_key)).catch(() => setCapKey(null)); }, []);
  const captcha = useCaptcha(capKey);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    const token = await captcha.get();
    const { error } = await signIn(email.trim(), password, token || undefined);
    captcha.reset();
    setSubmitting(false);
    if (error) {
      toast.error('Não foi possível entrar', { description: /invalid login/i.test(error) ? 'E-mail ou senha incorretos.' : error });
      return;
    }
    navigate('/', { replace: true });
  };

  // Esqueci minha senha: e-mail de recuperação do Supabase; o link volta para /invite (mesma tela define a nova senha).
  const handleForgotPassword = async () => {
    const target = email.trim();
    if (!target) { toast.error('Digite seu e-mail no campo acima para redefinir a senha.'); return; }
    setResetting(true);
    const token = await captcha.get();
    const { error } = await getSupabase().auth.resetPasswordForEmail(target, { redirectTo: `${window.location.origin}/invite`, ...(token ? { captchaToken: token } : {}) });
    captcha.reset();
    setResetting(false);
    if (error) { toast.error('Não foi possível enviar o e-mail de redefinição', { description: error.message }); return; }
    toast.success('E-mail de redefinição enviado', { description: `Enviamos um link para ${target}. Abra-o para criar uma nova senha.` });
  };

  const installAndroid = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => undefined);
      deferredPrompt = null;
      return;
    }
    toast.info('Instalar no Android', { description: 'No Chrome, toque no menu ⋮ e depois em "Instalar app" (ou "Adicionar à tela inicial").', duration: 9000 });
  };

  return (
    <div className="relative flex min-h-dvh flex-col bg-[#071A3D] text-white lg:flex-row" style={{ fontFamily: 'Inter, system-ui, sans-serif' }}>
      {/* arte oficial: no computador ocupa a esquerda; no celular, faixa no topo */}
      <div className="relative h-[34vh] min-h-[200px] w-full overflow-hidden lg:h-auto lg:min-h-dvh lg:flex-1">
        <picture>
          <source media="(max-width: 1023px)" srcSet="/login/arte-p.jpg" />
          <img src="/login/arte.jpg" alt="Sistema AMAI Park — Caco, Tatá e Teco no parque" className="absolute inset-0 h-full w-full object-cover object-top lg:object-left" />
        </picture>
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#071A3D] to-transparent lg:hidden" aria-hidden />
        <div className="absolute inset-y-0 right-0 hidden w-24 bg-gradient-to-r from-transparent to-[#071A3D] lg:block" aria-hidden />
      </div>

      <div className="relative z-10 -mt-10 flex w-full items-start justify-center px-4 pb-8 lg:mt-0 lg:w-[520px] lg:items-center lg:px-10 lg:py-10">
        <div className="w-full max-w-[420px] rounded-[28px] border border-[#5AC8FF]/40 bg-[#0A2350]/90 p-7 shadow-[0_0_0_1px_rgba(0,198,230,0.15),0_20px_60px_rgba(0,0,0,0.45),0_0_60px_rgba(0,198,230,0.18)] backdrop-blur-md sm:p-9">
          <img src="/site/logo.png" alt="AMAI Park" className="mx-auto h-24 w-auto drop-shadow-[0_4px_14px_rgba(0,0,0,0.35)] sm:h-28" />

          <h1 className="mt-5 text-[26px] font-bold" style={{ fontFamily: 'Fredoka, Inter, sans-serif' }}>Login</h1>
          <div className="mt-1 h-1 w-10 rounded-full bg-[#00C6E6]" aria-hidden />

          {idleMsg && (
            <p role="status" className="mt-4 rounded-xl border border-[#FFC700]/40 bg-[#FFC700]/10 px-3 py-2 text-sm text-[#FFE38A]">
              Por segurança, sua conta foi desconectada depois de 8 horas sem usar o sistema. Entre de novo.
            </p>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="email" className="text-sm font-semibold">E-mail</label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9FB4D9]" aria-hidden />
                <input id="email" type="email" autoComplete="email" inputMode="email" required disabled={submitting} placeholder="Digite seu e-mail"
                  value={email} onChange={(e) => setEmail(e.target.value)} className={FIELD} />
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="password" className="text-sm font-semibold">Senha</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9FB4D9]" aria-hidden />
                <input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" required disabled={submitting} placeholder="Digite sua senha"
                  value={password} onChange={(e) => setPassword(e.target.value)} className={FIELD} />
                <button type="button" tabIndex={-1} onClick={() => setShow((v) => !v)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-[#C9D7F0] hover:text-white">
                  {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </div>
            <button type="button" onClick={() => void handleForgotPassword()} disabled={resetting || submitting}
              className="text-sm font-semibold text-[#00C6E6] hover:underline disabled:opacity-60">
              {resetting ? 'Enviando…' : 'Esqueceu sua senha?'}
            </button>
            {captcha.node}
            <button type="submit" disabled={submitting}
              className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#00C6E6] to-[#0057D6] py-3.5 text-lg font-bold text-white shadow-[0_8px_24px_rgba(0,87,214,0.45)] transition hover:brightness-110 disabled:opacity-70">
              {submitting ? <><Loader2 className="h-5 w-5 animate-spin" /> Entrando…</> : <><ArrowRight className="h-5 w-5" /> Entrar</>}
            </button>
          </form>

          {!standalone && (
            <>
              <div className="my-5 flex items-center gap-3 text-sm text-[#C9D7F0]"><span className="h-px flex-1 bg-white/20" />Instalar app<span className="h-px flex-1 bg-white/20" /></div>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => void installAndroid()} className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/40 font-semibold hover:bg-white/10"><AndroidIcon /> Android</button>
                <button type="button" onClick={() => setIosHelp((v) => !v)} aria-expanded={iosHelp} className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/40 font-semibold hover:bg-white/10"><AppleIcon /> iOS</button>
              </div>
              {iosHelp && (
                <p className="mt-3 rounded-xl bg-white/[0.06] px-3 py-2 text-sm text-[#DCE6F7]">
                  No iPhone, abra este endereço no <b>Safari</b>, toque em <b>Compartilhar</b> (quadrado com a seta) e depois em <b>Adicionar à Tela de Início</b>.
                </p>
              )}
            </>
          )}

          <div className="mt-6 space-y-1.5 text-center text-sm text-[#DCE6F7]">
            <p className="flex items-center justify-center gap-2"><ShieldCheck className="h-4 w-4 text-[#27B24A]" /> Ambiente seguro e criptografado</p>
            {notifOn && <p className="flex items-center justify-center gap-2"><span className="h-2 w-2 rounded-full bg-[#27B24A]" aria-hidden /> Notificações ativas neste aparelho</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
