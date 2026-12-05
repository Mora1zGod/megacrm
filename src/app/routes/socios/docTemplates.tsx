// Textos de contrato e aditivo em cláusulas (soc_doc_templates — 20261130120000_socios_textos.sql) + impressão preenchida e carteirinha.
// rascunho = edita; vigente = publicado (não muda; "Nova versão" copia); substituido = versão antiga guardada.
// Variáveis {{nome}}, {{cpf}}… são trocadas pelos dados do sócio na hora de gerar. Sem o dado, sai "________" para preencher à mão.
import { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, CopyPlus, Eye, FileSignature, Plus, Printer, Save, Send, Trash2 } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, Field, Notice } from './formParts';
import { brl, dbError, fmtDate, fmtDateTime, inputCls, type Addendum, type Dependent, type Member, type Plan } from './sociosShared';

export type BlockKind = 'titulo' | 'clausula' | 'texto' | 'assinaturas' | 'dependentes' | 'capitulo' | 'rotulo' | 'ficha' | 'meta' | 'lista' | 'direita' | 'anexo' | 'quebra' | 'sub';
export interface Block { kind: BlockKind; num?: string | null; text: string }
export interface DocTemplate {
  id: string; plan_id: string; addendum_id: string | null; kind: 'contrato' | 'aditivo'; version: number; version_label: string | null;
  status: 'rascunho' | 'vigente' | 'substituido'; title: string; subtitle: string | null; blocks: Block[]; notes: string | null;
  published_at: string | null; published_by: string | null; updated_at: string; updated_by: string | null;
}
export const TPL_COLS = 'id, plan_id, addendum_id, kind, version, version_label, status, title, subtitle, blocks, notes, published_at, published_by, updated_at, updated_by';
const STATUS_LABEL = { rascunho: 'Rascunho (editável)', vigente: 'Vigente (publicado)', substituido: 'Versão antiga' } as const;
const BLOCK_LABEL: Record<BlockKind, string> = {
  titulo: 'Título de seção', clausula: 'Cláusula', texto: 'Texto livre', assinaturas: 'Assinaturas', dependentes: 'Lista de dependentes',
  capitulo: 'Capítulo (faixa azul)', rotulo: 'Rótulo (CEDENTE…)', ficha: 'Ficha de dados (uma linha por linha)', meta: 'Linha centralizada pequena',
  lista: 'Lista (uma por linha)', direita: 'Texto à direita (local e data)', anexo: 'Título de anexo (centralizado)', quebra: 'Quebra de página', sub: 'Subtítulo (itálico)',
};

export const VARS: Array<[string, string]> = [
  ['nome', 'Nome do titular'], ['cpf', 'CPF do titular'], ['nascimento', 'Nascimento'], ['rg', 'RG'], ['rg_orgao', 'Órgão do RG'],
  ['endereco', 'Rua e número'], ['rua', 'Rua'], ['numero', 'Número'], ['bairro', 'Bairro'], ['cidade', 'Cidade'], ['uf', 'UF'], ['cep', 'CEP'], ['telefone', 'Telefone'], ['email', 'E-mail'],
  ['passaporte', 'Nº do passaporte'], ['contrato', 'Nº do contrato'], ['data_contrato', 'Data do contrato'], ['plano', 'Plano'],
  ['pessoas', 'Nº de pessoas'], ['valor', 'Valor de aquisição'], ['vigencia', 'Fim da vigência'], ['cedente', 'Cedente'], ['cedente_cnpj', 'CNPJ do cedente'],
  ['qtd_dependentes', 'Nº de dependentes ativos'], ['valor_titular', 'Manutenção do titular (aditivo)'], ['valor_dependente', 'Manutenção por dependente (aditivo)'],
  ['manutencao_total', 'Manutenção total/mês (aditivo)'], ['data_hoje', 'Data de hoje'], ['data_extenso', 'Data de hoje por extenso'],
];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const REL: Record<string, string> = { pai: 'Pai', mae: 'Mãe', sogro: 'Sogro', sogra: 'Sogra', conjuge: 'Cônjuge', filho: 'Filho(a)', outro: 'Outro' };

