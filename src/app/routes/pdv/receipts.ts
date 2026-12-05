// PDV — comprovantes para impressora térmica (Elgin i9, bobina 80 mm; 58 mm opcional por computador).
// Monta o HTML e imprime num iframe escondido com @page do tamanho da bobina e margem zero (sem o cabeçalho
// "about:blank"/data do navegador). Cada ingresso/ticket sai numa "página" própria: com o corte por página ligado no driver
// da Elgin, cada um sai destacado. Toda impressão é registrada (pdv_print_mark); a partir da segunda sai "2ª VIA".
import qrcode from 'qrcode-generator';
import { getSupabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { brl, db, fmtD, METHOD_LABEL, rpc, tefToken, type PayMethod, type Settings } from './pdvApi';
import { htmlToEscPos, printAgent } from './escpos';

const PAPER_KEY = 'megacrm_pdv_paper';
const AUTO_KEY = 'megacrm_pdv_autoprint';
const MODE_KEY = 'megacrm_pdv_printmode';
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ok */ } },
};
export const printPrefs = {
  paper: (): 80 | 58 => (ls.get(PAPER_KEY) === '58' ? 58 : 80),
  setPaper: (v: 80 | 58) => ls.set(PAPER_KEY, String(v)),
  auto: () => ls.get(AUTO_KEY) !== '0',
  setAuto: (v: boolean) => ls.set(AUTO_KEY, v ? '1' : '0'),
  // 'agente' = direto na térmica pelo agente do caixa (ESC/POS); 'navegador' = janela/kiosk-printing do Chrome. É DESTE computador,
  // não do usuário: quem entrar no CRM neste caixa imprime na impressora dele.
  mode: (): 'agente' | 'navegador' => (ls.get(MODE_KEY) === 'agente' ? 'agente' : 'navegador'),
  setMode: (v: 'agente' | 'navegador') => ls.set(MODE_KEY, v),
};

// textos padrão (o banco já nasce com eles; aqui só para org sem configuração) — revisar com o jurídico
// textos dos comprovantes (04/12/2026, enviados pelo Gabriel — sujeitos à validação jurídica)
export const DEFAULT_TERMS = {
  sale: 'Documento não fiscal. Confira os produtos e valores. Guarde este comprovante. Trocas e cancelamentos conforme legislação vigente.',
  dayuse: 'Válido somente na data indicada e para uma entrada. QR Code de uso único. Respeite as normas de segurança e o Regimento Interno. Atrações sujeitas à suspensão por razões técnicas, climáticas ou de segurança.',
  parking: 'Válido para uma única saída. Respeite a sinalização. Mantenha o veículo trancado. Comunique imediatamente qualquer ocorrência à administração.',
  card: 'Cartão de consumo ao portador. Confira o saldo. Em caso de perda ou furto, solicite imediatamente o bloqueio. Restituição de saldo conforme Regimento Interno e legislação vigente.',
  food: 'Válida para uma única retirada. Confira os produtos no recebimento. Informe alergias ou restrições alimentares antes do preparo.',
};
/** rodapé padrão de todo comprovante do cliente */
export const TERMS_FOOTER = ['Regimento Interno: www.amaipark.com', 'Guarde este comprovante.'];

