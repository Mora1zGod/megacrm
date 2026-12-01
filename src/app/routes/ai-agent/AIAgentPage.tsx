import { useState } from 'react';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { Navigate } from 'react-router-dom';
import { Bot, BookOpen, Clock, Image, LayoutDashboard, ListTree, Loader2, MessageSquare } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { AgentWorkspace } from './AgentWorkspace';
import { AgentMediaSettings } from '../settings/sections/AgentMediaSettings';
import { BusinessHoursSettings } from '../settings/sections/BusinessHoursSettings';
import KnowledgePage from '../knowledge/KnowledgePage';
import { AmaiaOverviewTab } from '@/components/aiagent/AmaiaOverviewTab';
import { AmaiaConversationsTab } from '@/components/aiagent/AmaiaConversationsTab';
import { AmaiaLogsTab } from '@/components/aiagent/AmaiaLogsTab';

type TabId = 'overview' | 'agent' | 'media' | 'knowledge' | 'hours' | 'conversations' | 'logs';

interface TabDef {
  id: TabId;
  label: string;
  icon: LucideIcon;
  render: () => React.ReactNode;
}

const TABS: TabDef[] = [
  { id: 'overview', label: 'Visão geral', icon: LayoutDashboard, render: () => <AmaiaOverviewTab /> },
  // Agente + Modelos viraram uma aba só (01/12/2026). ?tab=profiles abre a aba Agente.
  { id: 'agent', label: 'Agente', icon: Bot, render: () => <AgentWorkspace /> },
  { id: 'knowledge', label: 'Base de Conhecimento', icon: BookOpen, render: () => <KnowledgePage /> },
  { id: 'media', label: 'Mídias', icon: Image, render: () => <AgentMediaSettings /> },
  { id: 'hours', label: 'Horário de atendimento', icon: Clock, render: () => <BusinessHoursSettings /> },
  { id: 'conversations', label: 'Conversas', icon: MessageSquare, render: () => <AmaiaConversationsTab /> },
  { id: 'logs', label: 'Logs', icon: ListTree, render: () => <AmaiaLogsTab /> },
];

export default function AIAgentPage() {
  const { loading } = useAppUser();
  const perms = usePermission();
  const [active, setActive] = useState<TabId>(() => {
    const raw = new URLSearchParams(window.location.search).get('tab');
    const t = raw === 'profiles' ? 'agent' : raw;
    return (TABS.some((x) => x.id === t) ? t : 'overview') as TabId;
  });
  const current = TABS.find((t) => t.id === active) ?? TABS[0];

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-primary)]" />
      </div>
    );
  }
  // Tela admin-only: configuração do agente, mídias, base, follow-ups e horário.
  if (!perms.can('settings.ai')) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-[1600px] space-y-5">
      <div className="flex items-center gap-4">
        <div className="h-12 w-12 rounded-xl glass-card flex items-center justify-center">
          <Bot className="h-5 w-5 text-[var(--accent-primary)]" />
        </div>
        <div>
          <div className="text-label">Seção</div>
          <h1 className="text-2xl font-bold text-display">Agente de IA</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Configuração do agente, base de conhecimento, follow-ups e horário
          </p>
        </div>
      </div>

      <div className="flex max-w-full gap-1 overflow-x-auto border-b border-[var(--color-border-card)] [scrollbar-width:thin]">
        {TABS.map((t) => {
          const Icon = t.icon;
          const isActive = t.id === active;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActive(t.id)}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors',
                isActive
                  ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                  : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]',
              )}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      <div>{current.render()}</div>
    </div>
  );
}
