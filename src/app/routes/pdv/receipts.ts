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
export const DEFAULT_TERMS = {
  sale: 'Documento sem valor fiscal. Comprovante de pagamento da operação realizada neste caixa. Confira o troco e os produtos antes de sair do caixa. Guarde este comprovante: ele é necessário para qualquer solicitação de troca, cancelamento ou reembolso, que segue o Regimento Interno e o Código de Defesa do Consumidor.',
  dayuse: 'Ingresso válido somente na data impressa e para UMA entrada: após a leitura na catraca o QR Code perde a validade. O ingresso é ao portador: guarde-o como dinheiro; o parque não emite outro em caso de perda, extravio ou cópia já utilizada. A entrada implica o conhecimento e a aceitação do Regimento Interno (disponível na bilheteria e no site), inclusive regras de segurança, idade, altura e uso das atrações. Menores de 18 anos somente acompanhados do responsável legal. Remarcação, cancelamento e reembolso conforme o Regimento Interno e o Código de Defesa do Consumidor.',
  parking: 'Ticket válido somente na data impressa e para UMA liberação: após a leitura o QR Code perde a validade. Apresente este ticket na saída. Não deixe objetos de valor à vista no veículo. Respeite a sinalização e o limite de velocidade. Ocorrências devem ser comunicadas à administração antes de deixar o estacionamento.',
  card: 'O cartão do parque é ao portador: quem estiver com ele pode usar o saldo. Em caso de perda ou roubo, comunique a bilheteria com este comprovante para bloqueio do saldo restante. O saldo vale para consumo nos pontos de venda do parque. Devolução de saldo não utilizado conforme o Regimento Interno e o Código de Defesa do Consumidor, mediante este comprovante.',
};

interface Header { name: string; legal_name: string; cnpj: string; address: string; city: string; phone: string; operators: Record<string, string> }
let headerCache: Header | null = null;
async function header(): Promise<Header> {
  if (!headerCache) headerCache = await rpc<Header>('pdv_receipt_header', {}).catch(() => ({ name: 'AMAI PARK', legal_name: 'AMAI PARK', cnpj: '', address: '', city: '', phone: '', operators: {} }));
  return headerCache!;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const cnpjFmt = (c: string) => (c.length === 14 ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : c);
const phoneFmt = (p: string) => (p.length >= 10 ? p.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : p);
const dt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Rio_Branco', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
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
const terms = (t: string | null | undefined, d: string) => `<div class="xs" style="margin-top:2mm;text-align:justify">${esc(t || d)}</div>`;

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
<div class="c xs" style="margin-top:1mm">Pago no ${esc(pointName)} · Aut. ${esc(auth(sale.id))}</div>${via(n, me)}`);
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

// ------------------------------------------------------------------ fechamento de caixa e movimentos (uso interno, com assinatura)
export async function printClosing(sessionId: string) {
  const sb = db();
  const [ss, mv, h, n] = await Promise.all([
    sb.from('pdv_sessions').select('*').eq('id', sessionId).single(),
    sb.from('pdv_cash_moves').select('kind, amount_cents, reason, created_by, created_at').eq('session_id', sessionId).order('created_at'),
    header(),
    rpc<number>('pdv_print_mark', { p_kind: 'fechamento', p_sale: null, p_session: sessionId }).catch(() => 0),
  ]);
  const s = ss.data as { point_id: string; opened_by: string; opened_at: string; closed_by: string | null; closed_at: string | null; opening_cents: number;
    expected_cents: number | null; counted_cents: number | null; notes: string | null; summary: Record<string, unknown> | null; status: string } | null;
  if (!s) throw new Error('Caixa não encontrado.');
  const sum = (s.summary ?? await rpc<Record<string, unknown>>('pdv_session_summary', { p_session: sessionId })) as { by_method: Record<string, number>; sales: number; total_cents: number; canceled: number; cash_sales_cents: number; suprimento_cents: number; sangria_cents: number; expected_cash_cents: number };
  const pt = await sb.from('pdv_points').select('name').eq('id', s.point_id).single();
  const moves = (mv.data ?? []) as Array<{ kind: string; amount_cents: number; reason: string; created_by: string; created_at: string }>;
  const diff = s.counted_cents != null && s.expected_cents != null ? s.counted_cents - s.expected_cents : null;
  const page = `${head(h)}
<div class="hr2"></div><div class="inv">${s.status === 'fechado' ? 'FECHAMENTO DE CAIXA' : 'PARCIAL DO CAIXA (ABERTO)'}</div><div class="c b s" style="margin-top:1mm">RELATÓRIO GERENCIAL · SEM VALOR FISCAL</div><div class="hr"></div>
<div class="s">Ponto: <b>${esc((pt.data as { name: string } | null)?.name ?? '')}</b></div>
<div class="s">Abertura: ${esc(dt(s.opened_at))} · ${esc(h.operators[s.opened_by] ?? '—')}</div>
${s.closed_at ? `<div class="s">Fechamento: ${esc(dt(s.closed_at))} · ${esc(h.operators[s.closed_by ?? ''] ?? '—')}</div>` : ''}
<div class="hr"></div>
<div class="row"><span>Vendas concluídas</span><span>${sum.sales}</span></div><div class="row"><span>Vendas canceladas</span><span>${sum.canceled}</span></div>
<div class="row b"><span>Total vendido</span><span>${brl(sum.total_cents)}</span></div>
<div class="hr"></div><div class="b s">POR FORMA DE PAGAMENTO</div>
${Object.entries(sum.by_method).map(([m, c]) => `<div class="row s"><span>${esc(METHOD_LABEL[m as PayMethod] ?? m)}</span><span>${brl(c)}</span></div>`).join('') || '<div class="s">—</div>'}
<div class="hr"></div><div class="b s">GAVETA (DINHEIRO)</div>
<div class="row s"><span>Fundo de troco</span><span>${brl(s.opening_cents)}</span></div>
<div class="row s"><span>+ Dinheiro das vendas</span><span>${brl(sum.cash_sales_cents)}</span></div>
<div class="row s"><span>+ Suprimentos</span><span>${brl(sum.suprimento_cents)}</span></div>
<div class="row s"><span>- Sangrias</span><span>${brl(sum.sangria_cents)}</span></div>
<div class="row b"><span>Esperado</span><span>${brl(s.expected_cents ?? sum.expected_cash_cents)}</span></div>
${s.counted_cents != null ? `<div class="row b"><span>Contado</span><span>${brl(s.counted_cents)}</span></div>` : ''}
${diff != null ? `<div class="box b">${diff === 0 ? 'CAIXA CONFERIDO — SEM DIFERENÇA' : `${diff > 0 ? 'SOBRA' : 'FALTA'} DE ${brl(Math.abs(diff))}`}</div>` : ''}
${moves.length ? `<div class="hr"></div><div class="b s">SANGRIAS E SUPRIMENTOS</div>${moves.map((m) => `<div class="row xs"><span>${esc(dt(m.created_at).slice(11, 16))} ${m.kind} · ${esc(m.reason)}</span><span>${brl(m.amount_cents)}</span></div>`).join('')}` : ''}
${s.notes ? `<div class="hr"></div><div class="s">Obs.: ${esc(s.notes)}</div>` : ''}
<div class="xs" style="margin-top:2mm;text-align:justify">Declaro que conferi os valores acima e que o dinheiro contado corresponde ao que entrego nesta data.</div>
<div class="sig">Operador(a) do caixa</div><div class="sig">Conferente / responsável</div>
${via(n, h.operators[s.closed_by ?? s.opened_by] ?? '')}`;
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
