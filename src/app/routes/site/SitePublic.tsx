// Site institucional + motor de vendas dos passaportes — /site/:slug/*
// Estrutura no modelo de amaipark.com/amai-prime (03/12/2026): barra com Central de Atendimento / Entrar / Comprar agora, capa com foto e
// camada turquesa, etiquetas, nome do passaporte e chips, aviso laranja, simulador "Quantas pessoas" + Pix (com desconto) ou cartão (Getnet,
// em até Nx), compra em 3 passos (Escolha o plano → Seus dados → Confira e pague), rodapé azul-marinho. Identidade AMAI (manual): Azul Royal #0057D6, Aqua #00C6E6, Amarelo Sol #FFC700,
// Turquesa #00B9A6, Vermelho Coral #FF3B30; texto azul-marinho #0B1F4B. Títulos Fredoka, corpo Nunito. Cores fixas (não seguem o tema).
// Textos, fotos, atrações e dúvidas vêm de Parque → Site (site_settings); planos e preços da vitrine do CRM.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Copy, CreditCard, Facebook, Instagram, Loader2, Lock, Mail, MapPin,
  Menu, MessageCircle, Plus, QrCode, ShieldCheck, Trash2, TriangleAlert, UserRound, X, Youtube,
} from 'lucide-react';
import { lookupCep } from '@/lib/cnpj-lookup';
import {
  brl, callSite, lastOrder, maskCep, maskCpf, maskDate, maskPhone, ORDER_STATUS, PARK_PHOTOS, photo, pixPrice, rememberedCpf, rememberOrder, termLabel, UFS,
  type SiteData, type SiteOrder, type SitePlan,
} from './siteApi';

const TAGLINE = 'Aqui é lugar de estar junto.';
const display = { fontFamily: '"Fredoka", "Nunito", system-ui, sans-serif' } as const;
// título grande amarelo com contorno branco (estilo dos sites de parque)
const bigTitle = { ...display, color: '#FFC700', WebkitTextStroke: '6px #FFFFFF', paintOrder: 'stroke fill', textShadow: '0 6px 18px rgba(0,30,90,0.35)' } as const;
const btnSun = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#FFC700] px-7 text-[15px] font-extrabold uppercase tracking-wide text-[#0B1F4B] shadow-[0_6px_16px_rgba(255,199,0,0.35)] transition hover:bg-[#FFB800] disabled:opacity-60';
const btnRoyal = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#0057D6] px-7 text-[15px] font-bold text-white shadow-[0_6px_16px_rgba(0,87,214,0.3)] transition hover:bg-[#0047B0] disabled:opacity-60';
const input = 'h-14 w-full rounded-xl border-[3px] border-[#0B3FA8] bg-white px-4 text-[17px] text-[#0B1F4B] outline-none transition placeholder:text-[#8A97AE] focus:border-[#0057D6] focus:ring-4 focus:ring-[#00C6E6]/30';
const wa = (n: string | null | undefined, text?: string) => (n ? `https://wa.me/${n.startsWith('55') ? n : '55' + n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null);

function useFonts() {
  useEffect(() => {
    const id = 'amai-site-fonts';
    if (document.getElementById(id)) return;
    const l = document.createElement('link');
    l.id = id; l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@400;600;700;800&display=swap';
    document.head.appendChild(l);
  }, []);
}

// ============================================================================ raiz
export default function SitePublic() {
  useFonts();
  const { slug = '' } = useParams();
  const [data, setData] = useState<SiteData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    void callSite<SiteData>({ action: 'site', site: slug }).then((r) => (r.ok ? setData(r) : setErr(r.error)));
  };
  useEffect(load, [slug]);
  useEffect(() => { if (data) document.title = `${data.org.name} — Parque aquático`; }, [data]);
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) { window.setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }), 60); return; }
    window.scrollTo(0, 0);
  }, [pathname, hash, !!data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) {
    return (
      <Shell>
        <div className="mx-auto max-w-md px-4 py-24 text-center">
          <p className="text-lg font-bold">{err}</p>
          <button type="button" onClick={load} className={`${btnRoyal} mt-6`}>Tentar de novo</button>
        </div>
      </Shell>
    );
  }
  if (!data) return <Shell><div className="grid min-h-[70vh] place-items-center"><Loader2 className="h-9 w-9 animate-spin text-[#0057D6]" /></div></Shell>;
  const base = `/site/${slug}`;
  return (
    <Shell>
      <Routes>
        <Route index element={<><Header base={base} data={data} /><Home base={base} data={data} /></>} />
        <Route path="comprar" element={<><Header base={base} data={data} /><Checkout base={base} slug={slug} data={data} /></>} />
        <Route path="comprar/:planId" element={<><Header base={base} data={data} /><Checkout base={base} slug={slug} data={data} /></>} />
        <Route path="pedido/:code" element={<><Header base={base} data={data} /><OrderPage base={base} slug={slug} data={data} /></>} />
        <Route path="retorno" element={<><Header base={base} data={data} /><Retorno base={base} /></>} />
        <Route path="minhas-compras" element={<><Header base={base} data={data} /><MyOrders base={base} slug={slug} /></>} />
        <Route path="*" element={<Navigate to={base} replace />} />
      </Routes>
      <Social data={data} />
      <Footer base={base} data={data} />
      {wa(data.site.sales_whatsapp) && (
        <a href={wa(data.site.sales_whatsapp)!} target="_blank" rel="noreferrer" aria-label="Falar no WhatsApp"
          className="fixed bottom-5 right-5 z-40 grid h-14 w-14 place-items-center rounded-full bg-[#25D366] text-white shadow-[0_8px_24px_rgba(0,0,0,0.25)] transition hover:scale-105">
          <MessageCircle className="h-7 w-7" />
        </a>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh overflow-x-hidden bg-white text-[#0B1F4B] antialiased" style={{ fontFamily: '"Nunito", system-ui, sans-serif', colorScheme: 'light' }}>
      {children}
    </div>
  );
}

function Wave({ className, color }: { className?: string; color: string }) {
  return (
    <svg className={className} viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden>
      <path d="M0 120 V70 C 240 10 480 10 720 55 S 1200 110 1440 40 V120 Z" fill={color} />
    </svg>
  );
}

// ============================================================================ topo (modelo amaipark.com/amai-prime)
function Header({ base, data }: { base: string; data: SiteData }) {
  const [open, setOpen] = useState(false);
  const s = data.site;
  const central = wa(s.sales_whatsapp, 'Olá! Preciso de atendimento.');
  const menu = [
    { href: base, label: 'Início' },
    { href: `${base}#simulador`, label: 'Passaportes' },
    { href: `${base}#atracoes`, label: 'Atrações' },
    ...(s.faq?.length ? [{ href: `${base}#duvidas`, label: 'Dúvidas' }] : []),
  ];
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B2A6E]/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:h-[72px] sm:px-6">
        <Link to={base} aria-label="Início" className="shrink-0 rounded-xl bg-white px-2 py-1"><img src="/site/logo.png" alt={data.org.name} className="h-9 w-auto sm:h-10" /></Link>
        <nav className="ml-6 hidden items-center gap-6 text-[14px] font-bold text-white/90 lg:flex">
          {menu.map((l) => <Link key={l.label} to={l.href} className="hover:text-[#FFC700]">{l.label}</Link>)}
        </nav>
        <div className="ml-auto hidden items-center gap-5 text-[14px] font-bold text-white md:flex">
          {central && <a href={central} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 hover:text-[#FFC700]"><MessageCircle className="h-4 w-4" /> Central de Atendimento</a>}
          <Link to={`${base}/minhas-compras`} className="flex items-center gap-1.5 hover:text-[#FFC700]"><UserRound className="h-4 w-4" /> Entrar</Link>
          <Link to={`${base}#simulador`} className="rounded-full bg-[#FFC700] px-5 py-2.5 font-extrabold uppercase text-[#0B1F4B] shadow-[0_4px_14px_rgba(255,199,0,0.35)] hover:bg-[#FFB800]">Comprar agora</Link>
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Menu" className="ml-auto grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white md:hidden">
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>
      {open && (
        <nav className="border-t border-white/10 bg-white p-3 shadow-xl md:hidden">
          {menu.map((l) => <Link key={l.label} to={l.href} onClick={() => setOpen(false)} className="block rounded-xl px-3 py-3 text-[15px] font-extrabold uppercase text-[#0B1F4B] hover:bg-[#EAF4FF]">{l.label}</Link>)}
          <Link to={`${base}/minhas-compras`} onClick={() => setOpen(false)} className="block rounded-xl px-3 py-3 text-[15px] font-bold text-[#0057D6]">Entrar (minhas compras)</Link>
          {central && <a href={central} target="_blank" rel="noreferrer" className="block rounded-xl px-3 py-3 text-[15px] font-bold text-[#0057D6]">Central de Atendimento</a>}
          <Link to={`${base}#simulador`} onClick={() => setOpen(false)} className={`${btnSun} mt-2 w-full`}>Comprar agora</Link>
        </nav>
      )}
    </header>
  );
}

