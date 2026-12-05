// Conteúdo editável do site (Parque → Site e vendas → Páginas e conteúdo). Fica em whatsapp_hub.site_content
// (rascunho × publicado). Preço, lote, vigência e contrato NUNCA ficam aqui: vêm de Planos e passaportes.
// Textos podem usar marcadores preenchidos pelo plano: {plano} {vigencia} {VIGENCIA} {max_pessoas} {idade_gratis} {lote}.
// Marcador sem valor (ex.: plano sem idade de gratuidade) = o texto não aparece. *palavra* = destaque amarelo/laranja.
import type { SitePlan } from './siteApi';

export interface FaqItem { q: string; a: string }
export interface Attraction { title: string; text?: string; image?: string; alt?: string; min_height?: string }
export interface SiteContent {
  schema?: number;
  pages: Record<PageKey, { visible: boolean }>;
  prime: {
    tag: string; title: string; subtitle: string; text: string; chips: string[]; cta: string; secure_note: string;
    badge_title: string; badge_text: string; hero_image: string; hero_image_alt: string; hero_focus: string;
    alert_visible: boolean; alert_title: string; alert_highlight: string; alert_text: string; alert_small: string;
    question: string; panel_title: string;
  };
  checkout: {
    titular_title: string; titular_text: string; dependents_note: string; resumo_title: string; resumo_text: string;
    docs_title: string; docs_text: string; decl_title: string; decl_text: string; decl_body: string; accept_text: string;
    pay_button: string; pending_title: string; pix_note: string; paid_title: string; paid_text: string; paid_cta: string;
    sales_closed_text: string;
  };
  o_parque: {
    title: string; subtitle: string; kicker: string; heading: string; heading_script: string; text: string; image: string; image_alt: string;
    pillars_kicker: string; pillars_title: string; pillars: Array<{ title: string; text: string }>;
    cta_title: string; cta_script: string; cta_text: string;
  };
  atracoes: { title: string; subtitle: string; kicker: string; heading: string; heading_script: string; items: Attraction[]; note: string };
  faq: { title: string; subtitle: string; kicker: string; heading: string; heading_script: string; groups: Array<{ title: string; items: FaqItem[] }> };
  contato: { title: string; subtitle: string; text: string };
  privacidade: { title: string; version: string; published: string; body: string; subtitle?: string; header_right?: string; footer?: string };
  regimento: { title: string; version: string; published: string; body: string; admin_note?: string; subtitle?: string; header_right?: string; footer?: string };
  footer: { tagline: string; phone?: string };
  appearance: { logo: string; favicon: string };
  seo: { title: string; description: string };
}

export type PageKey = 'home' | 'amai_prime' | 'o_parque' | 'atracoes' | 'faq' | 'contato' | 'privacidade' | 'regimento';

export const PAGES: Array<{ key: PageKey; label: string; path: string }> = [
  { key: 'home', label: 'Home', path: '' },
  { key: 'amai_prime', label: 'AMAI PRIME', path: 'amai-prime' },
  { key: 'atracoes', label: 'Atrações', path: 'atracoes' },
  { key: 'o_parque', label: 'O parque', path: 'o-parque' },
  { key: 'faq', label: 'FAQ', path: 'faq' },
  { key: 'contato', label: 'Contato', path: 'contato' },
  { key: 'regimento', label: 'Regimento interno', path: 'regimento' },
  { key: 'privacidade', label: 'Política de privacidade', path: 'privacidade' },
];

// Valores mínimos quando o banco ainda não tem o conteúdo (o conteúdo oficial completo vem da migração).
// Declarações padrão do checkout (03/12/2026, modelo do site antigo, sem "PDF disponível": documento só se VISUALIZA, não se baixa).
// Uma declaração por parágrafo; *texto* = destaque em negrito.
export const DECL_PADRAO = [
  'Declaro que tive acesso, para leitura, aos documentos oficiais do {plano} (contrato, Regimento Interno e Política de Privacidade) antes da assinatura deste Termo.',
  'Compreendi todas as condições do {plano} e concordo com os termos do Contrato de Cessão de Direito de Uso e do Regimento Interno do AMAI PARK.',
  'Autorizo o tratamento dos meus dados pessoais e dos beneficiários para execução do contrato, gestão do programa e controle de acesso ao parque, conforme a Lei Geral de Proteção de Dados (LGPD).',
  '*Autorizo o uso dos meus dados biométricos (reconhecimento facial) e dos meus dependentes/beneficiários para identificação e controle de acesso ao parque.*',
  'Declaro que as informações prestadas neste Termo são verdadeiras e assumo a responsabilidade por sua atualização sempre que houver alteração.',
  'Declaro que compreendi que o acesso ao parque está sujeito às regras operacionais previstas no Regimento Interno e ao cumprimento das obrigações contratuais.',
  'Comprometo-me a manter meus dados cadastrais e dos beneficiários sempre atualizados.',
  'Estou ciente de que o uso do {plano} está condicionado ao cumprimento do Regimento Interno do parque.',
  'A contratação foi realizada por livre e espontânea manifestação de vontade, sem coação ou vício de consentimento.',
].join('\n\n');

