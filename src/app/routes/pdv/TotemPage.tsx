// Totem de autoatendimento (03/12/2026) — rota /totem, tela cheia, fora do layout do CRM.
// O cliente escolhe (Day Use, estacionamento, recarga do cartão e comida dos quiosques de origem do totem), informa o CPF, paga no
// pinpad (TEF pelo agente do caixa) ou por Pix (QR na tela, conferido no ASAAS pela edge pdv-totem) e o comprovante sai impresso
// (comida com "RETIRE NO <quiosque>"). O totem roda logado com um usuário que vende no PDV; ele abre o próprio caixa (sem fundo).
// Tudo de preço/regra é conferido de novo no banco (pdv_sale_create). Cores fixas da marca (não segue o tema do CRM).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Car, Check, CreditCard, Delete, Loader2, Minus, Nfc, Plus, QrCode, ShoppingCart, Ticket, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { usePermission } from '@/app/providers/PermissionsProvider';
import { brl, cardCode, db, fmtD, rpc, tef, todayAcre, type Point, type Product, type SaleResult, type Settings } from './pdvApi';
import { downloadCashierShortcut, printSale } from './receipts';
import { ProductThumb } from './pdvUi';

const TOTEM_KEY = 'megacrm_totem_point';
const IDLE_MS = 90_000;
const DONE_MS = 15_000;
const RECHARGE_VALUES = [2000, 5000, 10000, 20000];
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ok */ } },
};
function cpfOk(c: string) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  for (const n of [9, 10]) { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); if (((s * 10) % 11) % 10 !== Number(c[n])) return false; }
  return true;
}
const maskCpf = (d: string) => d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const dayLabel = (d: string, today: string) => (d === today ? 'Hoje' : d === addDays(today, 1) ? 'Amanhã' : new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }));

interface Line { key: string; product: Product; qty: number; visit_date?: string; amount_cents?: number; card_code?: string; pickup?: string }
type Step = 'idle' | 'shop' | 'cpf' | 'pay' | 'tef' | 'pix' | 'saving' | 'done' | 'error';
interface PixInfo { id: string; amount_cents: number; payload: string | null; image: string | null; expires_at: string }

async function callTotem<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke('pdv-totem', { body });
  if (error) {
    let msg = 'Não foi possível falar com o servidor.';
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* sem corpo */ }
    throw new Error(msg);
  }
  const d = data as { ok?: boolean; error?: string };
  if (d?.ok === false) throw new Error(d.error ?? 'Falhou.');
  return data as T;
}

// ponto de origem do produto no totem — mesma regra do banco (_pdv_totem_source)
function sourceOf(p: Product, totem: Point, points: Point[]): Point | null {
  const src = (totem.totem_sources ?? []).map((id) => points.find((x) => x.id === id)).filter((x): x is Point => !!x && x.is_active && x.kind !== 'totem')
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  // cardápio do totem (04/12/2026): com lista escolhida, só o que está nela; point_ids vazio = não vende em ponto nenhum
  if (totem.totem_products && !totem.totem_products.includes(p.id)) return null;
  return src.find((q) => p.point_kinds.includes(q.kind) && (p.point_ids == null || p.point_ids.includes(q.id))) ?? null;
}

