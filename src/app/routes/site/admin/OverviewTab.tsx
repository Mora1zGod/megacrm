// Visão geral — reprodução de 02-PAINEL-CRM/01-visao-geral-aprovada.png com dados reais (sem números inventados).
import { useEffect, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  BarChart3, Bell, CheckCircle2, ChevronRight, CircleCheck, Clock, ExternalLink, FileText, Globe, HelpCircle, Home, Layers, Link2, Mail, MoreHorizontal,
  Package, PenSquare, Pencil, ShoppingBag, ShoppingCart, Star, Waves, CloudUpload, CreditCard, Eye, EyeOff, Shield,
} from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { boxCls } from '../../socios/sociosShared';
import { PAGES, type PageKey } from '../siteContent';
import { fmtDT, saveSettings, siteUrl, stable, type Cms } from './cms';
import type { AdminTab } from '../SiteAdminPage';
import { btn, Panel, pathFor, Pill, Toggle } from './ui';

const ICON: Record<PageKey, ReactElement> = {
  home: <Home className="h-4 w-4" />, amai_prime: <Star className="h-4 w-4" />, atracoes: <Waves className="h-4 w-4" />, o_parque: <Bell className="h-4 w-4" />,
  faq: <HelpCircle className="h-4 w-4" />, contato: <Mail className="h-4 w-4" />, regimento: <Shield className="h-4 w-4" />, privacidade: <FileText className="h-4 w-4" />,
};
const SECTION: Record<PageKey, string> = { home: 'prime', amai_prime: 'prime', atracoes: 'atracoes', o_parque: 'o_parque', faq: 'faq', contato: 'contato', regimento: 'regimento', privacidade: 'privacidade' };

export function pageState(cms: Cms, k: PageKey): 'publicado' | 'oculto' | 'alterado' {
  const pub = cms.published!; const dr = cms.draft!;
  const sec = SECTION[k] as keyof typeof pub;
  const changed = stable(pub.pages[k]) !== stable(dr.pages[k]) || stable(pub[sec]) !== stable(dr[sec]);
  if (changed) return 'alterado';
  return pub.pages[k]?.visible ? 'publicado' : 'oculto';
}

export function PageStatus({ s }: { s: ReturnType<typeof pageState> }) {
  return s === 'publicado' ? <Pill tone="ok"><span className="h-2 w-2 rounded-full bg-current" />Publicado</Pill>
    : s === 'alterado' ? <Pill tone="warn"><span className="h-2 w-2 rounded-full bg-current" />Alterado no rascunho</Pill>
      : <Pill tone="off"><span className="h-2 w-2 rounded-full bg-current" />Oculto</Pill>;
}

interface Integr { asaas: { configured: boolean; env: string }; getnet: { configured: boolean; env: string; webhook_registered: boolean } }

