// Visão geral do Site e Vendas (04/12/2026 — tela nova no modelo enviado pelo Gabriel: "Loja Oficial", Status da Loja, indicadores,
// faturamento dos 30 dias, acesso rápido, produtos em destaque, conteúdo do site e pedidos recentes). Tudo com dados reais:
// pedidos/faturamento = site_orders, produtos = planos vendidos no site (preço vigente de soc_plan_prices), páginas = conteúdo publicado.
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ArrowDown, ArrowRight, ArrowUp, Bell, CheckCircle2, ChevronRight, CircleAlert, Copy, CreditCard, DollarSign, ExternalLink, FileText, HelpCircle, Home, Image as ImageIcon,
  Mail, PenSquare, Pencil, Percent, Plus, QrCode, Receipt, Settings2, Shield, ShoppingCart, Star, Ticket, Waves, Zap,
} from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { useAppUser } from '@/app/providers/AppUserProvider';
import { boxCls, FAMILY } from '../../socios/sociosShared';
import { PAGES, type PageKey } from '../siteContent';
import { brl, ORDER_STATUS, type SiteOrder } from '../siteApi';
import { saveSettings, siteUrl, stable, type Cms } from './cms';
import type { AdminTab } from '../SiteAdminPage';
import { btn, Panel, Pill, Toggle } from './ui';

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
type Ord = SiteOrder & { paid_cents?: number | null };
const DAY = 86400_000;
const dayAcre = (iso: string) => new Date(Date.parse(iso) - 5 * 3600_000).toISOString().slice(0, 10);
const paidValue = (o: Ord) => o.paid_cents ?? o.amount_cents;
export const shopUrl = (s: { site_domain?: string | null; public_slug: string | null }) => (s.site_domain ? `https://${s.site_domain}` : siteUrl(s.public_slug));

// indicadores de 30 dias × os 30 dias anteriores (sem número inventado: sem base anterior não mostra variação)
function useOrders() {
  const [rows, setRows] = useState<Ord[] | null>(null);
  useEffect(() => {
    const since = new Date(Date.now() - 60 * DAY).toISOString();
    void getSupabase().from('site_orders').select('code, status, plan_name, people, amount_cents, paid_cents, holder_name, created_at, due_date, paid_at, payment_method')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(5000)
      .then(({ data }) => setRows((data ?? []) as Ord[]));
  }, []);
  return rows;
}

function stats(rows: Ord[]) {
  // mesmos 30 dias do gráfico: de hoje até 29 dias atrás, pelo dia do Acre (meia-noite do Acre = 05:00 UTC)
  const start = Date.parse(`${dayAcre(new Date().toISOString())}T05:00:00Z`) - 29 * DAY;
  const inWin = (iso: string | null, a: number, b: number) => !!iso && Date.parse(iso) >= start - (a - 30) * DAY && Date.parse(iso) < (b ? start : Infinity);
  const win = (a: number, b: number) => {
    const created = rows.filter((r) => inWin(r.created_at, a, b));
    const paid = rows.filter((r) => r.status === 'pago' && inWin(r.paid_at, a, b));
    const cents = paid.reduce((s, r) => s + paidValue(r), 0);
    return { orders: created.length, cents, paid: paid.length, conv: created.length ? (created.filter((r) => r.status === 'pago').length / created.length) * 100 : null, ticket: paid.length ? cents / paid.length : null };
  };
  return { cur: win(30, 0), prev: win(60, 30) };
}

