// Página do AMAI PRIME (= Home): capa + painel de contratação (etapa 1). Reprodução de amaipark.com/amai-prime (pacote 02/12/2026).
// Preço, lote, vigência, limite de pessoas e idade de gratuidade vêm do plano em Planos e passaportes (vitrine soc_public_plans).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlarmClock, ArrowRight, Barcode, CalendarDays, Check, CreditCard, Flame, Info, Lock, Star, UserRound, Users, UsersRound } from 'lucide-react';
import { brl, carneSplit, pixPrice, saveDraft, loadDraft, type SiteData, type SitePlan, type SitePrice } from '../siteApi';
import { fill, planLabel, peopleShort, safeMedia, type SiteContent, type Tokens } from '../siteContent';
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
                <Flame className="h-3.5 w-3.5" />Lote {lote} em venda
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
            <Link to={`${base}#simular`} className="group inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-7 py-4 font-display text-base font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] lg:px-10 lg:py-5 lg:text-xl">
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
  const [people, setPeople] = useState<number>(() => (draft && draft.plan_id === plan?.id && byPeople.has(draft.people) ? draft.people : plan?.prices[0]?.people ?? 1));
  const [method, setMethod] = useState<Method>(() => (draft?.method === 'card' && pay.card ? 'card' : draft?.method === 'carne' && pay.carne ? 'carne' : pay.pix ? 'pix' : 'card'));
  useEffect(() => { if (!pay.pix && pay.card) setMethod('card'); if (!pay.card && pay.pix) setMethod('pix'); }, [pay.pix, pay.card]);
  const price = byPeople.get(people) ?? null;
  const canPay = data.can_buy && (pay.pix || pay.card) && !!price;
  const alertTitle = fill(c.alert_title, tokens);
  const alertText = fill(c.alert_text, tokens);
  const question = fill(c.question, tokens);
  const panel = fill(c.panel_title, tokens);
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

  const Continue = ({ className = '' }: { className?: string }) => (
    <button type="button" onClick={go} disabled={!canPay}
      className={`mt-4 flex w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#f6c60e] px-6 py-4 font-display text-base font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] disabled:cursor-not-allowed disabled:opacity-50 lg:px-4 lg:text-[15px] ${className}`}>
      Continuar para meus dados<ArrowRight className="h-4 w-4" />
    </button>
  );

  return (
    <section id="simular" className="scroll-mt-24 bg-[#f4f8fc] pb-8 pt-4 sm:py-16 lg:flex lg:min-h-[calc(100svh-89px)] lg:items-center lg:py-1.5">
      <div className="mx-auto w-full max-w-6xl px-5 sm:px-8">
        <div className="flex flex-col gap-4 sm:gap-10 lg:gap-4">
          <div className="flex justify-center lg:[@media(max-height:920px)]:hidden">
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
            <div className="flex items-center gap-2.5 rounded-[1.5rem] border-2 border-[#f07c1e]/35 bg-gradient-to-r from-[#f6c60e]/15 via-[#f07c1e]/10 to-[#f6c60e]/15 px-3 py-2.5 text-left sm:gap-5 sm:px-5 sm:py-4 lg:justify-center lg:gap-4 lg:py-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f07c1e] text-white shadow-[0_6px_18px_-6px_rgba(240,124,30,0.7)] ring-[3px] ring-[#f07c1e]/20 sm:h-14 sm:w-14 sm:ring-4 lg:h-11 lg:w-11">
                <AlarmClock className="h-5 w-5 sm:h-7 sm:w-7 lg:h-6 lg:w-6" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                {(alertTitle || c.alert_highlight) && (
                  <p className="font-display text-[13px] font-extrabold leading-tight text-[#0a2350] sm:text-xl">{alertTitle} {c.alert_highlight && <span className="text-[#f07c1e]">{c.alert_highlight}</span>}</p>
                )}
                <p className="mt-0.5 text-xs font-semibold leading-snug text-[#0a2350]/85 sm:mt-1 sm:text-sm">
                  {alertText}
                  {c.alert_small && <span className="ml-1 inline font-normal text-[#12243d]/60 sm:mt-0.5 sm:ml-0 sm:block sm:text-xs lg:ml-1.5 lg:mt-0 lg:inline">{c.alert_small}</span>}
                </p>
              </div>
            </div>
          )}

          {question && <div className="text-center"><h2 className="text-[1.4rem] max-sm:leading-tight sm:text-3xl"><Rich text={question} hl="" /></h2></div>}

          <div className="sm:rounded-[1.5rem] sm:bg-[#10366f] sm:p-6 lg:p-5">
            {panel && <p className="hidden pb-4 text-center font-display text-lg font-bold text-white sm:block sm:text-xl lg:pb-3 lg:[@media(max-height:800px)]:hidden"><Rich text={panel} /></p>}
            {!plan ? (
              <div className="rounded-[1.5rem] bg-white p-6 text-center text-sm text-[#12243d]/70">Nenhum passaporte à venda pelo site neste momento.</div>
            ) : (
              <>
                <div className="mb-4 sm:sticky sm:top-[68px] sm:z-20 sm:-mx-6 sm:bg-[#10366f] sm:px-6 sm:pb-3 sm:pt-1 lg:static lg:mx-0 lg:px-0 lg:pb-0 lg:pt-0">
                  <p className="hidden pb-2 text-center text-[11px] font-bold uppercase tracking-wide text-white/60 sm:block">Quantas pessoas</p>
                  {/* celular: grade de cartões com ícone (modelo das telas do Gabriel, 03/12/2026) */}
                  <ul className="grid grid-cols-3 gap-2.5 sm:hidden">
                    {slots.map((n) => {
                      const on = n === people; const avail = byPeople.has(n);
                      return (
                        <li key={n}>
                          <button type="button" aria-pressed={on} disabled={!avail} onClick={() => pickPeople(n)}
                            className={`flex h-[84px] w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on
                              ? 'border-[#1b5fc8] bg-[#1b5fc8] text-white shadow-[0_8px_18px_-8px_rgba(27,95,200,0.8)]'
                              : 'border-[#d3e2f0] bg-white text-[#0a2350] hover:border-[#1b5fc8]/50'}`}>
                            {n === 1 ? <UserRound className="h-6 w-6" strokeWidth={1.8} /> : n === 2 ? <Users className="h-6 w-6" strokeWidth={1.8} /> : <UsersRound className="h-6 w-6" strokeWidth={1.8} />}
                            <span className="font-display text-[13px] font-bold">{n} {n === 1 ? 'pessoa' : 'pessoas'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <ul className="hidden auto-cols-fr grid-flow-col gap-1.5 sm:grid sm:gap-2.5">
                    {slots.map((n) => {
                      const on = n === people; const avail = byPeople.has(n);
                      return (
                        <li key={n}>
                          <button type="button" aria-pressed={on} disabled={!avail} title={avail ? undefined : 'Indisponível no lote atual'}
                            aria-label={n === 1 ? 'Só você, o titular' : `Você e mais ${n - 1} ${n - 1 === 1 ? 'dependente' : 'dependentes'}`}
                            onClick={() => pickPeople(n)}
                            className={`relative flex h-full w-full cursor-pointer items-center justify-center rounded-[1.5rem] border-2 px-1 py-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:py-2.5 ${on
                              ? 'border-[#f07c1e] bg-[#f07c1e] text-white shadow-[0_6px_16px_-6px_rgba(240,124,30,0.8)]'
                              : 'border-white/25 bg-white/5 text-white hover:border-white/60 lg:border-[#d3e2f0] lg:bg-white lg:text-[#0a2350] lg:hover:border-[#0f6d7c]/50'}`}>
                            <span className="flex flex-col font-display font-extrabold leading-tight sm:block">
                              {n === 1
                                ? <><span className="text-[11px] sm:text-[15px]">Só </span><span className="text-[13px] sm:text-[15px]">você</span></>
                                : <><span className="text-[11px] sm:text-[15px]">Você </span><span className="text-[15px] tabular-nums">+ {n - 1}</span></>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 hidden flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-white/70 sm:flex">
                    <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-xs text-white">
                      <UserRound className="h-3.5 w-3.5" />Seu {first(plan.name)} terá <strong className="font-bold text-[#f6c60e]">{people} {people === 1 ? 'pessoa' : 'pessoas'}</strong> no total.
                    </span>
                    <span>Máximo: {maxP} pessoas, incluindo o titular.</span>
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:gap-5 sm:rounded-[1.5rem] sm:bg-white sm:p-6 lg:grid-cols-[300px_1fr]">
                  {/* resumo do celular: plano escolhido, vigência, preço e Pix */}
                  <div className="rounded-2xl border-2 border-[#f6c60e]/70 bg-white p-4 shadow-[0_10px_30px_-18px_rgba(10,35,80,0.5)] sm:hidden">
                    <div className="flex items-center gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#e7f1fa] text-[#1b5fc8]"><Users className="h-5 w-5" /></span>
                      <span className="min-w-0">
                        <span className="block font-display text-[15px] font-bold leading-tight text-[#0a2350]">{first(plan.name)} — {people} {people === 1 ? 'pessoa' : 'pessoas'}</span>
                        <span className="block text-xs text-[#12243d]/55">{[tokens.vigencia, price?.lote != null ? `Lote ${price.lote}` : null].filter(Boolean).join(' · ')}</span>
                      </span>
                    </div>
                    {price && <p className="mt-3 text-center font-display text-[1.7rem] font-extrabold leading-none text-[#0a2350] tabular-nums">{brl(price.price_cents)}</p>}
                    {price && pay.pix && pay.pct > 0 && (
                      <p className="mt-3 rounded-xl bg-[#43a83c]/10 px-3 py-2 text-center">
                        <span className="block text-[11px] font-semibold text-[#12243d]/60">No Pix ({String(pay.pct).replace('.', ',')}% de desconto):</span>
                        <span className="block font-display text-xl font-extrabold text-[#2b8a26] tabular-nums">{brl(pixPrice(price.price_cents, pay.pct))}</span>
                      </p>
                    )}
                    {free && <p className="mt-2 text-center text-xs font-semibold text-[#43a83c]">{free}</p>}
                  </div>
                  {/* resumo (tablet/computador) */}
                  <div className="hidden flex-col rounded-[1.5rem] border border-[#d3e2f0] p-4 sm:flex">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#ef5b35]"><Check className="h-3.5 w-3.5" />Você selecionou</p>
                    <p className="mt-2 font-display text-lg font-bold leading-tight text-[#0a2350]">{planLabel(plan, people)}</p>
                    <p className="text-xs text-[#12243d]/55">{peopleShort(people)}</p>
                    {free && <p className="mt-1.5 text-xs font-semibold text-[#43a83c]">{free}</p>}
                    <p className="mt-4 flex items-center justify-between rounded-lg bg-[#e7f1fa] px-3 py-2 text-xs">
                      <span className="font-semibold text-[#12243d]/60">Lote atual</span><span className="font-bold text-[#0a2350]">{price?.lote != null ? `Lote ${price.lote}` : '—'}</span>
                    </p>
                    <p className="mt-2 flex items-center justify-between px-3 text-xs">
                      <span className="text-[#12243d]/60">Valor de tabela</span><span className="font-bold text-[#0a2350] tabular-nums">{price ? brl(price.price_cents) : '—'}</span>
                    </p>
                    <div className="mt-auto hidden pt-4 lg:block">
                      <p className="flex items-center gap-2 rounded-lg bg-[#1b5fc8]/5 px-3 py-2 text-xs text-[#12243d]/65 lg:[@media(max-height:740px)]:hidden">
                        <Info className="h-3.5 w-3.5 shrink-0 text-[#1b5fc8]" />Você verá as condições completas ao avançar.
                      </p>
                      <Continue />
                    </div>
                  </div>
                  <div>
                    <p className="font-display text-lg font-bold text-[#0a2350] sm:font-sans sm:text-sm">Como você prefere pagar?</p>
                    {!data.can_buy || !(pay.pix || pay.card) ? (
                      <div className="mt-3 rounded-[1.5rem] border-2 border-dashed border-[#d3e2f0] px-4 py-4 text-sm text-[#12243d]/70">
                        {content.checkout.sales_closed_text}
                        {wa(data.site.sales_whatsapp) && (
                          <a href={wa(data.site.sales_whatsapp, WA_HELLO)!} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#25D366] px-4 py-2 text-xs font-bold text-white">
                            <WhatsIcon className="h-4 w-4" />Falar no WhatsApp
                          </a>
                        )}
                      </div>
                    ) : (
                      <div ref={payRef} role="radiogroup" aria-label="Forma de pagamento" className="mt-3 flex scroll-mt-40 flex-col gap-2.5 lg:grid lg:grid-cols-2">
                        {pay.pix && price && (
                          <PayOption icon={<PixIcon className="h-6 w-6 text-[#32bcad]" />} badge={pay.pct > 0 ? `${String(pay.pct).replace('.', ',')}% de desconto` : undefined} on={method === 'pix'} onClick={() => pickMethod('pix')} title="PIX à vista"
                            sub={pay.pct > 0 ? `${String(pay.pct).replace('.', ',')}% de desconto` : 'Pagamento à vista'}
                            total={`Total: ${brl(pixPrice(price.price_cents, pay.pct))}`} />
                        )}
                        {pay.card && price && (
                          <PayOption icon={<CreditCard className="h-6 w-6 text-[#1b5fc8]" />} on={method === 'card'} onClick={() => pickMethod('card')} title="Cartão de crédito"
                            sub={pay.maxInst > 1 ? `Em até ${pay.maxInst}x de ${brl(Math.ceil(price.price_cents / pay.maxInst))} sem juros` : `À vista: ${brl(price.price_cents)}`} />
                        )}
                        {pay.carne && price && (() => {
                          const k = carneSplit(price.price_cents, pay.carne.entry_pct, pay.carne.installments);
                          return (
                            <PayOption icon={<Barcode className="h-6 w-6 text-[#0a2350]" />} on={method === 'carne'} onClick={() => pickMethod('carne')} title="Carnê de boleto"
                              sub={`Entrada de ${String(k.pct).replace('.', ',')}% à vista + saldo em até ${k.n}x no boleto`}
                              detail={method === 'carne' ? `Entrada de ${String(k.pct).replace('.', ',')}%: ${brl(k.entry)} + ${k.n}x de ${brl(k.each)}` : undefined} />
                          );
                        })()}
                      </div>
                    )}
                    <p className="mt-3 hidden items-center gap-2 rounded-lg bg-[#1b5fc8]/5 px-3 py-2 text-xs text-[#12243d]/65 sm:flex lg:hidden">
                      <Info className="h-3.5 w-3.5 shrink-0 text-[#1b5fc8]" />Você verá as condições completas ao avançar.
                    </p>
                    <div ref={goRef} className="lg:hidden"><Continue /></div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

const first = (name: string) => name.split(' ').slice(0, 2).join(' ').replace(/^AMAI /, '') || name;

function PixIcon({ className }: { className?: string }) {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}><path d="M12 2.6 7.9 6.7a2.4 2.4 0 0 1 1.7.7L12 9.8l2.4-2.4a2.4 2.4 0 0 1 1.7-.7zM5.6 8.2 2.6 11.2a1.1 1.1 0 0 0 0 1.6l3 3h1.3a1.6 1.6 0 0 0 1.1-.5l2.4-2.4a1.4 1.4 0 0 1 2 0l2.4 2.4a1.6 1.6 0 0 0 1.1.5h1.5l3-3a1.1 1.1 0 0 0 0-1.6l-3-3h-1.5a1.6 1.6 0 0 0-1.1.5l-2.4 2.4a1.4 1.4 0 0 1-2 0L8 8.7a1.6 1.6 0 0 0-1.1-.5zm2.3 9.1L12 21.4l4.1-4.1a2.4 2.4 0 0 1-1.7-.7L12 14.2l-2.4 2.4a2.4 2.4 0 0 1-1.7.7z" /></svg>;
}

function PayOption({ on, onClick, title, sub, total, detail, icon, badge }: { on: boolean; onClick: () => void; title: string; sub: string; total?: string; detail?: string; icon?: ReactNode; badge?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick}
      className={`flex w-full cursor-pointer items-center gap-3 rounded-[1.5rem] border-2 px-4 py-2.5 text-left transition-colors sm:py-3 lg:[@media(max-height:740px)]:py-2 ${on ? 'border-[#f6c60e] bg-[#f6c60e]/10' : 'border-[#d3e2f0] bg-white hover:border-[#0f6d7c]/40'}`}>
      {icon && <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f4f8fc]">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-[15px] font-bold leading-tight text-[#0a2350]">{title}{badge && <span className="rounded-full bg-[#43a83c]/12 px-2 py-0.5 font-sans text-[10px] font-bold text-[#2b8a26]">{badge}</span>}</span>
        <span className="mt-0.5 block text-xs leading-snug text-[#12243d]/60 tabular-nums">{sub}</span>
        {total && <span className="mt-1 block font-display text-lg font-extrabold leading-tight text-[#43a83c] tabular-nums">{total}</span>}
        {detail && <span className="mt-1.5 block rounded-lg bg-white/80 px-2.5 py-1.5 text-xs font-semibold leading-snug text-[#0a2350] tabular-nums">{detail}</span>}
      </span>
      <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#f6c60e] bg-[#f6c60e] text-[#0a2350]' : 'border-[#b3c9de] bg-white'}`}>
        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
      </span>
    </button>
  );
}
