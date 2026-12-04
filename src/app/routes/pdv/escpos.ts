// PDV — impressão DIRETA na térmica (ESC/POS) pelo agente do caixa (03/12/2026).
// Os comprovantes continuam sendo montados em HTML (receipts.ts, uma fonte só). Aqui o HTML de cada página vira comandos
// ESC/POS: texto nativo da impressora (preto, nítido, rápido — sem passar pelo driver do Windows), QR nativo (GS ( k),
// faixa invertida (GS B), letra dupla/tripla (GS !), fonte pequena (fonte B) para os textos legais, logo em bitmap e corte
// de papel ao fim de cada página. Página de código PC850 (acentos do português).
//
// Classes entendidas (as mesmas do CSS de receipts.ts): c / r (alinhamento), b (negrito), xs (fonte B), big (2x), huge (3x),
// hr / hr2 / <hr> (linha), inv (faixa preta), box (moldura), row (esquerda … direita), table > tr (1 célula = texto,
// 2 células = linha esquerda/direita), qr ([data-qr]), mono (texto da adquirente), sig (linha de assinatura), logo (<img>).

type Size = 1 | 2 | 3;
interface St { align: 0 | 1 | 2; bold: boolean; size: Size; fontB: boolean }
const BASE: St = { align: 0, bold: false, size: 1, fontB: false };

// ------------------------------------------------------------------ texto → PC850
const CP850: Record<string, number> = {
  'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ç': 0x87, 'ê': 0x88, 'ë': 0x89, 'è': 0x8a, 'ï': 0x8b,
  'î': 0x8c, 'ì': 0x8d, 'Ä': 0x8e, 'Å': 0x8f, 'É': 0x90, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97, 'Ö': 0x99, 'Ü': 0x9a,
  '×': 0x9e, 'á': 0xa0, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7, '°': 0xf8, 'Á': 0xb5, 'Â': 0xb6,
  'À': 0xb7, 'ã': 0xc6, 'Ã': 0xc7, 'Ê': 0xd2, 'Ë': 0xd3, 'È': 0xd4, 'Í': 0xd6, 'Î': 0xd7, 'Ï': 0xd8, 'Ó': 0xe0, 'Ô': 0xe2, 'Ò': 0xe3,
  'õ': 0xe4, 'Õ': 0xe5, 'Ú': 0xe9, 'Û': 0xea, 'Ù': 0xeb, '·': 0xfa, '§': 0xf5, '²': 0xfd, '³': 0xfc, '¹': 0xfb,
};
const SWAP: Record<string, string> = { '•': '*', '—': '-', '–': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', ' ': ' ', ' ': ' ', '€': 'EUR' };
function enc(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const r = SWAP[ch] ?? ch;
    if (r.length > 1) { out.push(...enc(r)); continue; }
    const c = r.charCodeAt(0);
    if (c >= 0x20 && c < 0x7f) out.push(c);
    else if (CP850[r] != null) out.push(CP850[r]);
    else {
      const plain = r.normalize('NFD').replace(/[̀-ͯ]/g, '');
      out.push(plain.length === 1 && plain.charCodeAt(0) < 0x7f ? plain.charCodeAt(0) : 0x3f);
    }
  }
  return out;
}
const len = (s: string) => [...s].length;

