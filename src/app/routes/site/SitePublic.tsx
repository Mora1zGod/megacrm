// Site institucional + motor de vendas dos passaportes — /site/:slug/*
// Cores FIXAS do manual da marca (não seguem o tema do CRM): Azul Royal #0057D6, Aqua #00C6E6, Amarelo Sol #FFC700,
// Turquesa #00B9A6, Vermelho Coral #FF3B30; texto azul-marinho #0B1F4B. Títulos Fredoka, corpo Nunito.
// Textos, atrações e dúvidas vêm de Parque → Site (site_settings); planos e preços da vitrine do CRM.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Check, CheckCircle2, ChevronDown, Copy, Loader2, Mail, MapPin, MessageCircle, Plus, Trash2, X } from 'lucide-react';
import {
  brl, callSite, maskCpf, maskDate, maskPhone, ORDER_STATUS, PARK_PHOTOS, photo, rememberedCpf, rememberOrder, termLabel,
  type SiteData, type SiteOrder, type SitePlan,
} from './siteApi';

const TAGLINE = 'Aqui é lugar de estar junto.';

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

const display = { fontFamily: '"Fredoka", "Nunito", system-ui, sans-serif' } as const;
const btnMain = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#0057D6] px-6 text-[15px] font-bold text-white shadow-[0_8px_20px_rgba(0,87,214,0.28)] transition hover:bg-[#0047B0] disabled:opacity-60';
const btnGhost = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-[#0B1F4B]/20 px-6 text-[15px] font-semibold text-[#0B1F4B] transition hover:bg-[#0B1F4B]/5';
const input = 'h-12 w-full rounded-xl border border-[#0B1F4B]/15 bg-white px-4 text-[15px] text-[#0B1F4B] outline-none transition placeholder:text-[#0B1F4B]/40 focus:border-[#0057D6] focus:ring-2 focus:ring-[#0057D6]/25';
const wa = (n: string | null, text?: string) => (n ? `https://wa.me/${n.startsWith('55') ? n : '55' + n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null);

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

  if (err) {
    return (
      <Shell>
        <div className="mx-auto max-w-md px-4 py-24 text-center">
          <p className="text-lg font-semibold">{err}</p>
          <button type="button" onClick={load} className={`${btnGhost} mt-6`}>Tentar de novo</button>
        </div>
      </Shell>
    );
  }
  if (!data) return <Shell><div className="grid min-h-[60vh] place-items-center"><Loader2 className="h-8 w-8 animate-spin text-[#0057D6]" /></div></Shell>;
  const base = `/site/${slug}`;
  return (
    <Shell>
      <TopBar base={base} data={data} />
      <Routes>
        <Route index element={<Home base={base} data={data} />} />
        <Route path="comprar/:planId" element={<Checkout base={base} slug={slug} data={data} />} />
        <Route path="pedido/:code" element={<OrderPage base={base} slug={slug} data={data} />} />
        <Route path="minhas-compras" element={<MyOrders base={base} slug={slug} />} />
        <Route path="*" element={<Navigate to={base} replace />} />
      </Routes>
      <Footer base={base} data={data} />
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-[#F5F9FF] text-[#0B1F4B] antialiased" style={{ fontFamily: '"Nunito", system-ui, sans-serif', colorScheme: 'light' }}>
      {children}
    </div>
  );
}

function Logo({ data, className = 'h-10' }: { data: SiteData; className?: string }) {
  return <img src="/site/logo.png" alt={data.org.name} className={`${className} w-auto`} />;
}

function TopBar({ base, data }: { base: string; data: SiteData }) {
  const [open, setOpen] = useState(false);
  const links = [
    { href: `${base}#atracoes`, label: 'Atrações' },
    { href: `${base}#passaportes`, label: 'Passaportes' },
    ...(data.site.faq?.length ? [{ href: `${base}#duvidas`, label: 'Dúvidas' }] : []),
    { href: `${base}/minhas-compras`, label: 'Minhas compras' },
  ];
  return (
    <header className="sticky top-0 z-30 border-b border-[#0B1F4B]/10 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:h-20 sm:px-6">
        <Link to={base} aria-label="Início"><Logo data={data} className="h-9 sm:h-11" /></Link>
        <nav className="ml-auto hidden items-center gap-7 text-[15px] font-semibold md:flex">
          {links.map((l) => <a key={l.label} href={l.href} className="text-[#0B1F4B]/80 hover:text-[#0B1F4B]">{l.label}</a>)}
        </nav>
        <a href={`${base}#passaportes`} className={`${btnMain} ml-auto hidden min-h-11 sm:inline-flex md:ml-0`}>Comprar passaporte</a>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Menu" className="ml-auto grid h-11 w-11 place-items-center rounded-full border border-[#0B1F4B]/15 sm:ml-0 md:hidden">
          {open ? <X className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
        </button>
      </div>
      {open && (
        <nav className="border-t border-[#0B1F4B]/10 px-4 pb-4 md:hidden">
          {links.map((l) => <a key={l.label} href={l.href} onClick={() => setOpen(false)} className="block py-3 text-base font-semibold">{l.label}</a>)}
          <a href={`${base}#passaportes`} onClick={() => setOpen(false)} className={`${btnMain} mt-2 w-full`}>Comprar passaporte</a>
        </nav>
      )}
    </header>
  );
}

// ============================================================================ início
function Home({ base, data }: { base: string; data: SiteData }) {
  const s = data.site;
  const attractions = s.attractions?.length
    ? s.attractions.map((a, i) => ({ ...a, image: a.image || photo(PARK_PHOTOS[i % PARK_PHOTOS.length].key, true) }))
    : PARK_PHOTOS.map((p) => ({ title: p.title, text: undefined, image: photo(p.key, true) }));
  const defHero = [photo('complexo-toboaguas'), photo('funil', true), photo('bubuia', true)];
  const hero = defHero.map((d, i) => s.hero_images?.[i] || d);
  return (
    <main>
      {/* herói */}
      <section className="mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-10 sm:px-6 md:grid-cols-[1.05fr_1fr] md:items-center md:pt-16">
        <div>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-[#0B1F4B]/5 px-3 py-1 text-[13px] font-semibold text-[#0057D6]">
            <span className="h-2 w-2 rounded-full bg-[#FFC700]" /> Parque aquático
          </p>
          <h1 style={display} className="text-[44px] font-extrabold leading-[1.02] tracking-[-0.03em] sm:text-[64px]">
            {s.hero_title || TAGLINE}
          </h1>
          {s.hero_subtitle && <p className="mt-5 max-w-xl text-lg leading-relaxed text-[#0B1F4B]/75">{s.hero_subtitle}</p>}
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#passaportes" className={btnMain}>Ver passaportes <ArrowRight className="h-4 w-4" /></a>
            <a href="#atracoes" className={btnGhost}>Conhecer o parque</a>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <img src={hero[0]} alt="" className="aspect-[3/4] w-full rounded-[28px] object-cover" />
          <div className="grid gap-3 sm:gap-4">
            <img src={hero[1]} alt="" className="aspect-square w-full rounded-[28px] object-cover" />
            <img src={hero[2]} alt="" className="aspect-square w-full rounded-[28px] object-cover" />
          </div>
        </div>
      </section>

      {s.notice && (
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <p className="rounded-2xl bg-[#FFC700]/30 px-5 py-4 text-[15px] font-semibold text-[#4D3600]">{s.notice}</p>
        </div>
      )}

      {/* atrações */}
      <Wave className="mt-10 block h-10 w-full text-[#EAF4FF]" />
      <section id="atracoes" className="scroll-mt-24 bg-[#EAF4FF] py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <SectionTitle kicker="O parque" title="Diversão para todas as idades" />
          <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
            {attractions.map((a, i) => (
              <figure key={`${a.title}-${i}`} className="group overflow-hidden rounded-[22px] bg-white">
                <div className="aspect-[4/5] overflow-hidden">
                  <img src={a.image} alt={a.title} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                </div>
                <figcaption className="px-4 py-3">
                  <p style={display} className="text-[17px] font-bold leading-tight">{a.title}</p>
                  {a.text && <p className="mt-1 text-[13px] leading-snug text-[#0B1F4B]/70">{a.text}</p>}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* passaportes */}
      <section id="passaportes" className="scroll-mt-24 py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <SectionTitle kicker="Passaportes" title="Escolha o seu e garanta o acesso" />
          {!data.plans.length ? (
            <p className="mt-8 rounded-2xl bg-white p-6 text-[15px] text-[#0B1F4B]/75">
              Nenhum passaporte à venda pelo site neste momento.{' '}
              {wa(s.sales_whatsapp) && <a className="font-semibold text-[#0057D6] underline" href={wa(s.sales_whatsapp)!}>Fale com a gente pelo WhatsApp.</a>}
            </p>
          ) : (
            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {data.plans.map((p) => <PlanCard key={p.id} plan={p} base={base} canBuy={data.can_buy} whats={s.sales_whatsapp} />)}
            </div>
          )}
        </div>
      </section>

      {s.about && (
        <section className="bg-[#0B2A6E] py-16 text-white sm:py-24">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 md:grid-cols-2 md:items-center">
            <div>
              <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-[#FFC700]">Quem somos</p>
              <h2 style={display} className="mt-3 text-[34px] font-extrabold leading-tight tracking-[-0.02em] sm:text-[44px]">{TAGLINE}</h2>
              <p className="mt-5 whitespace-pre-line text-[16px] leading-relaxed text-white/80">{s.about}</p>
            </div>
            <img src={photo('fortaleza')} alt="Fortaleza aquática" loading="lazy" className="aspect-[4/3] w-full rounded-[28px] object-cover" />
          </div>
        </section>
      )}

      {s.faq?.length > 0 && (
        <section id="duvidas" className="scroll-mt-24 py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <SectionTitle kicker="Dúvidas" title="Perguntas frequentes" />
            <div className="mt-8 divide-y divide-[#0B1F4B]/10 rounded-2xl bg-white">
              {s.faq.map((f, i) => (
                <details key={i} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-semibold">
                    {f.q}<ChevronDown className="h-5 w-5 shrink-0 transition group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-[#0B1F4B]/75">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

// Onda da marca (elemento de apoio do manual).
function Wave({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 1440 40" preserveAspectRatio="none" aria-hidden>
      <path d="M0 40 V22 C 120 2 240 2 360 22 S 600 42 720 22 S 960 2 1080 22 S 1320 42 1440 22 V40 Z" fill="currentColor" />
    </svg>
  );
}

function SectionTitle({ kicker, title }: { kicker: string; title: string }) {
  return (
    <div>
      <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-[#0057D6]">{kicker}</p>
      <h2 style={display} className="mt-2 max-w-2xl text-[32px] font-extrabold leading-[1.08] tracking-[-0.02em] sm:text-[44px]">{title}</h2>
    </div>
  );
}

function PlanCard({ plan, base, canBuy, whats }: { plan: SitePlan; base: string; canBuy: boolean; whats: string | null }) {
  const nav = useNavigate();
  const [people, setPeople] = useState(plan.prices[0]?.people ?? 1);
  const price = plan.prices.find((p) => p.people === people) ?? plan.prices[0];
  const term = termLabel(plan);
  return (
    <article className="flex flex-col rounded-[26px] border border-[#0B1F4B]/10 bg-white p-6">
      <h3 style={display} className="text-[24px] font-extrabold tracking-[-0.01em]">{plan.name}</h3>
      {term && <p className="mt-1 text-[14px] font-semibold text-[#0057D6]">{term}</p>}
      {plan.summary && <p className="mt-3 text-[14px] leading-relaxed text-[#0B1F4B]/70">{plan.summary}</p>}
      <ul className="mt-4 space-y-2 text-[14px]">
        {plan.paying_people_max != null && <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0057D6]" />Até {plan.paying_people_max} pessoas pagantes, contando o titular</li>}
        {plan.child_free_age != null && <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0057D6]" />Crianças com menos de {plan.child_free_age} anos não pagam</li>}
      </ul>
      <div className="mt-auto pt-6">
        {plan.prices.length > 1 && (
          <label className="block text-[13px] font-semibold text-[#0B1F4B]/70">
            Quantas pessoas pagantes?
            <select value={people} onChange={(e) => setPeople(Number(e.target.value))} className={`${input} mt-1.5`}>
              {plan.prices.map((p) => <option key={p.id} value={p.people}>{p.people} {p.people === 1 ? 'pessoa' : 'pessoas'}</option>)}
            </select>
          </label>
        )}
        {price && <p style={display} className="mt-4 text-[34px] font-extrabold tracking-[-0.02em]">{brl(price.price_cents)}</p>}
        {canBuy && price ? (
          <button type="button" onClick={() => nav(`${base}/comprar/${plan.id}?pessoas=${price.people}`)} className={`${btnMain} mt-4 w-full`}>
            Comprar <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          wa(whats) && <a href={wa(whats, `Quero comprar o ${plan.name}`)!} className={`${btnGhost} mt-4 w-full`}><MessageCircle className="h-4 w-4" /> Comprar pelo WhatsApp</a>
        )}
      </div>
    </article>
  );
}

// ============================================================================ compra
type Dep = { name: string; birth: string; relationship: string };
const REL_OPTS: Array<[string, string]> = [['filho', 'Filho(a)'], ['conjuge', 'Esposo(a)/companheiro(a)'], ['pai', 'Pai'], ['mae', 'Mãe'], ['sogro', 'Sogro'], ['sogra', 'Sogra'], ['outro', 'Outro']];

function Checkout({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const { planId = '' } = useParams();
  const nav = useNavigate();
  const plan = data.plans.find((p) => p.id === planId);
  const initPeople = Number(new URLSearchParams(window.location.search).get('pessoas')) || plan?.prices[0]?.people || 1;
  const [people, setPeople] = useState(initPeople);
  const [h, setH] = useState({ name: '', cpf: '', email: '', phone: '', birth: '' });
  const [deps, setDeps] = useState<Dep[]>([]);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  if (!plan) return <Navigate to={base} replace />;
  const price = plan.prices.find((p) => p.people === people) ?? plan.prices[0];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!accept) { setErr('Para continuar, marque que leu e aceita o contrato e as regras.'); return; }
    setBusy(true);
    const toIso = (d: string) => { const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : d ? 'x' : ''; };
    const r = await callSite<{ code: string }>({
      action: 'checkout', site: slug, plan_id: plan.id, price_id: price.id, accept_terms: true,
      holder: { name: h.name, cpf: h.cpf, email: h.email, phone: h.phone, birth: h.birth ? toIso(h.birth) : undefined },
      dependents: deps.filter((d) => d.name.trim()).map((d) => ({ name: d.name, birth_date: d.birth ? toIso(d.birth) : undefined, relationship: d.relationship })),
    });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    rememberOrder(r.code, h.cpf.replace(/\D/g, ''));
    nav(`${base}/pedido/${r.code}`);
  };

  if (!data.can_buy) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center sm:px-6">
        <h1 style={display} className="text-3xl font-extrabold">Vendas pelo site em breve</h1>
        <p className="mt-3 text-[#0B1F4B]/75">Por enquanto, a compra é feita com a nossa equipe.</p>
        {wa(data.site.sales_whatsapp) && <a href={wa(data.site.sales_whatsapp, `Quero comprar o ${plan.name}`)!} className={`${btnMain} mt-6`}><MessageCircle className="h-4 w-4" /> Falar no WhatsApp</a>}
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 pb-20 pt-8 sm:px-6">
      <Link to={`${base}#passaportes`} className="text-[14px] font-semibold text-[#0057D6]">← Voltar aos passaportes</Link>
      <h1 style={display} className="mt-3 text-[34px] font-extrabold tracking-[-0.02em] sm:text-[44px]">Comprar {plan.name}</h1>
      <form onSubmit={submit} className="mt-8 grid gap-8 lg:grid-cols-[1fr_380px] lg:items-start">
        <div className="space-y-6">
          <Box title="Titular do passaporte" hint="Quem assina o contrato e recebe o acesso.">
            <div className="grid gap-4 sm:grid-cols-2">
              <F label="Nome completo" full><input required className={input} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} autoComplete="name" /></F>
              <F label="CPF"><input required inputMode="numeric" className={input} value={h.cpf} onChange={(e) => setH({ ...h, cpf: maskCpf(e.target.value) })} placeholder="000.000.000-00" /></F>
              <F label="Data de nascimento"><input inputMode="numeric" className={input} value={h.birth} onChange={(e) => setH({ ...h, birth: maskDate(e.target.value) })} placeholder="dd/mm/aaaa" /></F>
              <F label="Celular (WhatsApp)"><input required inputMode="tel" className={input} value={h.phone} onChange={(e) => setH({ ...h, phone: maskPhone(e.target.value) })} placeholder="(68) 99999-9999" autoComplete="tel" /></F>
              <F label="E-mail"><input required type="email" className={input} value={h.email} onChange={(e) => setH({ ...h, email: e.target.value })} autoComplete="email" /></F>
            </div>
          </Box>

          <Box title="Dependentes" hint="Opcional agora — você também pode informar depois, na conferência dos documentos.">
            <div className="space-y-3">
              {deps.map((d, i) => (
                <div key={i} className="grid gap-3 rounded-xl bg-[#F5F9FF] p-3 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-end">
                  <F label={`Nome do dependente ${i + 1}`}><input className={input} value={d.name} onChange={(e) => setDeps(deps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></F>
                  <F label="Nascimento"><input inputMode="numeric" className={input} value={d.birth} placeholder="dd/mm/aaaa" onChange={(e) => setDeps(deps.map((x, j) => (j === i ? { ...x, birth: maskDate(e.target.value) } : x)))} /></F>
                  <F label="Parentesco">
                    <select className={input} value={d.relationship} onChange={(e) => setDeps(deps.map((x, j) => (j === i ? { ...x, relationship: e.target.value } : x)))}>
                      {REL_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </F>
                  <button type="button" aria-label="Remover dependente" onClick={() => setDeps(deps.filter((_, j) => j !== i))} className="grid h-12 w-12 place-items-center rounded-xl border border-[#0B1F4B]/15 text-[#9A2A1E]"><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
              {deps.length < 20 && (
                <button type="button" onClick={() => setDeps([...deps, { name: '', birth: '', relationship: 'filho' }])} className="inline-flex items-center gap-2 text-[15px] font-semibold text-[#0057D6]">
                  <Plus className="h-4 w-4" /> Adicionar dependente
                </button>
              )}
            </div>
          </Box>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-28">
          <div className="rounded-[24px] bg-white p-6">
            <p className="text-[13px] font-bold uppercase tracking-[0.12em] text-[#0057D6]">Resumo</p>
            <p style={display} className="mt-2 text-[22px] font-extrabold">{plan.name}</p>
            {termLabel(plan) && <p className="text-[14px] text-[#0B1F4B]/70">{termLabel(plan)}</p>}
            {plan.prices.length > 1 ? (
              <label className="mt-4 block text-[13px] font-semibold text-[#0B1F4B]/70">
                Pessoas pagantes (com o titular)
                <select value={people} onChange={(e) => setPeople(Number(e.target.value))} className={`${input} mt-1.5`}>
                  {plan.prices.map((p) => <option key={p.id} value={p.people}>{p.people} {p.people === 1 ? 'pessoa' : 'pessoas'} — {brl(p.price_cents)}</option>)}
                </select>
              </label>
            ) : <p className="mt-3 text-[14px]">{price.people} {price.people === 1 ? 'pessoa' : 'pessoas'}</p>}
            <div className="mt-5 flex items-baseline justify-between border-t border-[#0B1F4B]/10 pt-4">
              <span className="text-[15px] font-semibold">Total</span>
              <span style={display} className="text-[30px] font-extrabold">{brl(price.price_cents)}</span>
            </div>
            <p className="mt-1 text-[13px] text-[#0B1F4B]/60">Pagamento por Pix.</p>

            <label className="mt-5 flex gap-3 text-[14px] leading-snug">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#0057D6]" />
              <span>
                Li e aceito {plan.contract ? <a href={plan.contract.url} target="_blank" rel="noreferrer" className="font-semibold text-[#0057D6] underline">o contrato{plan.contract.version ? ` (${plan.contract.version})` : ''}</a> : 'o contrato'} e as regras deste passaporte.
              </span>
            </label>
            {err && <p role="alert" className="mt-4 rounded-xl bg-[#FDE4E1] px-4 py-3 text-[14px] font-medium text-[#9A2A1E]">{err}</p>}
            <button type="submit" disabled={busy} className={`${btnMain} mt-5 w-full`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Gerar Pix
            </button>
            <p className="mt-3 text-[12px] leading-snug text-[#0B1F4B]/60">
              Depois do pagamento, nossa equipe confere seus dados e documentos. O acesso é liberado após essa conferência.
            </p>
          </div>
        </aside>
      </form>
    </main>
  );
}

function Box({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-[24px] bg-white p-5 sm:p-6">
      <h2 style={display} className="text-[20px] font-bold">{title}</h2>
      {hint && <p className="mt-1 text-[14px] text-[#0B1F4B]/65">{hint}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function F({ label, full, children }: { label: string; full?: boolean; children: ReactNode }) {
  return <label className={`block text-[13px] font-semibold text-[#0B1F4B]/75 ${full ? 'sm:col-span-2' : ''}`}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

// ============================================================================ pedido (Pix)
function OrderPage({ base, slug, data }: { base: string; slug: string; data: SiteData }) {
  const { code = '' } = useParams();
  const [cpf, setCpf] = useState(() => rememberedCpf(code) ?? '');
  const [asked, setAsked] = useState(() => !!rememberedCpf(code));
  const [order, setOrder] = useState<SiteOrder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  const fetchOrder = async (poll = false) => {
    const r = await callSite<{ order: SiteOrder }>({ action: 'status', site: slug, code, cpf: cpf.replace(/\D/g, ''), poll });
    if (r.ok) { setOrder(r.order); setErr(null); rememberOrder(code, cpf.replace(/\D/g, '')); } else if (!poll) { setErr(r.error); setAsked(false); }
  };
  useEffect(() => { if (asked) void fetchOrder(); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (order?.status !== 'aguardando_pagamento') return;
    timer.current = window.setInterval(() => { if (!document.hidden) void fetchOrder(true); }, 5000);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [order?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!asked) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 sm:px-6">
        <h1 style={display} className="text-3xl font-extrabold">Pedido {code}</h1>
        <p className="mt-2 text-[#0B1F4B]/70">Para ver o pedido, informe o CPF do titular.</p>
        <form onSubmit={(e) => { e.preventDefault(); setAsked(true); }} className="mt-6 space-y-3">
          <input required inputMode="numeric" className={input} value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} placeholder="000.000.000-00" />
          {err && <p role="alert" className="text-[14px] font-medium text-[#9A2A1E]">{err}</p>}
          <button type="submit" className={`${btnMain} w-full`}>Ver pedido</button>
        </form>
      </main>
    );
  }
  if (!order) return <div className="grid min-h-[50vh] place-items-center"><Loader2 className="h-8 w-8 animate-spin text-[#0057D6]" /></div>;
  const st = ORDER_STATUS[order.status];
  const copy = async () => {
    try { await navigator.clipboard.writeText(order.pix_payload ?? ''); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { /* sem permissão */ }
  };

  return (
    <main className="mx-auto max-w-2xl px-4 pb-20 pt-10 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 style={display} className="text-[30px] font-extrabold tracking-[-0.02em] sm:text-[38px]">Pedido {order.code}</h1>
        <span className={`rounded-full px-3 py-1 text-[13px] font-bold ${st.cls}`}>{st.label}</span>
      </div>
      <p className="mt-1 text-[15px] text-[#0B1F4B]/70">{order.plan_name} · {order.people} {order.people === 1 ? 'pessoa' : 'pessoas'} · <strong className="text-[#0B1F4B]">{brl(order.amount_cents)}</strong></p>

      {order.status === 'aguardando_pagamento' && order.pix_payload && (
        <section className="mt-8 rounded-[26px] bg-white p-6 text-center sm:p-8">
          <p style={display} className="text-[22px] font-bold">Pague com Pix</p>
          <p className="mt-1 text-[14px] text-[#0B1F4B]/70">Abra o app do seu banco, escolha Pix e leia o QR Code ou use o copia e cola.</p>
          {order.pix_image && <img src={`data:image/png;base64,${order.pix_image}`} alt="QR Code do Pix" className="mx-auto mt-5 h-56 w-56 rounded-xl border border-[#0B1F4B]/10" />}
          <div className="mt-5 break-all rounded-xl bg-[#F5F9FF] p-3 text-left font-mono text-[12px] leading-relaxed text-[#0B1F4B]/80">{order.pix_payload}</div>
          <button type="button" onClick={copy} className={`${btnMain} mt-4 w-full sm:w-auto`}>
            {copied ? <><Check className="h-4 w-4" /> Copiado!</> : <><Copy className="h-4 w-4" /> Copiar código Pix</>}
          </button>
          <p className="mt-4 flex items-center justify-center gap-2 text-[13px] text-[#0B1F4B]/60">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Esperando o pagamento — esta página atualiza sozinha.
          </p>
          {order.due_date && <p className="mt-1 text-[13px] text-[#0B1F4B]/60">Válido até {order.due_date.split('-').reverse().join('/')}.</p>}
        </section>
      )}

      {order.status === 'pago' && (
        <section className="mt-8 rounded-[26px] bg-[#0057D6] p-6 text-white sm:p-8">
          <CheckCircle2 className="h-10 w-10 text-[#FFC700]" />
          <p style={display} className="mt-3 text-[26px] font-extrabold">Pagamento confirmado!</p>
          <p className="mt-2 text-[15px] leading-relaxed text-white/80">
            Obrigado, {order.holder_name.split(' ')[0]}! Nossa equipe vai conferir seus dados e documentos e falar com você pelo WhatsApp.
            O acesso ao parque é liberado depois dessa conferência.
          </p>
        </section>
      )}

      {(order.status === 'expirado' || order.status === 'cancelado' || order.status === 'falhou') && (
        <section className="mt-8 rounded-[26px] bg-white p-6">
          <p className="text-[15px]">Este pedido não está mais aguardando pagamento.</p>
          <Link to={`${base}#passaportes`} className={`${btnMain} mt-4`}>Fazer um novo pedido</Link>
        </section>
      )}

      <div className="mt-8 flex flex-wrap gap-3 text-[14px]">
        <Link to={`${base}/minhas-compras`} className="font-semibold text-[#0057D6]">Minhas compras</Link>
        {wa(data.site.sales_whatsapp) && <a href={wa(data.site.sales_whatsapp, `Tenho uma dúvida sobre o pedido ${order.code}`)!} className="font-semibold text-[#0057D6]">Falar no WhatsApp</a>}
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
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const r = await callSite<{ orders: SiteOrder[] }>({ action: 'my_orders', site: slug, cpf, email });
    setBusy(false);
    if (r.ok) setRows(r.orders); else setErr(r.error);
  };
  const open = (code: string) => { rememberOrder(code, cpf.replace(/\D/g, '')); nav(`${base}/pedido/${code}`); };
  const fmt = useMemo(() => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }), []);
  return (
    <main className="mx-auto max-w-2xl px-4 pb-20 pt-10 sm:px-6">
      <h1 style={display} className="text-[34px] font-extrabold tracking-[-0.02em]">Minhas compras</h1>
      <p className="mt-2 text-[#0B1F4B]/70">Informe o CPF do titular e o e-mail usado na compra.</p>
      <form onSubmit={submit} className="mt-6 grid gap-3 sm:grid-cols-[1fr_1.3fr_auto]">
        <input required inputMode="numeric" className={input} value={cpf} onChange={(e) => setCpf(maskCpf(e.target.value))} placeholder="CPF" aria-label="CPF" />
        <input required type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail" aria-label="E-mail" />
        <button type="submit" disabled={busy} className={btnMain}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Buscar'}</button>
      </form>
      {err && <p role="alert" className="mt-4 text-[14px] font-medium text-[#9A2A1E]">{err}</p>}
      {rows && (rows.length ? (
        <ul className="mt-8 space-y-3">
          {rows.map((o) => (
            <li key={o.code}>
              <button type="button" onClick={() => open(o.code)} className="flex w-full flex-wrap items-center gap-3 rounded-2xl bg-white p-4 text-left transition hover:shadow-md">
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{o.plan_name} · {o.people} {o.people === 1 ? 'pessoa' : 'pessoas'}</p>
                  <p className="text-[13px] text-[#0B1F4B]/60">Pedido {o.code} · {fmt.format(new Date(o.created_at))}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${ORDER_STATUS[o.status].cls}`}>{ORDER_STATUS[o.status].label}</span>
                <span className="font-bold">{brl(o.amount_cents)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="mt-8 rounded-2xl bg-white p-5 text-[15px]">Nenhuma compra encontrada com esses dados.</p>)}
    </main>
  );
}

// ============================================================================ rodapé
function Footer({ base, data }: { base: string; data: SiteData }) {
  const s = data.site;
  return (
    <footer className="relative bg-[#0B2A6E] text-white">
      <Wave className="absolute -top-[39px] left-0 h-10 w-full text-[#0B2A6E]" />
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.2fr_1fr_1fr]">
        <div>
          <div className="inline-block rounded-2xl bg-white px-4 py-3"><Logo data={data} className="h-10" /></div>
          <p style={display} className="mt-4 text-[22px] font-bold">{TAGLINE}</p>
        </div>
        <div className="space-y-3 text-[15px] text-white/80">
          {wa(s.sales_whatsapp) && <a href={wa(s.sales_whatsapp)!} className="flex items-center gap-2 hover:text-white"><MessageCircle className="h-4 w-4 text-[#FFC700]" /> WhatsApp de vendas</a>}
          {s.sales_email && <a href={`mailto:${s.sales_email}`} className="flex items-center gap-2 hover:text-white"><Mail className="h-4 w-4 text-[#FFC700]" /> {s.sales_email}</a>}
          {s.address && <p className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#FFC700]" /> {s.address}</p>}
        </div>
        <div className="space-y-3 text-[15px] text-white/80">
          <a href={`${base}#passaportes`} className="block hover:text-white">Passaportes</a>
          <Link to={`${base}/minhas-compras`} className="block hover:text-white">Minhas compras</Link>
        </div>
      </div>
      <p className="border-t border-white/10 px-4 py-5 text-center text-[12px] text-white/50">© {new Date().getFullYear()} {data.org.name}</p>
    </footer>
  );
}
