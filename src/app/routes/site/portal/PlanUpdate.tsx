// Portal do associado — "Atualização do plano" (refeita em 05/12/2026 pelo roteiro do Gabriel; modelo = print 4, UMA tela no celular).
// Todos os dados do contrato (nome, CPF, nascimento, RG e órgão, endereço completo, celular, e-mail) vêm do cadastro; o que falta fica
// aberto para preencher e "Corrigir" abre o resto — menos nome e CPF. No AMAI INFINITY: "Visualizar documento completo" (o PDF oficial já
// preenchido com os dados da tela), a declaração (desmarcada) e "Confirmar e assinar eletronicamente" → código de uso único no contato já
// validado → o servidor assina o PDF (quadro no espaço do cessionário + relatório de evidências) e guarda em Documentos. Sem "não aderir
// agora" (05/12/2026): sem assinar, o portal fica bloqueado (tela e servidor). A palavra "aditamento" não aparece na tela (só dentro do PDF).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, ChevronRight, CircleCheck, ExternalLink, FileText, Info, Loader2, Lock, LogOut, Pencil, ShieldCheck, Smartphone, Undo2, UserRound, X,
} from 'lucide-react';
import { ProtectedPdf, clampZoom } from '@/components/doc-viewer/DocViewer';
import { lookupCep } from '@/lib/cnpj-lookup';
import { dateOk, maskCep, maskDate, maskPhone, UFS } from '../siteApi';
import { Signature } from '../public/Signature';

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
const btnBlue = 'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#1b5fc8] px-7 text-[15px] font-bold text-white transition-colors hover:bg-[#10366f] disabled:cursor-not-allowed disabled:opacity-50';
const GATE_CSS = '@media print{.addendum-gate,.addendum-view{display:none!important}} .addendum-view{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}';
const nowBr = (d: Date) => `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Rio_Branco' })} às ${d.toLocaleTimeString('pt-BR', { timeZone: 'America/Rio_Branco' })}`;

type Miss = 'birth' | 'rg' | 'address' | 'phone' | 'email';
type ProfileResp = {
  missing: Miss[]; ip: string | null; staff: boolean;
  addendum: { pending: boolean; declined: boolean; accept_text: string } | null;
  sign_to: { channel: 'whatsapp' | 'email'; to: string } | null;
  holder: { name: string; cpf: string | null; birth: string | null; rg: string | null; rg_issuer: string | null; cep: string | null; street: string | null; number: string | null;
    complement: string | null; district: string | null; city: string | null; uf: string | null; phone: string | null; email: string | null };
};
type Form = { birth: string; rg: string; rg_issuer: string; cep: string; street: string; number: string; complement: string; district: string; city: string; uf: string; phone: string; email: string };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
// mesma validação do servidor (validateHolder)
function formError(f: Form): string | null {
  if (!dateOk(f.birth)) return 'Confira sua data de nascimento (dd/mm/aaaa).';
  // RG opcional (05/12/2026): identidade nova usa só o CPF
  if (f.rg.trim() && f.rg.replace(/[^0-9A-Za-z]/g, '').length < 4) return 'Confira o número do RG (ou deixe em branco se a sua identidade usa só o CPF).';
  if (f.cep.replace(/\D/g, '').length !== 8) return 'Informe o CEP.';
  if (f.street.trim().length < 3) return 'Informe a rua.';
  if (!f.number.trim()) return 'Informe o número (ou S/N).';
  if (f.district.trim().length < 2) return 'Informe o bairro.';
  if (f.city.trim().length < 2) return 'Informe a cidade.';
  if (!UFS.includes(f.uf)) return 'Escolha o estado (UF).';
  const ph = f.phone.replace(/\D/g, '');
  if (ph.length < 10 || ph.length > 11) return 'Informe o celular com DDD.';
  if (!EMAIL_RE.test(f.email.trim())) return 'Informe um e-mail válido.';
  return null;
}
const toServer = (f: Form) => ({ ...f, birth: toIso(f.birth), cep: f.cep.replace(/\D/g, ''), phone: f.phone.replace(/\D/g, ''), email: f.email.trim() });

