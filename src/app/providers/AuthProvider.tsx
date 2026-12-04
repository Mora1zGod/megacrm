import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';
import { logAccess } from '@/lib/accessLog';
import { useSupabaseConfig } from '@/hooks/useSupabase';
import { clearActive, idleExpired, markActive, setLogoutReason, startPresenceHeartbeat } from '@/lib/idleLogout';

// ----------------------------------------------------------------------------
// AuthProvider
// ----------------------------------------------------------------------------
// Thin wrapper over supabase.auth that exposes the current session / user and
// imperative helpers. Only mounts meaningfully once SupabaseProvider reports
// the client is configured — before that there's nothing to subscribe to.
//
// After signUp we immediately call refreshSession so the new access token
// picks up the app_metadata.role that the auth.users trigger wrote. Without
// that refresh, RLS-sensitive queries would run against a JWT minted seconds
// before the trigger fired.
// ----------------------------------------------------------------------------

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signUp: (
    email: string,
    password: string,
    metadata?: Record<string, unknown>,
  ) => Promise<{ error: string | null }>;
  signIn: (email: string, password: string, captchaToken?: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { configured } = useSupabaseConfig();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!configured) {
      setSession(null);
      setLoading(false);
      return;
    }
    const supabase = getSupabase();
    let cancelled = false;

    supabase.auth.getSession().then(async ({ data }) => {
      let s = data.session;
      // 8 h sem o CRM aberto → encerra a sessão antes de mostrar qualquer tela
      if (s && idleExpired()) {
        setLogoutReason('idle');
        clearActive();
        await supabase.auth.signOut().catch(() => undefined);
        s = null;
      }
      if (!cancelled) {
        setSession(s);
        setLoading(false);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [configured]);

  // presença: enquanto houver sessão e a aba estiver visível, marca a cada minuto; passou de 8 h escondida → sai
  const hasSession = !!session;
  useEffect(() => {
    if (!configured || !hasSession) return;
    return startPresenceHeartbeat(() => {
      setLogoutReason('idle');
      clearActive();
      void getSupabase().auth.signOut();
    });
  }, [configured, hasSession]);

  const signUp = useCallback<AuthContextValue['signUp']>(
    async (email, password, metadata) => {
      const supabase = getSupabase();
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: metadata ? { data: metadata } : undefined,
      });
      if (error) return { error: error.message };
      // The auth.users trigger populated app_metadata; we must re-issue the
      // access token so RLS sees the role claim on the very first query.
      await supabase.auth.refreshSession();
      return { error: null };
    },
    [],
  );

  const signIn = useCallback<AuthContextValue['signIn']>(async (email, password, captchaToken) => {
    const supabase = getSupabase();
    const { error } = await supabase.auth.signInWithPassword({ email, password, ...(captchaToken ? { options: { captchaToken } } : {}) });
    if (error) {
      // Usuário desativado na tela "Usuários e acessos" fica banido no Auth.
      if (/captcha/i.test(error.message)) {
        return { error: 'A verificação de segurança não confirmou. Espere o quadrinho da verificação e tente de novo.' };
      }
      if (/banned/i.test(error.message)) {
        return { error: 'Seu acesso ainda não foi liberado (aguardando aprovação) ou foi desativado. Fale com o administrador.' };
      }
      return { error: error.message };
    }
    markActive();
    // Auditoria de login (best-effort; banco sem a etapa 3 só ignora).
    void logAccess('auth.login');
    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    const supabase = getSupabase();
    await logAccess('auth.logout');
    clearActive();
    await supabase.auth.signOut();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      loading,
      signUp,
      signIn,
      signOut,
    }),
    [session, loading, signUp, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