// faixa azul com título grande (topo das páginas internas)
function PageBand({ title }: { title: string }) {
  return (
    <section className="relative bg-[#0057D6] pb-24 pt-14 text-center sm:pt-16">
      <h1 style={bigTitle} className="px-4 text-[36px] font-bold uppercase leading-none tracking-wide sm:text-[56px]">{title}</h1>
      <svg className="absolute inset-x-0 bottom-0 h-20 w-full sm:h-28" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden>
        <path d="M0 120 V95 C 300 60 520 70 760 92 S 1180 120 1440 80 V120 Z" fill="#FFC700" opacity="0.95" />
        <path d="M0 120 V104 C 300 72 520 82 760 102 S 1180 126 1440 92 V120 Z" fill="#FFFFFF" />
      </svg>
    </section>
  );
}

// ============================================================================ pagamento (Pix / cartão)
type Method = 'pix' | 'card';
function payInfo(data: SiteData) {
  const p = data.payments ?? { pix: data.can_buy, card: false, card_max_installments: 1, pix_discount_pct: 0 };
  return { pix: p.pix, card: p.card, maxInst: Math.max(1, p.card_max_installments || 1), pct: p.pix_discount_pct || 0 };
}
const peopleLabel = (n: number) => (n === 1 ? 'Só você' : `Você + ${n - 1}`);

