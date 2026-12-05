// Portal do associado — "Atualização cadastral" (04/12/2026, pedido do Gabriel). Aparece UMA vez, na 1ª entrada de cada associado,
// por cima do portal: 1 Seus dados · 2 Dependentes · 3 Confirmação · 4 Finalizar. Puxa o que já existe e pede o que falta do titular
// (endereço, RG, contatos). Nome e CPF ficam travados. Dependentes: confere e corrige; incluir/retirar vira pedido para a equipe.
// No AMAI INFINITY o aceite do aditivo vai junto, discreto: "Li e concordo com a atualização do meu plano" + "Ver documento completo".
// Quem ainda tem só o aditivo pendente (já fez o cadastro) vê o PlanUpdateGate, no mesmo estilo pequeno.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, CircleCheck, FileText, Home, IdCard, Loader2, Lock, LogOut, Mail, MapPin, Phone, ShieldCheck, Undo2, UserRound, Users,
} from 'lucide-react';
import { ProtectedPdf, clampZoom } from '@/components/doc-viewer/DocViewer';
import { lookupCep } from '@/lib/cnpj-lookup';
import { cpfOk, dateOk, maskCep, maskCpf, maskDate, maskPhone, UFS } from '../siteApi';

type Resp<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
export type PortalApi = <T>(body: Record<string, unknown>) => Promise<Resp<T>>;

// PDF vindo do servidor em base64 → endereço local (blob) só para o visualizador desta aba
export function pdfBlobUrl(b64: string) {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}
export const NO_COPY = { onContextMenu: (e: React.SyntheticEvent) => e.preventDefault(), onCopy: (e: React.SyntheticEvent) => e.preventDefault(), onCut: (e: React.SyntheticEvent) => e.preventDefault(), onDragStart: (e: React.SyntheticEvent) => e.preventDefault() };

