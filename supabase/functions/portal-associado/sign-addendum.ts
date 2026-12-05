// Assinatura eletrônica do termo da Atualização do plano (05/12/2026, roteiro do Gabriel). Recebe o PDF JÁ PREENCHIDO com os dados do
// associado (fill-addendum.ts) e devolve o PDF final:
//  * quadro de assinatura eletrônica no espaço do CESSIONÁRIO(A) (página 6 do v21): nome, CPF mascarado, "assinado eletronicamente",
//    data/hora do servidor, código de autenticação e AMAI PARK — sem assinatura manuscrita fictícia;
//  * data da assinatura na linha "Rio Branco/AC, ___ de ___ de ___";
//  * carimbo pequeno no rodapé de TODAS as páginas (o documento não pode ser separado da assinatura);
//  * página final "Relatório de evidências da assinatura eletrônica" com a trilha (o SHA-256 do PDF final fica no banco — o arquivo não
//    pode conter o próprio hash).
// As posições são do PDF v21 (mesmo sha256 do fill-addendum.ts); outro arquivo não é assinado por aqui.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'npm:pdf-lib@1.17.1';

export type SignEvidence = {
  signerName: string; cpfMasked: string; memberId: string; passport: string | null; signatureId: string; code: string;
  signedAtIso: string; signedAtAcre: string; ip: string | null; userAgent: string; authMethod: string; acceptText: string;
  docTitle: string; docVersion: string; originalSha256: string; presentedSha256: string; dateExtenso: string;
};

const winAnsi = (s: string) => s.replace(/[—–]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x20-\x7e\xa0-\xff]/g, '');
const NAVY = rgb(0.04, 0.14, 0.31), GREEN = rgb(0.09, 0.48, 0.21), GRAY = rgb(0.36, 0.4, 0.47);

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = []; let line = '';
  for (const word of winAnsi(text).split(/\s+/)) {
    let w = word;
    // palavra maior que a linha (hash, navegador): quebra no meio
    while (font.widthOfTextAtSize(w, size) > width) {
      let i = w.length; while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > width) i--;
      if (line) { out.push(line); line = ''; }
      out.push(w.slice(0, i)); w = w.slice(i);
    }
    const t = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(t, size) > width) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}
function fit(text: string, font: PDFFont, size: number, width: number) {
  let t = winAnsi(text); while (t.length > 1 && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -1);
  return t;
}

export async function signAddendum(filledPdf: Uint8Array, e: SignEvidence): Promise<Uint8Array> {
  const doc = await PDFDocument.load(filledPdf, { updateMetadata: false });
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  if (pages.length < 6) throw new Error('PDF inesperado para assinatura');
  const p6 = pages[5]; const H = p6.getHeight();

  // data na linha "Rio Branco/AC, ____ de ____ de ____." (x 245–525, y 243–257)
  p6.drawRectangle({ x: 244, y: H - 257.5, width: 282, height: 14.5, color: rgb(1, 1, 1) });
  const dl = fit(`Rio Branco/AC, ${e.dateExtenso}.`, reg, 10, 280);
  p6.drawText(dl, { x: 525.3 - reg.widthOfTextAtSize(dl, 10), y: H - 253.5, size: 10, font: reg, color: NAVY });

  // quadro no espaço do CESSIONÁRIO(A): entre o rótulo da cedente (até y 308) e a linha da assinatura (y ~343)
  const bx = 169, bw = 257.5, top = 309.5, bh = 33.5;
  p6.drawRectangle({ x: bx, y: H - top - bh, width: bw, height: bh, color: rgb(0.96, 0.99, 0.97), borderColor: rgb(0.62, 0.86, 0.69), borderWidth: 0.8 });
  // selo (círculo com ✓ desenhado)
  const cx = bx + 13, cy = H - top - bh / 2;
  p6.drawCircle({ x: cx, y: cy, size: 8, color: GREEN });
  p6.drawLine({ start: { x: cx - 3.6, y: cy - 0.2 }, end: { x: cx - 1, y: cy - 2.8 }, thickness: 1.6, color: rgb(1, 1, 1) });
  p6.drawLine({ start: { x: cx - 1, y: cy - 2.8 }, end: { x: cx + 4, y: cy + 3 }, thickness: 1.6, color: rgb(1, 1, 1) });
  const tx = bx + 27, tw = bw - 31;
  p6.drawText('ASSINADO ELETRONICAMENTE', { x: tx, y: H - top - 8.2, size: 6.3, font: bold, color: GREEN });
  p6.drawText(fit(e.signerName.toUpperCase(), bold, 8, tw), { x: tx, y: H - top - 16.6, size: 8, font: bold, color: NAVY });
  p6.drawText(fit(`CPF ${e.cpfMasked}  ·  ${e.signedAtAcre}`, reg, 6.2, tw), { x: tx, y: H - top - 24.2, size: 6.2, font: reg, color: NAVY });
  p6.drawText(fit(`Código ${e.code}  ·  AMAI PARK · Portal do Associado`, reg, 5.6, tw), { x: tx, y: H - top - 31, size: 5.6, font: reg, color: GRAY });

  // carimbo no rodapé de todas as páginas
  const stamp = `Assinado eletronicamente por ${e.signerName.toUpperCase()} (CPF ${e.cpfMasked}) em ${e.signedAtAcre} - código ${e.code}`;
  for (const pg of pages) {
    const w = pg.getWidth();
    const t = fit(stamp, reg, 5.6, w - 120);
    pg.drawText(t, { x: (w - reg.widthOfTextAtSize(t, 5.6)) / 2, y: 14, size: 5.6, font: reg, color: GRAY });
  }

  // página de evidências
  const ev = doc.addPage([595.28, 841.89]);
  drawEvidence(ev, e, bold, reg);
  return await doc.save({ useObjectStreams: false });
}