// Visualizador protegido (sem copiar/baixar/imprimir), por cima da própria página — documento a assinar ou a via assinada
function DocOverlay({ load, onClose }: { load: () => Promise<{ pdf: string } | { error: string }>; onClose: () => void }) {
  const [doc, setDoc] = useState<{ url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    let url = '';
    void load().then((r) => { if ('error' in r) { setErr(r.error); return; } url = pdfBlobUrl(r.pdf); setDoc({ url }); });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [load]);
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

// valor do cadastro (travado: nome/CPF sempre; o resto até tocar em "Corrigir")
function Locked({ label, value, lines = 1 }: { label: string; value: string; lines?: 1 | 2 }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[#d3dce8] bg-[#eef2f7] px-2.5 py-[3px] sm:px-4 sm:py-2">
      <div className="min-w-0 flex-1"><p className="text-[10.5px] leading-tight text-[#5b6478] sm:text-[12.5px]">{label}</p>
        <p className={`text-[13.5px] font-semibold leading-snug text-[#0a2350] sm:text-[16px] ${lines === 2 ? 'line-clamp-2' : 'truncate'}`} title={value}>{value || '—'}</p></div>
      <Lock className="hidden h-4 w-4 shrink-0 text-[#5b6478] sm:block" aria-label="Não editável" />
    </div>
  );
}
function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return <label className={`grid min-w-0 gap-0.5 text-[12px] font-semibold text-[#12243d] sm:text-[13px] ${className}`}>{label}{children}</label>;
}
const inpSm = 'h-10 w-full min-w-0 rounded-xl border border-[#cfdbea] bg-white px-3 text-[16px] text-[#12243d] outline-none placeholder:text-[#8a94a6] focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20 sm:h-11';

type SignStep = { ticket: string; channel: 'whatsapp' | 'email'; to: string | null; resend_at: string; has_email: boolean; presented_sha256: string };
type Done = { id: string; code: string; accepted_at: string; ip: string | null } | 'ok';

