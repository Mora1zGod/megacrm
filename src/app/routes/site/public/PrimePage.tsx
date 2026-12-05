// Página do AMAI PRIME (= Home): capa + painel de contratação (etapa 1). Reprodução de amaipark.com/amai-prime (pacote 02/12/2026).
// Preço, lote, vigência, limite de pessoas e idade de gratuidade vêm do plano em Planos e passaportes (vitrine soc_public_plans).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlarmClock, ArrowRight, Barcode, CalendarDays, Check, ChevronLeft, CircleCheck, Coins, CreditCard, Flame, Lock, PiggyBank, Star, UserRound, UsersRound } from 'lucide-react';
import { brl, carneSplit, pixPrice, saveDraft, loadDraft, type SiteData, type SitePlan, type SitePrice } from '../siteApi';
import { fill, safeMedia, type SiteContent, type Tokens } from '../siteContent';
import { WhatsIcon, wa, WA_HELLO } from './SiteChrome';

type Method = 'pix' | 'card' | 'carne';

export function payInfo(data: SiteData) {
  const p = data.payments ?? { pix: data.can_buy, card: false, card_max_installments: 1, pix_discount_pct: 0 };
  return { pix: !!p.pix, card: !!p.card, maxInst: Math.max(1, p.card_max_installments || 1), pct: p.pix_discount_pct || 0, carne: p.carne ?? null };
}

// "*PRIME*" vira destaque amarelo
export function Rich({ text, hl = 'text-[#f6c60e]' }: { text: string; hl?: string }) {
  const parts = text.split(/(\*[^*]+\*)/g);
  return <>{parts.map((p, i) => (p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <span key={i} className={hl}>{p.slice(1, -1)}</span> : <span key={i}>{p}</span>))}</>;
}

export function PrimePage({ base, data, content, plan, tokens }: { base: string; data: SiteData; content: SiteContent; plan: SitePlan | null; tokens: Tokens }) {
  const c = content.prime;
  const heroImg = safeMedia(c.hero_image) ?? '/site/img/complexo-toboaguas.jpg';
  const title = (c.title || plan?.name || 'AMAI PRIME').trim();
  const [first, ...rest] = title.split(' ');
  const lote = tokens.lote;
  const chips = c.chips.map((x) => fill(x, tokens)).filter((x): x is string => !!x);
  const sub = fill(c.subtitle, tokens);
  const txt = fill(c.text, tokens);
  const badge = fill(c.badge_title, tokens);
  return (
    <main className="flex-1">
      <section className="relative isolate overflow-hidden bg-[#08306f] text-white lg:flex lg:min-h-[calc(100svh-89px)] lg:items-center">
        <div className="absolute inset-0 -z-10">
          <img src={heroImg} alt={c.hero_image_alt || ''} className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: c.hero_focus || '50% 50%' }} />
          <div className="absolute inset-0 bg-gradient-to-b from-[#08306f] via-[#0a46b0]/85 to-[#0057d6]/20 lg:bg-gradient-to-r lg:from-[#08306f] lg:via-[#0a46b0]/85 lg:to-[#0057d6]/5" />
        </div>
        <div className="mx-auto flex w-full max-w-7xl flex-col items-start px-5 py-14 sm:px-8 sm:py-[4.5rem]">
          <div className="flex flex-wrap items-center gap-2">
            {c.tag && (
              <span className="flex items-center gap-2 rounded-full bg-[#f6c60e] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0a2350] lg:px-5 lg:py-2 lg:text-[13px]">
                <Star className="h-3.5 w-3.5" />{c.tag}
              </span>
            )}
            {lote && (
              <span className="flex items-center gap-1.5 rounded-full bg-[#e5402f] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-white lg:px-5 lg:py-2 lg:text-[13px]">
                <Flame className="h-3.5 w-3.5" />{lote}º lote - vagas limitadas
              </span>
            )}
          </div>
          <h1 className="mt-5 max-w-2xl text-[2.1rem] leading-[1.06] !text-white sm:text-[2.9rem] lg:mt-7 lg:max-w-4xl lg:text-[4rem] xl:text-[4.75rem]">
            <span className="font-extrabold">{first} </span>
            {rest.length > 0 && <span className="font-extrabold text-[#f6c60e]">{rest.join(' ')}</span>}
            {sub && <span className="block text-[1.6rem] font-bold leading-tight sm:text-[2.1rem] lg:mt-1 lg:text-[2.6rem] xl:text-[3.1rem]">{sub}</span>}
          </h1>
          {txt && <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-white/80 lg:mt-5 lg:max-w-2xl lg:text-lg xl:text-xl">{txt}</p>}
          {chips.length > 0 && (
            <ul className="mt-6 flex flex-wrap gap-2.5 lg:mt-7 lg:gap-3">
              {chips.map((x) => (
                <li key={x} className="flex items-center gap-1.5 rounded-full border border-white/25 px-3 py-1.5 text-[12px] font-medium text-white/85 lg:gap-2 lg:px-4 lg:py-2 lg:text-[15px]">
                  <Check className="h-3.5 w-3.5 text-[#f6c60e] lg:h-4 lg:w-4" strokeWidth={2.5} />{x}
                </li>
              ))}
            </ul>
          )}
          <HeroOffer data={data} plan={plan} />
          <div className="mt-6 max-sm:w-full lg:mt-8">
            <Link to={`${base}/#simular`} className="group inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-7 py-4 font-display text-base font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] max-sm:w-full max-sm:bg-gradient-to-b max-sm:from-[#ff8a1f] max-sm:to-[#f2600f] max-sm:text-lg max-sm:text-white max-sm:shadow-[0_12px_26px_-12px_rgba(242,96,15,0.95)] lg:px-10 lg:py-5 lg:text-xl">
              {fill(c.cta, tokens) ?? 'Garantir o meu'}<ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
          {c.secure_note && <p className="mt-4 flex items-center gap-1.5 text-xs text-white/60 max-sm:w-full max-sm:justify-center lg:text-sm"><Lock className="h-3.5 w-3.5" />{c.secure_note}</p>}
        </div>
        {badge && (
          <div className="pointer-events-none absolute bottom-8 right-8 hidden h-32 w-32 flex-col items-center justify-center rounded-full bg-[#0a3d99] text-center ring-4 ring-white/20 lg:right-28 lg:flex">
            <CalendarDays className="h-5 w-5 text-[#f6c60e]" />
            <p className="mt-1 font-display text-xl font-extrabold leading-none text-white">{badge}</p>
            {c.badge_text && <p className="px-3 text-[10px] leading-tight text-white/75">{c.badge_text}</p>}
          </div>
        )}
      </section>
      <Contratacao base={base} data={data} content={content} plan={plan} tokens={tokens} />
    </main>
  );
}

