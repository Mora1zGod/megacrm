// Barra de ações no modelo do Pocket (Ações ▾ · + Novo · Editar · Excluir/Arquivar) + Filtro avançado (Campo · Condição · Valor)
// + legenda de situação + botões de editar/ver por linha. Usada em Sócios e Planos.
// Cores fixas da marca (iguais nos dois temas, contraste conferido): marinho #0B2A6E, verde-água #00796B, amarelo #FFC700 (texto marinho),
// vermelho #C62828.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Filter, List, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { inputCls } from './sociosShared';

export interface BarAction { key: string; label: string; icon: ReactNode; onClick: () => void; disabled?: string | false }

const BTN = 'inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

export function ActionBar({ actions, onNew, newLabel = 'Novo', onEdit, editDisabled, onDelete, deleteLabel = 'Excluir', deleteDisabled, right, left }: {
  actions: BarAction[]; onNew?: () => void; newLabel?: string; onEdit?: () => void; editDisabled?: string | false;
  onDelete?: () => void; deleteLabel?: string; deleteDisabled?: string | false; right?: ReactNode; left?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const place = () => { const r = btnRef.current?.getBoundingClientRect(); if (r) setPos({ left: Math.min(r.left, window.innerWidth - 260), top: r.bottom + 6 }); };
    place();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true); window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); window.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface)] p-2">
      {left}
      <div className="flex flex-wrap items-center gap-2">
        {actions.length > 0 && (
          <button ref={btnRef} type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
            className={`${BTN} bg-[#0B2A6E] text-white hover:bg-[#08205A]`}>
            <List className="h-4 w-4" /> Ações <ChevronDown className="h-3.5 w-3.5" />
          </button>
        )}
        {onNew && <button type="button" onClick={onNew} className={`${BTN} bg-[#00796B] text-white hover:bg-[#00665A]`}><Plus className="h-4 w-4" /> {newLabel}</button>}
        {onEdit && (
          <button type="button" onClick={onEdit} disabled={!!editDisabled} title={editDisabled || undefined}
            className={`${BTN} bg-[#FFC700] text-[#0B1F4B] hover:bg-[#FFB800]`}><Pencil className="h-4 w-4" /> Editar</button>
        )}
        {onDelete && (
          <button type="button" onClick={onDelete} disabled={!!deleteDisabled} title={deleteDisabled || undefined}
            className={`${BTN} bg-[#C62828] text-white hover:bg-[#A61F1F]`}><Trash2 className="h-4 w-4" /> {deleteLabel}</button>
        )}
      </div>
      {right && <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">{right}</div>}
      {open && pos && createPortal(
        <>
          <div className="fixed inset-0 z-[80]" onClick={() => setOpen(false)} />
          <div role="menu" style={{ left: pos.left, top: pos.top }}
            className="fixed z-[81] w-[250px] rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface-raised)] p-1.5 shadow-2xl">
            {actions.map((a) => (
              <button key={a.key} type="button" role="menuitem" disabled={!!a.disabled} title={a.disabled || undefined}
                onClick={() => { setOpen(false); a.onClick(); }}
                className="flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] disabled:cursor-not-allowed disabled:opacity-45">
                <span className="text-[var(--color-text-secondary)]">{a.icon}</span>{a.label}
              </button>
            ))}
          </div>
        </>, document.body,
      )}
    </div>
  );
}

// ------------------------------------------------------------------ filtro avançado
export type Cond = 'contem' | 'igual' | 'comeca' | 'maior' | 'menor' | 'diferente';
export const COND_LABEL: Record<Cond, string> = { contem: 'Contém', igual: 'É igual a', comeca: 'Começa com', diferente: 'É diferente de', maior: 'Maior que', menor: 'Menor que' };
export interface AdvField { key: string; label: string; kind: 'text' | 'number' | 'select'; options?: [string, string][]; conds?: Cond[] }
export interface AdvValue { field: string; cond: Cond; value: string }

const defConds = (f: AdvField): Cond[] => f.conds ?? (f.kind === 'number' ? ['igual', 'maior', 'menor'] : f.kind === 'select' ? ['igual', 'diferente'] : ['contem', 'igual', 'comeca']);

