-- ============================================================================
-- Convite registrado NO SERVIDOR (04/12/2026 — pente fino de segurança)
-- ----------------------------------------------------------------------------
-- Falha encontrada: o handle_new_user aceitava a organização e o papel que vinham em raw_user_meta_data — campo que QUALQUER
-- pessoa preenche ao chamar /auth/v1/signup com a chave pública (e o cadastro público estava aberto, inclusive por telefone
-- confirmado sozinho). Resultado possível: conta nova já dentro de uma organização, até como administrador.
-- Correção (além de fechar o signup no Auth — fecharcadastro.py):
--   * auth_invites: o convite passa a existir no BANCO, gravado só pelo servidor (service role) ANTES de criar a conta:
--     invite-team-member, manage-team-member (invite), public-signup, api/admin/orgs e tools/totem_usuarios.py.
--   * handle_new_user só vincula a conta se houver convite registrado para AQUELE e-mail, org e papel, válido (1 h) e não usado;
--     o convite é consumido na hora. O 1º usuário da instância (bootstrap) continua como era.
-- Idempotente. Troca só o trecho do convite no texto ATUAL da função (pg_temp._patch); se produção divergir, para com erro.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE TABLE IF NOT EXISTS whatsapp_hub.auth_invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 320),
  org_id      uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('admin', 'operator')),
  source      text NOT NULL CHECK (length(source) BETWEEN 2 AND 60),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '1 hour',
  used_at     timestamptz,
  user_id     uuid
);
CREATE INDEX IF NOT EXISTS auth_invites_email_idx ON whatsapp_hub.auth_invites (email) WHERE used_at IS NULL;
ALTER TABLE whatsapp_hub.auth_invites ENABLE ROW LEVEL SECURITY;   -- sem policy: só service role / funções do banco
REVOKE ALL ON whatsapp_hub.auth_invites FROM PUBLIC, anon, authenticated;
GRANT ALL ON whatsapp_hub.auth_invites TO service_role;

-- Registra o convite (só o servidor). Devolve o id.
CREATE OR REPLACE FUNCTION whatsapp_hub.auth_invite_register(p_email text, p_org uuid, p_role text, p_source text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_id uuid; v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'E-mail inválido para o convite.'; END IF;
  IF p_role NOT IN ('admin', 'operator') THEN RAISE EXCEPTION 'Papel inválido para o convite.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = p_org AND status = 'active') THEN
    RAISE EXCEPTION 'Organização do convite inexistente ou arquivada.';
  END IF;
  DELETE FROM auth_invites WHERE used_at IS NULL AND expires_at < now() - interval '1 day';   -- limpeza dos vencidos
  INSERT INTO auth_invites (email, org_id, role, source) VALUES (v_email, p_org, p_role, left(coalesce(nullif(btrim(p_source), ''), 'servidor'), 60))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.auth_invite_register(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.auth_invite_register(text, uuid, text, text) TO service_role;

-- Patch do handle_new_user (mesmo padrão da 20261013100000_multi_org_members.sql)
CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'convite no servidor: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.handle_new_user()',
$old$    v_org  := (NEW.raw_user_meta_data->>'invited_org_id')::uuid;
$old$,
$new$    v_org  := (NEW.raw_user_meta_data->>'invited_org_id')::uuid;
    -- 04/12/2026: o metadata vem de quem cria a conta (pode ser o próprio visitante pelo /signup). Só vale com convite
    -- registrado pelo SERVIDOR em auth_invites (mesmo e-mail, org e papel; válido e não usado). Consome o convite.
    UPDATE whatsapp_hub.auth_invites i SET used_at = now(), user_id = NEW.id
     WHERE i.id = (SELECT i2.id FROM whatsapp_hub.auth_invites i2
                    WHERE i2.email = lower(coalesce(NEW.email, '')) AND i2.org_id = v_org AND i2.role = v_role::text
                      AND i2.used_at IS NULL AND i2.expires_at > now()
                    ORDER BY i2.created_at DESC LIMIT 1);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cadastro sem convite. Solicite um convite ao administrador.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
$new$);

SELECT 'convite no servidor: ok';
NOTIFY pgrst, 'reload schema';
