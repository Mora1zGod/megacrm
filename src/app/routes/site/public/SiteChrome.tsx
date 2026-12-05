// Moldura do site público no modelo amaipark.com (exportação 02/12/2026): topo branco com logo em caixa, "Central de Atendimento",
// "Entrar" e "Comprar agora"; rodapé azul-noite com ilustrações laterais; faixa de título das páginas internas; etapas da compra.
// Cores do pacote: azul #1b5fc8, azul-escuro #10366f, azul-noite/tinta #0a2350, amarelo #f6c60e, laranja #f07c1e, verde #43a83c,
// céu #63c3e6, coral #ef5b35, petróleo #0f6d7c/#0a4d59, água #d8eef1, fundo #f4f8fc, superfície-muted #e7f1fa, borda #d3e2f0.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, Facebook, Headset, Instagram, Mail, MapPin, Phone, ShoppingCart, UserRound, Youtube } from 'lucide-react';

export const wa = (n: string | null | undefined, text?: string) => (n ? `https://wa.me/${n.startsWith('55') ? n : '55' + n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null);
export const WA_HELLO = 'Olá! Vim pelo site do AMAI Park e queria uma informação.';

export function WhatsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.5 9.5 0 0 1-4.84-1.33l-.35-.21-3.6.94.96-3.5-.23-.36a9.46 9.46 0 0 1-1.45-5.04C2.53 6.75 6.8 2.5 12.06 2.5c2.55 0 4.94.99 6.74 2.79a9.43 9.43 0 0 1 2.79 6.72c0 5.25-4.27 9.5-9.54 9.5m8.1-17.6A11.37 11.37 0 0 0 12.05.5C5.73.5.6 5.63.6 11.95c0 2.02.53 3.99 1.53 5.72L.5 23.5l5.97-1.57a11.4 11.4 0 0 0 5.58 1.42h.01c6.32 0 11.45-5.13 11.45-11.45 0-3.06-1.19-5.93-3.36-8.1" />
    </svg>
  );
}

export function LogoBox({ src, className = '' }: { src: string; className?: string }) {
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-[1.5rem] bg-white shadow-[0_1px_3px_rgba(10,35,80,0.14)] ring-1 ring-[#d3e2f0] aspect-square ${className}`}>
      <img src={src} alt="" className="h-[74%] w-[74%] object-contain" />
    </span>
  );
}

export function Header({ base, logo, whatsapp, portal = false }: { base: string; logo: string; whatsapp: string | null; portal?: boolean }) {
  const central = wa(whatsapp, WA_HELLO);
  return (
    <header className="sticky top-0 z-50 border-b border-[#d3e2f0] bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-[68px] w-full max-w-7xl items-center gap-4 px-5 sm:px-8 lg:h-[88px]">
        <Link to={base || '/'} aria-label="AMAI Park — início" className="flex min-w-0 shrink-0 items-center gap-2.5">
          <LogoBox src={logo} className="h-14 sm:h-[60px] lg:h-[76px]" />
        </Link>
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
          {central && (
            <a href={central} target="_blank" rel="noopener noreferrer" className="hidden items-center gap-2 text-left transition-colors hover:text-[#1b5fc8] md:flex">
              <Headset className="h-5 w-5 shrink-0 text-[#1b5fc8]" strokeWidth={1.75} />
              <span className="block text-[13px] font-bold leading-tight text-[#0a2350]">Central de Atendimento</span>
            </a>
          )}
          {central && <span className="hidden h-6 w-px bg-[#d3e2f0] md:block" aria-hidden="true" />}
          <Link to={portal ? `${base}/portal` : `${base}/minhas-compras`} className="inline-flex items-center justify-center gap-1.5 rounded-full px-2 py-2 text-[13px] font-semibold text-[#0a2350] transition-colors hover:text-[#1b5fc8]">
            <UserRound className="h-4 w-4" strokeWidth={1.75} />Entrar
          </Link>
          <Link to={`${base}/#simular`} className="inline-flex items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-4 py-2 text-[13px] font-semibold text-[#0a2350] transition-colors hover:bg-[#ffdf6b]">
            <ShoppingCart className="h-4 w-4" />
            <span className="hidden sm:inline">Comprar agora</span><span className="sm:hidden">Comprar</span>
          </Link>
        </div>
      </div>
    </header>
  );
}

function TiktokIcon({ className }: { className?: string }) {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}><path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 1 1-2.59-2.59c.27 0 .53.04.77.12V9.77a5.7 5.7 0 0 0-.77-.05 5.68 5.68 0 1 0 5.68 5.68V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3a4.28 4.28 0 0 1-3.24-1.48" /></svg>;
}

