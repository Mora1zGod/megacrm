// ============================================================================
// zernio-webhook  (public, HMAC-verified)
// ----------------------------------------------------------------------------
// Receiver unico dos eventos do Zernio (substitui o antigo meta-webhook). Nao
// ha mais handshake/verify-token da Meta — o Zernio assina cada POST com
// HMAC-SHA256 no header X-Zernio-Signature (segredo: zernio_webhook_secret).
//
// Fluxo:
//   1. Valida X-Zernio-Signature (constant-time) contra o segredo do cofre.
//   2. Idempotencia: deduplica pelo event id estavel via whatsapp_hub.webhook_events.
//   3. Trata os eventos:
//        message.received                  → upsert conversa + mensagem (dispara IA via trigger)
//        message.sent/delivered/read/failed → status de campanha (broadcast) ou de mensagem 1:1
//        whatsapp.template.status_updated  → status do template (substitui o polling)
//        whatsapp.number.*                 → atualiza cache de saude do numero
//        account.disconnected              → log/alerta
//
// Deploy com --no-verify-jwt: o Zernio chama anonimamente; o HMAC e o unico gate.
//
// Os shapes seguem o OpenAPI do Zernio (WebhookPayloadMessage /
// WebhookPayloadMessageDeliveryStatus / WebhookPayloadWhatsAppTemplateStatusUpdated).
// A normalizacao abaixo continua tolerante a variacoes menores de campo.
//
// Nome do contato: nunca deixamos o "nome" ser, no fundo, o próprio telefone
// (acontece quando o WhatsApp do lead não tem nome de exibição configurado e
// a API devolve o número no campo de nome) — ver isPhoneLike/sanitizeName.
// ============================================================================

import { getAdminClient } from '../_shared/supabase-admin.ts';
import { getCredential, setCredential } from '../_shared/credentials.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { getInstagramProfile, getNumberInfo, loadZernioContext, type InstagramProfile } from '../_shared/zernio.ts';
import { cleanUsername, decideIgIdentity, needsProfileLookup } from '../_shared/instagram-identity.ts';
import { getChannelByZernioAccount, type ChannelRow } from '../_shared/channels.ts';
import { maybeAddLeadToFunnel } from '../_shared/funnel.ts';

type DeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

// --- HMAC ------------------------------------------------------------------

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Raw(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return new Uint8Array(mac);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// O formato do X-Zernio-Signature (hex vs base64) não está explícito na doc;
// aceitamos ambos, com prefixo opcional "sha256=", comparação constant-time.
function signatureMatches(header: string, mac: Uint8Array): boolean {
  const got = (header.startsWith('sha256=') ? header.slice(7) : header).trim();
  return timingSafeEqualStr(got, bytesToHex(mac)) || timingSafeEqualStr(got, bytesToBase64(mac));
}

// --- normalizacao do payload (conforme OpenAPI do Zernio) ------------------

interface ZernioEvent {
  id: string | null;
  type: string;
  data: Record<string, unknown>;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function str(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim() !== '') return v;
  }
  return null;
}

function normalizeEvent(payload: unknown): ZernioEvent {
  const root = asObject(payload);
  const type = str(root, ['type', 'event', 'eventType']) ?? '';
  const id = str(root, ['id', 'eventId', '_id']);
  const data = root.data ? asObject(root.data) : root;
  return { id: id ?? null, type, data };
}

function normalizePhone(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.startsWith('+') ? trimmed : `+${trimmed}`;
}

// Nunca deixa o "nome" do contato ser, no fundo, o próprio telefone.
function isPhoneLike(s: string): boolean {
  const stripped = s.replace(/[\s()+\-.]/g, '');
  return stripped.length >= 8 && /^\d+$/.test(stripped);
}

function sanitizeName(name: string | null): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed || isPhoneLike(trimmed)) return null;
  return trimmed;
}

// --- foto do contato ---------------------------------------------------------
// A foto do Instagram chega como link assinado da CDN da Meta, que EXPIRA em
// poucos dias (em 24/09, 116 de 138 fotos salvas já estavam mortas). Copiamos
// a imagem para o nosso Storage em segundo plano e gravamos o link permanente.
// Falha em silêncio: foto nunca pode atrapalhar o recebimento da mensagem.
// (WhatsApp oficial não envia foto do cliente — nada a copiar ali.)
const AVATAR_BUCKET = 'whatsapp-hub-media';
const AVATAR_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

function isArchivedPicture(url: string | null): boolean {
  return !!url && url.includes(`/storage/v1/object/public/${AVATAR_BUCKET}/`);
}

// Já temos cópia própria recente? Então não baixa de novo a cada mensagem
// (o link da Meta muda a cada evento mesmo quando a foto é a mesma).
function pictureIsFresh(url: string | null, updatedAt: string | null): boolean {
  if (!isArchivedPicture(url) || !updatedAt) return false;
  return Date.now() - new Date(updatedAt).getTime() < AVATAR_REFRESH_MS;
}

function archiveContactPicture(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  contactId: string,
  pictureUrl: string,
): void {
  const run = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(pictureUrl, { signal: ctrl.signal });
      if (!res.ok) return;
      const mime = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
      if (!mime.startsWith('image/')) return;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 5 * 1024 * 1024) return;
      const path = `${orgId}/avatars/${contactId}.jpg`;
      const { error: upErr } = await admin.storage
        .from(AVATAR_BUCKET)
        .upload(path, buf, { contentType: mime, upsert: true });
      if (upErr) return;
      const { data: pub } = admin.storage.from(AVATAR_BUCKET).getPublicUrl(path);
      await admin
        .from('contacts')
        .update({
          profile_pic_url: `${pub.publicUrl}?v=${Date.now()}`,
          profile_pic_updated_at: new Date().toISOString(),
        })
        .eq('id', contactId);
    } catch (err) {
      console.error(JSON.stringify({ event: 'avatar_archive_error', contactId, error: String(err) }));
    } finally {
      clearTimeout(timer);
    }
  })();
  (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime?.waitUntil?.(run);
}

// --- helpers de dominio -----------------------------------------------------

