import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Briefcase, LayoutGrid, Megaphone, Settings, TreePalm, X, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NAV_ITEMS, navItemVisible, type NavItem } from './nav-config';
import { useEmailPerms, type EmailPerm } from '@/app/routes/email/useEmailPerm';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { usePendingTasksCount } from '@/hooks/useTasks';
import { useMailUnseen } from '@/app/routes/email/mailWatch';
import { useInternalChat } from '@/hooks/useInternalChat';
import { Avatar } from '@/components/ui/Avatar';
import { BrandMark } from './BrandMark';

// Menu em MÓDULOS (03/12/2026, no modelo do Pocket): uma coluna estreita com os módulos (ícone + nome); clicar abre ao lado a lista
// das telas daquele módulo. Fecha ao escolher, ao clicar fora ou com Esc. Módulo com uma tela só vai direto para ela.
const MODULES: Array<{ group: NavItem['group']; label: string; icon: LucideIcon }> = [
  { group: 'Operação', label: 'Operação', icon: LayoutGrid },
  { group: 'Parque', label: 'Parque', icon: TreePalm },
  { group: 'Engajamento', label: 'Marketing', icon: Megaphone },
  { group: 'Gestão', label: 'Gestão', icon: Briefcase },
  { group: 'Administração', label: 'Sistema', icon: Settings },
];

const isActivePath = (to: string, path: string) => path === to || path.startsWith(`${to}/`);

export function Sidebar() {
  const { role, isSuperAdmin, displayName, avatarUrl } = useAppUser();
  const pendingCount = usePendingTasksCount();
  const mailUnseen = useMailUnseen();
  const { unreadTotal } = useInternalChat();
  const perms = usePermission();
  const emailPerms = useEmailPerms();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState<NavItem['group'] | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  const visibleItems = NAV_ITEMS.filter((item) => navItemVisible(item, (k) => (k.startsWith('email.') ? emailPerms.can(k as EmailPerm) : perms.can(k)), isSuperAdmin));
  const modules = MODULES.map((m) => ({ ...m, items: visibleItems.filter((i) => i.group === m.group) })).filter((m) => m.items.length > 0);

  const badgeFor = (to: string): number => {
    if (to === '/quadros') return pendingCount;
    if (to === '/chat') return unreadTotal;
    if (to === '/email') return mailUnseen;
    return 0;
  };

  useEffect(() => { setOpen(null); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const current = modules.find((m) => m.group === open) ?? null;

  return (
    <aside ref={rootRef} className="relative hidden w-[84px] shrink-0 flex-col border-r border-[var(--color-border-card)] bg-[var(--color-surface)] md:flex" aria-label="Navegação principal">
      <div className="flex h-16 shrink-0 items-center justify-center border-b border-[var(--color-border-soft)]">
        <BrandMark compact />
      </div>

      <nav className="flex-1 overflow-y-auto py-2">
        {modules.map((m) => {
          const Icon = m.icon;
          const here = m.items.some((i) => isActivePath(i.to, pathname));
          const isOpen = open === m.group;
          const badge = m.items.reduce((n, i) => n + badgeFor(i.to), 0);
          return (
            <button key={m.group} type="button" aria-expanded={m.items.length > 1 ? isOpen : undefined} aria-haspopup={m.items.length > 1 ? 'menu' : undefined}
              onClick={() => { if (m.items.length === 1) { navigate(m.items[0].to); setOpen(null); } else setOpen(isOpen ? null : m.group); }}
              className={cn(
                'relative flex w-full flex-col items-center gap-1 border-b border-[var(--color-border-soft)] px-1 py-3.5 text-[11px] font-semibold leading-tight transition-colors',
                isOpen ? 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]'
                  : here ? 'text-[var(--accent-primary)] hover:bg-[var(--color-surface-hover)]'
                    : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]',
              )}>
              {(here || isOpen) && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-[var(--accent-primary)]" />}
              <span className="relative">
                <Icon className="h-6 w-6" strokeWidth={1.75} />
                {badge > 0 && <span className="absolute -right-2.5 -top-1.5 min-w-[18px] rounded-full bg-[var(--accent-fill)] px-1 text-center text-[10px] font-bold leading-[18px] text-white">{badge > 99 ? '99+' : badge}</span>}
              </span>
              <span className="w-full truncate text-center">{m.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-[var(--color-border-card)] py-2.5">
        <div className="flex justify-center" title={`${displayName?.trim() || 'Usuário'} · ${perms.roleName ?? (role === 'admin' ? 'Administrador' : 'Operador')}`}>
          <Avatar src={avatarUrl} name={displayName} size="sm" className="bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]" />
        </div>
        <AppVersion collapsed />
      </div>

      {current && (
        <div role="menu" aria-label={current.label}
          className="absolute left-full top-0 z-40 flex h-full w-64 flex-col border-r border-[var(--color-border-card)] bg-[var(--color-surface-raised)] shadow-[var(--shadow-md)]">
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--color-border-soft)] px-4">
            <span className="text-sm font-bold text-[var(--color-text-primary)]">{current.label}</span>
            <button type="button" onClick={() => setOpen(null)} aria-label="Fechar" className="rounded-md p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"><X className="h-4 w-4" /></button>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
            {current.items.map((item) => {
              const Icon = item.icon;
              const badge = badgeFor(item.to);
              return (
                <NavLink key={item.to} to={item.to} role="menuitem" onClick={() => setOpen(null)}
                  className={({ isActive }) => cn(
                    'flex min-h-[40px] items-center gap-3 rounded-[9px] px-3 text-sm font-medium transition-colors',
                    isActive ? 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]',
                  )}>
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {badge > 0 && <span className="min-w-[22px] rounded-full bg-[var(--accent-fill)] px-1.5 py-0.5 text-center text-xs font-semibold text-white">{badge > 99 ? '99+' : badge}</span>}
                </NavLink>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}

// Versão no ar: o mesmo código curto do `git log` + quando foi publicado.
const COMMIT = import.meta.env.VITE_APP_COMMIT as string | undefined;
const COMMIT_MSG = import.meta.env.VITE_APP_COMMIT_MSG as string | undefined;
const BUILT_AT = import.meta.env.VITE_APP_BUILT_AT as string | undefined;

function AppVersion({ collapsed }: { collapsed: boolean }) {
  if (!COMMIT) return null;
  const when = BUILT_AT
    ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Rio_Branco', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(BUILT_AT))
    : '';
  const title = `Versão ${COMMIT}${when ? ` · publicada em ${when}` : ''}${COMMIT_MSG ? `\n${COMMIT_MSG}` : ''}`;
  return (
    <div title={title} className={cn('mt-1 select-all font-mono text-[10px] leading-tight text-[var(--color-text-muted)]', collapsed ? 'text-center' : 'px-2')}>
      {collapsed ? <>{COMMIT.slice(0, 7)}{when && <span className="block">{when}</span>}</> : `v ${COMMIT}${when ? ` · ${when}` : ''}`}
    </div>
  );
}
