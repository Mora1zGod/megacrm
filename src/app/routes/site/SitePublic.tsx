// Site público + venda dos passaportes — /site/:slug/*  (reprodução de amaipark.com/amai-prime, pacote 02/12/2026)
// Dados: Edge Function site-public (vitrine de Planos e passaportes + conteúdo PUBLICADO de Parque → Site e vendas).
// Prévia: ?previa=1 com a equipe logada (site.view) mostra o RASCUNHO, lido direto de site_content pelo RLS.
import { PublicLoading } from '@/components/PublicLoading';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Eye } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { callSite, type SiteData, type SitePlan } from './siteApi';
import { planTokens, safeMedia, withDefaults, type SiteContent } from './siteContent';
import { CheckoutFooter, Footer, Header } from './public/SiteChrome';
import { PrimePage } from './public/PrimePage';
import { ConfiraPage, DadosPage, MinhasComprasPage, PedidoPage, RetornoPage } from './public/CheckoutPages';
import { AtracoesPage, ContatoPage, DocPage, FaqPage, OParquePage } from './public/InfoPages';
import './public/site.css';
import { PortalApp } from './portal/PortalApp';

export default function SitePublic({ hostSlug }: { hostSlug?: string } = {}) {
  const params = useParams();
  const slug = hostSlug ?? params.slug ?? '';
  const [sp] = useSearchParams();
  const preview = sp.get('previa') === '1';
  const [data, setData] = useState<SiteData | null>(null);
  const [draft, setDraft] = useState<unknown>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    void callSite<SiteData>({ action: 'site', site: slug }).then((r) => (r.ok ? setData(r) : setErr(r.error)));
  };
  useEffect(load, [slug]);
  useEffect(() => {
    if (!preview) return;
    void getSupabase().schema('whatsapp_hub').from('site_content').select('draft').maybeSingle()
      .then(({ data: d, error }) => { if (error || !d) setPreviewErr('Prévia indisponível: entre no CRM com permissão para ver o site.'); else setDraft((d as { draft: unknown }).draft); });
  }, [preview]);

  const content: SiteContent = useMemo(() => withDefaults(preview && draft ? draft : data?.content), [preview, draft, data?.content]);
  const plan: SitePlan | null = useMemo(() => {
    if (!data) return null;
    return data.plans.find((p) => p.id === data.site.featured_plan_id) ?? data.plans[0] ?? null;
  }, [data]);
  const lote = plan?.prices.length ? Math.max(...plan.prices.map((p) => p.lote ?? 0)) || null : null;
  const tokens = useMemo(() => planTokens(plan, lote), [plan, lote]);
  const tokensFor = (p: SitePlan | null) => planTokens(p, p?.prices.length ? Math.max(...p.prices.map((x) => x.lote ?? 0)) || null : null);

  useEffect(() => {
    if (!data) return;
    document.title = content.seo.title || `${data.org.name}`;
    const setMeta = (name: string, value: string) => {
      let m = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if (!m) { m = document.createElement('meta'); m.name = name; document.head.appendChild(m); }
      m.content = value;
    };
    if (content.seo.description) setMeta('description', content.seo.description);
    const fav = safeMedia(content.appearance.favicon);
    if (fav) {
      let l = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!l) { l = document.createElement('link'); l.rel = 'icon'; document.head.appendChild(l); }
      l.href = fav;
    }
  }, [data, content]);

  // `key` muda a cada clique: "Garantir meu AMAI PRIME" (#simular) com o endereço JÁ em #simular não fazia nada (hash igual = efeito não rodava)
  const { pathname, hash, key, state } = useLocation();
  useEffect(() => {
    // atalhos do topo fixo do Portal (computador): só troca o conteúdo de baixo, a tela fica onde estava
    if ((state as { keepScroll?: boolean } | null)?.keepScroll) return;
    if (hash) { window.setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }), 80); return; }
    window.scrollTo(0, 0);
  }, [pathname, hash, key, !!data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) {
    return (
      <div className="amai-site grid min-h-dvh place-items-center px-5 text-center">
        <div><p className="text-lg font-bold">{err}</p><button type="button" onClick={load} className="mt-6 rounded-full bg-[#f6c60e] px-6 py-3 font-bold text-[#0a2350]">Tentar de novo</button></div>
      </div>
    );
  }
  if (!data || (preview && !draft && !previewErr)) return <PublicLoading />;

  // domínio próprio (loja./associado.amaipark.com): páginas na raiz; no CRM: /site/<apelido>
  const base = hostSlug ? '' : `/site/${slug}`;
  const home = base || '/';
  const logo = safeMedia(content.appearance.logo) ?? '/site/logo.png';
  const s = data.site;
  const funnel = /\/comprar\/(dados|confira)\/?$/.test(pathname);
  const vis = content.pages;
  // rodapé no modelo de amaipark.com: só os documentos (o menu do topo já leva às páginas)
  const footerLinks = [
    vis.regimento.visible && content.regimento.body && { to: 'regimento', label: 'Regimento interno' },
    vis.privacidade.visible && content.privacidade.body && { to: 'privacidade', label: 'Política de privacidade' },
  ].filter(Boolean) as Array<{ to: string; label: string }>;
  const page = (key: keyof SiteContent['pages'], el: ReactElement) => (vis[key]?.visible ? el : <Navigate to={home} replace />);
  const prime = <PrimePage base={base} data={data} content={content} plan={plan} tokens={tokens} />;

  // Portal do Associado: tela própria (sem o cabeçalho/rodapé do site). Com domínio próprio configurado (Parque → Portal do
  // associado), o portal só abre nele: crm.amaipark.com/site/amai/portal e loja.amaipark.com/portal levam para lá.
  if (/\/portal(\/|$)/.test(pathname)) {
    const pd = data.portal_domain;
    const host = window.location.hostname.toLowerCase();
    if (pd && host !== pd && host.endsWith('amaipark.com')) {
      const rest = pathname.replace(/^.*?\/portal/, '');
      window.location.replace(`https://${pd}/portal${rest}${window.location.search}${hash}`);
      return <PublicLoading />;
    }
    return <Routes><Route path="portal/*" element={<PortalApp base={base} slug={slug} data={data} />} /></Routes>;
  }

  return (
    <div className="amai-site flex min-h-dvh flex-col">
      {preview && (
        <div className="sticky top-0 z-[60] flex items-center justify-center gap-2 bg-[#f07c1e] px-4 py-2 text-center text-xs font-bold text-white">
          <Eye className="h-4 w-4" />{previewErr ?? 'Prévia do rascunho — o público ainda vê a versão publicada.'}
        </div>
      )}
      {/* etapas da compra (Seus dados / Confira): no celular sem a barra branca — o logo vai grande na foto do topo (04/12/2026) */}
      <div className={funnel ? 'hidden sm:block' : ''}><Header base={base} logo={logo} whatsapp={s.sales_whatsapp} portal={!!data.portal} /></div>
      <Routes>
        <Route index element={prime} />
        <Route path="amai-prime" element={page('amai_prime', prime)} />
        <Route path="comprar" element={<Navigate to={`${base}/#simular`} replace />} />
        <Route path="comprar/dados" element={<DadosPage base={base} data={data} content={content} />} />
        <Route path="comprar/confira" element={<ConfiraPage base={base} slug={slug} data={data} content={content} tokensFor={tokensFor} />} />
        <Route path="comprar/:planId" element={<Navigate to={`${base}/#simular`} replace />} />
        <Route path="pedido/:code" element={<PedidoPage base={base} slug={slug} data={data} content={content} tokensFor={tokensFor} />} />
        <Route path="minhas-compras" element={<MinhasComprasPage base={base} slug={slug} captchaKey={data.captcha} />} />
        <Route path="retorno" element={<RetornoPage base={base} />} />
        <Route path="o-parque" element={page('o_parque', <OParquePage base={base} c={content} />)} />
        <Route path="atracoes" element={page('atracoes', <AtracoesPage base={base} c={content} />)} />
        <Route path="faq" element={page('faq', <FaqPage base={base} c={content} tokens={tokens} whatsapp={s.sales_whatsapp} />)} />
        <Route path="contato" element={page('contato', <ContatoPage base={base} c={content} whatsapp={s.sales_whatsapp} address={s.address} email={s.sales_email} />)} />
        <Route path="privacidade" element={page('privacidade', <DocPage base={base} doc={content.privacidade} label="Política de privacidade" />)} />
        <Route path="regimento" element={page('regimento', <DocPage base={base} doc={content.regimento} label="Regimento interno" />)} />
        {/* sem página "Documentos e políticas": só Regimento e Política, cada um na sua (Gabriel, 03/12/2026) */}
        <Route path="termos" element={<Navigate to={`${base}/regimento`} replace />} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
      {funnel ? <div className={/\/comprar\/confira\/?$/.test(pathname) ? 'max-sm:hidden' : ''}><CheckoutFooter base={base} tagline={content.footer.tagline} address={s.address} phone={content.footer.phone || null} /></div> : <Footer base={base} logo={logo} tagline={content.footer.tagline} whatsapp={s.sales_whatsapp} address={s.address} links={footerLinks}
        phone={content.footer.phone || null} email={s.sales_email} social={s.social ?? null}
        companyDoc={s.company_doc ? (/^[\d./\s-]+$/.test(s.company_doc) ? `AMAI PARK LTDA — CNPJ ${s.company_doc.trim()}` : s.company_doc) : 'AMAI PARK LTDA — CNPJ 45.216.669/0001-53'} />}
      <Tracking ga4={s.ga4_id ?? null} pixel={s.meta_pixel_id ?? null} privacyTo={vis.privacidade.visible ? `${base}/privacidade` : null} />
    </div>
  );
}

