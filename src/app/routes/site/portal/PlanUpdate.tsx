// Portal do associado — "Atualização do plano" (04/12/2026, modelo do Gabriel): UMA tela no 1º acesso (o assistente em etapas saiu).
// Nome e CPF sempre travados; nascimento e endereço travados quando já existem — o associado só PREENCHE o que falta (ex.: endereço de
// quem comprou no Pix, que não pede endereço). No AMAI INFINITY vem junto o termo do plano ("Ver documento completo") e o aceite com a
// assinatura eletrônica (nome, data, IP e código do aceite). Aparece enquanto faltar dado ou o aceite.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, CalendarDays, ChevronRight, CircleCheck, ExternalLink, FileText, Info, Loader2, Lock, LogOut, Monitor, ShieldCheck, Undo2, UserRound,
} from 'lucide-react';
import { ProtectedPdf, clampZoom } from '@/components/doc-viewer/DocViewer';
import { lookupCep } from '@/lib/cnpj-lookup';
import { dateOk, maskCep, maskDate, UFS } from '../siteApi';

type Resp<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
export type PortalApi = <T>(body: Record<string, unknown>) => Promise<Resp<T>>;

// PDF vindo do servidor em base64 → endereço local (blob) só para o visualizador desta aba
export function pdfBlobUrl(b64: string) {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}
export const NO_COPY = { onContextMenu: (e: React.SyntheticEvent) => e.preventDefault(), onCopy: (e: React.SyntheticEvent) => e.preventDefault(), onCut: (e: React.SyntheticEvent) => e.preventDefault(), onDragStart: (e: React.SyntheticEvent) => e.preventDefault() };

const toBr = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const toIso = (br: string) => (/^\d{2}\/\d{2}\/\d{4}$/.test(br) ? br.split('/').reverse().join('-') : '');
const inp = 'h-12 w-full rounded-xl border border-[#cfdbea] bg-white px-3.5 text-[16px] text-[#12243d] outline-none placeholder:text-[#8a94a6] focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20';
const btnBlue = 'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#1b5fc8] px-7 text-[15px] font-bold text-white transition-colors hover:bg-[#10366f] disabled:cursor-not-allowed disabled:opacity-50';
const GATE_CSS = '@media print{.addendum-gate,.addendum-view{display:none!important}} .addendum-view{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}';
const nowBr = (d: Date) => `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Rio_Branco' })} às ${d.toLocaleTimeString('pt-BR', { timeZone: 'America/Rio_Branco' })}`;

type ProfileResp = {
  missing: Array<'birth' | 'address'>; ip: string | null; addendum: { pending: boolean } | null;
  holder: { name: string; cpf: string | null; birth: string | null; cep: string | null; street: string | null; number: string | null; district: string | null; city: string | null; uf: string | null };
};
type Addr = { cep: string; street: string; number: string; district: string; city: string; uf: string };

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