// ------------------------------------------------------------------ dados do sócio → variáveis
export function memberVars(m: Member, plan: Plan | null, deps: Dependent[], cpf: string | null, add: Addendum | null): Record<string, string> {
  const now = new Date(Date.now() - 5 * 3600_000);
  const active = deps.filter((d) => d.status === 'ativo');
  const cnpj = m.cedente_cnpj ?? plan?.cedente_cnpj ?? null;
  const fmtCnpj = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  const v: Record<string, string | null | undefined> = {
    nome: m.holder_name, cpf: cpf ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : null, nascimento: m.holder_birth ? fmtDate(m.holder_birth) : null,
    rg: m.holder_rg, rg_orgao: m.holder_rg_issuer, endereco: [m.address_street, m.address_number].filter(Boolean).join(', ') || m.address,
    rua: m.address_street || (m.address_number ? null : m.address), numero: m.address_number,
    bairro: m.address_district, cidade: m.address_city, uf: m.address_uf, cep: m.address_cep?.replace(/^(\d{5})(\d{3})$/, '$1-$2'),
    telefone: m.holder_phone?.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3'), email: m.holder_email,
    passaporte: m.titulo, contrato: m.titulo, data_contrato: m.contract_date ? fmtDate(m.contract_date) : null, plano: plan?.name,
    pessoas: m.people_count != null ? String(m.people_count) : null, valor: m.acquisition_cents != null ? brl(m.acquisition_cents) : null,
    vigencia: m.renewal_date ? fmtDate(m.renewal_date) : null, cedente: m.cedente_name ?? plan?.cedente_name, cedente_cnpj: cnpj ? fmtCnpj(cnpj) : null,
    qtd_dependentes: String(active.length),
    valor_titular: add?.holder_cents != null ? brl(add.holder_cents) : null, valor_dependente: add?.dependent_cents != null ? brl(add.dependent_cents) : null,
    manutencao_total: add?.holder_cents != null && add.dependent_cents != null ? brl(add.holder_cents + add.dependent_cents * active.length) : null,
    data_hoje: now.toISOString().slice(0, 10).split('-').reverse().join('/'),
    data_extenso: `${now.getUTCDate()} de ${MONTHS[now.getUTCMonth()]} de ${now.getUTCFullYear()}`,
  };
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (val != null && String(val).trim()) out[k] = String(val);
  return out;
}
// dados de exemplo para a pré-visualização no editor
export const SAMPLE_VARS: Record<string, string> = {
  nome: 'MARIA EXEMPLO DA SILVA', cpf: '000.000.000-00', nascimento: '01/01/1990', rg: '0000000', rg_orgao: 'SSP/AC', endereco: 'Rua Exemplo, 100',
  rua: 'Rua Exemplo', numero: '100', bairro: 'Centro', cidade: 'Rio Branco', uf: 'AC', cep: '69900-000', telefone: '(68) 90000-0000', email: 'exemplo@email.com', passaporte: '000',
  contrato: '000', data_contrato: '01/12/2026', plano: 'PLANO EXEMPLO', pessoas: '3', valor: 'R$ 0,00', vigencia: '01/12/2027', cedente: 'CEDENTE EXEMPLO LTDA',
  cedente_cnpj: '00.000.000/0000-00', qtd_dependentes: '2', valor_titular: 'R$ 0,00', valor_dependente: 'R$ 0,00', manutencao_total: 'R$ 0,00',
  data_hoje: '01/12/2026', data_extenso: '1 de dezembro de 2026',
};

// ------------------------------------------------------------------ HTML para imprimir
// Layout dos documentos oficiais do AMAI PARK (PDFs do jurídico, dez/2026): cabeçalho "CEDENTE · AMAI PARK | logo | CNPJ" em todas as
// páginas, título azul-marinho com linha dourada, capítulo em faixa azul, seções com sublinhado dourado, nº da cláusula em azul,
// logo bem clarinho no fundo e rodapé com "Página X de Y" (margem da página — Chrome/Edge na impressão/PDF).
// **texto** = negrito. Variável sem dado vira "________" para preencher à mão.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const bold = (h: string) => h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
function fill(text: string, vars: Record<string, string>): string {
  return bold(esc(text)).replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => (vars[k] ? `<b>${esc(vars[k])}</b>` : '<span class="blank">________________</span>')).replace(/\n/g, '<br>');
}
const fillLine = (text: string, vars: Record<string, string>) => fill(text, vars).replace(/<br>/g, ' ');

export const DOC_CSS = `
  @page { size: A4; margin: 14mm 16mm 18mm; }
  * { box-sizing: border-box; }
  body { font-family: Carlito, Lato, Calibri, "Segoe UI", Arial, sans-serif; font-size: 10.5pt; line-height: 1.42; color: #1b2433; margin: 0; }
  .pg { width: 100%; border-collapse: collapse; } .pg > thead td, .pg > tbody > tr > td { padding: 0; border: 0; }
  .hd { display: grid; grid-template-columns: 1fr auto 1fr; align-items: end; gap: 10px; border-bottom: 1px solid #d5dbe6; padding-bottom: 5px; margin-bottom: 14px; font-size: 7.5pt; font-weight: bold; color: #13306b; letter-spacing: .2px; }
  .hd .r { text-align: right; } .hd img { height: 44px; display: block; } .gold { color: #c9971c; }
  .hd.pl { grid-template-columns: auto 1fr; } .hd.pl .r { font-weight: normal; color: #8a93a6; }
  .ttl { text-align: center; margin: 4px 0 10px; } .ttl h1 { font-size: 14pt; color: #13306b; margin: 0; text-transform: uppercase; letter-spacing: .3px; }
  .ttl .s1 { font-size: 8.5pt; font-weight: bold; color: #13306b; text-transform: uppercase; margin-top: 3px; }
  .ttl .s2 { font-size: 10.5pt; font-weight: bold; color: #c9971c; text-transform: uppercase; margin-top: 3px; }
  .ttl .s3 { font-size: 8.5pt; font-style: italic; color: #5b6478; margin-top: 3px; }
  .meta { text-align: center; font-size: 8pt; letter-spacing: .2px; margin: 0 0 12px; }
  .sub { font-size: 10pt; font-weight: bold; font-style: italic; color: #13306b; margin: 11px 0 4px; break-after: avoid; }
  .rot { font-size: 9.5pt; font-weight: bold; color: #13306b; text-transform: uppercase; margin: 12px 0 4px; }
  .ficha { font-size: 9pt; margin: 0 0 10px; } .ficha div { padding: 1.5px 0; } .ficha b { font-weight: bold; }
  .cap { background: #13306b; color: #fff; text-align: center; font-weight: bold; text-transform: uppercase; font-size: 9pt; letter-spacing: .4px; padding: 3px 8px; margin: 16px 0 10px; break-after: avoid; }
  h2 { font-size: 9.5pt; color: #13306b; margin: 14px 0 7px; padding-bottom: 3px; border-bottom: 1.2px solid #c9971c; text-transform: uppercase; break-after: avoid; }
  p { margin: 0 0 7px; text-align: justify; } .cl { break-inside: avoid-page; } .cl .n { color: #1d4ed8; font-weight: bold; }
  .dir { text-align: right; margin: 18px 0 4px; }
  .anx { text-align: center; margin: 4px 0 12px; } .anx div { font-weight: bold; color: #13306b; font-size: 11pt; text-transform: uppercase; }
  .anx .a1 { color: #c9971c; font-size: 9pt; } .anx .a3 { font-weight: normal; font-style: italic; text-transform: none; color: #5b6478; font-size: 9pt; }
  ul.ls, ol.ls { margin: 2px 0 10px; padding-left: 22px; } ul.ls li, ol.ls li { margin: 0 0 4px; text-align: justify; }
  ol.ls li::marker { color: #c9971c; font-weight: bold; } ul.ck { list-style: none; padding-left: 26px; margin: 2px 0 10px; } ul.ck li { margin: 0 0 3px; }
  .blank { color: #555; } table.dp { border-collapse: collapse; width: 100%; margin: 4px 0 10px; font-size: 9.5pt; }
  table.dp th, table.dp td { border: 1px solid #b9c2d3; padding: 3px 6px; text-align: left; } table.dp th { background: #eef2f9; color: #13306b; }
  .sign { margin: 26px auto 8px; max-width: 115mm; break-inside: avoid; } .sig { text-align: center; font-size: 9.5pt; font-weight: bold; color: #13306b; margin-top: 30px; }
  .sig .line { border-top: 1px solid #1b2433; margin-bottom: 3px; }
  .brk { break-after: page; height: 0; }
  .wm { position: fixed; top: 34%; left: 0; right: 0; text-align: center; pointer-events: none; opacity: .55; } .wm img { width: 62%; }
  .doc-ct .ttl h1, .doc-ct .ttl .sx { font-size: 12pt; color: #13306b; text-transform: uppercase; margin: 0 0 4px; font-weight: bold; }
  .doc-ct h2 { border-bottom-color: #13306b; } .doc-ct .cl .n { color: #13306b; }
  .draft { position: fixed; top: 46%; left: 0; right: 0; text-align: center; font-size: 60pt; color: rgba(200,0,0,.13); transform: rotate(-24deg); font-weight: bold; pointer-events: none; }
  .ft2 { display: none; }
  @media screen { body { padding: 18px 22px; } .ft2 { display: block; border-top: 1px solid #d5dbe6; margin-top: 18px; padding-top: 6px; font-size: 7.5pt; color: #6b7487; text-align: center; } }
`;