export function PlanUpdateScreen({ api, onDone, onLogout }: { api: PortalApi; onDone: () => void; onLogout: () => void }) {
  const [d, setD] = useState<ProfileResp | { err: string } | null>(null);
  const [tries, setTries] = useState(0);
  const [f, setF] = useState<Form>({ birth: '', rg: '', rg_issuer: '', cep: '', street: '', number: '', complement: '', district: '', city: '', uf: '', phone: '', email: '' });
  const [edit, setEdit] = useState(false);
  const [agree, setAgree] = useState(false);
  const [agreedAt, setAgreedAt] = useState<Date | null>(null);
  const [view, setView] = useState<null | 'doc' | 'signed'>(null);
  const [busy, setBusy] = useState(false);
  const [cepBusy, setCepBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sign, setSign] = useState<SignStep | null>(null);
  const [code, setCode] = useState('');
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    setD(null);
    void api<ProfileResp>({ action: 'profile' }).then((r) => {
      if (!r.ok) { setD({ err: r.error }); return; }
      setD(r);
      const h = r.holder;
      setF({ birth: toBr(h.birth), rg: h.rg ?? '', rg_issuer: h.rg_issuer ?? '', cep: maskCep(h.cep ?? ''), street: h.street ?? '', number: h.number ?? '', complement: h.complement ?? '',
        district: h.district ?? '', city: h.city ?? '', uf: h.uf ?? '', phone: maskPhone(h.phone ?? ''), email: h.email ?? '' });
    });
  }, [api, tries]);
  useEffect(() => { if (!sign) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [sign]);
  const set = (k: keyof Form, v: string) => { setF((x) => ({ ...x, [k]: v })); setErr(null); };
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
    if (r) setF((x) => ({ ...x, street: x.street || r.street || '', district: x.district || r.district || '', city: r.city || x.city, uf: r.state || x.uf }));
  }, []);
  // documento com os dados DA TELA (o que o associado vê é o que assina)
  const loadDoc = useCallback(async () => {
    const r = await api<{ pdf: string }>({ action: 'addendum_doc', holder: formError(f) ? undefined : toServer(f) });
    return r.ok ? { pdf: r.pdf } : { error: r.error };
  }, [api, f]);
  const loadSigned = useCallback(async () => {
    const r = await api<{ pdf: string }>({ action: 'doc_url', kind: 'aditivo' });
    return r.ok && r.pdf ? { pdf: r.pdf } : { error: r.ok ? 'Documento indisponível.' : r.error };
  }, [api]);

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
  const miss = new Set(d.missing);
  const needAd = !!d.addendum?.pending;
  const acceptText = d.addendum?.accept_text ?? 'Declaro que conferi meus dados, li integralmente o documento e concordo com as condições de atualização do meu plano.';
  const open = (k: Miss) => edit || miss.has(k);
  const fErr = formError(f);
  // 05/12/2026: o botão não fica mais "morto" — cinza enquanto falta algo, mas clicar diz o que falta (o Gabriel ficou sem saber que era o RG)
  const canGo = !fErr && (!needAd || agree) && !busy && !d.staff;
  const missingHint = fErr ?? (needAd && !agree ? 'Marque a declaração acima para assinar.' : null);
  const title = needAd ? 'Atualização do plano' : 'Atualização cadastral';
  const sigWhen = done && done !== 'ok' ? nowBr(new Date(done.accepted_at)) : agreedAt ? nowBr(agreedAt) : null;
  const addrLine = [`${f.street}, ${f.number}`, f.complement, f.district, `${f.city}/${f.uf}`].filter((x) => x && x.trim() && x !== ', ' && x !== '/').join(' — ') + (f.cep ? ` · CEP ${f.cep}` : '');

  const save = async () => {
    const e = missingHint; setErr(e);
    if (e) {
      if (fErr) setEdit(true);
      // leva até o primeiro campo vazio
      setTimeout(() => { const el = [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('.addendum-gate input:not([type=checkbox]), .addendum-gate select')].find((x) => !x.value.trim() && !/complement/i.test(x.closest('label')?.textContent ?? '')); el?.focus(); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 50);
      return;
    }
    setBusy(true);
    if (!needAd) {
      const r = await api<Record<string, never>>({ action: 'profile_save', holder: toServer(f) });
      setBusy(false);
      if (!r.ok) { setErr(r.error); return; }
      setDone('ok'); return;
    }
    const r = await api<SignStep>({ action: 'sign_start', holder: toServer(f), agree: true, accept_text: acceptText });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setCode(''); setCodeErr(null); setSign(r);
  };
  const resend = async (email = false) => {
    setBusy(true);
    const r = await api<SignStep>({ action: 'sign_start', holder: toServer(f), agree: true, accept_text: acceptText, email });
    setBusy(false);
    if (!r.ok) { setCodeErr(r.error); return; }
    setSign(r); setCodeErr(null);
  };
  const confirm = async () => {
    if (!sign || !/^\d{6}$/.test(code)) { setCodeErr('Digite os 6 números do código.'); return; }
    setBusy(true); setCodeErr(null);
    const r = await api<{ acceptance: { id: string; code: string; accepted_at: string; ip: string | null } }>({ action: 'sign_confirm', holder: toServer(f), agree: true,
      accept_text: acceptText, ticket: sign.ticket, code, presented_sha256: sign.presented_sha256 });
    setBusy(false);
    if (!r.ok) { setCodeErr(r.error); return; }
    setSign(null); setDone(r.acceptance);
  };
  const resendIn = sign ? Math.max(0, Math.ceil((Date.parse(sign.resend_at) - now) / 1000)) : 0;

  return (
    <div className="addendum-gate fixed inset-0 z-[1000] overflow-y-auto bg-[#f2f6fc]" role="dialog" aria-modal="true" aria-labelledby="pu-title">
      <style>{GATE_CSS}</style>
      <div className={`mx-auto flex min-h-dvh w-full max-w-[680px] flex-col px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6 sm:pt-8${needAd && !done ? ' lg:max-w-[1120px]' : ''}`}>
        <header className="flex items-center gap-2.5 sm:gap-3">
          <img src="/site/logo.png" alt="AMAI Park" className="h-9 w-auto sm:h-14" />
          <div className="min-w-0 flex-1 border-l border-[#cfdbea] pl-3">
            <p className="text-[11.5px] leading-tight text-[#5b6478] sm:text-[13px]">Portal do Associado</p>
            <h1 id="pu-title" className="font-display text-[18px] font-bold leading-tight text-[#0a2350] sm:text-2xl">{title}</h1>
          </div>
          <button type="button" onClick={onLogout} aria-label="Sair" title="Sair" className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-[#d3e2f0] bg-white text-[#0a2350] shadow-sm hover:bg-[#eef4fc] sm:h-12 sm:w-12 sm:rounded-2xl"><UserRound className="h-5 w-5 sm:h-6 sm:w-6" /></button>
        </header>

        {done ? (
          <section className="mt-5 grid gap-4 rounded-[22px] border border-[#e1eaf5] bg-white p-5 text-center shadow-sm sm:p-7">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#e3f7e9]"><CircleCheck className="h-10 w-10 text-[#169a3c]" strokeWidth={1.8} /></span>
            <h2 className="font-display text-2xl font-bold text-[#0a2350]">{done !== 'ok' ? 'Assinatura concluída!' : 'Tudo certo!'}</h2>
            <p className="text-sm text-[#5b6478]">{done !== 'ok' ? 'A atualização do seu plano foi assinada eletronicamente. A cópia assinada fica em Documentos, aqui no portal.' : 'Seu cadastro está completo.'}</p>
            {done !== 'ok' && <div className="grid gap-1 text-left"><Signature name={h.name} signed when={sigWhen} ip={done.ip ?? d.ip} code={done.code} foot={`IP ${done.ip ?? d.ip ?? '—'}`} /><p className="text-center text-[12px] text-[#5b6478]">Código de autenticação: <b className="font-mono text-[#0a2350]">{done.code}</b></p></div>}
            {done !== 'ok' && <button type="button" onClick={() => setView('signed')} className="inline-flex cursor-pointer items-center justify-center gap-1.5 text-[14px] font-semibold text-[#1b5fc8] underline underline-offset-2"><FileText className="h-4 w-4" />Ver documento assinado</button>}
            <button type="button" className={`${btnBlue} mx-auto w-full max-w-[320px]`} onClick={onDone}>Ir para o portal<ArrowRight className="h-5 w-5" /></button>
          </section>
        ) : (
          <>
            <p className="mt-2 flex items-start gap-2 rounded-2xl bg-[#dfeafb] px-3 py-1.5 text-[12.5px] leading-snug text-[#12243d]/85 sm:mt-5 sm:gap-3 sm:px-4 sm:py-3 sm:text-[15px]"><Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1b5fc8] sm:h-5 sm:w-5" /><span className="sm:hidden">Confira: estes dados vão no seu contrato.</span><span className="hidden sm:inline">Os dados abaixo são utilizados no contrato e devem permanecer preenchidos para continuar.</span></p>
            {d.staff && <p role="alert" className="mt-2 rounded-xl bg-[#fff4d6] px-3 py-2 text-[13px] font-semibold text-[#7a5300]">Modo equipe: só o próprio associado confirma e assina.</p>}

            {/* computador (≥ 1024 px, 05/12/2026): duas colunas — dados à esquerda; documento, declaração, assinatura e botão à direita */}
            <div className={needAd ? 'contents lg:mt-5 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-5' : 'contents'}>
            <section className="mt-1.5 grid gap-1.5 rounded-[20px] border border-[#e1eaf5] bg-white p-2.5 shadow-sm sm:mt-4 sm:gap-2.5 sm:p-5 lg:mt-0">
              <div className="flex items-center gap-2">
                <h2 className="flex min-w-0 flex-1 items-center gap-1.5 font-display text-[15px] font-bold text-[#0a2350] sm:text-lg"><UserRound className="h-5 w-5 shrink-0 text-[#1b5fc8]" />Dados do associado (obrigatórios)</h2>
                {!edit && <button type="button" onClick={() => setEdit(true)} className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[12.5px] font-semibold text-[#1b5fc8]"><Pencil className="h-3.5 w-3.5" />Corrigir</button>}
              </div>
              <Locked label="Nome" value={h.name} />
              <div className="grid grid-cols-2 gap-1.5 sm:gap-2.5">
                <Locked label="CPF" value={h.cpf ?? '—'} />
                {open('birth') ? <Field label="Nascimento"><input className={inpSm} inputMode="numeric" placeholder="dd/mm/aaaa" value={f.birth} onChange={(e) => set('birth', maskDate(e.target.value))} /></Field>
                  : <Locked label="Nascimento" value={f.birth} />}
                {open('rg') ? (<>
                  <Field label="RG (se tiver)"><input className={inpSm} maxLength={20} value={f.rg} onChange={(e) => set('rg', e.target.value.toUpperCase())} /></Field>
                  <Field label="Órgão emissor (se tiver)"><input className={inpSm} maxLength={20} placeholder="SSP/AC" value={f.rg_issuer} onChange={(e) => set('rg_issuer', e.target.value.toUpperCase())} /></Field>
                </>) : (<><Locked label="RG" value={f.rg || 'Não informado'} /><Locked label="Órgão emissor" value={f.rg_issuer || '—'} /></>)}
              </div>
              {open('address') ? (
                <div className="grid gap-1.5 rounded-xl border border-dashed border-[#9cc0ef] bg-[#f7fbff] p-2 sm:gap-2.5 sm:p-3">
                  <div className="grid grid-cols-[122px_minmax(0,1fr)] gap-1.5 sm:grid-cols-[140px_minmax(0,1fr)_100px] sm:gap-2.5">
                    <Field label="CEP"><span className="relative block"><input className={inpSm} inputMode="numeric" autoComplete="postal-code" placeholder="69900-000" value={f.cep}
                      onChange={(e) => { const v = maskCep(e.target.value); set('cep', v); if (v.replace(/\D/g, '').length === 8) void fillCep(v); }} />
                      {cepBusy && <Loader2 className="absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#1b5fc8]" />}</span></Field>
                    <Field label="Rua"><input className={inpSm} autoComplete="address-line1" maxLength={160} value={f.street} onChange={(e) => set('street', e.target.value)} /></Field>
                    <Field label="Número" className="max-sm:hidden"><input className={inpSm} placeholder="S/N" maxLength={20} value={f.number} onChange={(e) => set('number', e.target.value)} /></Field>
                  </div>
                  <div className="grid grid-cols-[80px_minmax(0,1fr)] gap-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-2.5">
                    <Field label="Número" className="sm:hidden"><input className={inpSm} placeholder="S/N" maxLength={20} value={f.number} onChange={(e) => set('number', e.target.value)} /></Field>
                    <Field label="Complemento (se houver)"><input className={inpSm} maxLength={80} value={f.complement} onChange={(e) => set('complement', e.target.value)} /></Field>
                    <Field label="Bairro" className="max-sm:col-span-2 sm:col-span-1"><input className={inpSm} maxLength={80} value={f.district} onChange={(e) => set('district', e.target.value)} /></Field>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_84px] gap-1.5 sm:gap-2.5">
                    <Field label="Cidade"><input className={inpSm} maxLength={80} value={f.city} onChange={(e) => set('city', e.target.value)} /></Field>
                    <Field label="UF"><select className={inpSm} value={f.uf} onChange={(e) => set('uf', e.target.value)}><option value="">—</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}</select></Field>
                  </div>
                </div>
              ) : <Locked label="Endereço" value={addrLine} lines={2} />}
              <div className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] gap-1.5 sm:gap-2.5">
                {open('phone') ? <Field label="Celular / WhatsApp"><input className={inpSm} inputMode="tel" autoComplete="tel" placeholder="(68) 99999-9999" value={f.phone} onChange={(e) => set('phone', maskPhone(e.target.value))} /></Field>
                  : <Locked label="Celular" value={f.phone} />}
                {open('email') ? <Field label="E-mail"><input className={inpSm} type="email" autoComplete="email" maxLength={254} value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
                  : <Locked label="E-mail" value={f.email} />}
              </div>
            </section>

            <div className={needAd ? 'contents lg:sticky lg:top-6 lg:flex lg:flex-col' : 'contents'}>
            {needAd && (
              <section className="mt-1.5 grid gap-1.5 rounded-[20px] border border-[#e1eaf5] bg-white p-2.5 shadow-sm sm:mt-4 sm:gap-2.5 sm:p-5 lg:mt-0">
                <button type="button" onClick={() => setView('doc')} className="flex w-full cursor-pointer items-center gap-2.5 text-left sm:gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#e8f1fd] text-[#1b5fc8] sm:h-14 sm:w-14 sm:rounded-2xl"><FileText className="h-5 w-5 sm:h-7 sm:w-7" strokeWidth={1.7} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[14.5px] font-bold leading-tight text-[#0a2350] sm:text-[17px]">Documento da atualização do plano</span>
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[13px] font-semibold text-[#1b5fc8] underline underline-offset-2 sm:text-[14px]"><ExternalLink className="h-3.5 w-3.5" />Visualizar documento completo</span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-[#5b6478]" />
                </button>
                <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-[#eef4fd] px-2.5 py-1.5 text-[12.5px] leading-snug text-[#12243d] sm:gap-3 sm:px-4 sm:py-3 sm:text-[14.5px]">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#1b5fc8] sm:h-6 sm:w-6" checked={agree} onChange={(e) => { setErr(null); setAgree(e.target.checked); setAgreedAt(e.target.checked ? new Date() : null); }} />
                  {acceptText}
                </label>
                <Signature name={h.name} signed={false} ready={agree} when={sigWhen} ip={d.ip} code={null} foot={`IP ${d.ip ?? '—'} · código ao assinar`} />
              </section>
            )}

            {err && err !== missingHint && <p role="alert" className="mt-2 rounded-xl bg-[#ef5b35]/10 px-3 py-2 text-sm font-semibold text-[#b53a1d]">{err}</p>}
            <div className={`flex-1 ${needAd ? 'lg:hidden' : ''}`} />
            <div className={`sticky bottom-0 -mx-3 mt-1.5 bg-[#f2f6fc]/95 px-3 pb-0.5 pt-1.5 backdrop-blur sm:mx-0 sm:mt-4 sm:px-0 ${needAd ? 'lg:static lg:bg-transparent lg:backdrop-blur-none' : ''}`}>
              <div className="flex items-center gap-2.5 sm:gap-3">
                <button type="button" onClick={onLogout} aria-label="Sair" title="Sair" className="hidden h-12 w-12 shrink-0 cursor-pointer place-items-center rounded-full border border-[#cfdbea] bg-white text-[#0a2350] hover:bg-[#f1f6fd] sm:grid"><LogOut className="h-5 w-5" /></button>
                <button type="button" disabled={busy || d.staff} onClick={() => void save()}
                  className={`inline-flex h-12 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-[15px] font-bold text-white transition disabled:cursor-not-allowed sm:text-[17px] ${canGo ? 'bg-gradient-to-b from-[#2fbf4f] to-[#169a3c] shadow-md' : 'bg-[#a9bfe6]'}`}>
                  {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <CircleCheck className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" />}<span className="truncate">{needAd ? 'Confirmar e assinar eletronicamente' : 'Confirmar dados'}</span>
                </button>
              </div>
              {/* o que falta fica JUNTO do botão (fixo embaixo no celular): amarelo depois de marcar a declaração, vermelho depois de clicar */}
              {missingHint && !d.staff && (agree || !needAd || err === missingHint) && <p role={err === missingHint ? 'alert' : 'status'} className={`mt-1 text-center text-[12px] font-semibold leading-tight sm:text-[13px] ${err === missingHint ? 'text-[#b53a1d]' : 'text-[#b45309]'}`}>{/^Informe /.test(missingHint) ? `Falta: ${missingHint.replace(/^Informe (o |a |um )?/, '').replace(/^./, (c) => c.toUpperCase())}` : missingHint}</p>}
              {/* sem "não aderir agora" (05/12/2026, Gabriel): quem não assina não usa o portal e procura a Central de Atendimento */}
              {needAd && !d.staff && <p className="mt-0.5 text-center text-[11.5px] leading-tight text-[#5b6478] sm:text-[12.5px]">Sem assinar, o portal fica bloqueado. Dúvidas? Fale com a gente.</p>}
            </div>
            </div>
            </div>
          </>
        )}
      </div>

      {sign && (
        <div className="fixed inset-0 z-[1005] flex items-end justify-center bg-[#0a2350]/55 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Confirmar a assinatura">
          <div className="w-full max-w-[440px] rounded-t-[24px] bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[24px]">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#e8f1fd] text-[#1b5fc8]"><Smartphone className="h-6 w-6" /></span>
              <div className="min-w-0 flex-1"><p className="font-display text-lg font-bold text-[#0a2350]">Confirme que é você</p>
                <p className="text-[13px] text-[#5b6478]">Enviamos um código de 6 números {sign.channel === 'email' ? 'para o e-mail' : 'para o WhatsApp'} <b>{sign.to ?? 'cadastrado'}</b>.</p></div>
              <button type="button" aria-label="Fechar" onClick={() => setSign(null)} className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-full text-[#5b6478] hover:bg-[#f2f6fb]"><X className="h-5 w-5" /></button>
            </div>
            <input className="mt-4 h-14 w-full rounded-2xl border border-[#cfdbea] text-center font-mono text-3xl tracking-[0.35em] text-[#0a2350] outline-none focus:border-[#1b5fc8] focus:ring-2 focus:ring-[#1b5fc8]/20"
              inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus aria-label="Código"
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setCodeErr(null); }} onKeyDown={(e) => e.key === 'Enter' && void confirm()} />
            {codeErr && <p role="alert" className="mt-2 text-center text-sm font-semibold text-[#b53a1d]">{codeErr}</p>}
            <button type="button" disabled={busy || code.length !== 6} onClick={() => void confirm()}
              className="mt-3 inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#2fbf4f] to-[#169a3c] text-[16px] font-bold text-white disabled:cursor-not-allowed disabled:from-[#a9bfe6] disabled:to-[#a9bfe6]">
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ShieldCheck className="h-5 w-5" />}Assinar eletronicamente</button>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px]">
              {resendIn > 0 ? <span className="text-[#5b6478]">Reenviar em {Math.floor(resendIn / 60)}:{String(resendIn % 60).padStart(2, '0')}</span>
                : <button type="button" className="cursor-pointer font-semibold text-[#1b5fc8] underline" onClick={() => void resend()}>Reenviar código</button>}
              {sign.channel !== 'email' && sign.has_email && <button type="button" className="cursor-pointer font-semibold text-[#1b5fc8] underline" onClick={() => void resend(true)}>Receber por e-mail</button>}
            </div>
          </div>
        </div>
      )}
      {view === 'doc' && <DocOverlay load={loadDoc} onClose={() => setView(null)} />}
      {view === 'signed' && <DocOverlay load={loadSigned} onClose={() => setView(null)} />}
    </div>
  );
}
