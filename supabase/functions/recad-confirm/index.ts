// ============================================================================
// recad-confirm (18/11/2026) — mensagem de confirmação para o associado cujo
// recadastramento foi CONFERIDO (ou já lançado), pelo WhatsApp (número UAZAPI).
//
// A tela manda UM envio por chamada (com intervalo entre um e outro, para o número
// não ser bloqueado por disparo em massa). Aqui:
//   • permissão recad.manage, envio da MESMA org, status conferido/lancado;
//   • não manda duas vezes (evento `confirmacao_enviada` em recad_events) — salvo `force`;
//   • {nome} no texto vira o primeiro nome do titular;
//   • se já existe conversa com esse número, a mensagem aparece no Atendimento.
// Body: { submission_id, channel_id, text, force? }
// ============================================================================

import { AuthError, requirePermission } from '../_shared/auth.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { getChannelById } from '../_shared/channels.ts';
import { uazapiContextFromChannel, uazapiSendText } from '../_shared/uazapi.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function firstName(name: string): string {
  const f = name.trim().split(/\s+/)[0] ?? '';
  return f ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : '';
}

// Só dígitos, com 55; null se não for um celular/telefone do Brasil.
function waDigits(raw: string | null): string | null {
  let d = (raw ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return /^55\d{10,11}$/.test(d) ? d : null;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const caller = await requirePermission(req, 'recad.manage');
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return jsonResponse({ ok: false, error: 'JSON inválido.' }, { status: 400 }); }

    const subId = String(body.submission_id ?? '');
    const channelId = String(body.channel_id ?? '');
    const template = String(body.text ?? '').trim();
    if (!UUID.test(subId) || !UUID.test(channelId)) return jsonResponse({ ok: false, error: 'Dados inválidos.' }, { status: 400 });
    if (template.length < 10 || template.length > 2000) return jsonResponse({ ok: false, error: 'A mensagem precisa ter entre 10 e 2.000 caracteres.' }, { status: 400 });

    const admin = getAdminClient();
    const { data: sub } = await admin.from('recad_submissions')
      .select('id, org_id, status, holder_name, holder_phone, contact_id, protocol').eq('id', subId).maybeSingle();
    const s = sub as { id: string; org_id: string; status: string; holder_name: string; holder_phone: string | null; contact_id: string | null; protocol: number } | null;
    if (!s || s.org_id !== caller.orgId) return jsonResponse({ ok: false, error: 'Cadastro não encontrado.' }, { status: 404 });
    if (s.status !== 'conferido' && s.status !== 'lancado') {
      return jsonResponse({ ok: false, skipped: 'status', error: 'Só cadastros conferidos (prontos para lançar) ou lançados.' }, { status: 409 });
    }
    if (body.force !== true) {
      const { count } = await admin.from('recad_events').select('id', { count: 'exact', head: true })
        .eq('submission_id', s.id).eq('kind', 'confirmacao_enviada');
      if ((count ?? 0) > 0) return jsonResponse({ ok: false, skipped: 'already', error: 'Confirmação já enviada antes.' }, { status: 409 });
    }
    const phone = waDigits(s.holder_phone);
    if (!phone) return jsonResponse({ ok: false, skipped: 'phone', error: 'WhatsApp do titular inválido.' }, { status: 422 });

    const channel = await getChannelById(admin, channelId);
    if (!channel || channel.org_id !== caller.orgId || channel.provider !== 'uazapi') {
      return jsonResponse({ ok: false, error: 'Escolha um número WhatsApp (UAZAPI) desta organização.' }, { status: 400 });
    }
    if (!channel.is_active) return jsonResponse({ ok: false, error: `O número "${channel.label}" está desativado.` }, { status: 400 });

    const nome = firstName(s.holder_name);
    const text = template.replace(/\{nome\}/gi, nome).replace(/,\s*!/g, '!').replace(/Oi\s*!/, 'Oi!');

    const uctx = await uazapiContextFromChannel(channel);
    const { messageId } = await uazapiSendText(uctx, { phone, text });

    await admin.from('recad_events').insert({
      org_id: s.org_id, submission_id: s.id, kind: 'confirmacao_enviada', actor: caller.userId,
      meta: { canal: channel.label },
    });

    // Aparece no Atendimento quando já existe conversa com esse número (o webhook ignora o que a API manda).
    try {
      let contactId = s.contact_id;
      if (!contactId) {
        const { data: c } = await admin.from('contacts').select('id').eq('org_id', s.org_id).in('phone', [`+${phone}`, phone]).limit(1).maybeSingle();
        contactId = (c as { id: string } | null)?.id ?? null;
      }
      if (contactId) {
        const { data: conv } = await admin.from('conversations').select('id')
          .eq('org_id', s.org_id).eq('contact_id', contactId).eq('channel', 'whatsapp').limit(1).maybeSingle();
        const convId = (conv as { id: string } | null)?.id;
        if (convId) {
          await admin.from('messages').insert({
            org_id: s.org_id, conversation_id: convId, direction: 'outbound', sender_type: 'operator', sender_id: caller.userId,
            content_type: 'text', content: text, is_private_note: false, meta_status: 'sent', zernio_message_id: messageId,
          });
          await admin.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', convId);
        }
      }
    } catch (e) {
      console.warn(JSON.stringify({ event: 'recad_confirm_inbox_copy_failed', message: (e as Error).message }));
    }

    console.log(JSON.stringify({ event: 'recad_confirm_sent', org_id: s.org_id, protocol: s.protocol, user_id: caller.userId }));
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return jsonResponse({ ok: false, error: err.message }, { status: err.status });
    const msg = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ event: 'recad_confirm_failed', message: msg }));
    return jsonResponse({ ok: false, error: `Não foi possível enviar: ${msg}` }, { status: 502 });
  }
});
