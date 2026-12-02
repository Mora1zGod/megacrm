// Peças comuns do painel Site e vendas (padrão visual do CRM: tokens var(--…)).
import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { boxCls } from '../../socios/sociosShared';

export const btn = 'inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50';
export const btnPrimary = 'inline-flex h-10 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)] disabled:opacity-50';

export function pathFor(page: string): string {
  return ({ home: '', amai_prime: 'amai-prime', o_parque: 'o-parque', atracoes: 'atracoes', faq: 'faq', contato: 'contato', privacidade: 'privacidade', regimento: 'regimento' } as Record<string, string>)[page] ?? '';
}


export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/50 p-3" role="dialog" aria-modal aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`${boxCls} flex max-h-[92dvh] w-full flex-col shadow-2xl ${wide ? 'max-w-[1500px]' : 'max-w-lg'}`}>
        <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border-card)] px-4 py-3">
          <p className="font-semibold text-[var(--color-text-primary)]">{title}</p>
          <button type="button" aria-label="Fechar" onClick={onClose} className="rounded p-1 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
      </div>
    </div>
  );
}


// Cartão de seção do painel (título + subtítulo + ícone), igual à referência aprovada.
export function Panel({ icon, title, subtitle, actions, children, className = '' }: { icon?: ReactNode; title: string; subtitle?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`${boxCls} min-w-0 p-4 sm:p-5 ${className}`}>
      <div className="mb-3 flex items-start gap-3">
        {icon && <span className="mt-0.5 text-[var(--color-text-secondary)]">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold leading-tight text-[var(--color-text-primary)]">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[13px] text-[var(--color-text-secondary)]">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-[var(--accent-fill)]' : 'bg-[var(--color-border-card)]'}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

export function Pill({ tone, children }: { tone: 'ok' | 'warn' | 'off' | 'info' | 'bad'; children: ReactNode }) {
  const cls = {
    ok: 'bg-[rgba(34,197,94,0.14)] text-[#15803d] [[data-theme=dark]_&]:text-[#4ade80]',
    warn: 'bg-[rgba(245,158,11,0.16)] text-[#b45309] [[data-theme=dark]_&]:text-[#fbbf24]',
    off: 'bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]',
    info: 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]',
    bad: 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]',
  }[tone];
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${cls}`}>{children}</span>;
}

export const fieldCls = 'h-10 w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';
export const areaCls = 'w-full rounded-[var(--radius-control)] border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60';

export function F({ label, help, children, className = '' }: { label: string; help?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <span className="text-xs font-medium text-[var(--color-text-secondary)]">{label}</span>
      {children}
      {help && <span className="text-[11px] leading-snug text-[var(--color-text-muted)]">{help}</span>}
    </label>
  );
}
