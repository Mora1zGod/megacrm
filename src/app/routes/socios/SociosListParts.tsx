// Peças da listagem de Sócios (tela 1): faixa de chips com "Mais", filtros avançados, menu da linha,
// registrar observação e o painel lateral do selecionado.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
  CalendarClock, ChevronDown, ChevronRight, Copy, FileText, History, Layers, MessageCircle, MoreVertical, PanelRightClose,
  Receipt, ScanFace, ShieldCheck, StickyNote, UserRound, UsersRound, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Avatar } from '@/components/ui/Avatar';
import { getSupabase } from '@/lib/supabase';
import { formatPhoneDisplay } from '@/lib/phone';
import {
  ACCESS, ADDENDUM, CONTRACT, FACIAL, FAMILY, FINANCIAL, ORIGIN, REGISTRATION, Pill, accessReason, boxCls, copyText, dbError,
  fmtDate, inputCls, labelCls, waLink, POCKET_STATUS,
  type AccessStatus, type AddendumStatus, type ContractStatus, type FinancialStatus, type MemberRow, type Origin, type Plan,
  type RegistrationStatus,
} from './sociosShared';

// ------------------------------------------------------------------------------------------------ chips numa linha
export interface Chip { key: string; label: string; count?: number | null; dot?: string }

export function ChipsBar({ chips, value, onChange }: { chips: Chip[]; value: string; onChange: (k: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(chips.length);
  const [open, setOpen] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const calc = () => {
      const items = Array.from(measure.current?.children ?? []) as HTMLElement[];
      const avail = el.clientWidth;
      const gap = 6;
      const more = 84;
      let used = 0;
      let n = 0;
      for (let i = 0; i < items.length; i += 1) {
        const w = items[i].offsetWidth + (i ? gap : 0);
        const rest = i < items.length - 1 ? more + gap : 0;
        if (used + w + rest > avail) break;
        used += w;
        n += 1;
      }
      setFit(Math.max(1, n));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chips]);

  // A escolhida fica sempre à vista: entra no lugar da última visível.
  let visible = chips.slice(0, fit);
  let hidden = chips.slice(fit);
  const selHidden = hidden.find((c) => c.key === value);
  if (selHidden && visible.length) {
    const out = visible[visible.length - 1];
    visible = [...visible.slice(0, -1), selHidden];
    hidden = [out, ...hidden.filter((c) => c.key !== value)];
  }
  const chipEl = (c: Chip, extra?: string) => (
    <button key={c.key} type="button" onClick={() => { onChange(c.key); setOpen(false); }} aria-pressed={value === c.key}
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors ${value === c.key ? 'border-[var(--accent-primary)] bg-[var(--color-accent-subtle)] text-[var(--color-text-primary)]' : 'border-[var(--color-border-card)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]'} ${extra ?? ''}`}>
      {c.dot && <span className="h-2 w-2 rounded-full" style={{ background: c.dot }} aria-hidden />}{c.label}
      <span className="tabular-nums opacity-70">{c.count == null ? '—' : c.count.toLocaleString('pt-BR')}</span>
    </button>
  );
  const rect = moreBtn.current?.getBoundingClientRect();
  return (
    <div ref={wrap} className="relative min-w-0">
      <div ref={measure} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 flex gap-1.5">{chips.map((c) => chipEl(c))}</div>
      <div className="flex items-center gap-1.5">
        {visible.map((c) => chipEl(c))}
        {hidden.length > 0 && (
          <button ref={moreBtn} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 text-xs font-semibold text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]">
            Mais <ChevronDown className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {open && rect && createPortal(
        <>
          <div className="fixed inset-0 z-[80]" onClick={() => setOpen(false)} />
          <div className="fixed z-[81] flex max-h-[60vh] min-w-[200px] flex-col gap-1 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface-raised)] p-2 shadow-xl"
            style={{ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 230)) }}>
            {hidden.map((c) => chipEl(c, 'justify-between w-full'))}
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ filtros avançados
export interface Filters {
  family?: string; plan_id?: string; contract?: ContractStatus; registration?: RegistrationStatus; financial?: FinancialStatus;
  access?: AccessStatus; origin?: Origin; addendum?: AddendumStatus; due_from?: string; due_to?: string;
  pocket?: string; launched?: 'sim' | 'nao';
}
export const filterCount = (f: Filters) => Object.values(f).filter(Boolean).length;

export function FiltersDrawer({ value, plans, onApply, onClose }: { value: Filters; plans: Plan[]; onApply: (f: Filters) => void; onClose: () => void }) {
  const [f, setF] = useState<Filters>(value);
  const set = <K extends keyof Filters>(k: K) => (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value || undefined }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const sel = (k: keyof Filters, label: string, opts: [string, string][]) => (
    <label className={labelCls}>{label}
      <select className={inputCls} value={(f[k] as string) ?? ''} onChange={set(k)}>
        <option value="">Todos</option>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  const plansOf = plans.filter((p) => !f.family || p.family === f.family);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex justify-end bg-black/40" onClick={onClose}>
      <aside role="dialog" aria-label="Filtros avançados" onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[400px] flex-col bg-[var(--color-surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--color-border-card)] px-4 py-3">
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">Filtros avançados</h2>
          <Button size="icon" variant="ghost" aria-label="Fechar" onClick={onClose}><X /></Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {sel('family', 'Produto', [...Object.entries(FAMILY), ['sem_plano', 'Sem plano']])}
          <label className={labelCls}>Plano / lote
            <select className={inputCls} value={f.plan_id ?? ''} onChange={set('plan_id')}>
              <option value="">Todos</option>
              {plansOf.map((p) => <option key={p.id} value={p.id}>{p.name}{p.commercial_status && p.commercial_status !== 'ativo' ? ` (${p.commercial_status})` : ''}</option>)}
            </select>
          </label>
          {sel('contract', 'Contrato', Object.entries(CONTRACT).map(([k, v]) => [k, v.label]))}
          {sel('financial', 'Financeiro', Object.entries(FINANCIAL).map(([k, v]) => [k, v.label]))}
          {sel('registration', 'Cadastro / documentos', Object.entries(REGISTRATION).map(([k, v]) => [k, v.label]))}
          {sel('access', 'Acesso ao parque', Object.entries(ACCESS).map(([k, v]) => [k, v.label]))}
          {sel('addendum', 'Aditivo', Object.entries(ADDENDUM).map(([k, v]) => [k, v.label]))}
          {sel('origin', 'Origem do dado', Object.entries(ORIGIN))}
          {sel('pocket', 'Situação no Pocket', [...Object.entries(POCKET_STATUS), ['sem', 'Sem dado do Pocket']])}
          {sel('launched', 'Lançado no Pocket', [['sim', 'Sim'], ['nao', 'Não']])}
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Próx. vencimento de<input type="date" className={inputCls} value={f.due_from ?? ''} onChange={set('due_from')} /></label>
            <label className={labelCls}>até<input type="date" className={inputCls} value={f.due_to ?? ''} onChange={set('due_to')} /></label>
          </div>
        </div>
        <div className="flex gap-2 border-t border-[var(--color-border-card)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button variant="outline" className="flex-1" onClick={() => setF({})}>Limpar</Button>
          <Button className="flex-1" onClick={() => onApply(f)}>Aplicar</Button>
        </div>
      </aside>
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------------------------------------ ações da linha
export type RowAction = 'abrir' | 'dependentes' | 'parcelas' | 'historico' | 'documentos' | 'copiar' | 'contato' | 'observacao';

export function rowActions(r: MemberRow): { key: RowAction; label: string; icon: ReactNode; disabled?: string }[] {
  return [
    { key: 'abrir', label: 'Abrir cadastro', icon: <UserRound className="h-4 w-4" /> },
    { key: 'dependentes', label: 'Dependentes', icon: <UsersRound className="h-4 w-4" /> },
    { key: 'parcelas', label: 'Parcelas', icon: <Receipt className="h-4 w-4" /> },
    { key: 'historico', label: 'Histórico', icon: <History className="h-4 w-4" /> },
    { key: 'documentos', label: 'Documentos', icon: <FileText className="h-4 w-4" />, disabled: r.recad_submission_id ? undefined : 'Sem documentos: não veio do recadastramento' },
    { key: 'copiar', label: 'Copiar nº do passaporte', icon: <Copy className="h-4 w-4" />, disabled: r.titulo ? undefined : 'Sem nº de passaporte' },
    { key: 'contato', label: 'Iniciar contato (WhatsApp)', icon: <MessageCircle className="h-4 w-4" />, disabled: r.holder_phone ? undefined : 'Sem celular' },
    { key: 'observacao', label: 'Registrar observação', icon: <StickyNote className="h-4 w-4" /> },
  ];
}

export function RowMenu({ row, onAction }: { row: MemberRow; onAction: (a: RowAction) => void }) {
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  function toggle() {
    if (pos) { setPos(null); return; }
    const r = btn.current!.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < 340;
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left: Math.max(8, Math.min(r.right - 240, window.innerWidth - 248)), up });
  }
  return (
    <>
      <Button ref={btn} size="icon" variant="ghost" aria-label={`Ações de ${row.holder_name}`} aria-haspopup="menu" aria-expanded={!!pos}
        onClick={(e) => { e.stopPropagation(); toggle(); }}><MoreVertical /></Button>
      {pos && createPortal(
        <>
          <div className="fixed inset-0 z-[80]" onClick={() => setPos(null)} />
          <div role="menu" className="fixed z-[81] w-[240px] rounded-[var(--radius-card)] border border-[var(--color-border-card)] bg-[var(--color-surface-raised)] p-1 shadow-xl"
            style={pos.up ? { bottom: window.innerHeight - pos.top, left: pos.left } : { top: pos.top, left: pos.left }}>
            {rowActions(row).map((a) => (
              <button key={a.key} type="button" role="menuitem" disabled={!!a.disabled} title={a.disabled}
                onClick={(e) => { e.stopPropagation(); setPos(null); onAction(a.key); }}
                className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent">
                <span className="text-[var(--color-text-muted)]">{a.icon}</span>{a.label}
              </button>
            ))}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ observação
export function NoteDialog({ row, onClose, onSaved }: { row: { id: string; holder_name: string }; onClose: () => void; onSaved?: () => void }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    const t = text.trim();
    if (t.length < 2) { toast.error('Escreva a observação.'); return; }
    setSaving(true);
    const { error } = await getSupabase().rpc('soc_add_note', { p_member: row.id, p_text: t });
    setSaving(false);
    if (error) { toast.error('Não foi possível registrar', { description: dbError(error.message) }); return; }
    toast.success('Observação registrada no histórico');
    onSaved?.();
    onClose();
  }
  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} title="Registrar observação" description={row.holder_name}>
      <label className={labelCls}>Observação interna (fica no histórico, não se apaga)
        <textarea className={`${inputCls} h-28 py-2`} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} autoFocus />
      </label>
      <div className="mt-1 text-right text-[11px] text-[var(--color-text-muted)]">{text.length}/2000</div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button onClick={() => void save()} loading={saving}>Registrar</Button>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------ painel do selecionado
export function SidePanel({ row, onClose, onAction, sheet }: { row: MemberRow; onClose: () => void; onAction: (a: RowAction) => void; sheet?: boolean }) {
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet, onClose]);
  const reason = accessReason(row.contract_status, row.financial_status);
  const wa = waLink(row.holder_phone);
  const line = (icon: ReactNode, label: string, value: ReactNode, action?: RowAction) => (
    <button type="button" disabled={!action} onClick={() => action && onAction(action)}
      className="flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] py-2.5 text-left last:border-b-0 enabled:hover:bg-[var(--color-surface-hover)] disabled:cursor-default">
      <span className="shrink-0 text-[var(--color-text-muted)]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] text-[var(--color-text-muted)]">{label}</span>
        <span className="block min-w-0 text-sm font-medium text-[var(--color-text-primary)]">{value}</span>
      </span>
      {action && <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />}
    </button>
  );
  const body = (
    <>
      <div className="flex items-start gap-3">
        <Avatar name={row.holder_name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="break-words text-base font-bold leading-tight text-[var(--color-text-primary)]">{row.holder_name}</div>
          <div className="mt-0.5 text-xs text-[var(--color-text-muted)]">Titular{row.titulo ? ` · Passaporte ${row.titulo}` : ''}{row.cpf_masked ? ` · CPF ${row.cpf_masked}` : ''}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5"><Pill l={CONTRACT[row.contract_status]} title="Situação do contrato" /></div>
        </div>
        <Button size="icon" variant="ghost" aria-label="Fechar painel" onClick={onClose}>{sheet ? <X /> : <PanelRightClose />}</Button>
      </div>
      {row.divergence && (
        <div className="mt-3 rounded-[var(--radius-control)] bg-[rgba(245,158,11,0.14)] px-3 py-2 text-xs font-medium text-[var(--color-text-primary)]">
          Divergência com o Pocket: {row.divergence}
        </div>
      )}
      <div className="mt-3">
        {line(<Layers className="h-4 w-4" />, 'Plano atual', row.plan_name ? `${row.plan_name}${row.plan_family && !row.plan_name.toUpperCase().includes(FAMILY[row.plan_family].toUpperCase()) ? ` · ${FAMILY[row.plan_family]}` : ''}` : 'Sem plano', 'abrir')}
        {line(<UsersRound className="h-4 w-4" />, 'Titular / dependentes', `1 titular / ${row.dep_count} dependente${row.dep_count === 1 ? '' : 's'}${row.people_count ? ` · contrato p/ ${row.people_count} pessoa(s)` : ''}`, 'dependentes')}
        {line(<FileText className="h-4 w-4" />, 'Aditivo do contrato', <Pill l={ADDENDUM[row.addendum_status]} />)}
        {line(<Receipt className="h-4 w-4" />, 'Parcelas', row.inst_total ? <span className="flex flex-wrap items-center gap-2">{row.inst_paid}/{row.inst_total} pagas <Pill l={FINANCIAL[row.financial_status]} /></span> : <Pill l={FINANCIAL[row.financial_status]} />, 'parcelas')}
        {line(<CalendarClock className="h-4 w-4" />, 'Próximo vencimento', row.next_due ? fmtDate(row.next_due) : '—', 'parcelas')}
        {line(<ScanFace className="h-4 w-4" />, 'Cadastro facial (informado pela equipe)', <Pill l={FACIAL[row.facial_status]} />)}
        {line(<ShieldCheck className="h-4 w-4" />, 'Acesso ao parque', <span className="flex flex-wrap items-center gap-2"><Pill l={ACCESS[row.access_status]} />{reason && <span className="text-xs text-[var(--color-text-muted)]">{reason}</span>}</span>)}
        {line(<UserRound className="h-4 w-4" />, 'Cadastro / documentos', <Pill l={REGISTRATION[row.registration_status]} />)}
        {line(<MessageCircle className="h-4 w-4" />, 'Celular', row.holder_phone ? formatPhoneDisplay(row.holder_phone) : '—')}
        {line(<History className="h-4 w-4" />, 'Origem do dado', row.pocket_status ? `${ORIGIN[row.origin]} · Pocket: ${row.pocket_status}` : ORIGIN[row.origin], 'historico')}
      </div>
      <div className="mt-4 flex flex-col gap-2">
        <Link to={`/socios/${row.id}`} className="inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)]">
          <UserRound className="h-4 w-4" /> Ver cadastro
        </Link>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => onAction('historico')}><History className="h-4 w-4" /> Histórico</Button>
          <Button variant="outline" onClick={() => onAction('observacao')}><StickyNote className="h-4 w-4" /> Observação</Button>
          <Button variant="outline" disabled={!row.recad_submission_id} title={row.recad_submission_id ? undefined : 'Sem documentos: não veio do recadastramento'} onClick={() => onAction('documentos')}><FileText className="h-4 w-4" /> Documentos</Button>
          {wa
            ? <a href={wa} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-card)] text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
            : <Button variant="outline" disabled title="Sem celular"><MessageCircle className="h-4 w-4" /> WhatsApp</Button>}
        </div>
        {row.titulo && <Button variant="ghost" onClick={() => void copyText(row.titulo!, 'Nº do passaporte copiado')}><Copy className="h-4 w-4" /> Copiar nº do passaporte</Button>}
      </div>
    </>
  );
  if (!sheet) return <aside className={`${boxCls} h-full overflow-y-auto p-4`} aria-label="Resumo do sócio">{body}</aside>;
  // Tablet/computador estreito: gaveta à direita. Celular: folha de baixo.
  const wide = typeof window !== 'undefined' && window.innerWidth >= 768;
  return createPortal(
    <div className={`fixed inset-0 z-[70] flex bg-black/40 ${wide ? 'justify-end' : 'items-end'}`} onClick={onClose}>
      <div role="dialog" aria-label="Resumo do sócio" onClick={(e) => e.stopPropagation()}
        className={wide
          ? 'h-full w-[380px] max-w-full overflow-y-auto bg-[var(--color-surface)] p-4 shadow-2xl'
          : 'max-h-[88dvh] w-full overflow-y-auto rounded-t-[18px] bg-[var(--color-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl'}>
        {!wide && <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--color-border-card)]" aria-hidden />}
        {body}
      </div>
    </div>,
    document.body,
  );
}