// ------------------------------------------------------------------ gravador de comandos
class Out {
  b: number[] = [];
  private cur: St = { ...BASE };
  constructor(public paper: 80 | 58) {}
  cols(st: St) { const base = st.fontB ? (this.paper === 80 ? 64 : 42) : (this.paper === 80 ? 48 : 32); return Math.floor(base / st.size); }
  raw(...x: number[]) { this.b.push(...x); }
  init() { this.raw(0x1b, 0x40, 0x1b, 0x74, 2); this.cur = { ...BASE }; this.apply(BASE, true); }
  apply(st: St, force = false) {
    const c = this.cur;
    if (force || c.align !== st.align) this.raw(0x1b, 0x61, st.align);
    if (force || c.bold !== st.bold) this.raw(0x1b, 0x45, st.bold ? 1 : 0);
    if (force || c.fontB !== st.fontB) this.raw(0x1b, 0x4d, st.fontB ? 1 : 0);
    if (force || c.size !== st.size) { const n = st.size - 1; this.raw(0x1d, 0x21, (n << 4) | n); }
    this.cur = { ...st };
  }
  line(text: string, st: St) { this.apply(st); this.raw(...enc(text), 0x0a); }
  feed(n: number) { this.raw(0x1b, 0x64, n); }
  reverse(on: boolean) { this.raw(0x1d, 0x42, on ? 1 : 0); }
  qr(data: string, big = false) {
    // ticket/ingresso: módulo no máximo que cabe (código de 15 números = QR versão 1, 21 módulos → 80 mm: 21×16 = 336 pontos ≈ 42 mm)
    const d = enc(data); const size = big ? (this.paper === 80 ? 16 : 11) : (this.paper === 80 ? 8 : 6);
    this.apply({ ...BASE, align: 1 });
    this.raw(0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0);               // modelo 2
    this.raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, size);                  // tamanho do módulo
    this.raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31);                  // correção M
    const n = d.length + 3; this.raw(0x1d, 0x28, 0x6b, n & 0xff, n >> 8, 0x31, 0x50, 0x30, ...d);
    this.raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30, 0x0a);           // imprime
  }
  image(bits: { w: number; h: number; data: Uint8Array }) {
    const bw = Math.ceil(bits.w / 8);
    this.apply({ ...BASE, align: 1 });
    this.raw(0x1d, 0x76, 0x30, 0, bw & 0xff, bw >> 8, bits.h & 0xff, bits.h >> 8, ...bits.data, 0x0a);
  }
  cut() { this.apply(BASE); this.feed(4); this.raw(0x1d, 0x56, 0x42, 0); }
}

// ------------------------------------------------------------------ quebra de linha
function wrap(text: string, cols: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = []; let cur = '';
  for (let w of words) {
    while (len(w) > cols) { if (cur) { lines.push(cur); cur = ''; } lines.push([...w].slice(0, cols).join('')); w = [...w].slice(cols).join(''); }
    if (!cur) cur = w; else if (len(cur) + 1 + len(w) <= cols) cur += ` ${w}`; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
const txt = (n: Node | null | undefined) => (n?.textContent ?? '').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ logo (bitmap 1 bit)
let logoCache: Promise<{ w: number; h: number; data: Uint8Array } | null> | null = null;
function logoBits(src: string, paper: 80 | 58) {
  if (logoCache) return logoCache;
  logoCache = new Promise((res) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        // logo da térmica já vem em preto e branco no tamanho certo (/pdv/logo-termica.png): nunca aumenta
        const maxW = Math.min(paper === 80 ? 288 : 208, img.naturalWidth || 288); const maxH = 150; const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
        let w = maxW; let h = Math.round(w / ratio);
        if (h > maxH) { h = maxH; w = Math.max(8, Math.round((h * ratio) / 8) * 8); }
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const g = cv.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
        const px = g.getImageData(0, 0, w, h).data; const bw = Math.ceil(w / 8); const data = new Uint8Array(bw * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4; const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          if (lum < 150) data[y * bw + (x >> 3)] |= 0x80 >> (x & 7);
        }
        res({ w, h, data });
      } catch { res(null); }
    };
    img.onerror = () => res(null);
    img.src = src;
    setTimeout(() => res(null), 3000);
  });
  return logoCache;
}

