-- =============================================================================
-- PDV: autorização do supervisor por CARTÃO (RFID) ou PIN — cancelar venda e dar desconto (05/12/2026, pedido do Gabriel:
-- "não vou deixar qualquer pessoa cancelar, tem que chamar o supervisor; ele só encosta o cartão dele, sem digitar senha;
-- o código do cartão não pode aparecer").
-- * pdv_supervisor_cards: o cartão de cada supervisor (1 por pessoa). Guarda só o SHA-256 do código (com a org); o código nunca
--   volta para a tela. Cartão de cliente (pdv_cards) não pode ser cartão de supervisor.
-- * pdv_sup_authorize(ação, valor, supervisor, pin, cartão): confere cartão OU supervisor+PIN e devolve um "vale" de uso único
--   (pdv_sup_auths, 15 minutos, ligado ao operador, à ação e ao valor). Cartão errado 5x seguidas = o OPERADOR fica 15 min sem
--   tentar por cartão; PIN errado continua travando o supervisor (como antes).
-- * pdv_sale_cancel_auth(venda, motivo, vale): cancela com o vale 'cancelar'.
-- * Desconto: com pdv_settings.discount_needs_supervisor ligado (padrão), quem não gerencia o PDV só dá desconto com vale
--   'desconto' do MESMO valor; a venda grava quem autorizou (pdv_sales.discount_authorized_by).
-- * pdv_sales.cancel_auth_method / discount_auth_method = 'cartao' | 'pin' | 'gerente' (auditoria).
-- Idempotente. Troca só trechos do texto ATUAL de pdv_sale_create (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS discount_needs_supervisor boolean NOT NULL DEFAULT true;
ALTER TABLE whatsapp_hub.pdv_sales ADD COLUMN IF NOT EXISTS discount_authorized_by uuid;
ALTER TABLE whatsapp_hub.pdv_sales ADD COLUMN IF NOT EXISTS discount_auth_method text;
ALTER TABLE whatsapp_hub.pdv_sales ADD COLUMN IF NOT EXISTS cancel_auth_method text;

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_supervisor_cards (
  org_id uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  card_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  PRIMARY KEY (org_id, user_id),
  UNIQUE (org_id, card_hash)
);
ALTER TABLE whatsapp_hub.pdv_supervisor_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.pdv_supervisor_cards FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_sup_auths (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  operator_id uuid NOT NULL,
  supervisor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('cancelar', 'desconto')),
  amount_cents bigint,
  method text NOT NULL CHECK (method IN ('cartao', 'pin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  used_at timestamptz
);
ALTER TABLE whatsapp_hub.pdv_sup_auths ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.pdv_sup_auths FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_card_auth_fails (
  org_id uuid NOT NULL, user_id uuid NOT NULL, fails int NOT NULL DEFAULT 0, locked_until timestamptz,
  PRIMARY KEY (org_id, user_id)
);
ALTER TABLE whatsapp_hub.pdv_card_auth_fails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.pdv_card_auth_fails FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_card_hash(p_org uuid, p_code text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT encode(extensions.digest(p_org::text || ':' || upper(btrim(coalesce(p_code, ''))), 'sha256'), 'hex')
$$;
REVOKE ALL ON FUNCTION whatsapp_hub._pdv_card_hash(uuid, text) FROM PUBLIC, anon, authenticated;

-- o supervisor cadastra/troca o PRÓPRIO cartão (encosta no leitor na tela de Configurações)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sup_card_set(p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v text := upper(btrim(coalesce(p_code, ''))); v_hash text;
BEGIN
  IF v !~ '^[A-Z0-9]{4,32}$' THEN RAISE EXCEPTION 'Não li o cartão. Encoste de novo no leitor.'; END IF;
  IF EXISTS (SELECT 1 FROM pdv_cards c WHERE c.org_id = v_org AND upper(c.code) = v) THEN
    RAISE EXCEPTION 'Este cartão é um cartão de cliente do parque. Use um cartão só para o supervisor.';
  END IF;
  v_hash := _pdv_card_hash(v_org, v);
  IF EXISTS (SELECT 1 FROM pdv_supervisor_cards s WHERE s.org_id = v_org AND s.card_hash = v_hash AND s.user_id <> auth.uid()) THEN
    RAISE EXCEPTION 'Este cartão já é de outro supervisor.';
  END IF;
  INSERT INTO pdv_supervisor_cards (org_id, user_id, card_hash) VALUES (v_org, auth.uid(), v_hash)
  ON CONFLICT (org_id, user_id) DO UPDATE SET card_hash = EXCLUDED.card_hash, created_at = now(), last_used_at = NULL;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sup_card_clear()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage');
BEGIN
  DELETE FROM pdv_supervisor_cards WHERE org_id = v_org AND user_id = auth.uid();
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sup_card_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); s pdv_supervisor_cards%ROWTYPE;
BEGIN
  SELECT * INTO s FROM pdv_supervisor_cards WHERE org_id = v_org AND user_id = auth.uid();
  RETURN jsonb_build_object('has_card', s.user_id IS NOT NULL, 'created_at', s.created_at, 'last_used_at', s.last_used_at);
END $$;

-- confere cartão OU supervisor + PIN e devolve o vale de uso único
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sup_authorize(p_action text, p_amount bigint, p_supervisor uuid, p_pin text, p_card text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := _pdv_require('pdv.sell'); v_me uuid := auth.uid(); v_sup uuid; v_method text;
  f pdv_card_auth_fails%ROWTYPE; s pdv_supervisor_pins%ROWTYPE; v_id uuid; v_name text;
BEGIN
  IF p_action NOT IN ('cancelar', 'desconto') THEN RAISE EXCEPTION 'Ação inválida.'; END IF;
  IF nullif(btrim(coalesce(p_card, '')), '') IS NOT NULL THEN
    v_method := 'cartao';
    SELECT * INTO f FROM pdv_card_auth_fails WHERE org_id = v_org AND user_id = v_me FOR UPDATE;
    IF f.locked_until > now() THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Cartão errado várias vezes: tente de novo às '
        || to_char(f.locked_until AT TIME ZONE 'America/Rio_Branco', 'HH24:MI') || ' ou use o PIN.');
    END IF;
    SELECT c.user_id INTO v_sup FROM pdv_supervisor_cards c WHERE c.org_id = v_org AND c.card_hash = _pdv_card_hash(v_org, p_card);
    IF v_sup IS NULL THEN
      INSERT INTO pdv_card_auth_fails (org_id, user_id, fails, locked_until) VALUES (v_org, v_me, 1, NULL)
      ON CONFLICT (org_id, user_id) DO UPDATE SET
        fails = CASE WHEN pdv_card_auth_fails.fails + 1 >= 5 THEN 0 ELSE pdv_card_auth_fails.fails + 1 END,
        locked_until = CASE WHEN pdv_card_auth_fails.fails + 1 >= 5 THEN now() + interval '15 minutes' ELSE pdv_card_auth_fails.locked_until END;
      RETURN jsonb_build_object('ok', false, 'error', 'Cartão não é de supervisor.');
    END IF;
    DELETE FROM pdv_card_auth_fails WHERE org_id = v_org AND user_id = v_me;
  ELSE
    v_method := 'pin';
    v_sup := p_supervisor;
    IF v_sup IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Encoste o cartão do supervisor ou escolha o supervisor e digite o PIN.'); END IF;
    SELECT * INTO s FROM pdv_supervisor_pins WHERE org_id = v_org AND user_id = v_sup FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Este supervisor ainda não cadastrou o PIN.'); END IF;
    IF s.locked_until > now() THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PIN travado por tentativas erradas. Tente de novo às '
        || to_char(s.locked_until AT TIME ZONE 'America/Rio_Branco', 'HH24:MI') || '.');
    END IF;
    IF s.pin_hash <> extensions.crypt(coalesce(p_pin, ''), s.pin_hash) THEN
      UPDATE pdv_supervisor_pins SET fails = CASE WHEN fails + 1 >= 5 THEN 0 ELSE fails + 1 END,
             locked_until = CASE WHEN fails + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END
       WHERE org_id = v_org AND user_id = v_sup;
      RETURN jsonb_build_object('ok', false, 'error', CASE WHEN s.fails + 1 >= 5 THEN 'PIN errado 5 vezes: travado por 15 minutos.'
                                                          ELSE 'PIN errado (' || (5 - s.fails - 1) || ' tentativa(s) antes de travar).' END);
    END IF;
    UPDATE pdv_supervisor_pins SET fails = 0, locked_until = NULL WHERE org_id = v_org AND user_id = v_sup;
  END IF;
  -- quem autoriza: ativo nesta org, gerencia o PDV e não é o próprio operador
  IF v_sup = v_me THEN RETURN jsonb_build_object('ok', false, 'error', 'O supervisor não pode autorizar a própria venda: chame outro.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM app_users u WHERE u.user_id = v_sup AND u.org_id = v_org AND u.status = 'active')
     OR NOT EXISTS (SELECT 1 FROM effective_permissions(v_sup, v_org) k WHERE k = 'pdv.manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Esta pessoa não pode autorizar (não é supervisor do PDV ou está desativada).');
  END IF;
  IF v_method = 'cartao' THEN UPDATE pdv_supervisor_cards SET last_used_at = now() WHERE org_id = v_org AND user_id = v_sup; END IF;
  INSERT INTO pdv_sup_auths (org_id, operator_id, supervisor_id, action, amount_cents, method)
  VALUES (v_org, v_me, v_sup, p_action, p_amount, v_method) RETURNING id INTO v_id;
  SELECT coalesce(nullif(btrim(u.display_name), ''), split_part(a.email, '@', 1)) INTO v_name
    FROM app_users u JOIN auth.users a ON a.id = u.user_id WHERE u.user_id = v_sup AND u.org_id = v_org;
  RETURN jsonb_build_object('ok', true, 'token', v_id, 'supervisor', v_name, 'method', v_method);
END $$;

-- usa o vale (uma vez): devolve o supervisor e o jeito (cartão/PIN)
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_sup_take(p_org uuid, p_token uuid, p_action text, p_amount bigint)
RETURNS pdv_sup_auths LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE a pdv_sup_auths%ROWTYPE;
BEGIN
  SELECT * INTO a FROM pdv_sup_auths WHERE id = p_token AND org_id = p_org FOR UPDATE;
  IF a.id IS NULL OR a.operator_id <> auth.uid() OR a.action <> p_action OR a.used_at IS NOT NULL OR a.expires_at < now()
     OR (p_amount IS NOT NULL AND a.amount_cents IS DISTINCT FROM p_amount) THEN
    RAISE EXCEPTION 'Autorização do supervisor vencida ou não confere. Peça de novo.';
  END IF;
  UPDATE pdv_sup_auths SET used_at = now() WHERE id = a.id;
  RETURN a;
END $$;
REVOKE ALL ON FUNCTION whatsapp_hub._pdv_sup_take(uuid, uuid, text, bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sale_cancel_auth(p_sale uuid, p_reason text, p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); a pdv_sup_auths%ROWTYPE;
BEGIN
  IF NOT coalesce((SELECT cancel_pin_enabled FROM pdv_settings WHERE org_id = v_org), false) THEN
    RAISE EXCEPTION 'Cancelamento com autorização do supervisor está desligado (PDV → Configurações).';
  END IF;
  a := _pdv_sup_take(v_org, p_token, 'cancelar', NULL);
  PERFORM set_config('whatsapp_hub.pdv_cancel_pin', 'ok', true);
  PERFORM pdv_sale_cancel(p_sale, p_reason);
  PERFORM set_config('whatsapp_hub.pdv_cancel_pin', '', true);
  UPDATE pdv_sales SET cancel_authorized_by = a.supervisor_id, cancel_auth_method = a.method WHERE id = p_sale AND org_id = v_org;
  RETURN jsonb_build_object('ok', true);
END $$;

-- quem autorizou o desconto: a venda grava (trigger lê o que pdv_sale_create deixou na sessão)
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_sale_disc_auth() RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF NEW.discount_cents > 0 THEN
    NEW.discount_authorized_by := nullif(current_setting('whatsapp_hub.pdv_disc_by', true), '')::uuid;
    NEW.discount_auth_method := nullif(current_setting('whatsapp_hub.pdv_disc_how', true), '');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_pdv_sale_disc_auth ON whatsapp_hub.pdv_sales;
CREATE TRIGGER zz_pdv_sale_disc_auth BEFORE INSERT ON whatsapp_hub.pdv_sales FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._pdv_sale_disc_auth();

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'autorização do supervisor: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- desconto: quem não gerencia o PDV precisa do vale 'desconto' do mesmo valor
SELECT pg_temp._patch('whatsapp_hub.pdv_sale_create(uuid,jsonb)',
$old$  IF pt.kind = 'totem' AND v_disc > 0 THEN RAISE EXCEPTION 'Totem não dá desconto.'; END IF;$old$,
$new$  IF pt.kind = 'totem' AND v_disc > 0 THEN RAISE EXCEPTION 'Totem não dá desconto.'; END IF;
  -- 05/12/2026: desconto com autorização do supervisor (cartão ou PIN)
  PERFORM set_config('whatsapp_hub.pdv_disc_by', '', true); PERFORM set_config('whatsapp_hub.pdv_disc_how', '', true);
  IF v_disc > 0 THEN
    IF NOT coalesce((SELECT st.discount_needs_supervisor FROM pdv_settings st WHERE st.org_id = v_org), true) OR has_perm('pdv.manage') THEN
      PERFORM set_config('whatsapp_hub.pdv_disc_by', auth.uid()::text, true); PERFORM set_config('whatsapp_hub.pdv_disc_how', 'gerente', true);
    ELSE
      IF nullif(p->>'discount_auth', '') IS NULL THEN RAISE EXCEPTION 'Desconto só com autorização do supervisor (cartão ou PIN).'; END IF;
      DECLARE v_a pdv_sup_auths%ROWTYPE;
      BEGIN
        v_a := _pdv_sup_take(v_org, (p->>'discount_auth')::uuid, 'desconto', v_disc);
        PERFORM set_config('whatsapp_hub.pdv_disc_by', v_a.supervisor_id::text, true); PERFORM set_config('whatsapp_hub.pdv_disc_how', v_a.method, true);
      END;
    END IF;
  END IF;$new$);

-- configurações: a chave nova do desconto
CREATE OR REPLACE FUNCTION pg_temp._has(p_fn text, p_txt text) RETURNS boolean LANGUAGE sql AS $$
  SELECT position(p_txt in pg_get_functiondef(p_fn::regprocedure)) > 0 $$;
DO $$ BEGIN
  IF NOT pg_temp._has('whatsapp_hub.pdv_settings_save(jsonb)', 'discount_needs_supervisor') THEN
    PERFORM pg_temp._patch('whatsapp_hub.pdv_settings_save(jsonb)',
      $o$cancel_pin_enabled = $o$,
      $n$discount_needs_supervisor = CASE WHEN p ? 'discount_needs_supervisor' THEN (p->>'discount_needs_supervisor')::boolean ELSE discount_needs_supervisor END,
           cancel_pin_enabled = $n$);
  END IF;
END $$;

REVOKE ALL ON FUNCTION whatsapp_hub.pdv_sup_card_set(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_sup_card_clear() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_sup_card_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_sup_authorize(text, bigint, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_sale_cancel_auth(uuid, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION whatsapp_hub._pdv_sale_disc_auth() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sup_card_set(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sup_card_clear() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sup_card_status() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sup_authorize(text, bigint, uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sale_cancel_auth(uuid, text, uuid) TO authenticated, service_role;