function blockHtml(b: Block, vars: Record<string, string>, deps: Dependent[]): string {
  const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
  switch (b.kind) {
    case 'capitulo': return `<div class="cap">${fillLine(b.text, vars)}</div>`;
    case 'titulo': return `<h2>${b.num ? esc(b.num) + ' — ' : ''}${fill(b.text, vars)}</h2>`;
    case 'rotulo': return `<div class="rot">${fill(b.text, vars)}</div>`;
    case 'sub': return `<h3 class="sub">${fill(b.text, vars)}</h3>`;
    case 'meta': return `<div class="meta">${fill(b.text, vars)}</div>`;
    case 'ficha': return `<div class="ficha">${lines(b.text).map((l) => `<div>${fill(l, vars)}</div>`).join('')}</div>`;
    case 'clausula': return `<p class="cl">${b.num ? `<span class="n">${esc(b.num)} —</span> ` : ''}${fill(b.text, vars)}</p>`;
    case 'direita': return `<p class="dir">${fill(b.text, vars)}</p>`;
    case 'quebra': return '<div class="brk"></div>';
    case 'anexo': {
      const ls = lines(b.text);
      return `<div class="anx">${ls.map((l, i) => `<div class="${ls.length > 1 && i === 0 ? 'a1' : ls.length > 2 && i === ls.length - 1 ? 'a3' : ''}">${fill(l, vars)}</div>`).join('')}</div>`;
    }
    case 'lista': {
      const ls = lines(b.text);
      if (ls.every((l) => /^\(\s?\)/.test(l))) return `<ul class="ck">${ls.map((l) => `<li>${fill(l, vars)}</li>`).join('')}</ul>`;
      if (ls.every((l) => /^\d+[.)]\s/.test(l))) return `<ol class="ls">${ls.map((l) => `<li>${fill(l.replace(/^\d+[.)]\s+/, ''), vars)}</li>`).join('')}</ol>`;
      return `<ul class="ls">${ls.map((l) => `<li>${fill(l.replace(/^[-•]\s*/, ''), vars)}</li>`).join('')}</ul>`;
    }
    case 'assinaturas':
      return `<div class="sign">${lines(b.text).map((l) => `<div class="sig"><div class="line"></div>${fill(l, vars)}</div>`).join('')}</div>`;
    case 'dependentes': {
      const active = deps.filter((d) => d.status === 'ativo');
      const rows = active.length ? active.map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(REL[d.relationship] ?? d.relationship)}</td><td>${d.birth_date ? fmtDate(d.birth_date) : '—'}</td></tr>`).join('')
        : '<tr><td colspan="3">Nenhum dependente cadastrado.</td></tr>';
      return `${b.text ? `<p>${fill(b.text, vars)}</p>` : ''}<table class="dp"><thead><tr><th>Dependente</th><th>Parentesco</th><th>Nascimento</th></tr></thead><tbody>${rows}</tbody></table>`;
    }
    default: return `<p>${fill(b.text, vars)}</p>`;
  }
}

// casca comum (contrato, aditivo e política): cabeçalho repetido em toda página (thead), marca-d'água e rodapé com páginas
function docShell(o: { title: string; header: string; titleBlock: string; body: string; footerTop: string; footerBottom: string; draft: boolean; bodyClass?: string }): string {
  // rodapé na margem da página: "linha de cima \A texto Página X de Y …" ({p} e {n} viram os contadores do navegador)
  const q = (t: string) => `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const [a, rest = ''] = o.footerBottom.split('{p}');
  const [b, c = ''] = rest.split('{n}');
  const content = `${o.footerTop ? `${q(o.footerTop)} "\\A " ` : ''}${q(a)} counter(page) ${q(b)} counter(pages) ${q(c)}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(o.title)}</title><style>${DOC_CSS}
  @page { @bottom-center { content: ${content}; white-space: pre; font-family: Carlito, Lato, Calibri, Arial, sans-serif; font-size: 7.5pt; color: #2b4a8b; border-top: 0.6pt solid #b9c2d3; vertical-align: top; padding-top: 3mm; } }
  </style></head><body class="${o.bodyClass ?? ''}">
  <div class="wm"><img src="${location.origin}/docs/marca-dagua.png" alt=""></div>
  ${o.draft ? '<div class="draft">MINUTA — NÃO ASSINAR</div>' : ''}
  <table class="pg"><thead><tr><td>${o.header}</td></tr></thead><tbody><tr><td>
  ${o.titleBlock}
  ${o.body}
  <div class="ft2">${esc(o.footerTop)}${o.footerTop ? '<br>' : ''}${esc(o.footerBottom.replace(/\s*[—·-]?\s*p[áa]g(ina)?\.?\s*\{p\}\s*de\s*\{n\}\s*/i, ''))}</div>
  </td></tr></tbody></table>
  </body></html>`;
}

