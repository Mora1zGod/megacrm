// ============================================================================
// site-public  (PÚBLICA — sem verificação de JWT)
// ----------------------------------------------------------------------------
// Site institucional + venda de passaportes (/site). A org sai do APELIDO do site (site_settings.public_slug, site
// ligado); nada de org/preço vem do navegador.
//
//   { action: 'site',      site }                                   → textos do site + vitrine (soc_public_plans) + contrato
//   { action: 'checkout',  site, plan_id, price_id, method: 'pix'|'card', holder, dependents?, accept_terms: true }
//                                                                   → pedido + Pix no ASAAS (ou intent de cartão na Getnet) → { code, pay_url? }
//   { action: 'card_pay',  site, code, cpf }                        → link da tela de cartão da Getnet (reaproveita até 50 min; depois gera outro)
//   { action: 'card_charge', site, code, cpf, card, installments }  → cartão pelo ASAAS NO PRÓPRIO SITE (igual ao site antigo do Pocket):
//        os dados do cartão passam só em memória por esta função a caminho do ASAAS — nunca são gravados nem vão para log.
//   { action: 'status',    site, code, cpf }                        → situação do pedido (+ Pix enquanto aguarda)
//   { action: 'my_orders', site, cpf, email }                       → "Minhas compras" (CPF + e-mail do pedido)
//
// Pagamento: Pix no ASAAS da org (mesma conta do Financeiro), vence amanhã, externalReference = 'site:<pedido>'.
// O aviso de pago chega no fin-asaas-webhook → site_order_paid() (cria o sócio "aguardando documentos").
// Cartão (03/12/2026): Getnet Web Checkout. O cliente paga NA TELA DA GETNET (redirect_url); o aviso chega no getnet-webhook,
// que confere o intent na Getnet antes de baixar. Pix pode ter desconto (site_settings.pix_discount_pct).
// Limites: 5 pedidos por IP a cada 30 min; 3 pedidos por CPF em 24 h; 300 pedidos por site por hora; "Minhas
// compras" 20 consultas por IP a cada 10 min (contadas em memória por instância — trava leve contra robô).
// ============================================================================

import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { AsaasError, asaasDue, asaasFetch, centsToAsaas, loadAsaas } from '../_shared/asaas.ts';
import { getCredential } from '../_shared/credentials.ts';
import { GetnetError, getnetCardPay, getnetFetch, loadGetnet } from '../_shared/getnet.ts';
import { CAPTCHA_FAIL, turnstileOk, turnstileSiteKey } from '../_shared/turnstile.ts';
import { welcomeAfterSitePaid } from '../_shared/soc-welcome.ts';

const SLUG_RE = /^[a-z0-9-]{2,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^[A-Z0-9]{8}$/;
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const UFS = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REL = new Set(['pai', 'mae', 'sogro', 'sogra', 'conjuge', 'filho', 'outro']);
const MAX_PER_IP = 5;
const MAX_PER_CPF_DAY = 3;
const MAX_PER_SITE_HOUR = 300;
const MAX_DEPENDENTS = 30;
const MAX_CARD_TRIES = 6;          // tentativas de cartão por pedido (cartão recusado conta)
const MAX_CARD_INSTALLMENTS = 12;  // ASAAS: até 21x Visa/Master, 12x as outras bandeiras — o site oferece no máx. 12
const SOCIOS_BUCKET = 'whatsapp-hub-socios';

type Db = ReturnType<typeof getAdminClient>;
type Price = { id: string; lote: number | null; people: number; price_cents: number };
type PublicPlan = { id: string; name: string; prices: Price[] } & Record<string, unknown>;

function fail(error: string, status = 400, extra: Record<string, unknown> = {}) {
  return jsonResponse({ ok: false, error, ...extra }, { status });
}

function clean(v: unknown, max = 120): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, max) : null;
}

function digits(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\D/g, '') : '';
}

function cpfValid(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}

function cnpjValid(c: string): boolean {
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (len: number) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((a, x, i) => a + x * Number(c[i]), 0) % 11;
    return s < 2 ? 0 : 11 - s;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

// AAAA-MM-DD ou DD/MM/AAAA → AAAA-MM-DD (data real, não futura).
function parseDate(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let y: number, m: number, d: number;
  let mm = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mm) { y = +mm[1]; m = +mm[2]; d = +mm[3]; } else {
    mm = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!mm) return null;
    d = +mm[1]; m = +mm[2]; y = +mm[3];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1900 || dt.getTime() > Date.now()) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Número de cartão: dígito verificador (Luhn) — evita mandar número digitado errado ao ASAAS.
function luhn(n: string): boolean {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = n.charCodeAt(n.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return n.length >= 13 && sum % 10 === 0;
}

function clientIp(req: Request): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().slice(0, 64) || null;
  return (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? '').trim().slice(0, 64) || null;
}

// "Hoje" no Acre (o parque) em AAAA-MM-DD, com deslocamento em dias.
function dayInAcre(offsetDays = 0): string {
  const d = new Date(Date.now() - 5 * 3600_000 + offsetDays * 86400_000);
  return d.toISOString().slice(0, 10);
}

// Chave do pedido nesta aba (03/12/2026): depois do F5 a página volta ao pedido sem pedir o CPF de novo e sem guardar CPF no navegador.
// tok = HMAC-SHA256(service role, 'site-order:<id>') — não vai para o banco; o navegador guarda só código + tok (sessionStorage da aba).
async function orderToken(id: unknown): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`site-order:${String(id)}`)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function canSeeOrder(o: Record<string, unknown> | null, cpf: string, tok: string): Promise<boolean> {
  if (!o) return false;
  if (cpf.length === 11) return o.holder_cpf === cpf;
  if (!/^[A-Za-z0-9_-]{43}$/.test(tok)) return false;
  const want = await orderToken(o.id);
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ tok.charCodeAt(i);
  return d === 0;
}

function newCode(): string {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a).map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

const lookups = new Map<string, number[]>();
function tooManyLookups(ip: string | null): boolean {
  const k = ip ?? '?';
  const now = Date.now();
  const arr = (lookups.get(k) ?? []).filter((t) => now - t < 10 * 60_000);
  arr.push(now);
  lookups.set(k, arr);
  if (lookups.size > 5000) lookups.clear();
  return arr.length > 20;
}

