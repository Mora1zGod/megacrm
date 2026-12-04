import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Maximize, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import './docViewer.css';

// Visualizador de documentos DENTRO do CRM (03/12/2026): imagem e PDF abrem aqui, com zoom, arrastar e (no PDF) seleção de texto.
// Sem botão de baixar, sem "abrir em outra aba" e sem clique direito — a equipe só confere. O PDF é desenhado pelo pdf.js
// (sem JavaScript do arquivo: isEvalSupported false, sem scripting) — o arquivo nunca roda nada no navegador.
export type ViewerFile = { url: string | null; mime: string; name?: string | null };

const MIN = 0.25;
const MAX = 6;
const clamp = (v: number) => Math.min(MAX, Math.max(MIN, v));

// footer = faixa fixa embaixo (ex.: aceite do termo); locked = sem botão de fechar nem Esc (o pop-up do aceite só sai aceitando).
export function DocViewer({ files, index, onIndex, onClose, footer, locked }: { files: ViewerFile[]; index: number; onIndex?: (i: number) => void; onClose: () => void; footer?: React.ReactNode; locked?: boolean }) {
  const f = files[index];
  const [zoom, setZoom] = useState(1);
  const [rot, setRot] = useState(0);
  const isPdf = !!f && (f.mime === 'application/pdf' || /\.pdf(\?|$)/i.test(f.name ?? ''));
  const isImg = !!f && f.mime.startsWith('image/');
  useEffect(() => { setZoom(1); setRot(0); }, [index]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locked) onClose();
      if (e.key === 'ArrowRight' && onIndex && index < files.length - 1) onIndex(index + 1);
      if (e.key === 'ArrowLeft' && onIndex && index > 0) onIndex(index - 1);
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'p')) e.preventDefault(); // nada de salvar/imprimir pelo atalho
      if (e.key === '+' || e.key === '=') setZoom((z) => clamp(z * 1.2));
      if (e.key === '-') setZoom((z) => clamp(z / 1.2));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [index, files.length, onIndex, onClose, locked]);
  if (!f) return null;
  return (
    <div className="doc-viewer fixed inset-0 z-[var(--z-modal,1000)] flex flex-col bg-black/90" role="dialog" aria-modal="true" aria-label="Documento"
      onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
      <div className="flex flex-wrap items-center gap-1 p-2 text-white">
        <span className="min-w-0 flex-1 truncate text-sm">{f.name || 'Documento'}{files.length > 1 && <span className="opacity-70"> · {index + 1} de {files.length}</span>}</span>
        {(isImg || isPdf) && (
          <>
            <Tool label="Diminuir" onClick={() => setZoom((z) => clamp(z / 1.25))}><ZoomOut className="h-5 w-5" /></Tool>
            <button type="button" onClick={() => setZoom(1)} className="min-w-[3.5rem] rounded px-1.5 py-1 text-xs tabular-nums hover:bg-white/10" title="Tamanho da tela">{Math.round(zoom * 100)}%</button>
            <Tool label="Ampliar" onClick={() => setZoom((z) => clamp(z * 1.25))}><ZoomIn className="h-5 w-5" /></Tool>
            <Tool label="Caber na tela" onClick={() => { setZoom(1); setRot(0); }}><Maximize className="h-5 w-5" /></Tool>
            {isImg && <Tool label="Girar" onClick={() => setRot((r) => (r + 90) % 360)}><RotateCw className="h-5 w-5" /></Tool>}
          </>
        )}
        {!locked && <Tool label="Fechar" onClick={onClose}><X className="h-5 w-5" /></Tool>}
      </div>
      <div className="relative min-h-0 flex-1">
        {!f.url ? <Msg>Não foi possível abrir este arquivo.</Msg>
          : isImg ? <ImageView key={f.url} url={f.url} zoom={zoom} setZoom={setZoom} rot={rot} />
            : isPdf ? <PdfView key={f.url} url={f.url} zoom={zoom} setZoom={setZoom} />
              : <Msg>Este tipo de arquivo não abre no visualizador. Peça uma foto ou PDF.</Msg>}
        {onIndex && index > 0 && <Nav side="left" onClick={() => onIndex(index - 1)} />}
        {onIndex && index < files.length - 1 && <Nav side="right" onClick={() => onIndex(index + 1)} />}
      </div>
      {footer}
    </div>
  );
}

