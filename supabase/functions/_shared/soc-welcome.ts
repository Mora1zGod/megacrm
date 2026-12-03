// Boas-vindas do sócio (03/12/2026): e-mail E WhatsApp (modelo de utilidade site_settings.portal_welcome_template, se aprovado na Meta)
// com o nº do passaporte e o caminho do Portal do Associado.
// Sai sozinho quando o pedido do site é pago (webhooks ASAAS/Getnet e o "Conferir" do painel) — 1 vez por pedido
// (site_orders.welcome_sent_at) — e pela equipe em Sócios → Ações → "Reenviar boas-vindas" (depois de corrigir o e-mail).
// Best-effort: nunca derruba quem chama. Não manda senha nem código: o associado cria a senha no "Primeiro acesso".
import { getCredential } from './credentials.ts';
import { brandMail, sendSystemMail } from './system-mail.ts';
import { sendWaTemplate, templateStatus } from './wa-template.ts';
import type { getAdminClient } from './supabase-admin.ts';

type Db = ReturnType<typeof getAdminClient>;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export async function siteBase(org: string): Promise<string> {
  // Mesmo critério da Getnet: só endereço https do domínio amaipark.com; senão o endereço oficial do CRM.
  const v = ((await getCredential(org, 'app_url').catch(() => null)) ?? '').trim().replace(/\/$/, '');
  return /^https:\/\/([a-z0-9-]+\.)*amaipark\.com$/i.test(v) ? v : 'https://crm.amaipark.com';
}

export type WelcomeResult = { ok: boolean; to?: string; error?: string; warn?: string };

