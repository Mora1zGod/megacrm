// ============================================================================
// fin-asaas-webhook  (PÚBLICA — deploy com --no-verify-jwt)
// ----------------------------------------------------------------------------
// URL: …/functions/v1/fin-asaas-webhook?org=<org_id>
// Autenticação: header `asaas-access-token` = token salvo em
// Financeiro → Configurações → Cobrança ASAAS (credencial asaas_webhook_token).
//
// PAYMENT_CONFIRMED / PAYMENT_RECEIVED → baixa automática (idempotente)
// PAYMENT_REFUNDED                     → estorno automático da baixa
// PAYMENT_DELETED                      → cobrança cancelada
// Demais eventos: só registra o último evento na cobrança.
//
// Pedido do SITE (externalReference = 'site:<pedido>', 30/11/2026): pago → site_order_paid (cria o sócio,
// idempotente); estorno/cancelamento só registram o evento no pedido (a equipe decide o que fazer com o sócio).
// Parcela de SÓCIO (externalReference = 'soc:<cobrança>', soc-cobranca): pago → soc_charge_paid (parcela 'paga'),
// estorno → soc_charge_refunded (parcela volta a 'aberta'), apagada/vencida → só marca a cobrança.
// ============================================================================

import { orgFromUrl } from '../_shared/org-from-url.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse } from '../_shared/cors.ts';
import { getCredential } from '../_shared/credentials.ts';
import { asaasFetch, asaasToCents, loadAsaas } from '../_shared/asaas.ts';
import { welcomeAfterSitePaid } from '../_shared/soc-welcome.ts';

const UUID_RE = /^[0-9a-f-]{36}$/i;

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

