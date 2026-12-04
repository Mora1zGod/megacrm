// Peças visuais do PDV (telas novas de 03/12/2026): foto/ícone do produto, selos e cartões de indicador.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Beef, Car, CupSoda, IceCreamCone, Nfc, Package, Sandwich, Smartphone, Sun, Ticket, type LucideIcon } from 'lucide-react';
import type { Product } from './pdvApi';

// Sem foto cadastrada: ícone pela categoria/nome (tile colorido), para a grade não ficar "pelada".
function iconFor(p: Pick<Product, 'kind' | 'name' | 'category'>): [LucideIcon, string] {
  if (p.kind === 'day_use') return [Ticket, '#0057D6'];
  if (p.kind === 'estacionamento') return [Car, '#2E2E34'];
  if (p.kind === 'recarga') return [Nfc, '#00B9A6'];
  return textIcon(`${p.category ?? ''} ${p.name}`);
}
// ícone e cor da categoria (aba do caixa, selo da lista de produtos)
export function catTone(cat: string): [LucideIcon, string] {
  if (/day ?use|ingresso/i.test(cat)) return [Ticket, '#0057D6'];
  if (/estacion/i.test(cat)) return [Car, '#EA580C'];
  if (/recarga|cart[aã]o/i.test(cat)) return [Nfc, '#00A896'];
  return textIcon(cat);
}
export const catIcon = (cat: string): LucideIcon => (/day ?use|ingresso/i.test(cat) ? Ticket : /estacion/i.test(cat) ? Car : /recarga|cart[aã]o/i.test(cat) ? Nfc : textIcon(cat)[0]);
function textIcon(text: string): [LucideIcon, string] {
  const t = text.toLowerCase();
  if (/sorvete|picol|gelad|a[çc]a[ií]/.test(t)) return [IceCreamCone, '#E25C9C'];
  if (/refri|coca|fanta|sprite|suco|kap[oô]|del valle|powerade|[áa]gua|bebida|cerveja|lata/.test(t)) return [CupSoda, '#FF3B30'];
  if (/espeti|carne|lingui|frango|churras/.test(t)) return [Beef, '#8B5A2B'];
  if (/burg|lanche|sandu|x-|hot ?dog|batata|por[çc][ãa]o/.test(t)) return [Sandwich, '#F59E0B'];
  if (/capinha|celular/.test(t)) return [Smartphone, '#0EA5E9'];
  if (/protetor|solar|fps/.test(t)) return [Sun, '#F97316'];
  return [Package, '#64748B'];
}

export function ProductThumb({ p, size = 64 }: { p: Pick<Product, 'kind' | 'name' | 'category' | 'image_url'>; size?: number }) {
  if (p.image_url) return <img src={p.image_url} alt="" loading="lazy" className="shrink-0 rounded-xl object-cover" style={{ width: size, height: size }} />;
  const [Icon, color] = iconFor(p);
  return (
    <span className="grid shrink-0 place-items-center rounded-xl" style={{ width: size, height: size, background: `${color}1f`, color }}>
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.8} />
    </span>
  );
}

export function Chip({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'muted' | 'info'; children: ReactNode }) {
  const cls = {
    ok: 'bg-[rgba(34,197,94,0.14)] text-[var(--color-success)]',
    warn: 'bg-[rgba(245,158,11,0.16)] text-[#b45309]',
    bad: 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]',
    muted: 'bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]',
    info: 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]',
  }[tone];
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{children}</span>;
}

export function KpiTile({ icon: Icon, label, value, sub, color, badge, onClick }: { icon: LucideIcon; label: string; value: string; sub?: string; color: string; badge?: ReactNode; onClick?: () => void }) {
  const body = (
    <>
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full" style={{ background: `${color}1f`, color }}><Icon className="h-6 w-6" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-[var(--color-text-secondary)]">{label}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><p className="truncate text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">{value}</p>{badge}</div>
        {sub && <p className="truncate text-xs text-[var(--color-text-muted)]" title={sub}>{sub}</p>}
      </div>
    </>
  );
  const cls = 'flex min-w-0 items-center gap-4 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 text-left';
  return onClick ? <button type="button" onClick={onClick} className={`${cls} hover:border-[var(--accent-primary)]`}>{body}</button> : <div className={cls}>{body}</div>;
}

export function Panel({ icon: Icon, title, desc, right, children, className = '', id }: { icon?: LucideIcon; title: string; desc?: string; right?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-4 ${className}`}>
      <header className="mb-3 flex flex-wrap items-start gap-3">
        {Icon && <Icon className="mt-0.5 h-6 w-6 shrink-0 text-[var(--accent-primary)]" />}
        <div className="min-w-[160px] flex-1"><p className="text-base font-semibold text-[var(--color-text-primary)]">{title}</p>{desc && <p className="text-xs text-[var(--color-text-secondary)]">{desc}</p>}</div>
        {right}
      </header>
      {children}
    </section>
  );
}

// menu suspenso simples (Exportar ▾, ⋯ da linha): fecha ao clicar fora ou com Esc
export function Menu({ trigger, triggerClass, items, align = 'right', label }: { trigger: ReactNode; triggerClass: string; label: string; align?: 'left' | 'right';
  items: Array<{ label: string; icon?: LucideIcon; onClick: () => void; danger?: boolean; hidden?: boolean }> }) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left?: number; right?: number } | null>(null);
  const open = pos !== null;
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => setPos(null);
  // posição FIXA na tela: não é cortado por tabela com rolagem; abre para cima perto do rodapé
  const toggle = () => {
    if (open) { close(); return; }
    const r = btn.current!.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < 180;
    setPos({ ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }), ...(align === 'right' ? { right: window.innerWidth - r.right } : { left: r.left }) });
  };
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const move = () => close();
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    window.addEventListener('scroll', move, true); window.addEventListener('resize', move);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-block">
      <button ref={btn} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }} className={triggerClass}>{trigger}</button>
      {pos && (
        <div role="menu" style={pos} className="fixed z-50 min-w-[190px] overflow-hidden rounded-xl border border-[var(--color-border-card)] bg-[var(--color-surface)] py-1 text-left shadow-lg">
          {items.filter((i) => !i.hidden).map((i) => (
            <button key={i.label} role="menuitem" type="button" onClick={(e) => { e.stopPropagation(); close(); i.onClick(); }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-hover)] ${i.danger ? 'text-[var(--color-error)]' : 'text-[var(--color-text-primary)]'}`}>
              {i.icon && <i.icon className="h-4 w-4" />}{i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
