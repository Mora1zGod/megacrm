-- ============================================================================
-- Perfil "Totem" (03/12/2026, pedido do Gabriel: 28 totens, um usuário por totem)
-- ----------------------------------------------------------------------------
-- Permissão nova pdv.kiosk = "só totem": quem tem (e não é administrador) entra direto em /totem e não vê o resto do CRM.
-- Perfil de sistema "Totem" em toda org que usa o PDV: pdv.sell + pdv.kiosk e nada mais. Os usuários dos totens são criados pelo
-- script totem_usuarios.py na VPS (a senha é digitada por quem roda o script; nunca fica em arquivo).
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

INSERT INTO whatsapp_hub.permissions (key, module, action, label, sort) VALUES
  ('pdv.kiosk', 'pdv', 'kiosk', 'Só totem: abre direto no autoatendimento (/totem) e não usa o resto do CRM', 1783)
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module, action = EXCLUDED.action, sort = EXCLUDED.sort;

INSERT INTO whatsapp_hub.access_roles (org_id, name, description, is_system, is_admin)
SELECT o.id, 'Totem', 'Usuário dos totens de autoatendimento: só vende no /totem.', true, false
  FROM whatsapp_hub.organizations o
 WHERE o.status = 'active' AND EXISTS (SELECT 1 FROM whatsapp_hub.pdv_settings s WHERE s.org_id = o.id)
ON CONFLICT (org_id, name) DO NOTHING;

INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT r.id, k FROM whatsapp_hub.access_roles r, unnest(ARRAY['pdv.sell', 'pdv.kiosk']) k
 WHERE r.name = 'Totem' AND r.is_system
ON CONFLICT DO NOTHING;

SELECT 'perfil Totem: ' || count(*) || ' org(s)' FROM whatsapp_hub.access_roles WHERE name = 'Totem' AND is_system;
NOTIFY pgrst, 'reload schema';
