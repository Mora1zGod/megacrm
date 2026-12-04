-- =============================================================================
-- Acesso da equipe só na rede do parque + usuários só pelo dono (04/12/2026, pedido do Gabriel)
-- 1) "Só na rede do parque" (organizations.staff_net_lock, nasce DESLIGADO): com a trava ligada, a sessão da equipe só usa o CRM
--    se o IP de quem acessa estiver nas redes do parque (staff_net_allow) OU se a sessão foi confirmada num APARELHO liberado para
--    fora (staff_mfa_devices.remote_ok — o "lembrar este computador" do login com código; só o super admin libera).
--    A trava é no MESMO lugar do login com código: _mfa_ok() (current_org_id()/is_super_admin() → RLS, has_perm e RPCs) e
--    _staff_access_state() (Edge Functions e rotas da Vercel, que mandam o IP do cliente).
--    IP: 1º endereço do X-Forwarded-For (o Caddy troca o que vem de fora — conferido no lojacheck: IP falso não passa).
--    IP interno (rede do docker: Edge Function chamando o banco com o token do usuário) = já conferido na entrada → passa.
--    Rotas da Vercel que falam com o banco COM o token do usuário mandam x-crm-relay (= segredo do Vault sefaz_cron_secret, o mesmo
--    da Vercel SEFAZ_CRON_SECRET) + x-crm-client-ip (IP do cliente que a Vercel viu).
--    Sem cabeçalho nenhum (Realtime) = passa: só entrega mudanças a quem já tem sessão.
-- 2) Usuários, perfis, equipes e permissões individuais: SÓ o super admin (o dono). Ninguém mais tem users.* (nem perfil
--    Administrador); criar/duplicar/apagar perfil e permissões individuais exigem super admin.
-- Idempotente. Troca trechos do texto ATUAL das funções (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.organizations ADD COLUMN IF NOT EXISTS staff_net_lock boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.staff_mfa_sessions ADD COLUMN IF NOT EXISTS device_id uuid;
ALTER TABLE whatsapp_hub.staff_mfa_devices ADD COLUMN IF NOT EXISTS remote_ok boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.staff_mfa_devices ADD COLUMN IF NOT EXISTS remote_ok_at timestamptz;
ALTER TABLE whatsapp_hub.staff_mfa_devices ADD COLUMN IF NOT EXISTS remote_ok_by uuid;

CREATE TABLE IF NOT EXISTS whatsapp_hub.staff_net_allow (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  cidr       cidr NOT NULL,
  label      text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, cidr)
);
ALTER TABLE whatsapp_hub.staff_net_allow ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.staff_net_allow FROM PUBLIC, anon, authenticated;
GRANT ALL ON whatsapp_hub.staff_net_allow TO service_role;

-- texto → inet (inválido = NULL, nunca erro)
CREATE OR REPLACE FUNCTION whatsapp_hub._ip_inet(p text) RETURNS inet
LANGUAGE plpgsql IMMUTABLE SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF p IS NULL OR btrim(p) = '' THEN RETURN NULL; END IF;
  RETURN btrim(p)::inet;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- IP de dentro do servidor (docker/loopback): o pedido já passou pela conferência na entrada (Edge Function)
