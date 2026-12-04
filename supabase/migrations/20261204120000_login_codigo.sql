-- ============================================================================
-- Login da equipe com CÓDIGO (04/12/2026 — pente fino de segurança, pedido do Gabriel: "igual ao portal")
-- ----------------------------------------------------------------------------
-- Depois da senha, quem entra num computador novo recebe um código de 6 números (WhatsApp oficial, com e-mail de reserva).
-- "Lembrar este computador" = 30 dias sem pedir de novo. Tudo pela Edge Function staff-mfa (service role).
-- A TRAVA É NO BANCO: enquanto a sessão (claim session_id do token) não for confirmada, current_org_id() devolve NULL e
-- is_super_admin() devolve false → RLS não entrega nem aceita nada, has_perm() é falso, toda RPC por organização recusa.
-- Liga/desliga por organização (organizations.staff_mfa_required, nasce DESLIGADO): só liga quem confirmou o próprio código
-- (staff-mfa action 'enable'). Super admin passa a exigir código se QUALQUER organização exigir.
-- Isentos: usuários com perfil que tem pdv.kiosk (totens rodam sozinhos), service role, cron e chamadas sem usuário.
-- Tabelas sem acesso para anon/authenticated. Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.organizations ADD COLUMN IF NOT EXISTS staff_mfa_required boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS whatsapp_hub.staff_mfa_sessions (
  session_id  uuid PRIMARY KEY,                    -- claim session_id do token do Auth (vale também depois do refresh)
  user_id     uuid NOT NULL,
  method      text NOT NULL CHECK (method IN ('whatsapp', 'email', 'aparelho')),
  verified_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '30 days',
  ip          text,
  user_agent  text
);
CREATE INDEX IF NOT EXISTS staff_mfa_sessions_user_idx ON whatsapp_hub.staff_mfa_sessions (user_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.staff_mfa_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL,
  token_hash   text NOT NULL UNIQUE,                -- SHA-256 do token guardado no navegador (o token nunca fica no banco)
  label        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '30 days',
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS staff_mfa_devices_user_idx ON whatsapp_hub.staff_mfa_devices (user_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.staff_mfa_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  session_id  uuid NOT NULL,
  code_hash   text NOT NULL,                        -- SHA-256(id + código)
  channel     text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  sent_to     text,                                 -- mascarado
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  attempts    int NOT NULL DEFAULT 0,
  used_at     timestamptz
);
CREATE INDEX IF NOT EXISTS staff_mfa_codes_user_idx ON whatsapp_hub.staff_mfa_codes (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_hub.staff_mfa_events (
  id      bigserial PRIMARY KEY,
  user_id uuid,
  org_id  uuid,
  kind    text NOT NULL,                            -- enviado, codigo_ok, codigo_errado, aparelho_ok, ligado, desligado, aparelho_esquecido
  ok      boolean NOT NULL DEFAULT true,
  ip      text,
  at      timestamptz NOT NULL DEFAULT now(),
  meta    jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS staff_mfa_events_user_idx ON whatsapp_hub.staff_mfa_events (user_id, at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff_mfa_sessions', 'staff_mfa_devices', 'staff_mfa_codes', 'staff_mfa_events'] LOOP
    EXECUTE format('ALTER TABLE whatsapp_hub.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON whatsapp_hub.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON whatsapp_hub.%I TO service_role', t);
  END LOOP;
END $$;
GRANT USAGE ON SEQUENCE whatsapp_hub.staff_mfa_events_id_seq TO service_role;

-- A sessão pode ver/usar o CRM? (também chamada pelas Edge Functions e rotas da Vercel com o service role)
CREATE OR REPLACE FUNCTION whatsapp_hub._mfa_session_ok(p_user uuid, p_session uuid, p_org uuid, p_super boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT p_user IS NULL
      OR NOT (
           EXISTS (SELECT 1 FROM whatsapp_hub.organizations o WHERE o.id = p_org AND o.staff_mfa_required)
        OR (coalesce(p_super, false) AND EXISTS (SELECT 1 FROM whatsapp_hub.organizations o WHERE o.staff_mfa_required AND o.status = 'active'))
         )
      OR EXISTS (SELECT 1 FROM whatsapp_hub.staff_mfa_sessions s
                  WHERE s.session_id = p_session AND s.user_id = p_user AND s.expires_at > now())
      OR (NOT coalesce(p_super, false) AND EXISTS (
            SELECT 1 FROM whatsapp_hub.app_users a JOIN whatsapp_hub.role_permissions rp ON rp.role_id = a.access_role_id
             WHERE a.user_id = p_user AND a.org_id = p_org AND a.status = 'active' AND rp.permission_key = 'pdv.kiosk'))
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._mfa_session_ok(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub._mfa_session_ok(uuid, uuid, uuid, boolean) TO service_role;

-- Mesma pergunta para a sessão do próprio pedido (lê o token)
CREATE OR REPLACE FUNCTION whatsapp_hub._mfa_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT whatsapp_hub._mfa_session_ok(
    auth.uid(),
    nullif(auth.jwt()->>'session_id', '')::uuid,
    nullif((auth.jwt()->'app_metadata')->>'org_id', '')::uuid,
    coalesce(((auth.jwt()->'app_metadata')->>'is_super_admin')::boolean, false))
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._mfa_ok() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub._mfa_ok() TO authenticated, service_role;

-- A trava: sem código confirmado não há organização nem super admin.
CREATE OR REPLACE FUNCTION whatsapp_hub.current_org_id()
RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN whatsapp_hub._mfa_ok() THEN NULLIF((auth.jwt()->'app_metadata')->>'org_id', '')::uuid END
$$;
CREATE OR REPLACE FUNCTION whatsapp_hub.is_super_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COALESCE(((auth.jwt()->'app_metadata')->>'is_super_admin')::boolean, false) AND whatsapp_hub._mfa_ok()
$$;

SELECT 'login com codigo: ok (exigencia ligada em ' || (SELECT count(*) FROM whatsapp_hub.organizations WHERE staff_mfa_required) || ' organizacao(oes))';
NOTIFY pgrst, 'reload schema';
