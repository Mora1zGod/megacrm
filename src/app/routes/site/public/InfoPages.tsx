// Páginas institucionais (modelo amaipark.com): O parque, Atrações, FAQ, Contato e documentos (Política de privacidade, Regimento).
// Textos e fotos vêm do conteúdo PUBLICADO (Parque → Site e vendas → Páginas e conteúdo).
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronDown, FileText, Leaf, MapPin, Printer, Ruler, ShieldCheck, Users } from 'lucide-react';
import { policyBlocks, printHtml, renderPolicyHtml } from '../../socios/docTemplates';
import { PARK_PHOTOS, photo } from '../siteApi';
import { fill, safeMedia, type SiteContent, type Tokens } from '../siteContent';
import { Field, inputCls, PageHero, ScriptTitle, WhatsIcon, wa } from './SiteChrome';

const sectionWave = (
  <div className="relative h-14 w-full overflow-hidden bg-white sm:h-20" aria-hidden="true">
    <svg viewBox="0 0 1440 80" preserveAspectRatio="none" className="absolute inset-0 h-full w-full"><path d="M0 30C240 70 480 76 720 52s480-50 720-20v48H0Z" fill="#d8eef1" /></svg>
  </div>
);

function CtaBand({ title, script, text, children }: { title: string; script?: string; text?: string; children: React.ReactNode }) {
  return (
    <section className="bg-gradient-to-b from-[#1b5fc8] via-[#10366f] to-[#0a2350] py-16 text-white sm:py-20">
      <div className="mx-auto flex w-full max-w-7xl flex-col items-center gap-6 px-5 text-center sm:px-8">
        <ScriptTitle before={title} script={script} after={script ? '?' : ''} tone="amarelo" className="max-w-xl text-2xl !text-white sm:text-3xl" />
        {text && <p className="max-w-md text-white/75">{text}</p>}
        <div className="flex flex-col gap-3 pt-2 sm:flex-row">{children}</div>
      </div>
    </section>
  );
}
const btnPill = 'inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-[15px] font-semibold transition-colors';

