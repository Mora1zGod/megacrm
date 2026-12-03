// ============================================================================
// parking-gate — cancela do estacionamento (Control iD iDAccess / iDAccess Nano em MODO ONLINE)  (03/12/2026)
// ----------------------------------------------------------------------------
// O leitor lê o QR do ticket pago (15 dígitos) e pergunta ao servidor. Endereço no aparelho:
//   https://api-crm.amaipark.com/functions/v1/parking-gate/<segredo>
// e o aparelho chama  …/<segredo>/new_qrcode.fcgi  (QR alfanumérico, campo qrcode_value)  ou  …/new_card.fcgi  (modo numérico,
// campo card_value) — ambos POST application/x-www-form-urlencoded (doc "Online Identification Events" da Control iD).
// Segredo: 32 bytes aleatórios gerados no CRM; o banco guarda só o SHA-256 (site_settings.parking_gate_token_hash).
// Liberou = park_ticket_use (uma vez, só no dia do ticket, linha travada). Resposta "libera" igual ao exemplo da doc:
//   iDAccess → {"action":"door","parameters":"door=1"};  iDAccess Nano/Pro/iDFlex → {"action":"sec_box","parameters":"id=65793, reason=1"}
// ASSUMIDO até o 1º teste com o aparelho: event 6 = acesso negado (a doc numera só o 7 = liberado no exemplo); caminho anexado à URL.
// ============================================================================
import { getAdminClient } from '../_shared/supabase-admin.ts';

const TOKEN_RE = /^[A-Za-z0-9_-]{40,60}$/;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
async function sha256hex(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean);
  const i = parts.indexOf('parking-gate');
  const token = i >= 0 ? parts[i + 1] ?? '' : '';
  const action = (i >= 0 ? parts[i + 2] ?? '' : '').toLowerCase();
  if (!TOKEN_RE.test(token)) return new Response('not found', { status: 404 });
  const db = getAdminClient();
  const { data: st } = await db.from('site_settings').select('org_id, parking_enabled, parking_gate_action').eq('parking_gate_token_hash', await sha256hex(token)).maybeSingle();
  const s = st as { org_id: string; parking_enabled: boolean; parking_gate_action: 'door' | 'sec_box' } | null;
  if (!s) return new Response('not found', { status: 404 });

  // o aparelho avisa que está vivo (modo contingência) — só responde ok
  if (action.startsWith('device_is_alive')) return json({});
  if (req.method !== 'POST' || !['new_qrcode.fcgi', 'new_card.fcgi'].includes(action)) return json({});

  let form: URLSearchParams;
  try { form = new URLSearchParams(await req.text()); } catch { return json({ result: { event: 6, message: 'Leitura inválida' } }); }
  const value = (form.get('qrcode_value') ?? form.get('card_value') ?? '').trim();
  const device = (form.get('device_id') ?? '?').slice(0, 30);
  const portal = form.get('portal_id') ?? '1';
  if (!s.parking_enabled) return json({ result: { event: 6, portal_id: portal, message: 'Estacionamento fechado' } });
  if (!/^\d{15}$/.test(value)) {
    console.log(JSON.stringify({ event: 'parking_gate_bad_code', device, len: value.length }));
    return json({ result: { event: 6, portal_id: portal, message: 'QR inválido' } });
  }
  const { data, error } = await db.rpc('park_ticket_use', { p_org: s.org_id, p_code: value, p_by: `leitor:${device}` });
  if (error) {
    console.error(JSON.stringify({ event: 'parking_gate_error', message: error.message.slice(0, 200) }));
    return json({ result: { event: 6, portal_id: portal, message: 'Tente de novo' } });
  }
  const r = data as { ok: boolean; motivo?: string; nome?: string; titulo?: string };
  console.log(JSON.stringify({ event: 'parking_gate', device, ok: r.ok, motivo: r.motivo ?? null }));
  if (!r.ok) return json({ result: { event: 6, portal_id: portal, message: (r.motivo ?? 'Acesso negado').slice(0, 40) } });
  const first = (r.nome ?? '').split(' ')[0] ?? '';
  return json({ result: {
    event: 7, user_id: Number(r.titulo) || 0, user_name: first, user_image: false, portal_id: portal,
    message: `Bem-vindo, ${first}`.slice(0, 40),
    actions: [s.parking_gate_action === 'door' ? { action: 'door', parameters: 'door=1' } : { action: 'sec_box', parameters: 'id=65793, reason=1' }],
  } });
});