async function findOrCreateContact(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  phone: string,
  name: string | null,
  pictureUrl?: string | null,
): Promise<string | null> {
  const { data: existing } = await admin
    .from('contacts')
    .select('id, name, profile_pic_url, profile_pic_updated_at')
    .eq('org_id', orgId)
    .eq('phone', phone)
    .maybeSingle();
  if (existing) {
    const e = existing as {
      id: string;
      name: string | null;
      profile_pic_url: string | null;
      profile_pic_updated_at: string | null;
    };
    // Preenche o nome depois, se a primeira mensagem não tinha (a Meta nem
    // sempre manda o nome do perfil logo de cara). Nunca troca um nome que já
    // existe — só preenche o que tava vazio.
    const patch: Record<string, unknown> = {};
    const refreshPicture = !!pictureUrl && pictureUrl !== e.profile_pic_url
      && !pictureIsFresh(e.profile_pic_url, e.profile_pic_updated_at);
    if (refreshPicture) {
      patch.profile_pic_url = pictureUrl;
      patch.profile_pic_updated_at = new Date().toISOString();
    }
    if (!e.name && name) {
      patch.name = name;
    }
    if (Object.keys(patch).length > 0) {
      await admin.from('contacts').update(patch).eq('id', e.id);
    }
    if (refreshPicture && pictureUrl) archiveContactPicture(admin, orgId, e.id, pictureUrl);
    return e.id;
  }
  const { data: created, error } = await admin
    .from('contacts')
    .insert({
      org_id: orgId,
      phone,
      name,
      source: 'whatsapp',
      profile_pic_url: pictureUrl ?? null,
      profile_pic_updated_at: pictureUrl ? new Date().toISOString() : null,
    })
    .select('id')
    .single();
  if (error) return null;
  const createdId = (created as { id: string }).id;
  if (pictureUrl) archiveContactPicture(admin, orgId, createdId, pictureUrl);
  return createdId;
}

// Instagram: o contato é identificado pelo IG-scoped id (não tem telefone).
// Dedup por instagram_id (por org); se não existir, cria com source='instagram'.
//
// Nome de exibição × @usuário (20261016100000_inbox_search_instagram.sql): o payload do Zernio traz
// só sender.name / participantName — que no Instagram chega como o @. O nome de exibição vem da
// rota de perfil do Zernio (getInstagramProfile), consultada no máximo 1x/semana por contato e só
// quando falta o @ ou o nome ainda é automático. Nome editado pela equipe nunca é trocado.
// Banco sem o SQL novo → segue exatamente o comportamento antigo.
let igColsMissing = false;
const igApiKeyCache = new Map<string, string | null>();
async function lookupIgProfile(orgId: string, accountId: string | null, igId: string): Promise<InstagramProfile | null> {
  if (!accountId || !/^\d+$/.test(igId)) return null; // a rota pede o IGSID numérico
  if (!igApiKeyCache.has(orgId)) igApiKeyCache.set(orgId, (await getCredential(orgId, 'zernio_api_key'))?.trim() || null);
  const apiKey = igApiKeyCache.get(orgId);
  if (!apiKey) return null;
  return await getInstagramProfile({ apiKey, accountId, userId: igId });
}

async function findOrCreateInstagramContact(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  igId: string,
  name: string | null,
  pictureUrl?: string | null,
  ident?: { username: string | null; accountId: string | null },
): Promise<string | null> {
  if (!igColsMissing) {
    const r = await findOrCreateInstagramContactV2(admin, orgId, igId, name, pictureUrl ?? null, ident);
    if (r !== 'missing_cols') return r;
    igColsMissing = true;
  }
  return await findOrCreateInstagramContactLegacy(admin, orgId, igId, name, pictureUrl);
}

function isMissingIgCol(err: { message?: string } | null): boolean {
  return !!err && /instagram_username|instagram_profile_checked_at/.test(err.message ?? '');
}

async function findOrCreateInstagramContactV2(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  igId: string,
  name: string | null,
  pictureUrl: string | null,
  ident?: { username: string | null; accountId: string | null },
): Promise<string | null | 'missing_cols'> {
  const { data: existing, error: selErr } = await admin
    .from('contacts')
    .select('id, name, profile_pic_url, profile_pic_updated_at, instagram_username, instagram_profile_checked_at')
    .eq('org_id', orgId)
    .eq('instagram_id', igId)
    .maybeSingle();
  if (isMissingIgCol(selErr)) return 'missing_cols';
  const payloadUsername = ident?.username ?? null;
  const nowIso = new Date().toISOString();

  if (existing) {
    const e = existing as {
      id: string; name: string | null; profile_pic_url: string | null; profile_pic_updated_at: string | null;
      instagram_username: string | null; instagram_profile_checked_at: string | null;
    };
    const current = { name: e.name, username: e.instagram_username };
    const patch: Record<string, unknown> = {};
    let profile: InstagramProfile | null = null;
    if (needsProfileLookup(current, igId, e.instagram_profile_checked_at)) {
      profile = await lookupIgProfile(orgId, ident?.accountId ?? null, igId);
      if (ident?.accountId) patch.instagram_profile_checked_at = nowIso;
    }
    Object.assign(patch, decideIgIdentity({ current, igId, payloadName: name, payloadUsername, profile }));
    const refreshPicture = !!pictureUrl && pictureUrl !== e.profile_pic_url
      && !pictureIsFresh(e.profile_pic_url, e.profile_pic_updated_at);
    if (refreshPicture) {
      patch.profile_pic_url = pictureUrl;
      patch.profile_pic_updated_at = nowIso;
    }
    if (Object.keys(patch).length > 0) {
      await admin.from('contacts').update(patch).eq('id', e.id);
    }
    if (refreshPicture && pictureUrl) archiveContactPicture(admin, orgId, e.id, pictureUrl);
    return e.id;
  }

  const profile = await lookupIgProfile(orgId, ident?.accountId ?? null, igId);
  const decided = decideIgIdentity({ current: { name: null, username: null }, igId, payloadName: name, payloadUsername, profile });
  const { data: created, error } = await admin
    .from('contacts')
    .insert({
      org_id: orgId,
      instagram_id: igId,
      name: decided.name ?? null,
      instagram_username: decided.instagram_username ?? null,
      instagram_profile_checked_at: ident?.accountId ? nowIso : null,
      source: 'instagram',
      profile_pic_url: pictureUrl ?? null,
      profile_pic_updated_at: pictureUrl ? nowIso : null,
    })
    .select('id')
    .single();
  if (isMissingIgCol(error)) return 'missing_cols';
  if (error) {
    // Corrida (dois eventos do mesmo contato ao mesmo tempo): o outro criou — usa o dele.
    if ((error as { code?: string }).code === '23505') {
      const { data: again } = await admin.from('contacts').select('id').eq('org_id', orgId).eq('instagram_id', igId).maybeSingle();
      return (again as { id: string } | null)?.id ?? null;
    }
    return null;
  }
  const createdId = (created as { id: string }).id;
  if (pictureUrl) archiveContactPicture(admin, orgId, createdId, pictureUrl);
  return createdId;
}