const PAID_EVENTS = ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED_IN_CASH'];

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ ok: false }, { status: 405 });
  const org = (await orgFromUrl(req, 'fin-asaas-webhook')) ?? '';   // ?org=<uuid> ou …/fin-asaas-webhook/<apelido>
  if (!UUID_RE.test(org)) return jsonResponse({ ok: false, error: 'org inválida' }, { status: 400 });

  const expected = await getCredential(org, 'asaas_webhook_token').catch(() => null);
  const got = req.headers.get('asaas-access-token') ?? '';
  if (!expected || !got || !safeEqual(expected, got)) {
    return jsonResponse({ ok: false, error: 'token inválido' }, { status: 401 });
  }

  let body: { event?: string; payment?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: true, ignored: 'json' });
  }
  const event = String(body.event ?? '');
  let pay = body.payment ?? {};
  const providerId = typeof pay.id === 'string' ? pay.id : '';
  if (!event.startsWith('PAYMENT_') || !providerId) return jsonResponse({ ok: true, ignored: event });
  // Pagamento: NÃO confia só no corpo do aviso (03/12/2026). Confere direto no ASAAS (GET /payments/{id}) e usa o que ele
  // responder — valor, situação e referência. Aviso falso com o token certo não consegue dar baixa num pagamento que não existe.
  if (PAID_EVENTS.includes(event)) {
    try {
      const real = await asaasFetch(await loadAsaas(org), `/payments/${encodeURIComponent(providerId)}`);
      if (String(real.id ?? '') !== providerId) return jsonResponse({ ok: true, ignored: 'pagamento não confere' });
      if (!['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(String(real.status ?? ''))) {
        console.warn(JSON.stringify({ event: 'asaas_webhook_status_diverge', asaas_event: event, status: real.status, id: providerId }));
        return jsonResponse({ ok: true, ignored: 'no ASAAS o pagamento não está pago' });
      }
      pay = real;
    } catch (err) {
      console.error(JSON.stringify({ event: 'asaas_webhook_check_failed', id: providerId, message: err instanceof Error ? err.message.slice(0, 200) : String(err) }));
      return jsonResponse({ ok: false }, { status: 500 });   // o ASAAS reenvia
    }
  }

  const db = getAdminClient();
  const ext = typeof pay.externalReference === 'string' ? pay.externalReference : '';
  if (ext.startsWith('site:')) return await handleSiteOrder(db, org, ext.slice(5), event, pay);
  if (ext.startsWith('soc:')) return await handleMemberCharge(db, org, ext.slice(4), event, pay);
  if (ext.startsWith('resch:')) {
    // reagendamento pago (pagamento já conferido no ASAAS acima): a data nova passa a valer
    const vid = ext.slice(6);
    if (!UUID_RE.test(vid) || !PAID_EVENTS.includes(event)) return jsonResponse({ ok: true, ignored: event });
    const { data: vv } = await db.from('soc_visits').select('id, org_id').eq('id', vid).maybeSingle();
    if (!vv || (vv as { org_id: string }).org_id !== org) return jsonResponse({ ok: true, ignored: 'visita desconhecida' });
    const { error } = await db.rpc('visit_reschedule_apply', { p_visit: vid, p_value_cents: asaasToCents(pay.value) });
    if (error) { console.error(JSON.stringify({ event: 'resch_apply_error', message: error.message })); return jsonResponse({ ok: false }, { status: 500 }); }
    return jsonResponse({ ok: true });
  }
  if (ext.startsWith('park:')) {
    // estacionamento pago pelo portal (pagamento já conferido no ASAAS acima)
    const tid = ext.slice(5);
    if (!UUID_RE.test(tid) || !PAID_EVENTS.includes(event)) return jsonResponse({ ok: true, ignored: event });
    const { data: tk } = await db.from('soc_parking_tickets').select('id, org_id').eq('id', tid).maybeSingle();
    if (!tk || (tk as { org_id: string }).org_id !== org) return jsonResponse({ ok: true, ignored: 'ticket desconhecido' });
    const { error } = await db.rpc('park_ticket_paid', { p_ticket: tid, p_value_cents: asaasToCents(pay.value) });
    if (error) { console.error(JSON.stringify({ event: 'park_paid_error', message: error.message })); return jsonResponse({ ok: false }, { status: 500 }); }
    return jsonResponse({ ok: true });
  }
  let { data: charge } = await db.from('fin_charges').select('id, org_id, status').eq('provider', 'asaas').eq('provider_id', providerId).maybeSingle();
  // Fallback: externalReference = id da cobrança no CRM (corrida entre criar e o 1º evento).
  if (!charge && typeof pay.externalReference === 'string' && UUID_RE.test(pay.externalReference)) {
    const r = await db.from('fin_charges').select('id, org_id, status').eq('id', pay.externalReference).maybeSingle();
    charge = r.data;
  }
  const c = charge as { id: string; org_id: string; status: string } | null;
  if (!c || c.org_id !== org) return jsonResponse({ ok: true, ignored: 'cobrança desconhecida' });

  try {
    if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED_IN_CASH') {
      const paidDate = String(pay.clientPaymentDate ?? pay.paymentDate ?? pay.confirmedDate ?? '').slice(0, 10) || null;
      const { error } = await db.rpc('fin_charge_paid', {
        p_charge: c.id,
        p_paid_date: paidDate,
        p_value_cents: asaasToCents(pay.value),
        p_event: event,
      });
      if (error) throw error;
    } else if (event === 'PAYMENT_REFUNDED') {
      const { error } = await db.rpc('fin_charge_refunded', { p_charge: c.id, p_event: event });
      if (error) throw error;
    } else if (event === 'PAYMENT_DELETED') {
      if (c.status !== 'paid') await db.from('fin_charges').update({ status: 'canceled', last_event: event }).eq('id', c.id);
    } else {
      await db.from('fin_charges').update({ last_event: event }).eq('id', c.id);
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'fin_asaas_webhook_error', asaas_event: event, message: err instanceof Error ? err.message : String(err) }));
    // 500 → o ASAAS tenta de novo (a baixa é idempotente).
    return jsonResponse({ ok: false }, { status: 500 });
  }
  return jsonResponse({ ok: true });
});