// ------------------------------------------------------------------ HTML → comandos
function styleOf(el: Element, st: St): St {
  const c = el.classList; const s: St = { ...st };
  if (c.contains('c')) s.align = 1;
  if (c.contains('r')) s.align = 2;
  if (c.contains('b') || el.tagName === 'B' || el.tagName === 'STRONG') s.bold = true;
  if (c.contains('xs')) s.fontB = true;
  if (c.contains('big')) { s.size = 2; s.bold = true; }
  if (c.contains('huge')) { s.size = 3; s.bold = true; }
  if ((el as HTMLElement).style?.textAlign === 'justify') s.align = 0;
  return s;
}
const BLOCK = new Set(['DIV', 'TABLE', 'TBODY', 'TR', 'HR', 'IMG', 'P', 'UL', 'OL', 'LI']);
const hasBlock = (el: Element) => [...el.children].some((k) => BLOCK.has(k.tagName) || k.hasAttribute('data-qr'));

async function render(o: Out, el: Element, st: St): Promise<void> {
  const c = el.classList;
  if (el.tagName === 'IMG') {
    const bits = c.contains('logo') ? await logoBits((el as HTMLImageElement).getAttribute('src') ?? '', o.paper) : null;
    if (bits) o.image(bits);
    return;
  }
  const qrEl = el.hasAttribute('data-qr') ? el : el.querySelector('[data-qr]');
  if (qrEl && (el.hasAttribute('data-qr') || c.contains('qr') || c.contains('qrbig') || !hasBlock(el))) { o.qr(qrEl.getAttribute('data-qr') ?? '', c.contains('qrbig') || !!qrEl.closest('.qrbig')); return; }
  const s = styleOf(el, st);
  if (el.tagName === 'HR' || c.contains('hr') || c.contains('hr2')) { o.line((c.contains('hr2') ? '=' : '-').repeat(o.cols(BASE)), { ...BASE }); return; }
  if (c.contains('inv')) {
    const t = { ...s, align: 0 as const, bold: true }; const cols = o.cols(t);
    o.reverse(true);
    for (const l of wrap(txt(el), cols)) { const pad = cols - len(l); const left = Math.floor(pad / 2); o.line(' '.repeat(left) + l + ' '.repeat(pad - left), t); }
    o.reverse(false); return;
  }
  if (c.contains('box')) {
    o.line('='.repeat(o.cols(BASE)), { ...BASE });
    for (const k of [...el.children]) await render(o, k, { ...s, align: 1 });
    if (!el.children.length) await para(o, txt(el), { ...s, align: 1 });
    o.line('='.repeat(o.cols(BASE)), { ...BASE }); return;
  }
  if (c.contains('sig')) {
    o.feed(3); const w = Math.round(o.cols(BASE) * 0.8);
    o.line('_'.repeat(w), { ...BASE, align: 1 }); o.line(txt(el), { ...BASE, align: 1 }); return;
  }
  if (c.contains('mono')) {
    const t = { ...BASE, fontB: false }; const cols = o.cols(t);
    for (const raw of (el.textContent ?? '').replace(/\r/g, '').split('\n')) {
      const l = raw.replace(/\s+$/, '');
      if (!l) { o.line('', t); continue; }
      for (let i = 0; i < len(l); i += cols) o.line([...l].slice(i, i + cols).join(''), t);
    }
    return;
  }
  if (c.contains('row')) {
    const kids = [...el.children];
    const L = kids[0]; const R = kids.length > 1 ? kids[kids.length - 1] : null;
    await row(o, L ? txt(L) : txt(el), R ? txt(R) : '', L ? styleOf(L, s) : s, R ? styleOf(R, s) : s);
    return;
  }
  if (el.tagName === 'TR') {
    const tds = [...el.children];
    if (tds.length >= 2) { await row(o, txt(tds[0]), txt(tds[tds.length - 1]), styleOf(tds[0], s), styleOf(tds[tds.length - 1], s)); return; }
    if (tds[0]) await render(o, tds[0], s);
    return;
  }
  if (el.tagName === 'TD' || el.tagName === 'TH' || hasBlock(el)) {
    // texto solto + blocos filhos, na ordem
    let buf = '';
    const flush = async () => { if (buf.trim()) await para(o, buf, s); buf = ''; };
    for (const n of [...el.childNodes]) {
      if (n.nodeType === 1 && (BLOCK.has((n as Element).tagName) || (n as Element).hasAttribute('data-qr') || (n as Element).classList.contains('row'))) { await flush(); await render(o, n as Element, s); }
      else buf += ` ${n.textContent ?? ''}`;
    }
    await flush(); return;
  }
  await para(o, txt(el), s);
}
async function para(o: Out, text: string, st: St) { if (!text) return; for (const l of wrap(text, o.cols(st))) o.line(l, st); }
async function row(o: Out, left: string, right: string, ls: St, rs: St) {
  const st: St = { ...ls, align: 0, bold: ls.bold || rs.bold, size: Math.max(ls.size, rs.size) as Size, fontB: ls.fontB && rs.fontB };
  const cols = o.cols(st);
  if (!right) { for (const l of wrap(left, cols)) o.line(l, st); return; }
  const lines = wrap(left, cols); const last = lines.pop() ?? '';
  for (const l of lines) o.line(l, st);
  if (len(last) + 1 + len(right) <= cols) o.line(last + ' '.repeat(cols - len(last) - len(right)) + right, st);
  else { if (last) o.line(last, st); o.line(' '.repeat(Math.max(0, cols - len(right))) + right, st); }
}

