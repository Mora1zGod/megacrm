// ============================================================================
// pdv-totem — Pix do TOTEM de autoatendimento (03/12/2026)
// ----------------------------------------------------------------------------
//   { action: 'pix_create', session_id, items, cpf }  → cria a cobrança Pix no ASAAS e devolve o QR (pdv.sell)
//   { action: 'pix_status', id }                       → confere NO ASAAS; pago → pdv_totem_pix 'pago'
//   { action: 'pix_cancel', id }                       → apaga a cobrança no ASAAS (se já foi paga, vira 'pago')
//
// Só esta função grava pdv_totem_pix (service role). 'pago' só depois de o ASAAS dizer que recebeu, com valor >= o da compra.
// A venda em si continua sendo o pdv_sale_create (feito pelo totem com a sessão do usuário do totem), que aceita o Pix só se a linha
// estiver 'pago', for do mesmo caixa, com o mesmo valor e ainda não usada. O valor é calculado aqui com o preço do banco.
// ============================================================================

import { AuthError, callerCan, requireOrgCaller, type Caller } from '../_shared/auth.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { AsaasError, asaasDue, asaasFetch, asaasToCents, centsToAsaas, loadAsaas } from '../_shared/asaas.ts';

type OrgCaller = Caller & { orgId: string };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const PIX_MINUTES = 10;

function fail(message: string, status = 400): Response {
  return jsonResponse({ ok: false, error: message }, { status });
}
function cpfOk(c: string): boolean {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    const d = ((s * 10) % 11) % 10;
    if (d !== Number(c[n])) return false;
  }
  return true;
}
function todayAcre(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Rio_Branco', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

interface Item { product_id: string; qty?: number; amount_cents?: number; card_code?: string; visit_date?: string }
interface PixRow { id: string; org_id: string; session_id: string; status: string; amount_cents: number; asaas_payment_id: string | null; expires_at: string; pix_payload: string | null; pix_image: string | null }

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const caller = (await requireOrgCaller(req)) as OrgCaller;
    if (!(await callerCan(caller, 'pdv.sell'))) throw new AuthError('Este usuário não pode vender no PDV.', 403);
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return fail('Requisição inválida.'); }
    const db = getAdminClient();
    const action = String(body.action ?? '');

    // ------------------------------------------------------------------ criar
    if (action === 'pix_create') {
      const sessionId = String(body.session_id ?? '');
      if (!UUID_RE.test(sessionId)) return fail('Caixa do totem inválido.');
      const { data: sData } = await db.from('pdv_sessions').select('id, org_id, point_id, status').eq('id', sessionId).maybeSingle();
      const s = sData as { id: string; org_id: string; point_id: string; status: string } | null;
      if (!s || s.org_id !== caller.orgId) return fail('Caixa do totem não encontrado.', 404);
      if (s.status !== 'aberto') return fail('O caixa do totem está fechado.');
      const { data: pData } = await db.from('pdv_points').select('id, name, kind').eq('id', s.point_id).maybeSingle();
      const pt = pData as { id: string; name: string; kind: string } | null;
      if (!pt || pt.kind !== 'totem') return fail('Pix com QR na tela é só no totem.');
      const cpf = String(body.cpf ?? '').replace(/\D/g, '');
      if (!cpfOk(cpf)) return fail('Digite um CPF válido.');

      const items = Array.isArray(body.items) ? (body.items as Item[]) : [];
      if (!items.length || items.length > 60) return fail('Carrinho vazio.');
      const ids = [...new Set(items.map((i) => String(i.product_id ?? '')))];
      if (ids.some((x) => !UUID_RE.test(x))) return fail('Produto inválido.');
      const { data: prods } = await db.from('pdv_products').select('id, org_id, kind, price_cents, sold_by_weight, is_active, name').in('id', ids);
      const byId = new Map(((prods ?? []) as Array<{ id: string; org_id: string; kind: string; price_cents: number; sold_by_weight: boolean; is_active: boolean; name: string }>).map((p) => [p.id, p]));
      let total = 0;
      const clean: Item[] = [];
      for (const it of items) {
        const p = byId.get(String(it.product_id));
        if (!p || p.org_id !== caller.orgId || !p.is_active) return fail('Produto não encontrado ou inativo.');
        if (p.sold_by_weight) return fail(`"${p.name}" é vendido por peso: só no balcão.`);
        const qty = Math.trunc(Number(it.qty ?? 1));
        if (!(qty >= 1 && qty <= 50)) return fail('Quantidade inválida.');
        if (p.kind === 'recarga') {
          const v = Math.trunc(Number(it.amount_cents));
          if (!(v >= 100 && v <= 500000) || qty !== 1) return fail('Valor da recarga inválido.');
          total += v;
          clean.push({ product_id: p.id, qty: 1, amount_cents: v, card_code: String(it.card_code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) });
        } else {
          total += p.price_cents * qty;
          clean.push({ product_id: p.id, qty, ...(it.visit_date && /^\d{4}-\d{2}-\d{2}$/.test(String(it.visit_date)) ? { visit_date: String(it.visit_date) } : {}) });
        }
      }
      if (total < 100) return fail('O Pix precisa ser de pelo menos R$ 1,00.');

      // um Pix aguardando por vez no totem: o anterior é cancelado
      const { data: old } = await db.from('pdv_totem_pix').select('id, asaas_payment_id, status, org_id, session_id, amount_cents, expires_at, pix_payload, pix_image')
        .eq('session_id', s.id).in('status', ['criando', 'aguardando']);
      const ctx = await loadAsaas(caller.orgId);
      for (const o of (old ?? []) as PixRow[]) {
        const st = await refresh(db, ctx, o, true).catch(() => o.status);
        if (st === 'pago') return fail('Há um Pix já pago neste totem que ainda não virou venda. Toque em "Continuar" na tela inicial.', 409);
      }

      const { data: row, error } = await db.from('pdv_totem_pix').insert({
        org_id: caller.orgId, point_id: pt.id, session_id: s.id, amount_cents: total, cart: { items: clean, cpf }, status: 'criando',
        expires_at: new Date(Date.now() + PIX_MINUTES * 60_000).toISOString(), created_by: caller.userId,
      }).select('id, expires_at').single();
      if (error || !row) return fail('Não foi possível registrar o Pix. Tente de novo.', 500);
      const pixId = (row as { id: string }).id;
      try {
        const found = await asaasFetch(ctx, `/customers?cpfCnpj=${cpf}&limit=1`);
        const first = Array.isArray(found.data) ? (found.data[0] as Record<string, unknown> | undefined) : undefined;
        const customer = first?.id ? String(first.id)
          : String((await asaasFetch(ctx, '/customers', { method: 'POST', body: JSON.stringify({ name: 'Cliente AMAI Park (totem)', cpfCnpj: cpf, notificationDisabled: true }) })).id ?? '');
        if (!customer) throw new AsaasError('O ASAAS não devolveu o cadastro do cliente.');
        const pay = await asaasFetch(ctx, '/payments', {
          method: 'POST',
          body: JSON.stringify({ customer, billingType: 'PIX', value: centsToAsaas(total), dueDate: asaasDue(todayAcre()), description: `AMAI PARK — ${pt.name} — compra no totem`.slice(0, 500), externalReference: `pdvtotem:${pixId}` }),
        });
        const qr = await asaasFetch(ctx, `/payments/${pay.id}/pixQrCode`);
        const upd = { status: 'aguardando', asaas_payment_id: String(pay.id), pix_payload: typeof qr.payload === 'string' ? qr.payload : null, pix_image: typeof qr.encodedImage === 'string' ? qr.encodedImage : null };
        await db.from('pdv_totem_pix').update(upd).eq('id', pixId);
        return jsonResponse({ ok: true, id: pixId, amount_cents: total, payload: upd.pix_payload, image: upd.pix_image, expires_at: (row as { expires_at: string }).expires_at });
      } catch (e) {
        await db.from('pdv_totem_pix').update({ status: 'erro', error_message: e instanceof Error ? e.message.slice(0, 300) : 'Falha no ASAAS.' }).eq('id', pixId);
        throw e;
      }
    }

    // ------------------------------------------------------------------ conferir / cancelar
    if (action === 'pix_status' || action === 'pix_cancel') {
      const id = String(body.id ?? '');
      if (!UUID_RE.test(id)) return fail('Pix inválido.');
      const { data } = await db.from('pdv_totem_pix').select('id, org_id, session_id, status, amount_cents, asaas_payment_id, expires_at, pix_payload, pix_image').eq('id', id).maybeSingle();
      const r = data as PixRow | null;
      if (!r || r.org_id !== caller.orgId) return fail('Pix não encontrado.', 404);
      const ctx = await loadAsaas(caller.orgId);
      const status = await refresh(db, ctx, r, action === 'pix_cancel');
      return jsonResponse({ ok: true, id: r.id, status, amount_cents: r.amount_cents });
    }

    return fail('Ação inválida.');
  } catch (err) {
    if (err instanceof AuthError) return fail(err.message, err.status);
    if (err instanceof AsaasError) return fail(err.message, err.status);
    console.error(JSON.stringify({ event: 'pdv_totem_error', message: err instanceof Error ? err.message : String(err) }));
    return fail('Não foi possível concluir agora. Tente de novo.', 500);
  }
});

