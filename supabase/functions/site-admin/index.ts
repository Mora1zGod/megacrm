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
import { getCredential, setCredential } from '../_shared/credentials.ts';
import { turnstileCheck } from '../_shared/turnstile.ts';
import { asaasFetch, asaasToCents, loadAsaas } from '../_shared/asaas.ts';
import { getnetFetch, getnetPaymentInfo, intentPaid, loadGetnet } from '../_shared/getnet.ts';
import { loadOrgZernioContext } from '../_shared/channels.ts';
import { createTemplate, listTemplates } from '../_shared/zernio.ts';
import { sendMemberWelcome, welcomeAfterSitePaid } from '../_shared/soc-welcome.ts';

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

    // Captcha (Cloudflare Turnstile) do site, do portal e do recadastramento — 03/12/2026.
    // status: só diz se está ligado e a chave pública (a secreta nunca volta para a tela).
    // save: confere a chave secreta na Cloudflare antes de gravar (token falso → "invalid-input-response" = secreta boa;
    // "invalid-input-secret" = secreta errada). off: apaga as duas (grava vazio) e o captcha desliga.
    if (action === 'turnstile_status' || action === 'turnstile_save' || action === 'turnstile_off') {
      const need = action === 'turnstile_status' ? 'site.view' : 'site.manage';
      if (!(await callerCan(caller, need))) throw new AuthError('Seu perfil não permite mexer no captcha do site.', 403);
      if (action === 'turnstile_status') {
        const [k, s] = await Promise.all([getCredential(org, 'turnstile_site_key').catch(() => null), getCredential(org, 'turnstile_secret').catch(() => null)]);
        return jsonResponse({ ok: true, enabled: Boolean(k && s), site_key: k || null });
      }
      if (action === 'turnstile_off') {
        await setCredential(org, 'turnstile_secret', '');
        await setCredential(org, 'turnstile_site_key', '');
        await db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: 'captcha_desligado', detail: {} });
        return jsonResponse({ ok: true, enabled: false });
      }
      const siteKey = String(body.site_key ?? '').trim();
      const secret = String(body.secret ?? '').trim();
      if (!/^[0-9A-Za-z_-]{10,100}$/.test(siteKey)) return fail('Site Key inválida. Copie de novo do painel da Cloudflare (Turnstile).');
      if (!/^[0-9A-Za-z_-]{10,200}$/.test(secret)) return fail('Secret Key inválida. Copie de novo do painel da Cloudflare (Turnstile).');
      const t = await turnstileCheck(secret, 'teste-do-crm');
      if (t.down) return fail('A Cloudflare não respondeu agora. Tente de novo em alguns minutos.', 502);
      if (t.codes.includes('invalid-input-secret')) return fail('A Cloudflare recusou a Secret Key. Confira se copiou a chave certa.');
      await setCredential(org, 'turnstile_secret', secret);
      await setCredential(org, 'turnstile_site_key', siteKey);
      await db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: 'captcha_ligado', detail: { site_key: siteKey } });
      return jsonResponse({ ok: true, enabled: true, site_key: siteKey });
    }

    // Modelo de AUTENTICAÇÃO da Meta usado pelo Portal do Associado (código de acesso no WhatsApp oficial).
    if (action === 'otp_template_status' || action === 'otp_template_create') {
      const need = action === 'otp_template_create' ? 'site.manage' : 'site.view';
      if (!(await callerCan(caller, need))) throw new AuthError('Seu perfil não permite isso.', 403);
      const { data: st } = await db.from('site_settings').select('portal_otp_template').eq('org_id', org).maybeSingle();
      const name = (st as { portal_otp_template?: string } | null)?.portal_otp_template ?? 'amai_codigo_portal';
      let zctx;
      try { zctx = await loadOrgZernioContext(db, org, null); } catch (e) { return fail(e instanceof Error ? e.message : 'WhatsApp oficial não conectado.'); }
      const list = await listTemplates(zctx.apiKey, zctx.accountId).catch(() => null);
      const found = list?.find((t) => t.name === name) ?? null;
      if (action === 'otp_template_status') return jsonResponse({ ok: true, name, status: found?.status ?? (list ? 'nao_criado' : 'desconhecido') });
      if (found) return jsonResponse({ ok: true, name, status: found.status, already: true });
      let r: { id: string | null; status: string | null };
      try {
        r = await createTemplate({
          apiKey: zctx.apiKey, accountId: zctx.accountId, name, category: 'AUTHENTICATION', language: 'pt_BR',
          // Formato da doc do Zernio (create-whatsapp-template): texto fixo da Meta + aviso de segurança + validade +
          // botão OTP "copiar código" SEM texto (a Meta põe o rótulo no idioma do modelo; texto próprio é recusado).
          components: [
            { type: 'body', add_security_recommendation: true },
            { type: 'footer', code_expiration_minutes: 10 },
            { type: 'buttons', buttons: [{ type: 'otp', otp_type: 'copy_code' }] },
          ],
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(JSON.stringify({ event: 'otp_template_create_failed', message: msg.slice(0, 500) }));
        return fail(`A Meta/Zernio recusou o modelo: ${msg.slice(0, 300)}`, 502);
      }
      await db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: 'modelo_codigo_enviado', detail: { name, status: r.status } }).then(() => null, () => null);
      return jsonResponse({ ok: true, name, status: r.status ?? 'PENDING' });
    }

    // Modelos de UTILIDADE da Meta: aviso de vencimento (portal-lembretes) e boas-vindas do sócio (soc-welcome).
    // Sem o modelo aprovado, os dois saem só por e-mail.
    if (['reminder_template_status', 'reminder_template_create', 'welcome_template_status', 'welcome_template_create'].includes(action)) {
      const kind = action.startsWith('welcome') ? 'welcome' : 'reminder';
      const need = action.endsWith('_create') ? 'site.manage' : 'site.view';
      if (!(await callerCan(caller, need))) throw new AuthError('Seu perfil não permite isso.', 403);
      const col = kind === 'welcome' ? 'portal_welcome_template' : 'portal_reminder_template';
      const { data: st } = await db.from('site_settings').select(`${col}, portal_domain, public_slug`).eq('org_id', org).maybeSingle();
      let name = ((st as Record<string, string> | null)?.[col]) ?? (kind === 'welcome' ? 'amai_boas_vindas' : 'amai_lembrete_parcela');
      const pd = (st as Record<string, string | null> | null)?.portal_domain ?? null;
      const slug = (st as Record<string, string | null> | null)?.public_slug ?? 'amai';
      const portalUrl = pd && /^[a-z0-9-]+\.amaipark\.com$/.test(pd) ? `https://${pd}` : `https://crm.amaipark.com/site/${slug}/portal`;
      let zctx;
      try { zctx = await loadOrgZernioContext(db, org, null); } catch (e) { return fail(e instanceof Error ? e.message : 'WhatsApp oficial não conectado.'); }
      const list = await listTemplates(zctx.apiKey, zctx.accountId).catch(() => null);
      const found = list?.find((t) => t.name === name) ?? null;
      if (action.endsWith('_status')) return jsonResponse({ ok: true, name, status: found?.status ?? (list ? 'nao_criado' : 'desconhecido'), reason: found?.reason ?? null });
      // recusado pela Meta: manda um texto novo com OUTRO nome (a Meta não deixa reaproveitar o nome recusado) e passa a usar esse
      if (found && String(found.status ?? '').toUpperCase() === 'REJECTED') {
        const base = name.replace(/_v\d+$/, '');
        let n = 2; while (list?.some((t) => t.name === `${base}_v${n}`)) n++;
        name = `${base}_v${n}`;
      } else if (found) return jsonResponse({ ok: true, name, status: found.status, already: true });
      // a Meta não aceita variável no começo nem no fim do texto; exemplos obrigatórios para cada {{n}}.
      // Boas-vindas: texto de CONFIRMAÇÃO (utilidade) — sem "seja bem-vindo"/convites, que a Meta classifica como marketing e recusa.
      // Boas-vindas v3+ (03/12/2026, a v2 foi recusada): só 3 variáveis, texto termina em texto e o link vai num BOTÃO fixo (endereço do
      // portal) — link dentro de variável é um dos motivos mais comuns de recusa. soc-welcome manda 3 parâmetros para _v3 em diante.
      const body = kind === 'welcome'
        ? { type: 'body', text: 'Olá, {{1}}. O pagamento do seu {{2}} foi confirmado e o número do seu passaporte é {{3}}. Para cadastrar as fotos dos integrantes e acompanhar as parcelas, entre no Portal do Associado com o seu CPF pelo botão abaixo.',
            example: { body_text: [['MARIA', 'AMAI PRIME ANUAL', '930']] } }
        : { type: 'body', text: 'Olá, {{1}}! Passando para lembrar que a {{2}} do seu plano AMAI Park, no valor de R$ {{3}}, vence em {{4}}. Para pagar por Pix, entre no Portal do Associado: {{5}} . Se você já pagou, desconsidere esta mensagem.',
            example: { body_text: [['MARIA', 'Parcela 3/10', '149,25', '10/01/2027', 'https://crm.amaipark.com/site/amai/portal']] } };
      let r: { id: string | null; status: string | null };
      try {
        const components: unknown[] = [body];
        if (kind === 'welcome') components.push({ type: 'buttons', buttons: [{ type: 'url', text: 'Acessar o portal', url: portalUrl }] });
        r = await createTemplate({ apiKey: zctx.apiKey, accountId: zctx.accountId, name, category: 'UTILITY', language: 'pt_BR', components });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(JSON.stringify({ event: `${kind}_template_create_failed`, message: msg.slice(0, 500) }));
        return fail(`A Meta/Zernio recusou o modelo: ${msg.slice(0, 300)}`, 502);
      }
      await db.from('site_settings').update({ [col]: name }).eq('org_id', org);
      await db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: kind === 'welcome' ? 'modelo_boas_vindas_enviado' : 'modelo_lembrete_enviado', detail: { name, status: r.status } }).then(() => null, () => null);
      return jsonResponse({ ok: true, name, status: r.status ?? 'PENDING' });
    }

    // Lupa da lista de Sócios: a equipe abre o Portal do Associado COMO o sócio (mesmas telas e funções).
    // Sessão própria do portal, marcada com quem abriu (staff_user_id), 1 h, sem "aparelho confiável"; cada ação fica em portal_events.
    if (action === 'portal_view_as') {
      if (!(await callerCan(caller, 'socios.manage'))) throw new AuthError('Seu perfil não permite isso.', 403);
      const memberId = String(body.member_id ?? '');
      if (!UUID_RE.test(memberId)) return fail('Escolha o sócio.');
      const { data: mem } = await db.from('soc_members').select('id, contract_status').eq('org_id', org).eq('id', memberId).maybeSingle();
      const mm = mem as { id: string; contract_status: string } | null;
      if (!mm) return fail('Sócio não encontrado.', 404);
      if (['rescindido', 'transferido'].includes(mm.contract_status)) return fail('Contrato encerrado: o portal fica fechado para este sócio.');
      const { data: st } = await db.from('site_settings').select('public_slug, portal_enabled').eq('org_id', org).maybeSingle();
      const ss = st as { public_slug: string | null; portal_enabled: boolean } | null;
      if (!ss?.portal_enabled || !ss.public_slug) return fail('Ligue o portal em Parque → Portal do associado → Configurações.');
      const raw = new Uint8Array(32); crypto.getRandomValues(raw);
      const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), (b) => b.toString(16).padStart(2, '0')).join('');
      const { error: se } = await db.from('portal_sessions').insert({ org_id: org, member_id: memberId, token_hash: hash, staff_user_id: caller.userId,
        expires_at: new Date(Date.now() + 3600_000).toISOString(), user_agent: 'equipe (CRM)' });
      if (se) return fail('Não foi possível abrir o portal agora.', 500);
      await db.from('portal_events').insert({ org_id: org, member_id: memberId, kind: 'equipe_entrou', ok: true, meta: { by: caller.userId } }).then(() => null, () => null);
      await db.from('soc_events').insert({ org_id: org, member_id: memberId, kind: 'observacao', actor: caller.userId,
        meta: { texto: 'Equipe abriu o Portal do Associado como o sócio (ver como o associado).' } }).then(() => null, () => null);
      return jsonResponse({ ok: true, token, slug: ss.public_slug });
    }

    // Sócios → Ações → "Reenviar boas-vindas": e-mail com o nº e o caminho do portal (para o e-mail que está no cadastro agora).
    if (action === 'member_welcome') {
      if (!(await callerCan(caller, 'socios.manage'))) throw new AuthError('Seu perfil não permite isso.', 403);
      const ids = (Array.isArray(body.member_ids) ? body.member_ids : []).map(String).filter((x: string) => UUID_RE.test(x)).slice(0, 50);
      if (!ids.length) return fail('Escolha o sócio.');
      const { data: mem } = await db.from('soc_members').select('id').eq('org_id', org).in('id', ids);
      const results: Array<{ id: string; ok: boolean; to?: string; error?: string }> = [];
      for (const m of (mem ?? []) as Array<{ id: string }>) results.push({ id: m.id, ...(await sendMemberWelcome(db, m.id, 'reenviado pela equipe')) });
      await db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: 'boas_vindas_reenviadas', detail: { total: results.length, ok: results.filter((r) => r.ok).length } }).then(() => null, () => null);
      return jsonResponse({ ok: true, results });
    }

    if (action === 'reconcile') {
      if (!(await callerCan(caller, 'site.manage'))) throw new AuthError('Seu perfil não permite conferir pedidos.', 403);
      const id = String(body.order_id ?? '');
      if (!UUID_RE.test(id)) return fail('Pedido inválido.');
      const { data } = await db.from('site_orders').select('id, org_id, code, status, amount_cents, payment_method, card_provider, asaas_payment_id, getnet_intents').eq('id', id).maybeSingle();
      const o = data as { id: string; org_id: string; code: string; status: string; amount_cents: number; payment_method: string; card_provider: string | null; asaas_payment_id: string | null; getnet_intents: string[] } | null;
      if (!o || o.org_id !== org) return fail('Pedido não encontrado.', 404);
      if (o.status === 'pago') return jsonResponse({ ok: true, result: 'ja_pago', message: 'Este pedido já está pago.' });
      const audit = (detail: Record<string, unknown>) => db.from('site_audit').insert({ org_id: org, actor: caller.userId, action: 'pedido_conferido', detail: { code: o.code, ...detail } });

      if (o.payment_method === 'card' && o.card_provider !== 'asaas') {
        const ctx = await loadGetnet(org);
        if (!ctx) return fail('Getnet não configurada.');
        for (const intent of [...(o.getnet_intents ?? [])].reverse()) {
          if (intent.startsWith('pay:')) {   // cartão digitado no site (API de pagamentos): consulta pelo id do pagamento
            const st = await getnetPaymentInfo(ctx, intent.slice(4)).catch(() => '');
            if (st === 'APPROVED') {
              await db.from('site_orders').update({ getnet_payment_id: intent.slice(4) }).eq('id', o.id);
              const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: dayInAcre(), p_value_cents: Number(o.amount_cents), p_event: 'getnet:conferido' });
              if (error) throw error;
              await welcomeAfterSitePaid(db, o.id);
              await audit({ gateway: 'getnet', result: 'pago' });
              return jsonResponse({ ok: true, result: 'pago', message: 'A Getnet confirmou o pagamento. Pedido baixado e sócio criado.' });
            }
            continue;
          }
          const j = await getnetFetch(ctx, `/dpy/web-checkout/v1/payment-intent/${intent}`);
          const amt = authorizedAmount(j);
          if (intentPaid(j) && amt != null && amt >= Number(o.amount_cents)) {
            const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: dayInAcre(), p_value_cents: Number(o.amount_cents), p_event: 'getnet:conferido' });
            if (error) throw error;
            await welcomeAfterSitePaid(db, o.id);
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
        const value = pay.billingType === 'CREDIT_CARD' ? Number(o.amount_cents) : asaasToCents(pay.value);   // cartão parcelado: 1ª parcela, total já aprovado
        if (value < Number(o.amount_cents)) {
          await audit({ gateway: 'asaas', result: 'valor_divergente', status: st });
          return jsonResponse({ ok: true, result: 'valor_divergente', message: 'O ASAAS mostra pago, mas com valor menor que o pedido. Confira no ASAAS.' });
        }
        const paidDate = String(pay.clientPaymentDate ?? pay.paymentDate ?? pay.confirmedDate ?? '').slice(0, 10) || null;
        const { error } = await db.rpc('site_order_paid', { p_order: o.id, p_paid_date: paidDate, p_value_cents: value, p_event: `asaas:${st}:conferido` });
        if (error) throw error;
        await welcomeAfterSitePaid(db, o.id);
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