export async function sendMemberWelcome(db: Db, memberId: string, why: string): Promise<WelcomeResult> {
  try {
    const { data } = await db.from('soc_members')
      .select('id, org_id, titulo, holder_name, holder_email, holder_phone, people_count, plan_id').eq('id', memberId).maybeSingle();
    const m = data as { id: string; org_id: string; titulo: string | null; holder_name: string; holder_email: string | null; holder_phone: string | null; people_count: number | null; plan_id: string | null } | null;
    if (!m) return { ok: false, error: 'Sócio não encontrado.' };
    const to = (m.holder_email ?? '').trim();
    const phone = (m.holder_phone ?? '').replace(/\D/g, '');
    if (!EMAIL_RE.test(to) && phone.length < 10) return { ok: false, error: 'O sócio não tem e-mail nem celular válidos. Corrija no cadastro e reenvie.' };
    const [{ data: org }, { data: st }, { data: plan }] = await Promise.all([
      db.from('organizations').select('name, logo_url').eq('id', m.org_id).maybeSingle(),
      db.from('site_settings').select('public_slug, portal_enabled, portal_welcome_template, portal_domain').eq('org_id', m.org_id).maybeSingle(),
      m.plan_id ? db.from('soc_plans').select('name').eq('id', m.plan_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const o = (org ?? { name: 'AMAI Park', logo_url: null }) as { name: string; logo_url: string | null };
    const s = st as { public_slug: string | null; portal_enabled: boolean; portal_welcome_template?: string } | null;
    const planName = (plan as { name?: string } | null)?.name ?? 'seu plano';
    const first = m.holder_name.trim().split(/\s+/)[0] ?? '';
    // domínio próprio do portal (associado.amaipark.com) quando configurado; senão o endereço antigo no CRM
    const pd = (s as { portal_domain?: string | null } | null)?.portal_domain;
    const portalUrl = s?.portal_enabled ? (pd && /^[a-z0-9-]+\.amaipark\.com$/.test(pd) ? `https://${pd}` : s.public_slug ? `${await siteBase(m.org_id)}/site/${s.public_slug}/portal` : null) : null;
    const people = m.people_count && m.people_count > 0 ? ` para ${m.people_count} pessoa${m.people_count > 1 ? 's' : ''}` : '';
    const paragraphs = [
      `Olá, ${first.toUpperCase()}!`,
      `Seu **${planName}**${people} está confirmado.${m.titulo ? ` Seu número de associado é **${m.titulo}**.` : ''}`,
      portalUrl
        ? 'No **Portal do Associado** você acompanha pagamentos, documentos e integrantes. No primeiro acesso, informe seu CPF, clique em **Primeiro acesso / Esqueci minha senha** e crie sua senha (o código de confirmação chega no seu WhatsApp ou e-mail).'
        : 'Em breve você recebe o acesso ao Portal do Associado.',
      'Nossa equipe confere seus dados e documentos e fala com você pelo WhatsApp. Guarde este e-mail.',
    ];
    const mail = brandMail({ orgName: o.name, logoUrl: o.logo_url, title: `Bem-vindo ao ${planName}!`, paragraphs,
      button: portalUrl ? { label: 'Acessar o Portal do Associado', url: portalUrl } : undefined });
    const sent: string[] = []; const fails: string[] = [];
    if (EMAIL_RE.test(to)) {
      const r = await sendSystemMail(m.org_id, { to, subject: `Bem-vindo ao ${planName} — ${o.name}`, html: mail.html, text: mail.text });
      if (r.ok) sent.push(to); else fails.push(`e-mail: ${r.error ?? 'falha no envio'}`);
    }
    // WhatsApp: só com o modelo aprovado na Meta (Portal do associado → Configurações → Criar modelo)
    const tpl = s?.portal_welcome_template || 'amai_boas_vindas';
    const tst = phone.length >= 10 ? await templateStatus(db, m.org_id, tpl) : null;
    if (phone.length < 10) fails.push('WhatsApp: sócio sem celular válido no cadastro');
    else if (!tst?.ok) fails.push(`WhatsApp: modelo ${tpl} não está aprovado (${tst?.status ?? '?'})`);
    else {
      try {
        // _v3 em diante: 3 variáveis (o link do portal vai no botão fixo do modelo); antes: 4 (link no texto)
        const ver = Number(/_v(\d+)$/.exec(tpl)?.[1] ?? 1);
        const params = [first.toUpperCase(), planName, m.titulo ?? '—'];
        await sendWaTemplate(db, m.org_id, phone, tpl, ver >= 3 ? params : [...params, portalUrl ?? 'o link que a nossa equipe vai te mandar']);
        sent.push('WhatsApp');
      } catch (e) { fails.push(`WhatsApp: ${e instanceof Error ? e.message.slice(0, 120) : 'falhou'}`); }
    }
    const txt = sent.length ? `Boas-vindas enviadas (${sent.join(' e ')})` : 'Boas-vindas NÃO enviadas';
    await db.from('soc_events').insert({ org_id: m.org_id, member_id: m.id, kind: 'observacao',
      meta: { texto: `${txt}${fails.length ? ` — ${fails.join('; ')}` : ''} (${why}).` } })
      .then(() => null, () => null);
    return sent.length ? { ok: true, to: sent.join(' e '), warn: fails.length ? fails.join('; ') : undefined } : { ok: false, to, error: fails.join('; ') || 'Sem e-mail e sem modelo de WhatsApp aprovado.' };
  } catch (e) {
    console.error(JSON.stringify({ event: 'soc_welcome_failed', member: memberId, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    return { ok: false, error: 'Falha no envio do e-mail.' };
  }
}

// Depois do site_order_paid: manda 1 vez por pedido (a marca é gravada antes de enviar para webhook repetido não duplicar).
export async function welcomeAfterSitePaid(db: Db, orderId: string): Promise<void> {
  try {
    const { data } = await db.from('site_orders').update({ welcome_sent_at: new Date().toISOString() })
      .eq('id', orderId).eq('status', 'pago').is('welcome_sent_at', null).not('member_id', 'is', null)
      .select('member_id, code').maybeSingle();
    const o = data as { member_id: string; code: string } | null;
    if (!o) return;
    await sendMemberWelcome(db, o.member_id, `compra no site, pedido ${o.code}`);
  } catch (e) {
    console.error(JSON.stringify({ event: 'soc_welcome_after_paid_failed', order: orderId, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
  }
}