function Contratacao({ base, data, content, plan, tokens }: { base: string; data: SiteData; content: SiteContent; plan: SitePlan | null; tokens: Tokens }) {
  const c = content.prime;
  const nav = useNavigate();
  const pay = payInfo(data);
  const maxP = plan?.prices.length ? Math.max(...plan.prices.map((p) => p.people)) : 0;
  const slots = useMemo(() => Array.from({ length: maxP }, (_, i) => i + 1), [maxP]);
  const byPeople = useMemo(() => new Map((plan?.prices ?? []).map((p) => [p.people, p] as [number, SitePrice])), [plan]);
  const draft = loadDraft();
  const [people, setPeople] = useState<number>(() => (draft && draft.plan_id === plan?.id && byPeople.has(draft.people) ? draft.people : byPeople.has(BEST_PEOPLE) ? BEST_PEOPLE : plan?.prices[0]?.people ?? 1));
  const [method, setMethod] = useState<Method>(() => (draft?.method === 'card' && pay.card ? 'card' : draft?.method === 'carne' && pay.carne ? 'carne' : pay.pix ? 'pix' : 'card'));
  useEffect(() => { if (!pay.pix && pay.card) setMethod('card'); if (!pay.card && pay.pix) setMethod('pix'); }, [pay.pix, pay.card]);
  const price = byPeople.get(people) ?? null;
  const canPay = data.can_buy && (pay.pix || pay.card) && !!price;
  const alertTitle = fill(c.alert_title, tokens);
  const alertText = fill(c.alert_text, tokens);
  const question = fill(c.question, tokens);
  const free = plan?.child_free_age != null ? `Crianças com menos de ${tokens.idade_gratis} não pagam.` : null;

  // Celular: ao escolher as pessoas, a tela desce sozinha para a forma de pagamento; ao escolher o pagamento, para o "Continuar"
  // (pedido do Gabriel, 03/12/2026 — sem precisar arrastar o dedo). No computador tudo já cabe na tela.
  const payRef = useRef<HTMLDivElement>(null);
  const goRef = useRef<HTMLDivElement>(null);
  const glide = (el: HTMLElement | null, block: ScrollLogicalPosition) => {
    if (!el || !window.matchMedia('(max-width: 1023px)').matches) return;
    window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block }), 60);
  };
  const pickPeople = (n: number) => { setPeople(n); glide(payRef.current, 'start'); };
  // celular em 2 passos (05/12/2026): quantas pessoas → forma de pagamento; volta ao topo do simulador a cada troca
  const [mStep, setMStep] = useState<'people' | 'pay'>('people');
  const topOfSim = () => window.setTimeout(() => document.getElementById('simular')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
  const toPay = () => { setMStep('pay'); topOfSim(); };
  const toPeople = () => { setMStep('people'); topOfSim(); };
  const pickMethod = (m: Method) => { setMethod(m); glide(goRef.current, 'center'); };
  const go = () => {
    if (!plan || !price || !canPay) return;
    const prev = loadDraft();
    saveDraft({ plan_id: plan.id, price_id: price.id, people, method, holder: prev?.holder });
    nav(`${base}/comprar/dados`);
  };

  const best = byPeople.has(BEST_PEOPLE) ? BEST_PEOPLE : null;
  const isBest = best != null && people === best;
  const deps = people - 1;
  const familyLine = people <= 1 ? 'Individual' : null;
  const cardSub = price ? (pay.maxInst > 1 ? `Em até ${pay.maxInst}x de ${brl(Math.ceil(price.price_cents / pay.maxInst))} sem juros` : `À vista: ${brl(price.price_cents)}`) : '';
  const goLabel = `Continuar com ${people} ${people === 1 ? 'pessoa' : 'pessoas'}`;
  const inst = pay.card ? pay.maxInst : 1;
  const months = planMonths(plan);
  const perMonth = price && months ? Math.round(price.price_cents / people / months) : null;
  const Continue = ({ className = '' }: { className?: string }) => (
    <button type="button" onClick={go} disabled={!canPay}
      className={`flex w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#f6c60e] px-6 py-3.5 font-display text-lg font-bold text-[#0a2350] shadow-[0_10px_24px_-12px_rgba(246,198,14,0.9)] transition-colors hover:bg-[#ffdf6b] disabled:cursor-not-allowed disabled:opacity-50 lg:text-xl ${className}`}>
      {goLabel}<ArrowRight className="h-5 w-5" strokeWidth={2.5} />
    </button>
  );
  const title2 = (
    <>{plan ? <span className="block">{plan.name}</span> : null}
      {familyLine ? <span className="block">{familyLine}</span>
        : <span className="block">Família <span className="rounded-md bg-[#f6c60e] px-1.5 box-decoration-clone">até {people} pessoas</span></span>}</>
  );
  const payOptions = !data.can_buy || !(pay.pix || pay.card) ? null : (
    <>
      {pay.pix && price && (
        <PayOption className="max-lg:order-2" icon={<PixIcon className="h-6 w-6 text-[#32bcad]" />} badge={pay.pct > 0 ? `${String(pay.pct).replace('.', ',')}% de desconto` : undefined} on={method === 'pix'} onClick={() => pickMethod('pix')} title="PIX à vista"
          sub="Pagamento à vista" total={`Total: ${brl(pixPrice(price.price_cents, pay.pct))}`} />
      )}
      {pay.card && price && (
        <PayOption className="max-lg:order-1" icon={<CreditCard className="h-6 w-6 text-[#1b5fc8] max-sm:text-[#7fb2ff]" />} on={method === 'card'} onClick={() => pickMethod('card')} title="Cartão de crédito" sub={cardSub} />
      )}
      {pay.carne && price && (() => {
        const k = carneSplit(price.price_cents, pay.carne.entry_pct, pay.carne.installments);
        return (
          <PayOption className="max-lg:order-3" icon={<Barcode className="h-6 w-6 text-[#0a2350] max-sm:text-white" />} on={method === 'carne'} onClick={() => pickMethod('carne')} title="Carnê de boleto"
            sub={`Entrada de ${String(k.pct).replace('.', ',')}% à vista + saldo em até ${k.n}x no boleto`}
            detail={method === 'carne' ? `Entrada de ${String(k.pct).replace('.', ',')}%: ${brl(k.entry)} + ${k.n}x de ${brl(k.each)}` : undefined} />
        );
      })()}
    </>
  );
  const closed = (
    <div className="rounded-[1.5rem] border-2 border-dashed border-[#d3e2f0] px-4 py-4 text-sm text-[#12243d]/70">
      {content.checkout.sales_closed_text}
      {wa(data.site.sales_whatsapp) && (
        <a href={wa(data.site.sales_whatsapp, WA_HELLO)!} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#25D366] px-4 py-2 text-xs font-bold text-white">
          <WhatsIcon className="h-4 w-4" />Falar no WhatsApp
        </a>
      )}
    </div>
  );
  const bestTag = (cls = '', label = 'Melhor custo-benefício') => (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#f6c60e] font-display font-extrabold uppercase text-[#0a2350] ${cls}`}><Star className="h-[1em] w-[1em]" strokeWidth={2.6} />{label}</span>
  );

  return (
    <section id="simular" className="scroll-mt-24 bg-[#f4f8fc] pb-8 pt-4 max-sm:scroll-mt-16 max-sm:bg-gradient-to-b max-sm:from-[#08245a] max-sm:to-[#0a2f6b] sm:py-12 lg:flex lg:min-h-[calc(100svh-89px)] lg:items-center lg:py-4">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8">
        <div className="flex flex-col gap-4 sm:gap-6 lg:gap-4">
          <div className="flex justify-center lg:[@media(max-height:960px)]:hidden">
            <ol className="flex items-center gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[['1', 'Escolha o plano'], ['2', 'Seus dados'], ['3', 'Confira e assine']].map(([n, l], i) => (
                <li key={n} className="flex shrink-0 items-center gap-1">
                  <span className={`flex items-center gap-2 rounded-full text-xs font-bold transition-colors ${i === 0 ? 'bg-[#1b5fc8] px-3 py-1.5 text-white max-sm:bg-[#f6c60e] max-sm:text-[#0a2350]' : 'p-0.5 text-[#12243d]/40 max-sm:text-white/60 sm:px-3 sm:py-1.5'}`} aria-current={i === 0 ? 'step' : undefined}>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums ${i === 0 ? 'bg-white/20 max-sm:bg-[#0a2350] max-sm:text-white' : 'bg-[#e7f1fa] max-sm:bg-white/15'}`}>{n}</span>
                    <span className={i === 0 ? '' : 'hidden sm:inline'}>{l}</span>
                  </span>
                  {i < 2 && <span className="h-px w-1.5 shrink-0 bg-[#d3e2f0] sm:w-3" aria-hidden="true" />}
                </li>
              ))}
            </ol>
          </div>

          {c.alert_visible && alertText && (
            <div data-mstep={mStep} className="max-sm:data-[mstep=pay]:hidden flex items-center gap-3 rounded-[1.25rem] border-2 border-[#f07c1e]/35 bg-gradient-to-r from-[#fff1e3] via-[#fde7d6] to-[#fff1e3] px-3 py-2.5 text-left max-sm:border-white/20 max-sm:from-white/[0.06] max-sm:via-white/[0.06] max-sm:to-white/[0.06] sm:gap-5 sm:rounded-[1.5rem] sm:px-6 sm:py-3.5 lg:py-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f07c1e] text-white shadow-[0_6px_18px_-6px_rgba(240,124,30,0.7)] ring-[3px] ring-[#f07c1e]/20 sm:h-14 sm:w-14 sm:ring-4 lg:h-12 lg:w-12">
                <AlarmClock className="h-5 w-5 sm:h-7 sm:w-7 lg:h-6 lg:w-6" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                {(alertTitle || c.alert_highlight) && (
                  <p className="font-display text-[13.5px] font-extrabold leading-tight text-[#0a2350] max-sm:text-white sm:text-xl">{alertTitle} {c.alert_highlight && <span className="text-[#f07c1e]">{c.alert_highlight}</span>}</p>
                )}
                <p className="mt-0.5 text-xs leading-snug text-[#0a2350]/85 max-sm:text-white/85 sm:mt-1 sm:text-[15px]">
                  {alertText}
                  {c.alert_small && <span className="ml-1 inline text-[#12243d]/70 max-sm:text-white/60">{c.alert_small}</span>}
                </p>
              </div>
            </div>
          )}

          {question && (
            <div className={`flex items-center justify-center gap-3 text-center sm:gap-5 ${mStep === 'pay' ? 'max-sm:hidden' : ''}`}>
              <Spark className="hidden h-8 w-8 shrink-0 text-[#f6c60e] sm:block" />
              <h2 className="text-[1.5rem] font-extrabold leading-tight text-[#0a2350] max-sm:text-[1.3rem] max-sm:!text-white sm:text-3xl lg:text-[2.1rem]"><Rich text={question} hl="" /></h2>
              <Spark className="hidden h-8 w-8 shrink-0 -scale-x-100 text-[#f6c60e] sm:block" />
            </div>
          )}

          {!plan ? (
            <div className="rounded-[1.5rem] bg-white p-6 text-center text-sm text-[#12243d]/70">Nenhum passaporte à venda pelo site neste momento.</div>
          ) : (
            <>
              {/* ================= celular (até 640 px), tema escuro — modelo do Gabriel 05/12/2026: 1) quantas pessoas, 2) forma de pagamento */}
              <div className="flex flex-col gap-3.5 sm:hidden">
                {mStep === 'people' ? (<>
                  <ul className="grid grid-cols-3 gap-2.5">
                    {slots.map((n) => {
                      const on = n === people; const avail = byPeople.has(n); const rec = n === best;
                      const Icon = n === 1 ? UserRound : UsersRound;
                      return (
                        <li key={n} className="relative">
                          <button type="button" aria-pressed={on} disabled={!avail} onClick={() => setPeople(n)}
                            className={`relative flex h-[92px] w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 text-center text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${rec ? 'pb-3' : ''} ${on
                              ? 'border-[#f6c60e] bg-gradient-to-b from-[#ff8a1f] to-[#f26a0f] shadow-[0_0_0_3px_rgba(246,198,14,0.25),0_12px_24px_-10px_rgba(242,106,15,0.9)]'
                              : 'border-white/15 bg-white/[0.06] hover:border-white/40'}`}>
                            <Icon className="h-5 w-5" strokeWidth={1.9} />
                            <span className="font-display text-[1.7rem] font-extrabold leading-none tabular-nums">{n}</span>
                            <span className="text-[13px] font-semibold leading-tight">{n === 1 ? 'pessoa' : 'pessoas'}</span>
                            {on && <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-white text-[#f26a0f]"><Check className="h-4 w-4" strokeWidth={3} /></span>}
                          </button>
                          {rec && <span className="pointer-events-none absolute inset-x-1 -bottom-2 flex justify-center">{bestTag('px-2 py-0.5 text-[10px]', 'Recomendado')}</span>}
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-1 rounded-2xl border-2 border-[#f6c60e] bg-[#0b2a63] p-3 text-white shadow-[0_0_24px_-8px_rgba(246,198,14,0.45)]">
                    <div className="flex items-center gap-3">
                      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#f6c60e] text-[#0a2350]"><UsersRound className="h-6 w-6" strokeWidth={2} /></span>
                      <p className="min-w-0 font-display text-[16px] font-extrabold leading-tight">{title2}</p>
                    </div>
                    <ul className="mt-2 grid gap-0.5 pl-1 text-[13px] text-white/90">
                      {tokens.vigencia && <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#5fd35a]" strokeWidth={3} />{tokens.vigencia} de acesso</li>}
                      <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#5fd35a]" strokeWidth={3} />{deps > 0 ? `Titular + ${deps} ${deps === 1 ? 'dependente' : 'dependentes'}` : 'Só o titular'}</li>
                      {isBest && <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#5fd35a]" strokeWidth={3} />Mais economia para sua família</li>}
                      {free && <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#5fd35a]" strokeWidth={3} />{free}</li>}
                    </ul>
                    {price && (
                      <div className="mt-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2.5">
                        <div className="min-w-0">
                          {inst > 1 ? (<>
                            <p className="font-display text-[15px] font-extrabold leading-none">{inst}x de</p>
                            <p className="font-display text-[1.45rem] font-extrabold leading-tight text-[#f6c60e] tabular-nums">{brl(Math.ceil(price.price_cents / inst))}</p>
                            <p className="text-xs text-white/75">sem juros</p>
                          </>) : (<>
                            <p className="text-xs text-white/75">Total</p>
                            <p className="font-display text-[1.35rem] font-extrabold leading-tight text-[#f6c60e] tabular-nums">{brl(price.price_cents)}</p>
                          </>)}
                        </div>
                        <span className="h-12 w-px bg-white/20" aria-hidden="true" />
                        <div className="flex min-w-0 items-center gap-2">
                          <Coins className="h-7 w-7 shrink-0 text-[#f6c60e]" strokeWidth={1.8} />
                          {perMonth != null ? (
                            <div className="min-w-0">
                              <p className="font-display text-[1.2rem] font-extrabold leading-tight text-[#ff8a1f] tabular-nums">{brl(perMonth)}</p>
                              <p className="text-[12px] leading-tight text-white/85">por pessoa/mês</p>
                            </div>
                          ) : (
                            <div className="min-w-0">
                              <p className="text-xs text-white/75">Total:</p>
                              <p className="font-display text-[1.1rem] font-extrabold leading-tight text-[#ff8a1f] tabular-nums">{brl(price.price_cents)}</p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  <button type="button" onClick={() => toPay()} disabled={!price}
                    className="flex w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-b from-[#ff8a1f] to-[#f2600f] px-6 py-4 font-display text-lg font-bold text-white shadow-[0_12px_26px_-12px_rgba(242,96,15,0.95)] disabled:opacity-50">
                    {goLabel}<ArrowRight className="h-5 w-5" strokeWidth={2.5} />
                  </button>
                </>) : (<>
                  <button type="button" onClick={() => toPeople()} className="-mb-1 inline-flex w-fit cursor-pointer items-center gap-1 text-sm font-semibold text-white/80"><ChevronLeft className="h-5 w-5" />Trocar a quantidade</button>
                  <div className="rounded-2xl border-2 border-[#f6c60e] bg-[#0b2a63] p-3 text-white">
                    <div className="flex items-center gap-3">
                      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#fde7d3] text-[#f26a0f]"><UsersRound className="h-7 w-7" strokeWidth={2} /></span>
                      <span className="h-12 w-px bg-white/20" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[13px] text-white/80">Plano selecionado</p>
                        <p className="font-display text-[1.7rem] font-extrabold leading-none text-[#f6c60e]">{people} {people === 1 ? 'pessoa' : 'pessoas'}</p>
                        <p className="mt-0.5 text-[14px] text-white/90">{deps > 0 ? `Titular + ${deps} ${deps === 1 ? 'dependente' : 'dependentes'}` : 'Só o titular'}</p>
                      </div>
                    </div>
                    {price && (
                      <div className="mt-3 grid grid-cols-2 overflow-hidden rounded-xl bg-[#fff6e0]">
                        <div className="bg-[#f6c60e] px-3 py-2.5 text-[#0a2350] [clip-path:polygon(0_0,100%_0,92%_100%,0_100%)]">
                          {inst > 1 ? (<>
                            <p className="font-display text-[15px] font-extrabold leading-none">{inst}x de</p>
                            <p className="font-display text-[1.4rem] font-extrabold leading-tight tabular-nums">{brl(Math.ceil(price.price_cents / inst))}</p>
                            <p className="text-xs">sem juros</p>
                          </>) : <p className="font-display text-lg font-extrabold">À vista</p>}
                        </div>
                        <div className="flex items-center gap-2 px-2 py-2.5">
                          <Coins className="h-7 w-7 shrink-0 text-[#f26a0f]" strokeWidth={1.8} />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#0a2350]">{tokens.vigencia ? 'Total anual:' : 'Total:'}</p>
                            <p className="font-display text-[1.1rem] font-extrabold leading-tight text-[#f26a0f] tabular-nums">{brl(price.price_cents)}</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  <div ref={payRef}>
                    <p className="font-display text-lg font-extrabold text-white">Como você prefere pagar?</p>
                    {payOptions ? <div role="radiogroup" aria-label="Forma de pagamento" className="mt-2 flex flex-col gap-2">{payOptions}</div> : <div className="mt-2">{closed}</div>}
                  </div>
                  <div ref={goRef}>
                    <button type="button" onClick={go} disabled={!canPay}
                      className="flex w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-b from-[#ff8a1f] to-[#f2600f] px-6 py-4 font-display text-lg font-bold text-white shadow-[0_12px_26px_-12px_rgba(242,96,15,0.95)] disabled:cursor-not-allowed disabled:opacity-50">
                      Continuar para meus dados<ArrowRight className="h-5 w-5" strokeWidth={2.5} />
                    </button>
                    {c.secure_note && <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-white/70"><Lock className="h-3.5 w-3.5" />{c.secure_note}</p>}
                  </div>
                </>)}
              </div>

              {/* ================= tablet/computador: painel azul com as pílulas e o cartão branco em 3 colunas */}
              <div className="hidden rounded-[2rem] bg-[#0a2f6b] px-5 pb-5 pt-10 shadow-[0_24px_60px_-30px_rgba(10,35,80,0.7)] sm:block lg:px-6 lg:pb-5 lg:pt-9">
                <p className="pb-3 text-[13px] font-bold uppercase tracking-[0.12em] text-white/70 lg:-mt-3 lg:pb-2 lg:pl-1">Quantas pessoas</p>
                <ul className="grid auto-cols-fr grid-flow-col gap-2 lg:gap-3">
                  {slots.map((n) => {
                    const on = n === people; const avail = byPeople.has(n); const rec = n === best;
                    return (
                      <li key={n} className="relative">
                        {rec && <span className="absolute -top-[2.1rem] left-1/2 z-10 flex -translate-x-1/2 flex-col items-center">
                          {bestTag('px-3 py-1.5 text-[11px] shadow-[0_6px_16px_-6px_rgba(0,0,0,0.5)] lg:px-4 lg:text-[13px]')}
                        </span>}
                        <button type="button" aria-pressed={on} disabled={!avail} title={avail ? undefined : 'Indisponível no lote atual'}
                          aria-label={n === 1 ? 'Só você, o titular' : `Você e mais ${n - 1} ${n - 1 === 1 ? 'dependente' : 'dependentes'}`}
                          onClick={() => pickPeople(n)}
                          className={`relative flex h-[60px] w-full cursor-pointer flex-col items-center justify-center rounded-[1.25rem] border-[3px] px-1 text-center font-display transition-colors disabled:cursor-not-allowed disabled:opacity-40 lg:h-[62px] ${on
                            ? 'border-[#f6c60e] bg-[#0a2f6b] text-white shadow-[0_0_0_4px_rgba(246,198,14,0.25)]'
                            : 'border-transparent bg-white text-[#0a2350] hover:border-[#f6c60e]/60'}`}>
                          <span className="text-[15px] font-extrabold leading-tight lg:text-[19px]">{n === 1 ? 'Só você' : `Você + ${n - 1}`}</span>
                          {on && <span className="text-[12px] font-bold leading-tight text-[#f6c60e] lg:text-[14px]">({n} {n === 1 ? 'pessoa' : 'pessoas'})</span>}
                          {on && <span className="absolute -right-2 -top-2.5 grid h-7 w-7 place-items-center rounded-full bg-[#f6c60e] text-[#0a2350] shadow"><Check className="h-4 w-4" strokeWidth={3.2} /></span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-[13px] text-white/75">
                  <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[14px] text-white">
                    <UserRound className="h-4 w-4" />Seu {first(plan.name)} terá <strong className="font-bold text-[#f6c60e]">{people} {people === 1 ? 'pessoa' : 'pessoas'}</strong> no total.
                  </span>
                  <span>Máximo: {maxP} pessoas, incluindo o titular.</span>
                </p>

                <div className="mt-3 grid gap-4 rounded-[1.5rem] bg-white p-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)] lg:gap-5 lg:p-5">
                  <div className="flex flex-col gap-3">
                    <div className="rounded-[1.25rem] border border-[#d3e2f0] p-4">
                      <p className="flex items-center gap-1.5 text-[13px] font-extrabold uppercase tracking-wide text-[#ef5b35]"><Check className="h-4 w-4" strokeWidth={3} />Plano selecionado</p>
                      <p className="mt-2 font-display text-[1.45rem] font-extrabold leading-[1.15] text-[#0a2350] lg:text-[1.6rem]">{title2}</p>
                      <ul className="mt-3 grid gap-1.5 text-[15px] text-[#0a2350]">
                        <li className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#2b8a26]" strokeWidth={3} />{deps > 0 ? `Titular + ${deps} ${deps === 1 ? 'dependente' : 'dependentes'}` : 'Só o titular'}</li>
                        {isBest && <li className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#2b8a26]" strokeWidth={3} /><span className="rounded bg-[#43a83c]/12 px-1 font-bold box-decoration-clone">O melhor custo-benefício para sua família</span></li>}
                        {free && <li className="flex items-start gap-2 text-[13px] font-semibold text-[#2b8a26]"><Check className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={3} />{free}</li>}
                      </ul>
                      <p className="mt-3 flex items-center justify-between rounded-lg bg-[#e7f1fa] px-3 py-2 text-[15px]">
                        <span className="text-[#12243d]/75">Lote atual</span><span className="font-bold text-[#0a2350]">{price?.lote != null ? `Lote ${price.lote}` : '—'}</span>
                      </p>
                      <p className="mt-1.5 flex items-center justify-between px-3 text-[15px]">
                        <span className="text-[#12243d]/65">Valor de tabela</span>
                        <span className={`font-bold tabular-nums ${method === 'pix' && pay.pct > 0 ? 'text-[#12243d]/55 line-through' : 'text-[#0a2350]'}`}>{price ? brl(price.price_cents) : '—'}</span>
                      </p>
                    </div>
                    <div className="hidden lg:block"><Continue /></div>
                  </div>
                  <div>
                    <p className="font-display text-[17px] font-extrabold text-[#0a2350]">Como você prefere pagar?</p>
                    {payOptions ? (
                      <div role="radiogroup" aria-label="Forma de pagamento" className="mt-3 flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:items-start">
                        {payOptions}
                        <div className="hidden rounded-[1.25rem] bg-[#fff6e0] p-4 lg:block">
                          <p className="flex items-center gap-3 font-display text-[15px] font-extrabold uppercase leading-tight text-[#0a2350]">
                            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#f6c60e] text-[#0a2350]"><PiggyBank className="h-6 w-6" strokeWidth={1.9} /></span>
                            {isBest ? 'Por que é o melhor custo-benefício?' : 'Por que vale a pena?'}
                          </p>
                          <ul className="mt-3 grid gap-1.5 text-[14px] text-[#0a2350]">
                            <li className="flex items-start gap-2"><CircleCheck className="mt-px h-5 w-5 shrink-0 fill-[#43a83c] text-white" />Mais pessoas, menor custo por pessoa.</li>
                            <li className="flex items-start gap-2"><CircleCheck className="mt-px h-5 w-5 shrink-0 fill-[#43a83c] text-white" />Ideal para a família toda aproveitar.</li>
                            {tokens.vigencia && <li className="flex items-start gap-2"><CircleCheck className="mt-px h-5 w-5 shrink-0 fill-[#43a83c] text-white" />{tokens.vigencia} de acesso e economia real.</li>}
                          </ul>
                        </div>
                      </div>
                    ) : <div className="mt-3">{closed}</div>}
                    <div className="mt-4 lg:hidden"><Continue /></div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

// Faixa padrão do simulador: 4 pessoas (05/12/2026, Gabriel — "estratégia pra estimular a venda, de fato é mais barato").
// Se o plano não tiver preço para 4, cai no menor número de pessoas vendido. O selo "Melhor custo-benefício" vai nessa opção.
const BEST_PEOPLE = 4;
// meses de vigência do plano (para o "por pessoa/mês"); vitalício/sem prazo = null (não mostra)
function planMonths(plan: SitePlan | null): number | null {
  if (!plan?.term_value) return null;
  if (plan.term_kind === 'meses') return plan.term_value;
  if (plan.term_kind === 'anos_inauguracao') return plan.term_value * 12;
  return null;
}

// Cartão "Recomendado" na capa do celular (05/12/2026, modelo do Gabriel): 4 pessoas, parcela, total e quanto sai por pessoa/mês.
// Só aparece se o plano vende para 4 pessoas; valores sempre de Planos e passaportes.
function HeroOffer({ data, plan }: { data: SiteData; plan: SitePlan | null }) {
  const pr = plan?.prices.find((x) => x.people === BEST_PEOPLE);
  if (!plan || !pr) return null;
  const pay = payInfo(data);
  const inst = pay.card ? pay.maxInst : 1;
  const months = planMonths(plan);
  const perMonth = months ? Math.round(pr.price_cents / BEST_PEOPLE / months) : null;
  return (
    <div className="relative mt-8 w-full rounded-2xl border-2 border-[#f6c60e] bg-[#0a2a66]/90 px-3 pb-3 pt-6 shadow-[0_0_26px_-6px_rgba(246,198,14,0.55)] backdrop-blur sm:hidden">
      <span className="absolute -top-4 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#f6c60e] px-4 py-1.5 font-display text-[13px] font-extrabold uppercase text-[#0a2350] shadow"><Star className="h-4 w-4" strokeWidth={2.6} />Recomendado</span>
      <div className="flex items-center justify-center gap-4">
        <UsersRound className="h-11 w-11 text-white" strokeWidth={1.7} />
        <span className="h-10 w-px bg-white/30" aria-hidden="true" />
        <p className="font-display leading-none"><span className="block text-lg font-bold text-white">Para</span><span className="block text-[2rem] font-extrabold text-[#f6c60e]">{BEST_PEOPLE} pessoas</span></p>
      </div>
      <div className="mt-3 rounded-xl bg-[#fff6e0] px-3 py-2.5 text-[#0a2350]">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="min-w-0">
            {inst > 1 ? (<>
              <p className="font-display text-[15px] font-extrabold leading-none">{inst}x de</p>
              <p className="font-display text-[1.45rem] font-extrabold leading-tight tabular-nums">{brl(Math.ceil(pr.price_cents / inst))}</p>
              <p className="text-xs font-semibold">sem juros</p>
            </>) : <p className="font-display text-lg font-extrabold">À vista</p>}
          </div>
          <span className="h-12 w-px bg-[#0a2350]/20" aria-hidden="true" />
          <div className="flex min-w-0 items-center gap-2">
            <Coins className="h-7 w-7 shrink-0 text-[#f26a0f]" strokeWidth={1.8} />
            <div className="min-w-0">
              <p className="text-xs font-semibold">Total:</p>
              <p className="font-display text-[1.1rem] font-extrabold leading-tight text-[#f26a0f] tabular-nums">{brl(pr.price_cents)}</p>
              {months && <p className="text-[11px] text-[#12243d]/70">({months} meses)</p>}
            </div>
          </div>
        </div>
        {perMonth != null && (
          <p className="mt-2 flex items-center justify-center gap-1.5 rounded-lg bg-[#43a83c]/12 px-2 py-1.5 text-[13px]">
            <UserRound className="h-4 w-4 text-[#2b8a26]" />Equivale a <b className="font-extrabold text-[#2b8a26] tabular-nums">{brl(perMonth)}</b> por pessoa/mês
          </p>
        )}
      </div>
    </div>
  );
}

function Spark({ className }: { className?: string }) {
  return <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" aria-hidden="true" className={className}><path d="M20 6 26 3M22 16h8M20 26l6 3" /></svg>;
}

const first = (name: string) => name.split(' ').slice(0, 2).join(' ').replace(/^AMAI /, '') || name;

function PixIcon({ className }: { className?: string }) {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}><path d="M12 2.6 7.9 6.7a2.4 2.4 0 0 1 1.7.7L12 9.8l2.4-2.4a2.4 2.4 0 0 1 1.7-.7zM5.6 8.2 2.6 11.2a1.1 1.1 0 0 0 0 1.6l3 3h1.3a1.6 1.6 0 0 0 1.1-.5l2.4-2.4a1.4 1.4 0 0 1 2 0l2.4 2.4a1.6 1.6 0 0 0 1.1.5h1.5l3-3a1.1 1.1 0 0 0 0-1.6l-3-3h-1.5a1.6 1.6 0 0 0-1.1.5l-2.4 2.4a1.4 1.4 0 0 1-2 0L8 8.7a1.6 1.6 0 0 0-1.1-.5zm2.3 9.1L12 21.4l4.1-4.1a2.4 2.4 0 0 1-1.7-.7L12 14.2l-2.4 2.4a2.4 2.4 0 0 1-1.7.7z" /></svg>;
}

function PayOption({ on, onClick, title, sub, total, detail, icon, badge, className = '' }: { on: boolean; onClick: () => void; title: string; sub: string; total?: string; detail?: string; icon?: ReactNode; badge?: string; className?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick}
      className={`flex w-full cursor-pointer items-center gap-3 rounded-[1.25rem] border-2 px-3.5 py-2.5 text-left transition-colors sm:px-4 sm:py-3.5 ${on ? 'border-[#f6c60e] bg-[#fff8dc] shadow-[0_8px_20px_-14px_rgba(246,198,14,0.9)] max-sm:bg-[#0b2a63]' : 'border-[#d3e2f0] bg-white hover:border-[#0f6d7c]/40 max-sm:border-white/15 max-sm:bg-white/[0.06]'} ${className}`}>
      {icon && <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f4f8fc] max-sm:bg-white/10">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-[15px] font-bold leading-tight text-[#0a2350] max-sm:text-white">{title}{badge && <span className="rounded-full bg-[#43a83c]/12 px-2 py-0.5 font-sans text-[10px] font-bold text-[#2b8a26]">{badge}</span>}</span>
        <span className="mt-0.5 block text-xs leading-snug text-[#12243d]/60 tabular-nums max-sm:text-white/70">{sub}</span>
        {total && <span className="mt-0.5 block font-display text-[15px] font-extrabold leading-tight text-[#2b8a26] tabular-nums max-sm:text-[#6fe06a] sm:mt-1 sm:text-xl">{total}</span>}
        {detail && <span className="mt-1.5 block rounded-lg bg-white/80 px-2.5 py-1.5 text-xs font-semibold leading-snug text-[#0a2350] tabular-nums">{detail}</span>}
      </span>
      <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#f6c60e] bg-[#f6c60e] text-[#0a2350]' : 'border-[#b3c9de] bg-white max-sm:border-white/60 max-sm:bg-transparent'}`}>
        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
      </span>
    </button>
  );
}