function drawEvidence(pg: PDFPage, e: SignEvidence, bold: PDFFont, reg: PDFFont) {
  const H = pg.getHeight(); const L = 56, W = pg.getWidth() - 112;
  let y = H - 64;
  pg.drawText('AMAI PARK', { x: L, y, size: 9, font: bold, color: rgb(0.79, 0.59, 0.11) });
  y -= 22;
  pg.drawText(winAnsi('RELATÓRIO DE EVIDÊNCIAS DA ASSINATURA ELETRÔNICA'), { x: L, y, size: 13, font: bold, color: NAVY });
  y -= 14;
  pg.drawText(winAnsi('Registro gerado pelo servidor no momento da assinatura. Parte integrante deste documento.'), { x: L, y, size: 8, font: reg, color: GRAY });
  y -= 10;
  pg.drawLine({ start: { x: L, y }, end: { x: L + W, y }, thickness: 1, color: NAVY });
  y -= 16;
  const rows: Array<[string, string]> = [
    ['Documento', `${e.docTitle} — versão ${e.docVersion}`],
    ['Signatário', `${e.signerName.toUpperCase()} — CPF ${e.cpfMasked}`],
    ['ID do associado', e.memberId],
    ['Passaporte nº', e.passport ?? '—'],
    ['Data e hora (servidor)', `${e.signedAtAcre} (horário do Acre) — ${e.signedAtIso} (UTC)`],
    ['Endereço IP', e.ip ?? 'não informado'],
    ['Navegador e dispositivo', e.userAgent || 'não informado'],
    ['Autenticação', e.authMethod],
    ['Texto do aceite', e.acceptText],
    ['SHA-256 do modelo oficial', e.originalSha256],
    ['SHA-256 do documento apresentado', e.presentedSha256],
    ['Identificador da assinatura', e.signatureId],
    ['Código de autenticação', e.code],
  ];
  const lw = 150, vw = W - lw - 8;
  for (const [k, v] of rows) {
    const lines = wrap(v, reg, 8.5, vw);
    const kl = wrap(k, bold, 8.5, lw - 6);
    const h = Math.max(lines.length, kl.length) * 11 + 6;
    kl.forEach((t, i) => pg.drawText(t, { x: L, y: y - i * 11, size: 8.5, font: bold, color: NAVY }));
    lines.forEach((t, i) => pg.drawText(t, { x: L + lw, y: y - i * 11, size: 8.5, font: reg, color: rgb(0.1, 0.13, 0.2) }));
    y -= h;
    pg.drawLine({ start: { x: L, y: y + 6 }, end: { x: L + W, y: y + 6 }, thickness: 0.4, color: rgb(0.83, 0.86, 0.9) });
    y -= 4;
  }
  y -= 8;
  const note = 'O SHA-256 deste arquivo final (com o quadro de assinatura e esta página) fica registrado no sistema do AMAI PARK junto com o aceite. '
    + 'Qualquer alteração no arquivo muda esse valor e é detectada.';
  wrap(note, reg, 8, W).forEach((t, i) => pg.drawText(t, { x: L, y: y - i * 10.5, size: 8, font: reg, color: GRAY }));
}
