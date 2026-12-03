// ============================================================================
// getnet-webhook  (PÚBLICA — sem JWT; protegida por Authorization: Basic)
// ----------------------------------------------------------------------------
// Aviso de pagamento do Web Checkout da Getnet: POST {url}?org=<org_id>, header Authorization: Basic base64(user:senha).
// user/senha = getnet_webhook_user / getnet_webhook_pass da org (gerados em Configurações → Getnet e enviados à Getnet).
// Nada do corpo é confiado sozinho: o CRM consulta o intent na Getnet (GET /payment-intent/{id}) e só baixa quando
// a Getnet diz que está pago e o valor bate com o pedido → site_order_paid() (idempotente; cria o sócio).
// Negado → guarda o motivo no pedido (segue aguardando: o cliente pode tentar outro cartão).
// Respostas: 200 = recebido (inclusive ignorado); 401 = credencial errada; 500 = falha nossa (a Getnet reenvia).
// ============================================================================
import { orgFromUrl } from '../_shared/org-from-url.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse } from '../_shared/cors.ts';
import { getCredential } from '../_shared/credentials.ts';
import { getnetFetch, intentPaid, loadGetnet, safeEqual } from '../_shared/getnet.ts';
import { welcomeAfterSitePaid } from '../_shared/soc-welcome.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dayInAcre(): string {
  return new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
}

// Valor do intent (centavos): payment.amount ou o do registro autorizado.
function intentAmount(j: Record<string, unknown>): number | null {
  const recs = Array.isArray(j.records) ? (j.records as Array<Record<string, unknown>>) : [];
  for (const r of recs) {
    const p = (r.payment ?? {}) as Record<string, unknown>;
    const st = String(((p.result ?? {}) as Record<string, unknown>).status ?? '').toLowerCase();
    if (st === 'authorized' && typeof p.amount === 'number') return p.amount;
  }
  const p = (j.payment ?? {}) as Record<string, unknown>;
  return typeof p.amount === 'number' ? p.amount : null;
}

function authorizedRecord(j: Record<string, unknown>): Record<string, unknown> | null {
  const recs = Array.isArray(j.records) ? (j.records as Array<Record<string, unknown>>) : [];
  for (const r of recs) {
    const p = (r.payment ?? {}) as Record<string, unknown>;
    const res = (p.result ?? {}) as Record<string, unknown>;
    if (String(res.status ?? '').toLowerCase() === 'authorized') return p;
  }
  const p = (j.payment ?? {}) as Record<string, unknown>;
  return String(((p.result ?? {}) as Record<string, unknown>).status ?? '').toLowerCase() === 'authorized' ? p : null;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ ok: false }, { status: 405 });
  const org = (await orgFromUrl(req, 'getnet-webhook')) ?? '';   // ?org=<uuid> ou …/getnet-webhook/<apelido>
  if (!UUID_RE.test(org)) return jsonResponse({ ok: false }, { status: 404 });

  // ---------------------------------------------------------------- autenticação
  const [user, pass] = await Promise.all([getCredential(org, 'getnet_webhook_user'), getCredential(org, 'getnet_webhook_pass')]).catch(() => [null, null]);
  if (!user || !pass) return jsonResponse({ ok: false }, { status: 401 });
  const auth = req.headers.get('authorization') ?? '';
  const m = auth.match(/^Basic\s+(.+)$/i);
  let given = '';
  try { given = m ? atob(m[1].trim()) : ''; } catch { given = ''; }
  if (!safeEqual(given, `${user}:${pass}`)) {
    console.warn(JSON.stringify({ event: 'getnet_webhook_bad_auth', org }));
    return jsonResponse({ ok: false }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return jsonResponse({ ok: true, ignored: 'corpo inválido' }); }
  const intentId = String(body.payment_intent_id ?? '');
  if (!UUID_RE.test(intentId)) return jsonResponse({ ok: true, ignored: 'sem payment_intent_id' });

  const db = getAdminClient();
  try {
    const { data } = await db.from('site_orders').select('id, org_id, code, status, amount_cents, payment_method')
      .eq('org_id', org).contains('getnet_intents', [intentId]).maybeSingle();
    const o = data as { id: string; org_id: string; code: string; status: string; amount_cents: number; payment_method: string } | null;
    if (!o) return jsonResponse({ ok: true, ignored: 'pedido desconhecido' });
    if (o.status === 'pago') return jsonResponse({ ok: true, already: true });

    // Confere na Getnet (fonte da verdade), não no corpo recebido.
    const ctx = await loadGetnet(org);
    if (!ctx) throw new Error('Getnet sem credenciais.');
    const intent = await getnetFetch(ctx, `/dpy/web-checkout/v1/payment-intent/${intentId}`);
    const rec = authorizedRecord(intent);
    if (intentPaid(intent) && rec) {
      const amount = intentAmount(intent);
      // Parcelado com juros pode passar do valor; menos que o pedido nunca baixa.
      if (amount == null || amount < Number(o.amount_cents)) {
        await db.from('site_orders').update({ last_event: 'getnet:valor_divergente',
          error_message: `Getnet informa pago, mas o valor (${amount ?? '?'}) não bate com o pedido (${o.amount_cents}). Confira antes de liberar.` }).eq('id', o.id);
        console.error(JSON.stringify({ event: 'getnet_amount_mismatch', order: o.code, amount, expected: o.amount_cents }));
        return jsonResponse({ ok: true, ignored: 'valor divergente' });
      }
      const res = (rec.result ?? {}) as Record<string, unknown>;
      const inst = (rec.installment ?? {}) as Record<string, unknown>;
      await db.from('site_orders').update({
        getnet_payment_id: typeof res.payment_id === 'string' ? res.payment_id.slice(0, 80) : null,
        card_installments: typeof inst.number === 'number' && inst.number >= 1 && inst.number <= 24 ? inst.number : null,
      }).eq('id', o.id);
      const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: dayInAcre(), p_value_cents: Number(o.amount_cents), p_event: 'getnet:Authorized' });
      if (error) throw error;
      await welcomeAfterSitePaid(db, o.id);
      return jsonResponse({ ok: true, paid: true });
    }

    // Não pago: registra o motivo (negado) para o cliente ver e tentar de novo.
    const pay = (body.payment ?? {}) as Record<string, unknown>;
    const result = (pay.result ?? {}) as Record<string, unknown>;
    const st = String(result.status ?? intent.status ?? '').slice(0, 40);
    const why = typeof result.return_message === 'string' ? result.return_message.slice(0, 160) : '';
    await db.from('site_orders').update({
      last_event: `getnet:${st || 'aviso'}`,
      ...(st.toLowerCase() === 'denied' ? { error_message: `Cartão recusado${why ? ` (${why})` : ''}. Tente outro cartão ou pague com Pix.` } : {}),
    }).eq('id', o.id).eq('status', 'aguardando_pagamento');
    return jsonResponse({ ok: true });
  } catch (err) {
    console.error(JSON.stringify({ event: 'getnet_webhook_error', org, message: err instanceof Error ? err.message : String(err) }));
    return jsonResponse({ ok: false }, { status: 500 });
  }
});
