-- ============================================================================
-- Perfil "Administrativo" (04/12/2026 — pedido do Gabriel no pente fino de segurança)
-- ----------------------------------------------------------------------------
-- Funcionário do escritório (ex.: Nicolas, Raíssa): Atendimento do WhatsApp, contatos, contas a pagar/receber (ver, lançar e editar —
-- SEM dar baixa, estornar, transferir, fechar período ou mexer nos cadastros financeiros), tarefas/quadros/agenda/lembretes, chat,
-- e-mail e arquivos. Sócios e recadastramento só VER (sem CPF completo, sem criar/alterar associado, sem parcelas).
-- Fora: PDV, site, planos, usuários/perfis, configurações, compras, ponto, campanhas, IA.
-- Perfil de sistema em toda organização ativa. Se a org já tiver um perfil "Administrativo" criado à mão, ele NÃO é alterado.
-- Quem usa o perfil: a equipe escolhe em Configurações → Usuários (nada é trocado sozinho). Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

INSERT INTO whatsapp_hub.access_roles (org_id, name, description, is_system, is_admin)
SELECT o.id, 'Administrativo', 'Escritório: atendimento, contas a pagar/receber (sem dar baixa), tarefas e agenda. Sócios só leitura.', true, false
  FROM whatsapp_hub.organizations o
 WHERE o.status = 'active'
ON CONFLICT (org_id, name) DO NOTHING;

INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT r.id, k
  FROM whatsapp_hub.access_roles r,
       unnest(ARRAY[
         'dashboard.view',
         'inbox.view', 'inbox.reply', 'inbox.start', 'inbox.transfer', 'inbox.close', 'inbox.archive', 'inbox.resume_ai', 'inbox.view_all',
         'contacts.view', 'contacts.create', 'contacts.edit',
         'financial.ledger_view', 'financial.ledger_create', 'financial.ledger_edit',
         'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.complete', 'tasks.assign', 'boards.view',
         'visits.view', 'visits.create', 'visits.edit',
         'reminders.view', 'reminders.create', 'reminders.edit',
         'chat.view', 'email.view', 'email.send', 'files.view',
         'socios.view', 'recad.view'
       ]) k
 WHERE r.name = 'Administrativo' AND r.is_system
   AND EXISTS (SELECT 1 FROM whatsapp_hub.permissions p WHERE p.key = k)
ON CONFLICT DO NOTHING;

SELECT 'perfil Administrativo: ' || count(*) || ' org(s) · ' ||
       coalesce((SELECT string_agg(o.name, ', ') FROM whatsapp_hub.access_roles r JOIN whatsapp_hub.organizations o ON o.id = r.org_id
                  WHERE r.name = 'Administrativo' AND NOT r.is_system), 'nenhuma') || ' já tinha um feito à mão (não alterado)'
  FROM whatsapp_hub.access_roles WHERE name = 'Administrativo' AND is_system;
NOTIFY pgrst, 'reload schema';
