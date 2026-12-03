#!/usr/bin/env node
// =============================================================================
// Agente TEF do PDV AMAI Park — Getcard / Scope "Gerenciador Troca de Arquivos"
// -----------------------------------------------------------------------------
// Roda no computador do caixa (Windows) ao lado do Gerenciador Troca de Arquivos Cliente (que fala com o pinpad).
// O CRM (navegador) chama http://127.0.0.1:7171 e este agente traduz para a troca de arquivos do manual
// "Troca de Arquivos — Especificação Técnica v1.00 (29/06/2026)":
//   Req\intpos.001 (gravado como intpos.tmp e renomeado) → Resp\intpos.sts (até 7 s) → Resp\intpos.001 (sem limite)
//   Comandos: ATV (ativo?) · CRT (venda) · CNF (confirma a última) · NCN (desfaz a última) · CNC (cancela venda já confirmada)
// Regras do manual seguidas aqui:
//   * 1 transação por vez; antes de um CRT novo a anterior pendente é CONFIRMADA (venda com vários cartões, item 5.8).
//   * O estado das transações fica em disco (state.json) — queda de energia não perde o que falta confirmar (5.4/5.8).
//   * O agente nunca decide sozinho o status final: quem manda CNF/NCN é o CRM (depois de gravar ou não a venda).
//   * Linhas "AAA-BBB = conteúdo", CRLF, só ASCII 20h–7Eh; campos desconhecidos são ignorados.
// Sem dependências: só Node 18+.  Uso:  node agent.js   (config em config.json ao lado)
// =============================================================================
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const CFG_FILE = path.join(DIR, 'config.json');
const STATE_FILE = path.join(DIR, 'state.json');
const LOG_FILE = path.join(DIR, 'agent.log');
const VERSION = '1.0.0';

// ------------------------------------------------------------------ configuração
const DEFAULTS = {
  port: 7171,
  tefDir: 'C:\\TEF_DIAL',                   // pasta do Gerenciador (manual 4.5); tem Req e Resp
  allowedOrigins: ['https://crm.amaipark.com'],
  token: '',                                 // gerado na 1ª execução — colar no CRM (PDV → Configurações → TEF)
  automationCompany: 'AMAI PARK LTDA',       // 716-000
  automationName: 'MegaCRM PDV',             // 735-000
  automationVersion: VERSION,                // 736-000
  certificationCode: '',                     // 738-000 (dado pela Getcard na certificação)
  capabilities: '',                          // 706-000 (valor combinado com a Getcard na homologação — vazio = não envia)
  interfaceVersion: '100',                   // 733-000 (v1.00)
};
function loadCfg() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { /* 1ª vez */ }
  const cfg = { ...DEFAULTS, ...c };
  if (!cfg.token) { cfg.token = crypto.randomBytes(24).toString('hex'); }
  fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2));
  return cfg;
}
const cfg = loadCfg();
const REQ = path.join(cfg.tefDir, 'Req');
const RESP = path.join(cfg.tefDir, 'Resp');

// ------------------------------------------------------------------ estado em disco
// pending = transação aprovada ainda NÃO confirmada (CNF) nem desfeita (NCN). confirmed = últimas confirmadas (para CNC).
function loadState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return { seq: 0, pending: null, confirmed: [] }; } }
function saveState(s) { const tmp = STATE_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(s, null, 2)); fs.renameSync(tmp, STATE_FILE); }
let state = loadState();

function log(...a) {
  // nunca registra número de cartão: o 740-000 já vem mascarado e não é guardado no log
  const line = `${new Date().toISOString()} ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`;
  try { fs.appendFileSync(LOG_FILE, line); } catch { /* ok */ }
  process.stdout.write(line);
}

