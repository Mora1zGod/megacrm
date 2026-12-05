// Etapas 2 (Seus dados) e 3 (Confira e assine), pedido (falta só o pagamento / confirmado), minhas compras e volta da Getnet.
// O preço é refeito e conferido no servidor (site-public checkout); aqui só mostramos. Dados pessoais do rascunho ficam só na memória da página (siteApi saveDraft).
import { maskDoc } from '@/lib/format';
import { useCaptcha } from '@/components/Captcha';
import { renderDocHtml, renderPolicyHtml } from '../../socios/docTemplates';

// CEP mais rápido (03/12/2026): ViaCEP e BrasilAPI ao MESMO tempo (vale o 1º que responder), 3 s no máximo, e guarda na memória.
const CEP_CACHE = new Map<string, { street?: string; district?: string; city?: string; state?: string } | null>();
async function lookupCepFast(cep: string) {
  if (CEP_CACHE.has(cep)) return CEP_CACHE.get(cep) ?? null;
  const get = async (url: string, map: (j: Record<string, unknown>) => { street?: string; district?: string; city?: string; state?: string } | null) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error(String(r.status));
    const v = map(await r.json() as Record<string, unknown>);
    if (!v || !v.city) throw new Error('sem cep');
    return v;
  };
  const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
  const r = await Promise.any([
    get(`https://viacep.com.br/ws/${cep}/json/`, (j) => (j.erro ? null : { street: str(j.logradouro), district: str(j.bairro), city: str(j.localidade), state: str(j.uf) })),
    get(`https://brasilapi.com.br/api/cep/v1/${cep}`, (j) => ({ street: str(j.street), district: str(j.neighborhood), city: str(j.city), state: str(j.state) })),
  ]).catch(() => lookupCep(cep).catch(() => null));
  CEP_CACHE.set(cep, r ?? null);
  return r ?? null;
}
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Signature } from './Signature';
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronRight, CircleCheck, Clock, Copy, CreditCard, FileText, IdCard, Loader2, Lock, Mail, Pencil, Phone, QrCode, RefreshCw, ScanFace, Share2, ShieldCheck, UserRound, Users, X } from 'lucide-react';
import { lookupCep } from '@/lib/cnpj-lookup';
import {
  brl, callSite, cpfOk, dateOk, lastOrder, loadDraft, maskCep, maskCpf, maskDate, maskPhone, ORDER_STATUS, carneSplit, pixPrice, rememberedCpf, rememberOrder, orderTok, rememberOrderTok,
  saveDraft, UFS, type CheckoutDraft, type SiteData, type SiteOrder, type SitePlan,
} from '../siteApi';
import { fill, planLabel, termText, type SiteContent, type Tokens } from '../siteContent';
import { btnYellow, CheckoutShell, Field, inputCls, LOGO_ON_BLUE, Stepper, WhatsIcon, wa } from './SiteChrome';
import { payInfo } from './PrimePage';

type Holder = NonNullable<CheckoutDraft['holder']>;
const EMPTY: Holder = { name: '', email: '', cpf: '', phone: '', birth: '', cep: '', street: '', number: '', district: '', complement: '', city: '', uf: '' };
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-[1.5rem] border border-[#d3e2f0] bg-white p-6 sm:p-8 ${className}`}>{children}</div>;
}

// campo com ícone (modelo novo do "Seus dados", 04/12/2026). Celular: tudo cabe numa tela sem rolar — ícone dentro do campo, campos
// baixos, letra 16 px (o iPhone não dá zoom). Computador: ícone numa caixa à esquerda.
const dadosInput = 'h-10 w-full rounded-full border border-[#c9d8ea] bg-white pl-[30px] pr-1 text-[16px] text-[#12243d] placeholder:text-[#12243d]/40 focus:border-[#1b5fc8] focus:outline-none focus:ring-2 focus:ring-[#1b5fc8]/25 sm:h-12 sm:pl-4';
function IconField({ icon: Icon, children, id, label, required, hint }: { icon: typeof Users; id: string; label: string; required?: boolean; hint?: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-end gap-3">
      <span aria-hidden="true" className="mb-0 hidden h-12 w-12 shrink-0 place-items-center rounded-2xl border border-[#d3e2f0] bg-gradient-to-b from-white to-[#eaf2fc] text-[#0a2350] shadow-[0_2px_6px_-3px_rgba(10,35,80,0.25)] sm:grid"><Icon className="h-[22px] w-[22px]" strokeWidth={1.8} /></span>
      <div className="grid min-w-0 flex-1 gap-0.5 sm:gap-1">
        <label htmlFor={id} className="pl-1 text-[13px] font-bold text-[#0a2350] sm:text-sm">{label}{required && <span className="ml-0.5 text-[#f6c60e]">*</span>}</label>
        <span className="relative block">
          <Icon aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#1b5fc8] sm:hidden" strokeWidth={1.9} />
          {children}
        </span>
        {hint && <p className="pl-1 text-xs text-[#ef5b35]">{hint}</p>}
      </div>
    </div>
  );
}

function useDraftPlan(data: SiteData) {
  const draft = loadDraft();
  const plan = draft ? data.plans.find((p) => p.id === draft.plan_id) ?? null : null;
  const price = plan?.prices.find((x) => x.id === draft?.price_id) ?? null;
  return { draft, plan, price };
}