// Rastreamento (Google Analytics 4 / Meta Pixel) só depois do aceite do visitante (LGPD). Sem IDs configurados, nada aparece.
function Tracking({ ga4, pixel, privacyTo }: { ga4: string | null; pixel: string | null; privacyTo: string | null }) {
  const KEY = 'amai_site_consent';
  const [choice, setChoice] = useState<string | null>(() => { try { return localStorage.getItem(KEY); } catch { return null; } });
  useEffect(() => {
    if (choice !== 'sim') return;
    if (ga4 && /^G-[A-Z0-9]{4,20}$/.test(ga4) && !document.getElementById('amai-ga4')) {
      const sc = document.createElement('script'); sc.id = 'amai-ga4'; sc.async = true; sc.src = `https://www.googletagmanager.com/gtag/js?id=${ga4}`;
      document.head.appendChild(sc);
      const w = window as unknown as { dataLayer: unknown[]; gtag: (...a: unknown[]) => void };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() { w.dataLayer.push(arguments); }; // eslint-disable-line prefer-rest-params
      w.gtag('js', new Date()); w.gtag('config', ga4, { anonymize_ip: true });
    }
    if (pixel && /^[0-9]{6,20}$/.test(pixel) && !document.getElementById('amai-pixel')) {
      type Fbq = ((...a: unknown[]) => void) & { queue: unknown[]; loaded: boolean; version: string };
      const w = window as unknown as { fbq?: Fbq };
      if (!w.fbq) {
        const f = ((...a: unknown[]) => { f.queue.push(a); }) as Fbq;
        f.queue = []; f.loaded = true; f.version = '2.0'; w.fbq = f;
      }
      const sc = document.createElement('script'); sc.id = 'amai-pixel'; sc.async = true; sc.src = 'https://connect.facebook.net/en_US/fbevents.js';
      document.head.appendChild(sc);
      w.fbq('init', pixel); w.fbq('track', 'PageView');
    }
  }, [choice, ga4, pixel]);
  if ((!ga4 && !pixel) || choice) return null;
  const set = (v: string) => { try { localStorage.setItem(KEY, v); } catch { /* sem storage */ } setChoice(v); };
  return (
    <div className="fixed inset-x-3 bottom-3 z-[70] mx-auto flex max-w-2xl flex-col gap-3 rounded-[1.5rem] border border-[#d3e2f0] bg-white p-4 text-sm text-[#12243d] shadow-2xl sm:flex-row sm:items-center">
      <p className="flex-1">Usamos cookies de medição para melhorar o site. {privacyTo && <a href={privacyTo} className="font-semibold text-[#1b5fc8] underline">Saiba mais</a>}</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => set('nao')} className="rounded-full border border-[#d3e2f0] px-4 py-2 font-semibold">Recusar</button>
        <button type="button" onClick={() => set('sim')} className="rounded-full bg-[#f6c60e] px-4 py-2 font-bold text-[#0a2350]">Aceitar</button>
      </div>
    </div>
  );
}