export async function htmlToEscPos(pages: string[], paper: 80 | 58): Promise<Uint8Array> {
  const o = new Out(paper);
  for (const page of pages) {
    o.init();
    const doc = new DOMParser().parseFromString(`<div id="pg">${page}</div>`, 'text/html');
    const root = doc.getElementById('pg')!;
    await render(o, root, { ...BASE });
    o.cut();
  }
  return new Uint8Array(o.b);
}

// ------------------------------------------------------------------ agente do caixa (mesmo agente do TEF, 127.0.0.1:7171)
const AGENT_KEY = 'megacrm_pdv_agent_url';
export const agentUrl = {
  get: () => { try { return localStorage.getItem(AGENT_KEY) || 'http://127.0.0.1:7171'; } catch { return 'http://127.0.0.1:7171'; } },
  set: (v: string) => { try { localStorage.setItem(AGENT_KEY, v.trim()); } catch { /* ok */ } },
};
async function call<T>(path: string, token: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  const ctl = new AbortController(); const t = window.setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${agentUrl.get().replace(/\/$/, '')}${path}`, {
      method: body ? 'POST' : 'GET', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'X-PDV-Token': token }, body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (j as { ok?: boolean }).ok === false) throw new Error((j as { message?: string }).message ?? `O agente do caixa respondeu ${r.status}.`);
    return j as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('O agente do caixa não respondeu a tempo.');
    if (e instanceof TypeError) throw new Error(`Agente do caixa não respondeu neste computador. Confira: a janela do agente está aberta? Abra ${agentUrl.get().replace(/\/$/, '')}/v1/info neste navegador (tem que responder). No Chrome: cadeado → Configurações do site → Acesso à rede local → Permitir.`);
    throw e;
  } finally { window.clearTimeout(t); }
}
const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
export const printAgent = {
  info: (token: string) => call<{ ok: boolean; version: string; printer: string | null; windows: boolean }>('/v1/info', token, undefined, 8000),
  printers: (token: string) => call<{ ok: boolean; printers: string[]; selected: string | null; default: string | null }>('/v1/printers', token, undefined, 15_000),
  select: (token: string, name: string) => call<{ ok: boolean; printer: string }>('/v1/printer', token, { name }),
  print: (token: string, bytes: Uint8Array) => call<{ ok: boolean }>('/v1/print', token, { data_b64: b64(bytes) }, 30_000),
};