// Disjuntor contra "teste de cartão" (robô testando cartões roubados com IPs diferentes) — 03/12/2026.
// Mais de 40 cartões NEGADOS em 10 minutos no site todo → o cartão pausa por 15 minutos (Pix continua). Fica no log.
let declines: number[] = [];
let cardPausedUntil = 0;
function noteDecline() {
  const now = Date.now();
  declines = declines.filter((t) => now - t < 10 * 60_000);
  declines.push(now);
  if (declines.length > 40 && cardPausedUntil < now) {
    cardPausedUntil = now + 15 * 60_000;
    console.error(JSON.stringify({ event: 'site_card_circuit_open', declines_10min: declines.length }));
  }
}
const cardPaused = () => Date.now() < cardPausedUntil;

const cardTries = new Map<string, number[]>();
function tooManyCardTries(ip: string | null): boolean {
  const k = ip ?? '?';
  const now = Date.now();
  const arr = (cardTries.get(k) ?? []).filter((t) => now - t < 10 * 60_000);
  arr.push(now);
  cardTries.set(k, arr);
  if (cardTries.size > 5000) cardTries.clear();
  return arr.length > 12;
}

async function loadSite(db: Db, slug: string) {
  const { data } = await db
    .from('site_settings')
    .select('org_id, enabled, public_slug, sales_whatsapp, sales_email, address, hero_title, hero_subtitle, about, notice, attractions, faq, hero_images, social, pix_enabled, card_enabled, card_provider, card_max_installments, pix_discount_pct, company_doc, sales_enabled, featured_plan_id, ga4_id, meta_pixel_id, carne_enabled, carne_entry_pct, carne_installments, portal_enabled, portal_domain')
    .eq('public_slug', slug)
    .maybeSingle();
  const s = data as (Record<string, unknown> & { org_id: string; enabled: boolean; pix_enabled: boolean; card_enabled: boolean;
    card_max_installments: number; pix_discount_pct: number | string }) | null;
  if (!s || !s.enabled) return null;
  const { data: org } = await db.from('organizations').select('name, status, logo_url').eq('id', s.org_id).maybeSingle();
  const o = org as { name: string; status: string; logo_url: string | null } | null;
  if (!o || o.status !== 'active') return null;
  return { settings: s, org: o };
}

async function publicPlans(db: Db, orgId: string): Promise<PublicPlan[]> {
  const { data, error } = await db.rpc('soc_public_plans', { p_org: orgId });
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as PublicPlan[];
}

// Preço que vale para cada quantidade de pessoas: o do lote mais alto vigente.
function currentPrices(plan: PublicPlan): Price[] {
  const byPeople = new Map<number, Price>();
  for (const p of plan.prices ?? []) {
    const cur = byPeople.get(p.people);
    if (!cur || (p.lote ?? 0) > (cur.lote ?? 0)) byPeople.set(p.people, p);
  }
  return [...byPeople.values()].sort((a, b) => a.people - b.people);
}

function orderView(o: Record<string, unknown>, withPix: boolean) {
  return {
    code: o.code,
    status: o.status,
    plan_name: o.plan_name,
    people: o.people,
    amount_cents: o.amount_cents,
    holder_name: o.holder_name,
    created_at: o.created_at,
    due_date: o.due_date,
    paid_at: o.paid_at,
    payment_method: o.payment_method ?? 'pix',
    list_cents: o.list_cents ?? null,
    lote: o.lote ?? null,
    // nº do associado (passaporte) só depois de pago
    member_number: o.status === 'pago' ? ((o.member as { titulo?: string | null } | null)?.titulo ?? null) : null,
    card_error: o.payment_method === 'card' && o.status === 'aguardando_pagamento' && typeof o.error_message === 'string' ? o.error_message : null,
    card_provider: o.payment_method === 'card' ? (o.card_provider === 'asaas' || o.card_provider === 'getnet_api' ? o.card_provider : 'getnet') : null,
    card_installments: o.card_installments ?? null,
    // carnê: a cobrança de agora é a ENTRADA; o resto vira parcelas no boleto (Portal do Associado) quando a entrada é paga
    carne: o.carne_installments ? carneSplit(Number(o.list_cents), Number(o.carne_entry_pct), Number(o.carne_installments)) : null,
    ...(withPix && o.status === 'aguardando_pagamento' ? { pix_payload: o.pix_payload, pix_image: o.pix_image, invoice_url: o.invoice_url } : {}),
  };
}

const ORDER_COLS = 'id, code, status, plan_name, people, amount_cents, list_cents, lote, holder_name, holder_cpf, holder_email, created_at, due_date, paid_at, pix_payload, pix_image, invoice_url, asaas_payment_id, org_id, payment_method, error_message, getnet_intents, getnet_redirect_url, getnet_intent_at, carne_installments, carne_entry_pct, card_provider, card_installments, member:soc_members(titulo)';

// Carnê: mesma conta do banco (site_carne_split) — entrada arredondada; parcelas iguais, a última leva a diferença dos centavos.
function carneSplit(total: number, pct: number, n: number) {
  const entry = Math.round(total * pct / 100);
  const each = Math.floor((total - entry) / n);
  return { entry, each, last: total - entry - each * (n - 1), n, total, pct };
}

// Desconto do Pix (0–30%) sobre o preço da tabela, arredondado para o centavo.
function pixPrice(cents: number, pct: number): number {
  const p = Number.isFinite(pct) ? Math.min(30, Math.max(0, pct)) : 0;
  return Math.round(cents * (100 - p) / 100);
}

// Origem do site (para a Getnet voltar para a página certa): só https de *.amaipark.com (ou localhost em teste).
function siteOrigin(req: Request): string {
  const o = (req.headers.get('origin') ?? '').trim();
  if (/^https:\/\/([a-z0-9-]+\.)*amaipark\.com$/i.test(o) || /^http:\/\/localhost(:\d+)?$/.test(o)) return o;
  return 'https://crm.amaipark.com';
}