export const DEFAULT_CONTENT: SiteContent = {
  schema: 1,
  pages: { home: { visible: true }, amai_prime: { visible: true }, o_parque: { visible: false }, atracoes: { visible: false }, faq: { visible: false },
    contato: { visible: true }, privacidade: { visible: false }, regimento: { visible: false } },
  prime: {
    tag: '', title: '', subtitle: '{vigencia} de diversão para sua família', text: '', chips: [], cta: 'Garantir meu passaporte',
    secure_note: 'Contratação digital e segura.', badge_title: '{VIGENCIA}', badge_text: '', hero_image: '', hero_image_alt: '', hero_focus: '50% 50%',
    alert_visible: false, alert_title: '', alert_highlight: '', alert_text: '', alert_small: '',
    question: 'Quantas pessoas vão fazer parte do seu passaporte?', panel_title: 'Monte seu *passaporte* e escolha a forma de pagamento',
  },
  checkout: {
    titular_title: 'Seus dados', titular_text: 'São os dados do titular do contrato.', dependents_note: '',
    resumo_title: 'Confira e assine', resumo_text: 'Se algo estiver errado, dá para corrigir agora.',
    docs_title: 'Documentos do contrato', docs_text: 'Contrato do plano', decl_title: 'Declarações e autorizações', decl_text: 'Autorizações e LGPD', decl_body: DECL_PADRAO,
    accept_text: 'Li e aceito os documentos do contrato.', pay_button: 'Assinar e pagar', pending_title: 'Falta só o pagamento',
    pix_note: 'A tela se atualiza sozinha quando o pagamento cair.', paid_title: 'Pagamento confirmado!', paid_text: '',
    paid_cta: 'Enviar meu pedido pelo WhatsApp', sales_closed_text: 'As vendas pelo site estão pausadas no momento.',
  },
  o_parque: { title: 'O parque', subtitle: '', kicker: '', heading: '', heading_script: '', text: '', image: '', image_alt: '', pillars_kicker: '', pillars_title: '', pillars: [], cta_title: '', cta_script: '', cta_text: '' },
  atracoes: { title: 'Atrações', subtitle: '', kicker: '', heading: '', heading_script: '', items: [], note: '' },
  faq: { title: 'Perguntas frequentes', subtitle: '', kicker: '', heading: '', heading_script: '', groups: [] },
  contato: { title: 'Fale com a gente', subtitle: '', text: '' },
  privacidade: { title: 'Política de privacidade', version: '', published: '', body: '' },
  regimento: { title: 'Regimento interno', version: '', published: '', body: '' },
  footer: { tagline: 'O parque aquático do Acre. Diversão, natureza e experiências inesquecíveis para toda a família.', phone: '(68) 3224-4345' },
  appearance: { logo: '', favicon: '' },
  seo: { title: '', description: '' },
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function deepMerge<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return (over === undefined || over === null ? base : (over as T));
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) out[k] = k in out ? deepMerge(out[k], v) : v;
  return out as T;
}
export const withDefaults = (c: unknown): SiteContent => deepMerge(DEFAULT_CONTENT, c ?? {});

export type Tokens = Record<string, string | undefined>;

export function termText(plan: Pick<SitePlan, 'term_kind' | 'term_value'> | null | undefined): string | undefined {
  if (!plan) return undefined;
  if (plan.term_kind === 'meses' && plan.term_value) return `${plan.term_value} meses`;
  if (plan.term_kind === 'anos_inauguracao' && plan.term_value) return `${plan.term_value} ${plan.term_value === 1 ? 'ano' : 'anos'}`;
  if (plan.term_kind === 'vitalicio') return 'vigência vitalícia';
  return undefined;
}

export function planTokens(plan: SitePlan | null, lote?: number | null): Tokens {
  const vig = termText(plan);
  const maxP = plan?.prices.length ? Math.max(...plan.prices.map((p) => p.people)) : undefined;
  return {
    plano: plan?.name,
    vigencia: vig,
    VIGENCIA: vig?.toUpperCase(),
    max_pessoas: maxP != null ? String(maxP) : undefined,
    idade_gratis: plan?.child_free_age != null ? `${plan.child_free_age} ${plan.child_free_age === 1 ? 'ano' : 'anos'}` : undefined,
    lote: lote != null ? String(lote) : undefined,
  };
}

// Troca os marcadores; se algum ficar sem valor, devolve null (o texto não é mostrado — nunca aparece "{vigencia}" no site).
export function fill(text: string | undefined | null, t: Tokens): string | null {
  if (!text) return null;
  let missing = false;
  const out = text.replace(/\{([A-Za-z_]+)\}/g, (_m, k: string) => {
    const v = t[k];
    if (v == null || v === '') { missing = true; return ''; }
    return v;
  });
  return missing ? null : out;
}

// URL de imagem/vídeo aceita no site: só https (Storage do CRM) ou arquivo do próprio site (/site/…).
export const safeMedia = (u: string | undefined | null): string | null => (u && (/^https:\/\//.test(u) || /^\/site\/[\w./-]+$/.test(u)) ? u : null);

export const planLabel = (plan: { name: string }, people: number) => (people <= 1 ? `${plan.name} Individual` : `${plan.name} Família até ${people}`);
export const peopleShort = (people: number) => (people <= 1 ? 'Só o titular' : `Titular + ${people - 1} ${people - 1 === 1 ? 'dependente' : 'dependentes'}`);