export function renderDocHtml(t: Pick<DocTemplate, 'title' | 'subtitle' | 'blocks' | 'version' | 'version_label' | 'status' | 'kind'>, vars: Record<string, string>, deps: Dependent[], footer: string): string {
  const draft = t.status === 'rascunho';
  if (t.kind === 'contrato') {
    // Contrato no layout do PDF oficial (Contrato_AMAI_PRIME_ANUAL_v2.2): logo à esquerda, "CEDENTE — Programa PLANO" à direita, título em
    // 3 linhas azuis, seções com traço azul-marinho, rodapé com os dados da empresa e "AMAI PARK — Contrato PLANO vX — pág. X de Y".
    const ced = vars.cedente || 'AMAI PARK LTDA';
    const plano = vars.plano || (t.subtitle ?? '').split(/\s+—\s+/)[0].replace(/^PROGRAMA\s+/i, '');
    const lines = [t.title, ...(t.subtitle ?? '').split(/\n|\s+—\s+/)].map((x) => x.trim()).filter(Boolean);
    return docShell({
      title: t.title, draft, bodyClass: 'doc-ct',
      header: `<div class="hd pl"><img src="${location.origin}/docs/logo.png" alt="AMAI Park"><div class="r">${esc(ced)} — Programa ${esc(plano)}</div></div>`,
      titleBlock: `<div class="ttl">${lines.map((l, i) => (i === 0 ? `<h1>${esc(l)}</h1>` : `<div class="sx">${esc(l)}</div>`)).join('')}</div>`,
      body: t.blocks.map((b) => blockHtml(b, vars, deps)).join('\n'),
      footerTop: `${ced}${vars.cedente_cnpj ? ` — CNPJ ${vars.cedente_cnpj}` : ''} — Rodovia AC-40, Km 18,5, Zona Rural, Senador Guiomard/AC — www.amaipark.com — (68) 98484-0716`,
      footerBottom: `AMAI PARK — Contrato ${plano}${t.version_label ? ` ${t.version_label}` : ''}${draft ? ' — MINUTA' : ''} — pág. {p} de {n}`,
    });
  }
  const subs = (t.subtitle ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  const subHtml = subs.map((x, i) => `<div class="${subs.length > 1 && i === subs.length - 1 ? 's2' : 's1'}">${esc(x)}</div>`).join('');
  const left = vars.cedente ? `${esc(vars.cedente)} · <span class="gold">AMAI PARK</span>` : '<span class="gold">AMAI PARK</span>';
  const header = `<div class="hd"><div>${left}</div><img src="${location.origin}/docs/logo.png" alt="AMAI Park"><div class="r">${vars.cedente_cnpj ? `CNPJ ${esc(vars.cedente_cnpj)}` : ''}</div></div>`;
  const docName = `${t.kind === 'aditivo' ? 'Aditamento' : 'Contrato'}${t.version_label ? ` — ${t.version_label}` : ` — versão ${t.version}`}${draft ? ' — MINUTA' : ''}`;
  return docShell({
    title: t.title, header, draft,
    titleBlock: `<div class="ttl"><h1>${esc(t.title)}</h1>${subHtml}</div>`,
    body: t.blocks.map((b) => blockHtml(b, vars, deps)).join('\n'),
    footerTop: footer, footerBottom: `${docName} · Página {p} de {n} · Rubricas: ________ ________`,
  });
}

// Política de privacidade / regimento (texto do CMS do site) no mesmo layout. Marcação simples, uma por parágrafo:
//   "## TÍTULO" seção · "- item" lista · "> texto" linha centralizada em itálico · "= TEXTO" linha centralizada em negrito
//   "**negrito**" · linhas comuns = parágrafo (linha em branco separa parágrafos).
export function policyBlocks(body: string): Block[] {
  const out: Block[] = [];
  let list: string[] = []; let para: string[] = [];
  const flush = () => {
    if (list.length) { out.push({ kind: 'lista', text: list.join('\n') }); list = []; }
    if (para.length) { out.push({ kind: 'texto', text: para.join(' ') }); para = []; }
  };
  for (const raw of body.split('\n')) {
    const l = raw.trim();
    if (!l) { flush(); continue; }
    if (l.startsWith('## ')) { flush(); out.push({ kind: 'titulo', text: l.slice(3) }); continue; }
    if (l.startsWith('### ')) { flush(); out.push({ kind: 'sub', text: l.slice(4) }); continue; }
    if (/^[-•]\s/.test(l)) { if (para.length) { out.push({ kind: 'texto', text: para.join(' ') }); para = []; } list.push(l.replace(/^[-•]\s*/, '')); continue; }
    if (l.startsWith('> ')) { flush(); out.push({ kind: 'meta', text: l.slice(2) }); continue; }
    if (l.startsWith('= ')) { flush(); out.push({ kind: 'anexo', text: l.slice(2) }); continue; }
    if (list.length) { list[list.length - 1] += ' ' + l; continue; }
    para.push(l);
  }
  flush();
  return out;
}

export function renderPolicyHtml(doc: { title: string; subtitle?: string; version?: string; body: string; header_right?: string; footer?: string }, origin = location.origin): string {
  const subs = (doc.subtitle ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  const header = `<div class="hd pl"><img src="${origin}/docs/logo.png" alt="AMAI Park"><div class="r">${esc(doc.header_right ?? '')}</div></div>`;
  const titleBlock = `<div class="ttl"><h1>${esc(doc.title)}</h1>${subs.map((x, i) => `<div class="${i === subs.length - 1 && /^vers/i.test(x) ? 's3' : 's1'}" style="${i === 0 && subs.length > 1 ? 'font-size:11pt' : ''}">${esc(x)}</div>`).join('')}</div>`;
  const body = policyBlocks(doc.body).map((b) => blockHtml(b, {}, [])).join('\n');
  const ft = (doc.footer ?? '').split('\n');
  return docShell({ title: doc.title, header, titleBlock, body, draft: false,
    footerTop: ft.length > 1 ? ft[0] : '', footerBottom: `${ft.length > 1 ? ft[1] : ft[0] || doc.title} — pág. {p} de {n}` });
}

export function printHtml(html: string) {
  const w = window.open('', '_blank');
  if (!w) { toast.error('O navegador bloqueou a janela. Libere pop-ups para o CRM e tente de novo.'); return; }
  w.document.open(); w.document.write(html); w.document.close();
  w.onload = () => { w.focus(); w.print(); };
}

// ------------------------------------------------------------------ carteirinha (titular + dependentes ativos)
// Carteirinha no modelo oficial do AMAI (cartão RFID 85,6 × 54 mm): frente = arte, verso = arte com nome/plano, código e QR Code.
// Uma face por página (@page do tamanho do cartão) — é o que a impressora de cartão espera (frente, verso, frente, verso…).
// Código: titular = nº do passaporte; dependentes = nº-1, nº-2… (na ordem de cadastro). Sem nº de passaporte não imprime.
export function cardCodes(m: Member, deps: Dependent[]): { name: string; role: string; code: string }[] {
  if (!m.titulo) return [];
  const active = deps.filter((d) => d.status === 'ativo');
  return [{ name: m.holder_name, role: 'Titular', code: m.titulo },
    ...active.map((d, i) => ({ name: d.name, role: REL[d.relationship] ?? 'Dependente', code: `${m.titulo}-${i + 1}` }))];
}
function qrSvg(text: string): string {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}
export function cardsHtml(m: Member, plan: Plan | null, deps: Dependent[]): string {
  const base = location.origin;
  const people = cardCodes(m, deps);
  const valid = m.renewal_date ? `Validade ${fmtDate(m.renewal_date)}` : '';
  const face = (p: { name: string; role: string; code: string }) => `
    <section class="face"><img class="bg" src="${base}/site/cartao/frente.jpg" alt=""></section>
    <section class="face"><img class="bg" src="${base}/site/cartao/verso.jpg" alt="">
      <div class="who"><b style="font-size:${p.name.length <= 26 ? 9 : p.name.length <= 34 ? 7.4 : p.name.length <= 40 ? 6.4 : 5.6}pt">${esc(p.name)}</b><span>${esc(p.role)} · ${esc(plan?.name ?? 'Sócio')}${valid ? ' · ' + esc(valid) : ''}</span></div>
      <div class="code">${esc(p.code)}</div>
      <div class="qr">${qrSvg(p.code)}</div>
    </section>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Carteirinhas — ${esc(m.holder_name)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@600;700&display=swap" rel="stylesheet"><style>
  @page { size: 85.6mm 54mm; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body { font-family: 'Fredoka', 'Arial Rounded MT Bold', Arial, sans-serif; }
  .face { position: relative; width: 85.6mm; height: 54mm; overflow: hidden; break-after: page; page-break-after: always; }
  .face:last-child { break-after: auto; page-break-after: auto; }
  .bg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .who { position: absolute; left: 5.2%; top: 65.9%; width: 68.3%; height: 12.5%; border-radius: 999px; border: .35mm solid #9ED3FF;
         background: linear-gradient(180deg, #0A5BD0 0%, #003A93 100%); color: #fff; display: flex; flex-direction: column; justify-content: center;
         padding: 0 4mm; line-height: 1.05; }
  .who b { font-size: 9pt; font-weight: 700; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .who span { font-size: 5.6pt; font-weight: 600; opacity: .95; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .code { position: absolute; left: 40.5%; top: 81.2%; width: 28.2%; height: 7.1%; display: flex; align-items: center; justify-content: center;
          color: #0B2A6E; font-weight: 700; font-size: 11pt; letter-spacing: .2mm; white-space: nowrap; }
  .qr { position: absolute; left: 77.6%; top: 59.9%; width: 14.2%; aspect-ratio: 1; }
  .qr svg { width: 100%; height: 100%; display: block; }
  @media screen { body { background: #e9eef6; padding: 8mm; } .face { margin: 0 auto 6mm; box-shadow: 0 2px 10px rgba(0,0,0,.2); border-radius: 3.2mm; } }
  </style></head><body>${people.map(face).join('')}</body></html>`;
}

// ------------------------------------------------------------------ editor
export function TemplateEditor({ planId, kind, addendumId, canEdit, canPublish, defaultTitle, nameOf }: {
  planId: string; kind: 'contrato' | 'aditivo'; addendumId?: string | null; canEdit: boolean; canPublish: boolean; defaultTitle: string; nameOf: (u: string | null) => string;
}) {
  const [list, setList] = useState<DocTemplate[] | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DocTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'publicar' | 'descartar' | null>(null);
  async function load(keep?: string) {
    let q = getSupabase().from('soc_doc_templates').select(TPL_COLS).eq('plan_id', planId).eq('kind', kind).order('version', { ascending: false });
    q = addendumId ? q.eq('addendum_id', addendumId) : q.is('addendum_id', null);
    const { data, error } = await q;
    if (error) { toast.error('Não foi possível carregar o texto', { description: dbError(error.message) }); setList([]); return; }
    const rows = (data ?? []) as DocTemplate[];
    setList(rows);
    const pick = rows.find((r) => r.id === keep) ?? rows.find((r) => r.status === 'rascunho') ?? rows.find((r) => r.status === 'vigente') ?? rows[0] ?? null;
    setSelId(pick?.id ?? null); setDraft(pick ? structuredClone(pick) : null);
  }
  useEffect(() => { void load(); }, [planId, kind, addendumId]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list?.find((r) => r.id === selId) ?? null;
  const editable = canEdit && sel?.status === 'rascunho';
  const dirty = useMemo(() => !!sel && !!draft && JSON.stringify(draft) !== JSON.stringify(sel), [sel, draft]);
  const hasDraft = !!list?.some((r) => r.status === 'rascunho');

  async function create() {
    setBusy(true);
    const { data, error } = await getSupabase().from('soc_doc_templates').insert({ plan_id: planId, addendum_id: addendumId ?? null, kind, title: defaultTitle, blocks: [
      { kind: 'titulo', num: '1', text: 'DO OBJETO' }, { kind: 'clausula', num: '1.1', text: 'Escreva aqui a cláusula. Use {{nome}}, {{cpf}}… para os dados do sócio.' },
      { kind: 'texto', text: 'Senador Guiomard/AC, {{data_extenso}}.' }, { kind: 'assinaturas', text: 'CEDENTE — {{cedente}}\nCESSIONÁRIO(A) — {{nome}}' },
    ] }).select('id').single();
    setBusy(false);
    if (error) { toast.error('Não foi possível criar', { description: dbError(error.message) }); return; }
    void load((data as { id: string }).id);
  }
  async function save() {
    if (!draft || !sel) return;
    if (!draft.title.trim()) { toast.error('Informe o título.'); return; }
    setBusy(true);
    const { data, error } = await getSupabase().from('soc_doc_templates')
      .update({ title: draft.title.trim(), subtitle: draft.subtitle?.trim() || null, version_label: draft.version_label?.trim() || null, notes: draft.notes?.trim() || null, blocks: draft.blocks })
      .eq('id', sel.id).eq('updated_at', sel.updated_at).select(TPL_COLS);
    setBusy(false);
    if (error) { toast.error('Não foi possível salvar', { description: dbError(error.message) }); return; }
    if (!data?.length) { toast.error('Outra pessoa alterou este texto. Recarregando…'); void load(sel.id); return; }
    toast.success('Texto salvo'); void load(sel.id);
  }
  async function newVersion() {
    if (!sel) return;
    setBusy(true);
    const { data, error } = await getSupabase().rpc('soc_template_new_version', { p_id: sel.id });
    setBusy(false);
    if (error) { toast.error('Não foi possível criar a versão', { description: dbError(error.message) }); return; }
    toast.success('Rascunho da nova versão criado — edite e publique'); void load(data as string);
  }
  async function publish() {
    if (!sel) return;
    setBusy(true);
    const { error } = await getSupabase().rpc('soc_template_publish', { p_id: sel.id });
    setBusy(false); setConfirm(null);
    if (error) { toast.error('Não foi possível publicar', { description: dbError(error.message) }); return; }
    toast.success('Versão publicada'); void load(sel.id);
  }
  async function discard() {
    if (!sel) return;
    const { error } = await getSupabase().from('soc_doc_templates').delete().eq('id', sel.id);
    setConfirm(null);
    if (error) { toast.error('Não foi possível descartar', { description: dbError(error.message) }); return; }
    toast.success('Rascunho descartado'); void load();
  }
  const setBlock = (i: number, p: Partial<Block>) => draft && setDraft({ ...draft, blocks: draft.blocks.map((b, j) => (j === i ? { ...b, ...p } : b)) });
  const move = (i: number, d: number) => { if (!draft) return; const l = [...draft.blocks]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; setDraft({ ...draft, blocks: l }); };
  const insertAt = (i: number, k: BlockKind) => { if (!draft) return; const l = [...draft.blocks]; l.splice(i, 0, { kind: k, num: k === 'clausula' || k === 'titulo' ? '' : null, text: '' }); setDraft({ ...draft, blocks: l }); };
  const preview = () => draft && printHtml(renderDocHtml(draft, SAMPLE_VARS, [], 'PRÉ-VISUALIZAÇÃO com dados de exemplo'));

  const label = kind === 'aditivo' ? 'aditivo' : 'contrato';
  if (list === null) return <Card title={`Texto do ${label}`} icon={<FileSignature className="h-4 w-4" />}><div className="text-sm text-[var(--color-text-muted)]">Carregando…</div></Card>;
  return (
    <Card title={`Texto do ${label}`} icon={<FileSignature className="h-4 w-4" />}
      actions={list.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Versão" className={`${inputCls} h-9 w-auto`} value={selId ?? ''} onChange={(e) => { const r = list.find((x) => x.id === e.target.value) ?? null; setSelId(r?.id ?? null); setDraft(r ? structuredClone(r) : null); }}>
            {list.map((r) => <option key={r.id} value={r.id}>v{r.version}{r.version_label ? ` (${r.version_label})` : ''} — {STATUS_LABEL[r.status]}</option>)}
          </select>
          <Button size="sm" variant="outline" onClick={preview} disabled={!draft}><Eye className="h-3.5 w-3.5" /> Pré-visualizar</Button>
        </div>
      )}>
      {list.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-[var(--color-text-secondary)]">Ainda não há texto do {label} no CRM.</p>
          {canEdit && <Button size="sm" onClick={() => void create()} loading={busy}><Plus className="h-3.5 w-3.5" /> Começar o texto</Button>}
        </div>
      ) : draft && sel && (
        <div className="flex flex-col gap-3">
          <Notice tone={sel.status === 'rascunho' ? 'warn' : 'info'}>
            {sel.status === 'rascunho' ? <>Rascunho: pode editar à vontade. Para valer, clique em <b>Publicar</b>{kind === 'aditivo' ? ' (só o jurídico)' : ''}. Impressões saem com a marca “MINUTA”.</>
              : sel.status === 'vigente' ? <>Versão publicada em {sel.published_at ? fmtDateTime(sel.published_at) : '—'}{sel.published_by ? ` por ${nameOf(sel.published_by)}` : ''}. Não muda mais: para alterar, clique em <b>Nova versão</b>.</>
              : <>Versão antiga, guardada como estava. Documentos gerados com ela continuam valendo.</>}
          </Notice>
          <div className="grid gap-3 @min-[700px]/pe:grid-cols-2">
            <Field label="Título"><input className={inputCls} value={draft.title} maxLength={200} disabled={!editable} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
            <Field label="Subtítulo"><input className={inputCls} value={draft.subtitle ?? ''} maxLength={300} disabled={!editable} onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })} /></Field>
            <Field label="Rótulo da versão" help="Ex.: v2.3, minuta dez/2026"><input className={inputCls} value={draft.version_label ?? ''} maxLength={40} disabled={!editable} onChange={(e) => setDraft({ ...draft, version_label: e.target.value })} /></Field>
            <Field label="Observações internas"><input className={inputCls} value={draft.notes ?? ''} maxLength={2000} disabled={!editable} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></Field>
          </div>
          {editable && (
            <details className="rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
              <summary className="cursor-pointer font-medium text-[var(--color-text-primary)]">Campos automáticos (clique para ver)</summary>
              <div className="mt-2 flex flex-wrap gap-1.5">{VARS.map(([k, l]) => <code key={k} title={l} className="rounded bg-[var(--color-surface)] px-1.5 py-0.5">{`{{${k}}}`}</code>)}</div>
              <p className="mt-1.5">Escreva o campo entre chaves duplas no texto. Na impressão ele vira o dado do sócio.</p>
            </details>
          )}
          <ol className="flex flex-col gap-2">
            {draft.blocks.map((b, i) => (
              <li key={i} className={`rounded-[var(--radius-control)] border border-[var(--color-border-soft)] p-2 ${b.kind === 'titulo' ? 'bg-[var(--color-accent-subtle)]' : 'bg-[var(--color-surface)]'}`}>
                {editable ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select aria-label={`Tipo do bloco ${i + 1}`} className={`${inputCls} h-8 w-auto text-xs`} value={b.kind} onChange={(e) => setBlock(i, { kind: e.target.value as BlockKind })}>
                        {Object.entries(BLOCK_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                      {(b.kind === 'titulo' || b.kind === 'clausula') && <input aria-label={`Número do bloco ${i + 1}`} className={`${inputCls} h-8 w-20 text-xs`} placeholder="Nº" value={b.num ?? ''} maxLength={20} onChange={(e) => setBlock(i, { num: e.target.value })} />}
                      <span className="ml-auto flex gap-1">
                        <button type="button" aria-label="Subir" className="grid h-7 w-7 place-items-center rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label="Descer" className="grid h-7 w-7 place-items-center rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30" disabled={i === draft.blocks.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label="Inserir cláusula abaixo" title="Inserir cláusula abaixo" className="grid h-7 w-7 place-items-center rounded hover:bg-[var(--color-surface-hover)]" onClick={() => insertAt(i + 1, 'clausula')}><Plus className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label="Apagar bloco" className="grid h-7 w-7 place-items-center rounded text-[var(--color-error)] hover:bg-[var(--color-surface-hover)]" onClick={() => setDraft({ ...draft, blocks: draft.blocks.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></button>
                      </span>
                    </div>
                    <textarea aria-label={`Texto do bloco ${i + 1}`} className={`${inputCls} min-h-[44px] py-1.5 text-sm leading-relaxed`} rows={Math.min(14, Math.max(b.kind === 'titulo' ? 1 : 2, Math.ceil(b.text.length / 110) + (b.text.match(/\n/g)?.length ?? 0)))}
                      value={b.text} maxLength={8000} onChange={(e) => setBlock(i, { text: e.target.value })}
                      placeholder={b.kind === 'assinaturas' ? 'Uma assinatura por linha (ex.: CEDENTE — {{cedente}})' : b.kind === 'dependentes' ? 'Texto antes da tabela (opcional)' : ''} />
                  </div>
                ) : (
                  <p className={`whitespace-pre-line text-sm ${b.kind === 'titulo' ? 'font-semibold uppercase text-[var(--color-text-primary)]' : 'text-[var(--color-text-secondary)]'}`}>
                    {b.num ? <b className="text-[var(--color-text-primary)]">{b.num} — </b> : null}{b.kind === 'dependentes' ? `[Tabela de dependentes] ${b.text}` : b.kind === 'assinaturas' ? `[Assinaturas] ${b.text}` : b.text}
                  </p>
                )}
              </li>
            ))}
          </ol>
          {editable && (
            <div className="flex flex-wrap gap-2">
              {(['clausula', 'titulo', 'texto', 'dependentes', 'assinaturas'] as BlockKind[]).map((k) => (
                <Button key={k} size="sm" variant="outline" onClick={() => insertAt(draft.blocks.length, k)}><Plus className="h-3.5 w-3.5" /> {BLOCK_LABEL[k]}</Button>
              ))}
            </div>
          )}
          <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-surface)] pt-3">
            {editable && dirty && <span className="mr-auto text-xs font-medium text-[var(--color-warning)]">Alterações não salvas</span>}
            {editable && <Button variant="ghost" onClick={() => setConfirm('descartar')}><Trash2 className="h-4 w-4" /> Descartar rascunho</Button>}
            {editable && <Button variant="outline" onClick={() => void save()} disabled={!dirty} loading={busy}><Save className="h-4 w-4" /> Salvar</Button>}
            {editable && canPublish && <Button onClick={() => (dirty ? toast.error('Salve antes de publicar.') : setConfirm('publicar'))}><Send className="h-4 w-4" /> Publicar</Button>}
            {sel.status !== 'rascunho' && canEdit && !hasDraft && <Button onClick={() => void newVersion()} loading={busy}><CopyPlus className="h-4 w-4" /> Nova versão</Button>}
          </div>
        </div>
      )}
      {confirm && sel && (
        <Dialog open onClose={() => setConfirm(null)} title={confirm === 'publicar' ? `Publicar ${label} v${sel.version}?` : 'Descartar o rascunho?'}>
          <p className="text-sm text-[var(--color-text-secondary)]">
            {confirm === 'publicar' ? 'A partir de agora os documentos saem com este texto. A versão anterior fica guardada como “versão antiga”. Depois de publicado, o texto não muda (só por nova versão).'
              : 'O rascunho é apagado. As versões publicadas não mudam.'}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(null)}>Cancelar</Button>
            {confirm === 'publicar' ? <Button onClick={() => void publish()} loading={busy}>Publicar</Button> : <Button variant="destructive" onClick={() => void discard()}>Descartar</Button>}
          </div>
        </Dialog>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ gerar documentos do sócio
export function MemberDocsGenerator({ member, plan, deps, addendum, canCpf }: { member: Member; plan: Plan | null; deps: Dependent[]; addendum: Addendum | null; canCpf: boolean }) {
  const [tpls, setTpls] = useState<DocTemplate[]>([]);
  const cardBlock = !member.titulo ? 'Sem nº de passaporte: informe o nº antes de imprimir a carteirinha.'
    : ['encerrado', 'rescindido', 'transferido'].includes(member.contract_status) ? 'Contrato encerrado, rescindido ou transferido: não imprime carteirinha.' : '';
  useEffect(() => {
    if (!member.plan_id) return;
    void getSupabase().from('soc_doc_templates').select(TPL_COLS).eq('plan_id', member.plan_id).in('status', ['vigente', 'rascunho']).order('version', { ascending: false })
      .then(({ data }) => setTpls((data ?? []) as DocTemplate[]));
  }, [member.plan_id]);
  const pick = (kind: 'contrato' | 'aditivo') => {
    const l = tpls.filter((t) => t.kind === kind && (kind === 'contrato' || t.addendum_id === addendum?.id));
    return l.find((t) => t.status === 'vigente') ?? l.find((t) => t.status === 'rascunho') ?? null;
  };
  const contrato = pick('contrato'); const aditivo = addendum ? pick('aditivo') : null;
  async function gen(t: DocTemplate) {
    let cpf: string | null = null;
    if (canCpf) {
      const { data } = await getSupabase().rpc('soc_member_cpf', { p_member: member.id });
      cpf = (data as string | null) ?? null;
    }
    printHtml(renderDocHtml(t, memberVars(member, plan, deps, cpf, addendum), deps, `${member.holder_name}${member.titulo ? ` · Nº ${member.titulo}` : ''}`));
  }
  return (
    <div className="mb-4 flex flex-col gap-2 rounded-[var(--radius-control)] bg-[var(--color-surface-raised)] p-3">
      <p className="text-sm font-semibold text-[var(--color-text-primary)]">Gerar para imprimir / assinar</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!contrato} title={contrato ? undefined : 'Este plano ainda não tem o texto do contrato (Planos → Contrato)'} onClick={() => contrato && void gen(contrato)}>
          <Printer className="h-3.5 w-3.5" /> Contrato preenchido{contrato?.status === 'rascunho' ? ' (minuta)' : ''}
        </Button>
        {addendum && (
          <Button size="sm" variant="outline" disabled={!aditivo} title={aditivo ? undefined : 'O aditivo ainda não tem texto (Planos → Aditivo)'} onClick={() => aditivo && void gen(aditivo)}>
            <Printer className="h-3.5 w-3.5" /> Aditivo preenchido{aditivo?.status === 'rascunho' ? ' (minuta)' : ''}
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={!!cardBlock} title={cardBlock || undefined} onClick={() => printHtml(cardsHtml(member, plan, deps))}><Printer className="h-3.5 w-3.5" /> Carteirinhas</Button>
      </div>
      {cardBlock && <p className="text-xs text-[var(--color-text-muted)]">Carteirinha: {cardBlock}</p>}
      {!canCpf && <p className="text-xs text-[var(--color-text-muted)]">Sem a permissão “Ver CPF completo”, o CPF sai em branco para preencher à mão.</p>}
    </div>
  );
}