// Comportamento anterior (banco sem as colunas novas).
async function findOrCreateInstagramContactLegacy(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  igId: string,
  name: string | null,
  pictureUrl?: string | null,
): Promise<string | null> {
  const { data: existing } = await admin
    .from('contacts')
    .select('id, name, profile_pic_url, profile_pic_updated_at')
    .eq('org_id', orgId)
    .eq('instagram_id', igId)
    .maybeSingle();
  if (existing) {
    const e = existing as {
      id: string;
      name: string | null;
      profile_pic_url: string | null;
      profile_pic_updated_at: string | null;
    };
    // Mesmo backfill do WhatsApp: preenche nome só se tava vazio, nunca troca
    // um nome que já existe. Aqui é ainda mais comum — o 1º evento de um
    // contato do Instagram às vezes só traz o id, sem username/nome.
    const patch: Record<string, unknown> = {};
    const refreshPicture = !!pictureUrl && pictureUrl !== e.profile_pic_url
      && !pictureIsFresh(e.profile_pic_url, e.profile_pic_updated_at);
    if (refreshPicture) {
      patch.profile_pic_url = pictureUrl;
      patch.profile_pic_updated_at = new Date().toISOString();
    }
    // Nunca deixa o próprio igId (o id numérico) virar nome — mesma regra do
    // sanitizeName aplicada pelo chamador. Guarda extra aqui, defensiva.
    if (!e.name && name && name !== igId) {
      patch.name = name;
    }
    if (Object.keys(patch).length > 0) {
      await admin.from('contacts').update(patch).eq('id', e.id);
    }
    if (refreshPicture && pictureUrl) archiveContactPicture(admin, orgId, e.id, pictureUrl);
    return e.id;
  }
  const { data: created, error } = await admin
    .from('contacts')
    .insert({
      org_id: orgId,
      instagram_id: igId,
      name,
      source: 'instagram',
      profile_pic_url: pictureUrl ?? null,
      profile_pic_updated_at: pictureUrl ? new Date().toISOString() : null,
    })
    .select('id')
    .single();
  if (error) return null;
  const createdId = (created as { id: string }).id;
  if (pictureUrl) archiveContactPicture(admin, orgId, createdId, pictureUrl);
  return createdId;
}

async function findOrCreateConversation(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  contactId: string,
  zernioConversationId: string | null,
  channel: 'whatsapp' | 'instagram' = 'whatsapp',
  zernioAccountId: string | null = null,
  channelRow: ChannelRow | null = null,
  leadTitle: string | null = null,
): Promise<string | null> {
  const { data: existing } = await admin
    .from('conversations')
    .select('id, zernio_conversation_id, zernio_account_id, provider, channel_id')
    .eq('org_id', orgId)
    .eq('contact_id', contactId)
    .maybeSingle();
  if (existing) {
    const row = existing as {
      id: string;
      zernio_conversation_id: string | null;
      zernio_account_id: string | null;
      provider: string | null;
      channel_id: string | null;
    };
    // Preenche o zernio_conversation_id assim que o Zernio o revela (necessario
    // para o operador/IA responderem 1:1 via /inbox/conversations/{id}) e
    // carimba a conta que recebeu. O último inbound decide o provedor da
    // conversa — se ela estava como 'uazapi', volta a 'zernio'. Não sobrescreve
    // a atribuição de operador de conversas já existentes.
    const patch: Record<string, unknown> = {};
    if (zernioConversationId && !row.zernio_conversation_id) {
      patch.zernio_conversation_id = zernioConversationId;
    }
    if (zernioAccountId && row.zernio_account_id !== zernioAccountId) {
      patch.zernio_account_id = zernioAccountId;
    }
    if (channelRow && row.channel_id !== channelRow.id) patch.channel_id = channelRow.id;
    if (row.provider !== 'zernio') patch.provider = 'zernio';
    if (Object.keys(patch).length > 0) {
      await admin.from('conversations').update(patch).eq('id', row.id);
    }
    return row.id;
  }
  const insert: Record<string, unknown> = {
    org_id: orgId,
    contact_id: contactId,
    status: 'ai_active',
    channel,
    zernio_conversation_id: zernioConversationId,
    zernio_account_id: zernioAccountId,
    last_message_at: new Date().toISOString(),
  };
  if (channelRow) {
    insert.channel_id = channelRow.id;
    // Atribuição automática: conversa nova herda o operador do canal (se houver).
    if (channelRow.assigned_member) {
      insert.assigned_to = channelRow.assigned_member;
      insert.assigned_at = new Date().toISOString();
    }
    // Fila/setor herdada do canal (Configurações → Equipe → Filas).
    if (channelRow.queue_id) insert.queue_id = channelRow.queue_id;
  }
  const { data: created, error } = await admin
    .from('conversations')
    .insert(insert)
    .select('id')
    .single();
  if (error) return null;
  const conversationId = (created as { id: string }).id;
  // Lead novo entrando em contato: adiciona ao funil configurado do canal.
  await maybeAddLeadToFunnel(admin, orgId, contactId, channelRow, leadTitle, channel);
  // IA desligada neste número: a conversa nasce direto no humano. O UPDATE
  // (não o INSERT) faz o flip ai_paused false→true, que dispara os triggers
  // de handoff — notifica o operador vinculado ou cai no rodízio/fanout.
  if (channelRow && channelRow.ai_enabled === false) {
    await admin
      .from('conversations')
      .update({ status: 'human_active', ai_paused: true })
      .eq('id', conversationId);
  }
  return conversationId;
}