export function OParquePage({ base, c }: { base: string; c: SiteContent }) {
  const p = c.o_parque;
  const icons = [<Leaf key="a" className="h-6 w-6" />, <Users key="b" className="h-6 w-6" />, <ShieldCheck key="c" className="h-6 w-6" />];
  const tones = ['bg-[#43a83c]/12 text-[#43a83c]', 'bg-[#ef5b35]/12 text-[#ef5b35]', 'bg-[#f6c60e]/25 text-[#0a2350]'];
  return (
    <main className="flex-1">
      <PageHero base={base} big crumbs={[{ label: 'O Parque' }]} title={p.title} subtitle={p.subtitle} image={safeMedia(p.image) ?? photo('fortaleza')} />
      <section className="relative overflow-hidden bg-white py-14 sm:py-20">
        <div className="absolute -right-24 -top-16 h-72 w-72 rounded-full bg-[#d8eef1]/40 blur-2xl" aria-hidden="true" />
        <div className="relative mx-auto w-full max-w-3xl px-5 sm:px-8">
          {p.kicker && <p className="rotulo-secao text-[#1b5fc8]">{p.kicker}</p>}
          {(p.heading || p.heading_script) && <ScriptTitle before={p.heading} script={p.heading_script} className="mt-3 text-2xl leading-[1.15] sm:text-3xl" />}
          <div className="mt-5 flex flex-col gap-4 text-base text-[#12243d]/75">{p.text.split(/\n{2,}/).map((t, i) => <p key={i} className="whitespace-pre-line">{t}</p>)}</div>
        </div>
      </section>
      {p.pillars.length > 0 && (
        <>
          {sectionWave}
          <section className="bg-[#d8eef1] py-14 sm:py-20">
            <div className="mx-auto w-full max-w-7xl px-5 sm:px-8">
              <div className="text-center">
                {p.pillars_kicker && <p className="rotulo-secao text-[#1b5fc8]">{p.pillars_kicker}</p>}
                {p.pillars_title && <h2 className="mt-2 text-2xl sm:text-3xl">{p.pillars_title}</h2>}
              </div>
              <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
                {p.pillars.map((x, i) => (
                  <div key={i} className="flex flex-col gap-3 rounded-[1.5rem] border border-[#d3e2f0] bg-white p-6 shadow-[0_1px_2px_rgba(11,59,46,0.06)]">
                    <span className={`flex h-12 w-12 items-center justify-center rounded-[1.5rem] ${tones[i % 3]}`}>{icons[i % 3]}</span>
                    <h3 className="font-display text-base font-bold text-[#0a2350]">{x.title}</h3>
                    <p className="text-sm leading-relaxed text-[#12243d]/65">{x.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
      {(p.cta_title || p.cta_script) && (
        <CtaBand title={p.cta_title} script={p.cta_script} text={p.cta_text}>
          {c.pages.atracoes.visible && <Link className={`${btnPill} bg-[#f6c60e] text-[#0a2350] hover:bg-[#ffdf6b]`} to={`${base}/atracoes`}>Ver as atrações<ArrowRight className="h-4 w-4" /></Link>}
          <Link className={`${btnPill} border border-white/40 text-white hover:bg-white/10`} to={`${base}#simular`}>Conhecer o PRIME</Link>
        </CtaBand>
      )}
    </main>
  );
}

export function AtracoesPage({ base, c }: { base: string; c: SiteContent }) {
  const a = c.atracoes;
  const items = a.items.length ? a.items : PARK_PHOTOS.map((p) => ({ title: p.title, text: '', image: photo(p.key, true), alt: p.title, min_height: '' }));
  return (
    <main className="flex-1">
      <PageHero base={base} big crumbs={[{ label: 'Atrações' }]} title={a.title} subtitle={a.subtitle} image={safeMedia(items[0]?.image) ?? photo('complexo-toboaguas')} />
      <section className="bg-[#d8eef1] py-14 sm:py-20">
        <div className="mx-auto w-full max-w-7xl px-5 sm:px-8">
          <div className="text-center">
            {a.kicker && <p className="rotulo-secao text-[#1b5fc8]">{a.kicker}</p>}
            {(a.heading || a.heading_script) && <ScriptTitle before={a.heading} script={a.heading_script} className="mt-2 text-2xl sm:text-3xl" />}
          </div>
          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((x, i) => (
              <article key={`${x.title}-${i}`} className="overflow-hidden rounded-[1.5rem] border border-[#d3e2f0] bg-white shadow-[0_1px_2px_rgba(11,59,46,0.06)]">
                <div className="relative aspect-[4/3] bg-[#e7f1fa]">
                  {safeMedia(x.image) && <img src={safeMedia(x.image)!} alt={x.alt || x.title} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
                </div>
                <div className="p-5">
                  <h3 className="font-display text-base font-bold text-[#0a2350]">{x.title}</h3>
                  {x.text && <p className="mt-1 text-sm leading-relaxed text-[#12243d]/60">{x.text}</p>}
                  {x.min_height && <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[#1b5fc8]"><Ruler className="h-3.5 w-3.5" />Altura mínima: {x.min_height}</p>}
                </div>
              </article>
            ))}
          </div>
          {a.note && <p className="mx-auto mt-12 max-w-2xl text-center text-xs leading-relaxed text-[#12243d]/55">{a.note}</p>}
        </div>
      </section>
      <CtaBand title="Garanta o seu" script="passaporte" text="Escolha quantas pessoas e a forma de pagamento.">
        <Link className={`${btnPill} bg-[#f6c60e] text-[#0a2350] hover:bg-[#ffdf6b]`} to={`${base}#simular`}>Comprar agora<ArrowRight className="h-4 w-4" /></Link>
      </CtaBand>
    </main>
  );
}

export function FaqPage({ base, c, tokens, whatsapp }: { base: string; c: SiteContent; tokens: Tokens; whatsapp: string | null }) {
  const f = c.faq;
  const groups = f.groups.map((g) => ({ title: g.title, items: g.items.map((x) => ({ q: fill(x.q, tokens), a: fill(x.a, tokens) })).filter((x) => x.q && x.a) })).filter((g) => g.items.length);
  const [open, setOpen] = useState<string | null>(groups[0] ? `0-0` : null);
  return (
    <main className="flex-1">
      <PageHero base={base} crumbs={[{ label: 'FAQ' }]} title={f.title} subtitle={f.subtitle} />
      <section className="bg-[#d8eef1] py-14 sm:py-20">
        <div className="mx-auto w-full max-w-3xl px-5 sm:px-8">
          <div className="mb-8 text-center">
            {f.kicker && <p className="rotulo-secao text-[#1b5fc8]">{f.kicker}</p>}
            {(f.heading || f.heading_script) && <ScriptTitle before={f.heading} script={f.heading_script} className="mt-2 text-2xl sm:text-3xl" />}
          </div>
          <div className="flex flex-col gap-10">
            {groups.map((g, gi) => (
              <div key={gi}>
                <h2 className="mb-4 text-xl">{g.title}</h2>
                <div className="flex flex-col divide-y divide-[#d3e2f0] rounded-[1.5rem] border border-[#d3e2f0] bg-white">
                  {g.items.map((x, i) => {
                    const k = `${gi}-${i}`; const on = open === k;
                    return (
                      <div key={k}>
                        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : k)} className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left">
                          <span className="font-semibold text-[#0a2350]">{x.q}</span>
                          <ChevronDown className={`h-5 w-5 shrink-0 text-[#1b5fc8] transition-transform ${on ? 'rotate-180' : ''}`} />
                        </button>
                        {on && <p className="whitespace-pre-line px-6 pb-5 text-sm leading-relaxed text-[#12243d]/70">{x.a}</p>}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {!groups.length && <p className="text-center text-sm text-[#12243d]/60">Nenhuma pergunta publicada ainda.</p>}
          </div>
        </div>
      </section>
      <CtaBand title="Não encontrou o que" script="procurava" text="Fale com a nossa Central de Atendimento.">
        {wa(whatsapp) && <a className={`${btnPill} bg-[#25D366] text-white hover:opacity-90`} href={wa(whatsapp, 'Olá! Tenho uma dúvida sobre o AMAI Park.')!} target="_blank" rel="noopener noreferrer"><WhatsIcon className="h-5 w-5" />Falar no WhatsApp</a>}
        {c.pages.contato.visible && <Link className={`${btnPill} border border-white/40 text-white hover:bg-white/10`} to={`${base}/contato`}>Contato</Link>}
      </CtaBand>
    </main>
  );
}

// Contato: a mensagem sai pelo WhatsApp da Central (o site não guarda o formulário)
export function ContatoPage({ base, c, whatsapp, address, email }: { base: string; c: SiteContent; whatsapp: string | null; address: string | null; email: string | null }) {
  const k = c.contato;
  const [f, setF] = useState({ nome: '', telefone: '', mensagem: '' });
  const [err, setErr] = useState<string | null>(null);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (f.nome.trim().length < 2 || f.mensagem.trim().length < 5) { setErr('Preencha o nome e a mensagem.'); return; }
    const url = wa(whatsapp, `Olá! Sou ${f.nome.trim()}${f.telefone.trim() ? ` (${f.telefone.trim()})` : ''}.\n\n${f.mensagem.trim()}`);
    if (url) window.open(url, '_blank', 'noopener');
  };
  return (
    <main className="flex-1">
      <PageHero base={base} crumbs={[{ label: 'Contato' }]} title={k.title} subtitle={k.subtitle} />
      <section className="bg-[#d8eef1] py-14 sm:py-20">
        <div className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-6 px-5 sm:px-8 lg:grid-cols-[1fr_340px] lg:gap-10">
          <div className="rounded-[1.5rem] border border-[#d3e2f0] bg-white p-7 shadow-[0_1px_2px_rgba(11,59,46,0.06)] sm:p-8">
            <p className="rotulo-secao text-[#1b5fc8]">Mensagem</p>
            <h2 className="mt-2 font-display text-xl font-bold text-[#0a2350] sm:text-2xl">Envie sua mensagem</h2>
            <p className="mt-1.5 text-sm text-[#12243d]/60">Ao enviar, abrimos o WhatsApp da nossa Central com a sua mensagem pronta.</p>
            {wa(whatsapp) ? (
              <form className="mt-7 flex flex-col gap-5" noValidate onSubmit={send}>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <Field id="ct-nome" label="Nome" required><input id="ct-nome" className={inputCls} autoComplete="name" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
                  <Field id="ct-tel" label="Telefone"><input id="ct-tel" className={inputCls} autoComplete="tel" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} /></Field>
                </div>
                <Field id="ct-msg" label="Mensagem" required><textarea id="ct-msg" rows={5} className={`${inputCls} resize-y`} value={f.mensagem} onChange={(e) => setF({ ...f, mensagem: e.target.value })} /></Field>
                {err && <p role="alert" className="text-sm font-semibold text-[#b53a1d]">{err}</p>}
                <button type="submit" className="inline-flex items-center justify-center gap-2 self-start rounded-full bg-[#f6c60e] px-7 py-3.5 text-[15px] font-semibold text-[#0a2350] hover:bg-[#ffdf6b]"><WhatsIcon className="h-4 w-4" />Enviar pelo WhatsApp</button>
              </form>
            ) : <p className="mt-6 text-sm text-[#12243d]/60">O WhatsApp da Central ainda não foi informado.</p>}
          </div>
          <aside className="flex flex-col gap-4 rounded-[1.5rem] border border-[#d3e2f0] bg-white p-7 shadow-[0_1px_2px_rgba(11,59,46,0.06)]">
            <p className="rotulo-secao text-[#1b5fc8]">Canais diretos</p>
            {address && <p className="flex gap-3 text-sm text-[#12243d]/75"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#1b5fc8]" />{address}</p>}
            {wa(whatsapp) && <a className="flex items-center gap-3 text-sm font-semibold text-[#1b5fc8] hover:underline" href={wa(whatsapp)!} target="_blank" rel="noopener noreferrer"><WhatsIcon className="h-4 w-4" />WhatsApp</a>}
            {email && <a className="text-sm font-semibold text-[#1b5fc8] hover:underline" href={`mailto:${email}`}>{email}</a>}
            {k.text && <p className="text-xs text-[#12243d]/55">{k.text}</p>}
          </aside>
        </div>
      </section>
    </main>
  );
}

// **x** → negrito (texto do CMS; o React escapa o resto)
function Rich({ t }: { t: string }) {
  return <>{t.split(/(\*\*.+?\*\*)/g).map((x, i) => (x.startsWith('**') && x.endsWith('**') ? <b key={i} className="font-bold text-[#0a2350]">{x.slice(2, -2)}</b> : x))}</>;
}
type DocContent = { title: string; version: string; published: string; body: string; subtitle?: string; header_right?: string; footer?: string };

export function DocPage({ base, doc, label }: { base: string; doc: DocContent; label: string }) {
  // Texto com marcação ("## seção", "- item") = layout do documento oficial (mesmo do PDF) + "Imprimir / PDF"
  const marked = /^## /m.test(doc.body);
  const paras = doc.body.split(/\n+/).filter((x) => x.trim());
  const isHead = (t: string) => /^\d+(\.\d+)*[.)]?\s/.test(t) && t.length < 120 || (t === t.toUpperCase() && t.length < 120 && /[A-Z]/.test(t));
  return (
    <main className="flex-1">
      <PageHero base={base} crumbs={[{ label: 'Documentos e políticas', to: `${base}/termos` }, { label }]} title={doc.title} subtitle={doc.version || null} />
      <section className="bg-[#e7f1fa] py-14 sm:py-16">
        <div className="mx-auto w-full max-w-3xl px-5 sm:px-8">
          {marked ? (
            <article className="rounded-[1.5rem] border border-[#d3e2f0] bg-white px-5 py-7 text-[15px] leading-relaxed text-[#1b2433] sm:px-10 sm:py-10">
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3 border-b border-[#d5dbe6] pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold uppercase text-[#13306b]">{doc.title}</h2>
                  {(doc.subtitle ?? '').split('\n').filter(Boolean).map((x, i) => <p key={i} className={i === 0 ? 'text-sm font-bold text-[#13306b]' : 'mt-0.5 text-xs italic text-[#5b6478]'}>{x}</p>)}
                </div>
                <button type="button" onClick={() => printHtml(renderPolicyHtml(doc))} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#d3e2f0] px-3.5 py-1.5 text-xs font-bold text-[#1b5fc8] hover:bg-[#1b5fc8]/5"><Printer className="h-3.5 w-3.5" />Imprimir / PDF</button>
              </div>
              {policyBlocks(doc.body).map((b, i) => {
                if (b.kind === 'titulo') return <h3 key={i} className="mb-2.5 mt-7 border-b-2 border-[#c9971c] pb-1 text-sm font-bold uppercase tracking-wide text-[#13306b]">{b.text}</h3>;
                if (b.kind === 'lista') return <ul key={i} className="mb-3 flex list-disc flex-col gap-1.5 pl-5 marker:text-[#c9971c]">{b.text.split('\n').map((l, j) => <li key={j}><Rich t={l} /></li>)}</ul>;
                if (b.kind === 'meta') return <p key={i} className="mt-6 text-sm italic text-[#5b6478]"><Rich t={b.text} /></p>;
                if (b.kind === 'anexo') return <p key={i} className="text-center font-bold text-[#13306b]"><Rich t={b.text} /></p>;
                return <p key={i} className="mb-3 text-justify"><Rich t={b.text} /></p>;
              })}
            </article>
          ) : (
            <div className="flex flex-col gap-4 text-base text-[#12243d]/75">
              {paras.map((t, i) => (isHead(t) ? <p key={i} className="pt-2 font-bold text-[#0a2350]">{t}</p> : <p key={i} className="whitespace-pre-line">{t}</p>))}
            </div>
          )}
          {doc.published && <p className="mt-10 text-xs text-[#12243d]/50">Publicado em {doc.published}</p>}
        </div>
      </section>
    </main>
  );
}

export function TermosPage({ base, c }: { base: string; c: SiteContent }) {
  const docs = [
    c.pages.regimento.visible && c.regimento.body ? { to: 'regimento', title: c.regimento.title, text: 'Regras de acesso, agendamento, permanência, segurança e conduta no parque.' } : null,
    c.pages.privacidade.visible && c.privacidade.body ? { to: 'privacidade', title: c.privacidade.title, text: 'Como o AMAI Park trata os seus dados pessoais, conforme a LGPD.' } : null,
  ].filter(Boolean) as Array<{ to: string; title: string; text: string }>;
  return (
    <main className="flex-1">
      <PageHero base={base} crumbs={[{ label: 'Documentos e políticas' }]} title="Documentos e políticas" />
      <section className="bg-[#e7f1fa] py-14 sm:py-16">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-5 sm:px-8">
          {docs.map((d) => (
            <Link key={d.to} to={`${base}/${d.to}`} className="flex items-center gap-4 rounded-[1.5rem] border border-[#d3e2f0] bg-white p-5 hover:border-[#1b5fc8]">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1b5fc8]/10 text-[#1b5fc8]"><FileText className="h-5 w-5" /></span>
              <span className="min-w-0"><span className="block font-display font-bold text-[#0a2350]">{d.title}</span><span className="block text-sm text-[#12243d]/60">{d.text}</span></span>
            </Link>
          ))}
          <p className="text-sm text-[#12243d]/60">O contrato do plano é apresentado durante a contratação, para leitura e aceite.</p>
        </div>
      </section>
    </main>
  );
}
