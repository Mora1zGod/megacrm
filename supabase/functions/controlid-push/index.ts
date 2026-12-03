// ============================================================================
// controlid-push  (PÚBLICA — deploy com --no-verify-jwt)
// ----------------------------------------------------------------------------
// Ponto: o iDFace (Control iD, Access API) em modo PUSH chama este endereço pela internet — nada de abrir
// porta no parque. Configuração no aparelho (Ponto → Aparelhos mostra o comando pronto):
//   push_remote_address = https://<projeto>.supabase.co/functions/v1/controlid-push/<push_token>
//   push_request_period = 30 (segundos)
// Fluxo da Access API:
//   GET  …/push?deviceId=<serial>&uuid=<id>   → respondemos 1 comando {verb, endpoint, body, contentType,
//                                               queryString} ou corpo vazio (nada a fazer)
//   POST …/result?deviceId=<serial>           → {uuid, endpoint, response | error} — resultado do comando
// O que mandamos, nesta ordem:
//   1. buscar batidas novas (load_objects access_logs com id > último recebido) se a última busca tem 30 s+;
//   2. a fila ponto_device_cmds (cadastro de funcionários em lote, fotos em lote de 4, exclusões, acertar hora);
//   3. senão, corpo vazio.
// Batida = access_logs com event 7 (acesso liberado) e user_id > 0 → ponto_register_mark (NSR + SHA-256,
// imutável). Todo log recebido fica em ponto_device_logs (diagnóstico: não identificado, negado…).
// Catraca de sócios (purpose 'catraca', 03/12/2026): com a fila vazia, no máx. 1x a cada 2 min, soc_gate_reconcile põe na fila quem
// entra/sai (gate_users + gate_groups, gate_photo, gate_delete); access_logs com pessoa viram soc_gate_passages (nunca batida de ponto).
// ASSUMIDO (confirmar no 1º teste com o aparelho): caminho do endereço com o token no fim; filtro "where"
// do load_objects; fuso do campo time (decidimos por lote: UTC ou hora local, o que der mais perto de agora).
// ============================================================================

import { getAdminClient } from '../_shared/supabase-admin.ts';
import { reencodeImage } from '../_shared/safe-image.ts';

type Device = {
  id: string;
  org_id: string;
  company_id: string;
  name: string;
  timezone: string;
  device_serial: string | null;
  last_log_id: number;
  last_logs_poll_at: string | null;
  is_active: boolean;
  purpose?: string | null;       // 'ponto' | 'catraca' (sem a coluna = ponto)
  gate_sync?: boolean | null;
  gate_synced_at?: string | null;
};

type Cmd = {
  id: number;
  kind: string;
  employee_id: string | null;
  verb: string;
  endpoint: string;
  body: Record<string, unknown> | null;
  query_string: string | null;
  content_type: string;
  status: string;
  attempts: number;
};

const TOKEN_RE = /^[0-9a-f]{48}$/;
const LOGS_EVERY_MS = 30_000;
const GATE_LOGS_EVERY_MS = 6_000; // catraca/estacionamento: passagens quase na hora (QR de uso único)
const SENT_RETRY_MS = 3 * 60_000; // comando entregue sem resultado → manda de novo
const MAX_ATTEMPTS = 5;
const PHOTOS_PER_CMD = 4; // ~4 fotos de até 1 MB em base64 por pedido
const GATE_EVERY_MS = 2 * 60_000; // catraca: confere quem entra/sai no máx. a cada 2 min
const SOC_BUCKET = 'whatsapp-hub-socios';
const isGate = (d: Device) => d.purpose === 'catraca';
const isPark = (d: Device) => d.purpose === 'estacionamento';
const DAYUSE_USER_ID = 2; // usuário fixo das catracas que é dono dos QRs de Day Use do PDV (pdv_gate_reconcile)
// criação de 1 registro só (depois de um lote recusado por "já existe")
const ONE_KINDS = new Set(['user_one', 'gate_user_one', 'gate_group_one']);
const EXISTS_RE = /unique|constraint|exist|duplicad/i;