// InboxWebhookMessage: { text, attachments:[{type: image|video|audio|file|
// sticker|share, url, refreshUrl, originalType, mimeType}] }. O tipo vem do
// attachment; sem attachment é texto.
//
// Instagram (docs Zernio): menção em story chega como attachment
// type 'share' + originalType 'story_mention' (e isStoryMention=true);
// resposta a story traz storyReply {storyId, storyUrl} e pode vir SEM texto;
// noRenderableContent=true = a Meta não libera o conteúdo pela API. Antes
// esses casos viravam balão vazio (só o horário) na conversa.
const STORY_MENTION_LABEL = '📣 Mencionou o AMAI no story';
const STORY_REPLY_LABEL = '↩️ Respondeu ao story do AMAI';
const UNAVAILABLE_LABEL =
  '[Conteúdo do Instagram que a Meta não libera pela API (story/post compartilhado). Abra a conversa no app do Instagram para ver.]';

// Link do post/story NO INSTAGRAM (instagram.com), quando o Zernio mandar — vira o botão
// "Abrir no Instagram" na conversa. Link de CDN (mídia) não conta: esse já é a própria mídia.
function instagramLink(message: Record<string, unknown>): string | null {
  const meta = asObject(message.metadata);
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  const pools: Record<string, unknown>[] = [message, meta, asObject(message.storyReply ?? meta.storyReply), asObject(message.share ?? meta.share)];
  for (const a of attachments) { const o = asObject(a); pools.push(o, asObject(o.payload)); }
  for (const o of pools) {
    for (const k of ['permalink', 'postUrl', 'shareUrl', 'link', 'href', 'url', 'storyUrl']) {
      const v = o[k];
      if (typeof v !== 'string') continue;
      try {
        const u = new URL(v.trim());
        if (u.protocol === 'https:' && /(^|\.)instagram\.com$/i.test(u.hostname)) return u.toString();
      } catch { /* não é URL */ }
    }
  }
  return null;
}

function decodeInbound(message: Record<string, unknown>): {
  contentType: 'text' | 'image' | 'audio' | 'video' | 'document';
  content: string | null;
  mediaUrl: string | null;
} {
  const meta = asObject(message.metadata);
  const text = str(message, ['text', 'body', 'caption', 'message']);
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  const firstAttachment = asObject(attachments[0]);
  const attPayload = asObject(firstAttachment.payload);
  // url é a do CDN (expira — o archive-media copia na hora); refreshUrl é do
  // Zernio (exige Bearer, o archive-media já manda). payload.url cobre o
  // formato cru da Meta.
  const mediaUrl =
    str(firstAttachment, ['url', 'link', 'href', 'refreshUrl', 'previewUrl']) ??
    str(attPayload, ['url']);
  const attType = (str(firstAttachment, ['type']) ?? '').toLowerCase();
  const originalType = (str(firstAttachment, ['originalType']) ?? '').toLowerCase();
  const mime = (str(firstAttachment, ['mimeType', 'mime_type']) ?? '').toLowerCase();

  const storyReply = asObject(message.storyReply ?? meta.storyReply);
  const storyUrl = str(storyReply, ['storyUrl', 'url']);
  const isStoryReply = Object.keys(storyReply).length > 0;
  const isStoryMention =
    message.isStoryMention === true || meta.isStoryMention === true || originalType === 'story_mention';
  const withheld = message.noRenderableContent === true || meta.noRenderableContent === true;

  const withLabel = (label: string) => (text ? `${label}: ${text}` : label);

  if (isStoryMention) {
    const url = mediaUrl ?? storyUrl;
    if (url) {
      // Story é foto ou vídeo; o archive-media corrige o tipo pelo arquivo.
      return { contentType: mime.startsWith('video/') ? 'video' : 'image', content: withLabel(STORY_MENTION_LABEL), mediaUrl: url };
    }
    return { contentType: 'text', content: `${withLabel(STORY_MENTION_LABEL)}\n(o story não veio junto — abra no app do Instagram)`, mediaUrl: null };
  }

  if (!mediaUrl && isStoryReply) {
    if (storyUrl) {
      return { contentType: 'image', content: withLabel(STORY_REPLY_LABEL), mediaUrl: storyUrl };
    }
    return { contentType: 'text', content: withLabel(STORY_REPLY_LABEL), mediaUrl: null };
  }

  if (!mediaUrl) {
    if (text) return { contentType: 'text', content: text, mediaUrl: null };
    // Sem texto e sem arquivo: nunca gravar balão vazio.
    if (withheld || attachments.length > 0 || attType === 'share') {
      return { contentType: 'text', content: UNAVAILABLE_LABEL, mediaUrl: null };
    }
    return { contentType: 'text', content: '', mediaUrl: null };
  }

  const replyText = isStoryReply ? withLabel(STORY_REPLY_LABEL) : text;
  if (mime.startsWith('image/')) return { contentType: 'image', content: replyText, mediaUrl };
  if (mime.startsWith('video/')) return { contentType: 'video', content: replyText, mediaUrl };
  if (mime.startsWith('audio/')) return { contentType: 'audio', content: null, mediaUrl };
  switch (attType) {
    case 'image':
    case 'sticker':
      return { contentType: 'image', content: replyText, mediaUrl };
    case 'audio':
    case 'voice':
      return { contentType: 'audio', content: null, mediaUrl };
    case 'video':
      return { contentType: 'video', content: replyText, mediaUrl };
    case 'share':
      // Post/story/reel compartilhado: quase sempre imagem ou vídeo. O
      // archive-media baixa e corrige o tipo pelo Content-Type real.
      return { contentType: originalType.includes('reel') ? 'video' : 'image', content: replyText, mediaUrl };
    default: // file, document, unsupported_type
      return { contentType: 'document', content: replyText, mediaUrl };
  }
}

// --- handlers de evento -----------------------------------------------------

const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

