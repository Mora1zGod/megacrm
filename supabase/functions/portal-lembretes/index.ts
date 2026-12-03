// ============================================================================
// portal-lembretes — aviso de vencimento das parcelas do sócio (cron 1x/dia, 08:20 no Acre)  (03/12/2026)
// ----------------------------------------------------------------------------
// Para cada organização com "Avisar vencimento" ligado (site_settings.portal_reminders_enabled):
//   parcela ABERTA que vence daqui a 3 dias (d3) ou hoje (d0), de sócio que não está encerrado →
//   WhatsApp oficial com o modelo de UTILIDADE (site_settings.portal_reminder_template, precisa estar APROVADO na Meta);
//   sem modelo aprovado / sem telefone / falhou → e-mail com o botão para o Portal do Associado.
// soc_reminders (UNIQUE parcela+tipo) é gravado ANTES do envio: nunca manda duas vezes, mesmo se o cron rodar de novo.
// Só a service role chama (pg_cron → _cron_invoke_edge). Nada de dado do cartão; mensagem só com nome, parcela, valor e data.
// ============================================================================
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { requireServiceRole } from '../_shared/auth.ts';
import { loadOrgZernioContext } from '../_shared/channels.ts';
import { createInboxConversation, isConversationNotFoundError, listTemplates, resolveInboxConversation, sendInboxTemplate } from '../_shared/zernio.ts';
import { brandMail, sendSystemMail } from '../_shared/system-mail.ts';
import { siteBase } from '../_shared/soc-welcome.ts';

type Db = ReturnType<typeof getAdminClient>;
const ENDED = ['rescindido', 'transferido'];
const MAX_PER_RUN = 400;

