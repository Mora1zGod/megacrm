// Termo de Aditamento do AMAI INFINITY (PDF oficial do jurídico, v21) preenchido com os dados do próprio associado (04/12/2026, pedido
// do Gabriel: "o contrato tem que ficar com os dados dele já"). Escreve por cima das linhas em branco da 1ª página (cobre o "____" com
// branco e põe o texto). As posições são as do PDF v21 (sha256 abaixo); se o jurídico trocar o arquivo, o termo sai em branco como antes
// — nunca escreve em lugar errado. O CEDENTE (representante da empresa) continua em branco: não é dado do associado.
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1';

export const ADDENDUM_V21_SHA256 = 'a80c3d550d4348005e967035cc0bcbe96564eb74dd89521c9fc9b7e661d89a6c';

export type AddendumData = {
  contrato?: string | null; firmado?: string | null; passaporte?: string | null;
  nome?: string | null; cpf?: string | null; nascimento?: string | null; rg?: string | null; rg_orgao?: string | null;
  endereco?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null; cep?: string | null;
  telefone?: string | null; email?: string | null;
};

// [campo, x inicial, x final, linha de base (de cima para baixo, em pontos)] — medido no PDF v21 (página 1, A4 595×842)
const SLOTS: Array<[keyof AddendumData, number, number, number]> = [
  ['contrato', 180.8, 237.5, 138.7], ['firmado', 309.8, 383.3, 138.7], ['passaporte', 465.5, 522.3, 138.7],
  ['nome', 70.1, 497.4, 281.9],
  ['cpf', 92.1, 190.7, 296.7], ['nascimento', 255.6, 340.8, 296.7], ['rg', 364.0, 429.8, 296.7], ['rg_orgao', 485.1, 518.0, 296.7],
  ['endereco', 124.6, 338.2, 311.5], ['numero', 357.4, 390.3, 311.5], ['bairro', 435.0, 522.6, 311.5],
  ['cidade', 109.4, 208.0, 326.3], ['uf', 230.5, 252.4, 326.3], ['cep', 279.7, 340.0, 326.3], ['telefone', 395.8, 494.7, 326.3],
  ['email', 107.4, 523.7, 341.1],
];

// a fonte padrão do PDF só tem o alfabeto latino (WinAnsi): troca o que não couber
const winAnsi = (s: string) => s.replace(/[—–]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x20-\x7e\xa0-\xff]/g, '');

export async function fillAddendum(pdf: Uint8Array, d: AddendumData): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const page = doc.getPage(0);
  const H = page.getHeight();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const [k, x0, x1, base] of SLOTS) {
    const raw = d[k];
    const text = raw == null ? '' : winAnsi(String(raw)).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const w = x1 - x0;
    let size = 9.5;
    while (size > 5.5 && font.widthOfTextAtSize(text, size) > w) size -= 0.25;
    let t = text;
    while (t.length > 1 && font.widthOfTextAtSize(t, size) > w) t = t.slice(0, -1);
    // cobre a linha "____" (e as barras da data) com branco e escreve em azul-escuro em cima
    page.drawRectangle({ x: x0 - 0.5, y: H - base - 3, width: w + 1, height: 12.5, color: rgb(1, 1, 1) });
    page.drawText(t, { x: x0, y: H - base + 0.5, size, font, color: rgb(0.04, 0.14, 0.31) });
    page.drawLine({ start: { x: x0, y: H - base - 1.6 }, end: { x: x1, y: H - base - 1.6 }, thickness: 0.4, color: rgb(0.45, 0.5, 0.58) });
  }
  return await doc.save({ useObjectStreams: false });
}