async function handleMessageReceived(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  data: Record<string, unknown>,
  errors: string[],
  platform: 'whatsapp' | 'instagram' = 'whatsapp',
): Promise<void> {
  const message = asObject(data.message ?? data);
  const conversation = asObject(data.conversation);
  const sender = asObject(message.sender);
  const zernioConversationId = str(conversation, ['id']) ?? str(message, ['conversationId']);
  const zernioMessageId = str(message, ['id', '_id']);
  const contactName = sanitizeName(str(sender, ['name']) ?? str(conversation, ['participantName']));
  const contactPicture = str(conversation, ['participantPicture']);

  // Resolução de identidade depende do canal. WhatsApp usa telefone (E.164);
  // Instagram usa o IG-scoped id/username (sem telefone).
  // ASSUMIDO: shape do payload Instagram do Zernio (sender.id/username,
  // conversation.participantId) — confirmar no 1º teste com conta real.
  let contactId: string | null;
  if (platform === 'instagram') {
    const igId =
      str(sender, ['id', 'username', 'igsid', 'instagramId']) ??
      str(conversation, ['participantId']);
    if (!igId) {
      errors.push('message.received (instagram) sem identidade');
      return;
    }
    const igAccount = asObject(data.account);
    contactId = await findOrCreateInstagramContact(admin, orgId, igId, contactName, contactPicture, {
      // O @ quando o Zernio mandar em campo próprio; senão a regra deduz/consulta o perfil.
      username: cleanUsername(
        str(sender, ['username', 'userName', 'handle']) ??
        str(conversation, ['participantUsername', 'participantHandle']),
      ),
      accountId: str(igAccount, ['accountId', 'id', '_id']) ?? str(message, ['accountId', 'account_id']),
    });
    if (!contactId) {
      errors.push(`contato instagram falhou: ${igId}`);
      return;
    }
  } else {
    // WhatsApp: sender.phoneNumber é E.164 (+...). Fallbacks: sender.id (telefone
    // sem +) e conversation.participantId (wa_id).
    const phone =
      str(sender, ['phoneNumber']) ??
      normalizePhone(str(sender, ['id'])) ??
      normalizePhone(str(conversation, ['participantId']));
    if (!phone) {
      errors.push('message.received sem telefone');
      return;
    }
    contactId = await findOrCreateContact(admin, orgId, phone, contactName, contactPicture);
    if (!contactId) {
      errors.push(`contato falhou: ${phone}`);
      return;
    }
  }

  // Conta Zernio que recebeu a mensagem — distingue os numeros (Meta × UAZAPI).
  const account = asObject(data.account);
  const zernioAccountId =
    str(account, ['id', '_id', 'accountId']) ?? str(message, ['accountId', 'account_id']);

  // Resolve o CANAL da org pelo zernio_account_id. Pode ser null (número ainda
  // não cadastrado em channels) — segue sem channel_id. Mismatch de org é
  // descartado como configuração errada.
  let channelRow: ChannelRow | null = null;
  if (zernioAccountId) {
    channelRow = await getChannelByZernioAccount(admin, zernioAccountId);
    if (channelRow && channelRow.org_id !== orgId) {
      console.log(JSON.stringify({
        event: 'zernio_channel_org_mismatch',
        zernio_account_id: zernioAccountId,
        channel_org: channelRow.org_id,
        event_org: orgId,
      }));
      channelRow = null;
    }
  }

  const conversationId = await findOrCreateConversation(
    admin,
    orgId,
    contactId,
    zernioConversationId,
    platform,
    zernioAccountId,
    channelRow,
    contactName,
  );
  if (!conversationId) {
    errors.push('conversa falhou');
    return;
  }

  // Dedup de mensagem (at-least-once). O indice unico parcial cobre a corrida.
  if (zernioMessageId) {
    const { data: dup } = await admin
      .from('messages')
      .select('id')
      .eq('org_id', orgId)
      .eq('zernio_message_id', zernioMessageId)
      .maybeSingle();
    if (dup) return;
  }

  const { contentType, content, mediaUrl } = decodeInbound(message);
  const externalUrl = platform === 'instagram' ? instagramLink(message) : null;
  const { error: insErr } = await insertMessageRow(admin, {
    ...(externalUrl ? { external_url: externalUrl } : {}),
    org_id: orgId,
    conversation_id: conversationId,
    direction: 'inbound',
    sender_type: 'contact',
    content_type: contentType,
    content,
    media_url: mediaUrl,
    zernio_message_id: zernioMessageId,
    // id na Meta ("wamid…") — necessário para responder citando (replyTo).
    platform_message_id: str(message, ['platformMessageId']),
    is_private_note: false,
  });
  if (insErr) {
    if ((insErr as { code?: string }).code === '23505') return; // corrida de dedup
    errors.push(`message insert: ${insErr.message}`);
    return;
  }

  await admin.rpc('increment_unread_count', { p_conversation_id: conversationId });

  // Resposta do contato cancela follow-ups: marca o ultimo campaign_contact ativo.
  const { data: ccHit } = await admin
    .from('campaign_contacts')
    .select('id, campaign_id')
    .eq('contact_id', contactId)
    .is('replied_at', null)
    .in('status', ['sent', 'delivered', 'read'])
    .order('sent_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (ccHit) {
    await admin
      .from('campaign_contacts')
      .update({ status: 'replied', replied_at: new Date().toISOString() })
      .eq('id', (ccHit as { id: string }).id);
    await admin.rpc('bump_campaign_counter', {
      p_campaign_id: (ccHit as { campaign_id: string }).campaign_id,
      p_column: 'replied',
      p_delta: 1,
    });
  }
}

// WebhookPayloadMessageDeliveryStatus: { event, message: InboxWebhookMessage,
// statusAt, error?, conversation, account }. Refere-se a uma mensagem OUTGOING
// pelo message.id interno. O payload NÃO carrega broadcastId — a correlação por
// destinatário de broadcast usa GET /broadcasts/{id}/recipients (fora deste
// handler). Aqui atualizamos a mensagem 1:1 (IA/operador) na tabela messages.
//
// CORRIGIDO (2026-08-25): quando "message.sent" chega e NÃO existe linha
// correspondente (zernio_message_id não encontrado), a mensagem foi enviada
// por FORA do CRM — celular físico em modo Coexistence, não pelo
// send-operator-message. Antes disso era silenciosamente descartado
// (`if (!msg) return;`), fazendo o operador "sumir" com a mensagem no CRM
// mesmo ela tendo saído normalmente pelo WhatsApp. Agora criamos a linha.
// Mensagem do modelo de autenticação ("123456 é seu código de verificação…"): troca o código por um aviso.
function maskAuthCode<T extends string | null>(content: T): T {
  if (!content) return content;
  if (/\b\d{4,8}\b/.test(content) && /(c[óo]digo de (verifica[çc][ãa]o|acesso|seguran[çc]a)|verification code|amai_codigo_portal)/i.test(content)) {
    return '🔒 Código de acesso ao Portal do Associado enviado (oculto por segurança).' as T;
  }
  return content;
}

