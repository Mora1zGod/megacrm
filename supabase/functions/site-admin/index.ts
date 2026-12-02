// ============================================================================
// site-admin — Parque → Site e vendas (equipe logada)
//   { action: 'overview' }               site.view   → situação real das integrações (sem segredos)
//   { action: 'reconcile', order_id }    site.manage → confere o pedido no ASAAS (Pix) ou na Getnet (cartão) e,
//                                                       se o gateway diz que está pago e o valor bate, baixa com
//                                                       site_order_paid (idempotente). Nunca marca pago sem o gateway.
// ============================================================================
import { AuthError, callerCan, requireOrgCaller, type Caller } from '../_shared/auth.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { getCredential } from '../_shared/credentials.ts';
import { asaasFetch, asaasToCents, loadAsaas } from '../_shared/asaas.ts';
import { getnetFetch, intentPaid, loadGetnet } from '../_shared/getnet.ts';

type OrgCaller = Caller & { orgId: string };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: string, status = 400) => jsonResponse({ ok: false, error }, { status });
const dayInAcre = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

function authorizedAmount(j: Record<string, unknown>): number | null {
  const recs = Array.isArray(j.records) ? (j.records as Array<Record<string, unknown>>) : [];
  for (const r of recs) {
    const p = (r.payment ?? {}) as Record<string, unknown>;
    if (String(((p.result ?? {}) as Record<string, unknown>).status ?? '').toLowerCase() === 'authorized' && typeof p.amount === 'number') return p.amount;
  }
  const p = (j.payment ?? {}) as Record<string, unknown>;
  return String(((p.result ?? {}) as Record<string, unknown>).status ?? '').toLowerCase() === 'authorized' && typeof p.amount === 'number' ? p.amount : null;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const caller = (await requireOrgCaller(req)) as OrgCaller;
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return fail('Requisição inválida.'); }
    const action = String(body.action ?? '');
    const org = caller.orgId;
    const db = getAdminClient();

    if (action === 'overview') {
      if (!(await callerCan(caller, 'site.view'))) throw new AuthError('Seu perfil não permite ver o site.', 403);
      const [ak, aenv, gid, genv, greg, gerr] = await Promise.all([
        getCredential(org, 'asaas_api_key'), getCredential(org, 'asaas_env'), getCredential(org, 'getnet_client_id'),
        getCredential(org, 'getnet_env'), getCredential(org, 'getnet_configured_at'), getCredential(org, 'getnet_config_error').catch(() => null),
      ]);
      return jsonResponse({
        ok: true,
        asaas: { configured: Boolean(ak), env: aenv === 'sandbox' ? 'sandbox' : 'production' },
        getnet: { configured: Boolean(gid), env: genv === 'homolog' ? 'homolog' : 'production', webhook_registered: Boolean(greg) && (!gerr || gerr === '-') },
      });
    }

    if (action === 'reconcile') {
      if (!(await callerCan(caller, 'site.manage'))) throw new AuthError('Seu perfil não permite conferir pedidos.', 403);
      const id = String(body.order_id ?? '');
      if (!UUID_RE.test(id)) return fail('Pedido inválido.');
      const { data } = await db.from('site_orders').select('id, org_id, code, status, amount_cents, payment_method, asaas_payment_id, getnet_intents').eq('id', id).maybeSingle();
      const o = data as { id: string; org_id: string; code: string; status: string; amount_cents: number; payment_method: string; asaas_payment_id: string | null; getnet_intents: string[] } | null;
      if (!o || o.org_id !== org) return fail('Pedido não encontrado.', 404);
      if (o.status === 'pago') return jsonResponse({ ok: true, result: 'ja_pago', message: 'Este pedido já está pago.' });
      const audit = (detail: Record<string, unknown>) => db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: 'pedido_conferido', detail: { code: o.code, ...detail } });

      if (o.payment_method === 'card') {
        const ctx = await loadGetnet(org);
        if (!ctx) return fail('Getnet não configurada.');
        for (const intent of [...(o.getnet_intents ?? [])].reverse()) {
          const j = await getnetFetch(ctx, `/dpy/web-checkout/v1/payment-intent/${intent}`);
          const amt = authorizedAmount(j);
          if (intentPaid(j) && amt != null && amt >= Number(o.amount_cents)) {
            const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: dayInAcre(), p_value_cents: Number(o.amount_cents), p_event: 'getnet:conferido' });
            if (error) throw error;
            await audit({ gateway: 'getnet', result: 'pago' });
            return jsonResponse({ ok: true, result: 'pago', message: 'A Getnet confirmou o pagamento. Pedido baixado e sócio criado.' });
          }
        }
        await audit({ gateway: 'getnet', result: 'nao_pago' });
        return jsonResponse({ ok: true, result: 'nao_pago', message: 'A Getnet não mostra pagamento aprovado para este pedido.' });
      }

      if (!o.asaas_payment_id) return jsonResponse({ ok: true, result: 'sem_cobranca', message: 'Este pedido não chegou a gerar cobrança no ASAAS.' });
      const ctx = await loadAsaas(org);
      const pay = await asaasFetch(ctx, `/payments/${o.asaas_payment_id}`);
      const st = String(pay.status ?? '');
      if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(st)) {
        const value = asaasToCents(pay.value);
        if (value < Number(o.amount_cents)) {
          await audit({ gateway: 'asaas', result: 'valor_divergente', status: st });
          return jsonResponse({ ok: true, result: 'valor_divergente', message: 'O ASAAS mostra pago, mas com valor menor que o pedido. Confira no ASAAS.' });
        }
        const paidDate = String(pay.clientPaymentDate ?? pay.paymentDate ?? pay.confirmedDate ?? '').slice(0, 10) || null;
        const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: paidDate, p_value_cents: value, p_event: `asaas:${st}:conferido` });
        if (error) throw error;
        await audit({ gateway: 'asaas', result: 'pago', status: st });
        return jsonResponse({ ok: true, result: 'pago', message: 'O ASAAS confirmou o pagamento. Pedido baixado e sócio criado.' });
      }
      await audit({ gateway: 'asaas', result: 'nao_pago', status: st });
      return jsonResponse({ ok: true, result: 'nao_pago', message: `No ASAAS a cobrança está "${st || 'sem situação'}". Nada foi alterado.` });
    }

    return fail('Ação desconhecida.');
  } catch (err) {
    if (err instanceof AuthError) return fail(err.message, err.status);
    console.error(JSON.stringify({ event: 'site_admin_error', message: err instanceof Error ? err.message : String(err) }));
    return fail(err instanceof Error && /Getnet|ASAAS|Asaas/.test(err.message) ? err.message : 'Erro ao conferir. Tente de novo.', 500);
  }
});