interface Header { name: string; legal_name: string; cnpj: string; address: string; city: string; phone: string; operators: Record<string, string> }
let headerCache: Header | null = null;
async function header(): Promise<Header> {
  const fb: Header = { name: 'AMAI PARK', legal_name: 'AMAI PARK', cnpj: '', address: '', city: '', phone: '', operators: {} };
  if (!headerCache) headerCache = (await rpc<Header | null>('pdv_receipt_header', {}).catch(() => null)) ?? fb;
  if (!headerCache.operators) headerCache = { ...headerCache, operators: {} };
  return headerCache!;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const cnpjFmt = (c: string) => (c.length === 14 ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : c);
const phoneFmt = (p: string) => (p.length >= 10 ? p.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : p);
const dt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Rio_Branco', hour: '2-digit', minute: '2-digit' });
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
const auth = (id: string) => id.replace(/-/g, '').slice(0, 16).toUpperCase().replace(/(.{4})/g, '$1 ').trim();
const qr = (code: string) => { const q = qrcode(0, 'M'); q.addData(code); q.make(); return `<span data-qr="${esc(code)}">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</span>`; };
const maskCard = (c: string) => `${'•'.repeat(Math.max(c.length - 4, 0))}${c.slice(-4)}`;

function css(paper: 80 | 58) {
  const w = paper === 80 ? 72 : 48;
  return `@page{size:${paper}mm auto;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;padding:0;background:#fff;color:#000}
body{width:${paper}mm;font:600 ${paper === 80 ? 16 : 13}px/1.3 Arial,Helvetica,sans-serif;-webkit-font-smoothing:none;text-rendering:geometricPrecision}
.pg{width:${w}mm;margin:0 auto;padding:3mm 0 6mm}
.pg+.pg{break-before:page;page-break-before:always}
.c{text-align:center}.r{text-align:right}.b{font-weight:800}.s{font-size:.9em}.xs{font-size:.8em;line-height:1.3}
.big{font-size:1.45em;font-weight:800}.huge{font-size:1.8em;font-weight:900;letter-spacing:.5px}
.hr{border-top:2px dashed #000;margin:2mm 0}.hr2{border-top:2px solid #000;margin:2mm 0}
.inv{background:#000;color:#fff;font-weight:800;text-align:center;padding:1.2mm 0;letter-spacing:.6px}
.box{border:2px solid #000;padding:1.6mm;text-align:center;margin:2mm 0}
.row{display:flex;justify-content:space-between;gap:2mm}.row>span:first-child{flex:1;min-width:0}
table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:.4mm 0}
.qr{width:${paper === 80 ? 46 : 36}mm;height:${paper === 80 ? 46 : 36}mm;margin:2mm auto}.qr svg,.qr [data-qr]{display:block;width:100%;height:100%}
.mono{font-family:'Courier New',monospace;font-weight:700;white-space:pre-wrap;font-size:${paper === 80 ? 13 : 10.5}px;line-height:1.2}
.sig{margin-top:9mm;border-top:2px solid #000;text-align:center;font-size:.8em;padding-top:.8mm}
.logo{display:block;margin:0 auto 1mm;max-width:23mm;max-height:16mm}
.qrbig{width:${paper === 80 ? 62 : 44}mm;height:${paper === 80 ? 62 : 44}mm;margin:2mm auto}.qrbig svg,.qrbig [data-qr]{display:block;width:100%;height:100%}`;
}

// cabeçalho enxuto (04/12/2026): logo pequena em preto e branco feita para a térmica + 2 linhas em letra pequena
function head(h: Header) {
  const l1 = [h.legal_name || h.name, h.cnpj ? `CNPJ ${cnpjFmt(h.cnpj)}` : ''].filter(Boolean).join(' · ');
  const l3 = [h.city, h.phone ? `Tel. ${phoneFmt(h.phone)}` : ''].filter(Boolean).join(' · ');
  return `<img class="logo" src="${location.origin}/pdv/logo-termica.png" alt="" onerror="this.remove()">
<div class="c xs b">${esc(l1)}</div>${h.address ? `<div class="c xs">${esc(h.address)}</div>` : ''}${l3 ? `<div class="c xs">${esc(l3)}</div>` : ''}`;
}
const via = (n: number, who: string) => (n > 0 ? `<div class="inv" style="margin-top:2mm">2ª VIA — REIMPRESSÃO ${n + 1}</div><div class="c xs">Reimpresso em ${esc(dt(new Date().toISOString()))} por ${esc(who)}</div>` : '');
const terms = (t: string | null | undefined, d: string) => `<div class="xs" style="margin-top:2mm;text-align:justify">${esc(t || d)}</div><div style="margin-top:1mm">${TERMS_FOOTER.map((l) => `<div class="c xs">${esc(l)}</div>`).join('')}</div>`;

/** @page com nome por comprovante, do tamanho medido (mm). Exportado para teste. */
export function fitPages(doc: Document, paper: 80 | 58): string {
  const pgs = Array.from(doc.querySelectorAll<HTMLElement>('.pg'));
  return pgs.map((el, i) => {
    const mm = Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 2;
    return mm > 10 ? `@page p${i}{size:${paper}mm ${mm}mm;margin:0}\n.pg:nth-of-type(${i + 1}){page:p${i}}` : '';
  }).filter(Boolean).join('\n');
}

async function printHtml(pages: string[], paper: 80 | 58) {
  if (printPrefs.mode() === 'agente') {
    try { await printAgent.print(tefToken.get(), await htmlToEscPos(pages, paper)); return; }
    catch (e) { toast.error('Impressora do caixa', { description: `${e instanceof Error ? e.message : String(e)} Abrindo a impressão pelo navegador.` }); }
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>.</title><style>${css(paper)}</style></head><body>${pages.map((p) => `<div class="pg">${p}</div>`).join('')}</body></html>`;
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  Object.assign(f.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
  document.body.appendChild(f);
  const doc = f.contentDocument!;
  doc.open(); doc.write(html); doc.close();
  // espera a logo (ou 1,5 s) para não sair sem ela
  await new Promise<void>((res) => {
    const img = doc.querySelector('img');
    if (!img || img.complete) return res();
    img.addEventListener('load', () => res()); img.addEventListener('error', () => res()); setTimeout(res, 1500);
  });
  // cada comprovante com a ALTURA dele (página nomeada): sem isso o navegador usa o papel do driver (ex.: 80 × 297 mm) e sai papel em branco
  const named = fitPages(doc, paper);
  if (named) { const st = doc.createElement('style'); st.textContent = named; doc.head.appendChild(st); }
  // um comprovante só (fechamento, sangria…): a página padrão também ganha a altura dele. Sem isso, navegador/driver que não usa a
  // página nomeada cortava o relatório comprido em vários pedaços ("imprimiu 5 vias", 05/12/2026).
  const pgs = doc.querySelectorAll<HTMLElement>('.pg');
  if (pgs.length === 1) {
    const mm = Math.ceil((pgs[0].getBoundingClientRect().height * 25.4) / 96) + 2;
    const st = doc.createElement('style'); st.textContent = `@page{size:${paper}mm ${mm}mm;margin:0}`; doc.head.appendChild(st);
  }
  f.contentWindow!.focus();
  f.contentWindow!.print();
  setTimeout(() => f.remove(), 60_000);
}

// ------------------------------------------------------------------ venda (comprovante + ingressos + recarga + vias TEF)
interface SaleRow { id: string; number: number; point_id: string; session_id: string; status: string; subtotal_cents: number; discount_cents: number; total_cents: number;
  customer_name: string | null; customer_doc: string | null; created_by: string; created_at: string; canceled_at: string | null; cancel_reason: string | null; canceled_by: string | null }
export interface PrintExtras { tefMerchant?: string[] }

export async function printSale(saleId: string, settings: Settings | null, opts: PrintExtras = {}) {
  const sb = db();
  const [s, it, pay, tk, cm, h, n] = await Promise.all([
    sb.from('pdv_sales').select('*').eq('id', saleId).single(),
    sb.from('pdv_sale_items').select('description, qty, unit_cents, total_cents, kind, visit_date, card_id, weight_g, pickup_point_id').eq('sale_id', saleId),
    sb.from('pdv_payments').select('method, amount_cents, received_cents, change_cents, tef_nsu, tef_auth, tef_brand, tef_installments, tef_receipt, card_id').eq('sale_id', saleId),
    sb.from('pdv_tickets').select('code, kind, visit_date, status').eq('sale_id', saleId).order('created_at'),
    sb.from('pdv_card_moves').select('kind, amount_cents, balance_after, card_id').eq('sale_id', saleId).order('created_at'),
    header(),
    rpc<number>('pdv_print_mark', { p_kind: 'venda', p_sale: saleId, p_session: null }).catch(() => 0),
  ]);
  if (s.error || !s.data) throw new Error('Venda não encontrada para imprimir.');
  const sale = s.data as SaleRow;
  const pickIds = [...new Set(((it.data ?? []) as Array<{ pickup_point_id: string | null }>).map((x) => x.pickup_point_id).filter(Boolean) as string[])];
  const [pt, cards, picks] = await Promise.all([
    sb.from('pdv_points').select('name').eq('id', sale.point_id).single(),
    sb.from('pdv_cards').select('id, code').in('id', [...new Set(((cm.data ?? []) as Array<{ card_id: string }>).map((x) => x.card_id))].concat(['00000000-0000-0000-0000-000000000000'])),
    pickIds.length ? sb.from('pdv_points').select('id, name').in('id', pickIds) : Promise.resolve({ data: [] }),
  ]);
  const pickName = new Map(((picks.data ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x.name]));
  const cardCode = new Map(((cards.data ?? []) as Array<{ id: string; code: string }>).map((c) => [c.id, c.code]));
  const pointName = (pt.data as { name: string } | null)?.name ?? '';
  const op = h.operators[sale.created_by] ?? '—';
  const me = h.operators[(await getSupabase().auth.getUser()).data.user?.id ?? ''] ?? op;
  const items = (it.data ?? []) as Array<{ description: string; qty: number; unit_cents: number; total_cents: number; kind: string; visit_date: string | null; weight_g: number | null; pickup_point_id: string | null }>;
  const pays = (pay.data ?? []) as Array<{ method: PayMethod; amount_cents: number; received_cents: number | null; change_cents: number; tef_nsu: string | null; tef_auth: string | null; tef_brand: string | null; tef_installments: number | null; tef_receipt: string | null }>;
  const tickets = (tk.data ?? []) as Array<{ code: string; kind: 'day_use' | 'estacionamento'; visit_date: string; status: string }>;
  const moves = (cm.data ?? []) as Array<{ kind: string; amount_cents: number; balance_after: number; card_id: string }>;
  const paper = printPrefs.paper();
  const canceled = sale.status === 'cancelada';
  const pages: string[] = [];

  // 1) comprovante da venda
  const change = pays.reduce((a, p) => a + p.change_cents, 0);
  pages.push(`${head(h)}
<div class="hr2"></div><div class="inv">${canceled ? 'VENDA CANCELADA' : 'COMPROVANTE DE VENDA'}</div><div class="c b s" style="margin-top:1mm">DOCUMENTO SEM VALOR FISCAL</div><div class="hr"></div>
<div class="row"><span>Venda nº <b>${sale.number}</b></span><span>${esc(dt(sale.created_at))}</span></div>
<div class="row s"><span>Ponto: ${esc(pointName)}</span><span>Operador: ${esc(op)}</span></div>
${sale.customer_name ? `<div class="s">Cliente: ${esc(sale.customer_name)}${sale.customer_doc ? ` · Doc. ***${esc(sale.customer_doc.slice(-4))}` : ''}</div>` : ''}
<div class="hr"></div>
<table><tbody>${items.map((i) => `<tr><td colspan="2" class="b">${esc(i.description.replace(/cartão ([A-Z0-9]{6})([A-Z0-9]{4})\b/, (_m, _a, b) => `cartão ••••••${b}`))}${i.visit_date ? `<div class="xs">Para ${esc(fmtD(i.visit_date))}</div>` : ''}${i.pickup_point_id ? `<div class="xs">RETIRE NO ${esc((pickName.get(i.pickup_point_id) ?? '').toUpperCase())}</div>` : ''}</td></tr>
<tr><td class="s">${i.weight_g ? `${(i.weight_g / 1000).toFixed(3).replace('.', ',')} kg x ${brl(i.unit_cents)}/kg` : `${i.qty} x ${brl(i.unit_cents)}`}</td><td class="r b">${brl(i.total_cents)}</td></tr>`).join('')}</tbody></table>
<div class="hr"></div>
<div class="row"><span>Subtotal</span><span>${brl(sale.subtotal_cents)}</span></div>
${sale.discount_cents ? `<div class="row"><span>Desconto</span><span>- ${brl(sale.discount_cents)}</span></div>` : ''}
<div class="row big"><span>TOTAL</span><span>${brl(sale.total_cents)}</span></div>
<div class="hr"></div><div class="b s">FORMA DE PAGAMENTO</div>
${pays.map((p) => `<div class="row"><span>${esc(METHOD_LABEL[p.method] ?? p.method)}${p.tef_brand ? ` · ${esc(p.tef_brand)}` : ''}${p.tef_installments && p.tef_installments > 1 ? ` · ${p.tef_installments}x` : ''}</span><span>${brl(p.amount_cents)}</span></div>
${p.method === 'dinheiro' && p.received_cents ? `<div class="row s"><span>  Recebido</span><span>${brl(p.received_cents)}</span></div>` : ''}
${p.tef_nsu ? `<div class="xs">  NSU ${esc(p.tef_nsu)}${p.tef_auth ? ` · Aut. ${esc(p.tef_auth)}` : ''}</div>` : ''}`).join('')}
${change ? `<div class="row b"><span>TROCO</span><span>${brl(change)}</span></div>` : ''}
${moves.length ? `<div class="hr"></div><div class="b s">CARTÃO DO PARQUE</div>${moves.map((m) => `<div class="row s"><span>${esc(maskCard(cardCode.get(m.card_id) ?? ''))} · ${m.kind === 'carga' ? 'recarga' : m.kind === 'consumo' ? 'consumo' : m.kind.replace('_', ' ')}</span><span>${brl(Math.abs(m.amount_cents))}</span></div><div class="row s"><span>  Saldo após</span><span>${brl(m.balance_after)}</span></div>`).join('')}` : ''}
${tickets.length ? `<div class="hr"></div><div class="s">${tickets.length} ingresso(s)/ticket(s) com QR impresso(s) a seguir.</div>` : ''}
${canceled ? `<div class="box"><div class="b">CANCELADA EM ${esc(dt(sale.canceled_at!))}</div><div class="s">Motivo: ${esc(sale.cancel_reason)}</div><div class="s">Por: ${esc(h.operators[sale.canceled_by ?? ''] ?? '—')}</div></div>` : ''}
<div class="hr"></div>
<div class="c xs">Código de autenticação</div><div class="c b">${esc(auth(sale.id))}</div>
${terms(settings?.terms_sale, DEFAULT_TERMS.sale)}
${settings?.receipt_footer ? `<div class="c s" style="margin-top:2mm">${esc(settings.receipt_footer)}</div>` : ''}
${via(n, me)}`);

  // 1b) comanda de retirada por quiosque (compra do totem): o cliente leva ao balcão
  if (!canceled) for (const pid of pickIds) {
    const its = items.filter((i) => i.pickup_point_id === pid);
    const nm = (pickName.get(pid) ?? '').toUpperCase();
    pages.push(`${head(h)}
<div class="hr2"></div><div class="inv">RETIRE NO ${esc(nm)}</div>
<div class="box"><div class="s">PEDIDO</div><div class="huge">Nº ${sale.number}</div><div class="s b">${esc(dt(sale.created_at))}</div></div>
${its.map((i) => `<div class="row big"><span>${i.qty}x ${esc(i.description)}</span><span></span></div>`).join('')}
<div class="hr"></div>
<div class="c b">Apresente este papel no balcão do ${esc(nm)}.</div>
<div class="c xs" style="margin-top:1mm">Pago no ${esc(pointName)} · Aut. ${esc(auth(sale.id))}</div>
${terms(settings?.terms_food, DEFAULT_TERMS.food)}${via(n, me)}`);
  }

  // 2) cada ingresso / ticket numa página
  if (!canceled) for (const [i, t] of tickets.entries()) {
    const day = t.kind === 'day_use';
    pages.push(`${head(h)}
<div class="inv">${day ? 'INGRESSO DAY USE' : 'TICKET DE ESTACIONAMENTO'}</div>
<div class="c b" style="margin-top:1mm">VÁLIDO SÓ EM ${esc(fmtD(t.visit_date))} · ${esc(weekday(t.visit_date)).toUpperCase()}</div>
<div class="qrbig">${qr(t.code)}</div>
<div class="c b">${esc(t.code.replace(/(\d{5})(?=\d)/g, '$1 '))}</div>
<div class="c xs b">USO ÚNICO · ${day ? 'UMA ENTRADA' : 'UMA LIBERAÇÃO'}</div>
<div class="hr"></div>
<div class="row xs"><span>${day ? 'Ingresso' : 'Ticket'} ${i + 1} de ${tickets.length} · Venda nº ${sale.number}</span><span>${esc(dt(sale.created_at))}</span></div>
<div class="row xs"><span>${esc(pointName)} · ${esc(op)}</span></div>
${terms(day ? settings?.terms_dayuse : settings?.terms_parking, day ? DEFAULT_TERMS.dayuse : DEFAULT_TERMS.parking)}
<div class="c xs" style="margin-top:2mm">Aut. ${esc(auth(sale.id))}</div>${via(n, me)}`);
  }

  // 3) comprovante de recarga (o cliente guarda para bloquear o saldo se perder o cartão)
  for (const m of canceled ? [] : moves.filter((x) => x.kind === 'carga')) {
    pages.push(`${head(h)}
<div class="hr2"></div><div class="inv">COMPROVANTE DE RECARGA</div><div class="c b s" style="margin-top:1mm">DOCUMENTO SEM VALOR FISCAL</div>
<div class="box"><div class="s">CARTÃO DO PARQUE</div><div class="big">${esc(maskCard(cardCode.get(m.card_id) ?? ''))}</div></div>
<div class="row"><span>Valor da recarga</span><span class="b">${brl(m.amount_cents)}</span></div>
<div class="row big"><span>SALDO</span><span>${brl(m.balance_after)}</span></div>
<div class="hr"></div>
<div class="row s"><span>Venda nº ${sale.number}</span><span>${esc(dt(sale.created_at))}</span></div>
<div class="row s"><span>${esc(pointName)} · ${esc(op)}</span></div>
${terms(settings?.terms_card, DEFAULT_TERMS.card)}
<div class="c xs" style="margin-top:2mm">Aut. ${esc(auth(sale.id))}</div>${via(n, me)}`);
  }

  // 4) vias do TEF (texto da adquirente, como veio do pinpad)
  for (const p of pays.filter((x) => x.tef_receipt)) pages.push(`<div class="c b s">VIA DO CLIENTE — TEF</div><div class="hr"></div><div class="mono">${esc(p.tef_receipt)}</div>`);
  if (n === 0) for (const r of opts.tefMerchant ?? []) if (r) pages.push(`<div class="c b s">VIA DO ESTABELECIMENTO — TEF</div><div class="hr"></div><div class="mono">${esc(r)}</div><div class="sig">Assinatura do cliente (se exigida)</div>`);

  await printHtml(pages, paper);
}

// ------------------------------------------------------------------ fechamento de caixa (05/12/2026, refeito a pedido do Gabriel)
// UM relatório só, para conferir o caixa: dinheiro (esperado × contado), o que entrou por forma de pagamento, cancelamentos,
// descontos, recargas, ingressos e movimentos da gaveta. Sem "total vendido" em destaque (o operador não precisa saber quanto vendeu).
export interface ClosingReport {
  point: string; status: string; opened_at: string; closed_at: string | null; opened_by: string; closed_by: string | null; notes: string | null; force_closed: boolean;
  opening_cents: number; cash_sales_cents: number; suprimento_cents: number; sangria_cents: number; devolucao_cents: number; expected_cents: number; counted_cents: number | null;
  by_method: Array<[string, number]>; sales: number; canceled: { n: number; cents: number; numbers: number[] }; discounts: { n: number; cents: number };
  recargas_cents: number; day_use: number; parking: number;
  moves: Array<{ kind: string; amount_cents: number; reason: string; created_at: string }>;
}
export async function closingReport(sessionId: string): Promise<ClosingReport> {
  const sb = db();
  const [ss, mv, vs] = await Promise.all([
    sb.from('pdv_sessions').select('*').eq('id', sessionId).single(),
    sb.from('pdv_cash_moves').select('kind, amount_cents, reason, created_at').eq('session_id', sessionId).order('created_at'),
    sb.from('pdv_sales').select('id, number, status, total_cents, discount_cents').eq('session_id', sessionId).limit(5000),
  ]);
  const s = ss.data as { point_id: string; opened_by: string; opened_at: string; closed_by: string | null; closed_at: string | null; opening_cents: number; force_closed?: boolean;
    expected_cents: number | null; counted_cents: number | null; notes: string | null; summary: Record<string, unknown> | null; status: string } | null;
  if (!s) throw new Error('Caixa não encontrado.');
  const sum = (s.summary ?? await rpc<Record<string, unknown>>('pdv_session_summary', { p_session: sessionId })) as { by_method: Record<string, number>; sales: number;
    cash_sales_cents: number; suprimento_cents: number; sangria_cents: number; devolucao_cents?: number; expected_cash_cents: number };
  const sales = (vs.data ?? []) as Array<{ id: string; number: number; status: string; total_cents: number; discount_cents: number }>;
  const ok = sales.filter((x) => x.status === 'concluida'); const canc = sales.filter((x) => x.status === 'cancelada');
  let items: Array<{ kind: string; qty: number; total_cents: number }> = [];
  for (let i = 0; i < ok.length; i += 300) {
    const r = await sb.from('pdv_sale_items').select('kind, qty, total_cents').in('sale_id', ok.slice(i, i + 300).map((x) => x.id));
    items = items.concat((r.data ?? []) as typeof items);
  }
  const pt = await sb.from('pdv_points').select('name').eq('id', s.point_id).single();
  const order = ['dinheiro', 'pix', 'maquininha_debito', 'maquininha_credito', 'tef_debito', 'tef_credito', 'cartao_parque'];
  return {
    point: (pt.data as { name: string } | null)?.name ?? '', status: s.status, opened_at: s.opened_at, closed_at: s.closed_at, opened_by: s.opened_by, closed_by: s.closed_by,
    notes: s.notes, force_closed: !!s.force_closed, opening_cents: s.opening_cents, cash_sales_cents: sum.cash_sales_cents ?? 0, suprimento_cents: sum.suprimento_cents ?? 0,
    sangria_cents: sum.sangria_cents ?? 0, devolucao_cents: sum.devolucao_cents ?? 0, expected_cents: s.expected_cents ?? sum.expected_cash_cents, counted_cents: s.counted_cents,
    by_method: Object.entries(sum.by_method ?? {}).sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0])),
    sales: ok.length, canceled: { n: canc.length, cents: canc.reduce((a, x) => a + x.total_cents, 0), numbers: canc.map((x) => x.number) },
    discounts: { n: ok.filter((x) => x.discount_cents > 0).length, cents: ok.reduce((a, x) => a + (x.discount_cents ?? 0), 0) },
    recargas_cents: items.filter((x) => x.kind === 'recarga').reduce((a, x) => a + x.total_cents, 0),
    day_use: items.filter((x) => x.kind === 'day_use').reduce((a, x) => a + x.qty, 0), parking: items.filter((x) => x.kind === 'estacionamento').reduce((a, x) => a + x.qty, 0),
    moves: (mv.data ?? []) as ClosingReport['moves'],
  };
}
const MOVE_LABEL: Record<string, string> = { sangria: 'Sangria', suprimento: 'Suprimento', devolucao: 'Devolução de saldo' };
export async function printClosing(sessionId: string) {
  const [c, h, n] = await Promise.all([closingReport(sessionId), header(),
    rpc<number>('pdv_print_mark', { p_kind: 'fechamento', p_sale: null, p_session: sessionId }).catch(() => 0)]);
  const diff = c.counted_cents != null ? c.counted_cents - c.expected_cents : null;
  const line = (l: string, v: string, cls = 's') => `<div class="row ${cls}"><span>${esc(l)}</span><span>${esc(v)}</span></div>`;
  const page = `${head(h)}
<div class="hr2"></div><div class="inv">${c.status === 'fechado' ? 'FECHAMENTO DE CAIXA' : 'PARCIAL DO CAIXA (ABERTO)'}</div>
<div class="c xs b" style="margin-top:1mm">RELATÓRIO PARA CONFERÊNCIA · SEM VALOR FISCAL</div><div class="hr"></div>
${line('Ponto', c.point)}${line('Operador(a)', h.operators[c.opened_by] ?? '—')}
${line('Abertura', dt(c.opened_at).replace(/:\d\d$/, ''))}${c.closed_at ? line('Fechamento', dt(c.closed_at).replace(/:\d\d$/, '')) : ''}
${c.force_closed ? `<div class="xs">Fechado pelo supervisor ${esc(h.operators[c.closed_by ?? ''] ?? '')}</div>` : ''}
<div class="hr"></div><div class="b s">DINHEIRO NA GAVETA</div>
${line('Fundo de troco', brl(c.opening_cents))}${line('+ Vendas em dinheiro', brl(c.cash_sales_cents))}
${c.suprimento_cents ? line('+ Suprimentos', brl(c.suprimento_cents)) : ''}${c.sangria_cents ? line('- Sangrias', brl(c.sangria_cents)) : ''}${c.devolucao_cents ? line('- Devoluções de saldo', brl(c.devolucao_cents)) : ''}
${line('Esperado', brl(c.expected_cents), 'b')}${c.counted_cents != null ? line('Contado', brl(c.counted_cents), 'b') : ''}
${diff != null ? `<div class="box b">${diff === 0 ? 'CONFERIDO — SEM DIFERENÇA' : `${diff > 0 ? 'SOBRA' : 'FALTA'} DE ${brl(Math.abs(diff))}`}</div>` : ''}
<div class="hr"></div><div class="b s">RECEBIDO POR FORMA DE PAGAMENTO</div>
${c.by_method.length ? c.by_method.map(([m, v]) => line(METHOD_LABEL[m as PayMethod] ?? m, brl(v))).join('') : '<div class="s">Nenhum recebimento.</div>'}
<div class="hr"></div><div class="b s">MOVIMENTO</div>
${line('Vendas concluídas', String(c.sales))}
${line('Cancelamentos', c.canceled.n ? `${c.canceled.n} · ${brl(c.canceled.cents)}` : '0')}
${c.canceled.n ? `<div class="xs">Vendas nº ${esc(c.canceled.numbers.join(', '))}</div>` : ''}
${c.discounts.n ? line('Descontos', `${c.discounts.n} · ${brl(c.discounts.cents)}`) : ''}
${c.recargas_cents ? line('Recargas de cartão', brl(c.recargas_cents)) : ''}
${c.day_use ? line('Ingressos Day Use', String(c.day_use)) : ''}${c.parking ? line('Tickets de estacionamento', String(c.parking)) : ''}
${c.moves.length ? `<div class="hr"></div><div class="b s">SANGRIAS, SUPRIMENTOS E DEVOLUÇÕES</div>${c.moves.map((m) => `<div class="row xs"><span>${esc(hm(m.created_at))} ${esc(MOVE_LABEL[m.kind] ?? m.kind)} · ${esc(m.reason)}</span><span>${brl(m.amount_cents)}</span></div>`).join('')}` : ''}
${c.notes ? `<div class="hr"></div><div class="xs">Obs.: ${esc(c.notes)}</div>` : ''}
<div class="xs" style="margin-top:2mm;text-align:justify">Declaro que conferi os valores acima e entreguei o dinheiro contado.</div>
<div class="sig">Operador(a) do caixa</div><div class="sig">Conferente</div>
${via(n, h.operators[c.closed_by ?? c.opened_by] ?? '')}`;
  await printHtml([page], printPrefs.paper());
}

export async function printCashMove(m: { kind: 'sangria' | 'suprimento'; amount_cents: number; reason: string; session_id: string; point: string }) {
  const h = await header();
  const me = h.operators[(await getSupabase().auth.getUser()).data.user?.id ?? ''] ?? '—';
  await rpc('pdv_print_mark', { p_kind: 'movimento', p_sale: null, p_session: m.session_id }).catch(() => 0);
  const vias = ['VIA DO CAIXA', 'VIA DE QUEM RECEBEU/ENTREGOU'].map((v) => `${head(h)}
<div class="hr2"></div><div class="inv">${m.kind === 'sangria' ? 'SANGRIA (RETIRADA)' : 'SUPRIMENTO (TROCO)'}</div><div class="c s b" style="margin-top:1mm">${v}</div><div class="hr"></div>
<div class="row s"><span>Ponto: ${esc(m.point)}</span><span>${esc(dt(new Date().toISOString()))}</span></div>
<div class="row big"><span>VALOR</span><span>${brl(m.amount_cents)}</span></div>
<div class="s">Motivo: ${esc(m.reason)}</div><div class="s">Operador(a): ${esc(me)}</div>
<div class="sig">Operador(a) do caixa</div><div class="sig">${m.kind === 'sangria' ? 'Recebido por (nome e assinatura)' : 'Entregue por (nome e assinatura)'}</div>`);
  await printHtml(vias, printPrefs.paper());
}

// devolução do saldo do cartão do parque (05/12/2026): 2 vias — o cliente assina que recebeu (dinheiro) ou que informou a chave (Pix)
export async function printRefund(r: { id: string; card: string; amount_cents: number; method: 'dinheiro' | 'pix'; pix_key: string | null; customer: string | null;
  reason: string; balance_cents: number; point: string; session_id: string }) {
  const h = await header();
  const me = h.operators[(await getSupabase().auth.getUser()).data.user?.id ?? ''] ?? '—';
  await rpc('pdv_print_mark', { p_kind: 'movimento', p_sale: null, p_session: r.session_id }).catch(() => 0);
  const vias = ['VIA DO CLIENTE', 'VIA DO CAIXA'].map((v) => `${head(h)}
<div class="hr2"></div><div class="inv">DEVOLUÇÃO DE SALDO</div><div class="c s b" style="margin-top:1mm">CARTÃO DO PARQUE · ${v}</div><div class="hr"></div>
<div class="row s"><span>Ponto: ${esc(r.point)}</span><span>${esc(dt(new Date().toISOString()))}</span></div>
<div class="s">Cartão: ${esc(maskCard(r.card))}</div>
<div class="row big"><span>VALOR</span><span>${brl(r.amount_cents)}</span></div>
<div class="s">Forma: <b>${r.method === 'pix' ? 'Pix (pago pelo financeiro)' : 'Dinheiro'}</b></div>
${r.pix_key ? `<div class="s">Chave Pix: ${esc(r.pix_key)}</div>` : ''}${r.customer ? `<div class="s">Cliente: ${esc(r.customer)}</div>` : ''}
<div class="s">Saldo que fica no cartão: ${brl(r.balance_cents)}</div>
<div class="s">Motivo: ${esc(r.reason)}</div><div class="s">Operador(a): ${esc(me)}</div>
<div class="xs" style="margin-top:2mm;text-align:justify">${r.method === 'pix' ? 'Declaro que informei a chave Pix acima para receber a devolução do saldo do cartão.' : 'Declaro ter recebido em dinheiro o valor acima, devolvido do saldo do cartão do parque.'}</div>
<div class="sig">Cliente (nome e assinatura)</div><div class="sig">Operador(a) do caixa</div>
<div class="c xs" style="margin-top:2mm">Aut. ${esc(auth(r.id))}</div>`);
  await printHtml(vias, printPrefs.paper());
}

// cancelamento: comprovante para o cliente assinar a devolução
export async function printCancel(saleId: string) {
  const sb = db();
  const [s, pay, h] = await Promise.all([
    sb.from('pdv_sales').select('*').eq('id', saleId).single(),
    sb.from('pdv_payments').select('method, amount_cents, tef_nsu').eq('sale_id', saleId),
    header(),
  ]);
  const sale = s.data as SaleRow;
  await rpc('pdv_print_mark', { p_kind: 'cancelamento', p_sale: saleId, p_session: null }).catch(() => 0);
  const pays = (pay.data ?? []) as Array<{ method: PayMethod; amount_cents: number; tef_nsu: string | null }>;
  const page = `${head(h)}
<div class="hr2"></div><div class="inv">CANCELAMENTO DE VENDA</div><div class="c b s" style="margin-top:1mm">DOCUMENTO SEM VALOR FISCAL</div><div class="hr"></div>
<div class="row"><span>Venda nº <b>${sale.number}</b></span><span>${esc(dt(sale.created_at))}</span></div>
<div class="s">Cancelada em ${esc(dt(sale.canceled_at ?? new Date().toISOString()))} por ${esc(h.operators[sale.canceled_by ?? ''] ?? '—')}</div>
<div class="s">Motivo: ${esc(sale.cancel_reason)}</div><div class="hr"></div>
<div class="b s">VALORES A DEVOLVER</div>
${pays.map((p) => `<div class="row s"><span>${esc(METHOD_LABEL[p.method] ?? p.method)}${p.tef_nsu ? ` · NSU ${esc(p.tef_nsu)} (estorno no pinpad)` : ''}</span><span>${brl(p.amount_cents)}</span></div>`).join('')}
<div class="row big"><span>TOTAL</span><span>${brl(sale.total_cents)}</span></div>
<div class="xs" style="margin-top:2mm;text-align:justify">Os ingressos/tickets desta venda foram invalidados e o saldo de cartão do parque foi estornado. Declaro ter recebido de volta os valores acima (ou o estorno no cartão, que aparece conforme o prazo do emissor).</div>
<div class="sig">Cliente (nome e assinatura)</div><div class="sig">Operador(a) do caixa</div>
<div class="c xs" style="margin-top:2mm">Aut. ${esc(auth(sale.id))}</div>`;
  await printHtml([page], printPrefs.paper());
}

// Página de teste da impressora (2 páginas: confere bobina, margem e o corte entre uma página e outra).
export async function printTest(paper: 80 | 58 = printPrefs.paper()) {
  const now = esc(dt(new Date().toISOString()));
  const pg = (n: number) => `<div class="c b">TESTE DE IMPRESSÃO</div><div class="c xs">Página ${n} de 2 · ${now}</div><hr>`
    + `<div class="xs">Bobina configurada: ${paper} mm</div><div class="xs">${'1234567890'.repeat(paper === 80 ? 5 : 4).slice(0, paper === 80 ? 48 : 32)}</div>`
    + `<div class="qr">${qr('AMAI-TESTE-' + n)}</div>`
    + `<div class="c xs">${n === 1 ? 'O papel deve ser CORTADO aqui, antes da página 2.' : 'Se a página 1 saiu separada desta, o corte está certo.'}</div>`;
  await printHtml([pg(1), pg(2)], paper);
}

// Atalho do caixa para Windows: abre o PDV num Chrome só do caixa com --kiosk-printing (imprime direto na impressora
// PADRÃO do Windows, sem a janela de impressão). O perfil separado é obrigatório: com o Chrome já aberto, o Windows
// ignoraria a opção.
export function downloadCashierShortcut(url = `${location.origin}/pdv`, opts: { kiosk?: boolean; file?: string } = {}) {
  const bat = [
    '@echo off',
    'rem Caixa AMAI Park - abre o PDV e imprime direto na impressora padrao do Windows (Elgin i9)',
    'set "CH=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not exist "%CH%" set "CH=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not exist "%CH%" set "CH=%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not exist "%CH%" ( echo Nao achei o Google Chrome instalado. & pause & exit /b 1 )',
    `start "" "%CH%" --kiosk-printing --user-data-dir="%LOCALAPPDATA%\\AMAI-Caixa" ${opts.kiosk ? `--kiosk ${url}` : `--app=${url}`}`,
    '',
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bat], { type: 'application/octet-stream' }));
  a.download = opts.file ?? 'Caixa AMAI.bat';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
