// Envio de MODELO (template) da Meta para um celular pelo WhatsApp oficial (Zernio) — fora da janela de 24 h (03/12/2026).
// Usado no aviso de vencimento (portal-lembretes) e nas boas-vindas do sócio (soc-welcome). Só manda modelo APROVADO.
import { loadOrgZernioContext } from './channels.ts';
import { createInboxConversation, isConversationNotFoundError, listTemplates, resolveInboxConversation, sendInboxTemplate } from './zernio.ts';
import type { getAdminClient } from './supabase-admin.ts';

type Db = ReturnType<typeof getAdminClient>;

/** true se o modelo está APROVADO na Meta (consulta a lista do Zernio). */
export async function templateApproved(db: Db, org: string, name: string): Promise<boolean> {
  return (await templateStatus(db, org, name)).ok;
}
/** Situação do modelo na Meta (via Zernio): ok = aprovado; status = o que a Meta diz (ou 'nao_criado' / erro). */
export async function templateStatus(db: Db, org: string, name: string): Promise<{ ok: boolean; status: string }> {
  try {
    const z = await loadOrgZernioContext(db, org, null);
    const list = await listTemplates(z.apiKey, z.accountId);
    const st = (list.find((t) => (t.name ?? '').trim().toLowerCase() === name.trim().toLowerCase())?.status ?? '').toUpperCase();
    return { ok: st === 'APPROVED' || st === 'ACTIVE', status: st || 'nao_criado' };
  } catch (e) { return { ok: false, status: `erro: ${e instanceof Error ? e.message.slice(0, 80) : 'sem conexão'}` }; }
}

/** Manda o modelo `name` (pt_BR) com os textos do corpo, na ordem {{1}}, {{2}}… `phone` = só dígitos (com ou sem 55). */
export async function sendWaTemplate(db: Db, org: string, phone: string, name: string, params: string[]): Promise<void> {
  const d = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (d.length < 10) throw new Error('celular inválido');
  const wa = d.startsWith('55') && d.length >= 12 ? d : `55${d}`;
  const z = await loadOrgZernioContext(db, org, null);
  let conv: string | null = null;
  for (const pid of [`+${wa}`, wa]) {
    const f = await resolveInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: pid }).catch(() => null);
    if (f?.id) { conv = f.id; break; }
  }
  // sem conversa no Zernio: a criação já manda o modelo (o Zernio não cria conversa vazia)
  if (!conv) {
    const c = await createInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: `+${wa}`, templateName: name, templateLanguage: 'pt_BR', templateParams: params });
    if (!c.conversationId && !c.messageId) throw new Error('conversa não criada');
    return;
  }
  const components = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }];
  try {
    await sendInboxTemplate({ apiKey: z.apiKey, accountId: z.accountId, conversationId: conv, name, language: 'pt_BR', components });
  } catch (e) {
    if (!isConversationNotFoundError(e)) throw e;
    const c = await createInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: `+${wa}`, templateName: name, templateLanguage: 'pt_BR', templateParams: params });
    if (!c.conversationId && !c.messageId) throw e;
  }
}