const dayInAcre = (offset = 0) => new Date(Date.now() - 5 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const money = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const digits = (s: string | null) => (s ?? '').replace(/\D/g, '');
const first = (n: string) => (n.trim().split(/\s+/)[0] ?? '').toUpperCase();

async function sendWhatsApp(db: Db, org: string, phone: string, template: string, params: string[]) {
  const wa = phone.startsWith('55') && phone.length >= 12 ? phone : `55${phone}`;
  const z = await loadOrgZernioContext(db, org, null);
  let conv: string | null = null;
  for (const pid of [`+${wa}`, wa]) {
    const f = await resolveInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: pid }).catch(() => null);
    if (f?.id) { conv = f.id; break; }
  }
  if (!conv) conv = (await createInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: `+${wa}` })).conversationId;
  if (!conv) throw new Error('conversa não criada');
  const components = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }];
  try {
    await sendInboxTemplate({ apiKey: z.apiKey, accountId: z.accountId, conversationId: conv, name: template, language: 'pt_BR', components });
  } catch (e) {
    if (!isConversationNotFoundError(e)) throw e;
    const c = await createInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: `+${wa}` });
    if (!c.conversationId) throw e;
    await sendInboxTemplate({ apiKey: z.apiKey, accountId: z.accountId, conversationId: c.conversationId, name: template, language: 'pt_BR', components });
  }
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try { await requireServiceRole(req); } catch { return jsonResponse({ ok: false, error: 'Forbidden' }, { status: 403 }); }
  const db = getAdminClient();
  const today = dayInAcre(), in3 = dayInAcre(3);

  const { data: sites } = await db.from('site_settings').select('org_id, public_slug, portal_enabled, portal_reminder_template').eq('portal_reminders_enabled', true);
  const out: Array<Record<string, unknown>> = [];
  for (const s of (sites ?? []) as Array<{ org_id: string; public_slug: string | null; portal_enabled: boolean; portal_reminder_template: string }>) {
    const { data: inst } = await db.from('soc_installments').select('id, member_id, number, label, due_date, amount_cents')
      .eq('org_id', s.org_id).eq('status', 'aberta').in('due_date', [today, in3]).gt('amount_cents', 0).limit(MAX_PER_RUN);
    const rows = (inst ?? []) as Array<{ id: string; member_id: string; number: number; label: string | null; due_date: string; amount_cents: number }>;
    if (!rows.length) { out.push({ org: s.org_id, parcelas: 0 }); continue; }
    const { data: mem } = await db.from('soc_members').select('id, holder_name, holder_phone, holder_email, contract_status')
      .in('id', [...new Set(rows.map((r) => r.member_id))]);
    const byId = new Map(((mem ?? []) as Array<{ id: string; holder_name: string; holder_phone: string | null; holder_email: string | null; contract_status: string }>).map((m) => [m.id, m]));
    const { data: org } = await db.from('organizations').select('name, logo_url').eq('id', s.org_id).maybeSingle();
    const o = (org ?? { name: 'AMAI Park', logo_url: null }) as { name: string; logo_url: string | null };
    const portalUrl = s.portal_enabled && s.public_slug ? `${await siteBase(s.org_id)}/site/${s.public_slug}/portal` : null;
    // modelo do WhatsApp só se estiver APROVADO (senão vai por e-mail)
    let waOk = false;
    try {
      const z = await loadOrgZernioContext(db, s.org_id, null);
      const list = await listTemplates(z.apiKey, z.accountId);
      waOk = (list.find((t) => t.name === s.portal_reminder_template)?.status ?? '').toUpperCase() === 'APPROVED';
    } catch { waOk = false; }
    let wa = 0, mail = 0, fail = 0;
    for (const r of rows) {
      const m = byId.get(r.member_id);
      if (!m || ENDED.includes(m.contract_status)) continue;
      const kind = r.due_date === today ? 'd0' : 'd3';
      // reserva o aviso antes de mandar (UNIQUE parcela+tipo): se já existe, já foi avisado
      const { data: rem, error: remErr } = await db.from('soc_reminders').insert({ org_id: s.org_id, member_id: m.id, installment_id: r.id, kind }).select('id').single();
      if (remErr || !rem) continue;
      const label = r.label ?? (r.number === 0 ? 'Entrada' : `Parcela ${r.number}`);
      const quando = kind === 'd0' ? `hoje, ${br(r.due_date)}` : br(r.due_date);
      const phone = digits(m.holder_phone).replace(/^0+/, '');
      let channel: 'whatsapp' | 'email' | 'falhou' = 'falhou', err: string | null = null;
      if (waOk && phone.length >= 10 && portalUrl) {
        try {
          await sendWhatsApp(db, s.org_id, phone, s.portal_reminder_template, [first(m.holder_name), label, money(r.amount_cents), quando, portalUrl]);
          channel = 'whatsapp';
        } catch (e) { err = e instanceof Error ? e.message.slice(0, 300) : String(e); }
      }
      if (channel === 'falhou' && m.holder_email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.holder_email)) {
        const msg = brandMail({
          orgName: o.name, logoUrl: o.logo_url, title: kind === 'd0' ? 'Sua parcela vence hoje' : 'Sua parcela vence em 3 dias',
          paragraphs: [`Olá, ${first(m.holder_name)}!`, `A **${label}** do seu plano, no valor de **R$ ${money(r.amount_cents)}**, vence em **${quando}**.`,
            portalUrl ? 'Você pode pagar por Pix no Portal do Associado, em Pagamentos. A baixa é automática assim que o pagamento cai.' : 'Fale com a Central de Atendimento para pagar.',
            'Se você já pagou, desconsidere este aviso.'],
          ...(portalUrl ? { button: { label: 'Pagar pelo Portal', url: portalUrl } } : {}),
        });
        const res = await sendSystemMail(s.org_id, { to: m.holder_email, subject: `${kind === 'd0' ? 'Vence hoje' : 'Vence em 3 dias'}: ${label} — ${o.name}`, html: msg.html, text: msg.text });
        if (res.ok) channel = 'email'; else err = res.error ?? err;
      }
      await db.from('soc_reminders').update({ channel, error: channel === 'falhou' ? (err ?? 'sem WhatsApp nem e-mail') : null }).eq('id', (rem as { id: string }).id);
      if (channel === 'whatsapp') wa++; else if (channel === 'email') mail++; else fail++;
      if (channel !== 'falhou') {
        await db.from('soc_events').insert({ org_id: s.org_id, member_id: m.id, kind: 'observacao', actor: null,
          meta: { texto: `Aviso de vencimento (${kind === 'd0' ? 'no dia' : '3 dias antes'}) da ${label} enviado por ${channel === 'whatsapp' ? 'WhatsApp' : 'e-mail'}.` } }).then(() => null, () => null);
      }
    }
    out.push({ org: s.org_id, parcelas: rows.length, whatsapp: wa, email: mail, falhou: fail, modelo_aprovado: waOk });
  }
  console.log(JSON.stringify({ event: 'portal_lembretes', today, out }));
  return jsonResponse({ ok: true, today, out });
});