export function OverviewTab({ cms, canManage, go, onPreview }: { cms: Cms; canManage: boolean; go: (t: AdminTab, extra?: Record<string, string>) => void; onPreview: (path: string) => void }) {
  const nav = useNavigate();
  const s = cms.settings;
  const [stats, setStats] = useState<{ today: number; todayCents: number; created30: number; paid30: number } | null>(null);
  const [integr, setIntegr] = useState<Integr | null | 'erro'>(null);
  const [menu, setMenu] = useState<string | null>(null);
  useEffect(() => {
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    void getSupabase().from('site_orders').select('status, created_at, paid_at, amount_cents').gte('created_at', since).limit(5000).then(({ data }) => {
      const rows = (data ?? []) as Array<{ status: string; created_at: string; paid_at: string | null; amount_cents: number }>;
      const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
      const dayAcre = (iso: string) => new Date(new Date(iso).getTime() - 5 * 3600_000).toISOString().slice(0, 10);
      const paidToday = rows.filter((r) => r.status === 'pago' && r.paid_at && dayAcre(r.paid_at) === today);
      setStats({ today: paidToday.length, todayCents: paidToday.reduce((a, r) => a + r.amount_cents, 0), created30: rows.length, paid30: rows.filter((r) => r.status === 'pago').length });
    });
    void getSupabase().functions.invoke('site-admin', { body: { action: 'overview' } }).then(({ data }) => setIntegr(data?.ok ? (data as Integr) : 'erro')).catch(() => setIntegr('erro'));
  }, []);
  if (!s) return <Panel title="Site ainda não criado" subtitle="Abra a aba Configurações para criar o site."><button type="button" className={btn} onClick={() => go('config')}>Ir para Configurações</button></Panel>;
  const online = s.enabled;
  const checkout = s.enabled && s.sales_enabled && (s.pix_enabled || s.card_enabled);
  const conv = stats && stats.created30 > 0 ? Math.round((stats.paid30 / stats.created30) * 1000) / 10 : null;
  const toggle = async (patch: Partial<typeof s>, msg: string) => {
    try { const n = await saveSettings(s, patch); cms.setSettings(n); toast.success(msg); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const setVisible = async (k: PageKey, v: boolean) => {
    if (!cms.draft) return;
    cms.setDraft({ ...cms.draft, pages: { ...cms.draft.pages, [k]: { ...cms.draft.pages[k], visible: v } } });
    toast.info(v ? 'Página marcada para aparecer. Publique para valer no site.' : 'Página marcada como oculta. Publique para valer no site.');
  };
  const url = siteUrl(s.public_slug);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<CheckCircle2 className="h-7 w-7" />} tone={online ? 'ok' : 'off'} title="Site" value={online ? 'Online' : 'Fora do ar'} valueTone={online ? 'ok' : 'muted'}
          sub={online ? 'Seu site está acessível na internet.' : 'O site não aparece para o público.'} pill={online ? <Pill tone="ok">No ar</Pill> : <Pill tone="off">Desligado</Pill>} />
        <Kpi icon={<ShoppingCart className="h-7 w-7" />} tone={checkout ? 'ok' : 'off'} title="Checkout" value={checkout ? 'Ativo' : 'Pausado'} valueTone={checkout ? 'ok' : 'muted'}
          sub={checkout ? 'Vendas online habilitadas.' : 'Vendas online pausadas.'} pill={checkout ? <Pill tone="ok">Ativo</Pill> : <Pill tone="off">Pausado</Pill>} />
        <Kpi icon={<ShoppingBag className="h-7 w-7" />} tone="info" title="Pedidos hoje" value={stats ? String(stats.today) : '—'}
          sub={stats && stats.today > 0 ? `Vendas pagas hoje · ${(stats.todayCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : 'Vendas realizadas (pagas) hoje.'} />
        <Kpi icon={<BarChart3 className="h-7 w-7" />} tone="info" title="Conversão" value={conv != null ? `${String(conv).replace('.', ',')}%` : '—'}
          sub={stats ? `Pedidos pagos ÷ pedidos criados nos últimos 30 dias (${stats.paid30}/${stats.created30}).` : 'Taxa de conversão do checkout.'} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.45fr_1fr]">
        <Panel icon={<Layers className="h-6 w-6" />} title="Páginas do site" subtitle="Gerencie as páginas, conteúdos e status de publicação.">
          <div>
            <table className="w-full text-sm">
              <thead><tr className="bg-[var(--color-surface-hover)] text-left text-[var(--color-text-primary)]">
                <th className="rounded-l-[var(--radius-control)] px-3 py-2.5 font-semibold sm:px-4">Página</th><th className="px-2 py-2.5 font-semibold sm:px-4">Status</th><th className="rounded-r-[var(--radius-control)] px-2 py-2.5 text-right sm:px-4 font-semibold">Ações</th>
              </tr></thead>
              <tbody className="divide-y divide-[var(--color-border-soft)]">
                {PAGES.map((p) => {
                  const st = pageState(cms, p.key);
                  return (
                    <tr key={p.key}>
                      <td className="px-3 py-2.5 sm:px-4"><span className="flex items-center gap-2 sm:gap-3 font-medium text-[var(--color-text-primary)]"><span className="text-[var(--color-text-secondary)]">{ICON[p.key]}</span>{p.label}</span></td>
                      <td className="px-2 py-2.5 sm:px-4"><PageStatus s={st} /></td>
                      <td className="px-2 py-2.5 sm:px-4">
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" aria-label={`Editar ${p.label}`} className={btn} onClick={() => go('paginas', { pagina: p.key })}><Pencil className="h-3.5 w-3.5" /><span className="hidden sm:inline"> Editar</span></button>
                          <div className="relative">
                            <button type="button" aria-label={`Mais ações de ${p.label}`} className="grid h-9 w-9 place-items-center rounded-[var(--radius-control)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" onClick={() => setMenu(menu === p.key ? null : p.key)}><MoreHorizontal className="h-4 w-4" /></button>
                            {menu === p.key && (
                              <div className={`${boxCls} absolute right-0 top-10 z-30 w-56 p-1 shadow-lg`} onMouseLeave={() => setMenu(null)}>
                                <button type="button" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-hover)]" onClick={() => { setMenu(null); window.open(`${url}${pathFor(p.key) ? `/${pathFor(p.key)}` : ''}`, '_blank', 'noopener'); }}><ExternalLink className="h-4 w-4" />Ver no site publicado</button>
                                <button type="button" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-hover)]" onClick={() => { setMenu(null); onPreview(pathFor(p.key)); }}><Eye className="h-4 w-4" />Prévia do rascunho</button>
                                {canManage && p.key !== 'home' && (
                                  <button type="button" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-hover)]" onClick={() => { setMenu(null); void setVisible(p.key, !cms.draft!.pages[p.key].visible); }}>
                                    {cms.draft!.pages[p.key].visible ? <><EyeOff className="h-4 w-4" />Ocultar página</> : <><Eye className="h-4 w-4" />Mostrar página</>}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {cms.dirty && canManage && <p className="mt-3 text-xs text-[var(--color-text-secondary)]">Há mudanças de visibilidade não salvas. Use <b>Publicar alterações</b> no topo.</p>}
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel icon={<CloudUpload className="h-6 w-6" />} title="Controle de publicação" subtitle="Status geral do site e das vendas.">
            <ul className="divide-y divide-[var(--color-border-soft)] text-sm">
              <Row icon={<Globe className="h-4 w-4" />} label="Site no ar"><Toggle label="Site no ar" on={s.enabled} disabled={!canManage} onChange={(v) => { if (v || window.confirm('Tirar o site do ar? Ninguém consegue abrir nem comprar.')) void toggle({ enabled: v }, v ? 'Site no ar.' : 'Site fora do ar.'); }} /></Row>
              <Row icon={<ShoppingCart className="h-4 w-4" />} label="Vendas online (checkout)"><Toggle label="Vendas online" on={s.sales_enabled} disabled={!canManage} onChange={(v) => { if (v || window.confirm('Pausar as vendas pelo site? O site continua no ar, sem o botão de compra.')) void toggle({ sales_enabled: v }, v ? 'Vendas online ligadas.' : 'Vendas online pausadas.'); }} /></Row>
              <Row icon={<Link2 className="h-4 w-4" />} label="Domínio"><a href={url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 truncate font-medium text-[var(--accent-primary)] hover:underline">{url.replace(/^https?:\/\//, 'https://')}<ExternalLink className="h-3.5 w-3.5 shrink-0" /></a></Row>
              <Row icon={<Clock className="h-4 w-4" />} label="Última publicação"><span className="text-[var(--color-text-secondary)]">{cms.cms?.published_version ? `${fmtDT(cms.cms.published_at)} · versão ${cms.cms.published_version}` : '—'}</span></Row>
            </ul>
            <a href={url} target="_blank" rel="noreferrer" className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] border-2 border-[var(--accent-primary)] text-sm font-semibold text-[var(--accent-primary)] hover:bg-[var(--color-accent-subtle)]">
              <ExternalLink className="h-4 w-4" /> Visualizar site
            </a>
          </Panel>

          <Panel icon={<CreditCard className="h-6 w-6" />} title="Integrações de pagamento" subtitle="Conecte e gerencie os meios de pagamento do checkout.">
            <ul className="divide-y divide-[var(--color-border-soft)] text-sm">
              <IntRow brand={<span className="text-[17px] font-black italic tracking-tight text-[#1a56db]">asaas</span>} name="Asaas (PIX)"
                status={integr === null ? <Pill tone="off">Verificando…</Pill> : integr === 'erro' ? <Pill tone="off">Sem resposta</Pill> : integr.asaas.configured ? <Pill tone="ok"><CircleCheck className="h-3.5 w-3.5" />Conectado{integr.asaas.env === 'sandbox' ? ' (testes)' : ''}</Pill> : <Pill tone="info"><span className="h-2 w-2 rounded-full bg-current" />A configurar</Pill>}
                onOpen={() => nav('/configuracoes/integracoes/asaas')} sub={s.pix_enabled ? 'Pix ligado no site' : 'Pix desligado no site'} />
              <IntRow brand={<span className="text-[17px] font-black tracking-tight text-[#e11d2f]">Getnet</span>} name="Getnet (Cartão)"
                status={integr === null ? <Pill tone="off">Verificando…</Pill> : integr === 'erro' ? <Pill tone="off">Sem resposta</Pill> : integr.getnet.configured ? (integr.getnet.webhook_registered ? <Pill tone="ok"><CircleCheck className="h-3.5 w-3.5" />Conectado{integr.getnet.env === 'homolog' ? ' (homologação)' : ''}</Pill> : <Pill tone="warn">Aviso não cadastrado</Pill>) : <Pill tone="info"><span className="h-2 w-2 rounded-full bg-current" />A configurar</Pill>}
                onOpen={() => nav('/configuracoes/integracoes/getnet')} sub={s.card_enabled ? 'Cartão ligado no site' : 'Cartão desligado no site'} />
            </ul>
          </Panel>
        </div>
      </div>

      <div>
        <h2 className="mb-2 text-[17px] font-semibold text-[var(--color-text-primary)]">Acessos rápidos</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <Quick icon={<Layers className="h-7 w-7" />} title="Planos e passaportes" text="Gerencie planos, preços, lotes e regras de venda." onClick={() => nav('/planos')} />
          <Quick icon={<PenSquare className="h-7 w-7" />} title="Editor de conteúdo" text="Altere textos, banners, destaques e seções do site." onClick={() => go('paginas')} />
          <Quick icon={<Package className="h-7 w-7" />} title="Pedidos" text="Acompanhe e gerencie as vendas online." onClick={() => go('pedidos')} />
        </div>
      </div>
    </div>
  );
}

function Kpi({ icon, tone, title, value, valueTone, sub, pill }: { icon: ReactElement; tone: 'ok' | 'off' | 'info'; title: string; value: string; valueTone?: 'ok' | 'muted'; sub: string; pill?: ReactElement }) {
  const ic = tone === 'ok' ? 'bg-[rgba(34,197,94,0.12)] text-[#16a34a]' : tone === 'info' ? 'bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]' : 'bg-[var(--color-surface-hover)] text-[var(--color-text-muted)]';
  return (
    <div className={`${boxCls} flex items-start gap-4 p-4 sm:p-5`}>
      <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-full ${ic}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[16px] font-semibold text-[var(--color-text-primary)]">{title}</p>{pill}
        </div>
        <p className={`text-[20px] font-bold leading-tight ${valueTone === 'ok' ? 'text-[#16a34a] [[data-theme=dark]_&]:text-[#4ade80]' : valueTone === 'muted' ? 'text-[var(--color-text-secondary)]' : 'text-[var(--color-text-primary)]'}`}>{value}</p>
        <p className="mt-1.5 text-[13px] leading-snug text-[var(--color-text-secondary)]">{sub}</p>
      </div>
    </div>
  );
}

function Row({ icon, label, children }: { icon: ReactElement; label: string; children: ReactElement }) {
  return <li className="flex items-center gap-3 py-2"><span className="text-[var(--color-text-secondary)]">{icon}</span><span className="flex-1 font-medium text-[var(--color-text-primary)]">{label}</span><span className="min-w-0 max-w-[60%]">{children}</span></li>;
}

function IntRow({ brand, name, status, onOpen, sub }: { brand: ReactElement; name: string; status: ReactElement; onOpen: () => void; sub: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="w-20 shrink-0">{brand}</span>
      <span className="min-w-0 flex-1"><span className="block font-medium text-[var(--color-text-primary)]">{name}</span><span className="block text-xs text-[var(--color-text-muted)]">{sub}</span></span>
      {status}
      <button type="button" aria-label={`Configurar ${name}`} onClick={onOpen} className="grid h-8 w-8 place-items-center rounded text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"><MoreHorizontal className="h-4 w-4" /></button>
    </li>
  );
}

function Quick({ icon, title, text, onClick }: { icon: ReactElement; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${boxCls} flex items-center gap-4 p-4 text-left transition-colors hover:border-[var(--accent-primary)] sm:p-5`}>
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold text-[var(--color-text-primary)]">{title}</span><span className="block text-[13px] text-[var(--color-text-secondary)]">{text}</span></span>
      <ChevronRight className="h-5 w-5 shrink-0 text-[var(--color-text-secondary)]" />
    </button>
  );
}