async function insertOutboundFromCompanionDevice(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  data: Record<string, unknown>,
  channel: 'whatsapp' | 'instagram',
  zernioMessageId: string,
): Promise<void> {
  const message = asObject(data.message);
  const conversation = asObject(data.conversation);
  const contactName = sanitizeName(str(conversation, ['participantName']));
  const contactPicture = str(conversation, ['participantPicture']);

  let contactId: string | null;
  if (channel === 'instagram') {
    const igId = str(conversation, ['participantId']);
    if (!igId) return;
    const igAccount = asObject(data.account);
    contactId = await findOrCreateInstagramContact(admin, orgId, igId, contactName, contactPicture, {
      username: cleanUsername(str(conversation, ['participantUsername', 'participantHandle'])),
      accountId: str(igAccount, ['accountId', 'id', '_id']) ?? str(message, ['accountId', 'account_id']),
    });
  } else {
    const recipient = asObject(message.recipient);
    const phone =
      normalizePhone(str(conversation, ['participantId'])) ??
      normalizePhone(str(recipient, ['phoneNumber', 'id']));
    if (!phone) return;
    contactId = await findOrCreateContact(admin, orgId, phone, contactName, contactPicture);
  }
  if (!contactId) return;

  const account = asObject(data.account);
  const zernioAccountId =
    str(account, ['id', '_id', 'accountId']) ?? str(message, ['accountId', 'account_id']);
  let channelRow: ChannelRow | null = null;
  if (zernioAccountId) {
    channelRow = await getChannelByZernioAccount(admin, zernioAccountId);
    if (channelRow && channelRow.org_id !== orgId) channelRow = null;
  }

  const zernioConversationId = str(conversation, ['id']) ?? str(message, ['conversationId']);
  const conversationId = await findOrCreateConversation(
    admin,
    orgId,
    contactId,
    zernioConversationId,
    channel,
    zernioAccountId,
    channelRow,
    contactName,
  );
  if (!conversationId) return;

  const decoded = decodeInbound(message);
  const { contentType, mediaUrl } = decoded;
  // Código de acesso (modelo de Autenticação do Portal do Associado) NUNCA aparece no Atendimento: a equipe não pode ver o código.
  const content = maskAuthCode(decoded.content);

  // Guarda contra corrida: quando o envio parte do PRÓPRIO CRM (operador, IA
  // ou automação de visita), a linha já foi gravada — mas o webhook
  // message.sent às vezes chega antes do zernio_message_id estar visível na
  // busca de handleStatus, e aí duplicaríamos a mensagem na thread. Se existe
  // uma outbound idêntica na mesma conversa nos últimos 2 minutos, é a mesma
  // mensagem: só carimbamos o id externo nela.
  const recentCutoff = new Date(Date.now() - 120_000).toISOString();
  const { data: dupe } = await admin
    .from('messages')
    .select('id, zernio_message_id')
    .eq('org_id', orgId)
    .eq('conversation_id', conversationId)
    .eq('direction', 'outbound')
    .eq('content', content)
    .gte('created_at', recentCutoff)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const existing = dupe as { id: string; zernio_message_id: string | null } | null;
  const platformMessageId = str(message, ['platformMessageId']);
  if (existing) {
    if (!existing.zernio_message_id) {
      await admin
        .from('messages')
        .update({ zernio_message_id: zernioMessageId, meta_status: 'sent', ...(platformMessageId ? { platform_message_id: platformMessageId } : {}) })
        .eq('id', existing.id);
    } else if (platformMessageId) {
      await admin.from('messages').update({ platform_message_id: platformMessageId }).eq('id', existing.id);
    }
    return;
  }

  const { error: insErr } = await insertMessageRow(admin, {
    org_id: orgId,
    conversation_id: conversationId,
    direction: 'outbound',
    sender_type: 'operator',
    content_type: contentType,
    content,
    media_url: mediaUrl,
    zernio_message_id: zernioMessageId,
    platform_message_id: platformMessageId,
    is_private_note: false,
    meta_status: 'sent',
  });
  if (insErr && (insErr as { code?: string }).code !== '23505') {
    console.error(JSON.stringify({ event: 'zernio_companion_insert_failed', message: insErr.message }));
  }
}

// Insere em messages tolerando o banco ainda sem a coluna platform_message_id
// (SQL do painel de atendimento não rodado): sem isso, um deploy antes do SQL
// faria o webhook PERDER mensagens recebidas.
async function insertMessageRow(
  admin: ReturnType<typeof getAdminClient>,
  row: Record<string, unknown>,
): Promise<{ error: { message: string; code?: string } | null }> {
  // Também tolera o banco sem external_url (SQL 20261016100000 não rodado).
  let cur = row;
  for (let i = 0; i < 3; i++) {
    const res = await admin.from('messages').insert(cur);
    const col = res.error ? ['platform_message_id', 'external_url'].find((c) => c in cur && res.error!.message.includes(c)) : undefined;
    if (!col) return res;
    const { [col]: _drop, ...rest } = cur;
    cur = rest;
  }
  return await admin.from('messages').insert(cur);
}

