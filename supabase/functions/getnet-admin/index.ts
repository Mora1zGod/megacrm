// ============================================================================
// getnet-admin — configuração do cartão (Getnet Web Checkout). Permissão: financial.setup.
//   { action: 'config_status' }                                              → o que está salvo (sem segredos) + URL do aviso
//   { action: 'save_config', client_id?, client_secret?, seller_id?, env, site_origin? }
//        → testa o token na Getnet ANTES de salvar; gera usuário/senha do aviso (webhook); cadastra na Getnet
//          (PUT /technical-configurations: URLs de retorno do site, cores e o aviso). Se a Getnet recusar essa parte,
//          as credenciais ficam salvas e a tela mostra URL/usuário/senha para cadastrar no portal da Getnet.
//   { action: 'business' }                                                   → meios/bandeiras/parcelas ativos na Getnet (só leitura)
// Segredos (client_secret, senha do aviso) nunca voltam para a tela depois de salvos — só "…últimos 4".
// ============================================================================
import { AuthError, callerCan, requireOrgCaller, type Caller } from '../_shared/auth.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { getCredential, setCredential } from '../_shared/credentials.ts';
import { GETNET_HOSTS, GetnetError, getnetFetch, getnetToken, loadGetnet, type GetnetEnv } from '../_shared/getnet.ts';

type OrgCaller = Caller & { orgId: string };

function fail(message: string, status = 400): Response {
  return jsonResponse({ ok: false, error: message }, { status });
}