const empty = () => new Response(null, { status: 200 });
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
const log = (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ fn: 'controlid-push', event, ...data }));

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

/** Diferença (ms) entre a hora local do fuso e UTC num instante — Rio Branco = -5 h. */
function tzOffsetMs(tz: string, at: Date): number {
  try {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at);
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
    const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
    return asUtc - Math.floor(at.getTime() / 1000) * 1000;
  } catch {
    return -5 * 3600_000;
  }
}

function localParts(tz: string, at: Date) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return { day: g('day'), month: g('month'), year: g('year'), hour: g('hour'), minute: g('minute'), second: g('second') };
}

/** Resposta do aparelho pode vir como objeto ou como texto JSON. */
function parseResponse(r: unknown): Record<string, unknown> | null {
  if (r && typeof r === 'object') return r as Record<string, unknown>;
  if (typeof r === 'string' && r.trim()) {
    try { return JSON.parse(r); } catch { return null; }
  }
  return null;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  // …/controlid-push/<token>/push  ou  …/controlid-push/<token>/result
  const parts = url.pathname.split('/').filter(Boolean);
  const i = parts.indexOf('controlid-push');
  const token = (i >= 0 ? parts[i + 1] : '') || url.searchParams.get('t') || '';
  const action = (i >= 0 ? parts[i + 2] : '') || '';
  if (!TOKEN_RE.test(token)) return new Response('not found', { status: 404 });

  const db = getAdminClient();
  // select('*'): funciona antes e depois da migração das catracas (colunas purpose/gate_*)
  const { data: dev } = await db.from('ponto_devices').select('*').eq('push_token', token).maybeSingle();
  const d = dev as Device | null;
  if (!d || !d.is_active) return new Response('not found', { status: 404 });

  const serial = url.searchParams.get('deviceId');
  const touch: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
  if (serial && serial !== d.device_serial) touch.device_serial = serial;

  try {
    if (req.method === 'GET' && (action === 'push' || action === '')) {
      const uuid = url.searchParams.get('uuid') ?? crypto.randomUUID();
      const out = await nextCommand(db, d, uuid, touch);
      await db.from('ponto_devices').update(touch).eq('id', d.id);
      return out ? json(out) : empty();
    }
    if (req.method === 'POST' && action === 'result') {
      let body: { uuid?: string; endpoint?: string; response?: unknown; error?: unknown } = {};
      const raw = await req.text();
      try { body = raw ? JSON.parse(raw) : {}; } catch { /* corpo que não é JSON */ }
      // A doc da Control iD não diz se uuid/endpoint vêm no corpo ou na URL (o exemplo só tem "response"): aceita os dois.
      if (!body.uuid) body.uuid = url.searchParams.get('uuid') ?? undefined;
      if (!body.endpoint) body.endpoint = url.searchParams.get('endpoint') ?? undefined;
      log('result_in', { device: d.id, uuid: body.uuid ?? null, endpoint: body.endpoint ?? null, keys: Object.keys(body), bytes: raw.length,
                         query: [...url.searchParams.keys()] });
      await handleResult(db, d, body, touch);
      await db.from('ponto_devices').update(touch).eq('id', d.id);
      return empty();
    }
    return new Response('not found', { status: 404 });
  } catch (err) {
    log('error', { device: d.id, action, message: err instanceof Error ? err.message : String(err) });
    // 200 vazio: o aparelho só tenta de novo na próxima consulta.
    return empty();
  }
});

