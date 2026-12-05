// Página do AMAI PRIME (= Home): capa + painel de contratação (etapa 1). Reprodução de amaipark.com/amai-prime (pacote 02/12/2026).
// Preço, lote, vigência, limite de pessoas e idade de gratuidade vêm do plano em Planos e passaportes (vitrine soc_public_plans).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlarmClock, ArrowRight, Barcode, CalendarDays, Check, CircleCheck, Coins, CreditCard, Flame, Lock, PiggyBank, Star, UserRound, Users, UsersRound } from 'lucide-react';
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
          <div className="mt-6 lg:mt-8">
            <Link to={`${base}/#simular`} className="group inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-7 py-4 font-display text-base font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] lg:px-10 lg:py-5 lg:text-xl">
              {fill(c.cta, tokens) ?? 'Garantir o meu'}<ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
          {c.secure_note && <p className="mt-4 flex items-center gap-1.5 text-xs text-white/60 lg:text-sm"><Lock className="h-3.5 w-3.5" />{c.secure_note}</p>}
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
        <PayOption className="max-lg:order-1" icon={<CreditCard className="h-6 w-6 text-[#1b5fc8]" />} on={method === 'card'} onClick={() => pickMethod('card')} title="Cartão de crédito" sub={cardSub} />
      )}
      {pay.carne && price && (() => {
        const k = carneSplit(price.price_cents, pay.carne.entry_pct, pay.carne.installments);
        return (
          <PayOption className="max-lg:order-3" icon={<Barcode className="h-6 w-6 text-[#0a2350]" />} on={method === 'carne'} onClick={() => pickMethod('carne')} title="Carnê de boleto"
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
  const bestTag = (cls = '') => (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#f6c60e] font-display font-extrabold uppercase text-[#0a2350] ${cls}`}><Star className="h-[1em] w-[1em]" strokeWidth={2.6} />Melhor custo-benefício</span>
  );

  return (
    <section id="simular" className="scroll-mt-24 bg-[#f4f8fc] pb-8 pt-4 sm:py-12 lg:flex lg:min-h-[calc(100svh-89px)] lg:items-center lg:py-4">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8">
        <div className="flex flex-col gap-4 sm:gap-6 lg:gap-4">
          <div className="flex justify-center lg:[@media(max-height:960px)]:hidden">
            <ol className="flex items-center gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[['1', 'Escolha o plano'], ['2', 'Seus dados'], ['3', 'Confira e assine']].map(([n, l], i) => (
                <li key={n} className="flex shrink-0 items-center gap-1">
                  <span className={`flex items-center gap-2 rounded-full text-xs font-bold transition-colors ${i === 0 ? 'bg-[#1b5fc8] px-3 py-1.5 text-white' : 'p-0.5 text-[#12243d]/40 sm:px-3 sm:py-1.5'}`} aria-current={i === 0 ? 'step' : undefined}>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums ${i === 0 ? 'bg-white/20' : 'bg-[#e7f1fa]'}`}>{n}</span>
                    <span className={i === 0 ? '' : 'hidden sm:inline'}>{l}</span>
                  </span>
                  {i < 2 && <span className="h-px w-1.5 shrink-0 bg-[#d3e2f0] sm:w-3" aria-hidden="true" />}
                </li>
              ))}
            </ol>
          </div>

          {c.alert_visible && alertText && (
            <div className="flex items-center gap-3 rounded-[1.25rem] border-2 border-[#f07c1e]/35 bg-gradient-to-r from-[#fff1e3] via-[#fde7d6] to-[#fff1e3] px-3 py-2.5 text-left sm:gap-5 sm:rounded-[1.5rem] sm:px-6 sm:py-3.5 lg:py-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f07c1e] text-white shadow-[0_6px_18px_-6px_rgba(240,124,30,0.7)] ring-[3px] ring-[#f07c1e]/20 sm:h-14 sm:w-14 sm:ring-4 lg:h-12 lg:w-12">
                <AlarmClock className="h-5 w-5 sm:h-7 sm:w-7 lg:h-6 lg:w-6" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                {(alertTitle || c.alert_highlight) && (
                  <p className="font-display text-[13.5px] font-extrabold leading-tight text-[#0a2350] sm:text-xl">{alertTitle} {c.alert_highlight && <span className="text-[#f07c1e]">{c.alert_highlight}</span>}</p>
                )}
                <p className="mt-0.5 text-xs leading-snug text-[#0a2350]/85 sm:mt-1 sm:text-[15px]">
                  {alertText}
                  {c.alert_small && <span className="ml-1 inline text-[#12243d]/70">{c.alert_small}</span>}
                </p>
              </div>
            </div>
          )}

          {question && (
            <div className="flex items-center justify-center gap-3 text-center sm:gap-5">
              <Spark className="hidden h-8 w-8 shrink-0 text-[#f6c60e] sm:block" />
              <h2 className="text-[1.5rem] font-extrabold leading-tight text-[#0a2350] sm:text-3xl lg:text-[2.1rem]"><Rich text={question} hl="" /></h2>
              <Spark className="hidden h-8 w-8 shrink-0 -scale-x-100 text-[#f6c60e] sm:block" />
            </div>
          )}

          {!plan ? (
            <div className="rounded-[1.5rem] bg-white p-6 text-center text-sm text-[#12243d]/70">Nenhum passaporte à venda pelo site neste momento.</div>
          ) : (
            <>
              {/* ================= celular (até 640 px): cartões 3×2, resumo e formas de pagamento — modelo do Gabriel 05/12/2026 */}
              <div className="flex flex-col gap-4 sm:hidden">
                <ul className="grid grid-cols-3 gap-2.5">
                  {slots.map((n) => {
                    const on = n === people; const avail = byPeople.has(n); const rec = n === best;
                    const Icon = n === 1 ? UserRound : n === 2 ? Users : UsersRound;
                    return (
                      <li key={n} className="relative">
                        <button type="button" aria-pressed={on} disabled={!avail} onClick={() => pickPeople(n)}
                          className={`relative flex w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${rec ? 'h-[104px] pb-5' : 'h-[88px]'} ${on
                            ? 'border-[#f6c60e] bg-[#f05a14] text-white shadow-[0_10px_22px_-10px_rgba(240,90,20,0.9)]'
                            : 'border-[#d3e2f0] bg-white text-[#0a2350] hover:border-[#1b5fc8]/50'}`}>
                          <Icon className="h-5 w-5" strokeWidth={1.9} />
                          <span className="font-display text-[1.6rem] font-extrabold leading-none tabular-nums">{n}</span>
                          <span className="text-[13px] font-bold leading-tight">{n === 1 ? 'pessoa' : 'pessoas'}</span>
                          {on && <span className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-white text-[#f05a14] shadow"><Check className="h-4 w-4" strokeWidth={3} /></span>}
                          {rec && <span className="absolute inset-x-1 bottom-1">{bestTag('w-full justify-center px-1 py-0.5 text-[8.5px] leading-tight')}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="rounded-2xl border-2 border-[#f6c60e] bg-white p-4 shadow-[0_12px_30px_-20px_rgba(10,35,80,0.55)]">
                  <div className="flex items-start gap-3">
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#fdeee4] text-[#f05a14]"><UsersRound className="h-6 w-6" strokeWidth={1.9} /></span>
                    <div className="min-w-0">
                      <p className="font-display text-[17px] font-extrabold leading-tight text-[#0a2350]">{title2}</p>
                      <ul className="mt-2 grid gap-1 text-[13px] font-semibold text-[#0a2350]">
                        {tokens.vigencia && <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#2b8a26]" strokeWidth={3} />{tokens.vigencia} de acesso</li>}
                        <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#2b8a26]" strokeWidth={3} />{deps > 0 ? `Titular + ${deps} ${deps === 1 ? 'dependente' : 'dependentes'}` : 'Só o titular'}</li>
                        {isBest && <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#2b8a26]" strokeWidth={3} />Mais economia para sua família</li>}
                        {free && <li className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-[#2b8a26]" strokeWidth={3} />{free}</li>}
                      </ul>
                    </div>
                  </div>
                  {price && (
                    <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-[#fff6e0] px-3 py-2.5">
                      <div className="min-w-0">
                        {pay.card && pay.maxInst > 1 ? (<>
                          <p className="font-display text-[15px] font-extrabold leading-none text-[#0a2350]">{pay.maxInst}x de</p>
                          <p className="font-display text-[1.45rem] font-extrabold leading-tight text-[#0a2350] tabular-nums">{brl(Math.ceil(price.price_cents / pay.maxInst))}</p>
                          <p className="text-xs text-[#12243d]/65">sem juros</p>
                        </>) : pay.pix && pay.pct > 0 ? (<>
                          <p className="text-xs font-semibold text-[#12243d]/65">No Pix</p>
                          <p className="font-display text-[1.35rem] font-extrabold leading-tight text-[#2b8a26] tabular-nums">{brl(pixPrice(price.price_cents, pay.pct))}</p>
                        </>) : <p className="font-display text-lg font-extrabold text-[#0a2350]">À vista</p>}
                      </div>
                      <span className="h-12 w-px bg-[#f05a14]/40" aria-hidden="true" />
                      <div className="flex min-w-0 items-center gap-2">
                        <Coins className="h-7 w-7 shrink-0 text-[#e8a400]" strokeWidth={1.8} />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0a2350]">Total:</p>
                          <p className="font-display text-[1.1rem] font-extrabold leading-tight text-[#f05a14] tabular-nums">{brl(price.price_cents)}</p>
                          {tokens.vigencia && <p className="text-[11px] text-[#12243d]/65">({tokens.vigencia})</p>}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div ref={payRef} className="scroll-mt-24">
                  <p className="font-display text-lg font-extrabold text-[#0a2350]">Como você prefere pagar?</p>
                  {payOptions ? <div role="radiogroup" aria-label="Forma de pagamento" className="mt-2 flex flex-col gap-2">{payOptions}</div> : <div className="mt-2">{closed}</div>}
                </div>
                <div ref={goRef}><Continue /></div>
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
      className={`flex w-full cursor-pointer items-center gap-3 rounded-[1.25rem] border-2 px-3.5 py-2.5 text-left transition-colors sm:px-4 sm:py-3.5 ${on ? 'border-[#f6c60e] bg-[#fff8dc] shadow-[0_8px_20px_-14px_rgba(246,198,14,0.9)]' : 'border-[#d3e2f0] bg-white hover:border-[#0f6d7c]/40'} ${className}`}>
      {icon && <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f4f8fc]">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-[15px] font-bold leading-tight text-[#0a2350]">{title}{badge && <span className="rounded-full bg-[#43a83c]/12 px-2 py-0.5 font-sans text-[10px] font-bold text-[#2b8a26]">{badge}</span>}</span>
        <span className="mt-0.5 block text-xs leading-snug text-[#12243d]/60 tabular-nums">{sub}</span>
        {total && <span className="mt-0.5 block font-display text-[15px] font-extrabold leading-tight text-[#2b8a26] tabular-nums sm:mt-1 sm:text-xl">{total}</span>}
        {detail && <span className="mt-1.5 block rounded-lg bg-white/80 px-2.5 py-1.5 text-xs font-semibold leading-snug text-[#0a2350] tabular-nums">{detail}</span>}
      </span>
      <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#f6c60e] bg-[#f6c60e] text-[#0a2350]' : 'border-[#b3c9de] bg-white'}`}>
        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
      </span>
    </button>
  );
}