async function handleStatus(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  status: DeliveryStatus,
  data: Record<string, unknown>,
  channel: 'whatsapp' | 'instagram' = 'whatsapp',
): Promise<void> {
  const message = asObject(data.message);
  const zernioMessageId = str(message, ['id', '_id']) ?? str(message, ['platformMessageId']);
  if (!zernioMessageId) return;
  // 12/11/2026: o envio pela inbox guarda em zernio_message_id o que o Zernio devolve — às vezes o id
  // dele, às vezes o "wamid" da Meta. O webhook de status traz os dois (id e platformMessageId). Antes
  // só o id era procurado: entregue/lida/FALHA de mensagens gravadas com o wamid nunca chegavam ao CRM
  // (por isso o CRM mostrava "enviado" enquanto a Meta recusava tudo por pagamento).
  const candidateIds = [...new Set([zernioMessageId, str(message, ['platformMessageId']), str(message, ['wamid'])]
    .filter((x): x is string => typeof x === 'string' && x.trim() !== ''))];

  // Envios DIRETOS de campanha (variaveis de negocio, 1:1) tem
  // zernio_message_id na linha de campaign_contacts — o status deles chega por
  // aqui, nao pelo sync de broadcast. Avanca a linha + contadores agregados.
  for (const cid of candidateIds) await syncCampaignContactStatus(admin, orgId, status, cid, data);

  let { data: msg } = await admin
    .from('messages')
    .select('*')
    .eq('org_id', orgId)
    .in('zernio_message_id', candidateIds)
    .limit(1)
    .maybeSingle();
  if (!msg) {
    const alt = await admin
      .from('messages')
      .select('*')
      .eq('org_id', orgId)
      .in('platform_message_id', candidateIds)
      .limit(1)
      .maybeSingle();
    msg = alt.data;
  }
  if (!msg) {
    if (status === 'sent') {
      await insertOutboundFromCompanionDevice(admin, orgId, data, channel, zernioMessageId);
    }
    return;
  }
  const m = msg as { id: string; meta_status: string | null; platform_message_id: string | null };
  // Guarda o id da Meta ("wamid…") da mensagem enviada — permite que ela seja
  // citada depois (responder citando).
  const platformId = str(message, ['platformMessageId']);
  if (platformId && !m.platform_message_id) {
    await admin.from('messages').update({ platform_message_id: platformId }).eq('id', m.id);
  }
  if (status === 'failed') {
    // Motivo da falha: `error` pode vir como string ou objeto ({ message, ... }).
    const rawError = data.error;
    const reason =
      typeof rawError === 'string' && rawError.trim() !== ''
        ? rawError
        : str(asObject(rawError), ['message', 'description', 'title', 'error']);
    await admin
      .from('messages')
      .update({ meta_status: 'failed', error_reason: reason ?? 'Falha na entrega (sem detalhe do Zernio)' })
      .eq('id', m.id);
    return;
  }
  const newRank = RANK[status] ?? 0;
  const prevRank = RANK[m.meta_status ?? ''] ?? 0;
  if (newRank <= prevRank) return;
  await admin.from('messages').update({ meta_status: status }).eq('id', m.id);
}

// Avanca a linha de campaign_contacts correspondente a um envio 1:1 (match por
// zernio_message_id) e os contadores da campanha. Funil monotonico: nunca
// regride; 'replied' e terminal e fica intocado (vem do inbound).
async function syncCampaignContactStatus(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  status: DeliveryStatus,
  zernioMessageId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const { data: cc } = await admin
    .from('campaign_contacts')
    .select('id, campaign_id, status, delivered_at')
    .eq('org_id', orgId)
    .eq('zernio_message_id', zernioMessageId)
    .maybeSingle();
  if (!cc) return;
  const row = cc as { id: string; campaign_id: string; status: string; delivered_at: string | null };
  if (!['sent', 'delivered'].includes(row.status)) return;

  const nowIso = new Date().toISOString();
  if (status === 'failed') {
    const rawError = data.error;
    const reason =
      typeof rawError === 'string' && rawError.trim() !== ''
        ? rawError
        : str(asObject(rawError), ['message', 'description', 'title', 'error']) ?? 'Falha na entrega';
    await admin
      .from('campaign_contacts')
      .update({ status: 'failed', error_message: reason })
      .eq('id', row.id);
    await admin.rpc('bump_campaign_counter', { p_campaign_id: row.campaign_id, p_column: 'failed', p_delta: 1 });
    return;
  }
  if (status === 'sent') return; // ja marcado no dispatch
  if ((RANK[status] ?? 0) <= (RANK[row.status] ?? 0)) return;

  const patch: Record<string, unknown> = { status };
  if (status === 'delivered') patch.delivered_at = nowIso;
  if (status === 'read') {
    patch.read_at = nowIso;
    if (!row.delivered_at) patch.delivered_at = nowIso;
  }
  await admin.from('campaign_contacts').update(patch).eq('id', row.id);
  await admin.rpc('bump_campaign_counter', { p_campaign_id: row.campaign_id, p_column: status, p_delta: 1 });
  if (status === 'read' && row.status === 'sent') {
    await admin.rpc('bump_campaign_counter', { p_campaign_id: row.campaign_id, p_column: 'delivered', p_delta: 1 });
  }
}

async function handleTemplateStatus(
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const template = asObject(data.template ?? data);
  const name = str(template, ['name', 'templateName']);
  const metaTemplateId = str(template, ['id', 'templateId', 'meta_template_id']);
  const rawStatus = (str(template, ['status', 'meta_status']) ?? '').toUpperCase();
  if (!name && !metaTemplateId) return;

  const mapped: 'approved' | 'rejected' | 'pending' =
    rawStatus === 'APPROVED'
      ? 'approved'
      : ['REJECTED', 'DISABLED', 'PAUSED'].includes(rawStatus)
        ? 'rejected'
        : 'pending';

  const update: Record<string, unknown> = { meta_template_status: rawStatus || null, status: mapped };
  if (mapped === 'approved') update.approved_at = new Date().toISOString();

  let query = admin.from('templates').update(update).eq('org_id', orgId);
  query = metaTemplateId ? query.eq('meta_template_id', metaTemplateId) : query.eq('name', name as string);
  await query;
}

// whatsapp.number.* → re-resolve e cacheia o status do numero (tier/qualidade/
// saude) no cofre DA ORG. Best-effort: se a chamada falhar, apenas loga.
async function handleNumberEvent(orgId: string, eventType: string): Promise<void> {
  try {
    const ctx = await loadZernioContext(orgId);
    const info = await getNumberInfo(ctx.apiKey, ctx.accountId);
    await setCredential(orgId, 'zernio_number_info', JSON.stringify(info));
  } catch (err) {
    console.error(JSON.stringify({ event: 'zernio_number_refresh_failed', type: eventType, message: err instanceof Error ? err.message : String(err) }));
  }
}

