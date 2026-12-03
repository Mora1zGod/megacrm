// Foto enviada de fora (portal, recadastramento) é REFEITA do zero antes de guardar (03/12/2026, depois do ataque ao
// sistema antigo por "foto" com script anexado). Decodifica os pixels e grava um JPEG novo: tudo que não é imagem —
// script escondido no fim do arquivo, metadados (EXIF/GPS), comentários, "arquivo duplo" — fica para trás.
// Bibliotecas em JS puro (sem binário nativo), versões fixas. Limites contra "bomba" de descompressão.
import jpeg from 'npm:jpeg-js@0.4.4';
import UPNG from 'npm:upng-js@2.1.0';

export class ImageRejected extends Error {}

const MAX_PIXELS = 40_000_000;   // ~40 MP antes de decodificar

function pngSize(b: Uint8Array): [number, number] {
  // IHDR logo depois da assinatura: largura e altura em big-endian
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return [v.getUint32(16), v.getUint32(20)];
}

function shrink(src: Uint8Array, w: number, h: number, maxSide: number): { data: Uint8Array; width: number; height: number } {
  if (Math.max(w, h) <= maxSide) return { data: src, width: w, height: h };
  const k = maxSide / Math.max(w, h);
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const out = new Uint8Array(W * H * 4);
  // média da área (caixa) — sem serrilhado e sem depender de canvas
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y / k), y1 = Math.min(h, Math.max(y0 + 1, Math.floor((y + 1) / k)));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x / k), x1 = Math.min(w, Math.max(x0 + 1, Math.floor((x + 1) / k)));
      let r = 0, g = 0, bl = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * w + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) { r += src[i]; g += src[i + 1]; bl += src[i + 2]; n++; }
      }
      const o = (y * W + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = bl / n; out[o + 3] = 255;
    }
  }
  return { data: out, width: W, height: H };
}

/** Recebe JPEG ou PNG (já conferido pelos bytes) e devolve um JPEG NOVO (máx. `maxSide` px no maior lado). */
export function reencodeImage(bytes: Uint8Array, mime: string, maxSide = 1800, quality = 86): Uint8Array {
  let rgba: Uint8Array, w: number, h: number;
  try {
    if (mime === 'image/png') {
      [w, h] = pngSize(bytes);
      if (!w || !h || w * h > MAX_PIXELS) throw new ImageRejected('Imagem grande demais.');
      const img = UPNG.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      rgba = new Uint8Array(UPNG.toRGBA8(img)[0]);
      // transparência vira fundo branco (o JPEG não tem alfa)
      for (let i = 0; i < rgba.length; i += 4) {
        const a = rgba[i + 3] / 255;
        if (a < 1) { rgba[i] = rgba[i] * a + 255 * (1 - a); rgba[i + 1] = rgba[i + 1] * a + 255 * (1 - a); rgba[i + 2] = rgba[i + 2] * a + 255 * (1 - a); rgba[i + 3] = 255; }
      }
    } else if (mime === 'image/jpeg') {
      const d = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1_000_000, maxMemoryUsageInMB: 512 });
      rgba = d.data; w = d.width; h = d.height;
    } else {
      throw new ImageRejected('Formato não aceito.');
    }
  } catch (e) {
    if (e instanceof ImageRejected) throw e;
    throw new ImageRejected('Não foi possível ler a imagem. Envie uma foto JPG ou PNG.');
  }
  if (!w || !h) throw new ImageRejected('Imagem vazia.');
  const s = shrink(rgba, w, h, maxSide);
  const out = jpeg.encode({ data: s.data, width: s.width, height: s.height }, quality).data;
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}
