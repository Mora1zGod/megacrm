import { useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { getSupabase } from '@/lib/supabase';
import { FAMILY, brl, dbError, inputCls, labelCls, onlyDigits, parseBRL, type Plan, type PlanFamily } from './sociosShared';

// Planos dos sócios: lista + criar/editar. Plano não se apaga: desativa (some do cadastro novo).
export default function PlansDialog({ plans, canManage, onClose, onChanged }: { plans: Plan[]; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const [edit, setEdit] = useState<Plan | 'new' | null>(null);
  return (
    <Dialog open onClose={onClose} title="Planos" widthClass="max-w-2xl">
      {edit ? <PlanForm plan={edit === 'new' ? null : edit} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} /> : (
        <>
          <div className="max-h-[60vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-[var(--color-text-muted)]"><th className="py-2 pr-2 font-medium">Plano</th><th className="py-2 pr-2 font-medium">Tipo</th><th className="py-2 pr-2 font-medium">Pessoas</th><th className="py-2 pr-2 text-right font-medium">Valor</th><th className="py-2" /></tr></thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id} className={`border-t border-[var(--color-border-soft)] ${p.is_active ? '' : 'opacity-50'}`}>
                    <td className="py-2 pr-2 text-[var(--color-text-primary)]">{p.name}{!p.is_active && ' (desativado)'}</td>
                    <td className="py-2 pr-2 text-[var(--color-text-secondary)]">{FAMILY[p.family]}{p.lote ? ` · ${p.lote}º lote` : ''}</td>
                    <td className="py-2 pr-2 text-[var(--color-text-secondary)]">{p.people_max ?? '—'}</td>
                    <td className="py-2 pr-2 text-right text-[var(--color-text-primary)]">{p.price_cents != null ? brl(p.price_cents) : '—'}</td>
                    <td className="py-1 text-right">{canManage && <Button size="icon" variant="ghost" aria-label={`Editar ${p.name}`} onClick={() => setEdit(p)}><Pencil /></Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-between gap-2">
            {canManage ? <Button variant="outline" onClick={() => setEdit('new')}><Plus className="h-4 w-4" /> Novo plano</Button> : <span />}
            <Button onClick={onClose}>Fechar</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

function PlanForm({ plan, onCancel, onSaved }: { plan: Plan | null; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(plan?.name ?? '');
  const [family, setFamily] = useState<PlanFamily>(plan?.family ?? 'prime');
  const [lote, setLote] = useState(plan?.lote ? String(plan.lote) : '');
  const [people, setPeople] = useState(plan?.people_max ? String(plan.people_max) : '');
  const [price, setPrice] = useState(plan?.price_cents != null ? (plan.price_cents / 100).toFixed(2).replace('.', ',') : '');
  const [term, setTerm] = useState(plan?.term_months ? String(plan.term_months) : '');
  const [active, setActive] = useState(plan?.is_active ?? true);
  const [saving, setSaving] = useState(false);
  async function save() {
    if (name.trim().length < 2) { toast.error('Informe o nome do plano.'); return; }
    const row = {
      name: name.trim(), family, lote: lote ? Number(lote) : null, people_max: people ? Number(people) : null,
      price_cents: price ? parseBRL(price) : null, term_months: term ? Number(term) : null, is_active: active,
    };
    setSaving(true);
    const sb = getSupabase();
    const { error } = plan ? await sb.from('soc_plans').update(row).eq('id', plan.id) : await sb.from('soc_plans').insert(row);
    setSaving(false);
    if (error) { toast.error('Não foi possível salvar', { description: dbError(error.message) }); return; }
    toast.success('Plano salvo');
    onSaved();
  }
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={`${labelCls} sm:col-span-2`}>Nome<input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus /></label>
        <label className={labelCls}>Tipo
          <select className={inputCls} value={family} onChange={(e) => setFamily(e.target.value as PlanFamily)}>{Object.entries(FAMILY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className={labelCls}>Lote<input className={inputCls} inputMode="numeric" value={lote} onChange={(e) => setLote(onlyDigits(e.target.value).slice(0, 2))} /></label>
        <label className={labelCls}>Máximo de pessoas<input className={inputCls} inputMode="numeric" value={people} onChange={(e) => setPeople(onlyDigits(e.target.value).slice(0, 2))} /></label>
        <label className={labelCls}>Valor total<input className={inputCls} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="R$ 0,00" /></label>
        <label className={labelCls}>Vigência (meses)<input className={inputCls} inputMode="numeric" value={term} onChange={(e) => setTerm(onlyDigits(e.target.value).slice(0, 3))} /></label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-[var(--color-text-primary)]"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4" /> Ativo (aparece no cadastro)</label>
      </div>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onCancel} disabled={saving}>Voltar</Button><Button onClick={() => void save()} loading={saving}>Salvar plano</Button></div>
    </div>
  );
}