// --- resolução de organização ----------------------------------------------

// A URL registrada no Zernio passa a incluir ?org=<uuid>. Sem org válido,
// caímos no fallback de compatibilidade: se existir exatamente 1 organização
// ativa (webhook registrado antes da migração multi-org), usa-a; senão null.
async function resolveOrgId(
  admin: ReturnType<typeof getAdminClient>,
  orgFromQuery: string | null,
): Promise<{ orgId: string; status: string } | null> {
  if (orgFromQuery) {
    const { data } = await admin
      .from('organizations')
      .select('id, status')
      .eq('id', orgFromQuery)
      .maybeSingle();
    if (data) return { orgId: (data as { id: string }).id, status: (data as { status: string }).status };
    return null; // ?org= presente mas não existe → descartar
  }
  // Fallback legado: única org ativa.
  const { data: actives } = await admin
    .from('organizations')
    .select('id, status')
    .eq('status', 'active')
    .limit(2);
  const rows = (actives ?? []) as Array<{ id: string; status: string }>;
  if (rows.length === 1) return { orgId: rows[0].id, status: rows[0].status };
  return null;
}

// --- entrypoint -------------------------------------------------------------

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, { status: 405 });
  }

  const rawBody = await req.text();
  const admin = getAdminClient();

  // Org da query string (?org=<uuid>) com fallback para a única org ativa.
  const orgFromQuery = new URL(req.url).searchParams.get('org');
  const resolved = await resolveOrgId(admin, orgFromQuery);
  if (!resolved) {
    console.log(JSON.stringify({ event: 'zernio_webhook_no_org', org_query: orgFromQuery }));
    return jsonResponse({ ok: true, skipped: 'no_org' });
  }
  const orgId = resolved.orgId;

  // Org arquivada → aceitar (200) e descartar, sem processar.
  if (resolved.status === 'archived') {
    console.log(JSON.stringify({ event: 'zernio_webhook_org_archived', org_id: orgId }));
    return jsonResponse({ ok: true, skipped: 'org_archived' });
  }

  // HMAC com o segredo DA ORG (public.org_settings).
  const secret = await getCredential(orgId, 'zernio_webhook_secret');
  if (!secret) {
    console.error(JSON.stringify({ event: 'zernio_webhook_secret_missing', org_id: orgId }));
    return jsonResponse({ ok: false, error: 'Server misconfigured' }, { status: 500 });
  }

  const signatureHeader = req.headers.get('X-Zernio-Signature') ?? '';
  if (!signatureHeader) {
    return jsonResponse({ ok: false, error: 'Missing signature' }, { status: 401 });
  }
  const mac = await hmacSha256Raw(secret, rawBody);
  if (!signatureMatches(signatureHeader, mac)) {
    return jsonResponse({ ok: false, error: 'Invalid signature' }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const event = normalizeEvent(payload);

  // Payload bruto só das mensagens do Instagram (webhook_events.payload, sem policy = só o servidor
  // lê) — para conferir no banco o formato real que o Zernio manda.
  const rawPlatform = (
    str(asObject(event.data.message), ['platform']) ?? str(asObject(event.data.account), ['platform']) ?? ''
  ).toLowerCase();
  const keepPayload = rawPlatform === 'instagram' && event.type.startsWith('message.');

  // Idempotencia: registra o event id. Se ja existe (23505), ja foi processado.
  if (event.id) {
    const base = { org_id: orgId, zernio_event_id: event.id, event_type: event.type };
    let { error: dupErr } = await admin
      .from('webhook_events')
      .insert(keepPayload ? { ...base, payload } : base);
    if (dupErr && keepPayload && /payload/.test(dupErr.message)) {
      ({ error: dupErr } = await admin.from('webhook_events').insert(base));
    }
    if (dupErr) {
      if ((dupErr as { code?: string }).code === '23505') {
        return jsonResponse({ ok: true, deduped: true });
      }
      // Falha inesperada no registro: nao bloqueia o processamento.
      console.error(JSON.stringify({ event: 'webhook_event_insert_failed', message: dupErr.message }));
    }
  }

  // Canais suportados no inbox unificado. A plataforma vem em message.platform
  // e/ou account.platform. Outras plataformas (futuras) são ignoradas.
  const SUPPORTED_PLATFORMS = new Set(['whatsapp', 'instagram']);
  const msgPlatform = (
    str(asObject(event.data.message), ['platform']) ??
    str(asObject(event.data.account), ['platform']) ??
    ''
  ).toLowerCase();
  const isMessageEvent = event.type.startsWith('message.');
  if (isMessageEvent && msgPlatform && !SUPPORTED_PLATFORMS.has(msgPlatform)) {
    return jsonResponse({ ok: true, skipped: `platform:${msgPlatform}` });
  }
  const channel: 'whatsapp' | 'instagram' = msgPlatform === 'instagram' ? 'instagram' : 'whatsapp';

  const errors: string[] = [];
  try {
    switch (event.type) {
      case 'message.received':
        await handleMessageReceived(admin, orgId, event.data, errors, channel);
        break;
      case 'message.sent':
        await handleStatus(admin, orgId, 'sent', event.data, channel);
        break;
      case 'message.delivered':
        await handleStatus(admin, orgId, 'delivered', event.data, channel);
        break;
      case 'message.read':
        await handleStatus(admin, orgId, 'read', event.data, channel);
        break;
      case 'message.failed':
        await handleStatus(admin, orgId, 'failed', event.data, channel);
        break;
      case 'whatsapp.template.status_updated':
        await handleTemplateStatus(admin, orgId, event.data);
        break;
      case 'account.disconnected':
        console.error(JSON.stringify({ event: 'zernio_account_disconnected', data: event.data }));
        break;
      default:
        if (event.type.startsWith('whatsapp.number.')) {
          await handleNumberEvent(orgId, event.type);
        }
        // Eventos desconhecidos: aceitar (200) para o Zernio nao re-tentar.
        break;
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'zernio_webhook_handler_error', type: event.type, message: err instanceof Error ? err.message : String(err) }));
    return jsonResponse({ ok: false, error: 'handler error' }, { status: 500 });
  }

  return jsonResponse({ ok: true, type: event.type, errors });
});
