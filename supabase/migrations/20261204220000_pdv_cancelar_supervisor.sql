-- =============================================================================
-- PDV: cancelar venda com o PIN do supervisor + prazo para cancelar (04/12/2026, pedido do Gabriel: "histórico das vendas no caixa,
-- pode cancelar com a senha do supervisor, tudo configurável").
-- * pdv_settings.cancel_pin_enabled (nasce desligado): o OPERADOR (pdv.sell) cancela uma venda se um supervisor (pdv.manage) digitar
--   o PIN dele no caixa. Quem já tem pdv.manage cancela direto, como antes.
-- * pdv_settings.cancel_max_minutes (0 = sem prazo; vale enquanto o caixa estiver aberto): depois do prazo só admin cancela.
-- * pdv_supervisor_pins: PIN de 4 a 8 números de cada supervisor, só o hash bcrypt (pgcrypto). Sem acesso pela tela (só funções).
--   5 PINs errados = PIN travado 15 min. Errar NÃO levanta erro (devolve {ok:false}) para o contador ficar gravado.
-- * pdv_sales.cancel_authorized_by = supervisor que autorizou (canceled_by continua sendo quem estava no caixa).
-- Idempotente. Troca trechos do texto ATUAL das funções (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS cancel_pin_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS cancel_max_minutes integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  ALTER TABLE whatsapp_hub.pdv_settings ADD CONSTRAINT pdv_settings_cancel_max_chk CHECK (cancel_max_minutes BETWEEN 0 AND 1440);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE whatsapp_hub.pdv_sales ADD COLUMN IF NOT EXISTS cancel_authorized_by uuid;

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_supervisor_pins (
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL,
  pin_hash     text NOT NULL,
  fails        integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
ALTER TABLE whatsapp_hub.pdv_supervisor_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.pdv_supervisor_pins FROM PUBLIC, anon, authenticated;
GRANT ALL ON whatsapp_hub.pdv_supervisor_pins TO service_role;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'pdv cancelar/supervisor: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- configurações novas pelo mesmo "Salvar"
SELECT pg_temp._patch('whatsapp_hub.pdv_settings_save(jsonb)',
$old$    terms_food    = CASE WHEN p ? 'terms_food'    THEN nullif(btrim(p->>'terms_food'), '')    ELSE terms_food END,$old$,
$new$    terms_food    = CASE WHEN p ? 'terms_food'    THEN nullif(btrim(p->>'terms_food'), '')    ELSE terms_food END,
    cancel_pin_enabled = CASE WHEN p ? 'cancel_pin_enabled' THEN coalesce((p->>'cancel_pin_enabled')::boolean, false) ELSE cancel_pin_enabled END,
    cancel_max_minutes = CASE WHEN p ? 'cancel_max_minutes' THEN least(1440, greatest(0, coalesce((p->>'cancel_max_minutes')::int, 0))) ELSE cancel_max_minutes END,$new$);

-- cancelar: autorizado pelo PIN (só dentro de pdv_sale_cancel_pin) aceita quem vende; e respeita o prazo
SELECT pg_temp._patch('whatsapp_hub.pdv_sale_cancel(uuid,text)',
$old$DECLARE v_org uuid := _pdv_require('pdv.manage');$old$,
$new$DECLARE v_org uuid := CASE WHEN current_setting('whatsapp_hub.pdv_cancel_pin', true) = 'ok' THEN _pdv_require('pdv.sell') ELSE _pdv_require('pdv.manage') END; /* 04/12/2026: PIN do supervisor */$new$);
SELECT pg_temp._patch('whatsapp_hub.pdv_sale_cancel(uuid,text)',
$old$  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = v.session_id AND status = 'aberto') THEN$old$,
$new$  -- 04/12/2026: prazo para cancelar (0 = sem prazo); admin passa
  IF coalesce((SELECT cancel_max_minutes FROM pdv_settings WHERE org_id = v_org), 0) > 0
     AND v.created_at < now() - make_interval(mins => (SELECT cancel_max_minutes FROM pdv_settings WHERE org_id = v_org))
     AND NOT is_full_admin() THEN
    RAISE EXCEPTION 'Passou do prazo para cancelar (% min depois da venda). Fale com o administrador.', (SELECT cancel_max_minutes FROM pdv_settings WHERE org_id = v_org);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = v.session_id AND status = 'aberto') THEN$new$);

-- meu PIN de supervisor
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_pin_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); s pdv_supervisor_pins%ROWTYPE;
BEGIN
  SELECT * INTO s FROM pdv_supervisor_pins WHERE org_id = v_org AND user_id = auth.uid();
  RETURN jsonb_build_object('can_supervise', has_perm('pdv.manage'), 'has_pin', FOUND, 'updated_at', s.updated_at,
                            'locked_until', CASE WHEN s.locked_until > now() THEN s.locked_until END);
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_pin_set(p_pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v text := coalesce(p_pin, '');
BEGIN
  IF v !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'O PIN tem de ter de 4 a 8 números.'; END IF;
  IF v ~ '^(.)\1+$' OR position(v in '0123456789') > 0 OR position(v in '9876543210') > 0 THEN
    RAISE EXCEPTION 'PIN fácil demais (números repetidos ou em sequência). Escolha outro.';
  END IF;
  INSERT INTO pdv_supervisor_pins (org_id, user_id, pin_hash) VALUES (v_org, auth.uid(), extensions.crypt(v, extensions.gen_salt('bf', 8)))
  ON CONFLICT (org_id, user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, fails = 0, locked_until = NULL, updated_at = now();
END $$;

-- supervisores que podem autorizar (têm pdv.manage, estão ativos e já cadastraram o PIN)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_supervisors()
RETURNS TABLE (user_id uuid, name text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell');
BEGIN
  RETURN QUERY
  SELECT p.user_id, coalesce(nullif(btrim(u.display_name), ''), split_part(au.email, '@', 1))::text
    FROM pdv_supervisor_pins p
    JOIN app_users u ON u.user_id = p.user_id AND u.org_id = v_org AND u.status = 'active'
    LEFT JOIN auth.users au ON au.id = p.user_id
   WHERE p.org_id = v_org AND p.user_id <> auth.uid()
     AND EXISTS (SELECT 1 FROM effective_permissions(p.user_id, v_org) k WHERE k = 'pdv.manage')
   ORDER BY 2;
END $$;

-- operador cancela com o PIN do supervisor
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sale_cancel_pin(p_sale uuid, p_reason text, p_supervisor uuid, p_pin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); s pdv_supervisor_pins%ROWTYPE;
BEGIN
  IF NOT coalesce((SELECT cancel_pin_enabled FROM pdv_settings WHERE org_id = v_org), false) THEN
    RAISE EXCEPTION 'Cancelamento com PIN do supervisor está desligado (PDV → Configurações).';
  END IF;
  IF p_supervisor IS NULL OR p_supervisor = auth.uid() THEN RAISE EXCEPTION 'Escolha o supervisor que vai autorizar.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app_users u WHERE u.user_id = p_supervisor AND u.org_id = v_org AND u.status = 'active')
     OR NOT EXISTS (SELECT 1 FROM effective_permissions(p_supervisor, v_org) k WHERE k = 'pdv.manage') THEN
    RAISE EXCEPTION 'Esta pessoa não pode autorizar cancelamento.';
  END IF;
  SELECT * INTO s FROM pdv_supervisor_pins WHERE org_id = v_org AND user_id = p_supervisor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este supervisor ainda não cadastrou o PIN (PDV → Configurações).'; END IF;
  IF s.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PIN travado por tentativas erradas. Tente de novo às '
      || to_char(s.locked_until AT TIME ZONE 'America/Rio_Branco', 'HH24:MI') || '.');
  END IF;
  IF s.pin_hash <> extensions.crypt(coalesce(p_pin, ''), s.pin_hash) THEN
    UPDATE pdv_supervisor_pins SET fails = CASE WHEN fails + 1 >= 5 THEN 0 ELSE fails + 1 END,
           locked_until = CASE WHEN fails + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END
     WHERE org_id = v_org AND user_id = p_supervisor;
    RETURN jsonb_build_object('ok', false, 'error', CASE WHEN s.fails + 1 >= 5 THEN 'PIN errado 5 vezes: travado por 15 minutos.'
                                                        ELSE 'PIN errado (' || (5 - s.fails - 1) || ' tentativa(s) antes de travar).' END);
  END IF;
  UPDATE pdv_supervisor_pins SET fails = 0, locked_until = NULL WHERE org_id = v_org AND user_id = p_supervisor;
  PERFORM set_config('whatsapp_hub.pdv_cancel_pin', 'ok', true);
  PERFORM pdv_sale_cancel(p_sale, p_reason);
  PERFORM set_config('whatsapp_hub.pdv_cancel_pin', '', true);
  UPDATE pdv_sales SET cancel_authorized_by = p_supervisor WHERE id = p_sale AND org_id = v_org;
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION whatsapp_hub.pdv_pin_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_pin_set(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_supervisors() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_sale_cancel_pin(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_pin_status() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_pin_set(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_supervisors() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sale_cancel_pin(uuid, text, uuid, text) TO authenticated, service_role;