export function OverviewTab({ cms, canManage, go, onPreview }: { cms: Cms; canManage: boolean; go: (t: AdminTab, extra?: Record<string, string>) => void; onPreview: (path: string) => void }) {
  const nav = useNavigate();
  const { orgName } = useAppUser();
  const s = cms.settings;
  const rows = useOrders();
  const [integr, setIntegr] = useState<Integr | null | 'erro'>(null);
  useEffect(() => {
    void getSupabase().functions.invoke('site-admin', { body: { action: 'overview' } }).then(({ data }) => setIntegr(data?.ok ? (data as Integr) : 'erro')).catch(() => setIntegr('erro'));
  }, []);
  const st = useMemo(() => (rows ? stats(rows) : null), [rows]);
  if (!s) return <Panel title="Site ainda não criado" subtitle="Abra a aba Configurações para criar o site."><button type="button" className={btn} onClick={() => go('config')}>Ir para Configurações</button></Panel>;

  const url = shopUrl(s);
  const checkout = s.enabled && s.sales_enabled && (s.pix_enabled || s.card_enabled);
  const gateway = integr && integr !== 'erro' ? [integr.getnet.configured && s.card_enabled ? 'Getnet' : null, integr.asaas.configured && s.pix_enabled ? 'Asaas' : null].filter(Boolean).join(' + ') : '';
  const hero = cms.published?.prime.hero_image || cms.draft?.prime.hero_image || '';
  const toggle = async (patch: Partial<typeof s>, msg: string) => {
    try { const n = await saveSettings(s, patch); cms.setSettings(n); toast.success(msg); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const copy = () => { void navigator.clipboard?.writeText(url).then(() => toast.success('Endereço copiado.'), () => toast.error('Não consegui copiar.')); };
  const pct = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : ((a - b) / b) * 100);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)]">
        {/* capa da loja */}
        <section className="relative isolate min-h-[220px] overflow-hidden rounded-[var(--radius-card)] bg-[#0a2350] text-white">
          {hero && <img src={hero} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" style={{ objectPosition: cms.published?.prime.hero_focus || '50% 50%' }} />}
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#0a2350] via-[#0a2350]/80 to-transparent" />
          <div className="flex h-full max-w-[460px] flex-col justify-center gap-3 p-6 sm:p-8">
            <h2 className="text-[28px] font-extrabold leading-[1.1] sm:text-[34px]" style={{ fontFamily: 'Fredoka, Inter, sans-serif' }}>
              Loja Oficial{orgName ? <> do <span className="text-[#FFD23F]">{orgName}</span></> : ''}
            </h2>
            <p className="text-[15px] text-white/90 sm:text-[17px]">Planos, passaportes e ingressos online.</p>
            <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-10 w-fit items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-[#0a2350] hover:bg-white/90">Ver loja<ExternalLink className="h-4 w-4" /></a>
          </div>
        </section>

        {/* status da loja */}
        <section className={`${boxCls} p-5`}>
          <div className="flex items-center gap-3">
            <h3 className="text-[18px] font-bold text-[var(--color-text-primary)]">Status da Loja</h3>
            {s.enabled ? <Pill tone="ok"><span className="h-2 w-2 rounded-full bg-current" />Online</Pill> : <Pill tone="off">Fora do ar</Pill>}
            <span className="ml-auto"><Toggle label="Site no ar" on={s.enabled} disabled={!canManage}
              onChange={(v) => { if (v || window.confirm('Tirar o site do ar? Ninguém consegue abrir nem comprar.')) void toggle({ enabled: v }, v ? 'Site no ar.' : 'Site fora do ar.'); }} /></span>
          </div>
          <button type="button" onClick={copy} title="Copiar endereço" className="mt-3 inline-flex max-w-full items-center gap-2 rounded-lg border border-[var(--color-border-card)] px-3 py-1.5 text-sm font-semibold text-[var(--accent-primary)] hover:bg-[var(--color-accent-subtle)]">
            <span className="truncate">{url}</span><Copy className="h-4 w-4 shrink-0" />
          </button>
          <ul className="mt-4 grid gap-2.5 text-sm">
            <Check ok={s.enabled} label="Site no ar" />
            <Check ok={!!checkout} label={checkout ? 'Checkout ativo' : 'Checkout pausado'}>
              {canManage && <Toggle label="Vendas online" on={s.sales_enabled} onChange={(v) => { if (v || window.confirm('Pausar as vendas pelo site? O site continua no ar, sem o botão de compra.')) void toggle({ sales_enabled: v }, v ? 'Vendas online ligadas.' : 'Vendas online pausadas.'); }} />}
            </Check>
            <Check ok={integr === null ? null : !!gateway} label={integr === null ? 'Conferindo pagamento…' : gateway ? `Pagamento integrado (${gateway})` : 'Pagamento sem integração ativa'} />
            <Check ok={url.startsWith('https://')} label="Certificado SSL (https)" />
          </ul>
        </section>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<ShoppingCart className="h-6 w-6" />} color="#0057D6" label="Pedidos (30 dias)" value={st ? st.cur.orders.toLocaleString('pt-BR') : '—'} delta={st ? pct(st.cur.orders, st.prev.orders) : null} />
        <Kpi icon={<DollarSign className="h-6 w-6" />} color="#D99A00" label="Faturamento (30 dias)" value={st ? brl(st.cur.cents) : '—'} delta={st ? pct(st.cur.cents, st.prev.cents) : null} />
        <Kpi icon={<Percent className="h-6 w-6" />} color="#0EA5E9" label="Conversão" value={st?.cur.conv != null ? `${st.cur.conv.toFixed(1).replace('.', ',')}%` : '—'}
          delta={st && st.cur.conv != null && st.prev.conv != null ? st.cur.conv - st.prev.conv : null} pp title="Pedidos pagos ÷ pedidos criados nos últimos 30 dias" />
        <Kpi icon={<Ticket className="h-6 w-6" />} color="#7C3AED" label="Ticket médio" value={st?.cur.ticket != null ? brl(Math.round(st.cur.ticket)) : '—'} delta={st ? pct(st.cur.ticket, st.prev.ticket) : null} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)]">
        <Panel icon={<Receipt className="h-5 w-5" />} title="Faturamento dos últimos 30 dias" subtitle="Pedidos pagos no site, por dia do pagamento (horário do Acre).">
          {rows ? <RevenueChart rows={rows} /> : <div className="h-[220px] animate-pulse rounded-lg bg-[var(--color-surface-hover)]" />}
        </Panel>
        <Panel icon={<Zap className="h-5 w-5" />} title="Acesso rápido">
          <div className="grid gap-2">
            <button type="button" className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-fill-hover)]" onClick={() => nav('/planos')}><Plus className="h-4 w-4" />Novo produto (plano)</button>
            <Quick icon={<ImageIcon className="h-4 w-4" />} label="Novo banner / foto" onClick={() => go('aparencia')} />
            <Quick icon={<PenSquare className="h-4 w-4" />} label="Editar página" onClick={() => go('paginas')} />
            <Quick icon={<CreditCard className="h-4 w-4" />} label="Configurar checkout" onClick={() => go('checkout')} />
            <Quick icon={<Settings2 className="h-4 w-4" />} label="Configurações da loja" onClick={() => go('config')} />
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)]">
        <FeaturedPlans cms={cms} onAll={() => go('produtos')} onEdit={(id) => nav(`/planos/${id}`)} />
        <Panel icon={<FileText className="h-5 w-5" />} title="Conteúdo do site" actions={<button type="button" className="text-sm font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => go('paginas')}>Gerenciar</button>}>
          <ul className="divide-y divide-[var(--color-border-soft)]">
            {PAGES.map((p) => {
              const ps = pageState(cms, p.key);
              return (
                <li key={p.key} className="flex items-center gap-2 py-2">
                  {ps === 'publicado' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" /> : <span className="shrink-0 text-[var(--color-text-muted)]">{ICON[p.key]}</span>}
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--color-text-primary)]">{p.label}</span>
                  <PageStatus s={ps} />
                  <button type="button" aria-label={`Editar ${p.label}`} className="grid h-8 w-8 place-items-center rounded text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" onClick={() => go('paginas', { pagina: p.key })}><Pencil className="h-4 w-4" /></button>
                  <button type="button" aria-label={`Prévia de ${p.label}`} className="grid h-8 w-6 place-items-center rounded text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" onClick={() => onPreview(p.key === 'home' ? '' : p.key.replace('_', '-'))}><ChevronRight className="h-4 w-4" /></button>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      <Panel icon={<ShoppingCart className="h-5 w-5" />} title="Pedidos recentes" actions={<button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent-primary)] hover:underline" onClick={() => go('pedidos')}>Ver todos<ArrowRight className="h-4 w-4" /></button>}>
        <RecentOrders rows={rows} />
      </Panel>
    </div>
  );
}

function Check({ ok, label, children }: { ok: boolean | null; label: string; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5">
      {ok === null ? <span className="h-5 w-5 shrink-0 animate-pulse rounded-full bg-[var(--color-surface-hover)]" />
        : ok ? <CheckCircle2 className="h-5 w-5 shrink-0 fill-[var(--color-success)] text-white" /> : <CircleAlert className="h-5 w-5 shrink-0 text-[#d97706]" />}
      <span className="min-w-0 flex-1 text-[var(--color-text-primary)]">{label}</span>{children}
    </li>
  );
}

function Kpi({ icon, color, label, value, delta, pp, title }: { icon: ReactElement; color: string; label: string; value: string; delta: number | null; pp?: boolean; title?: string }) {
  const up = (delta ?? 0) >= 0;
  return (
    <div className={`${boxCls} flex items-center gap-4 p-4`} title={title}>
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full" style={{ background: `${color}1f`, color }}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-[var(--color-text-secondary)]">{label}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-[24px] font-bold tabular-nums leading-tight text-[var(--color-text-primary)]">{value}</p>
          {delta !== null && Number.isFinite(delta) && (
            <span title="Comparado com os 30 dias anteriores" className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold ${up ? 'bg-[rgba(34,197,94,0.14)] text-[#15803d] [[data-theme=dark]_&]:text-[#4ade80]' : 'bg-[rgba(239,68,68,0.12)] text-[var(--color-error)]'}`}>
              {up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}{up ? '+' : '−'}{Math.abs(delta).toFixed(pp ? 1 : 0).replace('.', ',')}{pp ? ' p.p.' : '%'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function Quick({ icon, label, onClick }: { icon: ReactElement; label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-card)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--color-accent-subtle)]">{icon}{label}</button>;
}

// área de uma série (faturamento por dia): linha 2px, grade recessiva, cruz + dica ao passar o mouse/dedo
function RevenueChart({ rows }: { rows: Ord[] }) {
  const days = useMemo(() => {
    const today = dayAcre(new Date().toISOString());
    const list = Array.from({ length: 30 }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) - (29 - i) * DAY).toISOString().slice(0, 10));
    const sum: Record<string, { c: number; n: number }> = Object.fromEntries(list.map((d) => [d, { c: 0, n: 0 }]));
    for (const r of rows) if (r.status === 'pago' && r.paid_at) { const d = dayAcre(r.paid_at); if (sum[d]) { sum[d].c += paidValue(r); sum[d].n += 1; } }
    return list.map((d) => ({ d, ...sum[d] }));
  }, [rows]);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  const H = 220, L = 64, R = 24, T = 10, B = 26;
  const max = Math.max(...days.map((d) => d.c), 0);
  const top = max <= 0 ? 10000 : niceCeil(max);
  const x = (i: number) => L + (i * (w - L - R)) / (days.length - 1);
  const y = (c: number) => T + (1 - c / top) * (H - T - B);
  const line = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.c).toFixed(1)}`).join('');
  const area = `${line}L${x(days.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => top * k);
  const fmtTick = (c: number) => (c >= 100000 ? `R$ ${(c / 100000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : brl(c).replace(',00', ''));
  const total = days.reduce((s, d) => s + d.c, 0);
  const onMove = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const i = Math.round(((clientX - r.left - L) / (w - L - R)) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  const h = hover !== null ? days[hover] : null;
  return (
    <div>
      <p className="mb-2 text-sm text-[var(--color-text-secondary)]">Total no período: <b className="text-[var(--color-text-primary)]">{brl(total)}</b></p>
      <div ref={box} className="relative w-full min-w-0 touch-none select-none overflow-hidden" onMouseMove={(e) => onMove(e.clientX)} onMouseLeave={() => setHover(null)} onTouchMove={(e) => onMove(e.touches[0].clientX)} onTouchEnd={() => setHover(null)}>
        <svg className="block" width={w} height={H} role="img" aria-label={`Faturamento por dia nos últimos 30 dias. Total ${brl(total)}.`}>
          <defs><linearGradient id="fatg" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.28" /><stop offset="100%" stopColor="var(--accent-primary)" stopOpacity="0.02" /></linearGradient></defs>
          {ticks.map((t) => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} stroke="var(--color-border-soft, var(--color-border-card))" strokeWidth={1} /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--color-text-muted)">{fmtTick(t)}</text></g>)}
          {days.map((d, i) => (i % (w < 520 ? 7 : 3) === 0 || i === days.length - 1) && <text key={d.d} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--color-text-muted)">{d.d.slice(8, 10)}/{d.d.slice(5, 7)}</text>)}
          <path d={area} fill="url(#fatg)" />
          <path d={line} fill="none" stroke="var(--accent-primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {hover !== null && <><line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--color-text-muted)" strokeDasharray="3 3" /><circle cx={x(hover)} cy={y(days[hover].c)} r={5} fill="var(--accent-primary)" stroke="var(--color-surface)" strokeWidth={2} /></>}
        </svg>
        {h && hover !== null && (
          <div className="pointer-events-none absolute top-1 z-10 rounded-lg border border-[var(--color-border-card)] bg-[var(--color-surface)] px-3 py-2 text-xs shadow-lg" style={{ left: Math.min(Math.max(x(hover) - 70, 0), w - 150) }}>
            <p className="font-semibold text-[var(--color-text-primary)]">{h.d.slice(8, 10)}/{h.d.slice(5, 7)}</p>
            <p className="text-[var(--color-text-secondary)]">{brl(h.c)} · {h.n} pedido(s) pago(s)</p>
          </div>
        )}
      </div>
    </div>
  );
}
function niceCeil(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// planos vendidos no site com o preço vigente mais baixo ("a partir de")
function FeaturedPlans({ cms, onAll, onEdit }: { cms: Cms; onAll: () => void; onEdit: (id: string) => void }) {
  const [min, setMin] = useState<Record<string, { cents: number; people: number }>>({});
  const [fam, setFam] = useState<Record<string, string>>({});
  const ids = cms.plans.map((p) => p.id).join(',');
  useEffect(() => {
    if (!ids) return;
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
    const sb = getSupabase();
    void sb.from('soc_plan_prices').select('plan_id, people, price_cents, valid_from, valid_to').in('plan_id', ids.split(',')).lte('valid_from', today).then(({ data }) => {
      const out: Record<string, { cents: number; people: number }> = {};
      for (const r of (data ?? []) as Array<{ plan_id: string; people: number; price_cents: number; valid_to: string | null }>) {
        if (r.valid_to && r.valid_to < today) continue;
        if (!out[r.plan_id] || r.price_cents < out[r.plan_id].cents) out[r.plan_id] = { cents: r.price_cents, people: r.people };
      }
      setMin(out);
    });
    void sb.from('soc_plans').select('id, family, summary').in('id', ids.split(',')).then(({ data }) => setFam(Object.fromEntries(((data ?? []) as Array<{ id: string; family: string; summary: string | null }>).map((r) => [r.id, r.summary || FAMILY[r.family as keyof typeof FAMILY] || '']))));
  }, [ids]);
  const featured = cms.settings?.featured_plan_id;
  return (
    <Panel icon={<Star className="h-5 w-5" />} title="Produtos em destaque" subtitle="Planos e passaportes vendidos no site." actions={<button type="button" className="text-sm font-semibold text-[var(--accent-primary)] hover:underline" onClick={onAll}>Ver todos</button>}>
      {!cms.plans.length ? <p className="py-6 text-center text-sm text-[var(--color-text-secondary)]">Nenhum plano está à venda no site. Em <b>Planos e passaportes</b>, marque o canal "Site" no plano.</p> : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead><tr className="bg-[var(--color-surface-hover)] text-left text-xs text-[var(--color-text-secondary)]"><th className="rounded-l-lg px-3 py-2 font-semibold">Produto</th><th className="px-3 py-2 font-semibold">Categoria</th><th className="px-3 py-2 text-right font-semibold">Preço</th><th className="px-3 py-2 font-semibold">Status</th><th className="rounded-r-lg px-3 py-2"><span className="sr-only">Ações</span></th></tr></thead>
            <tbody className="divide-y divide-[var(--color-border-soft)]">
              {cms.plans.slice(0, 5).map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2.5"><span className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--color-accent-subtle)] text-[var(--accent-primary)]"><QrCode className="h-5 w-5" /></span>
                    <span className="min-w-0"><span className="block font-semibold text-[var(--color-text-primary)]">{p.name}{p.id === featured && <Star className="ml-1 inline h-3.5 w-3.5 fill-[#f6c60e] text-[#f6c60e]" aria-label="destaque do site" />}</span><span className="block truncate text-xs text-[var(--color-text-muted)]">{fam[p.id] ?? ''}</span></span></span></td>
                  <td className="px-3 py-2.5"><span className="rounded-full bg-[var(--color-accent-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-primary)]">Planos</span></td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{min[p.id] ? <>{min[p.id].people > 1 && <span className="mr-1 text-xs font-normal text-[var(--color-text-muted)]">a partir de</span>}{brl(min[p.id].cents)}</> : '—'}</td>
                  <td className="px-3 py-2.5"><Pill tone="ok">Ativo</Pill></td>
                  <td className="px-3 py-2.5 text-right"><button type="button" aria-label={`Editar ${p.name}`} className="grid h-8 w-8 place-items-center rounded text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]" onClick={() => onEdit(p.id)}><Pencil className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

const ST_TONE: Record<SiteOrder['status'], 'ok' | 'warn' | 'off' | 'bad'> = { pago: 'ok', aguardando_pagamento: 'warn', cancelado: 'off', expirado: 'off', falhou: 'bad' };
function RecentOrders({ rows }: { rows: Ord[] | null }) {
  if (!rows) return <div className="h-32 animate-pulse rounded-lg bg-[var(--color-surface-hover)]" />;
  const list = rows.slice(0, 6);
  if (!list.length) return <p className="py-6 text-center text-sm text-[var(--color-text-secondary)]">Nenhum pedido nos últimos 60 dias.</p>;
  const fmt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead><tr className="bg-[var(--color-surface-hover)] text-left text-xs text-[var(--color-text-secondary)]">
          <th className="rounded-l-lg px-3 py-2 font-semibold"># Pedido</th><th className="px-3 py-2 font-semibold">Cliente</th><th className="px-3 py-2 font-semibold">Plano / produto</th><th className="px-3 py-2 text-right font-semibold">Valor</th><th className="px-3 py-2 font-semibold">Pagamento</th><th className="px-3 py-2 font-semibold">Status</th><th className="rounded-r-lg px-3 py-2 font-semibold">Data</th>
        </tr></thead>
        <tbody className="divide-y divide-[var(--color-border-soft)]">
          {list.map((o) => (
            <tr key={o.code}>
              <td className="px-3 py-2.5 font-mono text-xs font-semibold">#{o.code}</td>
              <td className="max-w-[180px] truncate px-3 py-2.5">{o.holder_name}</td>
              <td className="px-3 py-2.5 text-xs">{o.plan_name}<span className="block text-[var(--color-text-muted)]">({o.people} pessoa{o.people === 1 ? '' : 's'})</span></td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{brl(o.status === 'pago' ? paidValue(o) : o.amount_cents)}</td>
              <td className="px-3 py-2.5 text-xs">{o.payment_method === 'card' ? <span className="inline-flex items-center gap-1"><CreditCard className="h-3.5 w-3.5" />Cartão</span> : <span className="inline-flex items-center gap-1"><QrCode className="h-3.5 w-3.5" />Pix</span>}</td>
              <td className="px-3 py-2.5"><Pill tone={ST_TONE[o.status]}>{ORDER_STATUS[o.status].label}</Pill></td>
              <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[var(--color-text-secondary)]">{fmt(o.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