// Pedido do site (Parque → Site). Pago = sócio criado por site_order_paid; o resto só marca o pedido.
async function handleSiteOrder(db: ReturnType<typeof getAdminClient>, org: string, orderId: string, event: string, pay: Record<string, unknown>) {
  if (!UUID_RE.test(orderId)) return jsonResponse({ ok: true, ignored: 'pedido inválido' });
  const { data } = await db.from('site_orders').select('id, org_id, status, amount_cents').eq('id', orderId).maybeSingle();
  const o = data as { id: string; org_id: string; status: string; amount_cents: number } | null;
  if (!o || o.org_id !== org) return jsonResponse({ ok: true, ignored: 'pedido desconhecido' });
  try {
    if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED_IN_CASH') {
      const paidDate = String(pay.clientPaymentDate ?? pay.paymentDate ?? pay.confirmedDate ?? '').slice(0, 10) || null;
      // cartão parcelado: cada parcela chega como uma cobrança; o cartão aprova o total de uma vez → vale o valor do pedido
      const value = pay.billingType === 'CREDIT_CARD' ? Number(o.amount_cents) : asaasToCents(pay.value);
      const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: paidDate, p_value_cents: value, p_event: event });
      if (error) throw error;
      await welcomeAfterSitePaid(db, o.id);
    } else if (event === 'PAYMENT_REFUNDED' || event === 'PAYMENT_CHARGEBACK_REQUESTED') {
      await db.from('site_orders').update({ last_event: event, error_message: 'Pagamento estornado/contestado no ASAAS — confira o sócio.' }).eq('id', o.id);
    } else if (event === 'PAYMENT_DELETED' || event === 'PAYMENT_OVERDUE') {
      const upd: Record<string, unknown> = { last_event: event };
      if (o.status === 'aguardando_pagamento') upd.status = event === 'PAYMENT_DELETED' ? 'cancelado' : 'expirado';
      await db.from('site_orders').update(upd).eq('id', o.id);
    } else {
      await db.from('site_orders').update({ last_event: event }).eq('id', o.id);
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'site_order_webhook_error', asaas_event: event, message: err instanceof Error ? err.message : String(err) }));
    return jsonResponse({ ok: false }, { status: 500 });
  }
  return jsonResponse({ ok: true });
}

// Parcela de sócio (Sócios → Parcelas → Pix/Boleto).
async function handleMemberCharge(db: ReturnType<typeof getAdminClient>, org: string, chargeId: string, event: string, pay: Record<string, unknown>) {
  if (!UUID_RE.test(chargeId)) return jsonResponse({ ok: true, ignored: 'cobrança inválida' });
  const { data } = await db.from('soc_charges').select('id, org_id, status').eq('id', chargeId).maybeSingle();
  const c = data as { id: string; org_id: string; status: string } | null;
  if (!c || c.org_id !== org) return jsonResponse({ ok: true, ignored: 'cobrança desconhecida' });
  try {
    if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED_IN_CASH') {
      const paidDate = String(pay.clientPaymentDate ?? pay.paymentDate ?? pay.confirmedDate ?? '').slice(0, 10) || null;
      const { error } = await db.rpc('soc_charge_paid', { p_charge: c.id, p_paid_date: paidDate, p_value_cents: asaasToCents(pay.value), p_event: event });
      if (error) throw error;
    } else if (event === 'PAYMENT_REFUNDED') {
      const { error } = await db.rpc('soc_charge_refunded', { p_charge: c.id, p_event: event });
      if (error) throw error;
    } else if (event === 'PAYMENT_DELETED') {
      if (c.status !== 'paid') await db.from('soc_charges').update({ status: 'canceled', last_event: event }).eq('id', c.id);
    } else if (event === 'PAYMENT_OVERDUE') {
      // vencida no ASAAS: a parcela continua aberta no CRM (o atraso é calculado pela data)
      await db.from('soc_charges').update({ last_event: event }).eq('id', c.id);
    } else {
      await db.from('soc_charges').update({ last_event: event }).eq('id', c.id);
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'soc_charge_webhook_error', asaas_event: event, message: err instanceof Error ? err.message : String(err) }));
    return jsonResponse({ ok: false }, { status: 500 });
  }
  return jsonResponse({ ok: true });
}