const https = (u?: string | null) => (u && /^https:\/\//i.test(u) ? u : null);
const telHref = (p: string) => { const d = p.replace(/\D/g, ''); return d.length >= 10 ? `tel:+55${d.slice(-11)}` : null; };

// Rodapé no modelo de amaipark.com (03/12/2026): logo + frase + razão social/CNPJ + redes; Contato (endereço, telefone, e-mail);
// faixa de baixo com © e Termos de uso / Política de privacidade.
export function Footer({ base, logo, tagline, whatsapp, address, phone, email, companyDoc, social, links }: {
  base: string; logo: string; tagline: string; whatsapp: string | null; address: string | null; phone?: string | null; email?: string | null;
  companyDoc?: string | null; social?: { instagram?: string; facebook?: string; youtube?: string; tiktok?: string } | null;
  links: Array<{ to: string; label: string }>;
}) {
  const w = wa(whatsapp);
  const nets = [
    { href: https(social?.instagram), label: 'Instagram', icon: <Instagram className="h-[18px] w-[18px]" /> },
    { href: https(social?.facebook), label: 'Facebook', icon: <Facebook className="h-[18px] w-[18px]" /> },
    { href: https(social?.tiktok), label: 'TikTok', icon: <TiktokIcon className="h-[18px] w-[18px]" /> },
    { href: https(social?.youtube), label: 'YouTube', icon: <Youtube className="h-[18px] w-[18px]" /> },
    { href: w, label: 'WhatsApp', icon: <WhatsIcon className="h-[18px] w-[18px]" /> },
  ].filter((n) => n.href);
  const tel = phone ? telHref(phone) : null;
  const circle = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/25 text-white';
  return (
    <footer className="bg-[#002a6b] text-white bg-[radial-gradient(ellipse_80%_90%_at_50%_0%,#0a3f8f,#002355_75%)]">
      <div className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 hidden aspect-[440/572] h-full bg-[url(/site/rodape/esquerda.webp)] bg-cover bg-left-bottom bg-no-repeat [mask-image:linear-gradient(to_right,black_55%,transparent)] md:block" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 hidden aspect-[345/572] h-full bg-[url(/site/rodape/direita.webp)] bg-cover bg-right-bottom bg-no-repeat [mask-image:linear-gradient(to_left,black_55%,transparent)] md:block" />
        <div className="relative mx-auto grid w-full max-w-5xl grid-cols-1 gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1fr_1.1fr] md:gap-16 md:py-14">
          <div className="flex flex-col items-start gap-4">
            <Link to={base || '/'} aria-label="Início" className="inline-flex rounded-xl bg-white p-2 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.5)]">
              <img src={logo} alt="AMAI Park" className="h-14 w-auto object-contain" />
            </Link>
            {tagline && <p className="max-w-xs text-sm leading-relaxed text-white/80">{tagline}</p>}
            {companyDoc && <p className="text-xs font-extrabold uppercase tracking-wide text-white">{companyDoc}</p>}
            {nets.length > 0 && (
              <div className="flex flex-wrap gap-2.5 pt-1">
                {nets.map((n) => (
                  <a key={n.label} href={n.href!} target="_blank" rel="noopener noreferrer" aria-label={`AMAI Park no ${n.label}`}
                    className={`${circle} transition-colors hover:border-[#63c3e6] hover:bg-white/10`}>{n.icon}</a>
                ))}
              </div>
            )}
          </div>
          <div>
            <p className="mb-5 text-[11px] font-extrabold uppercase tracking-[0.2em] text-white">Contato</p>
            <ul className="flex flex-col gap-3.5 text-sm text-white/90">
              {address && <li className="flex items-center gap-4"><span className={circle}><MapPin className="h-[18px] w-[18px]" /></span><span className="min-w-0 leading-snug">{address}</span></li>}
              {phone && <li className="flex items-center gap-4"><span className={circle}><Phone className="h-[18px] w-[18px]" /></span>{tel ? <a href={tel} className="hover:text-white">{phone}</a> : <span>{phone}</span>}</li>}
              {email && <li className="flex items-center gap-4"><span className={circle}><Mail className="h-[18px] w-[18px]" /></span><a href={`mailto:${email}`} className="min-w-0 break-all hover:text-white">{email}</a></li>}
              {!phone && w && <li className="flex items-center gap-4"><span className={circle}><WhatsIcon className="h-[18px] w-[18px]" /></span><a href={wa(whatsapp, WA_HELLO)!} target="_blank" rel="noopener noreferrer" className="hover:text-white">WhatsApp</a></li>}
            </ul>
          </div>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-2 px-5 py-5 text-center sm:px-8 md:flex-row md:text-left">
          <p className="text-xs text-white/60">© {new Date().getFullYear()} AMAI Park. Todos os direitos reservados.</p>
          {links.length > 0 && (
            <ul className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5">
              {links.map((l) => <li key={l.to}><Link className="text-xs text-white/70 hover:text-white" to={`${base}/${l.to}`}>{l.label}</Link></li>)}
            </ul>
          )}
        </div>
      </div>
    </footer>
  );
}

// Faixa de título das páginas internas (O parque, Atrações, FAQ, Contato, documentos)
export function PageHero({ base, crumbs, title, subtitle, image, big }: {
  base: string; crumbs: Array<{ label: string; to?: string }>; title: string; subtitle?: string | null; image?: string | null; big?: boolean;
}) {
  return (
    <section className="relative overflow-hidden bg-[#0a2350] text-white">
      <div className="absolute inset-0">
        {image && <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover opacity-45" />}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0a2350] via-[#0a2350]/80 to-[#0a2350]/40" />
      </div>
      <div className={`relative mx-auto flex w-full max-w-7xl flex-col px-5 sm:px-8 ${big ? 'gap-4 pb-16 pt-14 sm:pb-20 sm:pt-20' : 'gap-2 pb-8 pt-8 sm:pb-10 sm:pt-10'}`}>
        <nav aria-label="Trilha de navegação">
          <ol className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-white/60">
            <li><Link className="hover:text-[#cfeaf6]" to={base || '/'}>Início</Link></li>
            {crumbs.map((c) => (
              <li key={c.label} className="flex items-center gap-1.5">
                <ChevronRight className="h-3 w-3" />
                {c.to ? <Link className="hover:text-[#cfeaf6]" to={c.to}>{c.label}</Link> : <span className="text-white/85">{c.label}</span>}
              </li>
            ))}
          </ol>
        </nav>
        <h1 className={`max-w-3xl !text-white ${big ? 'text-3xl sm:text-4xl lg:text-5xl' : 'text-2xl sm:text-3xl'}`}>{title}</h1>
        {subtitle && <p className={`max-w-2xl text-white/80 ${big ? 'text-lg leading-relaxed' : 'text-base'}`}>{subtitle}</p>}
      </div>
      <div className="relative h-14 w-full overflow-hidden sm:h-20" aria-hidden="true">
        <svg viewBox="0 0 1440 80" preserveAspectRatio="none" className="absolute inset-0 h-full w-full"><path d="M0 80V40C240 8 480 0 720 22s480 46 720 10v48Z" fill="#ffffff" /></svg>
      </div>
    </section>
  );
}

// Título com palavra manuscrita e rabisco amarelo (padrão das seções do site)
export function ScriptTitle({ before, script, after, tone = 'coral', className = '' }: { before?: string; script?: string; after?: string; tone?: 'coral' | 'amarelo'; className?: string }) {
  return (
    <h2 className={className}>
      {before}{before && script ? ' ' : ''}
      {script && <span className={`fonte-script acento-rabisco px-1 text-[1.25em] ${tone === 'coral' ? 'text-[#ef5b35]' : 'text-[#f6c60e]'}`}>{script}</span>}
      {after}
    </h2>
  );
}

// Etapas da compra: 1 Escolha o plano · 2 Seus dados · 3 Confira e assine
export function Stepper({ step }: { step: 1 | 2 | 3 }) {
  const items: Array<[number, string]> = [[1, 'Escolha o plano'], [2, 'Seus dados'], [3, 'Confira e assine']];
  return (
    <ol className="flex items-center gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map(([n, label], i) => {
        const done = n < step; const cur = n === step;
        return (
          <li key={n} className="flex shrink-0 items-center gap-1">
            <span aria-current={cur ? 'step' : undefined}
              className={`flex items-center gap-2 rounded-full text-xs font-bold transition-colors ${cur ? 'bg-[#1b5fc8] px-3 py-1.5 text-white' : done ? 'bg-[#43a83c]/12 p-0.5 text-[#43a83c] sm:px-3 sm:py-1.5' : 'p-0.5 text-[#12243d]/40 sm:px-3 sm:py-1.5'}`}>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums ${cur ? 'bg-white/20' : done ? 'bg-[#43a83c] text-white' : 'bg-[#e7f1fa]'}`}>
                {done ? <Check className="h-3 w-3" strokeWidth={3} /> : n}
              </span>
              <span className={cur ? '' : 'hidden sm:inline'}>{label}</span>
            </span>
            {i < 2 && <span className={`h-px w-1.5 shrink-0 sm:w-3 ${done ? 'bg-[#43a83c]/40' : 'bg-[#d3e2f0]'}`} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

// Logo colorida oficial (05/12/2026, pedido do Gabriel: a branca estava "errada"). Sobre o azul ganha um contorno branco fino + sombra
// para as letras azuis não sumirem no fundo azul.
const LOGO_ON_BLUE = '[filter:drop-shadow(0_0_1px_#fff)_drop-shadow(0_0_1px_#fff)_drop-shadow(0_0_1px_#fff)_drop-shadow(0_4px_10px_rgba(0,30,90,0.45))]';

// Fundo das etapas 2/3 e do pedido. Com `step` (Seus dados / Confira), modelo novo do Gabriel (04/12/2026): foto do parque no topo
// com o logo grande (celular), etapas numa pílula branca e o cartão subindo por cima da foto.
export function CheckoutShell({ step, children, wide }: { step?: 1 | 2 | 3; children: ReactNode; wide?: boolean }) {
  if (!step) {
    return (
      <div className="min-h-[60vh] bg-[#e7f1fa] py-8 sm:py-12">
        <div className="mx-auto w-full max-w-5xl px-5 sm:px-8">
          <div className={`mx-auto flex flex-col gap-6 ${wide ? 'max-w-2xl' : 'max-w-xl'}`}>{children}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="relative min-h-[60vh] bg-[#e7f1fa] pb-10 sm:pb-14">
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[300px] overflow-hidden sm:h-[340px]">
        <div className="absolute inset-0 bg-[#1676e8] bg-[url(/site/img/complexo-toboaguas.jpg)] bg-cover bg-[position:center_28%] sm:bg-[position:center_58%]" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#0a4fc4]/25 via-transparent to-[#e7f1fa]" />
      </div>
      <div className="relative mx-auto w-full max-w-5xl px-4 pt-2 sm:px-8 sm:pt-10">
        <img src="/site/logo-cor.webp" alt="AMAI Park" className={`mx-auto h-[54px] w-auto [@media(max-height:700px)]:h-[44px] ${LOGO_ON_BLUE} sm:hidden`} />
        <div className={`mx-auto mt-1 flex flex-col gap-2 sm:mt-0 sm:gap-6 ${wide ? 'max-w-2xl' : 'max-w-xl'}`}>
          <div className="flex justify-center"><div className="rounded-full bg-white/95 px-2 py-1.5 shadow-[0_6px_20px_-10px_rgba(10,35,80,0.5)]"><Stepper step={step} /></div></div>
          {children}
        </div>
      </div>
    </div>
  );
}

// Rodapé curto das etapas da compra (no lugar do rodapé completo): logo · frase · endereço · telefone
export function CheckoutFooter({ base, tagline, address, phone }: { base: string; tagline: string; address: string | null; phone: string | null }) {
  const tel = phone ? telHref(phone) : null;
  const circle = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/40 text-white';
  return (
    <footer className="bg-[radial-gradient(ellipse_90%_100%_at_50%_0%,#0b56c9,#002a6b_80%)] text-white">
      <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8">
        <div className="flex items-center gap-5">
          <Link to={base || '/'} aria-label="Início" className="shrink-0"><img src="/site/logo-cor.webp" alt="AMAI Park" className={`h-14 w-auto ${LOGO_ON_BLUE} sm:h-16`} /></Link>
          {tagline && <p className="border-l border-white/30 pl-5 text-sm leading-snug text-white/90 sm:text-[15px]">{tagline}</p>}
        </div>
        {(address || phone) && (
          <div className="mt-6 grid gap-4 border-t border-white/15 pt-5 text-sm text-white/90 sm:grid-cols-2">
            {address && <p className="flex items-center gap-3"><span className={circle}><MapPin className="h-5 w-5" /></span><span className="min-w-0 leading-snug">{address}</span></p>}
            {phone && <p className="flex items-center gap-3 sm:justify-end"><span className={circle}><Phone className="h-5 w-5" /></span>{tel ? <a href={tel} className="text-lg font-bold">{phone}</a> : <span className="text-lg font-bold">{phone}</span>}</p>}
          </div>
        )}
        <p className="mt-5 text-center text-xs text-white/55">© {new Date().getFullYear()} AMAI Park. Todos os direitos reservados.</p>
      </div>
    </footer>
  );
}

export const inputCls = 'w-full rounded-[1.5rem] border border-[#d3e2f0] bg-white px-4 py-3 text-sm text-[#12243d] placeholder:text-[#12243d]/40 focus:border-[#1b5fc8] focus:outline-none focus:ring-2 focus:ring-[#1b5fc8]/25 disabled:opacity-60';
export const btnYellow = 'flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#f6c60e] px-6 py-4 font-display text-base font-bold text-[#0a2350] transition-colors hover:bg-[#ffdf6b] disabled:cursor-not-allowed disabled:opacity-50';

export function Field({ id, label, required, children, hint }: { id: string; label: string; required?: boolean; children: ReactNode; hint?: string | null }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-[#0a2350]">{label}{required && <span className="ml-0.5 text-[#f6c60e]">*</span>}</label>
      {children}
      {hint && <p className="text-xs text-[#ef5b35]">{hint}</p>}
    </div>
  );
}