function Tool({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded p-1.5 hover:bg-white/10">{children}</button>;
}
function Msg({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center p-6 text-center text-sm text-white">{children}</div>;
}
function Nav({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  return (
    <button type="button" aria-label={side === 'left' ? 'Anterior' : 'Próximo'} onClick={onClick}
      className={`absolute top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80 ${side === 'left' ? 'left-2' : 'right-2'}`}>
      {side === 'left' ? <ChevronLeft className="h-6 w-6" /> : <ChevronRight className="h-6 w-6" />}
    </button>
  );
}

// Imagem: roda do mouse = zoom no ponto do cursor; arrastar = mover; pinça (2 dedos) = zoom; duplo clique = 2x / volta.
function ImageView({ url, zoom, setZoom, rot }: { url: string; zoom: number; setZoom: (f: (z: number) => number) => void; rot: number }) {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const last = useRef<{ x: number; y: number; dist: number } | null>(null);
  useEffect(() => { if (zoom <= 1) setPos({ x: 0, y: 0 }); }, [zoom]);
  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    const r = box.current?.getBoundingClientRect();
    setZoom((z) => {
      const nz = clamp(z * factor);
      if (r) {
        const ox = cx - (r.left + r.width / 2);
        const oy = cy - (r.top + r.height / 2);
        setPos((p) => ({ x: ox - ((ox - p.x) * nz) / z, y: oy - ((oy - p.y) * nz) / z }));
      }
      return nz;
    });
  }, [setZoom]);
  const onWheel = (e: RWheelEvent) => { zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); };
  const down = (e: RPointerEvent) => { (e.target as Element).setPointerCapture?.(e.pointerId); pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); last.current = null; };
  const move = (e: RPointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const list = [...pts.current.values()];
    const cx = list.reduce((s, p) => s + p.x, 0) / list.length;
    const cy = list.reduce((s, p) => s + p.y, 0) / list.length;
    const dist = list.length > 1 ? Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) : 0;
    if (last.current) {
      const dx = cx - last.current.x;
      const dy = cy - last.current.y;
      setPos((p) => ({ x: p.x + dx, y: p.y + dy }));
      if (dist && last.current.dist) zoomAt(dist / last.current.dist, cx, cy);
    }
    last.current = { x: cx, y: cy, dist };
  };
  const up = (e: RPointerEvent) => { pts.current.delete(e.pointerId); last.current = null; };
  return (
    <div ref={box} className="flex h-full w-full touch-none select-none items-center justify-center overflow-hidden"
      style={{ cursor: zoom > 1 ? 'grab' : 'zoom-in' }}
      onWheel={onWheel} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDoubleClick={(e) => (zoom > 1 ? setZoom(() => 1) : zoomAt(2, e.clientX, e.clientY))}>
      <img src={url} alt="Documento" draggable={false}
        className="pointer-events-none max-h-full max-w-full object-contain"
        style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${zoom}) rotate(${rot}deg)`, transition: last.current ? 'none' : 'transform .08s' }} />
    </div>
  );
}

// PDF: cada página = canvas + camada de texto (selecionável). Zoom redesenha nítido. Ctrl+roda = zoom.
type PdfDoc = import('pdfjs-dist').PDFDocumentProxy;
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, w]) => {
      lib.GlobalWorkerOptions.workerSrc = (w as { default: string }).default;
      return lib;
    });
  }
  return pdfjsPromise;
}

// PDF só para LER (aceite do aditivo no portal, 04/12/2026): só o desenho, sem camada de texto — não dá para selecionar nem copiar.
export function ProtectedPdf({ url, zoom: z, setZoom: sz }: { url: string; zoom?: number; setZoom?: (f: (z: number) => number) => void }) {
  const [own, setOwn] = useState(1);
  return <PdfView url={url} zoom={z ?? own} setZoom={sz ?? setOwn} noText light />;
}
export const clampZoom = clamp;

function PdfView({ url, zoom, setZoom, noText = false, light = false }: { url: string; zoom: number; setZoom: (f: (z: number) => number) => void; noText?: boolean; light?: boolean }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [err, setErr] = useState(false);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    let loaded: PdfDoc | null = null;
    void (async () => {
      try {
        const lib = await loadPdfjs();
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        const data = new Uint8Array(await res.arrayBuffer());
        const d = await lib.getDocument({ data, isEvalSupported: false, enableXfa: false }).promise;
        loaded = d;
        if (alive) setDoc(d); else void d.destroy();
      } catch {
        if (alive) setErr(true);
      }
    })();
    return () => { alive = false; void loaded?.destroy(); };
  }, [url]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const onWheel = (e: RWheelEvent) => { if (e.ctrlKey) { e.preventDefault(); setZoom((z) => clamp(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); } };
  // Ctrl+roda nativo do navegador ampliaria a página inteira: o React registra wheel como passivo, então bloqueamos aqui.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const h = (e: WheelEvent) => { if (e.ctrlKey) e.preventDefault(); };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);
  return (
    <div ref={scroller} onWheel={onWheel} className="h-full w-full overflow-auto overscroll-contain px-2 pb-6">
      {err ? (light ? <p className="p-6 text-center text-sm text-[#b53a1d]">Não foi possível abrir o documento.</p> : <Msg>Não foi possível abrir o PDF.</Msg>)
        : !doc || !width ? <div className={`flex h-full min-h-40 items-center justify-center ${light ? 'text-[#1b5fc8]' : 'text-white'}`}><Loader2 className="h-6 w-6 animate-spin" /></div>
          : Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} fitWidth={Math.min(width - 16, 1000)} zoom={zoom} noText={noText} />)}
    </div>
  );
}

function PdfPage({ doc, n, fitWidth, zoom, noText = false }: { doc: PdfDoc; n: number; fitWidth: number; zoom: number; noText?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textBox = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [visible, setVisible] = useState(n <= 2);
  useEffect(() => {
    const el = holder.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setVisible(true); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);
  useEffect(() => {
    let alive = true;
    let task: { cancel: () => void } | null = null;
    let tl: { cancel: () => void } | null = null;
    void (async () => {
      const lib = await loadPdfjs();
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = (fitWidth / base.width) * zoom;
      const vp = page.getViewport({ scale });
      if (!alive) return;
      setSize({ w: vp.width, h: vp.height });
      if (!visible || !canvas.current || (!noText && !textBox.current)) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const c = canvas.current;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      c.style.width = `${vp.width}px`;
      c.style.height = `${vp.height}px`;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const rt = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      task = rt;
      try { await rt.promise; } catch { return; }
      if (noText || !alive || !textBox.current) return;
      const box = textBox.current;
      box.replaceChildren();
      box.style.setProperty('--scale-factor', String(scale));
      const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: box, viewport: vp });
      tl = layer;
      try { await layer.render(); } catch { /* cancelado */ }
    })();
    return () => { alive = false; task?.cancel(); tl?.cancel(); };
  }, [doc, n, fitWidth, zoom, visible, noText]);
  return (
    <div ref={holder} className="relative mx-auto my-3 bg-white shadow-lg" style={{ width: size?.w ?? fitWidth * zoom, height: size?.h ?? fitWidth * zoom * 1.414 }}>
      <canvas ref={canvas} className="absolute inset-0 select-none" />
      {!noText && <div ref={textBox} className="textLayer" />}
    </div>
  );
}