// ---------------------------------------------------------------- etapa 2
export function DadosPage({ base, data, content }: { base: string; data: SiteData; content: SiteContent }) {
  const nav = useNavigate();
  const { draft, plan, price } = useDraftPlan(data);
  const [h, setH] = useState<Holder>(() => ({ ...EMPTY, ...(draft?.holder ?? {}) }));
  const [touched, setTouched] = useState(false);
  if (!draft || !plan || !price) return <Navigate to={`${base}/#simular`} replace />;
  const card = draft.method === 'card' || (draft.method === 'carne' && draft.carne_entry === 'card');
  // veio do "Confira" (ex.: trocou para cartão e falta o endereço): o Voltar volta para lá e dá para desistir do cartão
  const fromConfira = new URLSearchParams(window.location.search).get('de') === 'confira';
  const usePix = () => { saveDraft(draft.method === 'carne' ? { ...draft, holder: h, carne_entry: 'pix' } : { ...draft, holder: h, method: 'pix' }); nav(`${base}/comprar/confira`); };
  const set = (k: keyof Holder, v: string) => setH((x) => ({ ...x, [k]: v }));
  const errs: Partial<Record<keyof Holder, string>> = {};
  if (h.name.trim().length < 5 || !h.name.trim().includes(' ')) errs.name = 'Informe o nome completo.';
  if (!EMAIL_RE.test(h.email.trim())) errs.email = 'E-mail inválido.';
  if (!cpfOk(h.cpf)) errs.cpf = 'CPF inválido.';
  if (!/^\d{10,11}$/.test(h.phone.replace(/\D/g, ''))) errs.phone = 'Celular com DDD.';
  if (!dateOk(h.birth)) errs.birth = 'Data inválida (dd/mm/aaaa).';
  // cartão ASAAS: só CEP + número (o resto o CEP preenche); Getnet: endereço completo
  const getnet = data.payments?.card_provider === 'getnet';
  if (card) {
    if (h.cep.replace(/\D/g, '').length !== 8) errs.cep = 'CEP inválido.';
    if (!h.number.trim()) errs.number = 'Informe o número (ou S/N).';
    if (getnet && h.street.trim().length < 3) errs.street = 'Informe a rua.';
    if (getnet && h.city.trim().length < 2) errs.city = 'Informe a cidade.';
    if (getnet && !UFS.includes(h.uf)) errs.uf = 'Escolha o estado.';
  }
  const err = (k: keyof Holder) => (touched ? errs[k] : null);
  const [cepBusy, setCepBusy] = useState(false);
  const onCep = async (v: string) => {
    const m = maskCep(v); set('cep', m);
    if (m.replace(/\D/g, '').length === 8) {
      setCepBusy(true);
      const r = await lookupCepFast(m.replace(/\D/g, '')).catch(() => null);
      setCepBusy(false);
      if (r) setH((x) => ({ ...x, city: r.city || x.city, uf: r.state || x.uf, street: r.street || x.street, district: r.district || x.district }));
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault(); setTouched(true);
    if (Object.keys(errs).length) return;
    saveDraft({ ...draft, holder: h });
    nav(`${base}/comprar/confira`);
  };
  const deps = draft.people - 1;
  return (
    <CheckoutShell step={2} wide>
      <div className="relative rounded-[1.75rem] border border-[#d3e2f0] bg-white px-4 pb-4 pt-3 shadow-[0_20px_50px_-28px_rgba(10,35,80,0.55)] sm:rounded-[2rem] sm:p-8">
        <button type="button" aria-label="Voltar" title="Voltar" onClick={() => { saveDraft({ ...draft, holder: h }); nav(fromConfira ? `${base}/comprar/confira` : `${base}/#simular`); }}
          className="absolute left-2.5 top-2.5 grid h-9 w-9 place-items-center rounded-full text-[#1b5fc8] hover:bg-[#eef4fc] sm:left-6 sm:top-6 sm:h-auto sm:w-auto sm:gap-1.5 sm:rounded-none sm:text-sm sm:font-semibold sm:hover:bg-transparent sm:hover:underline">
          <span className="flex items-center gap-1.5"><ArrowLeft className="h-5 w-5 sm:h-4 sm:w-4" /><span className="hidden sm:inline">Voltar</span></span>
        </button>
        <div className="flex flex-col items-center text-center sm:mt-6">
          <div className="flex items-center gap-2.5 sm:gap-3.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#2f7ae5] to-[#1b5fc8] text-white shadow-[0_8px_18px_-8px_rgba(27,95,200,0.8)] sm:h-16 sm:w-16 sm:rounded-2xl"><IdCard className="h-6 w-6 sm:h-8 sm:w-8" strokeWidth={1.8} /></span>
            <h1 className="font-display text-[26px] font-bold leading-none text-[#0a2350] sm:text-[40px]">{content.checkout.titular_title}</h1>
          </div>
          <p className="mt-1.5 max-w-[300px] text-[13px] leading-snug text-[#12243d]/70 [@media(max-height:700px)]:hidden sm:mt-3 sm:[@media(max-height:700px)]:block sm:max-w-md sm:text-base">{content.checkout.titular_text}</p>
        </div>
        <div className="mt-2.5 sm:mt-6">
          <div className="mb-2.5 flex items-center gap-3 rounded-2xl bg-gradient-to-br from-[#eaf3fd] to-[#dceafb] px-3 py-2 sm:mb-6 sm:gap-4 sm:rounded-[1.5rem] sm:px-5 sm:py-4">
            <Users className="h-8 w-8 shrink-0 text-[#1b5fc8] sm:h-11 sm:w-11" strokeWidth={1.7} />
            <div className="min-w-0">
              <p className="font-display text-[15px] font-bold leading-tight text-[#0a2350] sm:text-lg">Você (titular){deps > 0 ? ` + ${deps} ${deps === 1 ? 'dependente' : 'dependentes'}` : ''}</p>
              {content.checkout.dependents_note && <p className="mt-0.5 text-[11.5px] leading-snug text-[#12243d]/65 sm:mt-1 sm:text-[13px]">{content.checkout.dependents_note.replace(/^Aqui vão só os seus dados\.\s*/i, '')}</p>}
            </div>
          </div>
          <form className="flex flex-col gap-3 sm:gap-5" noValidate onSubmit={submit}>
            <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-x-2 gap-y-2 max-[374px]:grid-cols-1 sm:grid-cols-2 sm:gap-x-5 sm:gap-y-5">
              <div className="col-span-2 max-[374px]:col-span-1 sm:col-span-1"><IconField icon={UserRound} id="nome" label="Nome completo" required hint={err('name')}><input id="nome" className={`${dadosInput} uppercase`} autoComplete="name" autoCapitalize="characters" placeholder="Ex.: JOÃO DA SILVA" value={h.name} onChange={(e) => set('name', e.target.value.toUpperCase())} /></IconField></div>
              <div className="col-span-2 max-[374px]:col-span-1 sm:col-span-1"><IconField icon={Mail} id="email" label="E-mail" required hint={err('email')}><input id="email" type="email" className={dadosInput} autoComplete="email" placeholder="seuemail@exemplo.com" value={h.email} onChange={(e) => set('email', e.target.value)} /></IconField></div>
              <div className="col-span-2 max-[374px]:col-span-1 sm:col-span-1"><IconField icon={IdCard} id="cpf" label="CPF" required hint={err('cpf')}><input id="cpf" className={dadosInput} inputMode="numeric" placeholder="000.000.000-00" value={h.cpf} onChange={(e) => set('cpf', maskCpf(e.target.value))} /></IconField></div>
              <IconField icon={Phone} id="telefone" label="Celular" required hint={err('phone')}><input id="telefone" className={`${dadosInput} tracking-[-0.01em]`} inputMode="numeric" autoComplete="tel" placeholder="(68) 99999-9999" value={h.phone} onChange={(e) => set('phone', maskPhone(e.target.value))} /></IconField>
              <IconField icon={CalendarDays} id="dataNascimento" label="Nascimento" required hint={err('birth')}><input id="dataNascimento" className={`${dadosInput} tracking-[-0.01em]`} inputMode="numeric" autoComplete="bday" placeholder="dd/mm/aaaa" value={h.birth} onChange={(e) => set('birth', maskDate(e.target.value))} /></IconField>
            </div>
            {card && (
              <fieldset className="flex flex-col gap-5 rounded-[1.5rem] border border-[#d3e2f0] p-4 sm:p-5">
                <legend className="px-1 text-sm font-bold text-[#0a2350]">Endereço de cobrança do cartão</legend>
                {!getnet && <p className="-mt-2 text-xs text-[#12243d]/60">Basta o <b>CEP</b> e o <b>número</b> — a operadora do cartão confere o CEP de cobrança. O resto o CEP preenche.</p>}
                {data.payments?.pix && <p className="mb-2 text-xs text-[#12243d]/60">O cartão pede o endereço de cobrança. <button type="button" onClick={usePix} className="font-semibold text-[#1b5fc8] underline-offset-2 hover:underline">Prefiro pagar com Pix</button> (não precisa de endereço).</p>}
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
                  <Field id="cep" label="CEP" required hint={err('cep') ?? (cepBusy ? 'Buscando endereço…' : null)}><input id="cep" className={inputCls} inputMode="numeric" autoComplete="postal-code" value={h.cep} onChange={(e) => void onCep(e.target.value)} /></Field>
                  <div className="sm:col-span-2"><Field id="rua" label="Rua" required={getnet} hint={err('street')}><input id="rua" className={inputCls} maxLength={60} autoComplete="address-line1" value={h.street} onChange={(e) => set('street', e.target.value)} /></Field></div>
                </div>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
                  <Field id="numero" label="Número" required hint={err('number')}><input id="numero" className={inputCls} maxLength={10} value={h.number} onChange={(e) => set('number', e.target.value)} /></Field>
                  <Field id="bairro" label="Bairro"><input id="bairro" className={inputCls} maxLength={40} value={h.district} onChange={(e) => set('district', e.target.value)} /></Field>
                  <Field id="complemento" label="Complemento"><input id="complemento" className={inputCls} maxLength={60} value={h.complement} onChange={(e) => set('complement', e.target.value)} /></Field>
                </div>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
                  <div className="sm:col-span-2"><Field id="cidade" label="Cidade" required hint={err('city')}><input id="cidade" className={inputCls} maxLength={80} autoComplete="address-level2" value={h.city} onChange={(e) => set('city', e.target.value)} /></Field></div>
                  <Field id="uf" label="Estado" required hint={err('uf')}>
                    <select id="uf" className={inputCls} value={h.uf} onChange={(e) => set('uf', e.target.value)}><option value="">UF</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
                  </Field>
                </div>
              </fieldset>
            )}
            {touched && Object.keys(errs).length > 0 && <p role="alert" className="rounded-[1rem] bg-[#ef5b35]/10 px-4 py-3 text-sm font-semibold text-[#b53a1d]">Confira os campos destacados.</p>}
            <button type="submit" className={`mt-1 ${btnYellow} h-12 py-0 text-xl shadow-[0_10px_24px_-12px_rgba(246,198,14,0.9)] sm:mt-2 sm:h-16`}>Continuar<ArrowRight className="h-6 w-6" /></button>
          </form>
        </div>
      </div>
    </CheckoutShell>
  );
}

// ---------------------------------------------------------------- etapa 3
// Confira e assine — redesenho de 05/12/2026 (roteiro + mockup do Gabriel). Celular: tela única de 100dvh (barra azul com o logo e
// "Compra segura", etapas compactas, titular em 2 colunas, plano/preço/desconto/pagamento num cartão só, documentos e declarações em
// janelas por cima, aceites DESMARCADOS, prévia compacta da assinatura e o botão amarelo fixo no rodapé). Se a tela for pequena demais,
// só o miolo rola — nada é cortado. Tablet: uma coluna com o botão grudado embaixo; computador (≥ 1024 px): duas colunas (dados à
// esquerda, documentos/aceite/assinatura/botão à direita). Validações, captcha, payload do checkout e trilha da assinatura iguais.
// O aceite da biometria vem do texto do aceite (Site → Compra): quando ele traz "incluindo o uso de biometria…", vira uma 2ª caixinha.
function splitAccept(text: string): { main: string; bio: string | null } {
  const m = text.match(/^(.*?)[,;]?\s*(?:incluindo|inclusive|e autorizo)\s+o\s+uso\s+de\s+biometria[^.]*\.?\s*$/i);
  if (!m) return { main: text, bio: null };
  return { main: `${m[1].trim().replace(/[.,;]+$/, '')}.`, bio: 'Autorizo o uso de biometria no acesso ao parque.' };
}

export function ConfiraPage({ base, slug, data, content, tokensFor }: { base: string; slug: string; data: SiteData; content: SiteContent; tokensFor: (p: SitePlan) => Tokens }) {
  const nav = useNavigate();
  const { draft, plan, price } = useDraftPlan(data);
  const pay = payInfo(data);
  const isCarne = draft?.method === 'carne' && !!pay.carne;
  const [method, setMethod] = useState<'pix' | 'card'>(() => {
    const m = draft?.method === 'carne' ? draft.carne_entry : draft?.method;
    return m === 'card' && pay.card ? 'card' : pay.pix ? 'pix' : 'card';
  });
  const [acceptDocs, setAcceptDocs] = useState(false);
  const [acceptBio, setAcceptBio] = useState(false);
  const [acceptAt, setAcceptAt] = useState<Date | null>(null);
  const captcha = useCaptcha(data.captcha);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dlg, setDlg] = useState<'docs' | 'decl' | null>(null);
  if (!draft || !plan || !price) return <Navigate to={`${base}/#simular`} replace />;
  if (!draft.holder) return <Navigate to={`${base}/comprar/dados`} replace />;
  const h = draft.holder;
  const carne = isCarne && pay.carne ? carneSplit(price.price_cents, pay.carne.entry_pct, pay.carne.installments) : null;
  const total = carne ? carne.entry : method === 'pix' ? pixPrice(price.price_cents, pay.pct) : price.price_cents;
  const term = termText(plan);
  const ck = content.checkout;
  const tok = tokensFor(plan);
  const regimentoOn = content.pages.regimento?.visible && !!content.regimento.body;
  const privOn = content.pages.privacidade?.visible && !!content.privacidade.body;
  const acc = splitAccept(fill(ck.accept_text, tok) ?? ck.accept_text);
  const accept = acceptDocs && (!acc.bio || acceptBio);
  const changeMethod = (m: 'pix' | 'card') => {
    setMethod(m); saveDraft(isCarne ? { ...draft, method: 'carne', carne_entry: m } : { ...draft, method: m });
  };
  const needAddr = method === 'card' && (h.cep.replace(/\D/g, '').length !== 8 || !h.number.trim() || (data.payments?.card_provider === 'getnet' && !(h.street && h.city && h.uf)));
  const setAcc = (docs: boolean, bio: boolean) => {
    setAcceptDocs(docs); setAcceptBio(bio); setErr(null);
    setAcceptAt(docs && (!acc.bio || bio) ? new Date() : null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (needAddr) { setErr('Complete o endereço de cobrança do cartão ou escolha Pix.'); return; }
    if (!accept) { setErr(acc.bio ? 'Marque as duas caixinhas (documentos e biometria) para continuar.' : 'Marque que leu e aceita os documentos para continuar.'); return; }
    setBusy(true); setErr(null);
    const cap = await captcha.get();
    const toIso = (d: string) => { const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : d; };
    const r = await callSite<{ code: string; pay_url?: string; tok?: string }>({
      action: 'checkout', site: slug, plan_id: plan.id, price_id: price.id, method, carne: isCarne, accept_terms: true,
      holder: { name: h.name, cpf: h.cpf, email: h.email, phone: h.phone, birth: toIso(h.birth), cep: h.cep, street: h.street, number: h.number, district: h.district, complement: h.complement, city: h.city, uf: h.uf },
      dependents: [], captcha: cap,
    });
    captcha.reset();
    if (!r.ok) { setBusy(false); setErr(r.error); return; }
    rememberOrder(r.code, h.cpf.replace(/\D/g, '')); rememberOrderTok(r.code, r.tok);
    saveDraft(null);
    nav(`${base}/pedido/${r.code}`);   // cartão: a página do pedido abre o formulário da Getnet dentro do site
  };

  const card = 'rounded-2xl border border-[#d3e2f0] bg-white';
  const label = 'text-[11px] font-bold uppercase tracking-[0.08em] text-[#1b5fc8] sm:text-xs';
  const edit = 'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs font-bold text-[#1b5fc8] hover:bg-[#1b5fc8]/5';
  const item = ({ k, v, wide }: { k: string; v: string; wide?: boolean }) => (
    <div className={`min-w-0 ${wide ? 'col-span-2' : ''}`}>
      <p className="text-[10px] leading-tight text-[#12243d]/55 sm:text-xs">{k}</p>
      <p className="text-[12.5px] font-semibold leading-tight text-[#0a2350] [overflow-wrap:anywhere] sm:text-sm sm:leading-snug">{v || '—'}</p>
    </div>
  );
  const check2 = ({ on, set, text }: { on: boolean; set: (v: boolean) => void; text: string }) => (
    <label className="flex cursor-pointer items-start gap-2.5 px-3 py-1.5 sm:px-4 sm:py-3">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="mt-px h-5 w-5 shrink-0 accent-[#1b5fc8]" />
      <span className="text-[13px] leading-snug text-[#0a2350] sm:text-sm">{text}</span>
    </label>
  );
  const linkRow = ({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick: () => void }) => (
    <button type="button" onClick={onClick} className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-[#f6faff] sm:gap-3 sm:px-4 sm:py-3">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#1b5fc8]/10 text-[#1b5fc8] sm:h-10 sm:w-10">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-bold leading-tight text-[#0a2350] sm:text-[15px]">{title}</span>
        <span className="block truncate text-[11px] text-[#12243d]/55 sm:text-xs">{text}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-[#1b5fc8]" />
    </button>
  );
  const when = acceptAt ? acceptAt.toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace(',', ' às') : null;
  const steps = (
    <div className="flex items-center gap-1" aria-hidden="true">
      {[1, 2].map((n) => <span key={n} className="flex items-center gap-1"><span className="grid h-5 w-5 place-items-center rounded-full bg-[#43a83c] text-white"><Check className="h-3 w-3" strokeWidth={3} /></span><span className="h-px w-3 bg-[#43a83c]/50" /></span>)}
      <span className="grid h-5 w-5 place-items-center rounded-full bg-[#1b5fc8] text-[11px] font-bold text-white">3</span>
    </div>
  );

  return (
    <div className="relative bg-[#e7f1fa] max-sm:flex max-sm:h-dvh max-sm:flex-col max-sm:overflow-hidden sm:min-h-[60vh] sm:pb-14">
      {/* celular: barra azul compacta + etapas numa linha */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 bg-[radial-gradient(ellipse_90%_140%_at_30%_0%,#0b56c9,#002a6b_85%)] px-3 sm:hidden">
        <Link to={base || '/'} aria-label="Início"><img src="/site/logo-cor.webp" alt="AMAI Park" className={`h-8 w-auto ${LOGO_ON_BLUE}`} /></Link>
        <span className="flex items-center gap-1 text-xs font-semibold text-white/90"><Lock className="h-3.5 w-3.5" />Compra segura</span>
      </header>
      <div className="flex shrink-0 items-center gap-2 border-b border-[#d3e2f0] bg-white px-2 py-1 sm:hidden">
        <Link to={`${base}/comprar/dados?de=confira`} aria-label="Voltar" title="Voltar" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#1b5fc8] hover:bg-[#e7f1fa]"><ArrowLeft className="h-4 w-4" /></Link>
        {steps}
        <p className="min-w-0 truncate text-xs text-[#12243d]/70"><b className="text-[#0a2350]">3 de 3</b> • Confirme e assine</p>
      </div>
      {/* tablet/computador: foto do parque no topo e as etapas na pílula, como em "Seus dados" */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[340px] overflow-hidden max-sm:hidden">
        <div className="absolute inset-0 bg-[#1676e8] bg-[url(/site/img/complexo-toboaguas.jpg)] bg-cover bg-[position:center_58%]" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#0a4fc4]/25 via-transparent to-[#e7f1fa]" />
      </div>
      <div className="relative mx-auto w-full max-sm:flex max-sm:min-h-0 max-sm:flex-1 max-sm:flex-col sm:max-w-2xl sm:px-6 sm:pt-10 lg:max-w-5xl lg:px-8">
        <div className="mb-6 flex justify-center max-sm:hidden"><div className="rounded-full bg-white/95 px-2 py-1.5 shadow-[0_6px_20px_-10px_rgba(10,35,80,0.5)]"><Stepper step={3} /></div></div>
        <form noValidate onSubmit={submit} aria-label="Confira e assine"
          className="max-sm:flex max-sm:min-h-0 max-sm:flex-1 max-sm:flex-col sm:rounded-[2rem] sm:bg-white sm:p-6 sm:shadow-[0_24px_60px_-30px_rgba(10,35,80,0.45)] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-x-6 lg:gap-y-4 lg:p-8">
          {/* título (tablet/computador) */}
          <div className="flex items-start gap-3 max-sm:hidden lg:col-span-2">
            <Link to={`${base}/comprar/dados?de=confira`} aria-label="Voltar" title="Voltar" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#d3e2f0] text-[#1b5fc8] hover:bg-[#e7f1fa]"><ArrowLeft className="h-4 w-4" /></Link>
            <div className="min-w-0">
              <h1 className="font-display text-2xl font-bold leading-tight text-[#0a2350]">{ck.resumo_title}</h1>
              <p className="mt-0.5 text-sm text-[#12243d]/65">{ck.resumo_text}</p>
            </div>
          </div>
          {/* miolo: no celular é a área que rola (só se a tela não comportar); no computador as duas colunas */}
          <div className="flex flex-col gap-1.5 max-sm:min-h-0 max-sm:flex-1 max-sm:overflow-y-auto max-sm:px-3 max-sm:py-1.5 max-sm:[scrollbar-width:thin] sm:mt-5 sm:gap-3 lg:contents">
            <h1 className="font-display text-lg font-bold leading-tight text-[#0a2350] sm:hidden">{ck.resumo_title}</h1>
            <div className="flex flex-col gap-1.5 sm:gap-3 lg:row-span-2">
              <section className={`${card} px-3 py-2 sm:px-5 sm:py-4`} aria-label="Titular">
                <p className="mb-1 flex items-center justify-between gap-3 sm:mb-2.5"><span className={label}>Titular</span>
                  <Link className={edit} to={`${base}/comprar/dados?de=confira`}><Pencil className="h-3 w-3" />Editar</Link></p>
                <div className="grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-x-3 gap-y-1 sm:grid-cols-2 sm:gap-x-5 sm:gap-y-2.5">
                  {item({ k: 'Nome', v: h.name })}{item({ k: 'CPF', v: h.cpf })}
                  {item({ k: 'E-mail', v: h.email })}{item({ k: 'Celular', v: h.phone })}
                  {item({ k: 'Nascimento', v: h.birth })}
                  {method === 'card' && item({ wide: true, k: 'Endereço de cobrança', v: `${h.street}, ${h.number}${h.district ? ` — ${h.district}` : ''} · ${h.city}/${h.uf}` })}
                </div>
              </section>
              <section className={`${card} px-3 py-2 sm:px-5 sm:py-4`} aria-label="Plano e pagamento">
                <p className="mb-1 flex items-center justify-between gap-3 sm:mb-2.5"><span className={label}>Plano e pagamento</span>
                  <Link className={edit} to={`${base}/#simular`}><Pencil className="h-3 w-3" />Editar</Link></p>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-bold leading-snug text-[#0a2350] sm:text-base">{planLabel(plan, draft.people)}</p>
                    <p className="text-[11px] text-[#12243d]/55 sm:text-xs">{[term, price.lote != null ? `Lote ${price.lote}` : null].filter(Boolean).join(' • ')}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    {!carne && method === 'pix' && pay.pct > 0 && (
                      <p className="flex items-center justify-end gap-1.5 text-[11px] sm:text-xs">
                        <s className="text-[#12243d]/45 tabular-nums">{brl(price.price_cents)}</s>
                        <span className="rounded-full bg-[#f6c60e] px-1.5 py-px font-bold text-[#0a2350]">{String(pay.pct).replace('.', ',')}% OFF</span>
                      </p>
                    )}
                    <p className="whitespace-nowrap font-display text-[17px] font-bold leading-tight text-[#0a2350] tabular-nums sm:text-xl">
                      <span className="mr-1 text-[11px] font-bold text-[#1b5fc8] sm:text-xs">{carne ? 'ENTRADA' : method === 'pix' ? 'PIX' : 'CARTÃO'}</span>{brl(total)}
                    </p>
                    {!carne && method === 'card' && pay.maxInst > 1 && <p className="text-[11px] text-[#12243d]/55 sm:text-xs">em até {pay.maxInst}x sem juros</p>}
                  </div>
                </div>
                {carne && (
                  <p className="mt-1.5 text-[11.5px] leading-snug text-[#12243d]/70 sm:text-xs">
                    Carnê: entrada no {method === 'pix' ? 'PIX' : 'cartão'} + {carne.n}x de {brl(carne.each)}{carne.last !== carne.each ? ` (última ${brl(carne.last)})` : ''} por mês, sem juros. Total {brl(carne.total)}. Parcelas no Portal do Associado, por Pix, sem taxa.
                  </p>
                )}
                {carne && pay.pix && pay.card && (
                  <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Pagar a entrada no">
                    {(['pix', 'card'] as const).map((m) => (
                      <button key={m} type="button" aria-pressed={method === m} onClick={() => changeMethod(m)}
                        className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-xs font-bold transition-colors ${method === m ? 'border-[#1b5fc8] bg-[#1b5fc8] text-white' : 'border-[#d3e2f0] bg-white text-[#0a2350] hover:border-[#1b5fc8]/40'}`}>
                        {m === 'pix' ? <><QrCode className="h-3.5 w-3.5" />Entrada no PIX</> : <><CreditCard className="h-3.5 w-3.5" />Entrada no cartão</>}
                      </button>
                    ))}
                  </div>
                )}
                {needAddr && (
                  <div role="alert" className="mt-2 rounded-xl bg-[#f6c60e]/15 px-3 py-2 text-xs text-[#0a2350]">
                    Para pagar com cartão falta o endereço de cobrança (rua, número, CEP, cidade e estado).
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <button type="button" onClick={() => nav(`${base}/comprar/dados?de=confira`)} className="rounded-full bg-[#1b5fc8] px-3 py-1.5 font-bold text-white">Completar endereço</button>
                      {pay.pix && <button type="button" onClick={() => changeMethod('pix')} className="rounded-full border border-[#1b5fc8]/40 px-3 py-1.5 font-bold text-[#1b5fc8]">Pagar com Pix</button>}
                    </div>
                  </div>
                )}
              </section>
            </div>
            <div className="flex flex-col gap-1.5 sm:gap-3 lg:col-start-2">
              <div className={`${card} divide-y divide-[#d3e2f0] overflow-hidden`}>
                {linkRow({ icon: <FileText className="h-4 w-4 sm:h-5 sm:w-5" />, title: ck.docs_title, text: ck.docs_text, onClick: () => setDlg('docs') })}
                {ck.decl_body && linkRow({ icon: <ShieldCheck className="h-4 w-4 sm:h-5 sm:w-5" />, title: ck.decl_title, text: ck.decl_text, onClick: () => setDlg('decl') })}
              </div>
              <div className={`${card} divide-y divide-[#e7eef6] ${accept ? 'border-[#1b5fc8]/50 bg-[#f6faff]' : ''}`}>
                {check2({ on: acceptDocs, set: (v) => setAcc(v, acceptBio), text: acc.bio ? 'Li e aceito os documentos e declarações.' : acc.main })}
                {acc.bio && check2({ on: acceptBio, set: (v) => setAcc(acceptDocs, v), text: acc.bio })}
              </div>
              {/* assinatura eletrônica (igual à da Atualização do plano): "Pronto para assinar" ao marcar; o servidor grava data, IP e versões */}
              <Signature compact name={h.name} signed={false} ready={accept} when={when} ip={null} code={null} foot="Registrada com IP e código ao pagar" />
            </div>
          </div>
          {/* rodapé: no celular fica fixo embaixo; no tablet gruda no fim da tela; no computador fica na coluna da direita */}
          <div className="shrink-0 border-t border-[#d3e2f0] bg-white px-3 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 max-sm:shadow-[0_-8px_20px_-14px_rgba(10,35,80,0.35)] sm:sticky sm:bottom-0 sm:-mx-6 sm:mt-4 sm:rounded-b-[2rem] sm:px-6 sm:pb-5 sm:pt-4 lg:static lg:col-start-2 lg:mx-0 lg:mt-0 lg:rounded-none lg:border-0 lg:p-0">
            {err && <p role="alert" className="mb-2 rounded-xl bg-[#ef5b35]/10 px-3 py-2 text-xs font-semibold text-[#b53a1d] sm:text-sm">{err}</p>}
            {captcha.node}
            <button type="submit" disabled={!accept || busy || needAddr} className={`${btnYellow} max-sm:py-3`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{ck.pay_button}{!busy && <ArrowRight className="h-4 w-4" />}
            </button>
            <p className="mt-1 flex items-center justify-center gap-1 text-center text-[11px] text-[#12243d]/55 sm:text-xs">
              <Lock className="h-3 w-3 shrink-0" />
              {method === 'card' ? `Ambiente seguro • o cartão você digita na próxima tela${pay.maxInst > 1 ? `, em até ${pay.maxInst}x` : ''}` : 'Ambiente seguro'}
            </p>
          </div>
        </form>
      </div>
      {dlg && (
        <Dialog title={dlg === 'docs' ? ck.docs_title : ck.decl_title} onClose={() => setDlg(null)} flush={dlg === 'docs'}>
          {dlg === 'docs' ? (
            <DocsViewer plan={plan} people={draft.people} total={price.price_cents} holder={h} regimento={regimentoOn ? content.regimento : null} privacidade={privOn ? content.privacidade : null} base={base} />
          ) : (
            <div className="space-y-3 text-sm leading-relaxed text-[#12243d]/80">
              {(fill(ck.decl_body, tok) ?? ck.decl_body).split(/\n\s*\n/).map((par, i) => {
                const t = par.trim(); const bold = /^\*[^*]+\*$/.test(t);
                return t ? <p key={i} className={bold ? 'font-bold text-[#0a2350]' : 'whitespace-pre-line'}>{bold ? t.slice(1, -1) : t}</p> : null;
              })}
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}

// Documentos do contrato DENTRO do site (como no Pocket): o modelo publicado em Planos preenchido com os dados do comprador,
// em abas Contrato / Regimento / Privacidade. O HTML é gerado aqui e mostrado num quadro sem scripts (sandbox).
// Documento dentro do site (contrato/política): no celular (≤ 640 px) sem moldura, margem de 16 px, texto à esquerda com hifenização,
// letra 15,5 px, campos em branco cada um na sua linha com o traço na largura disponível, logo em cima do "AMAI PARK". No computador
// fica igual ao documento oficial (os traços continuam "________________"). Impressão bloqueada.
// celular: o documento ocupa o resto da tela (abas em cima, "Próximo" embaixo) e só ele rola; computador: quadro de 52vh
const DOC_FRAME = 'block w-full bg-white sm:h-[52vh] sm:rounded-[1rem] sm:border sm:border-[#d3e2f0] max-sm:min-h-0 max-sm:flex-1 max-sm:border-y max-sm:border-[#d3e2f0]';
const DOC_TEXT = `${DOC_FRAME} overflow-y-auto overscroll-contain whitespace-pre-line p-4 text-sm leading-relaxed text-[#12243d]/85 sm:p-5`;
const DOC_MOBILE_CSS = `
  @media print { html, body { display: none !important; } }
  html, body, * { -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }
  .bl::before { content: '________________'; } .mi { display: inline; }
  @media (max-width: 640px) {
    body { padding: 16px !important; font-size: 15.5px !important; line-height: 1.5 !important; }
    table.pg { table-layout: fixed; width: 100% !important; } td, p, li, div, h1, h2 { overflow-wrap: anywhere; }
    p, li, ul.ls li, ol.ls li { text-align: left !important; hyphens: auto; -webkit-hyphens: auto; overflow-wrap: break-word; }
    .ttl h1 { font-size: 21px !important; line-height: 1.25; } .ttl .s1, .ttl .s3 { font-size: 13px !important; } .ttl .s2 { font-size: 15px !important; }
    .rot, h2, .cap { font-size: 14px !important; } .ficha, .meta, table.dp { font-size: 14.5px !important; }
    .meta { text-align: left !important; } .meta .sep { display: none; }
    .meta .mi { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 4px 8px; margin: 6px 0; }
    .meta .mi .bl, .ficha .bl { flex: 1; } .ficha div:has(.bl) { display: flex; align-items: flex-end; gap: 8px; white-space: nowrap; }
    .bl { display: inline-block; min-width: 56px; width: 9em; max-width: 100%; height: 1.1em; border-bottom: 1px solid #555; vertical-align: baseline; }
    .meta .mi .bl, .ficha .bl { width: auto; }
    .bl::before { content: ''; }
    .hd { display: flex !important; flex-direction: column; align-items: center; gap: 4px; text-align: center; font-size: 12px !important; }
    .hd img { order: -1; height: 44px !important; } .hd .r { text-align: center !important; } .hd .r:empty { display: none; }
    .wm img { width: 90%; }
  }`;
function mobileDoc(html: string): string {
  const at = html.indexOf('<body');   // só no corpo: o cabeçalho tem CSS (rodapé de impressão com "____")
  if (at < 0) return html;
  const out = html.slice(0, at) + html.slice(at)
    .replace(/<span class="blank">_+<\/span>/g, '<span class="blank bl"></span>')
    .replace(/<div class="meta">([\s\S]*?)<\/div>/g, (_m, inner: string) =>
      `<div class="meta">${inner.split(/\s+[•·|]\s+/).map((x) => `<span class="mi">${x.replace(/_{4,}/g, '<span class="bl"></span>')}</span>`).join('<span class="sep"> • </span>')}</div>`)
    .replace(/_{10,}/g, '<span class="bl"></span>');
  return out.replace('</head>', `<style>${DOC_MOBILE_CSS}</style></head>`);
}

// Ordem (05/12/2026, pedido do Gabriel): 1 Regimento → 2 Privacidade → 3 Contrato, sempre abrindo no primeiro; troca pelas abas (sem "Próximo").
function DocsViewer({ plan, people, total, holder, regimento, privacidade }: {
  plan: SitePlan; people: number; total: number; holder: NonNullable<ReturnType<typeof loadDraft>>['holder'];
  regimento: { title: string; version?: string; body: string; subtitle?: string; header_right?: string; footer?: string } | null; privacidade: { title: string; version: string; published: string; body: string; subtitle?: string; header_right?: string; footer?: string } | null; base: string;
}) {
  const tabs = [
    regimento && { k: 'regimento', l: 'Regimento Interno', s: 'Regimento' },
    privacidade && { k: 'privacidade', l: 'Privacidade', s: 'Privacidade' },
    { k: 'contrato', l: 'Contrato', s: 'Contrato' },
  ].filter(Boolean) as Array<{ k: string; l: string; s: string }>;
  const [tab, setTab] = useState(tabs[0].k);
  const [seen, setSeen] = useState<Set<string>>(() => new Set([tabs[0].k]));
  const go = (k: string) => { setTab(k); setSeen((x) => new Set(x).add(k)); };
  const html = useMemo(() => {
    const t = plan.contract_template;
    if (!t || !holder) return null;
    const now = new Date(Date.now() - 5 * 3600_000);
    const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    const vars: Record<string, string> = Object.fromEntries(Object.entries({
      nome: holder.name.toUpperCase(), cpf: holder.cpf, nascimento: holder.birth, email: holder.email, telefone: holder.phone,
      endereco: [holder.street, holder.number].filter(Boolean).join(', '), bairro: holder.district, cidade: holder.city, uf: holder.uf, cep: holder.cep,
      plano: plan.name, pessoas: String(people), valor: brl(total),
      data_contrato: now.toISOString().slice(0, 10).split('-').reverse().join('/'), data_hoje: now.toISOString().slice(0, 10).split('-').reverse().join('/'),
      data_extenso: `${now.getUTCDate()} de ${MONTHS[now.getUTCMonth()]} de ${now.getUTCFullYear()}`,
    }).filter(([, v]) => v && String(v).trim()));
    return renderDocHtml({ ...t, status: 'vigente', kind: 'contrato' }, vars, [], `${plan.name} — o nº do passaporte e do contrato saem depois do pagamento`);
  }, [plan, people, total, holder]);
  return (
    <div className="flex select-none flex-col max-sm:min-h-0 max-sm:flex-1" style={{ WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
      onCopy={(e) => e.preventDefault()} onCut={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
      {tabs.length > 1 && (
        <div role="tablist" className="grid shrink-0 gap-1.5 max-sm:px-3 max-sm:py-2.5 sm:mb-3 sm:gap-2" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
          {tabs.map((t, i) => (
            <button key={t.k} type="button" role="tab" onClick={() => go(t.k)} aria-selected={tab === t.k}
              className={`flex min-w-0 items-center justify-center gap-1 rounded-full border-2 px-1.5 py-1.5 text-[13px] font-bold sm:gap-1.5 sm:px-4 sm:text-sm ${tab === t.k ? 'border-[#1b5fc8] bg-[#1b5fc8] text-white' : 'border-[#d3e2f0] text-[#0a2350]'}`}>
              <span aria-hidden="true" className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] max-[374px]:hidden sm:h-[18px] sm:w-[18px] sm:text-[11px] ${tab === t.k ? 'bg-white text-[#1b5fc8]' : seen.has(t.k) ? 'bg-[#2fae5a] text-white' : 'bg-[#e7f1fa] text-[#1b5fc8]'}`}>{seen.has(t.k) && tab !== t.k ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}</span>
              <span className="truncate sm:hidden">{t.s}</span><span className="hidden truncate sm:inline">{t.l}</span>
            </button>
          ))}
        </div>
      )}
      {tab === 'contrato' && (html
        ? <iframe title="Contrato" sandbox="" srcDoc={mobileDoc(html)} className={DOC_FRAME} />
        : plan.contract
          ? <div className={DOC_TEXT}><a href={plan.contract.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-[1rem] border border-[#d3e2f0] px-4 py-3 text-sm font-semibold text-[#1b5fc8]"><FileText className="h-4 w-4" />{plan.contract.title || 'Contrato'}</a></div>
          : <div className={DOC_TEXT}><p className="rounded-[1rem] bg-[#ef5b35]/10 px-4 py-3 text-sm text-[#b53a1d]">O contrato deste plano ainda não foi publicado. Fale com a nossa equipe antes de comprar.</p></div>)}
      {/* regimento com marcação ("## seção") = mesmo layout oficial do contrato e da política (logo, fundo, títulos, negrito) */}
      {tab === 'regimento' && regimento && (/^## /m.test(regimento.body)
        ? <iframe title="Regimento interno" sandbox="" srcDoc={mobileDoc(renderPolicyHtml(regimento))} className={DOC_FRAME} />
        : <div className={DOC_TEXT}><p className="mb-3 font-bold text-[#0a2350]">{regimento.title}</p>{regimento.body}</div>)}
      {tab === 'privacidade' && privacidade && (/^## /m.test(privacidade.body)
        ? <iframe title="Política de privacidade" sandbox="" srcDoc={mobileDoc(renderPolicyHtml(privacidade))} className={DOC_FRAME} />
        : <div className={DOC_TEXT}><p className="mb-3 font-bold text-[#0a2350]">{privacidade.title}</p>{privacidade.body}</div>)}
      <p className="shrink-0 text-xs leading-snug text-[#12243d]/55 max-sm:px-3 max-sm:py-2 max-sm:pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:mt-3">A via do contrato fica no Portal do Associado depois da compra.</p>
    </div>
  );
}

function Dialog({ title, children, onClose, flush }: { title: string; children: ReactNode; onClose: () => void; flush?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    // celular (até 640 px): tela cheia, título fixo e o conteúdo rola por dentro (03/12/2026)
    <dialog ref={ref} onClose={onClose} onCancel={onClose} className="m-auto w-[min(44rem,calc(100vw-2rem))] rounded-[1.5rem] p-0 shadow-2xl backdrop:bg-[#0a2350]/60 backdrop:backdrop-blur-sm max-sm:m-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-full max-sm:max-w-full max-sm:rounded-none max-sm:open:flex max-sm:open:flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#d3e2f0] px-6 py-4 max-sm:py-2 max-sm:pl-4 max-sm:pr-2">
        <p className="font-display text-lg font-bold text-[#0a2350]">{title}</p>
        <button type="button" aria-label="Fechar" onClick={() => ref.current?.close()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#12243d]/60 hover:bg-[#e7f1fa]"><X className="h-5 w-5" /></button>
      </div>
      <div className={`max-h-[70vh] overflow-y-auto px-6 py-5 max-sm:max-h-none max-sm:min-h-0 max-sm:flex-1 ${flush ? 'max-sm:flex max-sm:flex-col max-sm:overflow-hidden max-sm:p-0' : 'max-sm:px-4 max-sm:py-4'}`}>{children}</div>
    </dialog>
  );
}

// ---------------------------------------------------------------- pedido
export function PedidoPage({ base, slug, data, content, tokensFor }: { base: string; slug: string; data: SiteData; content: SiteContent; tokensFor: (p: SitePlan | null) => Tokens }) {
  const { code = '' } = useParams();
  const [cpf, setCpf] = useState(() => rememberedCpf(code) ?? '');
  const [asked, setAsked] = useState(() => !!rememberedCpf(code) || !!orderTok(code));
  // depois do F5 o CPF não existe mais na memória: a chave do pedido desta aba (tok) abre o pedido
  const who = () => { const c = cpf.replace(/\D/g, ''); return c.length === 11 ? { cpf: c } : { tok: orderTok(code) ?? '' }; };
  const [order, setOrder] = useState<SiteOrder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payErr, setPayErr] = useState<string | null>(null);
  // Cartão DENTRO do site: o formulário da Getnet abre num quadro (iframe) aqui na página — o número do cartão vai direto para a
  // Getnet, nunca passa pelo nosso sistema. Ao terminar, a Getnet volta para /retorno DENTRO do quadro, que avisa esta página.
  const [cardUrl, setCardUrl] = useState<string | null>(null);
  const autoCard = useRef(false);
  const [justPaid, setJustPaid] = useState(false);   // "Tudo certo!" ao confirmar nesta visita
  const prevStatus = useRef<string | null>(null);
  useEffect(() => {
    if (order && prevStatus.current === 'aguardando_pagamento' && order.status === 'pago') setJustPaid(true);
    prevStatus.current = order?.status ?? null;
  }, [order?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const fetchOrder = async (poll = false) => {
    const r = await callSite<{ order: SiteOrder; tok?: string }>({ action: 'status', site: slug, code, ...who(), poll });
    if (r.ok) { setOrder(r.order); setErr(null); if (cpf.replace(/\D/g, '').length === 11) rememberOrder(code, cpf.replace(/\D/g, '')); rememberOrderTok(code, r.tok); }
    else if (!poll) { setErr(cpf ? r.error : null); setAsked(false); }
  };
  useEffect(() => { if (asked) void fetchOrder(); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || (e.data as { type?: string } | null)?.type !== 'amai-getnet-retorno') return;
      setCardUrl(null); void fetchOrder();
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // pedido de cartão aguardando: já abre o formulário da Getnet na página (uma vez)
    if (order?.payment_method === 'card' && order.card_provider === 'getnet' && order.status === 'aguardando_pagamento' && !order.card_error && !cardUrl && !autoCard.current) { autoCard.current = true; void payCard(); }
  }, [order?.status, order?.payment_method]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (order?.status !== 'aguardando_pagamento') return;
    const t = window.setInterval(() => { if (!document.hidden) void fetchOrder(true); }, 5000);
    return () => window.clearInterval(t);
  }, [order?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => data.plans.find((p) => p.name === order?.plan_name) ?? null, [data.plans, order?.plan_name]);
  const tok = tokensFor(plan);
  const ck = content.checkout;
  const copy = async () => { try { await navigator.clipboard.writeText(order?.pix_payload ?? ''); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { /* sem permissão */ } };
  const payCard = async () => {
    setPaying(true); setPayErr(null);
    const r = await callSite<{ pay_url: string }>({ action: 'card_pay', site: slug, code, ...who() });
    if (r.ok && /^https:\/\/([a-z0-9-]+\.)*globalgetnet\.com\//i.test(r.pay_url)) { setCardUrl(r.pay_url); setPaying(false); return; }
    setPaying(false); setPayErr(r.ok ? 'Não foi possível abrir o pagamento.' : r.error);
  };
  if (!asked) {
    return (
      <CheckoutShell>
        <Card>
          {/* aparece quando a chave do pedido não está nesta aba (outro aparelho, aba nova, link do e-mail) — 03/12/2026 */}
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e7f1fa] px-3 py-1 text-xs font-bold text-[#1b5fc8]"><ShieldCheck className="h-3.5 w-3.5" />Seu pedido está guardado</span>
          <h1 className="mt-3 font-display text-2xl font-bold text-[#0a2350]">Continue sua compra</h1>
          <p className="mt-1.5 text-sm text-[#12243d]/70">Pedido <b>{code}</b>. Para sua segurança, confirme o CPF do titular e você volta exatamente de onde parou.</p>
          <form className="mt-6 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (cpfOk(cpf)) setAsked(true); else setErr('CPF inválido.'); }}>
            <Field id="cpf-pedido" label="CPF" required hint={err}><input id="cpf-pedido" className={inputCls} inputMode="numeric" value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} /></Field>
            <button type="submit" className={btnYellow}>Continuar minha compra<ArrowRight className="h-4 w-4" /></button>
          </form>
        </Card>
      </CheckoutShell>
    );
  }
  if (!order) return <CheckoutShell><div className="grid h-40 place-items-center"><Loader2 className="h-8 w-8 animate-spin text-[#1b5fc8]" /></div></CheckoutShell>;
  const label = plan ? planLabel(plan, order.people) : `${order.plan_name} · ${order.people} ${order.people === 1 ? 'pessoa' : 'pessoas'}`;
  const isCard = order.payment_method === 'card';
  const waMsg = `Olá! Efetuei a compra do ${label}, pedido ${order.code}, em nome de ${order.holder_name}.`;

  if (order.status === 'pago') {
    return (
      <CheckoutShell>
        <div className="overflow-hidden rounded-[1.5rem] border border-[#d3e2f0] bg-white">
          <div className="bg-[#43a83c] px-6 py-6 text-center text-white sm:px-10">
            <CircleCheck className="mx-auto h-9 w-9" strokeWidth={1.75} />
            <h1 className="mt-3 font-display text-2xl font-bold !text-white">{fill(ck.paid_title, tok) ?? 'Pagamento confirmado!'}</h1>
            {ck.paid_text && <p className="mt-1.5 text-sm text-white/80">{fill(ck.paid_text, tok) ?? ck.paid_text}</p>}
          </div>
          <div className="flex flex-col gap-5 p-6 sm:p-8">
            <div className="rounded-[1.5rem] bg-[#e7f1fa] px-5 py-4 text-center">
              <p className="text-xs font-semibold text-[#12243d]/55">Número do pedido</p>
              <button type="button" title="Copiar o código" onClick={() => void navigator.clipboard?.writeText(order.code)} className="mx-auto mt-0.5 inline-flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-[#0a2350]/5">
                <span className="font-mono text-lg font-bold tracking-wide text-[#0a2350]">{order.code}</span><Copy className="h-4 w-4 text-[#12243d]/50" />
              </button>
            </div>
            {order.member_number && (
              <div className="rounded-[1.5rem] border-2 border-[#43a83c]/40 bg-[#43a83c]/10 px-5 py-4 text-center">
                <p className="text-xs font-semibold text-[#12243d]/60">Seu número de associado</p>
                <p className="mt-0.5 font-display text-3xl font-extrabold tabular-nums text-[#0a2350]">{order.member_number}</p>
                <p className="mt-1 text-xs text-[#12243d]/60">Use seu CPF para entrar no Portal do Associado. As instruções também foram para o seu e-mail.</p>
              </div>
            )}
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4"><dt className="text-[#12243d]/60">Plano</dt><dd className="font-semibold text-[#0a2350]">{label}</dd></div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4"><dt className="text-[#12243d]/60">Titular</dt><dd className="font-semibold text-[#0a2350]">{order.holder_name}</dd></div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4"><dt className="text-[#12243d]/60">Valor</dt><dd className="font-semibold text-[#0a2350]">{brl(order.amount_cents)}</dd></div>
            </dl>
            <div className="rounded-[1.5rem] border border-[#d3e2f0] bg-[#e7f1fa] px-4 py-3.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#12243d]/70">{isCard ? 'Cartão de crédito' : 'PIX à vista'}</span>
                <span className="font-semibold tabular-nums text-[#0a2350]">{brl(order.amount_cents)}<span className="ml-1.5 font-bold text-[#43a83c]">pago</span></span>
              </div>
              <p className="mt-1.5 text-xs text-[#12243d]/55">Nossa equipe confere seus dados e documentos e fala com você pelo WhatsApp. O acesso ao parque é liberado depois dessa conferência.</p>
            </div>
            {order.carne && (
              <div className="rounded-[1.5rem] border border-[#f6c60e] bg-[#f6c60e]/10 px-4 py-3.5 text-sm text-[#0a2350]">
                <p className="font-bold">Carnê: {order.carne.n} parcelas de {brl(order.carne.each)}</p>
                <p className="mt-1 text-xs text-[#12243d]/70">As parcelas já estão no Portal do Associado. Entre com seu CPF (no primeiro acesso, clique em "Primeiro acesso" e crie sua senha) e pague cada parcela por Pix.</p>
                {data.portal && <Link to={`${base}/portal`} className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#1b5fc8] px-4 py-2 text-xs font-bold text-white">Acessar o Portal do Associado<ArrowRight className="h-3.5 w-3.5" /></Link>}
              </div>
            )}
            {data.portal && !order.carne && (
              <Link to={`${base}/portal`} className="flex w-full items-center justify-center gap-2.5 rounded-full bg-[#f6c60e] px-6 py-4 font-display text-base font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b]">
                Acessar o Portal do Associado<ArrowRight className="h-5 w-5" />
              </Link>
            )}
            <NextSteps paid />
            <button type="button" onClick={() => {
              const url = `${window.location.origin}${base}`;
              const text = `Agora a gente é AMAI PARK! Garanti nosso ${order.plan_name}. Veja: ${url}`;
              if (navigator.share) void navigator.share({ title: 'AMAI PARK', text, url }).catch(() => undefined);
              else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
            }} className="flex w-full items-center justify-center gap-2.5 rounded-full border-2 border-[#1b5fc8]/40 bg-white px-6 py-3.5 font-display text-sm font-bold text-[#1b5fc8] transition-colors hover:border-[#1b5fc8]">
              <Share2 className="h-4 w-4" />Compartilhar com a família
            </button>
            {wa(data.site.sales_whatsapp) && (
              <a href={wa(data.site.sales_whatsapp, waMsg)!} target="_blank" rel="noopener noreferrer" className="flex w-full items-center justify-center gap-2.5 rounded-full bg-[#25D366] px-6 py-4 font-display text-base font-bold text-white transition-opacity hover:opacity-90">
                <WhatsIcon className="h-5 w-5" />{ck.paid_cta}
              </a>
            )}
            <Link className="mx-auto text-sm font-semibold text-[#12243d]/60 underline-offset-2 hover:text-[#1b5fc8] hover:underline" to={base || '/'}>Voltar ao site</Link>
          </div>
        </div>
        {justPaid && <AllSetModal onClose={() => setJustPaid(false)} />}
      </CheckoutShell>
    );
  }

  if (order.status !== 'aguardando_pagamento') {
    const st = ORDER_STATUS[order.status];
    return (
      <CheckoutShell>
        <Card className="text-center">
          <span className={`inline-block rounded-full px-4 py-1.5 text-sm font-bold ${st.cls}`}>{st.label}</span>
          <h1 className="mt-4 font-display text-2xl font-bold text-[#0a2350]">Pedido {order.code}</h1>
          <p className="mt-2 text-sm text-[#12243d]/65">{label} · {brl(order.amount_cents)}{order.carne ? ` (entrada do carnê; depois ${order.carne.n}x de ${brl(order.carne.each)} pelo Portal)` : ''}</p>
          <p className="mt-4 text-sm text-[#12243d]/70">Este pedido não está mais aguardando pagamento.</p>
          <Link to={`${base}/#simular`} className={`mt-6 ${btnYellow}`}>Fazer um novo pedido<ArrowRight className="h-4 w-4" /></Link>
        </Card>
      </CheckoutShell>
    );
  }

  return (
    <CheckoutShell>
      <div className="overflow-hidden rounded-[1.5rem] border border-[#d3e2f0] bg-white">
        <div className="flex items-center justify-center gap-2.5 bg-[#1b5fc8] px-5 py-4 text-white">
          <Clock className="h-5 w-5" />
          <h1 className="font-display text-lg font-bold !text-white">{ck.pending_title}</h1>
        </div>
        <div className="flex flex-col gap-4 p-5 sm:p-8">
          <p className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 font-semibold text-[#0a2350]">{label}</span>
            <span className="shrink-0 font-semibold tabular-nums text-[#12243d]/70">{brl(order.list_cents ?? order.amount_cents)}</span>
          </p>
          {isCard && (order.card_provider === 'asaas' || order.card_provider === 'getnet_api') ? (
            <AsaasCardForm captchaKey={data.captcha} order={order} slug={slug} cpf={cpf.replace(/\D/g, '')} tok={orderTok(code) ?? ''} maxInst={data.payments?.card_max_installments ?? 1}
              onDone={(paid) => { if (paid) setJustPaid(true); void fetchOrder(); }} />
          ) : isCard ? (
            <div className="rounded-[1.5rem] border-2 border-dashed border-[#1b5fc8]/40 bg-[#1b5fc8]/5 px-5 py-4 text-center">
              <p className="rotulo-secao text-[#12243d]/55">Cartão de crédito</p>
              <p className="mt-1 font-display text-3xl font-extrabold text-[#0a2350] tabular-nums">{brl(order.amount_cents)}</p>
              {order.card_error && <p role="alert" className="mt-3 rounded-[1rem] bg-[#ef5b35]/10 px-4 py-2.5 text-sm font-semibold text-[#b53a1d]">{order.card_error}</p>}
              {cardUrl ? (
                <div className="mt-3 text-left">
                  <iframe src={cardUrl} title="Pagamento com cartão — Getnet" allow="payment"
                    sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                    className="h-[720px] w-full rounded-[1rem] border border-[#d3e2f0] bg-white" />
                  <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-[11px] text-[#12243d]/55"><Lock className="h-3 w-3" />Ambiente seguro da Getnet. O número do cartão não passa pelo nosso sistema.</p>
                  <a href={cardUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block text-center text-[11px] font-semibold text-[#1b5fc8] underline-offset-2 hover:underline">O formulário não carregou? Abrir em outra aba</a>
                </div>
              ) : (
              <button type="button" disabled={paying} onClick={() => void payCard()} className="mx-auto mt-3 flex w-full max-w-sm items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-4 py-3.5 font-display text-sm font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] disabled:opacity-60">
                {paying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}{order.card_error ? 'Tentar outro cartão' : 'Pagar com cartão'}
              </button>
              )}
              {payErr && <p role="alert" className="mt-2 text-xs font-semibold text-[#b53a1d]">{payErr}</p>}
              <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-[#12243d]/55"><RefreshCw className="h-3 w-3" />{ck.pix_note}</p>
            </div>
          ) : (
            <div className="rounded-[1.5rem] border-2 border-dashed border-[#1b5fc8]/40 bg-[#1b5fc8]/5 px-5 py-4 text-center">
              <p className="rotulo-secao text-[#12243d]/55">PIX à vista</p>
              <p className="mt-1 font-display text-3xl font-extrabold text-[#0a2350] tabular-nums">{brl(order.amount_cents)}</p>
              {order.pix_image && <img alt="QR Code do PIX" width={190} height={190} className="mx-auto mt-3 rounded-lg bg-white p-2" src={`data:image/png;base64,${order.pix_image}`} />}
              {order.pix_payload ? (
                <button type="button" onClick={() => void copy()} className="mx-auto mt-3 flex w-full max-w-sm items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-4 py-3.5 font-display text-sm font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b]">
                  {copied ? <><Check className="h-4 w-4" />Copiado!</> : <><Copy className="h-4 w-4" />Copiar código PIX</>}
                </button>
              ) : <p className="mt-3 text-sm text-[#12243d]/60">Gerando o Pix…</p>}
              <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-[#12243d]/55"><RefreshCw className="h-3 w-3" />{ck.pix_note}</p>
            </div>
          )}
          {!isCard && order.due_date && <p className="text-center text-xs text-[#12243d]/60">O Pix vale até {order.due_date.split('-').reverse().join('/')}. Pedido {order.code}.</p>}
          {isCard && <p className="text-center text-xs text-[#12243d]/60">Pedido {order.code}. Se você já pagou, aguarde: a confirmação chega sozinha.</p>}
          <NextSteps paid={false} />
        </div>
      </div>
    </CheckoutShell>
  );
}

// ---------------------------------------------------------------- cartão no próprio site (ASAAS) — igual ao site antigo do Pocket
// Os dados do cartão ficam só nesta tela (estado do formulário) e vão uma vez para o servidor (site-public card_charge), que repassa
// ao ASAAS. Nada do cartão é guardado no navegador nem no nosso banco. O CVV é apagado depois de cada tentativa.
const ccInput = 'h-11 w-full rounded-full border border-[#d3e2f0] bg-white px-4 text-sm text-[#0a2350] outline-none transition-colors placeholder:text-[#12243d]/35 focus:border-[#1b5fc8] tabular-nums';
function cnpjOk(v: string): boolean {
  const c = v.replace(/\D/g, '');
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (len: number) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((a, x, i) => a + x * Number(c[i]), 0) % 11;
    return s < 2 ? 0 : 11 - s;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

function AsaasCardForm({ order, slug, cpf, tok, maxInst, onDone, captchaKey }: { order: SiteOrder; slug: string; cpf: string; tok: string; maxInst: number; onDone: (paid: boolean) => void; captchaKey?: string | null }) {
  const captcha = useCaptcha(captchaKey);
  const [name, setName] = useState('');
  const [doc, setDoc] = useState(() => maskCpf(cpf));   // CPF ou CNPJ (cartão empresarial)
  const [num, setNum] = useState('');
  const [mm, setMm] = useState('');
  const [yy, setYy] = useState('');
  const [cvv, setCvv] = useState('');
  const [inst, setInst] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(order.card_error ?? null);
  const [pending, setPending] = useState(false);
  const amount = order.amount_cents;
  const max = Math.max(1, Math.min(12, maxInst));
  const opts = Array.from({ length: max }, (_, i) => i + 1);
  const each = (n: number) => Math.floor(amount / n);
  const numFmt = (v: string) => v.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr(null);
    if (name.trim().split(/\s+/).length < 2) { setErr('Informe o nome como está impresso no cartão.'); return; }
    if (!cpfOk(doc) && !cnpjOk(doc)) { setErr('CPF ou CNPJ do dono do cartão inválido.'); return; }
    if (num.replace(/\D/g, '').length < 13) { setErr('Número do cartão incompleto.'); return; }
    if (!/^\d{1,2}$/.test(mm) || +mm < 1 || +mm > 12) { setErr('Mês de validade inválido.'); return; }
    if (!/^\d{2}$|^\d{4}$/.test(yy)) { setErr('Ano de validade inválido.'); return; }
    if (!/^\d{3,4}$/.test(cvv)) { setErr('CVV inválido.'); return; }
    setBusy(true);
    const cap = await captcha.get();
    const r = await callSite<{ paid: boolean; pending?: boolean }>({
      action: 'card_charge', site: slug, code: order.code, ...(cpf.length === 11 ? { cpf } : { tok }), installments: inst, captcha: cap,
      card: { holder_name: name, holder_cpf: doc.replace(/\D/g, ''), number: num.replace(/\D/g, ''), exp_month: mm, exp_year: yy, ccv: cvv },
    });
    setCvv('');
    captcha.reset();
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    if (r.paid) { setNum(''); setName(''); onDone(true); return; }
    setPending(true); onDone(false);
  };
  return (
    <form onSubmit={(e) => void submit(e)} autoComplete="on" className="rounded-[1.5rem] border-2 border-dashed border-[#1b5fc8]/40 bg-[#1b5fc8]/5 px-4 py-4 sm:px-5">
      <p className="flex items-center justify-center gap-2 text-center text-[11px] font-bold uppercase tracking-[0.12em] text-[#12243d]/60"><CreditCard className="h-4 w-4 text-[#1b5fc8]" />Realizar pagamento com cartão, sem sair do site</p>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5">
        <label className="col-span-2 flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70 sm:col-span-1">Nome impresso no cartão
          <input className={ccInput} autoComplete="cc-name" value={name} onChange={(e) => setName(e.target.value.toUpperCase().slice(0, 60))} /></label>
        <label className="col-span-2 flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70 sm:col-span-1">CPF ou CNPJ do cartão
          <input className={ccInput} inputMode="numeric" maxLength={18} value={doc} onChange={(e) => setDoc(maskDoc(e.target.value))} /></label>
        <label className="col-span-2 flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70 sm:col-span-1">Parcelas
          <select className={`${ccInput} cursor-pointer`} value={inst} onChange={(e) => setInst(Number(e.target.value))}>
            {opts.map((n) => <option key={n} value={n}>{n} x {brl(each(n))}</option>)}
          </select></label>
        <label className="col-span-2 flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70 sm:col-span-1">Número do cartão
          <input className={ccInput} inputMode="numeric" autoComplete="cc-number" placeholder="0000 0000 0000 0000" value={num} onChange={(e) => setNum(numFmt(e.target.value))} /></label>
        <div className="col-span-2 grid grid-cols-3 gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70">Mês
            <input className={`${ccInput} text-center`} inputMode="numeric" autoComplete="cc-exp-month" placeholder="MM" value={mm} onChange={(e) => setMm(e.target.value.replace(/\D/g, '').slice(0, 2))} /></label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70">Ano
            <input className={`${ccInput} text-center`} inputMode="numeric" autoComplete="cc-exp-year" placeholder="AA" value={yy} onChange={(e) => setYy(e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[#12243d]/70">CVV
            <input className={`${ccInput} text-center`} inputMode="numeric" autoComplete="cc-csc" placeholder="000" value={cvv} onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
        </div>
      </div>
      {err && <p role="alert" className="mt-3 rounded-[1rem] bg-[#ef5b35]/10 px-4 py-2.5 text-center text-sm font-semibold text-[#b53a1d]">{err}</p>}
      {pending && <p className="mt-3 rounded-[1rem] bg-[#f6c60e]/15 px-4 py-2.5 text-center text-sm font-semibold text-[#0a2350]">Pagamento em análise pelo processador. A confirmação aparece aqui sozinha.</p>}
      {captcha.node && <div className="mt-3">{captcha.node}</div>}
      <button type="submit" disabled={busy || pending} className="mt-3.5 flex w-full items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-4 py-3.5 font-display text-sm font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] disabled:opacity-60">
        {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Processando…</> : <><Lock className="h-4 w-4" />A pagar {brl(amount)}</>}
      </button>
      <p className="mt-2.5 text-center text-[11px] leading-relaxed text-[#12243d]/55">Os dados do cartão são enviados com segurança ao processador de pagamento ({order.card_provider === 'getnet_api' ? 'Getnet' : 'Asaas'}) e não ficam guardados no site do parque.</p>
    </form>
  );
}

// Compra aprovada (03/12/2026, tela 6 do Gabriel): o que fazer agora, numerado e com ícone.
function NextSteps({ paid }: { paid: boolean }) {
  if (paid) {
    const items: Array<[ReactNode, string]> = [
      [<Users key="u" className="h-5 w-5" />, 'Complete o cadastro da sua família no Portal do Associado'],
      [<FileText key="f" className="h-5 w-5" />, 'Confira os dados e envie os documentos pedidos'],
      [<ScanFace key="s" className="h-5 w-5" />, 'Mande a foto do rosto e aguarde a liberação do reconhecimento facial'],
      [<WhatsIcon key="w" className="h-5 w-5" />, 'Receba as novidades por WhatsApp e e-mail'],
    ];
    return (
      <div className="border-t border-[#d3e2f0] pt-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#1b5fc8]">Próximos passos</p>
        <ol className="mt-3 flex flex-col">
          {items.map(([icon, t], i) => (
            <li key={t} className="relative flex items-center gap-3 py-2">
              {i < items.length - 1 && <span aria-hidden="true" className="absolute left-[15px] top-[38px] h-[calc(100%-26px)] border-l-2 border-dotted border-[#1b9bb8]/50" />}
              <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#1b9bb8] font-display text-sm font-bold text-white">{i + 1}</span>
              <span className="text-[#1b5fc8]">{icon}</span>
              <span className="text-sm text-[#0a2350]">{t}</span>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  const steps: Array<[string, boolean]> = [['Contrato e termos aceitos, com data e hora registradas.', true], ['Pagamento confirmado.', paid], ['Liberação do acesso e boas-vindas por e-mail.', paid]];
  return (
    <div className="border-t border-[#d3e2f0] pt-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#1b5fc8]">Próximos passos</p>
      <ol className="mt-2.5 flex flex-col gap-2 text-sm text-[#12243d]/75">
        {steps.map(([t, ok], i) => (
          <li key={t} className="flex items-center gap-2.5">
            {ok ? <CircleCheck className="h-5 w-5 shrink-0 text-[#43a83c]" /> : <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[#d3e2f0] text-[10px] font-bold text-[#12243d]/55">{i + 1}</span>}
            <span className={ok ? 'text-[#0a2350]' : ''}>{t}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function AllSetModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#0a2350]/45 p-4" role="dialog" aria-modal="true" aria-labelledby="tudo-certo">
      <div className="w-full max-w-md rounded-[1.5rem] bg-white px-6 py-7 text-center shadow-2xl">
        <span className="mx-auto grid h-20 w-20 place-items-center rounded-full border-4 border-[#43a83c]/25"><Check className="h-10 w-10 text-[#43a83c]" strokeWidth={2.5} /></span>
        <h2 id="tudo-certo" className="mt-4 font-display text-2xl font-bold text-[#0a2350]">Tudo certo!</h2>
        <p className="mt-3 text-sm leading-relaxed text-[#12243d]/80">Enviamos os <b>dados de acesso ao Portal do Associado</b> para o <b>e-mail cadastrado</b>.</p>
        <p className="mt-3 text-sm leading-relaxed text-[#12243d]/80"><b>Importante:</b> caso não encontre o e-mail na caixa de entrada, verifique também as pastas de <b>Spam</b> ou <b>Lixo Eletrônico</b>.</p>
        <button type="button" autoFocus onClick={onClose} className="mt-5 rounded-lg bg-[#1b5fc8] px-6 py-2.5 text-sm font-bold text-white">OK</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- minhas compras ("Entrar")
export function MinhasComprasPage({ base, slug, captchaKey }: { base: string; slug: string; captchaKey?: string | null }) {
  const captcha = useCaptcha(captchaKey);
  const nav = useNavigate();
  const [cpf, setCpf] = useState('');
  const [email, setEmail] = useState('');
  const [rows, setRows] = useState<SiteOrder[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const cap = await captcha.get();
    const r = await callSite<{ orders: SiteOrder[] }>({ action: 'my_orders', site: slug, cpf, email, captcha: cap });
    captcha.reset();
    setBusy(false);
    if (r.ok) setRows(r.orders); else setErr(r.error);
  };
  return (
    <CheckoutShell wide>
      <Card>
        <h1 className="font-display text-2xl font-bold text-[#0a2350]">Minhas compras</h1>
        <p className="mt-1.5 text-sm text-[#12243d]/65">Informe o CPF do titular e o e-mail usado na compra.</p>
        <form onSubmit={submit} className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field id="mc-cpf" label="CPF" required><input id="mc-cpf" className={inputCls} inputMode="numeric" value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} /></Field>
          <Field id="mc-email" label="E-mail" required><input id="mc-email" type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {captcha.node && <div className="sm:col-span-2">{captcha.node}</div>}
          <button type="submit" disabled={busy} className={`sm:col-span-2 ${btnYellow}`}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Buscar'}</button>
        </form>
        {err && <p role="alert" className="mt-4 rounded-[1rem] bg-[#ef5b35]/10 px-4 py-3 text-sm font-semibold text-[#b53a1d]">{err}</p>}
        {rows && (rows.length ? (
          <ul className="mt-6 divide-y divide-[#d3e2f0] rounded-[1.5rem] border border-[#d3e2f0]">
            {rows.map((o) => (
              <li key={o.code}>
                <button type="button" onClick={() => { rememberOrder(o.code, cpf.replace(/\D/g, '')); nav(`${base}/pedido/${o.code}`); }} className="flex w-full flex-wrap items-center gap-3 px-5 py-4 text-left hover:bg-[#e7f1fa]">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-[#0a2350]">{o.plan_name} · {o.people} {o.people === 1 ? 'pessoa' : 'pessoas'}</p>
                    <p className="text-xs text-[#12243d]/55">Pedido {o.code} · {new Date(o.created_at).toLocaleDateString('pt-BR')}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${ORDER_STATUS[o.status].cls}`}>{ORDER_STATUS[o.status].label}</span>
                  <span className="text-sm font-bold tabular-nums text-[#0a2350]">{brl(o.amount_cents)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-6 rounded-[1.5rem] bg-[#e7f1fa] p-5 text-center text-sm">Nenhuma compra encontrada com esses dados.</p>)}
      </Card>
    </CheckoutShell>
  );
}

// ---------------------------------------------------------------- volta da Getnet
export function RetornoPage({ base }: { base: string }) {
  const code = lastOrder();
  const framed = typeof window !== 'undefined' && window.self !== window.top;
  useEffect(() => {
    if (framed) { try { window.parent.postMessage({ type: 'amai-getnet-retorno' }, window.location.origin); } catch { /* */ } }
  }, [framed]);
  if (framed) return <div className="grid h-40 place-items-center text-sm text-[#12243d]/60"><Loader2 className="mb-2 h-6 w-6 animate-spin text-[#1b5fc8]" />Conferindo o pagamento…</div>;
  if (code) return <Navigate to={`${base}/pedido/${code}`} replace />;
  return (
    <CheckoutShell>
      <Card className="text-center">
        <h1 className="font-display text-2xl font-bold text-[#0a2350]">Pagamento</h1>
        <p className="mt-2 text-sm text-[#12243d]/65">Se o pagamento foi aprovado, o pedido aparece como pago em alguns instantes.</p>
        <Link to={`${base}/minhas-compras`} className={`mt-6 ${btnYellow}`}>Ver minhas compras</Link>
      </Card>
    </CheckoutShell>
  );
}