// Cria um payment intent na Getnet para o pedido e guarda o link. Valores em centavos.
async function createCardIntent(db: Db, orgId: string, o: Record<string, unknown>, planName: string): Promise<string> {
  const ctx = await loadGetnet(orgId);
  if (!ctx) throw new GetnetError('Cartão não configurado (credenciais da Getnet).', 400);
  const tries = Array.isArray(o.getnet_intents) ? o.getnet_intents.length : 0;
  if (tries >= 20) throw new GetnetError('Muitas tentativas neste pedido. Faça um novo pedido.', 400);
  const name = String(o.holder_name ?? '').trim();
  const sp = name.indexOf(' ');
  const amount = Number(o.amount_cents);
  const body = {
    order_id: `${o.code}-${tries + 1}`,
    expires_at: '1h',
    payment: { currency: 'BRL', amount },
    product: [{ product_type: 'service', title: planName.slice(0, 100), description: `${planName} — ${o.people} pessoa(s) — ${o.carne_installments ? 'entrada do carnê — ' : ''}pedido ${o.code}`.slice(0, 250), value: amount, quantity: 1 }],
    customer: {
      customer_id: String(o.holder_cpf),
      name, first_name: sp > 0 ? name.slice(0, sp) : name, last_name: sp > 0 ? name.slice(sp + 1) : name,
      email: o.holder_email, document_type: 'CPF', document_number: String(o.holder_cpf),
      phone_number: `55${o.holder_phone}`, type: 'INDIVIDUAL',
      billing_address: {
        street: String(o.holder_street ?? '').slice(0, 60), number: String(o.holder_number ?? '').slice(0, 10),
        ...(o.holder_complement ? { complement: String(o.holder_complement).slice(0, 60) } : {}),
        ...(o.holder_district ? { district: String(o.holder_district).slice(0, 40) } : {}),
        city: String(o.holder_city ?? '').slice(0, 40), state: String(o.holder_uf ?? ''), country: 'BR', postal_code: String(o.holder_cep ?? ''),
      },
    },
    soft_descriptor: 'AMAIPARK',
  };
  const r = await getnetFetch(ctx, '/dpy/web-checkout/v1/payment-intent', { method: 'POST', body: JSON.stringify(body) });
  const id = typeof r.payment_intent_id === 'string' ? r.payment_intent_id : '';
  const url = typeof r.redirect_url === 'string' && /^https:\/\//.test(r.redirect_url) ? r.redirect_url : '';
  if (!id || !url) throw new GetnetError('A Getnet não devolveu o link de pagamento.');
  const { error } = await db.from('site_orders').update({
    getnet_intents: [...((o.getnet_intents as string[] | undefined) ?? []), id], getnet_redirect_url: url,
    getnet_intent_at: new Date().toISOString(), error_message: null,
  }).eq('id', o.id as string);
  if (error) throw error;
  return url;
}