// valor travado (já está no cadastro)
function Locked({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[#d3dce8] bg-[#eef2f7] px-3 py-1 sm:px-4 sm:py-2.5">
      <div className="min-w-0 flex-1"><p className="text-[11px] text-[#5b6478] sm:text-[13px]">{label}</p><p className={`break-words font-semibold leading-snug text-[#0a2350] sm:text-[17px] ${small ? 'text-[13.5px]' : 'text-[15px]'}`}>{value}</p></div>
      <Lock className="h-4 w-4 shrink-0 text-[#5b6478] sm:h-5 sm:w-5" aria-label="Não editável" />
    </div>
  );
}
function Editable({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return <label className={`grid gap-1 text-[13px] font-semibold text-[#12243d] ${className}`}>{label}{children}</label>;
}

function Signature({ name, signed, when, ip, code }: { name: string; signed: boolean; when: string | null; ip: string | null; code: string | null }) {
  return (
    <div className={`grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-center gap-2.5 rounded-2xl border p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:gap-3 sm:p-3 ${signed ? 'border-[#9fdcb1] bg-[#f5fcf7]' : 'border-[#d3e2f0] bg-white'}`}>
      <div className={`grid min-h-[56px] place-items-center rounded-xl bg-[#f1f5fa] px-2 sm:min-h-[86px] sm:px-3 ${signed ? '' : 'opacity-40'}`}>
        <span className="text-center text-[21px] leading-none text-[#0a2350] sm:text-[30px]" style={{ fontFamily: 'AmaiScript, cursive' }}>{name.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase())}</span>
      </div>
      <div className="grid min-w-0 gap-0.5 border-l border-[#e1eaf5] pl-2.5 text-[12px] text-[#12243d] sm:gap-1 sm:pl-4 sm:text-[13px]">
        <p className="text-[13px] font-bold text-[#0a2350] sm:text-[15px]">Assinatura eletrônica</p>
        {signed ? <span className="inline-flex w-fit items-center gap-1 rounded-full bg-[#e3f7e9] px-2 py-0.5 text-[12px] font-bold text-[#1e7a35]"><CircleCheck className="h-4 w-4" />Assinado</span>
          : <span className="inline-flex w-fit items-center gap-1 rounded-full bg-[#eef2f7] px-2 py-0.5 text-[12px] font-semibold text-[#5b6478]">Aguardando o aceite</span>}
        <p className="font-bold uppercase">{name}</p>
        {when && <p className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{when}</p>}
        <p className="flex items-start gap-1 break-all text-[10.5px] leading-tight text-[#5b6478] sm:text-[12px]"><Monitor className="h-3.5 w-3.5 shrink-0" />IP: {ip ?? '—'} · Código: {code ?? 'gerado ao confirmar'}</p>
      </div>
    </div>
  );
}

export function PlanUpdateScreen({ api, onDone, onLogout }: { api: PortalApi; onDone: () => void; onLogout: () => void }) {
  const [d, setD] = useState<ProfileResp | { err: string } | null>(null);
  const [tries, setTries] = useState(0);
  const [birth, setBirth] = useState('');
  const [a, setA] = useState<Addr>({ cep: '', street: '', number: '', district: '', city: '', uf: '' });
  const [agree, setAgree] = useState(false);
  const [agreedAt, setAgreedAt] = useState<Date | null>(null);
  const [view, setView] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cepBusy, setCepBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; accepted_at: string; ip: string | null } | 'ok' | null>(null);
  useEffect(() => {
    setD(null);
    void api<ProfileResp>({ action: 'profile' }).then((r) => {
      if (!r.ok) { setD({ err: r.error }); return; }
      setD(r);
      const h = r.holder;
      setBirth(toBr(h.birth));
      setA({ cep: maskCep(h.cep ?? ''), street: h.street ?? '', number: h.number ?? '', district: h.district ?? '', city: h.city ?? '', uf: h.uf ?? '' });
    });
  }, [api, tries]);
  const setAddr = (k: keyof Addr, v: string) => setA((x) => ({ ...x, [k]: v }));
  const fillCep = useCallback(async (cep: string) => {
    const dg = cep.replace(/\D/g, '');
    if (dg.length !== 8) return;
    setCepBusy(true);
    const viacep = fetch(`https://viacep.com.br/ws/${dg}/json/`, { signal: AbortSignal.timeout(3000) }).then(async (r) => {
      const j = await r.json() as Record<string, string>;
      if (j.erro || !j.localidade) throw new Error('cep');
      return { street: j.logradouro, district: j.bairro, city: j.localidade, state: j.uf };
    });
    const r = await Promise.any([viacep, lookupCep(dg).then((x) => { if (!x?.city) throw new Error('cep'); return x; })]).catch(() => null);
    setCepBusy(false);
    if (r) setA((x) => ({ ...x, street: x.street || r.street || '', district: x.district || r.district || '', city: r.city || x.city, uf: r.state || x.uf }));
  }, []);

  if (!d || 'err' in d) {
    return (
      <div className="addendum-gate fixed inset-0 z-[1000] grid place-items-center bg-[#f2f6fc] p-6" role="dialog" aria-modal="true" aria-label="Atualização do plano">
        {!d ? <Loader2 className="h-8 w-8 animate-spin text-[#1b5fc8]" /> : (
          <div className="grid justify-items-center gap-3 text-center"><p role="alert" className="text-sm font-semibold text-[#b53a1d]">{d.err}</p>
            <button type="button" className={btnBlue} onClick={() => setTries((n) => n + 1)}>Tentar de novo</button></div>
        )}
      </div>
    );
  }
  const h = d.holder;
  const needBirth = d.missing.includes('birth');
  const needAddr = d.missing.includes('address');
  const needAd = !!d.addendum?.pending;
  const addrText = `${h.street ?? ''}, ${h.number ?? ''} — ${[h.district, `${h.city ?? ''}/${h.uf ?? ''}`].filter(Boolean).join(', ')}${h.cep ? ` · CEP ${maskCep(h.cep)}` : ''}`;
  const check = (): string | null => {
    if (needBirth && !dateOk(birth)) return 'Confira sua data de nascimento (dd/mm/aaaa).';
    if (needAddr) {
      if (a.cep.replace(/\D/g, '').length !== 8) return 'Informe o CEP.';
      if (a.street.trim().length < 3) return 'Informe a rua.';
      if (!a.number.trim()) return 'Informe o número (ou S/N).';
      if (a.city.trim().length < 2) return 'Informe a cidade.';
      if (!UFS.includes(a.uf)) return 'Escolha o estado (UF).';
    }
    if (needAd && !agree) return 'Marque que leu e concorda com a atualização do plano.';
    return null;
  };
  const save = async () => {
    const e = check(); setErr(e);
    if (e) return;
    setBusy(true);
    const r = await api<{ acceptance: { id: string; accepted_at: string; ip: string | null } | null }>({ action: 'profile_save', agree: needAd ? true : undefined,
      holder: { birth: needBirth ? toIso(birth) : undefined, ...(needAddr ? a : {}) } });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setDone(r.acceptance ?? 'ok');
  };
  const title = needAd ? 'Atualização do plano' : 'Atualização cadastral';
  const sigWhen = done && done !== 'ok' ? nowBr(new Date(done.accepted_at)) : agreedAt ? nowBr(agreedAt) : null;

  return (
    <div className="addendum-gate fixed inset-0 z-[1000] overflow-y-auto bg-[#f2f6fc]" role="dialog" aria-modal="true" aria-labelledby="pu-title">
      <style>{GATE_CSS}</style>
      <div className="mx-auto flex min-h-dvh w-full max-w-[680px] flex-col px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.6rem,env(safe-area-inset-top))] sm:px-6 sm:pt-8">
        <header className="flex items-center gap-2.5 sm:gap-3">
          <img src="/site/logo.png" alt="AMAI Park" className="h-10 w-auto sm:h-14" />
          <div className="min-w-0 flex-1 border-l border-[#cfdbea] pl-3">
            <p className="text-[12px] text-[#5b6478] sm:text-[13px]">Portal do Associado</p>
            <h1 id="pu-title" className="font-display text-[18px] font-bold leading-tight text-[#0a2350] sm:text-2xl">{title}</h1>
          </div>
          <button type="button" onClick={onLogout} aria-label="Sair" title="Sair" className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-[#d3e2f0] bg-white text-[#0a2350] shadow-sm hover:bg-[#eef4fc] sm:h-12 sm:w-12 sm:rounded-2xl"><UserRound className="h-5 w-5 sm:h-6 sm:w-6" /></button>
        </header>

        {done ? (
          <section className="mt-6 grid gap-4 rounded-[22px] border border-[#e1eaf5] bg-white p-5 text-center shadow-sm sm:p-7">
            <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-[#e3f7e9]"><CircleCheck className="h-12 w-12 text-[#169a3c]" strokeWidth={1.8} /></span>
            <h2 className="font-display text-2xl font-bold text-[#0a2350]">Tudo certo!</h2>
            <p className="text-sm text-[#5b6478]">{done !== 'ok' ? 'Seu cadastro está completo e a atualização do seu plano foi assinada.' : 'Seu cadastro está completo.'}</p>
            {done !== 'ok' && <div className="text-left"><Signature name={h.name} signed when={sigWhen} ip={done.ip ?? d.ip} code={done.id || null} /></div>}
            <button type="button" className={`${btnBlue} mx-auto w-full max-w-[320px]`} onClick={onDone}>Ir para o portal<ArrowRight className="h-5 w-5" /></button>
          </section>
        ) : (
          <>
            <p className="mt-2.5 flex items-start gap-2.5 rounded-2xl bg-[#dfeafb] px-3 py-2 text-[13px] leading-snug text-[#12243d]/85 sm:mt-5 sm:gap-3 sm:px-4 sm:py-3 sm:text-[15px]"><Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1b5fc8] sm:h-5 sm:w-5" />Os dados abaixo são utilizados no contrato e devem permanecer preenchidos para continuar.</p>

            <section className="mt-2 grid gap-2 rounded-[20px] border border-[#e1eaf5] bg-white p-3 shadow-sm sm:mt-4 sm:gap-3 sm:p-5">
              <h2 className="flex items-center gap-2 font-display text-[15px] font-bold text-[#0a2350] sm:text-lg"><UserRound className="h-5 w-5 shrink-0 text-[#1b5fc8] sm:h-6 sm:w-6" />Dados do associado (obrigatórios)</h2>
              <Locked label="Nome" value={h.name} />
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <Locked label="CPF" value={h.cpf ?? '—'} />
                {needBirth ? (
                  <Editable label="Data de nascimento"><input className={inp} inputMode="numeric" placeholder="dd/mm/aaaa" value={birth} onChange={(e) => setBirth(maskDate(e.target.value))} /></Editable>
                ) : <Locked label="Nascimento" value={toBr(h.birth)} />}
              </div>
              {needAddr ? (
                <div className="grid gap-3 rounded-xl border border-dashed border-[#9cc0ef] bg-[#f7fbff] p-3">
                  <p className="text-[13px] font-semibold text-[#1b5fc8]">Endereço — preencha para continuar</p>
                  <div className="grid grid-cols-[minmax(0,1fr)_100px] gap-3 sm:grid-cols-[160px_minmax(0,1fr)_110px]">
                    <Editable label="CEP" className="col-span-2 sm:col-span-1">
                      <span className="relative block"><input className={inp} inputMode="numeric" autoComplete="postal-code" placeholder="69900-000" value={a.cep}
                        onChange={(e) => { const v = maskCep(e.target.value); setAddr('cep', v); if (v.replace(/\D/g, '').length === 8) void fillCep(v); }} />
                        {cepBusy && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#1b5fc8]" />}</span>
                    </Editable>
                    <Editable label="Rua"><input className={inp} autoComplete="address-line1" maxLength={160} value={a.street} onChange={(e) => setAddr('street', e.target.value)} /></Editable>
                    <Editable label="Número"><input className={inp} placeholder="S/N" maxLength={20} value={a.number} onChange={(e) => setAddr('number', e.target.value)} /></Editable>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_90px] gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px]">
                    <Editable label="Bairro" className="col-span-2 sm:col-span-1"><input className={inp} maxLength={100} value={a.district} onChange={(e) => setAddr('district', e.target.value)} /></Editable>
                    <Editable label="Cidade"><input className={inp} maxLength={100} value={a.city} onChange={(e) => setAddr('city', e.target.value)} /></Editable>
                    <Editable label="UF"><select className={inp} value={a.uf} onChange={(e) => setAddr('uf', e.target.value)}><option value="">—</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}</select></Editable>
                  </div>
                </div>
              ) : <Locked label="Endereço" value={addrText} small />}
            </section>

            {needAd && (
              <section className="mt-2 grid gap-2 rounded-[20px] border border-[#e1eaf5] bg-white p-3 shadow-sm sm:mt-4 sm:gap-3 sm:p-5">
                <button type="button" onClick={() => setView(true)} className="flex w-full cursor-pointer items-start gap-2.5 text-left sm:gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#e8f1fd] text-[#1b5fc8] sm:h-14 sm:w-14 sm:rounded-2xl"><FileText className="h-6 w-6 sm:h-7 sm:w-7" strokeWidth={1.7} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[15px] font-bold leading-tight text-[#0a2350] sm:text-[17px]">Termo de aditamento do plano</span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-[#5b6478] sm:text-[13px]">Contrato de cessão de direito de uso e atualização de dados.</span>
                    <span className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-semibold sm:mt-1.5 sm:text-[14px] text-[#1b5fc8] underline underline-offset-2"><ExternalLink className="h-4 w-4" />Ver documento completo</span>
                  </span>
                  <ChevronRight className="mt-4 h-5 w-5 shrink-0 text-[#5b6478]" />
                </button>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-[#eef4fd] px-2.5 py-1.5 text-[13px] tracking-[-0.01em] text-[#12243d] sm:gap-3 sm:px-4 sm:py-3 sm:text-[15px]">
                  <input type="checkbox" className="h-5 w-5 shrink-0 sm:h-6 sm:w-6 cursor-pointer accent-[#1b5fc8]" checked={agree} onChange={(e) => { setAgree(e.target.checked); setAgreedAt(e.target.checked ? new Date() : null); }} />
                  Li e concordo com a atualização do meu plano.
                </label>
                <Signature name={h.name} signed={agree} when={sigWhen} ip={d.ip} code={null} />
              </section>
            )}

            {err && <p role="alert" className="mt-4 rounded-xl bg-[#ef5b35]/10 px-3 py-2.5 text-sm font-semibold text-[#b53a1d]">{err}</p>}
            <div className="flex-1" />
            <div className="sticky bottom-0 -mx-3 mt-2 flex items-center gap-2.5 bg-[#f2f6fc]/95 px-3 pb-1 pt-2 backdrop-blur sm:mx-0 sm:mt-4 sm:gap-3 sm:px-0">
              <button type="button" onClick={onLogout} aria-label="Sair" title="Sair" className="grid h-12 w-12 shrink-0 cursor-pointer place-items-center rounded-full border border-[#cfdbea] bg-white text-[#0a2350] hover:bg-[#f1f6fd]"><LogOut className="h-5 w-5" /></button>
              <button type="button" disabled={busy || (needAd && !agree)} onClick={() => void save()}
                className="inline-flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#2fbf4f] to-[#169a3c] text-[17px] font-bold text-white shadow-md transition disabled:cursor-not-allowed disabled:from-[#a9bfe6] disabled:to-[#a9bfe6] disabled:shadow-none">
                {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <CircleCheck className="h-6 w-6" />}Confirmar e concluir
              </button>
            </div>
          </>
        )}
      </div>
      {view && <DocOverlay api={api} onClose={() => setView(false)} />}
    </div>
  );
}