// Confere no ASAAS. Pago (valor >= compra) → 'pago'. Vencido ou cancelar=true → apaga no ASAAS e 'cancelado'/'expirado'
// (mas se o ASAAS disser que já foi pago, fica 'pago' — nunca perde um pagamento).
// deno-lint-ignore no-explicit-any
async function refresh(db: any, ctx: Awaited<ReturnType<typeof loadAsaas>>, r: PixRow, cancel: boolean): Promise<string> {
  if (r.status !== 'aguardando' && r.status !== 'criando') return r.status;
  if (r.asaas_payment_id) {
    const pay = await asaasFetch(ctx, `/payments/${r.asaas_payment_id}`);
    if (PAID.includes(String(pay.status)) && asaasToCents(pay.value) >= r.amount_cents) {
      await db.from('pdv_totem_pix').update({ status: 'pago', paid_at: new Date().toISOString() }).eq('id', r.id).in('status', ['aguardando', 'criando']);
      return 'pago';
    }
  }
  const expired = Date.parse(r.expires_at) < Date.now();
  if (cancel || expired) {
    if (r.asaas_payment_id) {
      try { await asaasFetch(ctx, `/payments/${r.asaas_payment_id}`, { method: 'DELETE' }); }
      catch {
        // o ASAAS não apaga cobrança já recebida: confere de novo para não perder um pagamento feito no último segundo
        const again = await asaasFetch(ctx, `/payments/${r.asaas_payment_id}`).catch(() => null);
        if (again && PAID.includes(String(again.status)) && asaasToCents(again.value) >= r.amount_cents) {
          await db.from('pdv_totem_pix').update({ status: 'pago', paid_at: new Date().toISOString() }).eq('id', r.id).in('status', ['aguardando', 'criando']);
          return 'pago';
        }
      }
    }
    const st = cancel ? 'cancelado' : 'expirado';
    await db.from('pdv_totem_pix').update({ status: st }).eq('id', r.id).in('status', ['aguardando', 'criando']);
    return st;
  }
  return r.status;
}