// Pedido aguardando com vencimento passado → expirado (e a cobrança é apagada no ASAAS, para não ser paga depois).
async function expireIfLate(db: Db, o: Record<string, unknown>) {
  if (o.status !== 'aguardando_pagamento' || !o.due_date || String(o.due_date) >= dayInAcre()) return o;
  await db.from('site_orders').update({ status: 'expirado' }).eq('id', o.id as string).eq('status', 'aguardando_pagamento');
  if (o.asaas_payment_id) {
    try {
      const ctx = await loadAsaas(o.org_id as string);
      await asaasFetch(ctx, `/payments/${o.asaas_payment_id}`, { method: 'DELETE' });
    } catch { /* se já foi paga, o webhook marca como paga */ }
  }
  const { data } = await db.from('site_orders').select(ORDER_COLS).eq('id', o.id as string).maybeSingle();
  return (data ?? o) as Record<string, unknown>;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return fail('Método não permitido.', 405);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Dados inválidos.');
  }
  const slug = typeof body.site === 'string' ? body.site.trim().toLowerCase() : '';
  if (!SLUG_RE.test(slug)) return fail('Site não encontrado.', 404);
  const action = String(body.action ?? '');

  try {
    const db = getAdminClient();
    const site = await loadSite(db, slug);
    if (!site) return fail('Site não encontrado.', 404);
    const orgId = site.settings.org_id;

    // ------------------------------------------------------------------ site
    if (action === 'site') {
      const plans = await publicPlans(db, orgId);
      const ids = plans.map((p) => p.id);
      const contracts: Record<string, { url: string; title: string; version: string | null }> = {};
      if (ids.length) {
        const { data: docs } = await db
          .from('soc_plan_documents')
          .select('plan_id, title, version_label, path, uploaded_at')
          .in('plan_id', ids)
          .eq('kind', 'contrato')
          .is('deleted_at', null)
          .order('uploaded_at', { ascending: false });
        for (const d of (docs ?? []) as Array<{ plan_id: string; title: string; version_label: string | null; path: string }>) {
          if (contracts[d.plan_id]) continue;
          const { data: signed } = await db.storage.from(SOCIOS_BUCKET).createSignedUrl(d.path, 3600);
          if (signed?.signedUrl) contracts[d.plan_id] = { url: signed.signedUrl, title: d.title, version: d.version_label };
        }
      }
      // Modelo de contrato PUBLICADO em Planos (texto com {{variáveis}}): o site mostra preenchido com os dados do comprador antes do aceite.
      const templates: Record<string, { title: string; subtitle: string | null; blocks: unknown[]; version: number; version_label: string | null }> = {};
      if (ids.length) {
        const { data: tpl } = await db.from('soc_doc_templates').select('plan_id, title, subtitle, blocks, version, version_label')
          .in('plan_id', ids).eq('kind', 'contrato').eq('status', 'vigente').is('addendum_id', null);
        for (const t of (tpl ?? []) as Array<{ plan_id: string; title: string; subtitle: string | null; blocks: unknown[]; version: number; version_label: string | null }>) {
          templates[t.plan_id] = { title: t.title, subtitle: t.subtitle, blocks: t.blocks, version: t.version, version_label: t.version_label };
        }
      }
      const asaasReady = !!(await getCredential(orgId, 'asaas_api_key').catch(() => null));
      const getnetReady = !!(await getCredential(orgId, 'getnet_client_id').catch(() => null));
      const s = site.settings;
      const sales = s.sales_enabled !== false;
      const pix = sales && !!s.pix_enabled && asaasReady;
      const cardAsaas = s.card_provider !== 'getnet';
      const card = sales && !!s.card_enabled && (cardAsaas ? asaasReady : getnetReady);
      const cardMax = cardAsaas ? Math.max(1, Math.min(MAX_CARD_INSTALLMENTS, Number(s.card_max_installments) || 1)) : Number(s.card_max_installments) || 1;
      // carnê: entrada no Pix ou no cartão + parcelas no boleto (ASAAS); parcelas ficam no Portal do Associado
      const carne = sales && !!s.carne_enabled && asaasReady && (pix || card);
      // conteúdo PUBLICADO (rascunho só aparece na prévia, lido pela equipe logada)
      const { data: cms } = await db.from('site_content').select('published, published_version').eq('org_id', orgId).maybeSingle();
      const cmsRow = cms as { published: Record<string, unknown>; published_version: number } | null;
      return jsonResponse({
        ok: true,
        org: { name: site.org.name, logo_url: site.org.logo_url },
        site: {
          sales_whatsapp: s.sales_whatsapp, sales_email: s.sales_email, address: s.address, hero_title: s.hero_title,
          hero_subtitle: s.hero_subtitle, about: s.about, notice: s.notice, attractions: s.attractions, faq: s.faq, hero_images: s.hero_images, social: s.social, company_doc: s.company_doc ?? null,
          featured_plan_id: s.featured_plan_id ?? null, ga4_id: s.ga4_id ?? null, meta_pixel_id: s.meta_pixel_id ?? null,
        },
        content: cmsRow?.published ?? null,
        content_version: cmsRow?.published_version ?? null,
        sales_open: sales,
        can_buy: pix || card,
        payments: { pix, card, card_provider: cardAsaas ? 'asaas' : 'getnet', card_max_installments: cardMax, pix_discount_pct: pix ? Number(s.pix_discount_pct) || 0 : 0,
          carne: carne ? { entry_pct: Number(s.carne_entry_pct), installments: Number(s.carne_installments) } : null },
        portal: !!s.portal_enabled,
        portal_domain: s.portal_enabled && typeof s.portal_domain === 'string' && /^[a-z0-9-]+\.amaipark\.com$/.test(s.portal_domain) ? s.portal_domain : null,
        captcha: await turnstileSiteKey(orgId),   // chave pública do Turnstile (null = captcha desligado)
        plans: plans.map((p) => ({ ...p, prices: currentPrices(p), contract: contracts[p.id] ?? null, contract_template: templates[p.id] ?? null })),
      });
    }

    // ------------------------------------------------------------------ checkout
    if (action === 'checkout') {
      const method = body.method === 'card' ? 'card' : 'pix';   // no carnê, é como a ENTRADA é paga
      const carne = body.carne === true;
      if (carne && (!site.settings.carne_enabled || !(await getCredential(orgId, 'asaas_api_key').catch(() => null)))) {
        return fail('O carnê pelo site está pausado no momento. Escolha Pix ou cartão, ou fale com a gente pelo WhatsApp.');
      }
      if (site.settings.sales_enabled === false) return fail('As vendas pelo site estão pausadas no momento. Fale com a gente pelo WhatsApp.');
      if (method === 'pix' && !site.settings.pix_enabled) return fail('O Pix pelo site está pausado no momento. Fale com a gente pelo WhatsApp.');
      if (method === 'card' && !site.settings.card_enabled) return fail('O cartão pelo site está pausado no momento. Escolha Pix ou fale com a gente pelo WhatsApp.');
      if (body.accept_terms !== true) return fail('Para comprar, leia e aceite o contrato e as regras do passaporte.');
      const planId = String(body.plan_id ?? '');
      const priceId = String(body.price_id ?? '');
      if (!UUID_RE.test(planId) || !UUID_RE.test(priceId)) return fail('Escolha o passaporte de novo.');
      const plan = (await publicPlans(db, orgId)).find((p) => p.id === planId);
      const price = plan ? currentPrices(plan).find((p) => p.id === priceId) : null;
      if (!plan || !price) return fail('Este passaporte ou valor não está mais à venda. Atualize a página e escolha de novo.', 409);

      const h = (body.holder ?? {}) as Record<string, unknown>;
      const name = clean(h.name, 120);
      const cpf = digits(h.cpf);
      const email = clean(h.email, 254)?.toLowerCase() ?? '';
      let phone = digits(h.phone);
      if (phone.length === 13 && phone.startsWith('55')) phone = phone.slice(2);
      const birth = h.birth ? parseDate(h.birth) : null;
      if (!h.birth) return fail('Informe a data de nascimento do titular.');
      if (!name || name.length < 5 || !name.includes(' ')) return fail('Informe o nome completo do titular.');
      if (!cpfValid(cpf)) return fail('CPF do titular inválido.');
      if (!EMAIL_RE.test(email)) return fail('E-mail inválido.');
      if (!/^\d{10,11}$/.test(phone)) return fail('Celular inválido. Use DDD + número.');
      if (h.birth && !birth) return fail('Data de nascimento do titular inválida.');
      const cep = digits(h.cep);
      const city = clean(h.city, 80);
      const uf = typeof h.uf === 'string' ? h.uf.trim().toUpperCase() : '';
      // Endereço de cobrança do cartão: o ASAAS exige só CEP + número (docs: creditCardHolderInfo); a Getnet pede o endereço completo.
      // No Pix é opcional. Cidade/estado, quando vierem, têm de ser válidos.
      const getnet = method === 'card' && site.settings.card_provider === 'getnet';
      if (method === 'card' && cep.length !== 8) return fail('Informe o CEP (o cartão pede o CEP de cobrança).');
      if (cep && cep.length !== 8) return fail('CEP inválido.');
      if (getnet && (!city || city.length < 2)) return fail('Informe a cidade.');
      if ((getnet || uf) && !UFS.has(uf)) return fail('Escolha o estado.');
      const street = clean(h.street, 60);
      const number = clean(h.number, 10);
      const district = clean(h.district, 40);
      const complement = clean(h.complement, 60);
      if (getnet && (!street || street.length < 3)) return fail('Informe a rua (o cartão pede o endereço de cobrança).');
      if (method === 'card' && !number) return fail('Informe o número da casa (ou "S/N").');

      const depsIn = Array.isArray(body.dependents) ? body.dependents : [];
      if (depsIn.length > MAX_DEPENDENTS) return fail('Muitos dependentes neste pedido.');
      const deps: Array<{ name: string; birth_date: string | null; relationship: string; cpf: string | null }> = [];
      for (const [i, raw] of depsIn.entries()) {
        const d = (raw ?? {}) as Record<string, unknown>;
        const dn = clean(d.name, 120);
        if (!dn || dn.length < 3) return fail(`Informe o nome do dependente ${i + 1}.`);
        const bd = d.birth_date ? parseDate(d.birth_date) : null;
        if (d.birth_date && !bd) return fail(`Data de nascimento inválida (${dn}).`);
        const dc = digits(d.cpf);
        if (dc && !cpfValid(dc)) return fail(`CPF inválido (${dn}).`);
        if (dc && dc === cpf) return fail('O CPF do dependente não pode ser o do titular.');
        const rel = typeof d.relationship === 'string' && REL.has(d.relationship) ? d.relationship : 'outro';
        deps.push({ name: dn, birth_date: bd, relationship: rel, cpf: dc || null });
      }
      // Pagantes (titular + dependentes que pagam) não passam do número de pessoas escolhido.
      const freeAge = typeof plan.child_free_age === 'number' ? plan.child_free_age : null;
      const freeLimit = freeAge != null ? dayInAcre(-Math.round(freeAge * 365.25)) : null;
      const paying = 1 + deps.filter((d) => !(freeLimit && d.birth_date && d.birth_date > freeLimit)).length;
      if (paying > price.people) {
        return fail(`Você escolheu ${price.people} pessoa(s), mas informou ${paying} pagantes (contando o titular). Aumente a quantidade ou tire dependentes.`);
      }

      const ip = clientIp(req);
      if (!(await turnstileOk(orgId, body.captcha, ip))) return fail(CAPTCHA_FAIL, 403);
      const since30 = new Date(Date.now() - 30 * 60_000).toISOString();
      const since24 = new Date(Date.now() - 24 * 3600_000).toISOString();
      const since60 = new Date(Date.now() - 3600_000).toISOString();

      // Mesmo CPF + mesmo valor ainda aguardando: devolve o mesmo pedido (clicou duas vezes / voltou na página).
      const { data: same } = await db.from('site_orders').select(ORDER_COLS)
        .eq('org_id', orgId).eq('holder_cpf', cpf).eq('price_id', priceId).eq('status', 'aguardando_pagamento').eq('payment_method', 'pix')
        .gte('created_at', since24).not('pix_payload', 'is', null).order('created_at', { ascending: false }).limit(1);
      const reuse = (same ?? [])[0] as Record<string, unknown> | undefined;
      if (!carne && method === 'pix' && reuse && !reuse.carne_installments && String(reuse.due_date ?? '') >= dayInAcre()) return jsonResponse({ ok: true, code: reuse.code, reused: true, tok: await orderToken(reuse.id) });

      if (ip) {
        const { count } = await db.from('site_orders').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('created_at', since30);
        if ((count ?? 0) >= MAX_PER_IP) return fail('Muitos pedidos seguidos deste aparelho. Espere alguns minutos e tente de novo.', 429);
      }
      // Pedido de cartão (ASAAS) que ficou parado sem cobrança (cartão recusado / desistiu) não segura o CPF: compra nova do mesmo CPF
      // encerra esses pedidos (03/12/2026 — o cliente tentava de novo e caía em "já tem pedidos aguardando").
      await db.from('site_orders').update({ status: 'expirado', error_message: 'Substituído por um pedido novo do mesmo CPF.' })
        .eq('org_id', orgId).eq('holder_cpf', cpf).eq('status', 'aguardando_pagamento').eq('payment_method', 'card').in('card_provider', ['asaas', 'getnet_api'])
        .is('asaas_payment_id', null).is('getnet_payment_id', null);
      {
        const { count } = await db.from('site_orders').select('id', { count: 'exact', head: true })
          .eq('org_id', orgId).eq('holder_cpf', cpf).eq('status', 'aguardando_pagamento').gte('created_at', since24);
        if ((count ?? 0) >= MAX_PER_CPF_DAY) return fail('Este CPF já tem pedidos aguardando pagamento. Pague um deles ou espere vencer (veja em "Minhas compras").', 429);
      }
      {
        const { count } = await db.from('site_orders').select('id', { count: 'exact', head: true }).eq('org_id', orgId).gte('created_at', since60);
        if ((count ?? 0) >= MAX_PER_SITE_HOUR) return fail('Estamos com muitos pedidos agora. Tente de novo em alguns minutos.', 429);
      }

      const { data: planRow } = await db.from('soc_plans').select('contract_version, version, term_kind, term_value').eq('id', planId).maybeSingle();
      const pr = planRow as { contract_version: string | null; version: number | null; term_kind: string | null; term_value: number | null } | null;
      const termsVersion = pr?.contract_version ?? null;
      // Registro do aceite: o servidor monta (não confia no navegador) — versão do plano, contrato vigente, conteúdo publicado e texto aceito.
      const { data: docRow } = await db.from('soc_plan_documents').select('title, version_label, path, uploaded_at')
        .eq('plan_id', planId).eq('kind', 'contrato').is('deleted_at', null).order('uploaded_at', { ascending: false }).limit(1).maybeSingle();
      const { data: cmsRow } = await db.from('site_content').select('published, published_version').eq('org_id', orgId).maybeSingle();
      const { data: tplRow } = await db.from('soc_doc_templates').select('version').eq('plan_id', planId).eq('kind', 'contrato').eq('status', 'vigente').is('addendum_id', null).maybeSingle();
      const cmsPub = (cmsRow as { published: Record<string, Record<string, unknown>>; published_version: number } | null);
      const acceptedDocs = {
        plan_id: planId, plan_version: pr?.version ?? null, term_kind: pr?.term_kind ?? null, term_value: pr?.term_value ?? null,
        contract_version: termsVersion, contract_doc: docRow ?? null, contract_template_version: tplRow ? (tplRow as { version: number }).version : null,
        site_content_version: cmsPub?.published_version ?? null,
        privacy_version: (cmsPub?.published?.privacidade?.version as string | undefined) ?? null,
        accept_text: (cmsPub?.published?.checkout?.accept_text as string | undefined) ?? null,
        decl_body: (cmsPub?.published?.checkout?.decl_body as string | undefined) ?? null,
        accepted_at: new Date().toISOString(),
      };
      const due = dayInAcre(1);
      const carneN = carne ? Number(site.settings.carne_installments) : null;
      const carnePct = carne ? Number(site.settings.carne_entry_pct) : null;
      // carnê: cobra agora só a entrada (sem desconto do Pix); o total do contrato é o preço de tabela
      const amount = carne ? carneSplit(price.price_cents, carnePct!, carneN!).entry
        : method === 'pix' ? pixPrice(price.price_cents, Number(site.settings.pix_discount_pct)) : price.price_cents;

      let order: { id: string; code: string } | null = null;
      for (let i = 0; i < 4 && !order; i++) {
        const { data, error } = await db.from('site_orders').insert({
          org_id: orgId, code: newCode(), plan_id: planId, price_id: priceId, plan_name: plan.name, people: price.people,
          amount_cents: amount, list_cents: price.price_cents, payment_method: method, holder_name: name, holder_cpf: cpf, holder_email: email, holder_phone: phone,
          holder_birth: birth, holder_cep: cep || null, holder_city: city || null, holder_uf: uf || null, lote: price.lote ?? null, accepted_docs: acceptedDocs,
          holder_street: street, holder_number: number, holder_district: district, holder_complement: complement, dependents: deps, terms_version: termsVersion, terms_accepted_at: new Date().toISOString(),
          due_date: due, ip, user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300), carne_installments: carneN, carne_entry_pct: carnePct,
        }).select('id, code').single();
        if (data) order = data as { id: string; code: string };
        else if (error && !/duplicate key|unique/i.test(error.message)) throw error;
      }
      if (!order) return fail('Não foi possível registrar o pedido. Tente de novo.', 500);

      if (method === 'card') {
        // cartão NO PRÓPRIO SITE: o pedido fica aguardando e o cliente digita o cartão na página do pedido (card_charge).
        // Quem processa: Getnet (API de pagamentos, 'getnet_api') ou ASAAS — conforme Site e vendas → Checkout (03/12/2026).
        await db.from('site_orders').update({ card_provider: site.settings.card_provider === 'getnet' ? 'getnet_api' : 'asaas' }).eq('id', order.id);
        return jsonResponse({ ok: true, code: order.code, tok: await orderToken(order.id) });
      }

      try {
        const ctx = await loadAsaas(orgId);
        let customerId = '';
        const found = await asaasFetch(ctx, `/customers?cpfCnpj=${cpf}&limit=1`);
        const list = Array.isArray(found.data) ? (found.data as Array<{ id?: string }>) : [];
        if (list[0]?.id) customerId = String(list[0].id);
        if (!customerId) {
          const created = await asaasFetch(ctx, '/customers', {
            method: 'POST',
            body: JSON.stringify({ name, cpfCnpj: cpf, email, mobilePhone: phone, notificationDisabled: true }),
          });
          customerId = String(created.id ?? '');
        }
        if (!customerId) throw new AsaasError('O ASAAS não devolveu o cadastro do cliente.');
        const pay = await asaasFetch(ctx, '/payments', {
          method: 'POST',
          body: JSON.stringify({
            customer: customerId,
            billingType: 'PIX',
            value: centsToAsaas(amount),
            dueDate: asaasDue(due),
            description: `${plan.name} — ${price.people} pessoa(s) — ${carne ? 'entrada do carnê — ' : ''}pedido ${order.code}`.slice(0, 500),
            externalReference: `site:${order.id}`,
          }),
        });
        const qr = await asaasFetch(ctx, `/payments/${pay.id}/pixQrCode`);
        const payload = typeof qr.payload === 'string' ? qr.payload : null;
        const image = typeof qr.encodedImage === 'string' && qr.encodedImage.length < 400_000 ? qr.encodedImage : null;
        if (!payload) throw new AsaasError('O ASAAS não devolveu o Pix.');
        await db.from('site_orders').update({
          asaas_customer_id: customerId, asaas_payment_id: String(pay.id), pix_payload: payload, pix_image: image,
          invoice_url: (pay.invoiceUrl as string) ?? null,
        }).eq('id', order.id);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Falha no ASAAS.';
        await db.from('site_orders').update({ status: 'falhou', error_message: msg.slice(0, 500) }).eq('id', order.id);
        console.error(JSON.stringify({ event: 'site_checkout_asaas_error', order: order.code, message: msg }));
        return fail('Não conseguimos gerar o Pix agora. Tente de novo em alguns minutos ou fale com a gente pelo WhatsApp.', 502);
      }
      return jsonResponse({ ok: true, code: order.code, tok: await orderToken(order.id) });
    }

    // ------------------------------------------------------------------ status
    if (action === 'status') {
      const code = String(body.code ?? '').trim().toUpperCase();
      const cpf = digits(body.cpf); const tok = String(body.tok ?? '');
      if (!CODE_RE.test(code) || (cpf.length !== 11 && !tok)) return fail('Pedido não encontrado.', 404);
      if (tooManyLookups(clientIp(req)) && body.poll !== true) return fail('Muitas consultas seguidas. Espere alguns minutos.', 429);
      const { data } = await db.from('site_orders').select(ORDER_COLS).eq('org_id', orgId).eq('code', code).maybeSingle();
      let o = data as Record<string, unknown> | null;
      if (!o || !(await canSeeOrder(o, cpf, tok))) return fail('Pedido não encontrado.', 404);
      o = await expireIfLate(db, o);
      return jsonResponse({ ok: true, order: orderView(o, true), tok: await orderToken(o.id) });
    }

    // ------------------------------------------------------------------ card_pay
    if (action === 'card_pay') {
      const code = String(body.code ?? '').trim().toUpperCase();
      const cpf = digits(body.cpf); const tok = String(body.tok ?? '');
      if (!CODE_RE.test(code) || (cpf.length !== 11 && !tok)) return fail('Pedido não encontrado.', 404);
      if (tooManyLookups(clientIp(req))) return fail('Muitas consultas seguidas. Espere alguns minutos.', 429);
      const { data } = await db.from('site_orders').select('*').eq('org_id', orgId).eq('code', code).maybeSingle();
      let o = data as Record<string, unknown> | null;
      if (!o || !(await canSeeOrder(o, cpf, tok))) return fail('Pedido não encontrado.', 404);
      o = await expireIfLate(db, o);
      if (o.payment_method !== 'card' || o.status !== 'aguardando_pagamento' || o.card_provider === 'asaas' || o.card_provider === 'getnet_api') return fail('Este pedido não está aguardando pagamento com cartão.', 409);
      if (!site.settings.card_enabled) return fail('O cartão pelo site está pausado no momento. Fale com a gente pelo WhatsApp.');
      const at = o.getnet_intent_at ? Date.parse(String(o.getnet_intent_at)) : 0;
      if (o.getnet_redirect_url && !o.error_message && Date.now() - at < 50 * 60_000) return jsonResponse({ ok: true, pay_url: o.getnet_redirect_url });
      try {
        const url = await createCardIntent(db, orgId, o, String(o.plan_name));
        return jsonResponse({ ok: true, pay_url: url });
      } catch (e) {
        console.error(JSON.stringify({ event: 'site_card_pay_error', order: code, message: e instanceof Error ? e.message : String(e) }));
        return fail('Não conseguimos abrir o pagamento com cartão agora. Tente de novo em alguns minutos ou fale com a gente pelo WhatsApp.', 502);
      }
    }

    // ------------------------------------------------------------------ card_charge (ASAAS, no site)
    if (action === 'card_charge') {
      const code = String(body.code ?? '').trim().toUpperCase();
      const cpf = digits(body.cpf); const tok = String(body.tok ?? '');
      if (!CODE_RE.test(code) || (cpf.length !== 11 && !tok)) return fail('Pedido não encontrado.', 404);
      const ip = clientIp(req);
      // contagem própria do cartão (abrir/atualizar a página não gasta tentativa de cartão) — 03/12/2026
      if (tooManyCardTries(ip)) return fail('Muitas tentativas de cartão seguidas. Espere alguns minutos.', 429);
      if (cardPaused()) return fail('O pagamento com cartão está temporariamente indisponível. Pague com Pix ou tente de novo em alguns minutos.', 503);
      if (!(await turnstileOk(orgId, body.captcha, ip))) return fail(CAPTCHA_FAIL, 403);
      const { data } = await db.from('site_orders').select('*').eq('org_id', orgId).eq('code', code).maybeSingle();
      let o = data as Record<string, unknown> | null;
      if (!o || !(await canSeeOrder(o, cpf, tok))) return fail('Pedido não encontrado.', 404);
      o = await expireIfLate(db, o);
      if (o.status === 'pago') return jsonResponse({ ok: true, paid: true });
      const viaGetnet = o.card_provider === 'getnet_api';
      if (o.payment_method !== 'card' || (o.card_provider !== 'asaas' && !viaGetnet) || o.status !== 'aguardando_pagamento') return fail('Este pedido não está aguardando pagamento com cartão.', 409);
      if (!site.settings.card_enabled || (site.settings.card_provider === 'getnet') !== viaGetnet) return fail('O cartão pelo site está pausado no momento. Pague com Pix ou fale com a gente pelo WhatsApp.');
      const tries = Number(o.card_attempts ?? 0);
      if (tries >= MAX_CARD_TRIES) return fail('Muitas tentativas de cartão neste pedido. Faça um pedido novo, pague com Pix ou fale com a gente pelo WhatsApp.', 429);

      // dados do cartão: só validados aqui e repassados ao ASAAS (nada é gravado; nada vai para log)
      const c = (body.card ?? {}) as Record<string, unknown>;
      const holder = (clean(c.holder_name, 60) ?? '').toUpperCase();
      const holderCpf = digits(c.holder_cpf);
      const number = digits(c.number);
      const month = digits(c.exp_month).padStart(2, '0');
      let year = digits(c.exp_year);
      const ccv = digits(c.ccv);
      if (year.length === 2) year = `20${year}`;
      if (holder.length < 3 || !holder.includes(' ')) return fail('Informe o nome como está impresso no cartão.');
      // dono do cartão: CPF ou CNPJ (cartão empresarial) — 03/12/2026
      if (!cpfValid(holderCpf) && !cnpjValid(holderCpf)) return fail('CPF ou CNPJ do dono do cartão inválido.');
      if (number.length < 13 || number.length > 19 || !luhn(number)) return fail('Número do cartão inválido. Confira os números.');
      const mm = Number(month), yy = Number(year);
      const nowYm = Number(dayInAcre().slice(0, 4)) * 12 + Number(dayInAcre().slice(5, 7));
      if (!(mm >= 1 && mm <= 12) || year.length !== 4 || yy * 12 + mm < nowYm || yy > 2100) return fail('Validade do cartão inválida (mês e ano).');
      if (!/^\d{3,4}$/.test(ccv)) return fail('CVV inválido (3 ou 4 números no verso do cartão).');
      const maxInst = Math.max(1, Math.min(MAX_CARD_INSTALLMENTS, Number(site.settings.card_max_installments) || 1));
      const n = Math.trunc(Number(body.installments ?? 1));
      if (!(n >= 1 && n <= maxInst)) return fail(`Escolha de 1 a ${maxInst} parcelas.`);
      if (!ip) return fail('Não conseguimos confirmar sua conexão. Atualize a página e tente de novo.');

      // conta a tentativa ANTES de falar com o ASAAS (dois cliques ao mesmo tempo → só um passa)
      const { data: lock } = await db.from('site_orders').update({ card_attempts: tries + 1 })
        .eq('id', o.id as string).eq('status', 'aguardando_pagamento').eq('card_attempts', tries).select('id').maybeSingle();
      if (!lock) return fail('Já tem um pagamento em andamento neste pedido. Aguarde alguns segundos e atualize a página.', 409);

      const amount = Number(o.amount_cents);
      if (viaGetnet) {
        // Getnet (API de pagamentos): resposta na hora — APROVADO dá baixa; negado mostra o motivo; o id do pagamento é gerado AQUI e
        // guardado antes de chamar (em getnet_intents como "pay:<id>") para a equipe conferir se a resposta não chegar.
        const paymentId = crypto.randomUUID();
        await db.from('site_orders').update({ getnet_intents: [...((o.getnet_intents as string[] | null) ?? []), `pay:${paymentId}`] }).eq('id', o.id as string);
        try {
          const ctx = await loadGetnet(orgId);
          if (!ctx) throw new GetnetError('A Getnet não está configurada (Configurações → Integrações → Getnet).', 400);
          const r = await getnetCardPay(ctx, {
            paymentId, orderId: `${code}-${tries + 1}`, idempotencyKey: `${code}-${tries + 1}-${paymentId.slice(0, 8)}`,
            amountCents: amount, installments: n, customerId: cpf,
            card: { number, month, year2: year.slice(2), holder, cvv: ccv },
            customer: { cpf: holderCpf, name: String(o.holder_name ?? holder), email: String(o.holder_email ?? ''), phone: digits(o.holder_phone) },
            billing: {
              street: String(o.holder_street ?? ''), number: String(o.holder_number || 'S/N'), district: String(o.holder_district || '-'),
              city: String(o.holder_city ?? ''), state: String(o.holder_uf ?? ''), postal: digits(o.holder_cep), complement: (o.holder_complement as string | null) ?? null,
            },
          });
          if (r.status === 'APPROVED') {
            await db.from('site_orders').update({ getnet_payment_id: r.paymentId, card_installments: n, error_message: null }).eq('id', o.id as string);
            const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: dayInAcre(), p_value_cents: amount, p_event: 'getnet:cartao:APPROVED' });
            if (error) throw error;
            await welcomeAfterSitePaid(db, o.id as string);
            return jsonResponse({ ok: true, paid: true });
          }
          if (r.status === 'ACCEPTED') {   // aceito, aguardando a Getnet concluir
            await db.from('site_orders').update({ getnet_payment_id: r.paymentId, card_installments: n, error_message: null }).eq('id', o.id as string);
            return jsonResponse({ ok: true, paid: false, pending: true });
          }
          // motivo técnico da Getnet só no log (ex.: "Transacao negada.getnet://deny"); o cliente vê uma mensagem clara
          console.log(JSON.stringify({ event: 'site_card_getnet_denied', order: code, status: r.status, reason: r.reason }));
          noteDecline();
          const msg = 'Pagamento não aprovado pelo banco do cartão. Confira número, validade e CVV, veja se o cartão tem limite e está liberado para compras pela internet, ou use outro cartão.';
          await db.from('site_orders').update({ error_message: msg.slice(0, 500) }).eq('id', o.id as string).eq('status', 'aguardando_pagamento');
          return fail(msg, 402);
        } catch (e) {
          const raw = e instanceof Error ? e.message : 'Falha na Getnet.';
          const timeout = e instanceof DOMException && e.name === 'TimeoutError';
          const denied = e instanceof GetnetError && e.status === 400 && !/configurada|401|403/.test(raw);
          if (denied) noteDecline();
          const msg = timeout ? 'A Getnet demorou para responder. Não tente de novo agora: aguarde alguns minutos e atualize a página (se o pagamento passou, ele aparece aqui).'
            : denied ? 'Pagamento não aprovado pelo banco do cartão. Confira número, validade e CVV, veja se o cartão tem limite e está liberado para compras pela internet, ou use outro cartão.'
              : 'Não conseguimos processar o cartão agora. Tente de novo em alguns minutos ou pague com Pix.';
          await db.from('site_orders').update({ error_message: msg.slice(0, 500) }).eq('id', o.id as string).eq('status', 'aguardando_pagamento');
          console.error(JSON.stringify({ event: 'site_card_getnet_error', order: code, timeout, message: raw.slice(0, 300) }));
          return fail(msg, timeout ? 504 : 402);
        }
      }
      try {
        const ctx = await loadAsaas(orgId);
        let customerId = typeof o.asaas_customer_id === 'string' ? o.asaas_customer_id : '';
        if (!customerId) {
          const found = await asaasFetch(ctx, `/customers?cpfCnpj=${cpf}&limit=1`);
          const list = Array.isArray(found.data) ? (found.data as Array<{ id?: string }>) : [];
          customerId = list[0]?.id ? String(list[0].id) : '';
        }
        if (!customerId) {
          const created = await asaasFetch(ctx, '/customers', { method: 'POST',
            body: JSON.stringify({ name: o.holder_name, cpfCnpj: cpf, email: o.holder_email, mobilePhone: o.holder_phone, notificationDisabled: true }) });
          customerId = String(created.id ?? '');
        }
        if (!customerId) throw new AsaasError('O ASAAS não devolveu o cadastro do cliente.');
        const pay = await asaasFetch(ctx, '/payments', {
          method: 'POST',
          signal: AbortSignal.timeout(65_000),   // a doc do ASAAS pede no mínimo 60 s para cartão
          body: JSON.stringify({
            customer: customerId,
            billingType: 'CREDIT_CARD',
            dueDate: asaasDue(dayInAcre()),
            // 1x = só value; parcelado = installmentCount + totalValue (o ASAAS divide; diferença na última)
            ...(n > 1 ? { installmentCount: n, totalValue: centsToAsaas(amount) } : { value: centsToAsaas(amount) }),
            description: `${o.plan_name} — ${o.people} pessoa(s) — ${o.carne_installments ? 'entrada do carnê — ' : ''}pedido ${code}`.slice(0, 500),
            externalReference: `site:${o.id}`,
            creditCard: { holderName: holder, number, expiryMonth: month, expiryYear: year, ccv },
            creditCardHolderInfo: {
              name: holder, email: o.holder_email, cpfCnpj: holderCpf, postalCode: o.holder_cep,
              addressNumber: o.holder_number || 'S/N', ...(o.holder_complement ? { addressComplement: o.holder_complement } : {}),
              phone: o.holder_phone, mobilePhone: o.holder_phone,
            },
            remoteIp: ip,
          }),
        });
        const st = String(pay.status ?? '');
        await db.from('site_orders').update({ asaas_customer_id: customerId, asaas_payment_id: String(pay.id ?? ''), card_installments: n,
          error_message: null, invoice_url: (pay.invoiceUrl as string) ?? null }).eq('id', o.id as string);
        if (st === 'CONFIRMED' || st === 'RECEIVED') {
          const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: dayInAcre(), p_value_cents: amount, p_event: `asaas:cartao:${st}` });
          if (error) throw error;
          await welcomeAfterSitePaid(db, o.id as string);
          return jsonResponse({ ok: true, paid: true });
        }
        // análise de risco do ASAAS etc.: a confirmação chega pelo aviso (fin-asaas-webhook)
        return jsonResponse({ ok: true, paid: false, pending: true });
      } catch (e) {
        const raw = e instanceof Error ? e.message : 'Falha no ASAAS.';
        const timeout = e instanceof DOMException && e.name === 'TimeoutError';
        if (e instanceof AsaasError) noteDecline();
        const msg = timeout ? 'O processador demorou para responder. Não tente de novo agora: aguarde alguns minutos e atualize a página (se o pagamento passou, ele aparece aqui).'
          : e instanceof AsaasError ? raw.replace(/^O ASAAS recusou: /, 'Cartão não aprovado: ') : 'Não conseguimos processar o cartão agora. Tente de novo em alguns minutos ou pague com Pix.';
        await db.from('site_orders').update({ error_message: msg.slice(0, 500) }).eq('id', o.id as string).eq('status', 'aguardando_pagamento');
        console.error(JSON.stringify({ event: 'site_card_charge_error', order: code, timeout, message: raw.slice(0, 300) }));
        return fail(msg, timeout ? 504 : 402);
      }
    }

    // ------------------------------------------------------------------ my_orders
    if (action === 'my_orders') {
      const cpf = digits(body.cpf);
      const email = clean(body.email, 254)?.toLowerCase() ?? '';
      if (!cpfValid(cpf) || !EMAIL_RE.test(email)) return fail('Informe o CPF e o e-mail usados na compra.');
      if (tooManyLookups(clientIp(req))) return fail('Muitas consultas seguidas. Espere alguns minutos.', 429);
      if (!(await turnstileOk(orgId, body.captcha, clientIp(req)))) return fail(CAPTCHA_FAIL, 403);
      const { data } = await db.from('site_orders').select(ORDER_COLS)
        .eq('org_id', orgId).eq('holder_cpf', cpf).eq('holder_email', email).order('created_at', { ascending: false }).limit(20);
      const rows: Record<string, unknown>[] = [];
      for (const r of (data ?? []) as Record<string, unknown>[]) rows.push(await expireIfLate(db, r));
      return jsonResponse({ ok: true, orders: rows.map((r) => orderView(r, false)) });
    }

    return fail('Ação desconhecida.');
  } catch (err) {
    console.error(JSON.stringify({ event: 'site_public_error', action, message: err instanceof Error ? err.message : String(err) }));
    return fail('Algo deu errado do nosso lado. Tente de novo em alguns minutos.', 500);
  }
});