CREATE OR REPLACE FUNCTION whatsapp_hub._ip_internal(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT coalesce(whatsapp_hub._ip_inet(p) <<= ANY (ARRAY['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '::1/128']::inet[]), false)
$$;

-- IP de quem fez o pedido ao PostgREST (NULL = pedido sem cabeçalhos, ex.: Realtime)
CREATE OR REPLACE FUNCTION whatsapp_hub._req_ip() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE h json; relay text; want text;
BEGIN
  BEGIN h := nullif(current_setting('request.headers', true), '')::json; EXCEPTION WHEN others THEN h := NULL; END;
  IF h IS NULL THEN RETURN NULL; END IF;
  relay := h->>'x-crm-relay';
  IF relay IS NOT NULL AND length(relay) >= 32 THEN
    BEGIN
      SELECT s.decrypted_secret INTO want FROM vault.decrypted_secrets s WHERE s.name = 'sefaz_cron_secret' LIMIT 1;
    EXCEPTION WHEN others THEN want := NULL; END;
    IF want IS NOT NULL AND length(want) >= 32 AND relay = want THEN
      RETURN coalesce(nullif(btrim(h->>'x-crm-client-ip'), ''), '0.0.0.0');
    END IF;
  END IF;
  RETURN coalesce(nullif(btrim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''), nullif(btrim(h->>'x-real-ip'), ''), '0.0.0.0');
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._req_ip() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub._req_ip() TO service_role;

-- A rede deixa esta sessão usar o CRM?
CREATE OR REPLACE FUNCTION whatsapp_hub._net_ok(p_user uuid, p_session uuid, p_org uuid, p_ip text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT p_user IS NULL
      OR NOT EXISTS (SELECT 1 FROM whatsapp_hub.organizations o WHERE o.id = p_org AND o.staff_net_lock)
      OR whatsapp_hub._ip_internal(p_ip)
      OR EXISTS (SELECT 1 FROM whatsapp_hub.staff_net_allow a WHERE a.org_id = p_org AND whatsapp_hub._ip_inet(p_ip) <<= a.cidr)
      OR EXISTS (SELECT 1 FROM whatsapp_hub.staff_mfa_sessions s JOIN whatsapp_hub.staff_mfa_devices d ON d.id = s.device_id
                  WHERE s.session_id = p_session AND s.user_id = p_user AND s.expires_at > now()
                    AND d.user_id = p_user AND d.remote_ok AND d.revoked_at IS NULL AND d.expires_at > now())
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._net_ok(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub._net_ok(uuid, uuid, uuid, text) TO service_role;

-- Este IP é da rede do parque? (tela "Acesso por rede" e conferência antes de mandar código)
CREATE OR REPLACE FUNCTION whatsapp_hub._net_ip_allowed(p_org uuid, p_ip text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT whatsapp_hub._ip_internal(p_ip)
      OR EXISTS (SELECT 1 FROM whatsapp_hub.staff_net_allow a WHERE a.org_id = p_org AND whatsapp_hub._ip_inet(p_ip) <<= a.cidr)
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._net_ip_allowed(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub._net_ip_allowed(uuid, text) TO service_role;

-- Edge Functions / Vercel: 'ok' | 'mfa' (falta o código) | 'rede' (fora da rede do parque)
CREATE OR REPLACE FUNCTION whatsapp_hub._staff_access_state(p_user uuid, p_session uuid, p_org uuid, p_super boolean, p_ip text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT CASE WHEN NOT whatsapp_hub._mfa_session_ok(p_user, p_session, p_org, p_super) THEN 'mfa'
              WHEN NOT whatsapp_hub._net_ok(p_user, p_session, p_org, p_ip) THEN 'rede'
              ELSE 'ok' END
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._staff_access_state(uuid, uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub._staff_access_state(uuid, uuid, uuid, boolean, text) TO service_role;

-- A trava do banco (pedido pelo PostgREST): código confirmado E rede liberada
CREATE OR REPLACE FUNCTION whatsapp_hub._mfa_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  WITH t AS (
    SELECT auth.uid() AS u,
           nullif(auth.jwt()->>'session_id', '')::uuid AS s,
           nullif((auth.jwt()->'app_metadata')->>'org_id', '')::uuid AS o,
           coalesce(((auth.jwt()->'app_metadata')->>'is_super_admin')::boolean, false) AS sup
  )
  SELECT whatsapp_hub._mfa_session_ok(t.u, t.s, t.o, t.sup)
     AND (t.u IS NULL
          OR NOT EXISTS (SELECT 1 FROM whatsapp_hub.organizations o WHERE o.id = t.o AND o.staff_net_lock)
          OR whatsapp_hub._req_ip() IS NULL
          OR whatsapp_hub._net_ok(t.u, t.s, t.o, whatsapp_hub._req_ip()))
    FROM t
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._mfa_ok() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub._mfa_ok() TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2) Usuários só pelo super admin
-- ---------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'acesso/usuarios: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- ninguém tem users.* pelo perfil/permissão individual (o super admin passa antes, em has_perm/callerCan)
SELECT pg_temp._patch('whatsapp_hub.effective_permissions(uuid,uuid)',
$old$  WHERE EXISTS (SELECT 1 FROM me WHERE me.status = 'active')$old$,
$new$  WHERE k.key NOT LIKE 'users.%'   -- 04/12/2026: usuários/perfis/permissões só o super admin
    AND EXISTS (SELECT 1 FROM me WHERE me.status = 'active')$new$);

-- perfis e permissões individuais: só o super admin
DO $$ BEGIN
  IF (SELECT count(DISTINCT proname) FROM pg_proc WHERE pronamespace = 'whatsapp_hub'::regnamespace
       AND proname IN ('save_access_role', 'duplicate_access_role', 'delete_access_role', 'set_user_overrides')) <> 4 THEN
    RAISE EXCEPTION 'acesso/usuarios: faltam funções de perfil/permissões no banco';
  END IF;
END $$;
SELECT pg_temp._patch(p.oid::regprocedure::text, 'IF NOT whatsapp_hub.is_full_admin() THEN', 'IF NOT whatsapp_hub.is_super_admin() THEN')
  FROM pg_proc p
 WHERE p.pronamespace = 'whatsapp_hub'::regnamespace
   AND p.proname IN ('save_access_role', 'duplicate_access_role', 'delete_access_role', 'set_user_overrides');

-- escrita direta nas tabelas de acesso: só o super admin (RESTRICTIVE soma às regras que já existem)
DO $$
DECLARE t text; op text;
BEGIN
  FOREACH t IN ARRAY ARRAY['access_roles', 'role_permissions', 'teams', 'user_permission_overrides', 'signup_links'] LOOP
    IF to_regclass('whatsapp_hub.' || t) IS NULL THEN CONTINUE; END IF;
    FOREACH op IN ARRAY ARRAY['insert', 'update', 'delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON whatsapp_hub.%I', t || '_so_dono_' || op, t);
      IF op = 'insert' THEN
        EXECUTE format('CREATE POLICY %I ON whatsapp_hub.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT whatsapp_hub.is_super_admin()))', t || '_so_dono_' || op, t);
      ELSE
        EXECUTE format('CREATE POLICY %I ON whatsapp_hub.%I AS RESTRICTIVE FOR %s TO authenticated USING ((SELECT whatsapp_hub.is_super_admin()))', t || '_so_dono_' || op, t, upper(op));
      END IF;
    END LOOP;
  END LOOP;
END $$;
-- apagar membro (tabela): só o super admin
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'whatsapp_hub' AND tablename = 'app_users' AND policyname = 'app_users_admin_delete') THEN
    ALTER POLICY app_users_admin_delete ON whatsapp_hub.app_users USING (whatsapp_hub.in_org(org_id) AND (SELECT whatsapp_hub.is_super_admin()));
  END IF;
END $$;

SELECT 'acesso por rede + usuarios so pelo dono: ok · super admins: ' ||
       coalesce((SELECT string_agg(coalesce(u.email, u.id::text), ', ') FROM auth.users u WHERE (u.raw_app_meta_data->>'is_super_admin')::boolean), '(nenhum)');
NOTIFY pgrst, 'reload schema';
