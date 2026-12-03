// Parque → Portal do associado → Manutenção (03/12/2026). Configura a taxa de manutenção dos sócios (soc_maint_config, gravação só por
// soc_maint_config_save — socios.finance) e gera/simula as parcelas do mês (soc_maint_generate). As parcelas aparecem no portal, em
// Pagamentos, e na aba Parcelas do sócio. AMAI PRIME não tem manutenção.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, Receipt, Trash2, Wrench } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { formatBRL, maskMoney, parseBRL } from '@/lib/money';
import { btn, btnPrimary, F, fieldCls, Panel, Pill, Toggle } from './ui';

interface Row { from: string; cents: number; phase2?: boolean }
interface Cfg {
  org_id: string; enabled: boolean; start_month: string; due_day: number; notify_day: number; infinity_schedule: Row[];
  phase2_opened_on: string | null; amai10_person_cents: number | null; updated_at: string;
}
interface Gen { ok: boolean; error?: string; note?: string; dry?: boolean; month: string; due_date?: string; created: number; existing: number; total_cents: number;
  items: Array<{ member_id: string; name: string; titulo: string | null; family: string; people: number | null; amount_cents: number }> }

const ym = (d: string) => d.slice(0, 7);
const mm = (d: string) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
const thisMonth = () => `${new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 7)}-01`;
const nextMonth = () => { const d = new Date(`${thisMonth()}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };
const db = () => getSupabase().schema('whatsapp_hub');
const errMsg = (m: string) => (/does not exist|schema cache/i.test(m) ? 'O banco ainda não tem a manutenção (rode o script da VPS).' : m);

export function MaintenancePanel() {
  const perms = usePermission();
  const can = perms.can('socios.finance');
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [form, setForm] = useState<{ enabled: boolean; start: string; due: string; notify: string; rows: Array<{ from: string; value: string; phase2: boolean }>; phase2: string; a10: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [month, setMonth] = useState(thisMonth());
  const [gen, setGen] = useState<Gen | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await db().from('soc_maint_config').select('*').maybeSingle();
    if (error) { setErr(errMsg(error.message)); return; }
    const c = data as Cfg | null;
    setCfg(c);
    setForm({
      enabled: c?.enabled ?? false, start: ym(c?.start_month ?? '2027-02-01'), due: String(c?.due_day ?? 5), notify: String(c?.notify_day ?? 1),
      rows: (c?.infinity_schedule ?? [{ from: '2027-02-01', cents: 15990 }, { from: '2028-02-01', cents: 22990 }, { from: '2029-02-01', cents: 29990, phase2: true }])
        .map((r) => ({ from: ym(r.from), value: maskMoney(String(r.cents)), phase2: !!r.phase2 })),
      phase2: c?.phase2_opened_on ?? '', a10: c?.amai10_person_cents ? maskMoney(String(c.amai10_person_cents)) : '',
    });
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (err) return <Panel icon={<Wrench className="h-5 w-5" />} title="Taxa de manutenção"><p className="text-sm text-[var(--color-danger,#dc2626)]">{err}</p></Panel>;
  if (!form) return <Panel icon={<Wrench className="h-5 w-5" />} title="Taxa de manutenção"><Loader2 className="h-5 w-5 animate-spin" /></Panel>;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm({ ...form, [k]: v });
  const ro = !can;

  const save = async () => {
    const due = Number(form.due), notify = Number(form.notify);
    if (!(due >= 1 && due <= 28) || !(notify >= 1 && notify <= due)) { toast.error('Dia do aviso entre 1 e o dia do vencimento (máx. 28).'); return; }
    const rows = form.rows.map((r) => ({ from: `${r.from}-01`, cents: parseBRL(r.value) ?? 0, ...(r.phase2 ? { phase2: true } : {}) }));
    if (rows.some((r) => !/^\d{4}-\d{2}-01$/.test(r.from) || r.cents <= 0)) { toast.error('Cada linha do Infinity precisa do mês e de um valor.'); return; }
    const a10 = form.a10.trim() ? parseBRL(form.a10) : null;
    if (form.a10.trim() && !a10) { toast.error('Valor por pessoa do AMAI 10 inválido.'); return; }
    setSaving(true);
    const { error } = await db().rpc('soc_maint_config_save', { p: {
      enabled: form.enabled, start_month: `${form.start}-01`, due_day: due, notify_day: notify, infinity_schedule: rows,
      phase2_opened_on: form.phase2 || '', amai10_person_cents: a10 ? String(a10) : '',
    } });
    setSaving(false);
    if (error) { toast.error('Não foi possível salvar', { description: errMsg(error.message) }); return; }
    toast.success('Manutenção salva.'); setGen(null); void load();
  };
  const run = async (dry: boolean) => {
    if (!cfg) { toast.error('Salve a configuração antes.'); return; }
    if (!dry && !window.confirm(`Gerar as parcelas de manutenção de ${mm(month)}? Elas aparecem na hora no portal dos sócios.`)) return;
    setBusy(true);
    const { data, error } = await db().rpc('soc_maint_generate', { p_org: cfg.org_id, p_month: month, p_dry: dry });
    setBusy(false);
    if (error) { toast.error(errMsg(error.message)); return; }
    const g = data as Gen;
    if (!g.ok) { toast.error(g.error ?? 'Não gerou.'); return; }
    setGen(g);
    if (!dry) toast.success(`${g.created} parcela(s) gerada(s).`);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel icon={<Wrench className="h-5 w-5" />} title="Taxa de manutenção" subtitle="Mensal, só contrato vigente. AMAI PRIME não tem.">
        <div className="grid gap-3">
          <div className="flex items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm">
            <span className="flex-1 font-medium">Cobrança automática ligada</span>
            <Toggle label="Cobrança ligada" on={form.enabled} disabled={ro} onChange={(v) => set('enabled', v)} />
          </div>
          <p className="text-xs text-[var(--color-text-muted)]">Ligada: todo dia 1 (05:05 no Acre) o sistema lança a parcela "Manutenção MM/AAAA" de cada sócio — nunca duas vezes no mesmo mês. O aviso sai pelo "Avisar vencimento" das configurações (WhatsApp/e-mail).</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Começa em (mês)"><input type="month" className={fieldCls} disabled={ro} value={form.start} onChange={(e) => set('start', e.target.value)} /></F>
            <F label="Dia do aviso"><input type="number" min={1} max={28} className={fieldCls} disabled={ro} value={form.notify} onChange={(e) => set('notify', e.target.value)} /></F>
            <F label="Dia do vencimento"><input type="number" min={1} max={28} className={fieldCls} disabled={ro} value={form.due} onChange={(e) => set('due', e.target.value)} /></F>
          </div>
          <div className="rounded-lg border border-[var(--color-border-card)] p-3">
            <p className="text-sm font-medium">AMAI INFINITY — valor por passaporte</p>
            <p className="mb-2 text-xs text-[var(--color-text-muted)]">Vale a última linha cujo mês já chegou. Linha "só com a 2ª fase" vale a partir do mês seguinte à abertura da 2ª fase; sem ela, continua o valor anterior. Reajuste de 2030 em diante (IPCA + 5 p.p.): inclua a linha com o valor novo.</p>
            <ul className="flex flex-col gap-2">
              {form.rows.map((r, i) => (
                <li key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,8rem)_auto] items-center gap-2 sm:grid-cols-[11rem_8rem_minmax(0,1fr)_auto]">
                  <input type="month" aria-label="A partir de" className={`${fieldCls} col-span-1`} disabled={ro} value={r.from} onChange={(e) => set('rows', form.rows.map((x, k) => (k === i ? { ...x, from: e.target.value } : x)))} />
                  <input aria-label="Valor" inputMode="numeric" className={fieldCls} disabled={ro} value={r.value} onChange={(e) => set('rows', form.rows.map((x, k) => (k === i ? { ...x, value: maskMoney(e.target.value) } : x)))} />
                  <label className="col-span-2 flex items-center gap-1.5 text-xs sm:col-span-1"><input type="checkbox" disabled={ro} checked={r.phase2} onChange={(e) => set('rows', form.rows.map((x, k) => (k === i ? { ...x, phase2: e.target.checked } : x)))} />só com a 2ª fase</label>
                  {!ro && <button type="button" className="justify-self-end text-[var(--color-text-muted)] hover:text-[#dc2626]" aria-label="Tirar linha" onClick={() => set('rows', form.rows.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
            {!ro && <button type="button" className={`${btn} mt-2`} onClick={() => set('rows', [...form.rows, { from: '', value: '', phase2: false }])}><Plus className="h-4 w-4" />Incluir linha</button>}
            <F label="2ª fase aberta em" className="mt-3 max-w-xs" help="Vazio = 2ª fase ainda não abriu."><input type="date" className={fieldCls} disabled={ro} value={form.phase2} onChange={(e) => set('phase2', e.target.value)} /></F>
          </div>
          <F label="AMAI 10 — valor por pessoa (× pessoas do passaporte)" help="Vazio = o AMAI 10 não é cobrado ainda.">
            <input inputMode="numeric" className={`${fieldCls} max-w-xs`} disabled={ro} value={form.a10} placeholder="R$ 0,00" onChange={(e) => set('a10', maskMoney(e.target.value))} />
          </F>
          {can ? <div><button type="button" className={btnPrimary} disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}Salvar</button></div>
            : <p className="text-xs text-[var(--color-text-muted)]">Só quem tem a permissão de lançar parcelas dos sócios (socios.finance) altera.</p>}
        </div>
      </Panel>
      <Panel icon={<Receipt className="h-5 w-5" />} title="Parcelas do mês" subtitle="Confira antes (Simular) ou gere na hora o mês atual ou o próximo.">
        <div className="flex flex-wrap items-end gap-2">
          <F label="Mês"><select className={fieldCls} value={month} onChange={(e) => { setMonth(e.target.value); setGen(null); }}>
            <option value={thisMonth()}>{mm(thisMonth())} (atual)</option><option value={nextMonth()}>{mm(nextMonth())} (próximo)</option>
          </select></F>
          <button type="button" className={btn} disabled={busy || !cfg} onClick={() => void run(true)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Simular</button>
          {can && <button type="button" className={btnPrimary} disabled={busy || !cfg?.enabled} title={cfg?.enabled ? undefined : 'Ligue a cobrança antes'} onClick={() => void run(false)}>Gerar agora</button>}
        </div>
        {gen && (
          <div className="mt-3 text-sm">
            {gen.note ? <p className="text-[var(--color-text-secondary)]">{gen.note}</p> : (
              <>
                <p className="flex flex-wrap items-center gap-2">
                  <Pill tone={gen.dry ? 'info' : 'ok'}>{gen.dry ? 'Simulação' : 'Gerado'}</Pill>
                  <span><b>{gen.created}</b> {gen.dry ? 'a gerar' : 'gerada(s)'} · {gen.existing} já existia(m) · total <b>{formatBRL(gen.total_cents)}</b>{gen.due_date ? ` · vence ${gen.due_date.split('-').reverse().join('/')}` : ''}</span>
                </p>
                {gen.items.length > 0 && (
                  <div className="mt-2 max-h-80 overflow-auto rounded-lg border border-[var(--color-border-card)]">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-[var(--color-surface-raised,var(--color-surface))] text-left text-[var(--color-text-muted)]"><tr><th className="px-2 py-1.5">Nº</th><th className="px-2 py-1.5">Titular</th><th className="px-2 py-1.5">Plano</th><th className="px-2 py-1.5 text-right">Valor</th></tr></thead>
                      <tbody>{gen.items.map((it) => (
                        <tr key={it.member_id} className="border-t border-[var(--color-border-soft,var(--color-border-card))]">
                          <td className="px-2 py-1.5">{it.titulo ?? '—'}</td><td className="px-2 py-1.5">{it.name}</td>
                          <td className="px-2 py-1.5">{it.family === 'infinity' ? 'Infinity' : `AMAI 10 · ${it.people ?? 1} pess.`}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{formatBRL(it.amount_cents)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