// --------------------------------------------------------------------------- envio de comandos
// deno-lint-ignore no-explicit-any
async function nextCommand(db: any, d: Device, uuid: string, touch: Record<string, unknown>) {
  const now = Date.now();

  // 0) Catraca/estacionamento: QR que acabou de ser usado sai do aparelho ANTES de tudo (QR é de uso único: quanto antes, menos chance
  //    de alguém passar de novo com o mesmo código).
  let urgent: Cmd | undefined;
  if (isGate(d) || isPark(d)) {
    const { data: urg } = await db.from('ponto_device_cmds')
      .select('id, kind, employee_id, verb, endpoint, body, query_string, content_type, status, attempts')
      .eq('device_id', d.id).eq('status', 'pending').in('kind', ['gate_qr_del', 'park_qr_del']).order('id').limit(1);
    urgent = (urg ?? [])[0] as Cmd | undefined;
  }

  // 1) Batidas novas — a cada 30 s no máximo (catraca/estacionamento: 6 s — é o que diz que o QR foi usado).
  const lastPoll = d.last_logs_poll_at ? Date.parse(d.last_logs_poll_at) : 0;
  if (!urgent && now - lastPoll >= (isGate(d) || isPark(d) ? GATE_LOGS_EVERY_MS : LOGS_EVERY_MS)) {
    touch.last_logs_poll_at = new Date(now).toISOString();
    await db.from('ponto_device_cmds').insert({
      org_id: d.org_id, device_id: d.id, kind: 'load_logs', endpoint: 'load_objects', status: 'sent',
      uuid, sent_at: new Date(now).toISOString(), attempts: 1,
      body: { object: 'access_logs', where: { access_logs: { id: { '>': d.last_log_id } } } },
    });
    return {
      verb: 'POST', endpoint: 'load_objects', contentType: 'application/json',
      body: { object: 'access_logs', where: { access_logs: { id: { '>': d.last_log_id } } } },
    };
  }

  // linhas de controle de busca de batidas que nunca tiveram resposta
  await db.from('ponto_device_cmds').delete().eq('device_id', d.id).eq('kind', 'load_logs')
    .lt('sent_at', new Date(now - 10 * 60_000).toISOString());

  // 2) Fila. Entregue há 3 min sem resultado volta para pendente (até 5 tentativas).
  await db.from('ponto_device_cmds').update({ status: 'pending' })
    .eq('device_id', d.id).eq('status', 'sent').neq('kind', 'load_logs')
    .lt('sent_at', new Date(now - SENT_RETRY_MS).toISOString()).lt('attempts', MAX_ATTEMPTS);
  await db.from('ponto_device_cmds').update({ status: 'error', error: 'aparelho não respondeu' })
    .eq('device_id', d.id).eq('status', 'sent').neq('kind', 'load_logs')
    .lt('sent_at', new Date(now - SENT_RETRY_MS).toISOString()).gte('attempts', MAX_ATTEMPTS);

  const pick = async () => {
    const { data: firstRows } = await db.from('ponto_device_cmds')
      .select('id, kind, employee_id, verb, endpoint, body, query_string, content_type, status, attempts')
      .eq('device_id', d.id).eq('status', 'pending').order('id').limit(1);
    return (firstRows ?? [])[0] as Cmd | undefined;
  };
  let first = urgent ?? await pick();
  // Catraca com fila vazia: confere quem deve entrar/sair (a função não faz nada se a fila ainda anda ou se a chave está desligada).
  if (!first && (isGate(d) || isPark(d)) && d.gate_sync) {
    const last = d.gate_synced_at ? Date.parse(d.gate_synced_at) : 0;
    if (now - last >= GATE_EVERY_MS) {
      // estacionamento: QRs dos tickets pagos de hoje (park_gate_reconcile); catraca: sócios
      const { data: n, error } = await db.rpc(isPark(d) ? 'park_gate_reconcile' : 'soc_gate_reconcile', { p_device: d.id, p_limit: 200 });
      if (error) log('gate_reconcile_error', { device: d.id, message: error.message });
      else if (n) { log('gate_reconcile', { device: d.id, queued: n }); first = await pick(); }
      // ingressos do PDV (Day Use na catraca, ticket de balcão no estacionamento) — só com a fila vazia
      if (!first) {
        const { data: np, error: pe } = await db.rpc('pdv_gate_reconcile', { p_device: d.id, p_limit: 200 });
        if (pe) { if (!/does not exist|schema cache/i.test(pe.message)) log('pdv_gate_reconcile_error', { device: d.id, message: pe.message }); }
        else if (np) { log('pdv_gate_reconcile', { device: d.id, queued: np }); first = await pick(); }
      }
    }
  }
  if (!first) return null;

  // Comandos do mesmo tipo em sequência vão juntos num pedido só.
  let batch: Cmd[] = [first];
  if (first.kind === 'user_upsert' || first.kind === 'user_photo' || first.kind === 'gate_photo') {
    const { data: more } = await db.from('ponto_device_cmds')
      .select('id, kind, employee_id, verb, endpoint, body, query_string, content_type, status, attempts')
      .eq('device_id', d.id).eq('status', 'pending').order('id').limit(first.kind === 'user_upsert' ? 50 : PHOTOS_PER_CMD);
    batch = [];
    for (const c of (more ?? []) as Cmd[]) {
      if (c.kind !== first.kind) break; // mantém a ordem da fila
      batch.push(c);
    }
  }

  let out: Record<string, unknown> | null = null;
  const failed: { id: number; error: string }[] = [];

  if (first.kind === 'user_upsert') {
    // último pedido de cada funcionário vence
    const byUser = new Map<number, unknown>();
    for (const c of batch) {
      for (const v of ((c.body?.values as Record<string, unknown>[]) ?? [])) byUser.set(Number(v.id), v);
    }
    // iDFace (firmware 7.x) NÃO tem create_or_modify_objects ("Invalid command", teste de 03/12/2026): cria; quem já existe é dividido
    // e vira modify_objects (ver handleResult).
    out = { verb: 'POST', endpoint: 'create_objects', contentType: 'application/json',
            body: { object: 'users', values: [...byUser.values()] } };
  } else if (first.kind === 'user_photo') {
    const images: { user_id: number; timestamp: number; image: string }[] = [];
    for (const c of batch) {
      const userId = Number(String(c.query_string ?? '').replace('user_id=', ''));
      const { data: emp } = await db.from('ponto_employees').select('photo_path').eq('id', c.employee_id).maybeSingle();
      const path = (emp as { photo_path: string | null } | null)?.photo_path;
      if (!path || !userId) { failed.push({ id: c.id, error: 'funcionário sem foto' }); continue; }
      const { data: file, error } = await db.storage.from('whatsapp-hub-ponto').download(path);
      if (error || !file) { failed.push({ id: c.id, error: 'foto não encontrada no armazenamento' }); continue; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length > 1_000_000) { failed.push({ id: c.id, error: 'foto maior que 1 MB' }); continue; }
      images.push({ user_id: userId, timestamp: Math.floor(Date.now() / 1000), image: bytesToBase64(bytes) }); // timestamp é obrigatório no iDFace
    }
    if (images.length) {
      out = { verb: 'POST', endpoint: 'user_set_image_list', contentType: 'application/json', body: { user_images: images } };
    }
  } else if (first.kind === 'gate_photo') {
    // foto do sócio: bucket dos sócios (já refeita do zero no portal); reduz para 720 px — o aparelho não precisa de mais
    const images: { user_id: number; timestamp: number; image: string }[] = [];
    for (const c of batch) {
      const userId = Number(c.body?.user_id ?? 0);
      const path = String(c.body?.path ?? '');
      const fail = async (error: string) => {
        failed.push({ id: c.id, error });
        await db.rpc('soc_gate_photo_result', { p_device: d.id, p_person: c.body?.person_id, p_path: path, p_error: error });
      };
      if (!userId || !path) { await fail('pedido sem foto'); continue; }
      const { data: file, error } = await db.storage.from(SOC_BUCKET).download(path);
      if (error || !file) { await fail('foto não encontrada no armazenamento'); continue; }
      let bytes = new Uint8Array(await file.arrayBuffer());
      try { bytes = reencodeImage(bytes, 'image/jpeg', 720, 85); } catch { await fail('não foi possível preparar a foto'); continue; }
      if (bytes.length > 1_000_000) { await fail('foto maior que 1 MB'); continue; }
      images.push({ user_id: userId, timestamp: Math.floor(Date.now() / 1000), image: bytesToBase64(bytes) }); // timestamp é obrigatório no iDFace
    }
    if (images.length) {
      out = { verb: 'POST', endpoint: 'user_set_image_list', contentType: 'application/json', body: { user_images: images } };
    }
  } else if (first.kind === 'gate_users' || first.kind === 'gate_groups' || ONE_KINDS.has(first.kind)) {
    out = { verb: 'POST', endpoint: 'create_objects', contentType: 'application/json',
            body: { object: first.body?.object ?? 'users', values: first.body?.values ?? [] } };
  } else if (first.kind === 'gate_delete') {
    // person_id/member_id ficam só no CRM
    out = { verb: 'POST', endpoint: 'destroy_objects', contentType: 'application/json',
            body: { object: 'users', where: first.body?.where ?? {} } };
  } else if (first.kind === 'set_time') {
    out = { verb: 'POST', endpoint: 'set_system_time', contentType: 'application/json', body: localParts(d.timezone, new Date()) };
  } else {
    out = { verb: first.verb || 'POST', endpoint: first.endpoint, contentType: first.content_type || 'application/json',
            body: first.body ?? {}, ...(first.query_string ? { queryString: first.query_string } : {}) };
  }

  for (const f of failed) {
    await db.from('ponto_device_cmds').update({ status: 'error', error: f.error, done_at: new Date().toISOString() }).eq('id', f.id);
  }
  const sentIds = batch.map((c) => c.id).filter((id) => !failed.some((f) => f.id === id));
  if (!out || !sentIds.length) return null;
  for (const c of batch.filter((b) => sentIds.includes(b.id))) {
    // grava o endpoint REAL enviado (o resultado do aparelho pode vir só com ele para casar)
    await db.from('ponto_device_cmds').update({
      status: 'sent', uuid, sent_at: new Date().toISOString(), attempts: c.attempts + 1, endpoint: String(out.endpoint ?? c.endpoint),
    }).eq('id', c.id);
  }
  log('cmd_sent', { device: d.id, kind: first.kind, count: sentIds.length });
  return out;
}

