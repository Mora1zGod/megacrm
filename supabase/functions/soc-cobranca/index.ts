// ============================================================================
// soc-cobranca — cobrança das parcelas dos SÓCIOS pelo ASAAS (Pix ou boleto)  (30/11/2026)
// ----------------------------------------------------------------------------
//   { action: 'create', installment_id, billing_type: 'PIX' | 'BOLETO' }  → socios.finance
//   { action: 'cancel', charge_id }   (só cobrança em aberto)              → socios.finance
//
// Cliente do ASAAS = titular (CPF lido só aqui no servidor; procura por CPF antes de criar e guarda o id em
// soc_members.asaas_customer_id). externalReference = 'soc:<cobrança>' → a baixa vem pelo fin-asaas-webhook
// (soc_charge_paid). Vencimento no passado vira hoje (Acre). Usa a mesma conta ASAAS do Financeiro (credenciais da org).
// ============================================================================

import { AuthError, callerCan, requireOrgCaller, type Caller } from '../_shared/auth.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { AsaasError, asaasDue, asaasFetch, centsToAsaas, loadAsaas } from '../_shared/asaas.ts';

type OrgCaller = Caller & { orgId: string };
const UUID_RE = /^[0-9a-f-]{36}$/i;

function fail(message: string, status = 400): Response {
  return jsonResponse({ ok: false, error: message }, { status });
}
function todayAcre(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Rio_Branco', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const caller = (await requireOrgCaller(req)) as OrgCaller;
    if (!(await callerCan(caller, 'socios.finance'))) {
      throw new AuthError('Seu perfil não permite cobrar parcelas de sócios. Peça ao administrador a permissão financeira dos sócios.', 403);
    }
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return fail('Requisição inválida.'); }
    const db = getAdminClient();
    const action = String(body.action ?? '');

    if (action === 'create') {
      const instId = String(body.installment_id ?? '');
      const billingType = body.billing_type === 'BOLETO' ? 'BOLETO' : body.billing_type === 'PIX' ? 'PIX' : '';
      if (!UUID_RE.test(instId)) return fail('Escolha a parcela.');
      if (!billingType) return fail('Escolha Pix ou boleto.');

      const { data: instData } = await db.from('soc_installments').select('id, org_id, member_id, number, due_date, amount_cents, status').eq('id', instId).maybeSingle();
      const inst = instData as { id: string; org_id: string; member_id: string; number: number; due_date: string; amount_cents: number; status: string } | null;
      if (!inst || inst.org_id !== caller.orgId) return fail('Parcela não encontrada.', 404);
      if (inst.status !== 'aberta') return fail(inst.status === 'paga' ? 'Esta parcela já está paga.' : 'Esta parcela está cancelada.');
      if (inst.amount_cents <= 0) return fail('Parcela sem valor.');
      if (inst.amount_cents < 500 && billingType === 'BOLETO') return fail('O ASAAS não emite boleto abaixo de R$ 5,00. Use Pix.');

      const { data: memData } = await db.from('soc_members')
        .select('id, org_id, holder_name, holder_cpf, holder_email, holder_phone, address_cep, address_number, asaas_customer_id, titulo, plan_id, contract_status')
        .eq('id', inst.member_id).maybeSingle();
      const m = memData as {
        id: string; org_id: string; holder_name: string; holder_cpf: string | null; holder_email: string | null; holder_phone: string | null;
        address_cep: string | null; address_number: string | null; asaas_customer_id: string | null; titulo: string | null; plan_id: string | null; contract_status: string;
      } | null;
      if (!m || m.org_id !== caller.orgId) return fail('Sócio não encontrado.', 404);
      if (['rescindido', 'encerrado', 'transferido'].includes(m.contract_status)) return fail('Contrato encerrado, rescindido ou transferido: não emito cobrança.');
      const cpf = (m.holder_cpf ?? '').replace(/\D/g, '');
      if (cpf.length !== 11) return fail('O titular está sem CPF válido no cadastro. Corrija o CPF antes de cobrar.');

      const { data: open } = await db.from('soc_charges').select('id').eq('installment_id', inst.id).in('status', ['pending', 'open']).limit(1);
      if (open && open.length) return fail('Esta parcela já tem uma cobrança em aberto. Cancele a anterior para gerar outra.');

      const ctx = await loadAsaas(caller.orgId);
      let customerId = m.asaas_customer_id;
      if (!customerId) {
        const found = await asaasFetch(ctx, `/customers?cpfCnpj=${cpf}&limit=1`);
        const first = Array.isArray(found.data) ? (found.data[0] as Record<string, unknown> | undefined) : undefined;
        if (first?.id) customerId = String(first.id);
        else {
          const phone = (m.holder_phone ?? '').replace(/\D/g, '').replace(/^55/, '');
          const created = await asaasFetch(ctx, '/customers', {
            method: 'POST',
            body: JSON.stringify({
              name: m.holder_name, cpfCnpj: cpf,
              ...(m.holder_email ? { email: m.holder_email } : {}),
              ...(phone.length >= 10 ? { mobilePhone: phone } : {}),
              ...(m.address_cep ? { postalCode: m.address_cep } : {}),
              ...(m.address_number ? { addressNumber: m.address_number } : {}),
              externalReference: `socio:${m.id}`,
              notificationDisabled: true,
            }),
          });
          customerId = String(created.id ?? '');
        }
        if (!customerId) return fail('O ASAAS não devolveu o cadastro do cliente. Tente de novo.');
        await db.from('soc_members').update({ asaas_customer_id: customerId }).eq('id', m.id);
      }

      const today = todayAcre();
      const due = inst.due_date < today ? today : inst.due_date;
      const { data: chData, error: chErr } = await db.from('soc_charges').insert({
        org_id: caller.orgId, member_id: m.id, installment_id: inst.id, billing_type: billingType, status: 'pending',
        value_cents: inst.amount_cents, due_date: due, created_by: caller.userId,
      }).select('id').single();
      if (chErr) return fail(/soc_charges_one_open/.test(chErr.message) ? 'Esta parcela já tem uma cobrança em aberto.' : 'Não foi possível registrar a cobrança. Tente de novo.', 500);
      const chargeId = (chData as { id: string }).id;

      const { data: planData } = m.plan_id ? await db.from('soc_plans').select('name').eq('id', m.plan_id).maybeSingle() : { data: null };
      const label = `AMAI PARK — ${(planData as { name?: string } | null)?.name ?? 'Sócio'}${m.titulo ? ` nº ${m.titulo}` : ''} — ${inst.number === 0 ? 'entrada' : `parcela ${inst.number}`}`;
      try {
        const pay = await asaasFetch(ctx, '/payments', {
          method: 'POST',
          body: JSON.stringify({ customer: customerId, billingType, value: centsToAsaas(inst.amount_cents), dueDate: asaasDue(due), description: label.slice(0, 500), externalReference: `soc:${chargeId}` }),
        });
        let pixPayload: string | null = null;
        if (billingType === 'PIX') {
          try {
            const qr = await asaasFetch(ctx, `/payments/${pay.id}/pixQrCode`);
            pixPayload = typeof qr.payload === 'string' ? qr.payload : null;
          } catch { /* o link da fatura também mostra o Pix */ }
        }
        const upd = {
          provider_id: String(pay.id), status: 'open',
          invoice_url: (pay.invoiceUrl as string) ?? null, bank_slip_url: (pay.bankSlipUrl as string) ?? null, pix_payload: pixPayload,
        };
        await db.from('soc_charges').update(upd).eq('id', chargeId);
        await db.from('soc_events').insert({
          org_id: caller.orgId, member_id: m.id, kind: 'cobranca_emitida', actor: caller.userId,
          meta: { parcela: inst.number, forma: billingType, valor: inst.amount_cents, vencimento: due },
        });
        return jsonResponse({ ok: true, charge_id: chargeId, ...upd });
      } catch (e) {
        await db.from('soc_charges').update({ status: 'failed', error_message: e instanceof Error ? e.message : 'Falha no ASAAS.' }).eq('id', chargeId);
        throw e;
      }
    }

    if (action === 'cancel') {
      const chargeId = String(body.charge_id ?? '');
      if (!UUID_RE.test(chargeId)) return fail('Cobrança inválida.');
      const { data } = await db.from('soc_charges').select('id, org_id, member_id, status, provider_id, billing_type, value_cents').eq('id', chargeId).maybeSingle();
      const c = data as { id: string; org_id: string; member_id: string; status: string; provider_id: string | null; billing_type: string; value_cents: number } | null;
      if (!c || c.org_id !== caller.orgId) return fail('Cobrança não encontrada.', 404);
      if (!['pending', 'open', 'failed'].includes(c.status)) return fail('Só dá para cancelar cobrança em aberto.');
      if (c.provider_id) {
        const ctx = await loadAsaas(caller.orgId);
        await asaasFetch(ctx, `/payments/${c.provider_id}`, { method: 'DELETE' });
      }
      await db.from('soc_charges').update({ status: 'canceled', last_event: 'canceled_by_user' }).eq('id', c.id);
      await db.from('soc_events').insert({ org_id: caller.orgId, member_id: c.member_id, kind: 'cobranca_cancelada', actor: caller.userId, meta: { forma: c.billing_type, valor: c.value_cents } });
      return jsonResponse({ ok: true });
    }

    return fail('Ação inválida.');
  } catch (err) {
    if (err instanceof AuthError) return fail(err.message, err.status);
    if (err instanceof AsaasError) return fail(err.message, err.status);
    console.error(JSON.stringify({ event: 'soc_cobranca_error', message: err instanceof Error ? err.message : String(err) }));
    return fail('Não foi possível concluir agora. Tente de novo em alguns minutos.', 500);
  }
});
