// Peças de formulário/abas usadas no cadastro do sócio (tela 3) e no editor de plano (tela 4).
import { useEffect, useRef, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { boxCls, inputCls } from './sociosShared';

export function Card({ title, icon, actions, children, className = '' }: { title: string; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`${boxCls} min-w-0 p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--color-text-primary)]">{icon && <span className="text-[var(--accent-primary)]">{icon}</span>}{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Field({ label, help, required, children, className = '' }: { label: string; help?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--color-text-secondary)] ${className}`}>
      <span className="flex items-center gap-1">
        {label}{required && <span className="text-[var(--color-error)]" aria-hidden>*</span>}
        {help && <span title={help} className="inline-flex text-[var(--color-text-muted)]"><Info className="h-3.5 w-3.5" aria-label={help} /></span>}
      </span>
      {children}
    </label>
  );
}

export function Select<T extends string>({ value, onChange, options, disabled, ariaLabel }: { value: T; onChange: (v: T) => void; options: Record<string, string> | [string, string][]; disabled?: boolean; ariaLabel?: string }) {
  const opts = Array.isArray(options) ? options : Object.entries(options);
  return (
    <select aria-label={ariaLabel} className={`${inputCls} disabled:opacity-70`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
      {opts.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
}

export function TabsBar<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; icon?: ReactNode; badge?: ReactNode }[]; value: T; onChange: (k: T) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);
  return (
    // abas quebram linha (sem barra de rolagem lateral) — 03/12/2026
    <div ref={ref} role="tablist" className="flex max-w-full flex-wrap gap-x-1 border-b border-[var(--color-border-card)]">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={`-mb-px inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition-colors ${value === t.key ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'}`}>
          {t.icon}{t.label}{t.badge}
        </button>
      ))}
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode }) {
  const cls = {
    info: 'bg-[var(--color-accent-subtle)] text-[var(--color-text-primary)]',
    warn: 'bg-[rgba(245,158,11,0.14)] text-[var(--color-text-primary)]',
    bad: 'bg-[rgba(239,68,68,0.12)] text-[var(--color-text-primary)]',
    ok: 'bg-[rgba(34,197,94,0.12)] text-[var(--color-text-primary)]',
  }[tone];
  return <div className={`rounded-[var(--radius-control)] px-3 py-2 text-xs leading-relaxed ${cls}`}>{children}</div>;
}

// Barra de salvar fixa embaixo no celular; no computador fica no fluxo.
export function SaveBar({ dirty, saving, onSave, onDiscard, label = 'Salvar alterações' }: { dirty: boolean; saving: boolean; onSave: () => void; onDiscard: () => void; label?: string }) {
  if (!dirty) return null;
  return (
    <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center justify-end gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg">
      <span className="mr-auto text-xs text-[var(--color-text-secondary)]">Alterações não salvas</span>
      <button type="button" onClick={onDiscard} disabled={saving} className="h-10 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]">Descartar</button>
      <button type="button" onClick={onSave} disabled={saving} className="h-10 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)] disabled:opacity-60">{saving ? 'Salvando…' : label}</button>
    </div>
  );
}