export default function TotemPage() {
  const navigate = useNavigate();
  const perms = usePermission();
  // usuário do totem (perfil "Totem") não tem o CRM: "sair" = trocar de usuário
  const kiosk = !perms.isAdmin && perms.can('pdv.kiosk');
  const leave = () => { if (kiosk) void getSupabase().auth.signOut().then(() => { location.href = '/auth/login'; }); else navigate('/pdv'); };
  const [points, setPoints] = useState<Point[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [totemId, setTotemId] = useState<string | null>(() => ls.get(TOTEM_KEY));
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [p, pr, st] = await Promise.all([
      db().from('pdv_points').select('*').order('position'),
      db().from('pdv_products').select('*').eq('is_active', true).order('position'),
      db().from('pdv_settings').select('*').maybeSingle(),
    ]);
    if (p.error) { setFatal(p.error.message); return; }
    setPoints((p.data ?? []) as Point[]); setProducts((pr.data ?? []) as Product[]); setSettings((st.data as Settings | null) ?? null);
  }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 5 * 60_000); return () => window.clearInterval(t); }, [load]);

  const totem = points?.find((p) => p.id === totemId && p.kind === 'totem' && p.is_active) ?? null;
  // tela grande do totem (ex.: 1080 × 1920): letra proporcional à tela; volta ao normal ao sair
  useEffect(() => {
    const el = document.documentElement; const old = el.style.fontSize;
    el.style.fontSize = 'clamp(16px, calc(1.2vmin + 6px), 26px)';
    return () => { el.style.fontSize = old; };
  }, []);

  // caixa do totem: usa o aberto ou abre um (sem fundo de troco)
  useEffect(() => {
    if (!totem) return;
    let off = false;
    void (async () => {
      const { data } = await db().from('pdv_sessions').select('id').eq('point_id', totem.id).eq('status', 'aberto').maybeSingle();
      if (off) return;
      if (data) { setSessionId((data as { id: string }).id); return; }
      try { const id = await rpc<string>('pdv_session_open', { p_point: totem.id, p_opening_cents: 0 }); if (!off) setSessionId(id); }
      catch (e) { if (!off) setFatal((e as Error).message); }
    })();
    return () => { off = true; };
  }, [totem?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (fatal) return <Shell><Center><p className="text-2xl font-bold">Totem indisponível</p><p className="mt-2 max-w-xl text-lg opacity-80">{fatal}</p>
    <button type="button" className="mt-6 rounded-2xl bg-white px-6 py-3 text-lg font-bold text-[#0a2350]" onClick={() => location.reload()}>Tentar de novo</button></Center></Shell>;
  if (!points) return <Shell><Center><Loader2 className="h-12 w-12 animate-spin" /></Center></Shell>;
  if (!totem) {
    const list = points.filter((p) => p.kind === 'totem' && p.is_active);
    return (
      <Shell>
        <Center>
          <p className="font-display text-3xl font-bold">Qual totem é este?</p>
          <p className="mt-2 opacity-80">Escolha uma vez neste computador. Cadastre o totem em PDV → Cadastros (tipo "Totem") e marque de quais pontos ele vende.</p>
          <div className="mt-6 grid w-full max-w-md gap-3">
            {list.map((p) => <button key={p.id} type="button" className="rounded-2xl bg-white px-6 py-4 text-xl font-bold text-[#0a2350]" onClick={() => { ls.set(TOTEM_KEY, p.id); setTotemId(p.id); }}>{p.name}</button>)}
            {!list.length && <p className="rounded-2xl bg-white/15 p-4">Nenhum totem cadastrado.</p>}
            <button type="button" className="mt-4 rounded-2xl border border-white/40 px-6 py-3 font-semibold" onClick={() => downloadCashierShortcut(`${location.origin}/totem`, { kiosk: true, file: 'Totem AMAI.bat' })}>Baixar atalho do totem (Windows, tela cheia)</button>
            <button type="button" className="rounded-2xl border border-white/40 px-6 py-3 font-semibold" onClick={leave}>{kiosk ? 'Sair (trocar usuário)' : 'Voltar ao CRM'}</button>
          </div>
        </Center>
      </Shell>
    );
  }
  if (!sessionId) return <Shell><Center><Loader2 className="h-12 w-12 animate-spin" /><p className="mt-3">Abrindo o caixa do totem…</p></Center></Shell>;
  return <Kiosk totem={totem} points={points} products={products} settings={settings} sessionId={sessionId}
    exitLabel={kiosk ? 'Sair (trocar usuário)' : 'Sair para o CRM'} onExit={leave} onSwitch={() => { ls.set(TOTEM_KEY, ''); setTotemId(null); setSessionId(null); }} />;
}

function Kiosk({ totem, points, products, settings, sessionId, exitLabel, onExit, onSwitch }: {
  totem: Point; points: Point[]; products: Product[]; settings: Settings | null; sessionId: string; exitLabel: string; onExit: () => void; onSwitch: () => void;
}) {
  const today = todayAcre();
  const [step, setStep] = useState<Step>('idle');
  const [cart, setCart] = useState<Line[]>([]);
  const [tab, setTab] = useState<string>('');
  const [day, setDay] = useState(today);
  const [cpf, setCpf] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [pix, setPix] = useState<PixInfo | null>(null);
  const [done, setDone] = useState<{ number: number; picks: string[] } | null>(null);
  const [menu, setMenu] = useState(false);
  const last = useRef(Date.now());
  const hold = useRef<number | undefined>(undefined);
  const touch = () => { last.current = Date.now(); };

  // catálogo do totem: só o que uma origem vende; sem peso; com preço (menos recarga)
  const items = useMemo(() => products
    .map((p) => ({ p, src: sourceOf(p, totem, points) }))
    // estoque: com "Não vender produto sem estoque" ligado, o que acabou some do totem (05/12/2026)
    .filter((x) => x.src && !x.p.sold_by_weight && (x.p.kind === 'recarga' || x.p.price_cents > 0) && !(settings?.block_no_stock && x.p.track_stock && (x.p.stock_qty ?? 0) <= 0)) as Array<{ p: Product; src: Point }>, [products, totem, points, settings?.block_no_stock]);
  const tabs = useMemo(() => {
    const t: Array<{ id: string; label: string; icon: typeof Ticket }> = [];
    if (items.some((x) => x.p.kind === 'day_use')) t.push({ id: 'day_use', label: 'Ingressos', icon: Ticket });
    if (items.some((x) => x.p.kind === 'estacionamento')) t.push({ id: 'estacionamento', label: 'Estacionamento', icon: Car });
    if (items.some((x) => x.p.kind === 'recarga')) t.push({ id: 'recarga', label: 'Recarga do cartão', icon: Nfc });
    const kiosks = [...new Map(items.filter((x) => x.p.kind === 'produto').map((x) => [x.src.id, x.src])).values()];
    for (const k of kiosks) t.push({ id: `k:${k.id}`, label: k.name, icon: UtensilsCrossed });
    return t;
  }, [items]);
  useEffect(() => { if (!tab && tabs[0]) setTab(tabs[0].id); }, [tabs, tab]);

  const total = cart.reduce((s, l) => s + (l.amount_cents ?? l.product.price_cents * l.qty), 0);
  const count = cart.reduce((s, l) => s + l.qty, 0);
  const reset = useCallback(() => { setCart([]); setCpf(''); setMsg(null); setPix(null); setDone(null); setStep('idle'); setTab(''); setDay(today); }, [today]);

  // sem toque por 90 s no meio da compra → volta ao início (nunca durante pagamento)
  useEffect(() => {
    const t = window.setInterval(() => {
      if (['shop', 'cpf', 'pay', 'error'].includes(step) && Date.now() - last.current > IDLE_MS) reset();
    }, 5000);
    return () => window.clearInterval(t);
  }, [step, reset]);
  useEffect(() => { if (step !== 'done') return; const t = window.setTimeout(reset, DONE_MS); return () => window.clearTimeout(t); }, [step, reset]);

  const add = (p: Product, src: Point, delta: number) => {
    touch();
    const date = p.kind === 'day_use' || p.kind === 'estacionamento' ? (p.kind === 'day_use' ? day : today) : undefined;
    const key = `${p.id}|${date ?? ''}`;
    setCart((c) => {
      const cur = c.find((l) => l.key === key);
      if (!cur) return delta > 0 ? [...c, { key, product: p, qty: 1, visit_date: date, pickup: src.kind === 'quiosque' ? src.name : undefined }] : c;
      const q = Math.min(cur.qty + delta, 50);
      return q <= 0 ? c.filter((l) => l.key !== key) : c.map((l) => (l.key === key ? { ...l, qty: q } : l));
    });
  };
  const qtyOf = (p: Product) => cart.filter((l) => l.product.id === p.id && (p.kind !== 'day_use' || l.visit_date === day)).reduce((s, l) => s + l.qty, 0);

  const payload = (lines: Line[]) => lines.map((l) => ({ product_id: l.product.id, qty: l.qty, ...(l.visit_date ? { visit_date: l.visit_date } : {}),
    ...(l.amount_cents != null ? { amount_cents: l.amount_cents, card_code: l.card_code } : {}) }));

  const saveSale = async (items: unknown[], doc: string, payment: Record<string, unknown>, tefMerchant: string[] = []) => {
    const r = await rpc<SaleResult>('pdv_sale_create', { p_session: sessionId, p: { items, customer_doc: doc, payments: [payment] } });
    const picks = [...new Set(cart.map((l) => l.pickup).filter(Boolean) as string[])];
    setDone({ number: r.number, picks }); setStep('done');
    printSale(r.sale_id, settings, { tefMerchant }).catch(() => undefined);
    return r;
  };

  // ---------------- cartão (TEF)
  const payCard = async (type: 'debito' | 'credito') => {
    if (!settings?.tef_enabled) return;
    touch(); setStep('tef'); setMsg(null);
    const ref = `TOTEM-${Date.now().toString(36)}`;
    try {
      const r = await tef.pay(settings.tef_agent_url, { amount_cents: total, type, installments: 1, reference: ref });
      if (!r.approved || !r.nsu) { setMsg(r.message ?? 'Pagamento não aprovado. Tente de novo ou use outra forma.'); setStep('pay'); return; }
      setStep('saving');
      try {
        await saveSale(payload(cart), cpf, { method: type === 'debito' ? 'tef_debito' : 'tef_credito', amount_cents: total,
          tef: { nsu: r.nsu, auth: r.auth, brand: r.brand, installments: r.installments, receipt: r.receipt_customer } }, r.receipt_merchant ? [r.receipt_merchant] : []);
        await tef.confirm(settings.tef_agent_url, { nsu: r.nsu }).catch(() => undefined);
      } catch (e) {
        // a venda não gravou: devolve o cartão
        await tef.cancel(settings.tef_agent_url, { nsu: r.nsu, amount_cents: total, reference: ref }).catch(() => undefined);
        setMsg(`${(e as Error).message} O valor no cartão foi estornado.`); setStep('error');
      }
    } catch (e) { setMsg((e as Error).message); setStep('pay'); }
  };

  // ---------------- Pix
  const payPix = async () => {
    touch(); setStep('pix'); setMsg(null); setPix(null);
    try { setPix(await callTotem<PixInfo>({ action: 'pix_create', session_id: sessionId, items: payload(cart), cpf })); }
    catch (e) { setMsg((e as Error).message); setStep('pay'); }
  };
  const finishPix = useCallback(async (id: string, items: unknown[], doc: string, amount: number) => {
    setStep('saving');
    try { await saveSale(items, doc, { method: 'pix', amount_cents: amount, totem_pix_id: id }); }
    catch (e) { setMsg(`${(e as Error).message} O Pix está pago: chame um atendente com o comprovante do seu banco.`); setStep('error'); }
  }, [sessionId, settings, cart]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step !== 'pix' || !pix) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const r = await callTotem<{ status: string }>({ action: 'pix_status', id: pix.id });
        if (stop) return;
        if (r.status === 'pago') { stop = true; await finishPix(pix.id, payload(cart), cpf, pix.amount_cents); return; }
        if (r.status === 'expirado' || r.status === 'cancelado') { stop = true; setMsg('O tempo do Pix acabou. Escolha a forma de pagamento de novo.'); setStep('pay'); setPix(null); return; }
      } catch { /* tenta de novo */ }
      if (!stop) window.setTimeout(() => void tick(), 3000);
    };
    const t = window.setTimeout(() => void tick(), 3000);
    return () => { stop = true; window.clearTimeout(t); };
  }, [step, pix?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancelPix = async () => {
    if (!pix) { setStep('pay'); return; }
    try {
      const r = await callTotem<{ status: string }>({ action: 'pix_cancel', id: pix.id });
      if (r.status === 'pago') { await finishPix(pix.id, payload(cart), cpf, pix.amount_cents); return; }
    } catch { /* segue */ }
    setPix(null); setStep('pay');
  };

  // ---------------- Pix pago que não virou venda (totem reiniciou no meio): termina sozinho
  useEffect(() => {
    void (async () => {
      const { data } = await db().from('pdv_totem_pix').select('id, status, amount_cents, cart').eq('session_id', sessionId).in('status', ['aguardando', 'pago']).is('sale_id', null)
        .order('created_at', { ascending: false }).limit(3);
      for (const r of (data ?? []) as Array<{ id: string; status: string; amount_cents: number; cart: { items: unknown[]; cpf: string } }>) {
        let st = r.status;
        if (st === 'aguardando') st = (await callTotem<{ status: string }>({ action: 'pix_status', id: r.id }).catch(() => ({ status: 'x' }))).status;
        if (st === 'pago') { await finishPix(r.id, r.cart.items, r.cart.cpf, r.amount_cents); return; }
      }
    })();
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------- telas
  const header = (
    <header className="flex items-center gap-4 px-6 pt-5">
      <button type="button" aria-label="Menu da equipe (segure 2 segundos)" onPointerDown={() => { hold.current = window.setTimeout(() => setMenu(true), 2000); }}
        onPointerUp={() => window.clearTimeout(hold.current)} onPointerLeave={() => window.clearTimeout(hold.current)} onContextMenu={(e) => e.preventDefault()}>
        <img src="/site/logo.png" alt="AMAI Park" className="h-14 w-auto drop-shadow md:h-16" />
      </button>
      <p className="font-display text-2xl font-bold md:text-3xl">Compre aqui</p>
      {step === 'shop' && count > 0 && (
        <button type="button" onClick={() => { touch(); setStep('cpf'); }} className="ml-auto flex items-center gap-2 rounded-2xl bg-[#FFC700] px-5 py-3 text-lg font-bold text-[#0a2350] shadow-lg">
          <ShoppingCart className="h-6 w-6" />{count} · {brl(total)}
        </button>
      )}
    </header>
  );

  return (
    <Shell onTouch={touch}>
      {menu && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" onClick={() => setMenu(false)}>
          <div className="grid w-full max-w-sm gap-3 rounded-3xl bg-white p-6 text-[#0a2350]" onClick={(e) => e.stopPropagation()}>
            <p className="font-display text-xl font-bold">Equipe · {totem.name}</p>
            <button type="button" className="rounded-xl border px-4 py-3 font-semibold" onClick={() => location.reload()}>Recarregar</button>
            <button type="button" className="rounded-xl border px-4 py-3 font-semibold" onClick={onSwitch}>Trocar totem</button>
            <button type="button" className="rounded-xl border px-4 py-3 font-semibold" onClick={onExit}>{exitLabel}</button>
            <button type="button" className="rounded-xl bg-[#0057D6] px-4 py-3 font-semibold text-white" onClick={() => setMenu(false)}>Fechar</button>
          </div>
        </div>
      )}

      {step === 'idle' && (
        <button type="button" className="flex min-h-dvh w-full flex-col items-center justify-center gap-6 p-8 text-center" onClick={() => { touch(); setStep('shop'); }}>
          <img src="/site/logo.png" alt="AMAI Park" className="h-40 w-auto drop-shadow-xl md:h-52" />
          <p className="font-display text-5xl font-bold leading-tight md:text-6xl">Compre aqui<br /><span className="text-[#FFC700]">sem fila!</span></p>
          <div className="flex flex-wrap justify-center gap-3 text-lg">
            {tabs.map((t) => <span key={t.id} className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2"><t.icon className="h-5 w-5" />{t.label}</span>)}
          </div>
          <span className="mt-4 animate-pulse rounded-3xl bg-[#FFC700] px-10 py-6 text-3xl font-black text-[#0a2350] shadow-2xl">Toque para começar</span>
          <p className="text-lg opacity-80">Pague com cartão ou Pix</p>
        </button>
      )}

      {step === 'shop' && (
        <div className="flex min-h-dvh flex-col">
          {header}
          <nav className="flex gap-2 overflow-x-auto px-6 py-4">
            {tabs.map((t) => (
              <button key={t.id} type="button" onClick={() => { touch(); setTab(t.id); }}
                className={`flex shrink-0 items-center gap-2 rounded-2xl px-5 py-3 text-lg font-bold ${tab === t.id ? 'bg-white text-[#0a2350]' : 'bg-white/15'}`}>
                <t.icon className="h-6 w-6" />{t.label}
              </button>
            ))}
          </nav>
          <main className="flex-1 overflow-y-auto px-6 pb-36">
            {tab === 'day_use' && (
              <div className="mb-4 flex flex-wrap gap-2">
                {Array.from({ length: Math.min(7, (settings?.dayuse_days_ahead ?? 6) + 1) }, (_, i) => addDays(today, i)).map((d) => (
                  <button key={d} type="button" onClick={() => { touch(); setDay(d); }} className={`rounded-xl px-4 py-2 text-base font-bold capitalize ${day === d ? 'bg-[#FFC700] text-[#0a2350]' : 'bg-white/15'}`}>{dayLabel(d, today)}</button>
                ))}
              </div>
            )}
            {tab === 'recarga'
              ? <Recharge product={items.find((x) => x.p.kind === 'recarga')!} onAdd={(code, cents) => {
                touch();
                const it = items.find((x) => x.p.kind === 'recarga')!;
                setCart((c) => [...c.filter((l) => l.card_code !== code), { key: `r|${code}`, product: it.p, qty: 1, amount_cents: cents, card_code: code }]);
              }} />
              : (
                <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
                  {items.filter((x) => (tab.startsWith('k:') ? x.p.kind === 'produto' && x.src.id === tab.slice(2) : x.p.kind === tab)).map(({ p, src }) => {
                    const q = qtyOf(p);
                    return (
                      <div key={p.id} className={`flex flex-col rounded-3xl bg-white p-4 text-[#0a2350] shadow-lg ${q ? 'ring-4 ring-[#FFC700]' : ''}`}>
                        <button type="button" className="flex-1 text-left" onClick={() => add(p, src, 1)}>
                          <span className="mb-2 flex justify-center"><ProductThumb p={p} size={84} /></span>
                          <p className="text-lg font-bold leading-tight">{p.name}</p>
                          {p.category && <p className="text-sm opacity-60">{p.category}</p>}
                          <p className="mt-2 text-2xl font-black text-[#0057D6]">{brl(p.price_cents)}</p>
                          {p.kind === 'produto' && <p className="mt-1 text-xs font-semibold opacity-60">Retire no {src.name}</p>}
                        </button>
                        <div className="mt-3 flex items-center justify-between">
                          <button type="button" aria-label="Menos" disabled={!q} onClick={() => add(p, src, -1)} className="grid h-12 w-12 place-items-center rounded-full bg-[#0a2350]/10 disabled:opacity-30"><Minus className="h-6 w-6" /></button>
                          <span className="text-2xl font-black tabular-nums">{q}</span>
                          <button type="button" aria-label="Mais" onClick={() => add(p, src, 1)} className="grid h-12 w-12 place-items-center rounded-full bg-[#27B24A] text-white"><Plus className="h-6 w-6" /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
          </main>
          <footer className="fixed inset-x-0 bottom-0 flex items-center gap-4 bg-[#06122B]/95 px-6 py-4">
            <button type="button" onClick={reset} className="rounded-2xl border border-white/40 px-5 py-4 text-lg font-bold">Cancelar</button>
            <div className="ml-auto text-right"><p className="text-sm opacity-70">{count} item(ns)</p><p className="text-3xl font-black tabular-nums">{brl(total)}</p></div>
            <button type="button" disabled={!count} onClick={() => { touch(); setStep('cpf'); }} className="rounded-2xl bg-[#27B24A] px-8 py-4 text-2xl font-black disabled:opacity-40">Pagar</button>
          </footer>
        </div>
      )}

      {step === 'cpf' && (
        <div className="flex min-h-dvh flex-col">
          {header}
          <div className="grid flex-1 gap-6 px-6 py-6 md:grid-cols-2">
            <CartList cart={cart} total={total} onRemove={(k) => { touch(); setCart((c) => c.filter((l) => l.key !== k)); }} />
            <div className="flex flex-col items-center">
              <p className="font-display text-3xl font-bold">Digite seu CPF</p>
              <p className="mt-1 opacity-80">Fica registrado na sua compra.</p>
              <p className="mt-4 h-16 w-full max-w-sm rounded-2xl bg-white text-center text-4xl font-black leading-[4rem] tracking-wider text-[#0a2350]">{maskCpf(cpf) || <span className="opacity-30">000.000.000-00</span>}</p>
              {cpf.length === 11 && !cpfOk(cpf) && <p className="mt-2 rounded-xl bg-[#FF3B30] px-4 py-2 font-bold">CPF inválido. Confira os números.</p>}
              <Keypad onKey={(k) => { touch(); setCpf((c) => (k === 'del' ? c.slice(0, -1) : k === 'clr' ? '' : (c + k).slice(0, 11))); }} />
              <div className="mt-4 flex w-full max-w-sm gap-3">
                <button type="button" onClick={() => { touch(); setStep('shop'); }} className="flex-1 rounded-2xl border border-white/40 py-4 text-lg font-bold"><ArrowLeft className="mr-1 inline h-5 w-5" />Voltar</button>
                <button type="button" disabled={!cpfOk(cpf) || !count} onClick={() => { touch(); setMsg(null); setStep('pay'); }} className="flex-1 rounded-2xl bg-[#27B24A] py-4 text-xl font-black disabled:opacity-40">Continuar</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {step === 'pay' && (
        <div className="flex min-h-dvh flex-col">
          {header}
          <Center>
            <p className="font-display text-3xl font-bold">Como você quer pagar?</p>
            <p className="mt-2 text-5xl font-black tabular-nums text-[#FFC700]">{brl(total)}</p>
            {msg && <p className="mt-4 max-w-xl rounded-2xl bg-[#FF3B30] px-5 py-3 text-lg font-bold">{msg}</p>}
            <div className="mt-8 grid w-full max-w-2xl gap-4 sm:grid-cols-3">
              {settings?.tef_enabled && <PayBtn icon={CreditCard} label="Débito" onClick={() => void payCard('debito')} />}
              {settings?.tef_enabled && <PayBtn icon={CreditCard} label="Crédito" onClick={() => void payCard('credito')} />}
              <PayBtn icon={QrCode} label="Pix" onClick={() => void payPix()} />
            </div>
            <button type="button" onClick={() => { touch(); setStep('cpf'); }} className="mt-8 rounded-2xl border border-white/40 px-6 py-3 text-lg font-bold"><ArrowLeft className="mr-1 inline h-5 w-5" />Voltar</button>
          </Center>
        </div>
      )}

      {step === 'tef' && <Shell2 title="Siga as instruções na maquininha" text={`Insira ou aproxime o cartão e digite a senha. Valor: ${brl(total)}`} spin />}
      {step === 'saving' && <Shell2 title="Pagamento aprovado!" text="Imprimindo seu comprovante…" spin />}

      {step === 'pix' && (
        <div className="flex min-h-dvh flex-col">
          {header}
          <Center>
            <p className="font-display text-3xl font-bold">Pague com Pix</p>
            <p className="mt-1 text-lg opacity-80">Abra o app do seu banco, escolha Pix → Ler QR Code</p>
            <p className="mt-2 text-4xl font-black tabular-nums text-[#FFC700]">{brl(total)}</p>
            <div className="mt-5 grid h-72 w-72 place-items-center rounded-3xl bg-white p-4 md:h-80 md:w-80">
              {pix?.image ? <img src={`data:image/png;base64,${pix.image}`} alt="QR Code do Pix" className="h-full w-full" /> : <Loader2 className="h-12 w-12 animate-spin text-[#0057D6]" />}
            </div>
            {pix && <Countdown until={pix.expires_at} />}
            <p className="mt-3 flex items-center gap-2 text-lg"><Loader2 className="h-5 w-5 animate-spin" />Esperando o pagamento…</p>
            <button type="button" onClick={() => void cancelPix()} className="mt-6 rounded-2xl border border-white/40 px-6 py-3 text-lg font-bold"><X className="mr-1 inline h-5 w-5" />Cancelar</button>
          </Center>
        </div>
      )}

      {step === 'done' && done && (
        <button type="button" className="flex min-h-dvh w-full flex-col items-center justify-center gap-5 p-8 text-center" onClick={reset}>
          <span className="grid h-28 w-28 place-items-center rounded-full bg-[#27B24A]"><Check className="h-16 w-16" /></span>
          <p className="font-display text-5xl font-bold">Obrigado!</p>
          <p className="text-2xl">Pedido nº <b>{done.number}</b> — retire o comprovante abaixo.</p>
          {done.picks.map((k) => <p key={k} className="rounded-2xl bg-[#FFC700] px-6 py-3 text-2xl font-black text-[#0a2350]">Retire sua comida no {k.toUpperCase()}</p>)}
          {cart.some((l) => l.product.kind === 'day_use') && <p className="text-xl opacity-90">Use o QR do ingresso na catraca, no dia marcado.</p>}
          <p className="mt-4 opacity-70">Toque para voltar ao início</p>
        </button>
      )}

      {step === 'error' && (
        <div className="flex min-h-dvh flex-col">
          {header}
          <Center>
            <p className="font-display text-3xl font-bold">Não deu certo</p>
            <p className="mt-3 max-w-xl rounded-2xl bg-[#FF3B30] px-5 py-4 text-xl font-bold">{msg}</p>
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={() => { touch(); setStep('pay'); }} className="rounded-2xl bg-white px-6 py-3 text-lg font-bold text-[#0a2350]">Tentar de novo</button>
              <button type="button" onClick={reset} className="rounded-2xl border border-white/40 px-6 py-3 text-lg font-bold">Começar de novo</button>
            </div>
          </Center>
        </div>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------------ peças
function Shell({ children, onTouch }: { children: ReactNode; onTouch?: () => void }) {
  return (
    <div onPointerDown={onTouch} className="min-h-dvh select-none bg-gradient-to-b from-[#0057D6] to-[#0a2350] text-white [touch-action:manipulation]">
      {children}
    </div>
  );
}
function Center({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center" style={{ minHeight: 'calc(100dvh - 100px)' }}>{children}</div>;
}
function Shell2({ title, text, spin }: { title: string; text: string; spin?: boolean }) {
  return <Center><img src="/site/logo.png" alt="" className="h-24 w-auto" />{spin && <Loader2 className="mt-6 h-16 w-16 animate-spin" />}
    <p className="mt-6 font-display text-4xl font-bold">{title}</p><p className="mt-3 max-w-xl text-2xl opacity-90">{text}</p></Center>;
}
function PayBtn({ icon: Icon, label, onClick }: { icon: typeof CreditCard; label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex flex-col items-center gap-3 rounded-3xl bg-white px-6 py-8 text-2xl font-black text-[#0a2350] shadow-xl active:scale-95"><Icon className="h-14 w-14 text-[#0057D6]" />{label}</button>;
}
function Keypad({ onKey }: { onKey: (k: string) => void }) {
  return (
    <div className="mt-5 grid w-full max-w-sm grid-cols-3 gap-3">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clr', '0', 'del'].map((k) => (
        <button key={k} type="button" onClick={() => onKey(k)} className="h-16 rounded-2xl bg-white text-3xl font-black text-[#0a2350] active:scale-95">
          {k === 'del' ? <Delete className="mx-auto h-8 w-8" /> : k === 'clr' ? <span className="text-lg">Limpar</span> : k}
        </button>
      ))}
    </div>
  );
}
function CartList({ cart, total, onRemove }: { cart: Line[]; total: number; onRemove: (key: string) => void }) {
  const today = todayAcre();
  return (
    <div className="rounded-3xl bg-white p-5 text-[#0a2350]">
      <p className="font-display text-2xl font-bold">Seu pedido</p>
      <ul className="mt-3 divide-y">
        {cart.map((l) => (
          <li key={l.key} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold">{l.qty}x {l.product.name}</p>
              <p className="text-sm opacity-60">
                {l.visit_date && l.product.kind === 'day_use' ? `Para ${dayLabel(l.visit_date, today)} (${fmtD(l.visit_date)})` : ''}
                {l.card_code ? `Cartão ••••${l.card_code.slice(-4)}` : ''}{l.pickup ? `Retire no ${l.pickup}` : ''}
              </p>
            </div>
            <p className="text-lg font-black tabular-nums">{brl(l.amount_cents ?? l.product.price_cents * l.qty)}</p>
            <button type="button" aria-label="Tirar" onClick={() => onRemove(l.key)} className="grid h-11 w-11 place-items-center rounded-full bg-[#FF3B30]/10 text-[#FF3B30]"><Trash2 className="h-5 w-5" /></button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-between border-t pt-3 text-2xl font-black"><span>Total</span><span className="tabular-nums">{brl(total)}</span></div>
    </div>
  );
}
function Recharge({ product, onAdd }: { product: { p: Product } | undefined; onAdd: (code: string, cents: number) => void }) {
  const [code, setCode] = useState('');
  const [buf, setBuf] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = window.setInterval(() => { if (!code && document.activeElement !== ref.current) ref.current?.focus(); }, 800); return () => window.clearInterval(t); }, [code]);
  if (!product) return null;
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center rounded-3xl bg-white p-8 text-center text-[#0a2350]">
      <Nfc className="h-16 w-16 text-[#0057D6]" />
      {!code ? (
        <>
          <p className="mt-3 font-display text-3xl font-bold">Passe o cartão do parque no leitor</p>
          <p className="mt-1 opacity-70">Ao lado da tela.</p>
          <input ref={ref} aria-label="Código do cartão" className="absolute h-px w-px opacity-0" value={buf} autoFocus
            onChange={(e) => setBuf(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { const c = cardCode(buf); setBuf(''); if (c.length === 10) setCode(c); } }} />
        </>
      ) : (
        <>
          <p className="mt-3 text-xl font-bold">Cartão ••••{code.slice(-4)}</p>
          <p className="mt-1 font-display text-3xl font-bold">Quanto quer colocar?</p>
          <div className="mt-5 grid w-full grid-cols-2 gap-3">
            {RECHARGE_VALUES.map((v) => <button key={v} type="button" onClick={() => { onAdd(code, v); setCode(''); }} className="rounded-2xl bg-[#27B24A] py-5 text-2xl font-black text-white active:scale-95">{brl(v)}</button>)}
          </div>
          <button type="button" onClick={() => setCode('')} className="mt-4 font-semibold text-[#0057D6]">Outro cartão</button>
        </>
      )}
    </div>
  );
}
function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  return <p className="mt-3 text-lg">O QR vale por mais <b className="tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</b></p>;
}
