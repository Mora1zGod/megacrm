// Envio de MODELO (template) da Meta para um celular pelo WhatsApp oficial (Zernio) — fora da janela de 24 h (03/12/2026).
// Usado no aviso de vencimento (portal-lembretes) e nas boas-vindas do sócio (soc-welcome). Só manda modelo APROVADO.
import { loadOrgZernioContext } from './channels.ts';
import { createInboxConversation, isConversationNotFoundError, listTemplates, resolveInboxConversation, sendInboxTemplate } from './zernio.ts';
import type { getAdminClient } from './supabase-admin.ts';

type Db = ReturnType<typeof getAdminClient>;

/** true se o modelo está APROVADO na Meta (consulta a lista do Zernio). */
export async function templateApproved(db: Db, org: string, name: string): Promise<boolean> {
  try {
    const z = await loadOrgZernioContext(db, org, null);
    const list = await listTemplates(z.apiKey, z.accountId);
    return (list.find((t) => t.name === name)?.status ?? '').toUpperCase() === 'APPROVED';
  } catch { return false; }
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
  if (!conv) conv = (await createInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: `+${wa}` })).conversationId;
  if (!conv) throw new Error('conversa não criada');
  const components = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }];
  try {
    await sendInboxTemplate({ apiKey: z.apiKey, accountId: z.accountId, conversationId: conv, name, language: 'pt_BR', components });
  } catch (e) {
    if (!isConversationNotFoundError(e)) throw e;
    const c = await createInboxConversation({ apiKey: z.apiKey, accountId: z.accountId, participantId: `+${wa}` });
    if (!c.conversationId) throw e;
    await sendInboxTemplate({ apiKey: z.apiKey, accountId: z.accountId, conversationId: c.conversationId, name, language: 'pt_BR', components });
  }
}