// --------------------------------------------------------------------------- resultados
// deno-lint-ignore no-explicit-any
async function handleResult(db: any, d: Device, body: { uuid?: string; endpoint?: string; response?: unknown; error?: unknown }, touch: Record<string, unknown>) {
  const uuid = String(body.uuid ?? '');
  type Row = { id: number; kind: string; employee_id: string | null; body: Record<string, unknown> | null; uuid?: string | null };
  let cmds: Row[] = [];
  if (uuid) {
    const { data: rows } = await db.from('ponto_device_cmds')
      .select('id, kind, employee_id, body, uuid')
      .eq('device_id', d.id).eq('uuid', uuid).eq('status', 'sent');
    cmds = (rows ?? []) as Row[];
  }
  if (!cmds.length) {
    // Sem uuid (ou uuid que não bate): o aparelho executa UM comando por vez — é o último entregue a ele
    // (com o mesmo endpoint, quando o aparelho informa). Pega todas as linhas desse mesmo envio (mesmo uuid).
    let q = db.from('ponto_device_cmds').select('id, kind, employee_id, body, uuid, endpoint')
      .eq('device_id', d.id).eq('status', 'sent').order('sent_at', { ascending: false }).limit(1);
    if (body.endpoint) q = q.eq('endpoint', String(body.endpoint).replace(/\.fcgi$/, ''));
    const { data: last } = await q;
    const top = ((last ?? []) as Row[])[0];
    if (!top) { log('result_unmatched', { device: d.id, uuid }); return; }
    const { data: same } = await db.from('ponto_device_cmds').select('id, kind, employee_id, body, uuid')
      .eq('device_id', d.id).eq('status', 'sent').eq('uuid', top.uuid ?? '');
    cmds = ((same ?? []) as Row[]).length ? (same as Row[]) : [top];
  }

  const errText = body.error ? (typeof body.error === 'string' ? body.error : JSON.stringify(body.error)).slice(0, 500) : null;
  const resp = parseResponse(body.response);
  const done = new Date().toISOString();
  // a lista de fotos devolve resultado POR foto: {results:[{user_id, success, errors:[…]}]} — formato ASSUMIDO
  const photoResults = new Map<number, string | null>();
  for (const r of ((resp?.results as Record<string, unknown>[]) ?? [])) {
    const ok = r.success !== false && !(Array.isArray(r.errors) && r.errors.length);
    photoResults.set(Number(r.user_id), ok ? null : JSON.stringify(r.errors ?? 'recusada').slice(0, 300));
  }

  if (cmds[0].kind === 'load_logs') {
    if (errText) {
      log('logs_error', { device: d.id, error: errText });
      await db.from('ponto_device_cmds').update({ status: 'error', error: errText, done_at: done }).in('id', cmds.map((c) => c.id));
      return;
    }
    const logs = ((resp?.access_logs as Record<string, unknown>[]) ?? [])
      .filter((l) => Number(l.id) > d.last_log_id)
      .sort((a, b) => Number(a.id) - Number(b.id));
    const n = await ingestLogs(db, d, logs);
    if (logs.length) touch.last_log_id = Number(logs[logs.length - 1].id);
    // a linha de controle da busca não precisa ficar: só serve para casar o uuid
    await db.from('ponto_device_cmds').delete().in('id', cmds.map((c) => c.id));
    if (logs.length) log('logs_ingested', { device: d.id, logs: logs.length, marks: n });
    return;
  }

  // Lote de criação recusado porque alguém já existe no aparelho: divide em 1 por 1; o 1 por 1 que já existe vira atualização.
  const k0 = cmds[0].kind;
  if (errText && EXISTS_RE.test(errText) && (k0 === 'user_upsert' || k0 === 'gate_users' || k0 === 'gate_groups' || ONE_KINDS.has(k0))) {
    const values: Record<string, unknown>[] = [];
    for (const c of cmds) for (const v of ((c.body?.values as Record<string, unknown>[]) ?? [])) values.push(v);
    const object = k0 === 'gate_groups' || k0 === 'gate_group_one' ? 'user_groups' : 'users';
    if (!ONE_KINDS.has(k0) && values.length > 1) {
      const one = object === 'user_groups' ? 'gate_group_one' : k0 === 'user_upsert' ? 'user_one' : 'gate_user_one';
      await db.from('ponto_device_cmds').insert(values.map((v) => ({
        org_id: d.org_id, device_id: d.id, kind: one, endpoint: 'create_objects', body: { object, values: [v] },
      })));
      await db.from('ponto_device_cmds').update({ status: 'done', error: 'dividido 1 por 1 (alguém já estava no aparelho)', done_at: done })
        .in('id', cmds.map((c) => c.id));
      log('cmd_split', { device: d.id, kind: k0, count: values.length });
      return;
    }
    if (object === 'users') {
      for (const v of values) {
        await db.from('ponto_device_cmds').insert({
          org_id: d.org_id, device_id: d.id, kind: 'raw', endpoint: 'modify_objects',
          body: { object: 'users', where: { users: { id: v.id } }, values: {
            name: v.name, registration: v.registration ?? '',
            ...(v.begin_time !== undefined ? { begin_time: v.begin_time, end_time: v.end_time } : {}) } },
        });
      }
    }
    // vínculo de grupo que já existe = já está certo
    await db.from('ponto_device_cmds').update({ status: 'done', error: object === 'users' ? 'já existia: nome atualizado' : 'já existia', done_at: done })
      .in('id', cmds.map((c) => c.id));
    return;
  }

  if (errText) {
    await db.from('ponto_device_cmds').update({ status: 'error', error: errText, result: resp, done_at: done }).in('id', cmds.map((c) => c.id));
    log('cmd_error', { device: d.id, kind: cmds[0].kind, error: errText });
    if (cmds[0].kind === 'gate_photo') {
      for (const c of cmds) {
        await db.rpc('soc_gate_photo_result', { p_device: d.id, p_person: c.body?.person_id, p_path: c.body?.path, p_error: errText });
      }
    } else if (cmds[0].kind === 'gate_modify') {
      const id = Number(((cmds[0].body?.where as Record<string, Record<string, unknown>> | undefined)?.users ?? {}).id ?? 0);
      if (id) await db.rpc('soc_gate_users_failed', { p_device: d.id, p_user_ids: [id] });
    } else if (['gate_users', 'gate_groups', 'gate_user_one', 'gate_group_one'].includes(cmds[0].kind)) {
      const ids = ((cmds[0].body?.values as Record<string, unknown>[]) ?? []).map((v) => Number(v.id ?? v.user_id)).filter(Boolean);
      if (ids.length) await db.rpc('soc_gate_users_failed', { p_device: d.id, p_user_ids: ids });
    }
    return;
  }
  await db.from('ponto_device_cmds').update({ status: 'done', result: resp, done_at: done }).in('id', cmds.map((c) => c.id));

  if (cmds[0].kind === 'gate_photo') {
    for (const c of cmds) {
      const perPhoto = photoResults.get(Number(c.body?.user_id));
      await db.rpc('soc_gate_photo_result', { p_device: d.id, p_person: c.body?.person_id, p_path: c.body?.path, p_error: perPhoto ?? null });
    }
  } else if (cmds[0].kind === 'user_photo') {
    const ids = cmds.map((c) => c.employee_id).filter(Boolean);
    if (ids.length) await db.from('ponto_employees').update({ photo_synced_at: done }).in('id', ids);
  } else if (cmds[0].kind === 'set_time') {
    const actor = (cmds[0].body?.requested_by as string | undefined) ?? null;
    await db.rpc('ponto_log_clock', { p_device: d.id, p_before: null, p_after: done, p_actor: actor });
  }
}