export function AdvancedFilter({ fields, active, onApply, onClear }: { fields: AdvField[]; active: AdvValue | null; onApply: (v: AdvValue) => void; onClear: () => void }) {
  const [field, setField] = useState(active?.field ?? '');
  const f = fields.find((x) => x.key === field);
  const [cond, setCond] = useState<Cond | ''>(active?.cond ?? '');
  const [value, setValue] = useState(active?.value ?? '');
  useEffect(() => { if (!active) { setField(''); setCond(''); setValue(''); } }, [active]);
  const conds = f ? defConds(f) : [];
  const ok = !!f && !!cond && value.trim() !== '';
  const base = inputCls.replace('w-full', '');
  const sel = `${base} w-[150px]`;
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (ok) onApply({ field, cond: cond as Cond, value: value.trim() }); }}>
      <select aria-label="Campo" className={sel} value={field} onChange={(e) => { const nf = fields.find((x) => x.key === e.target.value); setField(e.target.value); setCond(nf ? defConds(nf)[0] : ''); setValue(''); }}>
        <option value="">Campo</option>{fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
      </select>
      <select aria-label="Condição" className={sel} value={cond} disabled={!f} onChange={(e) => setCond(e.target.value as Cond)}>
        <option value="">Condição</option>{conds.map((c) => <option key={c} value={c}>{COND_LABEL[c]}</option>)}
      </select>
      {f?.kind === 'select' ? (
        <select aria-label="Valor" className={sel} value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Valor</option>{f.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      ) : (
        <input aria-label="Valor" className={`${base} w-[160px]`} placeholder="Valor" inputMode={f?.kind === 'number' ? 'decimal' : undefined} value={value} disabled={!f} onChange={(e) => setValue(e.target.value)} />
      )}
      <button type="submit" disabled={!ok} className={`${BTN} bg-[#0B2A6E] text-white hover:bg-[#08205A]`}><Filter className="h-4 w-4" /> Filtro avançado</button>
      {active && <button type="button" onClick={onClear} aria-label="Limpar filtro avançado" className={`${BTN} border border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-none`}><X className="h-4 w-4" /> Limpar</button>}
    </form>
  );
}

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const num = (s: unknown) => { const n = Number(String(s ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
// Aplica o filtro avançado num valor da linha (texto, número ou chave de select).
export function advMatch(v: AdvValue, raw: unknown, kind: AdvField['kind']): boolean {
  if (kind === 'number') {
    const a = num(raw), b = num(v.value);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    return v.cond === 'maior' ? a > b : v.cond === 'menor' ? a < b : a === b;
  }
  const a = norm(raw), b = norm(v.value);
  switch (v.cond) {
    case 'igual': return a === b;
    case 'diferente': return a !== b;
    case 'comeca': return a.startsWith(b);
    default: return a.includes(b);
  }
}

// ------------------------------------------------------------------ legenda e botões da linha
export function StatusLegend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--color-text-secondary)]">
      {items.map((i) => <span key={i.label} className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: i.color }} aria-hidden />{i.label}</span>)}
    </div>
  );
}
export function StatusDot({ color, title }: { color: string; title: string }) {
  return <span title={title} className="inline-flex align-middle"><span className="inline-block h-3.5 w-3.5 rounded-full" style={{ background: color }} aria-hidden /><span className="sr-only">Situação: {title}</span></span>;
}
export function RowButtons({ onEdit, onView, label }: { onEdit?: () => void; onView: () => void; label: string }) {
  const cls = 'inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-[var(--accent-primary)] text-[var(--accent-primary)] hover:bg-[var(--color-accent-subtle)]';
  return (
    <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
      {onEdit && <button type="button" onClick={onEdit} aria-label={`Editar ${label}`} title="Editar" className={cls}><Pencil className="h-3.5 w-3.5" /></button>}
      <button type="button" onClick={onView} aria-label={`Ver ${label}`} title="Ver resumo" className={cls}><Search className="h-3.5 w-3.5" /></button>
    </span>
  );
}
