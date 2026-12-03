// Páginas e conteúdo: lista das páginas + editor de cada uma (textos, banners, CTA, FAQ, atrações, visibilidade, ordem).
// Tudo vai para o RASCUNHO; o público só vê depois de "Publicar alterações". Preço/lote/vigência NÃO se editam aqui (Planos e passaportes).
import { createContext, useContext, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Eye, EyeOff, Info, Plus, Trash2 } from 'lucide-react';
import { SaveBar } from '../../socios/formParts';
import { boxCls } from '../../socios/sociosShared';
import { PAGES, type PageKey, type SiteContent } from '../siteContent';
import { PARK_PHOTOS, photo } from '../siteApi';
import type { Cms } from './cms';
import { ImageField } from './media';
import { PageStatus, pageState } from './OverviewTab';
import { areaCls, btn, F, fieldCls, Panel, pathFor, Toggle } from './ui';

type Path = Array<string | number>;
function setIn<T>(obj: T, path: Path, value: unknown): T {
  if (!path.length) return value as T;
  const [k, ...rest] = path;
  const base = (Array.isArray(obj) ? [...(obj as unknown[])] : { ...(obj as Record<string, unknown>) }) as Record<string | number, unknown>;
  base[k] = setIn((obj as Record<string | number, unknown>)?.[k], rest, value);
  return base as T;
}
function move<T>(list: T[], i: number, d: number): T[] { const l = [...list]; const j = i + d; if (j < 0 || j >= l.length) return l; [l[i], l[j]] = [l[j], l[i]]; return l; }

// Campo de texto ligado ao rascunho (contexto estável: digitar não perde o foco)
const EditCtx = createContext<{ d: SiteContent; up: (p: Path, v: unknown) => void; ro: boolean } | null>(null);
function T({ label, path, help, area, max = 300, rows = 3 }: { label: string; path: Path; help?: string; area?: boolean; max?: number; rows?: number }) {
  const { d, up, ro } = useContext(EditCtx)!;
  const v = path.reduce<unknown>((o, k) => (o as Record<string | number, unknown>)?.[k], d) as string | undefined;
  return (
    <F label={label} help={help}>
      {area
        ? <textarea className={areaCls} rows={rows} disabled={ro} maxLength={max} value={v ?? ''} onChange={(e) => up(path, e.target.value)} />
        : <input className={fieldCls} disabled={ro} maxLength={max} value={v ?? ''} onChange={(e) => up(path, e.target.value)} />}
    </F>
  );
}

const TOKENS_HELP = 'Marcadores: {plano} {vigencia} {VIGENCIA} {max_pessoas} {idade_gratis} {lote} — preenchidos pelo plano em Planos e passaportes. *texto* = destaque.';