function randomHex(n: number): string {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

const hint = (v: string | null) => (v ? `…${v.slice(-4)}` : null);

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const caller = (await requireOrgCaller(req)) as OrgCaller;
    if (!(await callerCan(caller, 'financial.setup'))) throw new AuthError('Seu perfil não permite configurar a Getnet. Peça ao administrador.', 403);
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return fail('Requisição inválida.'); }
    const action = String(body.action ?? '');
    const org = caller.orgId;
    // endereço curto do aviso (…/getnet-webhook/amai) quando o site tem apelido; o antigo (?org=<uuid>) continua valendo
    const { data: ss } = await getAdminClient().from('site_settings').select('public_slug').eq('org_id', org).maybeSingle();
    const slug = (ss as { public_slug?: string | null } | null)?.public_slug;
    const webhookUrl = `${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/getnet-webhook${slug && /^[a-z0-9-]{2,40}$/.test(slug) ? `/${slug}` : `?org=${org}`}`;

    if (action === 'config_status') {
      const [id, secret, seller, env, wu, cfgAt, cfgErr] = await Promise.all([
        getCredential(org, 'getnet_client_id'), getCredential(org, 'getnet_client_secret'), getCredential(org, 'getnet_seller_id'),
        getCredential(org, 'getnet_env'), getCredential(org, 'getnet_webhook_user'), getCredential(org, 'getnet_configured_at'),
        // aviso sem erro era gravado como '' (cifra vazia = ilegível): erro de leitura aqui conta como "sem erro"
        getCredential(org, 'getnet_config_error').catch(() => null),
      ]);
      const { data: site } = await getAdminClient().from('site_settings').select('card_enabled, public_slug').eq('org_id', org).maybeSingle();
      return jsonResponse({
        ok: true, configured: Boolean(id && secret), client_id_hint: hint(id), secret_hint: hint(secret), seller_id: seller,
        env: env === 'homolog' ? 'homolog' : 'production', webhook_url: webhookUrl, webhook_user: wu,
        registered_at: cfgAt, register_error: cfgErr && cfgErr !== '-' ? cfgErr : null, site_card_enabled: Boolean((site as { card_enabled?: boolean } | null)?.card_enabled),
      });
    }

    if (action === 'save_config') {
      const env: GetnetEnv = body.env === 'homolog' ? 'homolog' : 'production';
      const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
      const newId = s(body.client_id, 200);
      const newSecret = s(body.client_secret, 400);
      const newSeller = s(body.seller_id, 100);
      const clientId = newId || (await getCredential(org, 'getnet_client_id')) || '';
      const clientSecret = newSecret || (await getCredential(org, 'getnet_client_secret')) || '';
      if (!clientId || !clientSecret) return fail('Informe o Client ID e o Client Secret da Getnet.');
      if (newSeller && !/^[A-Za-z0-9-]{4,100}$/.test(newSeller)) return fail('Seller ID inválido: só letras, números e hífen.');

      // 1) testa antes de salvar
      try {
        await getnetToken({ api: GETNET_HOSTS[env].api, clientId, clientSecret });
      } catch (e) {
        return fail(e instanceof Error ? e.message : 'A Getnet recusou as credenciais.');
      }
      if (newId) await setCredential(org, 'getnet_client_id', newId);
      if (newSecret) await setCredential(org, 'getnet_client_secret', newSecret);
      if (newSeller) await setCredential(org, 'getnet_seller_id', newSeller);
      await setCredential(org, 'getnet_env', env);

      // 2) usuário/senha do aviso (gera uma vez; "regenerate" troca)
      let wu = await getCredential(org, 'getnet_webhook_user');
      let wp = await getCredential(org, 'getnet_webhook_pass');
      if (!wu || !wp || body.regenerate_webhook === true) {
        wu = `amai_${randomHex(6)}`;
        wp = randomHex(24);
        await setCredential(org, 'getnet_webhook_user', wu);
        await setCredential(org, 'getnet_webhook_pass', wp);
      }

      // 3) cadastra na Getnet: retorno do site + aviso + cores AMAI
      const origin = s(body.site_origin, 200);
      const okOrigin = /^https:\/\/([a-z0-9-]+\.)*amaipark\.com$/i.test(origin) ? origin : 'https://crm.amaipark.com';
      const { data: site } = await getAdminClient().from('site_settings').select('public_slug').eq('org_id', org).maybeSingle();
      const slug = (site as { public_slug?: string } | null)?.public_slug ?? 'amai';
      const back = `${okOrigin}/site/${slug}/retorno`;
      let registerError: string | null = null;
      try {
        const ctx = await loadGetnet(org);
        if (!ctx) throw new GetnetError('Credenciais não encontradas depois de salvar.');
        await getnetFetch(ctx, '/dpy/web-checkout/v1/technical-configurations', {
          method: 'PUT',
          body: JSON.stringify({
            success_url: `${back}?ok=1`, error_url: `${back}?ok=0`,
            domains: [new URL(okOrigin).host],
            layout_customization: { color: { primary: '#0057D6', accent: '#FFC700' }, hide_getnet_logo: false },
            notification: { url: webhookUrl, authentication_type: 'user_credentials', user_credentials: { user: wu, password: wp } },
          }),
        });
        await setCredential(org, 'getnet_configured_at', new Date().toISOString());
        await setCredential(org, 'getnet_config_error', '-'); // '-' = sem erro (texto vazio não decifra)
      } catch (e) {
        registerError = e instanceof Error ? e.message : String(e);
        await setCredential(org, 'getnet_config_error', registerError.slice(0, 300));
      }
      // senha do aviso só aparece AQUI (para cadastrar à mão se a Getnet recusou o cadastro automático)
      return jsonResponse({ ok: true, env, webhook_url: webhookUrl, webhook_user: wu, webhook_pass: registerError ? wp : null, register_error: registerError });
    }

    if (action === 'business') {
      const ctx = await loadGetnet(org);
      if (!ctx) return fail('Salve as credenciais primeiro.');
      let r: Record<string, unknown>;
      try {
        r = await getnetFetch(ctx, '/dpy/web-checkout/v1/business-configurations');
      } catch (e) {
        // 404 = a loja ainda não tem parcelas/bandeiras cadastradas no Web Checkout (o cliente vê só "1x à vista")
        if (e instanceof GetnetError && /404|not found/i.test(e.message)) {
          return fail('A Getnet ainda não cadastrou as parcelas e bandeiras desta loja no Web Checkout — por isso o cliente vê só "1x à vista". Peça ao suporte/gerente da Getnet: "configurar no Web Checkout (business configurations) do seller da AMAI PARK o crédito Visa, Master, Elo, Amex e Hipercard com parcelado lojista sem juros de 2x a 12x, débito e Pix".');
        }
        throw e;
      }
      const credit = (r.credit ?? {}) as Record<string, unknown>;
      const brands = Array.isArray(credit.brands) ? (credit.brands as Array<Record<string, unknown>>) : [];
      const summary = brands.map((b) => {
        const plans = Array.isArray(b.supported_installments) ? (b.supported_installments as Array<Record<string, unknown>>) : [];
        const all = plans.flatMap((p) => (Array.isArray(p.installments) ? (p.installments as number[]) : []));
        const interest = plans.flatMap((p) => (Array.isArray(p.installments_with_interest) ? (p.installments_with_interest as number[]) : []));
        return { brand: String(b.brand ?? '?'), enabled: Boolean(b.enabled), max_installments: all.length ? Math.max(...all) : 1,
          with_interest: [...new Set(interest)].sort((a, c) => a - c) };
      });
      return jsonResponse({ ok: true, credit_enabled: Boolean(credit.enabled), brands: summary,
        debit_enabled: Boolean((r.debit as Record<string, unknown> | undefined)?.enabled),
        pix_enabled: Boolean((r.instant_payment as Record<string, unknown> | undefined)?.enabled) });
    }

    return fail('Ação desconhecida.');
  } catch (err) {
    if (err instanceof AuthError) return fail(err.message, err.status);
    const msg = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ event: 'getnet_admin_error', message: msg }));
    // Mostra o motivo (sem segredos: só mensagens de erro do banco/rede) para dar para diagnosticar pela tela.
    return fail(err instanceof GetnetError ? msg : `Erro ao configurar a Getnet: ${msg.replace(/[A-Za-z0-9_-]{32,}/g, '…').slice(0, 200)}`, 500);
  }
});
