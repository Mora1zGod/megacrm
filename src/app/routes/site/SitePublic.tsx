// Site institucional + motor de vendas dos passaportes — /site/:slug/*
// Estrutura no modelo dos sites de parque do sistema Pocket (barra escura + menu em pílula, faixa azul com título grande e onda,
// atalhos, carrossel de atrações, cards "Eu quero!", redes sociais, rodapé em colunas; compra em 3 PASSOS com blocos azuis e +/−,
// carrinho, dados, valor total e botão de Pix). Identidade AMAI (manual): Azul Royal #0057D6, Aqua #00C6E6, Amarelo Sol #FFC700,
// Turquesa #00B9A6, Vermelho Coral #FF3B30; texto azul-marinho #0B1F4B. Títulos Fredoka, corpo Nunito. Cores fixas (não seguem o tema).
// Textos, fotos, atrações e dúvidas vêm de Parque → Site (site_settings); planos e preços da vitrine do CRM.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Copy, Facebook, HelpCircle, Info, Instagram, Loader2, Mail, MapPin,
  Menu, MessageCircle, Minus, Plus, ShoppingCart, Ticket, Trash2, Users, X, Youtube,
} from 'lucide-react';
import { lookupCep } from '@/lib/cnpj-lookup';
import {
  brl, callSite, maskCep, maskCpf, maskDate, maskPhone, ORDER_STATUS, PARK_PHOTOS, photo, rememberedCpf, rememberOrder, termLabel, UFS,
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

// ============================================================================ topo (barra escura + menu em pílula)
function Header({ base, data }: { base: string; data: SiteData }) {
  const [open, setOpen] = useState(false);
  const s = data.site;
  const menu = [
    { href: base, label: 'Início' },
    ...(s.about ? [{ href: `${base}#sobre`, label: 'Sobre nós' }] : []),
    { href: `${base}/comprar`, label: 'Compra rápida' },
    { href: `${base}/minhas-compras`, label: 'Minhas compras' },
    { href: `${base}#atracoes`, label: 'Atrações' },
    { href: `${base}#passaportes`, label: 'Passaportes' },
    ...(s.faq?.length ? [{ href: `${base}#duvidas`, label: 'Dúvidas' }] : []),
  ];
  const top = [
    ...(wa(s.sales_whatsapp) ? [{ href: wa(s.sales_whatsapp)!, label: 'Central de Vendas', ext: true }] : []),
    ...(s.sales_email ? [{ href: `mailto:${s.sales_email}`, label: 'Fale Conosco', ext: true }] : []),
  ];
  return (
    <header className="absolute inset-x-0 top-0 z-30 px-3 pt-3 sm:px-5">
      <div className="mx-auto max-w-6xl">
        <div className="flex h-16 items-center gap-4 rounded-[22px] bg-[#0B2A6E] px-4 shadow-lg sm:px-6">
          <Link to={base} aria-label="Início" className="shrink-0 rounded-xl bg-white px-2 py-1"><img src="/site/logo.png" alt={data.org.name} className="h-9 w-auto" /></Link>
          <nav className="ml-auto hidden items-center gap-7 text-[14px] font-bold text-white md:flex">
            {top.map((l) => <a key={l.label} href={l.href} target="_blank" rel="noreferrer" className="hover:text-[#FFC700]">{l.label}</a>)}
            <Link to={`${base}/comprar`} className="rounded-full bg-[#FFC700] px-4 py-2 font-extrabold text-[#0B1F4B] hover:bg-[#FFB800]">Comprar passaporte</Link>
          </nav>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Menu" className="ml-auto grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white md:hidden">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
        <nav className="mx-auto -mt-1 hidden w-[calc(100%-2rem)] flex-wrap items-center justify-center gap-x-6 gap-y-1 rounded-b-[22px] bg-[#00C6E6] px-6 py-3 text-[13px] font-extrabold uppercase tracking-wide text-[#0B1F4B] md:flex">
          {menu.map((l) => <Link key={l.label} to={l.href} className="hover:text-white">{l.label}</Link>)}
        </nav>
        {open && (
          <nav className="mt-2 rounded-[22px] bg-white p-3 shadow-xl md:hidden">
            {menu.map((l) => <Link key={l.label} to={l.href} onClick={() => setOpen(false)} className="block rounded-xl px-3 py-3 text-[15px] font-extrabold uppercase text-[#0B1F4B] hover:bg-[#EAF4FF]">{l.label}</Link>)}
            {top.map((l) => <a key={l.label} href={l.href} target="_blank" rel="noreferrer" className="block rounded-xl px-3 py-3 text-[15px] font-bold text-[#0057D6]">{l.label}</a>)}
            <Link to={`${base}/comprar`} onClick={() => setOpen(false)} className={`${btnSun} mt-2 w-full`}>Comprar passaporte</Link>
          </nav>
        )}
      </div>
    </header>
  );
}

// faixa azul com título grande (topo das páginas internas)
function PageBand({ title }: { title: string }) {
  return (
    <section className="relative bg-[#0057D6] pb-24 pt-40 text-center sm:pt-44">
      <h1 style={bigTitle} className="px-4 text-[38px] font-bold uppercase leading-none tracking-wide sm:text-[60px]">{title}</h1>
      <Wave className="absolute inset-x-0 bottom-0 h-20 w-full sm:h-28" color="#FFFFFF" />
      <svg className="absolute inset-x-0 bottom-0 h-20 w-full sm:h-28" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden>
        <path d="M0 120 V95 C 300 60 520 70 760 92 S 1180 120 1440 80 V120 Z" fill="#FFC700" opacity="0.95" />
        <path d="M0 120 V104 C 300 72 520 82 760 102 S 1180 126 1440 92 V120 Z" fill="#FFFFFF" />
      </svg>
    </section>
  );
}

// ============================================================================ início
function Home({ base, data }: { base: string; data: SiteData }) {
  const s = data.site;
  const heroImg = s.hero_images?.[0] || photo('complexo-toboaguas');
  const attractions = s.attractions?.length
    ? s.attractions.map((a, i) => ({ ...a, image: a.image || photo(PARK_PHOTOS[i % PARK_PHOTOS.length].key, true) }))
    : PARK_PHOTOS.map((p) => ({ title: p.title, text: undefined as string | undefined, image: photo(p.key, true) }));
  const shortcuts = [
    { to: `${base}/comprar`, label: 'Compra rápida', icon: <Ticket className="h-4 w-4" /> },
    { to: `${base}#passaportes`, label: 'Passaportes', icon: <Users className="h-4 w-4" /> },
    { to: `${base}#atracoes`, label: 'Atrações', icon: <ChevronRight className="h-4 w-4" /> },
    { to: `${base}#como-comprar`, label: 'Como comprar', icon: <HelpCircle className="h-4 w-4" /> },
    { to: `${base}/minhas-compras`, label: 'Minhas compras', icon: <ShoppingCart className="h-4 w-4" /> },
  ];
  return (
    <main>
      {/* herói: foto do parque em tela cheia, título grande, atalhos */}
      <section className="relative isolate overflow-hidden bg-[#0057D6] pb-32 pt-40 sm:pb-40 sm:pt-48">
        <img src={heroImg} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-[#0B2A6E]/70 via-[#0057D6]/45 to-[#0057D6]/80" />
        <div className="mx-auto max-w-5xl px-4 text-center">
          <img src="/site/logo.png" alt={data.org.name} className="mx-auto h-24 w-auto drop-shadow-[0_6px_18px_rgba(0,0,0,0.35)] sm:h-32" />
          <h1 style={bigTitle} className="mt-6 text-[40px] font-bold uppercase leading-[0.95] sm:text-[72px]">{s.hero_title || TAGLINE}</h1>
          {s.hero_subtitle && <p className="mx-auto mt-5 max-w-2xl text-[18px] font-semibold text-white drop-shadow">{s.hero_subtitle}</p>}
          <div className="mt-8 flex flex-wrap justify-center gap-2.5">
            {shortcuts.map((x) => (
              <Link key={x.label} to={x.to} className="inline-flex items-center gap-2 rounded-full bg-white/95 px-5 py-3 text-[14px] font-extrabold uppercase text-[#0B1F4B] shadow-md transition hover:bg-[#FFC700]">
                {x.icon}{x.label}
              </Link>
            ))}
          </div>
        </div>
        <Wave className="absolute inset-x-0 bottom-0 h-20 w-full sm:h-28" color="#FFFFFF" />
      </section>

      {s.notice && (
        <div className="mx-auto -mt-6 max-w-4xl px-4">
          <p className="rounded-2xl border-2 border-[#FFC700] bg-[#FFF8DC] px-5 py-4 text-center text-[16px] font-bold text-[#5A4200]">{s.notice}</p>
        </div>
      )}

      {/* sobre */}
      {s.about && (
        <section id="sobre" className="scroll-mt-28 py-16 sm:py-20">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 md:grid-cols-2 md:items-center">
            <div>
              <SectionHead title="Sobre o parque" />
              <p className="mt-4 whitespace-pre-line text-[17px] leading-relaxed text-[#33436A]">{s.about}</p>
              <div className="mt-5 flex flex-wrap gap-2">
                {['Alegria', 'Aventura', 'Família', 'Natureza'].map((t, i) => (
                  <span key={t} className={`rounded-full px-4 py-1.5 text-[14px] font-extrabold text-white ${['bg-[#E5A800]', 'bg-[#E5322A]', 'bg-[#00897B]', 'bg-[#1E8E3E]'][i]}`}>{t}</span>
                ))}
              </div>
              <Link to={`${base}/comprar`} className={`${btnRoyal} mt-7`}>Comprar passaporte <ArrowRight className="h-4 w-4" /></Link>
            </div>
            <img src={s.hero_images?.[1] || photo('fortaleza')} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-[28px] object-cover shadow-xl" />
          </div>
        </section>
      )}

      {/* passaportes */}
      <section id="passaportes" className="scroll-mt-28 bg-[#F2F8FF] py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SectionHead title="Passaportes" sub="Garanta o seu e venha viver o parque com quem você ama." />
            <Link to={`${base}/comprar`} className={btnSun}>Compra rápida</Link>
          </div>
          {!data.plans.length ? (
            <p className="mt-8 rounded-2xl bg-white p-6 text-[16px]">
              Nenhum passaporte à venda pelo site neste momento.{' '}
              {wa(s.sales_whatsapp) && <a className="font-bold text-[#0057D6] underline" href={wa(s.sales_whatsapp)!}>Fale com a Central de Vendas.</a>}
            </p>
          ) : (
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {data.plans.map((p, i) => <PlanCard key={p.id} plan={p} base={base} img={s.hero_images?.[2] || photo(['funil', 'multipista', 'bubuia'][i % 3], true)} />)}
            </div>
          )}
        </div>
      </section>

      {/* atrações: carrossel */}
      <Attractions items={attractions} />

      {/* como comprar */}
      <section id="como-comprar" className="scroll-mt-28 bg-[#F2F8FF] py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <SectionHead title="Como comprar" />
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              ['Escolha o passaporte', 'Veja os passaportes à venda e quantas pessoas vão usar.'],
              ['Preencha seus dados', 'Nome, CPF, contato e endereço do titular. Dependentes podem ser informados depois.'],
              ['Pague com Pix', 'O QR Code aparece na hora. Depois do pagamento, nossa equipe confere seus documentos e libera o acesso.'],
            ].map(([t, d], i) => (
              <li key={t} className="rounded-[24px] bg-white p-6 shadow-sm">
                <span style={display} className="grid h-12 w-12 place-items-center rounded-full bg-[#0057D6] text-[22px] font-bold text-white">{i + 1}</span>
                <p style={display} className="mt-4 text-[22px] font-bold">{t}</p>
                <p className="mt-1 text-[15px] text-[#33436A]">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {s.faq?.length > 0 && (
        <section id="duvidas" className="scroll-mt-28 py-16 sm:py-20">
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
      <h2 style={display} className="text-[36px] font-bold uppercase leading-none text-[#0057D6] sm:text-[48px]">{title}</h2>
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
        <ul className="mt-3 space-y-1.5 text-[15px]">
          {plan.paying_people_max != null && <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#00B9A6]" />Até {plan.paying_people_max} pessoas pagantes</li>}
          {plan.child_free_age != null && <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#00B9A6]" />Crianças com menos de {plan.child_free_age} anos não pagam</li>}
        </ul>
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
    <section id="atracoes" className="scroll-mt-28 py-16 sm:py-20">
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
              <span className="rounded-full bg-[#E3F9FC] px-3 py-1 text-[12px] font-extrabold uppercase text-[#006E80]">Diversão para todos</span>
              <p style={display} className="mt-3 text-[22px] font-bold leading-tight">{a.title}</p>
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

function StepBox({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl rounded-[22px] border border-[#D6E4F7] bg-[#F2F8FF] px-6 py-5">
      <p style={display} className="text-[20px] font-bold uppercase text-[#0B3FA8]">Passo {n} de 3 — {title}</p>
      <p className="mt-1.5 text-[15px] leading-relaxed text-[#33436A]">{children}</p>
    </div>
  );
}

function IconTitle({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <div className="mt-10 flex items-center justify-center gap-4">
      <span className="grid h-16 w-16 place-items-center rounded-full bg-[#0B3FA8] text-white sm:h-20 sm:w-20">{icon}</span>
      <h2 style={display} className="text-[28px] font-bold uppercase text-[#0B3FA8] sm:text-[36px]">{title}</h2>
    </div>
  );
}

function Checkout({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const { planId } = useParams();
  const nav = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(planId ? 2 : 1);
  const [selPlan, setSelPlan] = useState<string | null>(planId ?? (data.plans.length === 1 ? data.plans[0].id : null));
  const plan = data.plans.find((p) => p.id === selPlan) ?? null;
  const counts = plan?.prices.map((p) => p.people) ?? [];
  const [people, setPeople] = useState<number>(counts[0] ?? 1);
  useEffect(() => { if (plan && !counts.includes(people)) setPeople(counts[0] ?? 1); }, [selPlan]); // eslint-disable-line react-hooks/exhaustive-deps
  const price = plan?.prices.find((p) => p.people === people) ?? null;
  const [h, setH] = useState({ name: '', email: '', cpf: '', phone: '', cep: '', city: '', uf: '' });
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
      if (r?.city) setH((x) => ({ ...x, city: r.city ?? x.city, uf: r.state ?? x.uf }));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan || !price) return;
    if (!accept) { setErr('Para continuar, marque que leu e aceita o contrato e as regras do passaporte.'); return; }
    setErr(null); setBusy(true);
    const toIso = (d: string) => { const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : d ? 'x' : ''; };
    const r = await callSite<{ code: string }>({
      action: 'checkout', site: slug, plan_id: plan.id, price_id: price.id, accept_terms: true,
      holder: { name: h.name, cpf: h.cpf, email: h.email, phone: h.phone, cep: h.cep, city: h.city, uf: h.uf },
      dependents: deps.filter((d) => d.name.trim()).map((d) => ({ name: d.name, birth_date: d.birth ? toIso(d.birth) : undefined, relationship: d.relationship })),
    });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    rememberOrder(r.code, h.cpf.replace(/\D/g, ''));
    nav(`${base}/pedido/${r.code}`);
  };

  return (
    <main>
      <PageBand title="Compra de passaportes" />
      <div ref={top} className="scroll-mt-6 px-4 pb-16 pt-4 sm:px-6">
        {!data.can_buy ? (
          <div className="mx-auto max-w-xl text-center">
            <p style={display} className="text-[28px] font-bold">Vendas pelo site em breve</p>
            <p className="mt-2 text-[16px] text-[#33436A]">Por enquanto, a compra é feita com a nossa Central de Vendas.</p>
            {wa(data.site.sales_whatsapp) && <a href={wa(data.site.sales_whatsapp, 'Quero comprar um passaporte')!} className={`${btnSun} mt-6`}><MessageCircle className="h-5 w-5" /> Central de Vendas</a>}
          </div>
        ) : step === 1 ? (
          <>
            <StepBox n={1} title="Escolha o passaporte">Toque no passaporte que você quer comprar e depois clique em <b className="text-[#0057D6]">Aplicar</b>.</StepBox>
            <IconTitle icon={<Ticket className="h-8 w-8 sm:h-10 sm:w-10" />} title="Escolha o passaporte" />
            <div className="mx-auto mt-8 max-w-xl space-y-3">
              {!data.plans.length && <p className="rounded-2xl bg-[#F2F8FF] p-5 text-center text-[16px]">Nenhum passaporte à venda no momento.</p>}
              {data.plans.map((p) => {
                const on = p.id === selPlan; const min = p.prices.length ? Math.min(...p.prices.map((x) => x.price_cents)) : null;
                return (
                  <button key={p.id} type="button" onClick={() => setSelPlan(p.id)} aria-pressed={on}
                    className={`flex w-full items-center gap-4 rounded-2xl px-5 py-4 text-left text-white transition ${on ? 'bg-[#0B3FA8] ring-4 ring-[#FFC700]' : 'bg-[#0057D6] hover:bg-[#0B3FA8]'}`}>
                    <div className="min-w-0 flex-1">
                      <p className="text-[19px] font-extrabold uppercase">{p.name}</p>
                      <p className="text-[13px] font-bold uppercase text-white/80">{[termLabel(p), p.paying_people_max != null ? `até ${p.paying_people_max} pessoas` : null].filter(Boolean).join(' · ')}</p>
                    </div>
                    {min != null && <span className="text-right text-[13px] font-bold uppercase text-white/85">a partir de<br /><span className="text-[20px] text-white">{brl(min)}</span></span>}
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-white ${on ? 'bg-[#FFC700] text-[#0B1F4B]' : ''}`}>{on && <Check className="h-5 w-5" />}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-8 flex justify-center"><button type="button" disabled={!plan} onClick={() => goStep(2)} className={btnSun}>Aplicar</button></div>
          </>
        ) : step === 2 && plan && price ? (
          <>
            <StepBox n={2} title="Quantidade de pessoas">Use os botões <b>+</b> e <b>−</b> para dizer quantas pessoas pagantes vão usar o passaporte (contando o titular). Depois, clique em <b className="text-[#0057D6]">Aplicar</b> para conferir seu carrinho.</StepBox>
            <IconTitle icon={<Users className="h-8 w-8 sm:h-10 sm:w-10" />} title="Quantidade de pessoas" />
            <p className="mt-4 text-center text-[15px] font-bold text-[#0B3FA8]">Passaporte: {plan.name} · <button type="button" onClick={() => goStep(1)} className="underline">Trocar passaporte</button></p>
            <div className="mx-auto mt-6 max-w-xl space-y-2">
              {plan.child_free_age != null && (
                <div className="flex items-center justify-between rounded-2xl bg-[#00B9A6] px-5 py-4 text-[#06302B]">
                  <div><p className="text-[19px] font-extrabold uppercase">Crianças</p><p className="text-[13px] font-bold uppercase">Menos de {plan.child_free_age} anos</p></div>
                  <span style={display} className="text-[28px] font-bold uppercase">Grátis</span>
                </div>
              )}
              <div className="rounded-2xl bg-[#0057D6] px-5 py-4 text-white">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><p className="text-[19px] font-extrabold uppercase">Pessoas pagantes</p><p className="text-[13px] font-bold uppercase text-white/80">Titular + dependentes</p></div>
                  <Counter value={people} options={counts} onChange={setPeople} />
                </div>
              </div>
              <p className="px-1 text-[17px] font-bold">{brl(price.price_cents)} <span className="text-[14px] font-semibold text-[#5A6A8C]">pelo passaporte com {people} {people === 1 ? 'pessoa' : 'pessoas'}</span></p>
            </div>
            <div className="mx-auto mt-8 flex max-w-xl items-center justify-between">
              <button type="button" onClick={() => goStep(1)} className="text-[15px] font-bold text-[#0B3FA8] underline">Voltar</button>
              <button type="button" onClick={() => goStep(3)} className={btnSun}>Aplicar</button>
              <span className="w-12" />
            </div>
          </>
        ) : plan && price ? (
          <form onSubmit={submit}>
            <StepBox n={3} title="Revise e finalize">Confira o passaporte e o valor total, preencha seus dados e escolha a forma de pagamento. Para mudar a quantidade, clique em <b className="text-[#0057D6]">Editar quantidade</b>.</StepBox>
            <IconTitle icon={<ShoppingCart className="h-8 w-8 sm:h-10 sm:w-10" />} title="Seu carrinho" />
            <div className="mx-auto mt-8 max-w-2xl">
              <div className="flex items-center justify-between border-b border-[#D6E4F7] pb-3 text-[15px] font-bold text-[#0B3FA8]">
                <span>{plan.name}</span>
                <button type="button" onClick={() => goStep(1)} className="underline">Trocar passaporte</button>
              </div>
              <div className="flex items-center justify-between border-b border-[#D6E4F7] py-3 text-[15px] font-bold uppercase text-[#0B3FA8]">
                <span>{people} × {people === 1 ? 'pessoa' : 'pessoas'}</span><span>{brl(price.price_cents)}</span>
              </div>
              <button type="button" onClick={() => goStep(2)} className="mt-2 text-[15px] font-bold text-[#0B3FA8] underline">Editar quantidade</button>

              <div className="mt-6 space-y-3">
                <input required aria-label="Nome completo" placeholder="Nome Completo" className={input} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} autoComplete="name" />
                <input required type="email" aria-label="E-mail" placeholder="E-mail" className={input} value={h.email} onChange={(e) => setH({ ...h, email: e.target.value })} autoComplete="email" />
                <input required aria-label="CPF" placeholder="CPF" inputMode="numeric" className={input} value={h.cpf} onChange={(e) => setH({ ...h, cpf: maskCpf(e.target.value) })} />
                <input required aria-label="Telefone" placeholder="Telefone (WhatsApp)" inputMode="tel" className={input} value={h.phone} onChange={(e) => setH({ ...h, phone: maskPhone(e.target.value) })} autoComplete="tel" />
                <input required aria-label="CEP" placeholder="CEP" inputMode="numeric" className={input} value={h.cep} onChange={(e) => void onCep(e.target.value)} autoComplete="postal-code" />
                <input required aria-label="Cidade" placeholder="Cidade" className={input} value={h.city} onChange={(e) => setH({ ...h, city: e.target.value })} autoComplete="address-level2" />
                <select required aria-label="Estado" className={`${input} ${h.uf ? '' : 'text-[#8A97AE]'}`} value={h.uf} onChange={(e) => setH({ ...h, uf: e.target.value })}>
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

              <label className="mt-5 flex gap-3 text-[15px] leading-snug">
                <input type="checkbox" checked={accept} onChange={(e) => { setAccept(e.target.checked); setErr(null); }} className="mt-0.5 h-6 w-6 shrink-0 accent-[#0057D6]" />
                <span>Li e aceito {plan.contract ? <a href={plan.contract.url} target="_blank" rel="noreferrer" className="font-bold text-[#0057D6] underline">o contrato{plan.contract.version ? ` (${plan.contract.version})` : ''}</a> : 'o contrato'} e as regras deste passaporte.</span>
              </label>

              <p className="mt-8 text-center"><span className="text-[24px] font-extrabold">Valor total: R$ </span><span style={display} className="text-[48px] font-bold">{brl(price.price_cents).replace('R$', '').trim()}</span></p>
              {err && <p role="alert" className="mt-4 rounded-xl bg-[#FDE4E1] px-4 py-3 text-center text-[15px] font-bold text-[#9A2A1E]">{err}</p>}
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button type="submit" disabled={busy} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-[#1E8E3E] px-8 text-[19px] font-extrabold text-white shadow-md transition hover:bg-[#177232] disabled:opacity-60">
                  {busy && <Loader2 className="h-5 w-5 animate-spin" />} Pagamento via PIX
                </button>
              </div>
              {wa(data.site.sales_whatsapp) && (
                <div className="mt-5 flex justify-center">
                  <a href={wa(data.site.sales_whatsapp, `Tenho uma dúvida sobre o ${plan.name}`)!} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#FFC700] px-6 text-[17px] font-extrabold text-[#0B1F4B]">
                    Dúvidas? Clique aqui <MessageCircle className="h-5 w-5" />
                  </a>
                </div>
              )}
              <button type="button" onClick={() => goStep(2)} className="mx-auto mt-5 block text-[15px] font-bold text-[#0B3FA8] underline">Voltar para a quantidade</button>
            </div>
          </form>
        ) : <Navigate to={`${base}/comprar`} replace />}

        {data.can_buy && <InfoBoxes data={data} plan={plan} />}
      </div>
    </main>
  );
}

function Counter({ value, options, onChange }: { value: number; options: number[]; onChange: (n: number) => void }) {
  const i = options.indexOf(value);
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" aria-label="Menos uma pessoa" disabled={i <= 0} onClick={() => onChange(options[i - 1])} className="grid h-10 w-10 place-items-center rounded-full bg-[#0B2A6E] text-white disabled:opacity-40"><Minus className="h-5 w-5" /></button>
      <span aria-live="polite" className="grid h-14 w-16 place-items-center rounded-xl bg-white text-[26px] font-bold text-[#0B3FA8]">{value}</span>
      <button type="button" aria-label="Mais uma pessoa" disabled={i >= options.length - 1} onClick={() => onChange(options[i + 1])} className="grid h-10 w-10 place-items-center rounded-full bg-[#0B2A6E] text-white disabled:opacity-40"><Plus className="h-5 w-5" /></button>
    </div>
  );
}

function InfoBoxes({ data, plan }: { data: SiteData; plan: SitePlan | null }) {
  return (
    <div className="mx-auto mt-16 grid max-w-6xl gap-5 lg:grid-cols-[1.6fr_1fr]">
      <section className="rounded-[22px] border border-[#D6E4F7] bg-[#F2F8FF] p-6">
        <h3 style={display} className="text-[22px] font-bold uppercase text-[#0B3FA8]">Informações importantes</h3>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-[#33436A] marker:text-[#0057D6]">
          <li>Depois do pagamento, nossa equipe confere os dados e documentos do titular e dos dependentes. O acesso ao parque é liberado após essa conferência.</li>
          {plan?.child_free_age != null && <li>Crianças com menos de {plan.child_free_age} anos não pagam e não contam no número de pessoas.</li>}
          {plan && termLabel(plan) && <li>Vigência do {plan.name}: {termLabel(plan)!.toLowerCase()}.</li>}
          <li>O Pix gerado vale até o dia seguinte. Se vencer, é só fazer um novo pedido.</li>
          <li>Acompanhe seus pedidos em <b>Minhas compras</b> com o CPF e o e-mail usados na compra.</li>
        </ul>
      </section>
      <section className="rounded-[22px] border-t-4 border-[#FFC700] bg-[#FFF9E6] p-6">
        <h3 style={display} className="text-[22px] font-bold uppercase text-[#0B3FA8]">Formas de pagamento</h3>
        <div className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#D6E4F7] bg-white px-3 py-2 text-[15px] font-extrabold text-[#00897B]">◆ Pix</div>
        <p className="mt-2 text-[15px] font-bold text-[#0B3FA8]">Pagamento pelo site</p>
        <p className="text-[14px] text-[#33436A]">Pix à vista, com confirmação automática.</p>
        {data.site.address && <p className="mt-4 flex gap-2 text-[14px] text-[#33436A]"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0057D6]" />{data.site.address}</p>}
      </section>
    </div>
  );
}

// ============================================================================ pedido (Pix)
function OrderPage({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const { code = '' } = useParams();
  const [cpf, setCpf] = useState(() => rememberedCpf(code) ?? '');
  const [asked, setAsked] = useState(() => !!rememberedCpf(code));
  const [order, setOrder] = useState<SiteOrder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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
  const st = order ? ORDER_STATUS[order.status] : null;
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
              <p className="text-[16px] font-bold">{order.plan_name} · {order.people} {order.people === 1 ? 'pessoa' : 'pessoas'} · {brl(order.amount_cents)}</p>
            </div>
            {order.status === 'aguardando_pagamento' && order.pix_payload && (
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
                <Link to={`${base}/comprar`} className={`${btnSun} mt-4`}>Fazer um novo pedido</Link>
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
            <li><Link to={`${base}#passaportes`} className="hover:text-white">Passaportes</Link></li>
            <li><Link to={`${base}/comprar`} className="hover:text-white">Compra rápida</Link></li>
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
      <p className="border-t border-white/10 px-4 py-5 text-center text-[13px] text-white/60"><Info className="mr-1 inline h-3.5 w-3.5" />© {new Date().getFullYear()} {data.org.name}</p>
    </footer>
  );
}