// deno-lint-ignore no-explicit-any
async function ingestLogs(db: any, d: Device, logs: Record<string, unknown>[]): Promise<number> {
  if (!logs.length) return 0;
  const now = Date.now();
  // Fuso do campo time: o aparelho pode gravar a hora local como se fosse UTC. Escolhe, pelo log mais
  // recente do lote, a leitura que fica mais perto de agora.
  const newest = Number(logs[logs.length - 1].time ?? 0) * 1000;
  const off = tzOffsetMs(d.timezone, new Date(now));
  const shift = Math.abs(newest - now) <= Math.abs(newest - off - now) ? 0 : -off;

  let marks = 0;
  for (const l of logs) {
    const raw = Number(l.time ?? 0);
    const markedAt = raw ? new Date(raw * 1000 + shift) : null;
    const event = Number(l.event ?? 0);
    const userId = Number(l.user_id ?? 0);
    let markId: string | null = null;
    let note: string | null = null;
    if (isGate(d)) {
      // catraca: passagem de sócio (nunca batida de ponto)
      if (userId === DAYUSE_USER_ID) {
        // Day Use do PDV (usuário fixo 2): o QR é o ingresso — passou → 'usado' e sai de todas as catracas
        const code = String(l.qrcode_value ?? l.card_value ?? '').replace(/\D/g, '');
        if (event === 7 && /^\d{15}$/.test(code)) {
          const { data: u, error: ue } = await db.rpc('pdv_ticket_use', { p_org: d.org_id, p_code: code, p_kind: 'day_use', p_by: `catraca:${d.id}` });
          const r = u as { ok?: boolean; motivo?: string } | null;
          note = ue ? ue.message.slice(0, 200) : r?.ok ? 'Day Use' : `Day Use: ${r?.motivo ?? 'recusado'}`;
          if (!ue && r?.ok) marks++;
        } else note = event === 7 ? 'Day Use: QR fora do padrão' : 'Day Use: recusado pelo aparelho';
      } else if (userId > 0) {
        const { data: who } = await db.from('soc_gate_ids').select('member_id, dependent_id').eq('device_user_id', userId).maybeSingle();
        const w = who as { member_id: string; dependent_id: string | null } | null;
        note = w ? (event === 7 ? 'Passagem de sócio' : null) : 'pessoa do aparelho sem cadastro no CRM';
        await db.from('soc_gate_passages').upsert({
          org_id: d.org_id, device_id: d.id, device_log_id: Number(l.id), member_id: w?.member_id ?? null,
          dependent_id: w?.dependent_id ?? null, device_user_id: userId, event, passed_at: markedAt?.toISOString() ?? null,
        }, { onConflict: 'device_id,device_log_id', ignoreDuplicates: true });
        if (w && event === 7) {
          marks++;
          // QR do sócio é de uso único: passou (depois de gerar) → o QR acaba e sai das catracas na próxima conferência
          const { error: qe } = await db.rpc('soc_gate_qr_used', { p_device: d.id, p_device_user_id: userId, p_passed_at: markedAt?.toISOString() ?? null });
          if (qe) log('gate_qr_used_error', { device: d.id, message: qe.message });
        }
      }
    } else if (isPark(d)) {
      // estacionamento: QR do ticket (15 dígitos). Liberou → ticket 'usado' (uma vez) e o QR sai do aparelho na próxima conferência.
      const code = String(l.qrcode_value ?? l.card_value ?? '').replace(/\D/g, '');
      if (event === 7 && /^\d{15}$/.test(code)) {
        let { data: u, error: ue } = await db.rpc('park_ticket_use', { p_org: d.org_id, p_code: code, p_by: `leitor:${d.id}` });
        // não é ticket do portal → pode ser o ticket vendido no balcão (PDV)
        if (!ue && (u as { motivo?: string } | null)?.motivo === 'QR não encontrado') {
          const pr = await db.rpc('pdv_ticket_use', { p_org: d.org_id, p_code: code, p_kind: 'estacionamento', p_by: `leitor:${d.id}` });
          if (!pr.error) { u = { ...(pr.data as Record<string, unknown>), nome: 'BALCÃO' }; }
        }
        const r = u as { ok?: boolean; motivo?: string; nome?: string } | null;
        note = ue ? ue.message.slice(0, 200) : r?.ok ? `Estacionamento: ${(r.nome ?? '').split(' ')[0]}` : `Estacionamento: ${r?.motivo ?? 'recusado'}`;
        if (!ue && r?.ok) marks++;
        await db.from('ponto_devices').update({ gate_synced_at: null }).eq('id', d.id);
      } else if (code) note = `Estacionamento: QR ${event === 7 ? 'fora do padrão' : 'recusado pelo aparelho'}`;
    } else if (event === 7 && userId > 0 && markedAt) {
      // "online" = chegou logo (até 5 min); batida guardada no aparelho sem internet vira offline
      const online = now - markedAt.getTime() <= 5 * 60_000;
      const { data, error } = await db.rpc('ponto_register_mark', {
        p_device: d.id, p_device_log_id: Number(l.id), p_device_user_id: userId,
        p_marked_at: markedAt.toISOString(), p_online: online,
      });
      if (error) note = error.message.slice(0, 200);
      else if (!data) note = 'pessoa do aparelho sem cadastro no CRM';
      else { markId = data as string; marks++; }
    }
    await db.from('ponto_device_logs').upsert({
      org_id: d.org_id, device_id: d.id, device_log_id: Number(l.id), event, device_user_id: userId || null,
      raw_time: raw || null, marked_at: markedAt?.toISOString() ?? null, mark_id: markId, note,
    }, { onConflict: 'device_id,device_log_id', ignoreDuplicates: true });
  }
  return marks;
}