// ------------------------------------------------------------------ arquivos do TEF
const ascii = (v) => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function clearResp() {
  try { for (const f of fs.readdirSync(RESP)) { try { fs.unlinkSync(path.join(RESP, f)); } catch { /* antivírus segurando: tenta de novo depois */ } } } catch { /* pasta ainda não existe */ }
}
function writeReq(fields) {
  const body = fields.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k} = ${ascii(v)}`).join('\r\n') + '\r\n';
  const tmp = path.join(REQ, 'intpos.tmp');
  const fd = fs.openSync(tmp, 'w');
  fs.writeSync(fd, body); fs.fsyncSync(fd); fs.closeSync(fd);          // 5.10.1: grava temporário, esvazia o cache, renomeia
  fs.renameSync(tmp, path.join(REQ, 'intpos.001'));
}
async function readFileRetry(p) {
  for (let i = 0; i < 20; i++) {                                         // 5.10.2: antivírus pode segurar o arquivo
    try { return fs.readFileSync(p, 'latin1'); } catch (e) { if (e.code === 'ENOENT') return null; await sleep(100); }
  }
  return null;
}
function parse(text) {
  const f = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(\d{3}-\d{3}) = (.*)$/.exec(raw);
    if (m) f[m[1]] = m[2];
  }
  return f;
}
async function waitFile(name, id, timeoutMs) {
  const p = path.join(RESP, name);
  const end = timeoutMs ? Date.now() + timeoutMs : Infinity;
  while (Date.now() < end) {
    const t = await readFileRetry(p);
    if (t && /999-999 = /.test(t)) {
      const f = parse(t);
      if (f['001-000'] === String(id)) return f;
      // outro id = resto de operação antiga: ignora e continua esperando (manual: "inconsistência" → volta a aguardar)
    }
    await sleep(250);                                                    // 5.10.3: no máx. 4 consultas por segundo
  }
  return null;
}
function nextId() { state.seq = (state.seq % 9999999999) + 1; saveState(state); return state.seq; }

let busy = false;                                                        // 1 operação por vez
async function run(cmd, fields, { needResponse }) {
  if (busy) { const e = new Error('Já existe uma operação no pinpad. Aguarde.'); e.status = 409; throw e; }
  busy = true;
  try {
    const id = nextId();
    clearResp();
    writeReq([['000-000', cmd], ['001-000', id], ...fields, ['999-999', '0']]);
    const sts = await waitFile('intpos.sts', id, 7000);
    if (!sts) { const e = new Error('TEF não responde'); e.status = 503; throw e; }
    if (!needResponse) { clearResp(); return { id }; }
    const resp = await waitFile('intpos.001', id, 0);
    clearResp();                                                         // a Automação apaga o que leu da pasta Resp
    return { id, resp };
  } finally { busy = false; }
}
const common = () => [
  ['716-000', cfg.automationCompany], ['733-000', cfg.interfaceVersion], ['735-000', cfg.automationName],
  ['736-000', cfg.automationVersion], ['738-000', cfg.certificationCode], ['706-000', cfg.capabilities],
];
function receipt(f, prefix, sizeKey) {
  const n = Number(f[sizeKey] || 0); const out = [];
  for (let i = 1; i <= n; i++) out.push(String(f[`${prefix}-${String(i).padStart(3, '0')}`] ?? '').replace(/^"|"$/g, ''));
  return out.join('\n');
}
function summarize(f) {
  return {
    status: f['009-000'], message: f['030-000'] || '', nsu: f['012-000'] || '', auth: f['013-000'] || f['602-000'] || '',
    brand: f['040-000'] || '', network: f['010-000'] || '', control: f['027-000'] || '', date: f['022-000'] || '', time: f['023-000'] || '',
    installments: Number(f['018-000'] || 1), needsConfirm: f['729-000'] ? f['729-000'] === '2' : Number(f['028-000'] || 0) > 0,
    amount_cents: Number(f['003-000'] || 0),
    receipt_customer: receipt(f, '713', '712-000') || receipt(f, '029', '028-000'),
    receipt_merchant: receipt(f, '715', '714-000') || receipt(f, '029', '028-000'),
  };
}

async function confirmPending() {
  const p = state.pending;
  if (!p) return;
  await run('CNF', [['010-000', p.network], ['027-000', p.control], ...common()], { needResponse: false });
  state.confirmed = [{ ...p, confirmedAt: new Date().toISOString() }, ...state.confirmed].slice(0, 50);
  state.pending = null; saveState(state);
  log('CNF', { nsu: p.nsu, ref: p.reference });
}
async function undoPending() {
  const p = state.pending;
  if (!p) return;
  await run('NCN', [['010-000', p.network], ['027-000', p.control], ...common()], { needResponse: false });
  state.pending = null; saveState(state);
  log('NCN', { nsu: p.nsu, ref: p.reference });
}

// ------------------------------------------------------------------ ações do contrato (docs/TEF-agente.md)
async function payment(b) {
  const cents = Math.round(Number(b.amount_cents));
  if (!Number.isFinite(cents) || cents <= 0 || cents > 99999999) { const e = new Error('Valor inválido.'); e.status = 400; throw e; }
  // venda com vários cartões (5.8): a anterior aprovada é confirmada antes de começar a próxima
  if (state.pending) await confirmPending();
  const credit = b.type === 'credito';
  const parcelas = credit ? Math.max(1, Math.min(18, Number(b.installments) || 1)) : 1;
  const { resp } = await run('CRT', [
    ['003-000', cents], ['004-000', '0'],
    ['731-000', credit ? '1' : '2'], ['732-000', parcelas > 1 ? '3' : '1'], ...(parcelas > 1 ? [['018-000', parcelas]] : []),
    ['749-000', '1'], ...common(),
  ], { needResponse: true });
  const s = summarize(resp);
  if (s.status !== '0') { log('CRT negada', { msg: s.message, ref: b.reference }); return { approved: false, message: s.message || 'Transação negada.' }; }
  if (s.needsConfirm) { state.pending = { ...s, reference: b.reference || '', at: new Date().toISOString(), receipt_customer: undefined, receipt_merchant: undefined }; saveState(state); }
  else { state.confirmed = [{ ...s, reference: b.reference || '', receipt_customer: undefined, receipt_merchant: undefined }, ...state.confirmed].slice(0, 50); saveState(state); }
  log('CRT aprovada', { nsu: s.nsu, brand: s.brand, cents: s.amount_cents || cents, ref: b.reference });
  return { approved: true, nsu: s.nsu, auth: s.auth, brand: s.brand, installments: s.installments, message: s.message,
    receipt_customer: s.receipt_customer, receipt_merchant: s.receipt_merchant };
}
async function confirm(b) {
  if (state.pending && (!b.nsu || state.pending.nsu === b.nsu)) await confirmPending();
  return { ok: true };
}
async function cancel(b) {
  if (state.pending && state.pending.nsu === b.nsu) { await undoPending(); return { ok: true, mode: 'desfeita' }; }
  const t = state.confirmed.find((x) => x.nsu === b.nsu);
  if (!t) { const e = new Error('NSU não encontrado neste caixa. Faça o cancelamento pela função administrativa do pinpad.'); e.status = 404; throw e; }
  // CNC: cancelamento de venda já confirmada — o operador segue as telas do pinpad
  const { resp } = await run('CNC', [
    ['003-000', t.amount_cents || b.amount_cents], ['004-000', '0'], ['010-000', t.network], ['012-000', t.nsu], ['013-000', t.auth],
    ['022-000', t.date], ['023-000', t.time], ['027-000', t.control], ...common(),
  ], { needResponse: true });
  const s = summarize(resp);
  if (s.status !== '0') return { ok: false, message: s.message || 'Cancelamento não aprovado.' };
  // o cancelamento também é confirmado (5.8)
  if (s.needsConfirm) await run('CNF', [['010-000', s.network], ['027-000', s.control], ...common()], { needResponse: false });
  state.confirmed = state.confirmed.filter((x) => x.nsu !== t.nsu); saveState(state);
  log('CNC', { nsu: t.nsu });
  return { ok: true, mode: 'cancelada', receipt_customer: s.receipt_customer };
}
async function status() {
  try { await run('ATV', [['733-000', cfg.interfaceVersion]], { needResponse: false }); return { ok: true, version: VERSION, pinpad: 'Gerenciador ativo', acquirer: 'Getcard/Scope', pending: state.pending ? { nsu: state.pending.nsu, amount_cents: state.pending.amount_cents, reference: state.pending.reference } : null }; }
  catch (e) { return { ok: false, version: VERSION, message: e.message }; }
}

// ------------------------------------------------------------------ servidor HTTP (só 127.0.0.1)
function cors(req, res) {
  const origin = req.headers.origin || '';
  if (cfg.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PDV-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');     // Chrome: página https chamando 127.0.0.1
  }
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const tokenOk = (req) => {
  const a = Buffer.from(String(req.headers['x-pdv-token'] || '')); const b = Buffer.from(cfg.token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const origin = req.headers.origin || '';
  if (origin && !cfg.allowedOrigins.includes(origin)) return send(res, 403, { message: 'Origem não permitida.' });
  if (!tokenOk(req)) return send(res, 401, { message: 'Token de pareamento inválido (PDV → Configurações → TEF).' });
  let body = {};
  if (req.method === 'POST') {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 64 * 1024) return send(res, 413, { message: 'Pedido grande demais.' }); chunks.push(c); }
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return send(res, 400, { message: 'JSON inválido.' }); }
  }
  try {
    if (req.method === 'GET' && req.url === '/v1/status') return send(res, 200, await status());
    if (req.method === 'POST' && req.url === '/v1/payment') return send(res, 200, await payment(body));
    if (req.method === 'POST' && req.url === '/v1/confirm') return send(res, 200, await confirm(body));
    if (req.method === 'POST' && req.url === '/v1/cancel') return send(res, 200, await cancel(body));
    return send(res, 404, { message: 'Rota não existe.' });
  } catch (e) {
    log('erro', req.url, e.message);
    return send(res, e.status || 500, { approved: false, ok: false, message: e.message });
  }
});
// O CRM espera o pinpad sem limite (manual 5.2): sem timeout no servidor
server.requestTimeout = 0; server.headersTimeout = 60_000;
server.listen(cfg.port, '127.0.0.1', () => {
  log(`Agente TEF ${VERSION} em http://127.0.0.1:${cfg.port} · pasta ${cfg.tefDir}`);
  log(`Token de pareamento (cole no CRM → PDV → Configurações → TEF): ${cfg.token}`);
  if (state.pending) log('ATENÇÃO: há transação aprovada sem confirmação', { nsu: state.pending.nsu, ref: state.pending.reference }, '— abra o PDV para confirmar ou desfazer.');
});
