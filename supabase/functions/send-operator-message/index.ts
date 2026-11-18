// ============================================================================
// send-operator-message
// ----------------------------------------------------------------------------
// Operator or admin replies inside a conversation. We ALWAYS persist the
// message (so UI updates optimistically via realtime) and then optionally
// forward the message to Meta's session-messages endpoint — which only works
// if the contact has messaged the tenant in the last 24 h (Meta's session
// window). Failures there are recorded in meta_status but do NOT fail the
// DB write; the row carries the Meta error for ops visibility.
//
// is_private_note=true bypasses the Meta call entirely — private notes are
// internal and never touch WhatsApp.
// ============================================================================

import { requirePermission, AuthError } from '../_shared/auth.ts';
import { getAdminClient } from '../_shared/supabase-admin.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { friendlySendError, sendInboxWithResolve } from '../_shared/inbox-delivery.ts';

interface Payload {
  conversation_id?: string;
  content?: string;
  is_private_note?: boolean;
  // Responder citando uma mensagem desta conversa.
  reply_to_message_id?: string;
  // Mensagem encaminhada de outra conversa (só marca a linha).
  forwarded?: boolean;
}

type QuotedMsg = { id: string; zernio_message_id: string | null; platform_message_id: string | null };

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;

  try {
    // Permissão real (perfil + exceções), validada no servidor: "Responder conversa".
    const caller = await requirePermission(req, 'inbox.reply');

    let body: Payload;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ ok: false, error: 'JSON inválido.' }, { status: 400 });
    }

    const conversationId = body.conversation_id?.trim();
    const content = (body.content ?? '').trim();
    const isPrivate = Boolean(body.is_private_note);
    const replyToId = body.reply_to_message_id?.trim() || null;
    const forwarded = Boolean(body.forwarded) && !isPrivate;

    if (!conversationId) return jsonResponse({ ok: false, error: 'conversation_id ausente.' }, { status: 400 });
    if (!content) return jsonResponse({ ok: false, error: 'Conteúdo vazio.' }, { status: 400 });

    // Meta Cloud API rejeita mensagens > 4096 caracteres no body de texto.
    // Notas privadas seguem o mesmo limite por consistência (e para evitar
    // BLOBs gigantes ocupando a tabela messages).
    const MAX_CONTENT_LENGTH = 4096;
    if (content.length > MAX_CONTENT_LENGTH) {
      return jsonResponse(
        { ok: false, error: `Conteúdo excede ${MAX_CONTENT_LENGTH} caracteres (limite da Meta Cloud API).` },
        { status: 400 },
      );
    }

    const admin = getAdminClient();

    const { data: conv, error: convErr } = await admin
      .from('conversations')
      .select('id, org_id, contact_id, status, channel, channel_id, zernio_conversation_id, zernio_account_id, provider, assigned_to')
      .eq('id', conversationId)
      .maybeSingle();
    if (convErr) return jsonResponse({ ok: false, error: convErr.message }, { status: 500 });
    if (!conv) {
      return jsonResponse({ ok: false, error: 'Conversa não encontrada.' }, { status: 404 });
    }
    // Cross-check de org: a conversa deve pertencer à org do caller.
    if ((conv as { org_id: string }).org_id !== caller.orgId) {
      return jsonResponse({ ok: false, error: 'Conversa não encontrada.' }, { status: 404 });
    }

    // Mensagem citada: precisa ser desta mesma conversa (e org).
    let quoted: QuotedMsg | null = null;
    if (replyToId) {
      const { data: q } = await admin
        .from('messages')
        .select('*')
        .eq('id', replyToId)
        .eq('conversation_id', conversationId)
        .eq('org_id', caller.orgId)
        .maybeSingle();
      if (!q) return jsonResponse({ ok: false, error: 'Mensagem citada não encontrada nesta conversa.' }, { status: 400 });
      quoted = q as QuotedMsg;
    }

    const convRow0 = conv as { channel: 'whatsapp' | 'instagram' | null };
    const channel = convRow0.channel === 'instagram' ? 'instagram' : 'whatsapp';

    // Janela de mensagens — calculada no servidor, nunca confiando no cliente.
    // WhatsApp: 24h, sem exceção (fora dela só template — ver
    // send-operator-template). Instagram: 24h livre; de 24h até 7 dias, só
    // atendimento HUMANO pode responder via texto livre com a tag HUMAN_AGENT
    // (confirmado em docs.zernio.com/platforms/instagram) — e é exatamente o
    // que esta function é: todo caller aqui já passou por requireOrgCaller
    // como admin/operator, nunca a IA. Acima de 7 dias, nem isso é permitido.
    let humanAgentTag = false;
    if (!isPrivate && channel === 'instagram') {
      const { data: lastInbound } = await admin
        .from('messages')
        .select('created_at')
        .eq('conversation_id', conversationId)
        .eq('direction', 'inbound')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const lastInboundAt = (lastInbound as { created_at?: string } | null)?.created_at;
      const hoursSince = lastInboundAt
        ? (Date.now() - new Date(lastInboundAt).getTime()) / (60 * 60 * 1000)
        : Infinity;
      if (hoursSince > 24) {
        if (hoursSince > 24 * 7) {
          return jsonResponse(
            {
              ok: false,
              error: 'Mais de 7 dias desde a última mensagem do contato no Instagram — a Meta não permite mais nenhuma resposta nesta conversa. Peça pro contato mandar mensagem de novo.',
            },
            { status: 400 },
          );
        }
        humanAgentTag = true;
      }
    }

    // Insert the message row first. UI gets it from realtime immediately.
    const { data: inserted, error: insErr } = await admin
      .from('messages')
      .insert({
        org_id: caller.orgId,
        conversation_id: conversationId,
        direction: 'outbound',
        sender_type: 'operator',
        sender_id: caller.userId,
        content_type: isPrivate ? 'note' : 'text',
        content,
        is_private_note: isPrivate,
        ...(quoted ? { reply_to_id: quoted.id } : {}),
        ...(forwarded ? { forwarded: true } : {}),
      })
      .select()
      .single();
    if (insErr) return jsonResponse({ ok: false, error: insErr.message }, { status: 500 });
    const message = inserted as { id: string };

    // Bump conversation timestamps for ordering.
    // Responder NÃO tira a conversa de quem é o responsável (18/11/2026): só assume quem responde se ela estiver na fila (sem
    // responsável). Transferida para o Alfredo continua com o Alfredo mesmo quando outra pessoa (ex.: quem vê todas) responde.
    const keepOwner = (conv as { assigned_to?: string | null }).assigned_to ?? null;
    await admin
      .from('conversations')
      .update({
        last_message_at: new Date().toISOString(),
        // If a human starts typing, flip the status so the AI pauses.
        ...(isPrivate
          ? {}
          : { status: 'human_active', ai_paused: true, ...(keepOwner ? {} : { assigned_to: caller.userId, assigned_at: new Date().toISOString() }) }),
      })
      .eq('id', conversationId);

    if (isPrivate) {
      return jsonResponse({ ok: true, message_id: message.id, sent_to_zernio: false });
    }

    // Envia via Zernio. Mensagem livre exige a janela de 24h aberta (ou, no
    // Instagram, a extensão de 7 dias com HUMAN_AGENT calculada acima); fora
    // dela o Zernio responde com erro (registrado em meta_status, sem falhar
    // o DB).
    const convRow = conv as {
      contact_id: string;
      channel: 'whatsapp' | 'instagram' | null;
      channel_id?: string | null;
      zernio_conversation_id: string | null;
      zernio_account_id?: string | null;
      provider?: string | null;
    };

    try {
      const { data: contactRow } = await admin
        .from('contacts')
        .select('phone, instagram_id')
        .eq('id', convRow.contact_id)
        .maybeSingle();
      const contact = (contactRow as { phone?: string; instagram_id?: string } | null) ?? {};

      const zernioMessageId = await sendInboxWithResolve(
        admin,
        {
          conversationRowId: conversationId,
          orgId: caller.orgId,
          channel,
          phone: contact.phone ?? null,
          instagramId: contact.instagram_id ?? null,
          storedZernioConversationId: convRow.zernio_conversation_id,
          channelId: convRow.channel_id ?? null,
          zernioAccountId: convRow.zernio_account_id ?? null,
          provider: convRow.provider ?? null,
        },
        {
          text: content,
          humanAgentTag,
          // Citação nativa no WhatsApp/Instagram: Zernio pede o id da Meta;
          // UAZAPI o id da mensagem na instância. Sem id, vai sem citação.
          ...(quoted?.platform_message_id ? { replyTo: quoted.platform_message_id } : {}),
          ...(quoted?.zernio_message_id ? { replyIdUazapi: quoted.zernio_message_id } : {}),
        },
      );

      await admin
        .from('messages')
        .update({ meta_status: 'sent', zernio_message_id: zernioMessageId })
        .eq('id', message.id);

      return jsonResponse({
        ok: true,
        message_id: message.id,
        sent_to_zernio: true,
        zernio_message_id: zernioMessageId,
      });
    } catch (err) {
      const reason = friendlySendError(err);
      await admin
        .from('messages')
        .update({ meta_status: 'failed', error_reason: reason })
        .eq('id', message.id);
      return jsonResponse({
        ok: true,
        message_id: message.id,
        sent_to_zernio: false,
        zernio_error: reason,
      });
    }
  } catch (err) {
    if (err instanceof AuthError) {
      return jsonResponse({ ok: false, error: err.message }, { status: err.status });
    }
    console.error('send-operator-message error', err);
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 },
    );
  }
});