export function PagesTab({ cms, canManage, page, setPage, onPreview }: { cms: Cms; canManage: boolean; page: string | null; setPage: (p: string | null) => void; onPreview: (path: string) => void }) {
  const d = cms.draft!;
  const ro = !canManage;
  const [saving, setSaving] = useState(false);
  const key = (PAGES.some((p) => p.key === page) ? page : 'home') as PageKey;
  const up = (path: Path, v: unknown) => cms.setDraft(setIn(d, path, v));
  const save = async () => {
    setSaving(true);
    try { await cms.saveDraft(); toast.success('Rascunho salvo. Use “Publicar alterações” para colocar no ar.'); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  return (
    <EditCtx.Provider value={{ d, up, ro }}>
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <aside className={`${boxCls} h-fit p-2`}>
        <p className="px-2 pb-2 pt-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">Páginas</p>
        <ul className="flex flex-col gap-0.5">
          {PAGES.map((p) => (
            <li key={p.key}>
              <button type="button" onClick={() => setPage(p.key)} aria-current={key === p.key}
                className={`flex w-full flex-col items-start gap-1 rounded-[var(--radius-control)] px-3 py-2 text-left text-sm ${key === p.key ? 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]'}`}>
                <span className="font-medium">{p.label}</span>
                <PageStatus s={pageState(cms, p.key)} />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div className="flex min-w-0 flex-col gap-4">
        <Panel title={PAGES.find((p) => p.key === key)!.label} subtitle={key === 'home' || key === 'amai_prime' ? 'Home e AMAI PRIME são a mesma página (capa + painel de contratação).' : `Endereço: /site/${cms.settings?.public_slug ?? 'amai'}/${pathFor(key)}`}
          actions={<button type="button" className={btn} onClick={() => onPreview(pathFor(key))}><Eye className="h-4 w-4" /> Prévia</button>}>
          <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-hover)] px-3 py-2 text-sm">
            {key === 'home' ? <span className="text-[var(--color-text-secondary)]">A Home está sempre no ar enquanto o site estiver ligado.</span> : (
              <>
                {d.pages[key].visible ? <Eye className="h-4 w-4 text-[var(--accent-primary)]" /> : <EyeOff className="h-4 w-4 text-[var(--color-text-muted)]" />}
                <span className="flex-1 text-[var(--color-text-primary)]">{d.pages[key].visible ? 'Página visível no site' : 'Página oculta (não aparece no site nem no rodapé)'}</span>
                <Toggle label="Página visível" on={d.pages[key].visible} disabled={ro} onChange={(v) => up(['pages', key, 'visible'], v)} />
              </>
            )}
          </div>
          {key === 'regimento' && d.regimento.admin_note && <p className="mt-3 rounded-[var(--radius-control)] bg-[rgba(245,158,11,0.14)] px-3 py-2 text-xs text-[var(--color-text-primary)]">{d.regimento.admin_note}</p>}
        </Panel>

        {(key === 'home' || key === 'amai_prime') && <PrimeEditor d={d} up={up} ro={ro} />}
        {key === 'o_parque' && (
          <>
            <Panel title="Topo da página"><div className="grid gap-3 md:grid-cols-2"><T label="Título" path={['o_parque', 'title']} max={120} /><T label="Subtítulo" path={['o_parque', 'subtitle']} />
              <ImageField label="Foto de fundo do topo" url={d.o_parque.image} alt={d.o_parque.image_alt} disabled={ro} fallback={photo('fortaleza')} onChange={(u, a) => cms.setDraft({ ...d, o_parque: { ...d.o_parque, image: u, image_alt: a } })} /></div></Panel>
            <Panel title="Apresentação"><div className="grid gap-3 md:grid-cols-3"><T label="Chamada pequena" path={['o_parque', 'kicker']} max={60} /><T label="Título" path={['o_parque', 'heading']} max={80} /><T label="Palavra manuscrita" path={['o_parque', 'heading_script']} max={40} /></div>
              <div className="mt-3"><T label="Texto (linha em branco = novo parágrafo)" path={['o_parque', 'text']} area rows={6} max={4000} /></div></Panel>
            <Panel title="Pilares" actions={!ro && <button type="button" className={btn} onClick={() => up(['o_parque', 'pillars'], [...d.o_parque.pillars, { title: '', text: '' }])}><Plus className="h-4 w-4" /> Incluir</button>}>
              <div className="grid gap-3 md:grid-cols-2"><T label="Chamada pequena" path={['o_parque', 'pillars_kicker']} max={60} /><T label="Título da seção" path={['o_parque', 'pillars_title']} max={80} /></div>
              <List items={d.o_parque.pillars} ro={ro} onChange={(l) => up(['o_parque', 'pillars'], l)} render={(_x, i) => (
                <div className="grid flex-1 gap-2 md:grid-cols-[1fr_2fr]"><T label="Título" path={['o_parque', 'pillars', i, 'title']} max={60} /><T label="Texto" path={['o_parque', 'pillars', i, 'text']} max={200} /></div>
              )} />
            </Panel>
            <Panel title="Chamada final"><div className="grid gap-3 md:grid-cols-2"><T label="Título" path={['o_parque', 'cta_title']} max={80} /><T label="Palavra manuscrita" path={['o_parque', 'cta_script']} max={40} /></div><div className="mt-3"><T label="Texto" path={['o_parque', 'cta_text']} area max={300} /></div></Panel>
          </>
        )}
        {key === 'atracoes' && (
          <>
            <Panel title="Topo e título"><div className="grid gap-3 md:grid-cols-2"><T label="Título" path={['atracoes', 'title']} max={120} /><T label="Subtítulo" path={['atracoes', 'subtitle']} /><T label="Chamada pequena" path={['atracoes', 'kicker']} max={60} /><T label="Título da seção" path={['atracoes', 'heading']} max={80} /><T label="Palavra manuscrita" path={['atracoes', 'heading_script']} max={40} /></div></Panel>
            <Panel title="Atrações" subtitle={d.atracoes.items.length ? 'Ordem = ordem no site.' : 'Sem atrações cadastradas: o site mostra as fotos padrão do parque.'}
              actions={!ro && (
                <div className="flex gap-2">
                  {!d.atracoes.items.length && <button type="button" className={btn} onClick={() => up(['atracoes', 'items'], PARK_PHOTOS.map((p) => ({ title: p.title, text: '', image: photo(p.key, true), alt: p.title })))}>Começar com as fotos padrão</button>}
                  <button type="button" className={btn} onClick={() => up(['atracoes', 'items'], [...d.atracoes.items, { title: 'Nova atração', text: '', image: '', alt: '' }])}><Plus className="h-4 w-4" /> Incluir</button>
                </div>
              )}>
              <List items={d.atracoes.items} ro={ro} onChange={(l) => up(['atracoes', 'items'], l)} render={(x, i) => (
                <div className="grid flex-1 gap-3 md:grid-cols-[220px_1fr]">
                  <ImageField label="Foto" url={x.image ?? ''} alt={x.alt} disabled={ro} aspect="aspect-[4/3]" onChange={(u, a) => up(['atracoes', 'items', i], { ...x, image: u, alt: a })} />
                  <div className="grid content-start gap-2"><T label="Nome" path={['atracoes', 'items', i, 'title']} max={60} /><T label="Texto curto" path={['atracoes', 'items', i, 'text']} area max={200} rows={2} /><T label="Altura mínima (opcional)" path={['atracoes', 'items', i, 'min_height']} max={20} help="Ex.: 120 cm" /></div>
                </div>
              )} />
            </Panel>
            <Panel title="Observação no fim da página"><T label="Texto" path={['atracoes', 'note']} area max={600} /></Panel>
          </>
        )}
        {key === 'faq' && (
          <>
            <Panel title="Topo e título"><div className="grid gap-3 md:grid-cols-2"><T label="Título" path={['faq', 'title']} max={120} /><T label="Subtítulo" path={['faq', 'subtitle']} /><T label="Chamada pequena" path={['faq', 'kicker']} max={60} /><T label="Título da seção" path={['faq', 'heading']} max={80} /><T label="Palavra manuscrita" path={['faq', 'heading_script']} max={40} /></div><p className="mt-2 text-[11px] text-[var(--color-text-muted)]">{TOKENS_HELP}</p></Panel>
            <Panel title="Grupos de perguntas" subtitle="Pergunta sem resposta não aparece no site." actions={!ro && <button type="button" className={btn} onClick={() => up(['faq', 'groups'], [...d.faq.groups, { title: 'Novo grupo', items: [{ q: '', a: '' }] }])}><Plus className="h-4 w-4" /> Grupo</button>}>
              <List items={d.faq.groups} ro={ro} onChange={(l) => up(['faq', 'groups'], l)} render={(g, gi) => (
                <div className="flex flex-1 flex-col gap-2">
                  <T label="Nome do grupo" path={['faq', 'groups', gi, 'title']} max={60} />
                  <List items={g.items} ro={ro} onChange={(l) => up(['faq', 'groups', gi, 'items'], l)} render={(_q, qi) => (
                    <div className="grid flex-1 gap-2 md:grid-cols-[1fr_1.6fr]"><T label="Pergunta" path={['faq', 'groups', gi, 'items', qi, 'q']} max={200} /><T label="Resposta" path={['faq', 'groups', gi, 'items', qi, 'a']} area rows={3} max={1500} /></div>
                  )} />
                  {!ro && <button type="button" className={`${btn} self-start`} onClick={() => up(['faq', 'groups', gi, 'items'], [...g.items, { q: '', a: '' }])}><Plus className="h-4 w-4" /> Pergunta</button>}
                </div>
              )} />
            </Panel>
          </>
        )}
        {key === 'contato' && <Panel title="Contato" subtitle="WhatsApp, e-mail e endereço vêm de Configurações."><div className="grid gap-3 md:grid-cols-2"><T label="Título" path={['contato', 'title']} max={120} /><T label="Subtítulo" path={['contato', 'subtitle']} /></div><div className="mt-3"><T label="Observação (canais diretos)" path={['contato', 'text']} area max={300} /></div></Panel>}
        {(key === 'privacidade' || key === 'regimento') && (
          <Panel title="Documento" subtitle="Texto exibido no site. O aceite de cada compra guarda a versão publicada na data.">
            <div className="grid gap-3 md:grid-cols-3"><T label="Título" path={[key, 'title']} max={120} /><T label="Versão" path={[key, 'version']} max={40} /><T label="Publicado em" path={[key, 'published']} max={20} help="Ex.: 02/12/2026" /></div>
            <div className="mt-3"><T label="Texto completo" path={[key, 'body']} area rows={18} max={150000} /></div>
          </Panel>
        )}

        {canManage && <SaveBar dirty={cms.dirty} saving={saving} onSave={() => void save()} onDiscard={() => cms.setDraft(cms.savedDraft)} label="Salvar rascunho" />}
      </div>
    </div>
    </EditCtx.Provider>
  );
}

function PrimeEditor({ d, up, ro }: { d: SiteContent; up: (p: Path, v: unknown) => void; ro: boolean }) {
  const p = d.prime;
  return (
    <>
      <div className="flex items-start gap-2 rounded-[var(--radius-control)] bg-[var(--color-accent-subtle)] px-3 py-2 text-xs text-[var(--color-text-primary)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
        <span>Preços, lote, vigência (12 meses no AMAI PRIME), limite de pessoas e idade de gratuidade vêm do plano em <b>Planos e passaportes</b>. Aqui só os textos. {TOKENS_HELP}</span>
      </div>
      <Panel title="Capa">
        <div className="grid gap-3 md:grid-cols-2">
          <T label="Etiqueta amarela" path={['prime', 'tag']} max={60} help="Vazio = sem etiqueta. A etiqueta vermelha “Nº lote - vagas limitadas” vem do lote do plano." />
          <T label="Título" path={['prime', 'title']} max={60} help="Vazio = nome do plano. 1ª palavra branca, o resto amarelo." />
          <T label="Subtítulo" path={['prime', 'subtitle']} max={120} />
          <T label="Texto" path={['prime', 'text']} max={240} />
          <T label="Botão" path={['prime', 'cta']} max={60} />
          <T label="Nota abaixo do botão" path={['prime', 'secure_note']} max={80} />
          <T label="Selo redondo — título" path={['prime', 'badge_title']} max={30} />
          <T label="Selo redondo — texto" path={['prime', 'badge_text']} max={60} />
        </div>
        <div className="mt-3">
          <span className="text-xs font-medium text-[var(--color-text-secondary)]">Itens com ✓</span>
          <List items={p.chips} ro={ro} onChange={(l) => up(['prime', 'chips'], l)} render={(_c, i) => <div className="flex-1"><T label={`Item ${i + 1}`} path={['prime', 'chips', i]} max={60} /></div>} />
          {!ro && p.chips.length < 6 && <button type="button" className={`${btn} mt-2`} onClick={() => up(['prime', 'chips'], [...p.chips, ''])}><Plus className="h-4 w-4" /> Item</button>}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_220px]">
          <ImageField label="Foto da capa" url={p.hero_image} alt={p.hero_image_alt} disabled={ro} fallback="/site/img/complexo-toboaguas.jpg"
            onChange={(u, a) => up(['prime'], { ...p, hero_image: u, hero_image_alt: a })} />
          <F label="Enquadramento da foto" help="Qual parte da foto fica à vista quando a tela corta.">
            <select className={fieldCls} disabled={ro} value={p.hero_focus} onChange={(e) => up(['prime', 'hero_focus'], e.target.value)}>
              {[['50% 50%', 'Centro'], ['50% 0%', 'Topo'], ['50% 100%', 'Base'], ['0% 50%', 'Esquerda'], ['100% 50%', 'Direita']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </F>
        </div>
      </Panel>
      <Panel title="Alerta acima do painel" actions={<Toggle label="Mostrar alerta" on={p.alert_visible} disabled={ro} onChange={(v) => up(['prime', 'alert_visible'], v)} />}>
        <div className="grid gap-3 md:grid-cols-2">
          <T label="Título" path={['prime', 'alert_title']} max={60} /><T label="Destaque (laranja)" path={['prime', 'alert_highlight']} max={60} />
          <T label="Texto" path={['prime', 'alert_text']} area max={300} /><T label="Texto pequeno" path={['prime', 'alert_small']} max={60} />
        </div>
      </Panel>
      <Panel title="Painel de contratação">
        <div className="grid gap-3 md:grid-cols-2"><T label="Pergunta" path={['prime', 'question']} max={120} /><T label="Título do painel" path={['prime', 'panel_title']} max={120} help="*PRIME* = amarelo" /></div>
        <p className="mt-2 text-[11px] text-[var(--color-text-muted)]">Os botões de 1 a 6 pessoas, preços, lote e formas de pagamento são montados com o plano e as integrações habilitadas — não se editam aqui.</p>
      </Panel>
      <Panel title="Rodapé"><T label="Frase do rodapé" path={['footer', 'tagline']} area max={300} rows={2} /><T label="Telefone do rodapé (e-mail, endereço, CNPJ e redes vêm de Configurações)" path={['footer', 'phone']} max={30} /></Panel>
    </>
  );
}

function List<T>({ items, ro, onChange, render }: { items: T[]; ro: boolean; onChange: (l: T[]) => void; render: (x: T, i: number) => ReactElement }) {
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {items.map((x, i) => (
        <li key={i} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-2.5">
          {render(x, i)}
          {!ro && (
            <div className="flex shrink-0 flex-col gap-1 pt-5">
              <button type="button" aria-label="Subir" className={`${btn} h-8 px-2`} disabled={i === 0} onClick={() => onChange(move(items, i, -1))}><ArrowUp className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="Descer" className={`${btn} h-8 px-2`} disabled={i === items.length - 1} onClick={() => onChange(move(items, i, 1))}><ArrowDown className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="Tirar" className={`${btn} h-8 px-2 text-[var(--color-error)]`} onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