// Simulador "Quantas pessoas" + forma de pagamento (usado no início e no passo 1 da compra)
function Simulator({ data, planId, setPlanId, people, setPeople, method, setMethod }: {
  data: SiteData; planId: string | null; setPlanId: (id: string) => void; people: number; setPeople: (n: number) => void; method: Method; setMethod: (m: Method) => void;
}) {
  const plan = data.plans.find((p) => p.id === planId) ?? null;
  const price = plan?.prices.find((x) => x.people === people) ?? null;
  const pay = payInfo(data);
  return (
    <div className="rounded-[28px] bg-[#0B2A6E] p-5 text-white shadow-[0_18px_40px_rgba(0,30,90,0.25)] sm:p-8">
      {data.plans.length > 1 && (
        <div className="mb-6">
          <p className="text-[13px] font-extrabold uppercase tracking-wide text-[#00C6E6]">Passaporte</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {data.plans.map((p) => (
              <button key={p.id} type="button" aria-pressed={p.id === planId} onClick={() => setPlanId(p.id)}
                className={`rounded-full px-4 py-2 text-[14px] font-extrabold uppercase transition ${p.id === planId ? 'bg-[#FFC700] text-[#0B1F4B]' : 'bg-white/10 text-white hover:bg-white/20'}`}>{p.name}</button>
            ))}
          </div>
        </div>
      )}
      <p style={display} className="text-[26px] font-bold uppercase leading-tight sm:text-[32px]">Quantas pessoas?</p>
      <p className="mt-1 text-[15px] text-white/80">
        Conte você (titular) e quem vai usar o passaporte com você.
        {plan?.child_free_age != null && <> Crianças com menos de {plan.child_free_age} anos não pagam e não entram na conta.</>}
      </p>
      {!plan ? (
        <p className="mt-5 rounded-2xl bg-white/10 p-4 text-[15px]">Nenhum passaporte à venda no momento.</p>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {plan.prices.map((x) => {
            const on = x.people === people;
            return (
              <button key={x.id} type="button" aria-pressed={on} onClick={() => setPeople(x.people)}
                className={`relative rounded-2xl px-4 py-4 text-left transition ${on ? 'bg-white text-[#0B1F4B] ring-4 ring-[#FFC700]' : 'bg-white/10 text-white hover:bg-white/15'}`}>
                {on && <span className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-[#FFC700] text-[#0B1F4B]"><Check className="h-4 w-4" /></span>}
                <span className="block text-[16px] font-extrabold uppercase">{peopleLabel(x.people)}</span>
                <span className={`block text-[13px] font-bold ${on ? 'text-[#5A6A8C]' : 'text-white/70'}`}>{x.people} {x.people === 1 ? 'pessoa' : 'pessoas'}{x.lote ? ` · ${x.lote}º lote` : ''}</span>
                <span style={display} className="mt-2 block text-[22px] font-bold">{brl(x.price_cents)}</span>
              </button>
            );
          })}
        </div>
      )}
      {plan && price && (pay.pix || pay.card) && (
        <>
          <p className="mt-7 text-[13px] font-extrabold uppercase tracking-wide text-[#00C6E6]">Como você quer pagar?</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {pay.pix && (
              <button type="button" aria-pressed={method === 'pix'} onClick={() => setMethod('pix')}
                className={`rounded-2xl px-5 py-4 text-left transition ${method === 'pix' ? 'bg-white text-[#0B1F4B] ring-4 ring-[#FFC700]' : 'bg-white/10 hover:bg-white/15'}`}>
                <span className="flex items-center gap-2 text-[16px] font-extrabold uppercase"><QrCode className="h-5 w-5 text-[#00B9A6]" /> Pix à vista{pay.pct > 0 && <span className="rounded-full bg-[#00B9A6] px-2 py-0.5 text-[11px] text-white">{String(pay.pct).replace('.', ',')}% off</span>}</span>
                <span style={display} className="mt-1 block text-[24px] font-bold">{brl(pixPrice(price.price_cents, pay.pct))}</span>
                {pay.pct > 0 && <span className={`block text-[13px] font-bold line-through ${method === 'pix' ? 'text-[#8A97AE]' : 'text-white/60'}`}>{brl(price.price_cents)}</span>}
                <span className={`block text-[13px] ${method === 'pix' ? 'text-[#5A6A8C]' : 'text-white/70'}`}>Confirmação automática</span>
              </button>
            )}
            {pay.card && (
              <button type="button" aria-pressed={method === 'card'} onClick={() => setMethod('card')}
                className={`rounded-2xl px-5 py-4 text-left transition ${method === 'card' ? 'bg-white text-[#0B1F4B] ring-4 ring-[#FFC700]' : 'bg-white/10 hover:bg-white/15'}`}>
                <span className="flex items-center gap-2 text-[16px] font-extrabold uppercase"><CreditCard className="h-5 w-5 text-[#0057D6]" /> Cartão de crédito</span>
                <span style={display} className="mt-1 block text-[24px] font-bold">{pay.maxInst > 1 ? `${pay.maxInst}x de ${brl(Math.ceil(price.price_cents / pay.maxInst))}` : brl(price.price_cents)}</span>
                <span className={`block text-[13px] ${method === 'card' ? 'text-[#5A6A8C]' : 'text-white/70'}`}>{pay.maxInst > 1 ? `sem juros · total ${brl(price.price_cents)}` : 'à vista'}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================ início (amai-prime)
function useBuyState(data: SiteData, initialPlan?: string | null) {
  const pay = payInfo(data);
  const [planId, setPlanIdRaw] = useState<string | null>(initialPlan ?? data.plans[0]?.id ?? null);
  const plan = data.plans.find((p) => p.id === planId) ?? null;
  const [people, setPeople] = useState<number>(plan?.prices[0]?.people ?? 1);
  const [method, setMethod] = useState<Method>(pay.pix ? 'pix' : 'card');
  const setPlanId = (id: string) => {
    setPlanIdRaw(id);
    const np = data.plans.find((p) => p.id === id);
    if (np && !np.prices.some((x) => x.people === people)) setPeople(np.prices[0]?.people ?? 1);
  };
  return { planId, setPlanId, plan, people, setPeople, method, setMethod };
}

function Home({ base, data }: { base: string; data: SiteData }) {
  const s = data.site;
  const nav = useNavigate();
  const buy = useBuyState(data);
  const featured = buy.plan ?? data.plans[0] ?? null;
  const heroImg = s.hero_images?.[0] || photo('complexo-toboaguas');
  const attractions = s.attractions?.length
    ? s.attractions.map((a, i) => ({ ...a, image: a.image || photo(PARK_PHOTOS[i % PARK_PHOTOS.length].key, true) }))
    : PARK_PHOTOS.map((p) => ({ title: p.title, text: undefined as string | undefined, image: photo(p.key, true) }));
  const term = featured ? termLabel(featured) : null;
  const lote = featured?.prices.find((x) => x.lote)?.lote ?? null;
  const chips = featured ? [
    term,
    featured.paying_people_max != null ? `Até ${featured.paying_people_max} pessoas` : null,
    featured.child_free_age != null ? `Crianças até ${featured.child_free_age - 1} anos grátis` : null,
  ].filter(Boolean) as string[] : [];
  const go = () => {
    if (!buy.plan) return;
    nav(`${base}/comprar/${buy.plan.id}?p=${buy.people}&m=${buy.method}`);
  };
  return (
    <main>
      {/* herói: foto do parque com camada turquesa, etiquetas, nome do passaporte e chamada */}
      <section className="relative isolate overflow-hidden pb-28 pt-14 sm:pb-36 sm:pt-20">
        <img src={heroImg} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-br from-[#006E80]/90 via-[#00B9A6]/70 to-[#0057D6]/75" />
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-[1.25fr_1fr]">
          <div className="text-white">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full bg-[#FFC700] px-3 py-1 text-[12px] font-extrabold uppercase text-[#0B1F4B]">{data.can_buy ? 'Vendas abertas' : 'Em breve'}</span>
              {lote && <span className="rounded-full bg-[#FF3B30] px-3 py-1 text-[12px] font-extrabold uppercase text-white">{lote}º lote</span>}
            </div>
            <h1 style={bigTitle} className="mt-5 text-[44px] font-bold uppercase leading-[0.92] sm:text-[76px]">{featured?.name || s.hero_title || TAGLINE}</h1>
            <p className="mt-4 max-w-xl text-[18px] font-semibold drop-shadow">{s.hero_subtitle || featured?.summary || TAGLINE}</p>
            {chips.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {chips.map((c) => <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-4 py-2 text-[14px] font-extrabold text-[#0B1F4B]"><Check className="h-4 w-4 text-[#00B9A6]" />{c}</span>)}
              </div>
            )}
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={`${base}#simulador`} className={btnSun}>Quero o meu <ArrowRight className="h-4 w-4" /></Link>
              {wa(s.sales_whatsapp) && <a href={wa(s.sales_whatsapp, 'Quero saber mais sobre o passaporte')!} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-full border-2 border-white px-6 text-[15px] font-bold text-white hover:bg-white/10"><MessageCircle className="h-5 w-5" /> Tirar dúvidas</a>}
            </div>
          </div>
          <div className="relative mx-auto w-full max-w-sm">
            <img src="/site/cartao/frente.jpg" alt={`Passaporte ${featured?.name ?? ''}`} className="w-full rotate-[-4deg] rounded-[22px] shadow-[0_24px_50px_rgba(0,20,60,0.45)]" />
            {term && (
              <div className="absolute -bottom-6 -left-4 rounded-2xl bg-[#FFC700] px-5 py-3 text-[#0B1F4B] shadow-lg">
                <p style={display} className="text-[22px] font-bold uppercase leading-none">{term}</p>
              </div>
            )}
          </div>
        </div>
        <Wave className="absolute inset-x-0 bottom-0 h-20 w-full sm:h-28" color="#FFFFFF" />
      </section>

      {s.notice && (
        <div className="mx-auto -mt-4 max-w-4xl px-4">
          <p className="flex items-start gap-3 rounded-2xl bg-[#FF7A00] px-5 py-4 text-[16px] font-extrabold text-white shadow-[0_10px_24px_rgba(255,122,0,0.3)]">
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" />{s.notice}
          </p>
        </div>
      )}

      {/* simulador */}
      <section id="simulador" className="scroll-mt-24 py-14 sm:py-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <SectionHead title="Monte seu passaporte" sub="Escolha quantas pessoas e a forma de pagamento. Você confere tudo antes de pagar." />
          <div className="mt-8">
            {!data.can_buy ? (
              <div className="rounded-[28px] bg-[#F2F8FF] p-8 text-center">
                <p style={display} className="text-[26px] font-bold">Vendas pelo site em breve</p>
                <p className="mt-2 text-[16px] text-[#33436A]">Por enquanto, a compra é feita com a nossa Central de Vendas.</p>
                {wa(s.sales_whatsapp) && <a href={wa(s.sales_whatsapp, 'Quero comprar um passaporte')!} className={`${btnSun} mt-6`}><MessageCircle className="h-5 w-5" /> Central de Vendas</a>}
              </div>
            ) : (
              <>
                <Simulator data={data} {...buy} />
                <div className="mt-6 flex justify-center">
                  <button type="button" onClick={go} disabled={!buy.plan} className={`${btnSun} min-h-14 px-10 text-[17px]`}>Continuar para meus dados <ArrowRight className="h-5 w-5" /></button>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {s.about && (
        <section id="sobre" className="scroll-mt-24 bg-[#F2F8FF] py-16 sm:py-20">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 md:grid-cols-2 md:items-center">
            <div>
              <SectionHead title="Sobre o parque" />
              <p className="mt-4 whitespace-pre-line text-[17px] leading-relaxed text-[#33436A]">{s.about}</p>
            </div>
            <img src={s.hero_images?.[1] || photo('fortaleza')} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-[28px] object-cover shadow-xl" />
          </div>
        </section>
      )}

      <Attractions items={attractions} />

      {data.plans.length > 1 && (
        <section id="passaportes" className="scroll-mt-24 bg-[#F2F8FF] py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHead title="Passaportes" sub="Garanta o seu e venha viver o parque com quem você ama." />
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {data.plans.map((p, i) => <PlanCard key={p.id} plan={p} base={base} img={s.hero_images?.[2] || photo(['funil', 'multipista', 'bubuia'][i % 3], true)} />)}
            </div>
          </div>
        </section>
      )}

      <section id="como-comprar" className="scroll-mt-24 py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <SectionHead title="Como comprar" />
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              ['Escolha o plano', 'Quantas pessoas vão usar e se você paga no Pix ou no cartão.'],
              ['Seus dados', 'Nome, CPF, contato e endereço do titular. Dependentes podem ser informados depois.'],
              ['Confira e pague', 'Leia o contrato, confira o valor e pague. Depois, nossa equipe confere os documentos e libera o acesso.'],
            ].map(([t, d], i) => (
              <li key={t} className="rounded-[24px] bg-[#F2F8FF] p-6">
                <span style={display} className="grid h-12 w-12 place-items-center rounded-full bg-[#0057D6] text-[22px] font-bold text-white">{i + 1}</span>
                <p style={display} className="mt-4 text-[22px] font-bold">{t}</p>
                <p className="mt-1 text-[15px] text-[#33436A]">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {s.faq?.length > 0 && (
        <section id="duvidas" className="scroll-mt-24 bg-[#F2F8FF] py-16 sm:py-20">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <SectionHead title="Dúvidas frequentes" />
            <div className="mt-8 space-y-3">
              {s.faq.map((f, i) => (
                <details key={i} className="group rounded-2xl border-2 border-[#DCE8FA] bg-white px-5 py-4 open:border-[#0057D6]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-extrabold">
                    {f.q}<ChevronDown className="h-5 w-5 shrink-0 text-[#0057D6] transition group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 whitespace-pre-line text-[16px] leading-relaxed text-[#33436A]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

function SectionHead({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h2 style={display} className="text-[34px] font-bold uppercase leading-none text-[#0057D6] sm:text-[46px]">{title}</h2>
      <span className="mt-3 block h-1.5 w-20 rounded-full bg-[#FFC700]" />
      {sub && <p className="mt-3 max-w-xl text-[17px] text-[#33436A]">{sub}</p>}
    </div>
  );
}

function PlanCard({ plan, base, img }: { plan: SitePlan; base: string; img: string }) {
  const min = plan.prices.length ? Math.min(...plan.prices.map((p) => p.price_cents)) : null;
  const term = termLabel(plan);
  return (
    <article className="flex flex-col overflow-hidden rounded-[26px] bg-white shadow-[0_10px_30px_rgba(0,40,120,0.10)]">
      <div className="relative aspect-[4/3]">
        <img src={img} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        <span className="absolute left-4 top-4 rounded-full bg-[#FFC700] px-3 py-1 text-[12px] font-extrabold uppercase text-[#0B1F4B]">À venda</span>
      </div>
      <div className="flex flex-1 flex-col p-6">
        <h3 style={display} className="text-[26px] font-bold uppercase leading-tight">{plan.name}</h3>
        {term && <p className="mt-1 text-[15px] font-extrabold text-[#0057D6]">{term}</p>}
        {plan.summary && <p className="mt-3 line-clamp-4 text-[15px] leading-relaxed text-[#33436A]">{plan.summary}</p>}
        <div className="mt-auto pt-5">
          {min != null && <p className="text-[14px] font-bold text-[#5A6A8C]">a partir de <span style={display} className="text-[30px] font-bold text-[#0B1F4B]">{brl(min)}</span></p>}
          <Link to={`${base}/comprar/${plan.id}`} className={`${btnSun} mt-4 w-full`}>Eu quero!</Link>
        </div>
      </div>
    </article>
  );
}

function Attractions({ items }: { items: Array<{ title: string; text?: string; image: string }> }) {
  const ref = useRef<HTMLDivElement>(null);
  const go = (dir: number) => {
    const el = ref.current; if (!el) return;
    el.scrollBy({ left: dir * Math.max(280, el.clientWidth * 0.8), behavior: 'smooth' });
  };
  return (
    <section id="atracoes" className="scroll-mt-24 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <SectionHead title="Atrações" sub="Diversão para todas as idades." />
          <div className="flex gap-2">
            <button type="button" aria-label="Atração anterior" onClick={() => go(-1)} className="grid h-12 w-12 place-items-center rounded-full bg-[#0057D6] text-white hover:bg-[#0047B0]"><ChevronLeft className="h-6 w-6" /></button>
            <button type="button" aria-label="Próxima atração" onClick={() => go(1)} className="grid h-12 w-12 place-items-center rounded-full bg-[#0057D6] text-white hover:bg-[#0047B0]"><ChevronRight className="h-6 w-6" /></button>
          </div>
        </div>
      </div>
      <div ref={ref} className="mx-auto mt-8 flex max-w-6xl snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-4 sm:px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((a, i) => (
          <article key={`${a.title}-${i}`} className="w-[78%] shrink-0 snap-start overflow-hidden rounded-[24px] bg-white shadow-[0_10px_30px_rgba(0,40,120,0.10)] sm:w-[300px]">
            <img src={a.image} alt={a.title} loading="lazy" className="aspect-[4/5] w-full object-cover" />
            <div className="p-5">
              <p style={display} className="text-[22px] font-bold leading-tight">{a.title}</p>
              {a.text && <p className="mt-1 text-[14px] leading-snug text-[#33436A]">{a.text}</p>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

// ============================================================================ compra em 3 passos
type Dep = { name: string; birth: string; relationship: string };
const REL_OPTS: Array<[string, string]> = [['filho', 'Filho(a)'], ['conjuge', 'Esposo(a)/companheiro(a)'], ['pai', 'Pai'], ['mae', 'Mãe'], ['sogro', 'Sogro'], ['sogra', 'Sogra'], ['outro', 'Outro']];

function Steps({ step, go }: { step: 1 | 2 | 3; go: (n: 1 | 2 | 3) => void }) {
  const items: Array<[1 | 2 | 3, string]> = [[1, 'Escolha o plano'], [2, 'Seus dados'], [3, 'Confira e pague']];
  return (
    <ol className="mx-auto flex max-w-2xl items-center justify-between gap-2">
      {items.map(([n, t], i) => (
        <li key={n} className="flex flex-1 items-center gap-2">
          <button type="button" disabled={n > step} onClick={() => go(n)} className="flex items-center gap-2 text-left disabled:cursor-default">
            <span style={display} className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-[18px] font-bold ${n <= step ? 'bg-[#0057D6] text-white' : 'bg-[#E3ECFA] text-[#8A97AE]'}`}>{n < step ? <Check className="h-5 w-5" /> : n}</span>
            <span className={`hidden text-[14px] font-extrabold uppercase sm:block ${n <= step ? 'text-[#0B3FA8]' : 'text-[#8A97AE]'}`}>{t}</span>
          </button>
          {i < 2 && <span className={`h-1 flex-1 rounded-full ${n < step ? 'bg-[#0057D6]' : 'bg-[#E3ECFA]'}`} />}
        </li>
      ))}
    </ol>
  );
}

function Checkout({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const { planId } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const pay = payInfo(data);
  const buy = useBuyState(data, planId ?? null);
  const qp = Number(sp.get('p'));
  const qm = sp.get('m');
  const [step, setStep] = useState<1 | 2 | 3>(planId && qp ? 2 : 1);
  useEffect(() => {
    if (qp && buy.plan?.prices.some((x) => x.people === qp)) buy.setPeople(qp);
    if ((qm === 'card' && pay.card) || (qm === 'pix' && pay.pix)) buy.setMethod(qm);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = buy.plan;
  const price = plan?.prices.find((p) => p.people === buy.people) ?? null;
  const total = price ? (buy.method === 'pix' ? pixPrice(price.price_cents, pay.pct) : price.price_cents) : 0;
  const [h, setH] = useState({ name: '', email: '', cpf: '', phone: '', cep: '', street: '', number: '', district: '', complement: '', city: '', uf: '' });
  const [deps, setDeps] = useState<Dep[]>([]);
  const [showDeps, setShowDeps] = useState(false);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const goStep = (n: 1 | 2 | 3) => { setStep(n); setErr(null); window.setTimeout(() => top.current?.scrollIntoView({ behavior: 'smooth' }), 30); };
  if (planId && !data.plans.some((p) => p.id === planId)) return <Navigate to={`${base}/comprar`} replace />;

  const onCep = async (v: string) => {
    const m = maskCep(v); setH((x) => ({ ...x, cep: m }));
    if (m.replace(/\D/g, '').length === 8) {
      const r = await lookupCep(m.replace(/\D/g, '')).catch(() => null);
      if (r) setH((x) => ({ ...x, city: r.city ?? x.city, uf: r.state ?? x.uf, street: x.street || (r.street ?? ''), district: x.district || (r.district ?? '') }));
    }
  };

  const toData = (e: FormEvent) => {
    e.preventDefault();
    if (h.cpf.replace(/\D/g, '').length !== 11) { setErr('Informe o CPF completo.'); return; }
    goStep(3);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan || !price) return;
    if (!accept) { setErr('Para continuar, marque que leu e aceita o contrato e as regras do passaporte.'); return; }
    setErr(null); setBusy(true);
    const toIso = (d: string) => { const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : d ? 'x' : ''; };
    const r = await callSite<{ code: string; pay_url?: string }>({
      action: 'checkout', site: slug, plan_id: plan.id, price_id: price.id, method: buy.method, accept_terms: true,
      holder: { name: h.name, cpf: h.cpf, email: h.email, phone: h.phone, cep: h.cep, street: h.street, number: h.number, district: h.district, complement: h.complement, city: h.city, uf: h.uf },
      dependents: deps.filter((d) => d.name.trim()).map((d) => ({ name: d.name, birth_date: d.birth ? toIso(d.birth) : undefined, relationship: d.relationship })),
    });
    if (!r.ok) { setBusy(false); setErr(r.error); return; }
    rememberOrder(r.code, h.cpf.replace(/\D/g, ''));
    if (r.pay_url && /^https:\/\//.test(r.pay_url)) { window.location.assign(r.pay_url); return; }
    setBusy(false);
    nav(`${base}/pedido/${r.code}`);
  };

  return (
    <main>
      <PageBand title="Compra de passaportes" />
      <div ref={top} className="scroll-mt-24 px-4 pb-16 pt-2 sm:px-6">
        {!data.can_buy ? (
          <div className="mx-auto max-w-xl text-center">
            <p style={display} className="text-[28px] font-bold">Vendas pelo site em breve</p>
            <p className="mt-2 text-[16px] text-[#33436A]">Por enquanto, a compra é feita com a nossa Central de Vendas.</p>
            {wa(data.site.sales_whatsapp) && <a href={wa(data.site.sales_whatsapp, 'Quero comprar um passaporte')!} className={`${btnSun} mt-6`}><MessageCircle className="h-5 w-5" /> Central de Vendas</a>}
          </div>
        ) : (
          <>
            <Steps step={step} go={goStep} />
            {step === 1 ? (
              <div className="mx-auto mt-8 max-w-3xl">
                <Simulator data={data} {...buy} />
                <div className="mt-6 flex justify-center"><button type="button" disabled={!plan || !price} onClick={() => goStep(2)} className={`${btnSun} min-h-14 px-10`}>Continuar para meus dados <ArrowRight className="h-5 w-5" /></button></div>
              </div>
            ) : !plan || !price ? <Navigate to={`${base}/comprar`} replace /> : step === 2 ? (
              <form onSubmit={toData} className="mx-auto mt-8 max-w-2xl">
                <Summary plan={plan} people={buy.people} method={buy.method} total={total} list={price.price_cents} maxInst={pay.maxInst} onEdit={() => goStep(1)} />
                <p style={display} className="mt-8 text-[24px] font-bold uppercase text-[#0B3FA8]">Dados do titular</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <input required aria-label="Nome completo" placeholder="Nome completo" className={`${input} sm:col-span-2`} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} autoComplete="name" />
                  <input required type="email" aria-label="E-mail" placeholder="E-mail" className={input} value={h.email} onChange={(e) => setH({ ...h, email: e.target.value })} autoComplete="email" />
                  <input required aria-label="CPF" placeholder="CPF" inputMode="numeric" className={input} value={h.cpf} onChange={(e) => setH({ ...h, cpf: maskCpf(e.target.value) })} />
                  <input required aria-label="Celular" placeholder="Celular (WhatsApp)" inputMode="tel" className={`${input} sm:col-span-2`} value={h.phone} onChange={(e) => setH({ ...h, phone: maskPhone(e.target.value) })} autoComplete="tel" />
                </div>
                <p style={display} className="mt-6 text-[20px] font-bold uppercase text-[#0B3FA8]">Endereço</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-6">
                  <input required aria-label="CEP" placeholder="CEP" inputMode="numeric" className={`${input} sm:col-span-2`} value={h.cep} onChange={(e) => void onCep(e.target.value)} autoComplete="postal-code" />
                  <input required={buy.method === 'card'} aria-label="Rua" placeholder="Rua" maxLength={60} className={`${input} sm:col-span-4`} value={h.street} onChange={(e) => setH({ ...h, street: e.target.value })} autoComplete="address-line1" />
                  <input required={buy.method === 'card'} aria-label="Número" placeholder="Número" maxLength={10} className={`${input} sm:col-span-2`} value={h.number} onChange={(e) => setH({ ...h, number: e.target.value })} />
                  <input aria-label="Bairro" placeholder="Bairro" maxLength={40} className={`${input} sm:col-span-2`} value={h.district} onChange={(e) => setH({ ...h, district: e.target.value })} />
                  <input aria-label="Complemento" placeholder="Complemento" maxLength={60} className={`${input} sm:col-span-2`} value={h.complement} onChange={(e) => setH({ ...h, complement: e.target.value })} />
                  <input required aria-label="Cidade" placeholder="Cidade" className={`${input} sm:col-span-4`} value={h.city} onChange={(e) => setH({ ...h, city: e.target.value })} autoComplete="address-level2" />
                  <select required aria-label="Estado" className={`${input} sm:col-span-2 ${h.uf ? '' : 'text-[#8A97AE]'}`} value={h.uf} onChange={(e) => setH({ ...h, uf: e.target.value })}>
                    <option value="">Estado</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>

                <div className="mt-5 rounded-2xl border-2 border-dashed border-[#BFD3F2] p-4">
                  <button type="button" onClick={() => setShowDeps((v) => !v)} className="flex w-full items-center justify-between text-left text-[16px] font-extrabold text-[#0B3FA8]">
                    Informar dependentes agora (opcional)<ChevronDown className={`h-5 w-5 transition ${showDeps ? 'rotate-180' : ''}`} />
                  </button>
                  {showDeps && (
                    <div className="mt-3 space-y-3">
                      <p className="text-[14px] text-[#5A6A8C]">Você também pode informar depois, na conferência dos documentos.</p>
                      {deps.map((d, i) => (
                        <div key={i} className="grid gap-2 rounded-xl bg-[#F2F8FF] p-3 sm:grid-cols-[1.4fr_1fr_1fr_auto]">
                          <input aria-label={`Nome do dependente ${i + 1}`} placeholder="Nome completo" className="h-12 rounded-xl border-2 border-[#BFD3F2] bg-white px-3 text-[15px]" value={d.name} onChange={(e) => setDeps(deps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                          <input aria-label={`Nascimento do dependente ${i + 1}`} placeholder="Nascimento" inputMode="numeric" className="h-12 rounded-xl border-2 border-[#BFD3F2] bg-white px-3 text-[15px]" value={d.birth} onChange={(e) => setDeps(deps.map((x, j) => (j === i ? { ...x, birth: maskDate(e.target.value) } : x)))} />
                          <select aria-label={`Parentesco do dependente ${i + 1}`} className="h-12 rounded-xl border-2 border-[#BFD3F2] bg-white px-3 text-[15px]" value={d.relationship} onChange={(e) => setDeps(deps.map((x, j) => (j === i ? { ...x, relationship: e.target.value } : x)))}>
                            {REL_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                          <button type="button" aria-label="Remover dependente" onClick={() => setDeps(deps.filter((_, j) => j !== i))} className="grid h-12 w-12 place-items-center rounded-xl border-2 border-[#BFD3F2] text-[#C62828]"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      ))}
                      {deps.length < 20 && <button type="button" onClick={() => setDeps([...deps, { name: '', birth: '', relationship: 'filho' }])} className="inline-flex items-center gap-2 text-[15px] font-bold text-[#0057D6]"><Plus className="h-4 w-4" /> Adicionar dependente</button>}
                    </div>
                  )}
                </div>
                {err && <p role="alert" className="mt-4 rounded-xl bg-[#FDE4E1] px-4 py-3 text-center text-[15px] font-bold text-[#9A2A1E]">{err}</p>}
                <div className="mt-8 flex items-center justify-between">
                  <button type="button" onClick={() => goStep(1)} className="text-[15px] font-bold text-[#0B3FA8] underline">Voltar</button>
                  <button type="submit" className={btnSun}>Continuar <ArrowRight className="h-4 w-4" /></button>
                </div>
              </form>
            ) : (
              <form onSubmit={submit} className="mx-auto mt-8 max-w-2xl">
                <Summary plan={plan} people={buy.people} method={buy.method} total={total} list={price.price_cents} maxInst={pay.maxInst} onEdit={() => goStep(1)} />
                <div className="mt-5 rounded-2xl bg-[#F2F8FF] p-5 text-[15px] leading-relaxed">
                  <p className="font-extrabold text-[#0B3FA8]">Titular</p>
                  <p>{h.name} · CPF {h.cpf}</p>
                  <p>{h.email} · {h.phone}</p>
                  <p>{[h.street, h.number, h.district, h.complement].filter(Boolean).join(', ')}{h.street ? ' — ' : ''}{h.city}/{h.uf} · CEP {h.cep}</p>
                  {deps.filter((d) => d.name.trim()).length > 0 && <p className="mt-1">Dependentes: {deps.filter((d) => d.name.trim()).map((d) => d.name).join(', ')}</p>}
                  <button type="button" onClick={() => goStep(2)} className="mt-2 text-[14px] font-bold text-[#0057D6] underline">Corrigir dados</button>
                </div>
                <label className="mt-5 flex gap-3 text-[15px] leading-snug">
                  <input type="checkbox" checked={accept} onChange={(e) => { setAccept(e.target.checked); setErr(null); }} className="mt-0.5 h-6 w-6 shrink-0 accent-[#0057D6]" />
                  <span>Li e aceito {plan.contract ? <a href={plan.contract.url} target="_blank" rel="noreferrer" className="font-bold text-[#0057D6] underline">o contrato{plan.contract.version ? ` (${plan.contract.version})` : ''}</a> : 'o contrato'} e as regras deste passaporte.</span>
                </label>
                <p className="mt-8 text-center"><span className="text-[22px] font-extrabold">Total: </span><span style={display} className="text-[44px] font-bold">{brl(total)}</span></p>
                {err && <p role="alert" className="mt-4 rounded-xl bg-[#FDE4E1] px-4 py-3 text-center text-[15px] font-bold text-[#9A2A1E]">{err}</p>}
                <div className="mt-6 flex justify-center">
                  <button type="submit" disabled={busy} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-[#1E8E3E] px-8 text-[19px] font-extrabold text-white shadow-md transition hover:bg-[#177232] disabled:opacity-60">
                    {busy && <Loader2 className="h-5 w-5 animate-spin" />}
                    {buy.method === 'card' ? <><Lock className="h-5 w-5" /> Pagar com cartão</> : <><QrCode className="h-5 w-5" /> Gerar Pix</>}
                  </button>
                </div>
                {buy.method === 'card' && <p className="mt-3 text-center text-[13px] text-[#5A6A8C]"><ShieldCheck className="mr-1 inline h-4 w-4 text-[#1E8E3E]" />Você vai para a página segura da Getnet para digitar o cartão. O número do cartão não passa pelo nosso sistema.</p>}
                {wa(data.site.sales_whatsapp) && (
                  <div className="mt-5 flex justify-center">
                    <a href={wa(data.site.sales_whatsapp, `Tenho uma dúvida sobre o ${plan.name}`)!} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#FFC700] px-6 text-[16px] font-extrabold text-[#0B1F4B]">Dúvidas? Fale com a gente <MessageCircle className="h-5 w-5" /></a>
                  </div>
                )}
              </form>
            )}
            <InfoBoxes data={data} plan={plan} />
          </>
        )}
      </div>
    </main>
  );
}

function Summary({ plan, people, method, total, list, maxInst, onEdit }: { plan: SitePlan; people: number; method: Method; total: number; list: number; maxInst: number; onEdit: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-[#0B2A6E] px-5 py-4 text-white">
      <div className="min-w-0 flex-1">
        <p className="text-[18px] font-extrabold uppercase">{plan.name}</p>
        <p className="text-[14px] font-bold text-white/80">{peopleLabel(people)} ({people} {people === 1 ? 'pessoa' : 'pessoas'}) · {method === 'pix' ? 'Pix à vista' : maxInst > 1 ? `Cartão em até ${maxInst}x sem juros` : 'Cartão'}</p>
      </div>
      <div className="text-right">
        {total < list && <p className="text-[13px] font-bold text-white/60 line-through">{brl(list)}</p>}
        <p style={display} className="text-[24px] font-bold">{brl(total)}</p>
      </div>
      <button type="button" onClick={onEdit} className="text-[14px] font-bold text-[#FFC700] underline">Alterar</button>
    </div>
  );
}

function InfoBoxes({ data, plan }: { data: SiteData; plan: SitePlan | null }) {
  const pay = payInfo(data);
  return (
    <div className="mx-auto mt-16 grid max-w-6xl gap-5 lg:grid-cols-[1.6fr_1fr]">
      <section className="rounded-[22px] border border-[#D6E4F7] bg-[#F2F8FF] p-6">
        <h3 style={display} className="text-[22px] font-bold uppercase text-[#0B3FA8]">Informações importantes</h3>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-[#33436A] marker:text-[#0057D6]">
          <li>Depois do pagamento, nossa equipe confere os dados e documentos do titular e dos dependentes. O acesso ao parque é liberado após essa conferência.</li>
          {plan?.child_free_age != null && <li>Crianças com menos de {plan.child_free_age} anos não pagam e não contam no número de pessoas.</li>}
          {plan && termLabel(plan) && <li>Vigência do {plan.name}: {termLabel(plan)!.toLowerCase()}.</li>}
          {pay.pix && <li>O Pix gerado vale até o dia seguinte. Se vencer, é só fazer um novo pedido.</li>}
          <li>Acompanhe seus pedidos em <b>Minhas compras</b> com o CPF e o e-mail usados na compra.</li>
        </ul>
      </section>
      <section className="rounded-[22px] border-t-4 border-[#FFC700] bg-[#FFF9E6] p-6">
        <h3 style={display} className="text-[22px] font-bold uppercase text-[#0B3FA8]">Formas de pagamento</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {pay.pix && <span className="inline-flex items-center gap-2 rounded-lg border border-[#D6E4F7] bg-white px-3 py-2 text-[15px] font-extrabold text-[#00897B]"><QrCode className="h-4 w-4" /> Pix{pay.pct > 0 ? ` (${String(pay.pct).replace('.', ',')}% off)` : ''}</span>}
          {pay.card && <span className="inline-flex items-center gap-2 rounded-lg border border-[#D6E4F7] bg-white px-3 py-2 text-[15px] font-extrabold text-[#0057D6]"><CreditCard className="h-4 w-4" /> Cartão{pay.maxInst > 1 ? ` até ${pay.maxInst}x` : ''}</span>}
        </div>
        <p className="mt-2 text-[14px] text-[#33436A]">Pagamento pelo site com confirmação automática.</p>
        {data.site.address && <p className="mt-4 flex gap-2 text-[14px] text-[#33436A]"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0057D6]" />{data.site.address}</p>}
      </section>
    </div>
  );
}

// ============================================================================ volta da Getnet → página do pedido
function Retorno({ base }: { base: string }) {
  const code = lastOrder();
  if (code) return <Navigate to={`${base}/pedido/${code}`} replace />;
  return (
    <main>
      <PageBand title="Pagamento" />
      <div className="mx-auto max-w-xl px-4 pb-16 text-center">
        <p className="text-[16px] text-[#33436A]">Se o pagamento foi aprovado, o pedido aparece como pago em alguns instantes.</p>
        <Link to={`${base}/minhas-compras`} className={`${btnSun} mt-6`}>Ver minhas compras</Link>
      </div>
    </main>
  );
}

// ============================================================================ pedido (Pix / cartão)
function OrderPage({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const { code = '' } = useParams();
  const [cpf, setCpf] = useState(() => rememberedCpf(code) ?? '');
  const [asked, setAsked] = useState(() => !!rememberedCpf(code));
  const [order, setOrder] = useState<SiteOrder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payErr, setPayErr] = useState<string | null>(null);
  const fetchOrder = async (poll = false) => {
    const r = await callSite<{ order: SiteOrder }>({ action: 'status', site: slug, code, cpf: cpf.replace(/\D/g, ''), poll });
    if (r.ok) { setOrder(r.order); setErr(null); rememberOrder(code, cpf.replace(/\D/g, '')); } else if (!poll) { setErr(r.error); setAsked(false); }
  };
  useEffect(() => { if (asked) void fetchOrder(); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (order?.status !== 'aguardando_pagamento') return;
    const t = window.setInterval(() => { if (!document.hidden) void fetchOrder(true); }, 5000);
    return () => window.clearInterval(t);
  }, [order?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async () => {
    try { await navigator.clipboard.writeText(order?.pix_payload ?? ''); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { /* sem permissão */ }
  };
  const payCard = async () => {
    setPaying(true); setPayErr(null);
    const r = await callSite<{ pay_url: string }>({ action: 'card_pay', site: slug, code, cpf: cpf.replace(/\D/g, '') });
    if (r.ok && /^https:\/\//.test(r.pay_url)) { window.location.assign(r.pay_url); return; }
    setPaying(false); setPayErr(r.ok ? 'Não foi possível abrir o pagamento.' : r.error);
  };
  const st = order ? ORDER_STATUS[order.status] : null;
  const isCard = order?.payment_method === 'card';
  return (
    <main>
      <PageBand title={`Pedido ${code}`} />
      <div className="mx-auto max-w-2xl px-4 pb-16 sm:px-6">
        {!asked ? (
          <form onSubmit={(e) => { e.preventDefault(); setAsked(true); }} className="space-y-3">
            <p className="text-center text-[16px] text-[#33436A]">Para ver o pedido, informe o CPF do titular.</p>
            <input required aria-label="CPF" inputMode="numeric" className={input} value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} placeholder="CPF" />
            {err && <p role="alert" className="text-center text-[15px] font-bold text-[#9A2A1E]">{err}</p>}
            <div className="flex justify-center"><button type="submit" className={btnSun}>Ver pedido</button></div>
          </form>
        ) : !order || !st ? (
          <div className="grid h-40 place-items-center"><Loader2 className="h-8 w-8 animate-spin text-[#0057D6]" /></div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-center gap-3 text-center">
              <span className={`rounded-full px-4 py-1.5 text-[14px] font-extrabold ${st.cls}`}>{st.label}</span>
              <p className="text-[16px] font-bold">{order.plan_name} · {order.people} {order.people === 1 ? 'pessoa' : 'pessoas'} · {brl(order.amount_cents)} · {isCard ? 'Cartão' : 'Pix'}</p>
            </div>
            {order.status === 'aguardando_pagamento' && isCard && (
              <section className="mt-8 rounded-[26px] border-[3px] border-[#0B3FA8] bg-white p-6 text-center sm:p-8">
                <p style={display} className="text-[26px] font-bold uppercase text-[#0B3FA8]">Pague com cartão</p>
                {order.card_error
                  ? <p role="alert" className="mt-3 rounded-xl bg-[#FDE4E1] px-4 py-3 text-[15px] font-bold text-[#9A2A1E]">{order.card_error}</p>
                  : <p className="mt-1 text-[15px] text-[#33436A]">Se você já pagou, aguarde: esta página atualiza sozinha quando a Getnet confirmar.</p>}
                <button type="button" disabled={paying} onClick={() => void payCard()} className="mt-5 inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-[#1E8E3E] px-8 text-[18px] font-extrabold text-white disabled:opacity-60">
                  {paying ? <Loader2 className="h-5 w-5 animate-spin" /> : <Lock className="h-5 w-5" />} {order.card_error ? 'Tentar outro cartão' : 'Abrir pagamento com cartão'}
                </button>
                {payErr && <p role="alert" className="mt-3 text-[15px] font-bold text-[#9A2A1E]">{payErr}</p>}
                <p className="mt-4 flex items-center justify-center gap-2 text-[14px] text-[#5A6A8C]"><Loader2 className="h-4 w-4 animate-spin" /> Esperando a confirmação.</p>
                {data.payments?.pix && <p className="mt-2 text-[14px] text-[#5A6A8C]">Prefere Pix? <Link to={`${base}#simulador`} className="font-bold text-[#0057D6] underline">Faça um novo pedido no Pix</Link>.</p>}
              </section>
            )}
            {order.status === 'aguardando_pagamento' && !isCard && order.pix_payload && (
              <section className="mt-8 rounded-[26px] border-[3px] border-[#0B3FA8] bg-white p-6 text-center sm:p-8">
                <p style={display} className="text-[26px] font-bold uppercase text-[#0B3FA8]">Pague com Pix</p>
                <p className="mt-1 text-[15px] text-[#33436A]">Abra o app do seu banco, escolha Pix e leia o QR Code ou use o copia e cola.</p>
                {order.pix_image && <img src={`data:image/png;base64,${order.pix_image}`} alt="QR Code do Pix" className="mx-auto mt-5 h-60 w-60 rounded-xl border border-[#D6E4F7]" />}
                <div className="mt-5 break-all rounded-xl bg-[#F2F8FF] p-3 text-left font-mono text-[12px] leading-relaxed text-[#33436A]">{order.pix_payload}</div>
                <button type="button" onClick={() => void copy()} className="mt-4 inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-[#1E8E3E] px-8 text-[18px] font-extrabold text-white">
                  {copied ? <><Check className="h-5 w-5" /> Copiado!</> : <><Copy className="h-5 w-5" /> Copiar código Pix</>}
                </button>
                <p className="mt-4 flex items-center justify-center gap-2 text-[14px] text-[#5A6A8C]"><Loader2 className="h-4 w-4 animate-spin" /> Esperando o pagamento — esta página atualiza sozinha.</p>
                {order.due_date && <p className="mt-1 text-[14px] text-[#5A6A8C]">Válido até {order.due_date.split('-').reverse().join('/')}.</p>}
              </section>
            )}
            {order.status === 'pago' && (
              <section className="mt-8 rounded-[26px] bg-[#0057D6] p-6 text-center text-white sm:p-8">
                <CheckCircle2 className="mx-auto h-14 w-14 text-[#FFC700]" />
                <p style={display} className="mt-3 text-[30px] font-bold uppercase">Pagamento confirmado!</p>
                <p className="mt-2 text-[16px] leading-relaxed text-white/90">
                  Obrigado, {order.holder_name.split(' ')[0]}! Nossa equipe vai conferir seus dados e documentos e falar com você pelo WhatsApp.
                  O acesso ao parque é liberado depois dessa conferência.
                </p>
              </section>
            )}
            {(order.status === 'expirado' || order.status === 'cancelado' || order.status === 'falhou') && (
              <section className="mt-8 rounded-[26px] bg-[#F2F8FF] p-6 text-center">
                <p className="text-[16px]">Este pedido não está mais aguardando pagamento.</p>
                <Link to={`${base}#simulador`} className={`${btnSun} mt-4`}>Fazer um novo pedido</Link>
              </section>
            )}
            <div className="mt-8 flex flex-wrap justify-center gap-5 text-[15px] font-bold">
              <Link to={`${base}/minhas-compras`} className="text-[#0057D6] underline">Minhas compras</Link>
              {wa(data.site.sales_whatsapp) && <a href={wa(data.site.sales_whatsapp, `Tenho uma dúvida sobre o pedido ${order.code}`)!} target="_blank" rel="noreferrer" className="text-[#0057D6] underline">Dúvidas? Fale no WhatsApp</a>}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

// ============================================================================ minhas compras
function MyOrders({ base, slug }: { base: string; slug: string }) {
  const nav = useNavigate();
  const [cpf, setCpf] = useState('');
  const [email, setEmail] = useState('');
  const [rows, setRows] = useState<SiteOrder[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fmt = useMemo(() => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }), []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const r = await callSite<{ orders: SiteOrder[] }>({ action: 'my_orders', site: slug, cpf, email });
    setBusy(false);
    if (r.ok) setRows(r.orders); else setErr(r.error);
  };
  const open = (code: string) => { rememberOrder(code, cpf.replace(/\D/g, '')); nav(`${base}/pedido/${code}`); };
  return (
    <main>
      <PageBand title="Minhas compras" />
      <div className="mx-auto max-w-2xl px-4 pb-16 sm:px-6">
        <p className="text-center text-[16px] text-[#33436A]">Informe o CPF do titular e o e-mail usado na compra.</p>
        <form onSubmit={submit} className="mt-5 space-y-3">
          <input required aria-label="CPF" inputMode="numeric" className={input} value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} placeholder="CPF" />
          <input required aria-label="E-mail" type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail" />
          <div className="flex justify-center"><button type="submit" disabled={busy} className={btnSun}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Buscar'}</button></div>
        </form>
        {err && <p role="alert" className="mt-4 text-center text-[15px] font-bold text-[#9A2A1E]">{err}</p>}
        {rows && (rows.length ? (
          <ul className="mt-8 space-y-3">
            {rows.map((o) => (
              <li key={o.code}>
                <button type="button" onClick={() => open(o.code)} className="flex w-full flex-wrap items-center gap-3 rounded-2xl bg-[#0057D6] p-4 text-left text-white transition hover:bg-[#0B3FA8]">
                  <div className="min-w-0 flex-1">
                    <p className="text-[17px] font-extrabold uppercase">{o.plan_name} · {o.people} {o.people === 1 ? 'pessoa' : 'pessoas'}</p>
                    <p className="text-[13px] font-bold text-white/80">Pedido {o.code} · {fmt.format(new Date(o.created_at))}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-[12px] font-extrabold ${ORDER_STATUS[o.status].cls}`}>{ORDER_STATUS[o.status].label}</span>
                  <span className="text-[17px] font-extrabold">{brl(o.amount_cents)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-8 rounded-2xl bg-[#F2F8FF] p-5 text-center text-[16px]">Nenhuma compra encontrada com esses dados.</p>)}
      </div>
    </main>
  );
}

// ============================================================================ redes sociais + rodapé
function Social({ data }: { data: SiteData }) {
  const raw = data.site.social ?? {};
  const safe = (u?: string) => (u && /^https:\/\//.test(u) ? u : undefined);
  const so = { instagram: safe(raw.instagram), facebook: safe(raw.facebook), youtube: safe(raw.youtube) };
  const links = [
    so.instagram && { href: so.instagram, label: 'Instagram', icon: <Instagram className="h-7 w-7" /> },
    so.facebook && { href: so.facebook, label: 'Facebook', icon: <Facebook className="h-7 w-7" /> },
    wa(data.site.sales_whatsapp) && { href: wa(data.site.sales_whatsapp)!, label: 'WhatsApp', icon: <MessageCircle className="h-7 w-7" /> },
    so.youtube && { href: so.youtube, label: 'YouTube', icon: <Youtube className="h-7 w-7" /> },
  ].filter(Boolean) as Array<{ href: string; label: string; icon: ReactNode }>;
  if (!links.length) return null;
  return (
    <section className="relative overflow-hidden bg-[#0057D6] py-16 text-center">
      <h2 style={display} className="px-4 text-[30px] font-bold text-white sm:text-[40px]">Siga o {data.org.name} nas redes sociais</h2>
      <div className="mt-8 flex justify-center gap-4">
        {links.map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noreferrer" aria-label={l.label} className="grid h-20 w-20 place-items-center rounded-full bg-white text-[#0057D6] shadow-lg transition hover:scale-105 hover:text-[#FF3B30]">{l.icon}</a>
        ))}
      </div>
    </section>
  );
}

function Footer({ base, data }: { base: string; data: SiteData }) {
  const s = data.site;
  return (
    <footer className="bg-[#0B2A6E] text-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-4">
        <div>
          <div className="inline-block rounded-2xl bg-white px-4 py-3"><img src="/site/logo.png" alt={data.org.name} className="h-12 w-auto" /></div>
          <p style={display} className="mt-4 text-[20px] font-bold">{TAGLINE}</p>
        </div>
        <div>
          <p className="text-[14px] font-extrabold uppercase tracking-wide text-[#FFC700]">Fique por dentro</p>
          <ul className="mt-3 space-y-2 text-[15px] text-white/85">
            <li><Link to={`${base}#atracoes`} className="hover:text-white">Atrações</Link></li>
            <li><Link to={`${base}#simulador`} className="hover:text-white">Comprar passaporte</Link></li>
            <li><Link to={`${base}/minhas-compras`} className="hover:text-white">Minhas compras</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-[14px] font-extrabold uppercase tracking-wide text-[#FFC700]">Saiba mais</p>
          <ul className="mt-3 space-y-2 text-[15px] text-white/85">
            <li><Link to={`${base}#como-comprar`} className="hover:text-white">Como comprar</Link></li>
            {s.faq?.length > 0 && <li><Link to={`${base}#duvidas`} className="hover:text-white">Dúvidas frequentes</Link></li>}
            {s.address && <li><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}`} target="_blank" rel="noreferrer" className="hover:text-white">Como chegar</a></li>}
          </ul>
        </div>
        <div>
          <p className="text-[14px] font-extrabold uppercase tracking-wide text-[#FFC700]">Contato</p>
          <ul className="mt-3 space-y-2 text-[15px] text-white/85">
            {wa(s.sales_whatsapp) && <li><a href={wa(s.sales_whatsapp)!} target="_blank" rel="noreferrer" className="flex items-center gap-2 hover:text-white"><MessageCircle className="h-4 w-4" /> Central de Vendas</a></li>}
            {s.sales_email && <li><a href={`mailto:${s.sales_email}`} className="flex items-center gap-2 hover:text-white"><Mail className="h-4 w-4" /> {s.sales_email}</a></li>}
            {s.address && <li className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {s.address}</li>}
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10 px-4 py-5 text-center text-[13px] text-white/60">
        <p>© {new Date().getFullYear()} {data.org.name}. Todos os direitos reservados.</p>
        {s.company_doc && <p className="mt-1">{s.company_doc}</p>}
        {(data.payments?.pix || data.payments?.card) && (
          <p className="mt-1 inline-flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5" /> Pagamento seguro: {[data.payments?.pix && 'Pix (ASAAS)', data.payments?.card && 'cartão (Getnet)'].filter(Boolean).join(' e ')}.</p>
        )}
      </div>
    </footer>
  );
}