const REL: Record<string, string> = { conjuge: 'Cônjuge', filho: 'Filho(a)', pai: 'Pai', mae: 'Mãe', sogro: 'Sogro', sogra: 'Sogra', outro: 'Outro' };
const STEPS = ['Seus dados', 'Dependentes', 'Confirmação', 'Finalizar'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const toBr = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const toIso = (br: string) => (/^\d{2}\/\d{2}\/\d{4}$/.test(br) ? br.split('/').reverse().join('-') : '');
const inp = 'h-12 w-full rounded-xl border border-[#cfdbea] bg-white pl-11 pr-3 text-[16px] text-[#12243d] outline-none placeholder:text-[#8a94a6] focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20 disabled:bg-[#eef2f7] disabled:text-[#5b6478]';
const inpPlain = inp.replace('pl-11', 'pl-3');
const btnBlue = 'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#1b5fc8] px-7 text-[15px] font-bold text-white transition-colors hover:bg-[#10366f] disabled:cursor-not-allowed disabled:opacity-50';
const btnGreen = 'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#2fbf4f] to-[#169a3c] px-7 text-[15px] font-bold text-white shadow-md transition disabled:cursor-not-allowed disabled:from-[#a9bfe6] disabled:to-[#a9bfe6] disabled:shadow-none';
const btnGhost = 'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-[#cfdbea] bg-white px-5 text-[15px] font-semibold text-[#12243d] hover:bg-[#f1f6fd]';

type Holder = { name: string; cpf: string | null; birth: string; email: string; phone: string; phone2: string; rg: string; rg_issuer: string; cep: string; street: string; number: string; district: string; city: string; uf: string };
type Dep = { id: string; name: string; relationship: string; birth: string; cpf: string };
type ProfileResp = {
  holder: { name: string; cpf: string | null; holder_birth: string | null; holder_email: string | null; holder_phone: string | null; holder_phone2: string | null; holder_rg: string | null; holder_rg_issuer: string | null; address_cep: string | null; address_street: string | null; address_number: string | null; address_district: string | null; address_city: string | null; address_uf: string | null };
  dependents: Array<{ id: string; name: string; relationship: string; birth_date: string | null; cpf: string | null }>;
  plan_people: number | null; addendum: { pending: boolean } | null;
};

function Field({ label, icon: Icon, children, hint, full }: { label: string; icon?: typeof Mail; children: ReactNode; hint?: string; full?: boolean }) {
  return (
    <label className={`grid gap-1.5 text-sm font-semibold text-[#12243d] ${full ? 'sm:col-span-2' : ''}`}>
      {label}
      <span className="relative block">{Icon && <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#1b5fc8]" strokeWidth={1.8} />}{children}</span>
      {hint && <span className="text-xs font-normal text-[#5b6478]">{hint}</span>}
    </label>
  );
}

// Visualizador protegido (sem copiar/baixar/imprimir) do documento da atualização do plano
function DocOverlay({ api, onClose }: { api: PortalApi; onClose: () => void }) {
  const [doc, setDoc] = useState<{ url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    let url = '';
    void api<{ title: string; pdf: string }>({ action: 'addendum_doc' }).then((r) => { if (!r.ok) { setErr(r.error); return; } url = pdfBlobUrl(r.pdf); setDoc({ url }); });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [api]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['s', 'p', 'c', 'a'].includes(e.key.toLowerCase())) e.preventDefault();
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="addendum-view fixed inset-0 z-[1010] flex items-center justify-center bg-[#0a2350]/60 sm:p-6" role="dialog" aria-modal="true" aria-label="Atualização do plano" {...NO_COPY}>
      <div className="relative flex h-full w-full max-w-[920px] flex-col overflow-hidden bg-[#f4f8ff] sm:h-[94dvh] sm:rounded-[24px] sm:shadow-2xl">
        <div className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6">
          <button type="button" onClick={onClose} aria-label="Voltar" className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-xl border border-[#d3e2f0] bg-white text-[#0a2350] hover:bg-[#eef4fc]"><ArrowLeft className="h-5 w-5" /></button>
          <h2 className="min-w-0 flex-1 font-display text-lg font-bold text-[#0a2350] sm:text-xl">Atualização do plano</h2>
          <div className="flex shrink-0 items-center gap-1 rounded-xl border border-[#d3e2f0] bg-white p-1">
            <button type="button" aria-label="Diminuir" onClick={() => setZoom((z) => clampZoom(z / 1.25))} className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-xl font-bold text-[#1b5fc8] hover:bg-[#eef4fc]">−</button>
            <button type="button" aria-label="Ampliar" onClick={() => setZoom((z) => clampZoom(z * 1.25))} className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-xl font-bold text-[#1b5fc8] hover:bg-[#eef4fc]">+</button>
          </div>
        </div>
        <p className="mx-4 flex items-center gap-2 rounded-xl bg-[#dfeafb] px-3 py-2 text-xs text-[#12243d]/80 sm:mx-6"><ShieldCheck className="h-4 w-4 shrink-0 text-[#1b5fc8]" />Visualização protegida: não pode ser copiado, impresso ou baixado.</p>
        <div className="relative mx-2 mt-2 min-h-0 flex-1 overflow-hidden rounded-2xl bg-white shadow-inner sm:mx-6">
          {doc ? <ProtectedPdf url={doc.url} zoom={zoom} setZoom={setZoom} />
            : err ? <p role="alert" className="p-6 text-center text-sm font-semibold text-[#b53a1d]">{err}</p>
              : <div className="grid h-full place-items-center"><Loader2 className="h-7 w-7 animate-spin text-[#1b5fc8]" /></div>}
        </div>
        <div className="shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
          <button type="button" onClick={onClose} className={`${btnBlue} mx-auto flex w-full max-w-[360px]`}><Undo2 className="h-5 w-5" />Voltar</button>
        </div>
      </div>
    </div>
  );
}

// a caixinha discreta do aceite (só Infinity)
function PlanUpdateCheck({ checked, onChange, onView }: { checked: boolean; onChange: (v: boolean) => void; onView: () => void }) {
  return (
    <div className="rounded-xl border border-[#d3e2f0] bg-[#f6f9fe] px-3.5 py-3">
      <label className="flex cursor-pointer items-start gap-3 text-[15px] text-[#12243d]">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#1b5fc8]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>Li e concordo com a atualização do meu plano.</span>
      </label>
      <button type="button" onClick={onView} className="ml-8 mt-1 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[#1b5fc8] underline underline-offset-2"><FileText className="h-3.5 w-3.5" />Ver documento completo</button>
    </div>
  );
}

const GATE_CSS = '@media print{.addendum-gate,.addendum-view{display:none!important}} .addendum-view{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}';

export function ProfileWizard({ api, firstName, onDone, onLogout }: { api: PortalApi; firstName: string; onDone: () => void; onLogout: () => void }) {
  const [load, setLoad] = useState<{ err?: string } | null>(null);
  const [step, setStep] = useState(0);
  const [h, setH] = useState<Holder | null>(null);
  const [deps, setDeps] = useState<Dep[]>([]);
  const [request, setRequest] = useState('');
  const [needAd, setNeedAd] = useState(false);
  const [agree, setAgree] = useState(false);
  const [view, setView] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cepBusy, setCepBusy] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    setLoad(null);
    void api<ProfileResp>({ action: 'profile' }).then((r) => {
      if (!r.ok) { setLoad({ err: r.error }); return; }
      const x = r.holder;
      setH({ name: x.name, cpf: x.cpf, birth: toBr(x.holder_birth), email: x.holder_email ?? '', phone: maskPhone(x.holder_phone ?? ''), phone2: maskPhone(x.holder_phone2 ?? ''),
        rg: x.holder_rg ?? '', rg_issuer: x.holder_rg_issuer ?? '', cep: maskCep(x.address_cep ?? ''), street: x.address_street ?? '', number: x.address_number ?? '',
        district: x.address_district ?? '', city: x.address_city ?? '', uf: x.address_uf ?? '' });
      setDeps(r.dependents.map((d) => ({ id: d.id, name: d.name, relationship: d.relationship, birth: toBr(d.birth_date), cpf: maskCpf(d.cpf ?? '') })));
      setNeedAd(!!r.addendum?.pending);
      setLoad({});
    });
  }, [api, tries]);

  const set = (k: keyof Holder, v: string) => setH((x) => (x ? { ...x, [k]: v } : x));
  const setDep = (i: number, k: keyof Dep, v: string) => setDeps((l) => l.map((d, j) => (j === i ? { ...d, [k]: v } : d)));
  const fillCep = useCallback(async (cep: string) => {
    const d = cep.replace(/\D/g, '');
    if (d.length !== 8) return;
    setCepBusy(true);
    const viacep = fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: AbortSignal.timeout(3000) }).then(async (r) => {
      const j = await r.json() as Record<string, string>;
      if (j.erro || !j.localidade) throw new Error('cep');
      return { street: j.logradouro, district: j.bairro, city: j.localidade, state: j.uf };
    });
    const r = await Promise.any([viacep, lookupCep(d).then((x) => { if (!x?.city) throw new Error('cep'); return x; })]).catch(() => null);
    setCepBusy(false);
    if (!r) return;
    setH((x) => (x ? { ...x, street: x.street || r.street || '', district: x.district || r.district || '', city: r.city || x.city, uf: r.state || x.uf } : x));
  }, []);

  const checkHolder = (): string | null => {
    if (!h) return 'Carregando…';
    if (!dateOk(h.birth)) return 'Confira sua data de nascimento (dd/mm/aaaa).';
    if (!EMAIL_RE.test(h.email.trim())) return 'Informe um e-mail válido.';
    if (h.phone.replace(/\D/g, '').length !== 11) return 'Informe o celular com DDD.';
    const p2 = h.phone2.replace(/\D/g, '');
    if (p2 && p2.length < 10) return 'Confira o telefone de recado.';
    if (h.cep.replace(/\D/g, '').length !== 8) return 'Informe o CEP.';
    if (h.street.trim().length < 3) return 'Informe a rua.';
    if (!h.number.trim()) return 'Informe o número (ou S/N).';
    if (h.district.trim().length < 2) return 'Informe o bairro.';
    if (h.city.trim().length < 2) return 'Informe a cidade.';
    if (!UFS.includes(h.uf)) return 'Escolha o estado (UF).';
    return null;
  };
  const checkDeps = (): string | null => {
    for (const d of deps) {
      const n = d.name.replace(/\s+/g, ' ').trim();
      if (n.length < 5 || !n.includes(' ') || /\d/.test(n)) return `Informe o nome completo do dependente${n ? ` (${n})` : ''}.`;
      if (!dateOk(d.birth)) return `Confira a data de nascimento de ${n}.`;
      if (d.cpf.replace(/\D/g, '') && !cpfOk(d.cpf)) return `CPF inválido (${n}).`;
    }
    return null;
  };
  const next = () => {
    const e = step === 0 ? checkHolder() : step === 1 ? checkDeps() : null;
    setErr(e);
    if (!e) { setStep((s) => s + 1); window.scrollTo?.(0, 0); document.getElementById('pw-body')?.scrollTo?.(0, 0); }
  };
  const save = async () => {
    if (!h) return;
    const e = checkHolder() ?? checkDeps();
    if (e) { setErr(e); return; }
    setBusy(true); setErr(null);
    const r = await api({
      action: 'profile_save', agree: needAd ? agree : undefined, request: request.trim(),
      holder: { holder_birth: toIso(h.birth), holder_email: h.email.trim(), holder_phone: h.phone, holder_phone2: h.phone2, holder_rg: h.rg, holder_rg_issuer: h.rg_issuer,
        address_cep: h.cep, address_street: h.street, address_number: h.number, address_district: h.district, address_city: h.city, address_uf: h.uf },
      dependents: deps.map((d) => ({ id: d.id, name: d.name, relationship: d.relationship, birth_date: toIso(d.birth), cpf: d.cpf.replace(/\D/g, '') })),
    });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setStep(3);
  };

  const canConfirm = agree;
  const confirmLabel = needAd ? null : 'Confirmo que meus dados estão corretos.';

  return (
    <div className="addendum-gate fixed inset-0 z-[1000] overflow-y-auto bg-[#f2f6fc]" role="dialog" aria-modal="true" aria-labelledby="pw-title" id="pw-body">
      <style>{GATE_CSS}</style>
      <div className="mx-auto flex min-h-dvh w-full max-w-[760px] flex-col px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:pt-8">
        <header className="flex items-center gap-3">
          <img src="/site/logo.png" alt="AMAI Park" className="h-11 w-auto sm:h-14" />
          <div className="min-w-0 flex-1 border-l border-[#d3e2f0] pl-3">
            <p className="text-xs font-semibold text-[#5b6478]">Portal do Associado</p>
            <h1 id="pw-title" className="font-display text-lg font-bold leading-tight text-[#0a2350] sm:text-xl">Atualização cadastral</h1>
          </div>
          {step < 3 && <button type="button" onClick={onLogout} className="inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-2 text-xs font-semibold text-[#5b6478] hover:bg-white"><LogOut className="h-4 w-4" />Sair</button>}
        </header>

        <ol className="mt-5 grid grid-cols-4 gap-1" aria-label="Etapas">
          {STEPS.map((t, i) => (
            <li key={t} className="relative flex flex-col items-center gap-1.5 text-center" aria-current={i === step ? 'step' : undefined}>
              {i > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-[17px] h-[3px] w-full -translate-x-[18px] rounded ${i <= step ? 'bg-[#1b5fc8]' : 'bg-[#d3e2f0]'}`} style={{ width: 'calc(100% - 36px)' }} />}
              <span className={`relative z-10 grid h-9 w-9 place-items-center rounded-full text-sm font-bold ${i < step ? 'bg-[#1b5fc8] text-white' : i === step ? 'bg-[#1b5fc8] text-white ring-4 ring-[#1b5fc8]/20' : 'border-2 border-[#d3e2f0] bg-white text-[#8a94a6]'}`}>
                {i < step ? <Check className="h-5 w-5" strokeWidth={3} /> : i + 1}
              </span>
              <span className={`text-[11px] font-semibold leading-tight sm:text-xs ${i === step ? 'text-[#0a2350]' : 'text-[#5b6478]'}`}>{t}</span>
            </li>
          ))}
        </ol>

        <section className="mt-5 flex-1 rounded-[22px] border border-[#e1eaf5] bg-white p-4 shadow-sm sm:p-7">
          {!load ? <div className="grid h-48 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-[#1b5fc8]" /></div>
            : load.err || !h ? (
              <div className="grid place-items-center gap-3 py-10 text-center">
                <p role="alert" className="text-sm font-semibold text-[#b53a1d]">{load.err ?? 'Não foi possível carregar seus dados.'}</p>
                <button type="button" className={btnBlue} onClick={() => setTries((n) => n + 1)}>Tentar de novo</button>
              </div>
            ) : step === 0 ? (
              <div className="grid gap-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#0a2350]">Olá, {firstName}! Confira seus dados</h2>
                  <p className="mt-1 text-sm text-[#5b6478]">Já preenchemos o que temos. Complete o que falta — leva 1 minutinho.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nome completo" icon={UserRound} full hint="Para corrigir nome ou CPF, fale com a Central de Atendimento.">
                    <input className={inp} value={h.name} disabled /><Lock className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a94a6]" />
                  </Field>
                  <Field label="CPF" icon={IdCard}><input className={inp} value={h.cpf ?? ''} disabled /><Lock className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a94a6]" /></Field>
                  <Field label="Data de nascimento" icon={CalendarDays}><input className={inp} inputMode="numeric" placeholder="dd/mm/aaaa" value={h.birth} onChange={(e) => set('birth', maskDate(e.target.value))} /></Field>
                  <Field label="E-mail" icon={Mail} full><input className={inp} type="email" autoComplete="email" placeholder="seuemail@exemplo.com" value={h.email} onChange={(e) => set('email', e.target.value)} /></Field>
                  <Field label="Celular (WhatsApp)" icon={Phone}><input className={inp} inputMode="tel" autoComplete="tel" placeholder="(68) 99999-9999" value={h.phone} onChange={(e) => set('phone', maskPhone(e.target.value))} /></Field>
                  <Field label="Telefone de recado (opcional)" icon={Phone}><input className={inp} inputMode="tel" placeholder="(68) 3224-0000" value={h.phone2} onChange={(e) => set('phone2', maskPhone(e.target.value))} /></Field>
                  <Field label="RG (opcional)" icon={IdCard}><input className={inp} value={h.rg} maxLength={30} onChange={(e) => set('rg', e.target.value)} /></Field>
                  <Field label="Órgão emissor (opcional)"><input className={inpPlain} placeholder="SSP/AC" value={h.rg_issuer} maxLength={20} onChange={(e) => set('rg_issuer', e.target.value.toUpperCase())} /></Field>
                </div>
                <h3 className="mt-2 flex items-center gap-2 font-display text-base font-bold text-[#0a2350]"><Home className="h-5 w-5 text-[#1b5fc8]" />Endereço</h3>
                <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)_110px]">
                  <Field label="CEP" icon={MapPin}>
                    <input className={inp} inputMode="numeric" autoComplete="postal-code" placeholder="69900-000" value={h.cep}
                      onChange={(e) => { const v = maskCep(e.target.value); set('cep', v); if (v.replace(/\D/g, '').length === 8) void fillCep(v); }} />
                    {cepBusy && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#1b5fc8]" />}
                  </Field>
                  <Field label="Rua"><input className={inpPlain} autoComplete="address-line1" value={h.street} maxLength={160} onChange={(e) => set('street', e.target.value)} /></Field>
                  <Field label="Número"><input className={inpPlain} placeholder="S/N" value={h.number} maxLength={20} onChange={(e) => set('number', e.target.value)} /></Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px]">
                  <Field label="Bairro"><input className={inpPlain} value={h.district} maxLength={100} onChange={(e) => set('district', e.target.value)} /></Field>
                  <Field label="Cidade"><input className={inpPlain} value={h.city} maxLength={100} onChange={(e) => set('city', e.target.value)} /></Field>
                  <Field label="UF">
                    <select className={inpPlain} value={h.uf} onChange={(e) => set('uf', e.target.value)}><option value="">—</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
                  </Field>
                </div>
              </div>
            ) : step === 1 ? (
              <div className="grid gap-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#0a2350]">Seus dependentes</h2>
                  <p className="mt-1 text-sm text-[#5b6478]">Confira os nomes e as datas de nascimento. Se algo estiver errado, é só corrigir.</p>
                </div>
                {!deps.length && <p className="rounded-xl bg-[#f6f9fe] px-4 py-5 text-center text-sm text-[#5b6478]">Nenhum dependente cadastrado no seu plano.</p>}
                {deps.map((d, i) => (
                  <div key={d.id} className="grid gap-3 rounded-2xl border border-[#e1eaf5] bg-[#fbfdff] p-3.5 sm:grid-cols-2">
                    <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#1b5fc8] sm:col-span-2"><Users className="h-4 w-4" />Dependente {i + 1}</p>
                    <Field label="Nome completo" full><input className={inpPlain} value={d.name} maxLength={120} onChange={(e) => setDep(i, 'name', e.target.value.toUpperCase())} /></Field>
                    <Field label="Parentesco">
                      <select className={inpPlain} value={d.relationship} onChange={(e) => setDep(i, 'relationship', e.target.value)}>{Object.entries(REL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                    </Field>
                    <Field label="Nascimento"><input className={inpPlain} inputMode="numeric" placeholder="dd/mm/aaaa" value={d.birth} onChange={(e) => setDep(i, 'birth', maskDate(e.target.value))} /></Field>
                    <Field label="CPF (opcional)" full><input className={inpPlain} inputMode="numeric" placeholder="000.000.000-00" value={d.cpf} onChange={(e) => setDep(i, 'cpf', maskCpf(e.target.value))} /></Field>
                  </div>
                ))}
                <label className="grid gap-1.5 text-sm font-semibold text-[#12243d]">
                  Precisa incluir ou retirar alguém? (opcional)
                  <textarea className="min-h-[88px] w-full rounded-xl border border-[#cfdbea] bg-white px-3 py-2.5 text-[15px] font-normal text-[#12243d] outline-none focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20"
                    maxLength={600} placeholder="Ex.: incluir minha filha Ana Souza, nascida em 10/05/2015." value={request} onChange={(e) => setRequest(e.target.value)} />
                  <span className="text-xs font-normal text-[#5b6478]">A equipe do parque recebe o pedido e faz a alteração para você.</span>
                </label>
              </div>
            ) : step === 2 ? (
              <div className="grid gap-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#0a2350]">Confira e confirme</h2>
                  <p className="mt-1 text-sm text-[#5b6478]">Se precisar mudar algo, toque em Voltar.</p>
                </div>
                <dl className="grid gap-x-6 gap-y-2.5 rounded-2xl bg-[#f6f9fe] p-4 text-sm sm:grid-cols-2">
                  {([
                    ['Nome', h.name], ['CPF', h.cpf ?? '—'], ['Nascimento', h.birth], ['E-mail', h.email.trim()], ['Celular', h.phone], ['Recado', h.phone2 || '—'],
                    ['RG', [h.rg, h.rg_issuer].filter(Boolean).join(' · ') || '—'],
                    ['Endereço', `${h.street}, ${h.number} — ${h.district}, ${h.city}/${h.uf} · CEP ${h.cep}`],
                  ] as Array<[string, string]>).map(([k, v]) => (
                    <div key={k} className={k === 'Endereço' ? 'sm:col-span-2' : ''}><dt className="text-xs text-[#5b6478]">{k}</dt><dd className="break-words font-semibold text-[#12243d]">{v}</dd></div>
                  ))}
                </dl>
                {deps.length > 0 && (
                  <div className="rounded-2xl border border-[#e1eaf5] p-4 text-sm">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1b5fc8]">Dependentes</p>
                    <ul className="grid gap-1.5">{deps.map((d) => <li key={d.id} className="flex flex-wrap justify-between gap-x-3"><span className="font-semibold">{d.name.replace(/\s+/g, ' ').trim()}</span><span className="text-[#5b6478]">{REL[d.relationship] ?? d.relationship} · {d.birth}</span></li>)}</ul>
                  </div>
                )}
                {request.trim() && <p className="rounded-xl bg-[#fff8db] px-3.5 py-2.5 text-sm text-[#5c4500]"><b>Pedido para a equipe:</b> {request.trim()}</p>}
                {needAd ? <PlanUpdateCheck checked={agree} onChange={setAgree} onView={() => setView(true)} />
                  : (
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#d3e2f0] bg-[#f6f9fe] px-3.5 py-3 text-[15px] text-[#12243d]">
                      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#1b5fc8]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                      <span>{confirmLabel}</span>
                    </label>
                  )}
              </div>
            ) : (
              <div className="grid place-items-center gap-3 py-8 text-center">
                <span className="grid h-20 w-20 place-items-center rounded-full bg-[#e3f7e9]"><CircleCheck className="h-12 w-12 text-[#169a3c]" strokeWidth={1.8} /></span>
                <h2 className="font-display text-2xl font-bold text-[#0a2350]">Tudo certo, {firstName}!</h2>
                <p className="max-w-[420px] text-sm text-[#5b6478]">Seu cadastro foi atualizado{needAd ? ' e a atualização do seu plano foi registrada' : ''}.{request.trim() ? ' A equipe do parque vai cuidar do seu pedido sobre os dependentes.' : ''}</p>
              </div>
            )}
          {err && <p role="alert" className="mt-4 rounded-xl bg-[#ef5b35]/10 px-3 py-2.5 text-sm font-semibold text-[#b53a1d]">{err}</p>}
        </section>

        {load && !load.err && h && (
          <div className="sticky bottom-0 -mx-4 mt-4 flex items-center gap-3 bg-[#f2f6fc]/95 px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur sm:mx-0 sm:px-0">
            {step > 0 && step < 3 && <button type="button" className={btnGhost} onClick={() => { setErr(null); setStep((s) => s - 1); }}><ArrowLeft className="h-5 w-5" /><span className="hidden sm:inline">Voltar</span></button>}
            <div className="flex-1" />
            {step < 2 && <button type="button" className={`${btnBlue} flex-1 sm:flex-none`} onClick={next}>Avançar<ArrowRight className="h-5 w-5" /></button>}
            {step === 2 && <button type="button" className={`${btnGreen} flex-1 sm:flex-none`} disabled={!canConfirm || busy} onClick={() => void save()}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <CircleCheck className="h-5 w-5" />}Confirmar e concluir</button>}
            {step === 3 && <button type="button" className={`${btnBlue} flex-1 sm:flex-none`} onClick={onDone}>Ir para o portal<ArrowRight className="h-5 w-5" /></button>}
          </div>
        )}
      </div>
      {view && <DocOverlay api={api} onClose={() => setView(false)} />}
    </div>
  );
}

// Só o aceite da atualização do plano (Infinity que já fez o cadastro): cartão pequeno, sem a palavra "aditamento"
export function PlanUpdateGate({ api, firstName, onDone }: { api: PortalApi; firstName: string; onDone: () => void }) {
  const [agree, setAgree] = useState(false);
  const [view, setView] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true); setErr(null);
    const r = await api({ action: 'addendum_accept', agree: true });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    onDone();
  };
  return (
    <div className="addendum-gate fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-[#0a2350]/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="pu-title">
      <style>{GATE_CSS}</style>
      <div className="w-full max-w-[420px] rounded-[22px] bg-white p-5 text-[#0a2350] shadow-2xl sm:p-6">
        <img src="/site/logo.png" alt="AMAI Park" className="mx-auto h-12 w-auto" />
        <h2 id="pu-title" className="mt-3 text-center font-display text-xl font-bold">Atualização do seu plano</h2>
        <p className="mt-1 text-center text-sm text-[#5b6478]">{firstName}, confirme para continuar usando o portal.</p>
        <div className="mt-4"><PlanUpdateCheck checked={agree} onChange={setAgree} onView={() => setView(true)} /></div>
        {err && <p role="alert" className="mt-3 text-center text-sm font-semibold text-[#b53a1d]">{err}</p>}
        <button type="button" className={`${btnGreen} mt-4 w-full`} disabled={!agree || busy} onClick={() => void accept()}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <CircleCheck className="h-5 w-5" />}Confirmar e continuar
        </button>
      </div>
      {view && <DocOverlay api={api} onClose={() => setView(false)} />}
    </div>
  );
}
