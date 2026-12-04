import { Suspense, useEffect, useState } from 'react';
import { preloadScreens } from '@/lib/lazyRetry';
import { DocViewerHost } from '@/components/doc-viewer/DocViewerHost';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { PageLoading } from '@/components/PageLoading';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { MobileNav } from './MobileNav';
import { SupportBanner } from './SupportBanner';
import { MailWatcher } from '@/app/routes/email/mailWatch';
import { PresenceTracker } from '@/hooks/usePresence';
import { ActivityTracker } from '@/lib/activityTracker';
import { useIsMobile } from '@/hooks/useIsMobile';

export function AppLayout() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { pathname } = useLocation();
  const mobile = useIsMobile();
  useEffect(() => { preloadScreens(); }, []);
  // Usuário de totem (perfil "Totem": pdv.kiosk sem ser administrador) não usa o CRM: vai direto para o autoatendimento.
  const perms = usePermission();
  if (!perms.loading && !perms.isAdmin && perms.can('pdv.kiosk')) return <Navigate to="/totem" replace />;

  return (
    // h-screen + overflow-hidden: a altura da janela é a referência e o scroll
    // acontece DENTRO do <main>, não na página. Assim telas de altura cheia
    // (Inbox) podem usar h-full sem chutar o tamanho do cabeçalho — que varia
    // conforme a faixa de modo suporte aparece ou não.
    <div className="h-dvh flex overflow-hidden bg-[var(--color-bg-primary)]">
      <Sidebar />
      <MailWatcher />
      <PresenceTracker />
      <ActivityTracker />
      <DocViewerHost />
      <MobileNav open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* No celular a faixa de suporte vai dentro do topo (Header → MobileTop). */}
        {!mobile && <SupportBanner />}
        <Header onMenuClick={() => setMobileNavOpen(true)} />
        <main className="flex-1 min-h-0 overflow-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5" role="main">
          {/* Erro numa tela não derruba o menu; carregar uma tela mostra a barrinha no topo, não tela branca. */}
          {/* Suspense FORA do limite com key: ao trocar de tela a anterior fica à vista até a nova chegar (navegação em transição,
              BrowserRouter v7_startTransition) — o esqueleto só aparece na 1ª tela. */}
          <Suspense fallback={<PageLoading />}>
            <AppErrorBoundary key={pathname} scope="page">
              <Outlet />
            </AppErrorBoundary>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
