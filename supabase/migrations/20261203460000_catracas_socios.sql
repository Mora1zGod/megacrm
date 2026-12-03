-- ============================================================================
-- Catracas de sócios (03/12/2026) — o mesmo iDFace do Ponto, em modo PUSH, agora também como CATRACA do parque.
-- ----------------------------------------------------------------------------
-- * ponto_devices.purpose: 'ponto' (funcionários, batida legal) | 'catraca' (sócios). Catraca nunca recebe funcionário e nunca gera
--   batida de ponto; ponto nunca recebe sócio.
-- * ponto_devices.gate_sync: chave por catraca. Desligada = o CRM não mexe no aparelho (bom para testar numa catraca de cada vez).
-- * Quem entra (_soc_gate_desired): contrato VIGENTE, sem parcela vencida em aberto (ou com acordo) e com FOTO DO ROSTO aprovada —
--   titular e cada dependente ativo (a foto é por pessoa). Mesma regra do "Acesso" da lista de sócios (_soc_rows).
-- * Conciliação (soc_gate_reconcile, chamada pela edge controlid-push quando a fila do aparelho está vazia, no máx. 1x a cada 2 min):
--   compara quem deve estar no aparelho com soc_gate_state e põe na fila: cadastro (users) + grupo de acesso (user_groups) + foto,
--   ou retirada (destroy users). Ficou inadimplente/rescindido/foto recusada → sai do aparelho na próxima conciliação.
-- * Passagens (access_logs com pessoa) → soc_gate_passages. A foto cadastrada no aparelho põe o sócio em facial_status 'cadastrado'.
-- * Número da pessoa no aparelho: soc_gate_ids, a partir de 100, O MESMO em todas as catracas (quem numera é o CRM, nunca o aparelho).
--   Funcionários do ponto (1.000+) nunca vão para catraca e sócio nunca vai para aparelho de ponto: as numerações não se encontram.
--   Catraca que vier do Pocket: tirar os usuários antigos antes (o nº 100 do Pocket seria sobrescrito pelo sócio 100).
-- ASSUMIDO (confirmar no 1º teste): o grupo 1 ("Padrão") do aparelho tem a regra de acesso que libera; dá para trocar em gate_group_id.
-- Idempotente. Troca trechos do texto ATUAL das funções do ponto (pg_temp._patch): se produção divergir, para com "trecho não encontrado".
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'catracas: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- ---------------------------------------------------------------- aparelho: ponto ou catraca
ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'ponto';
ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS gate_sync boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS gate_group_id int NOT NULL DEFAULT 1;
ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS gate_synced_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ponto_devices_purpose_chk') THEN
    ALTER TABLE whatsapp_hub.ponto_devices ADD CONSTRAINT ponto_devices_purpose_chk CHECK (purpose IN ('ponto', 'catraca'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ponto_devices_gate_group_chk') THEN
    ALTER TABLE whatsapp_hub.ponto_devices ADD CONSTRAINT ponto_devices_gate_group_chk CHECK (gate_group_id BETWEEN 1 AND 1000000);
  END IF;
END $$;

-- Uso do aparelho não muda depois de usado (batida legal não pode virar passagem, nem o contrário).
CREATE OR REPLACE FUNCTION whatsapp_hub._ponto_device_purpose_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF NEW.purpose IS DISTINCT FROM OLD.purpose AND (OLD.last_seen_at IS NOT NULL
       OR EXISTS (SELECT 1 FROM ponto_marks WHERE device_id = OLD.id)) THEN
    RAISE EXCEPTION 'Este aparelho já foi usado. Para mudar de ponto para catraca (ou o contrário), cadastre outro aparelho.';
  END IF;
  IF NEW.purpose = 'ponto' THEN NEW.gate_sync := false; END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._ponto_device_purpose_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ponto_devices_purpose_guard ON whatsapp_hub.ponto_devices;
CREATE TRIGGER ponto_devices_purpose_guard BEFORE UPDATE ON whatsapp_hub.ponto_devices
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._ponto_device_purpose_guard();

-- Funcionários só vão para aparelho de PONTO.
SELECT pg_temp._patch('whatsapp_hub._ponto_employee_after()',
  $o$WHERE org_id = NEW.org_id AND is_active LOOP$o$,
  $n$WHERE org_id = NEW.org_id AND is_active AND purpose = 'ponto' LOOP$n$);
SELECT pg_temp._patch('whatsapp_hub._ponto_employee_after()',
  $o$WHERE d.org_id = NEW.org_id AND d.is_active AND d.company_id = NEW.company_id;$o$,
  $n$WHERE d.org_id = NEW.org_id AND d.is_active AND d.company_id = NEW.company_id AND d.purpose = 'ponto';$n$);
SELECT pg_temp._patch('whatsapp_hub.ponto_device_resync(uuid)',
  $o$  -- tira da fila o que ainda não foi (vai tudo de novo, na ordem)$o$,
  $n$  IF d.purpose <> 'ponto' THEN RAISE EXCEPTION 'Esta é uma catraca de sócios: use "Reenviar sócios".'; END IF;
  -- tira da fila o que ainda não foi (vai tudo de novo, na ordem)$n$);

-- ---------------------------------------------------------------- tabelas
CREATE SEQUENCE IF NOT EXISTS whatsapp_hub.soc_gate_user_seq MINVALUE 100 START 100;

-- número de cada pessoa (titular ou dependente) nos aparelhos — o mesmo em todas as catracas
CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_gate_ids (
  person_id      uuid PRIMARY KEY,                -- soc_members.id (titular) ou soc_dependents.id
  org_id         uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id      uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  dependent_id   uuid REFERENCES whatsapp_hub.soc_dependents(id) ON DELETE CASCADE,
  device_user_id bigint NOT NULL UNIQUE DEFAULT nextval('whatsapp_hub.soc_gate_user_seq'),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_gate_ids_member_idx ON whatsapp_hub.soc_gate_ids (member_id);
-- 1ª versão começava em 5.000.000: se nenhum sócio recebeu número ainda, volta para 100 (pedido do Gabriel, 03/12/2026)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM whatsapp_hub.soc_gate_ids) THEN
    ALTER SEQUENCE whatsapp_hub.soc_gate_user_seq MINVALUE 100 RESTART WITH 100;
  END IF;
END $$;

-- o que o CRM já mandou para cada catraca
CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_gate_state (
  device_id      uuid NOT NULL REFERENCES whatsapp_hub.ponto_devices(id) ON DELETE CASCADE,
  person_id      uuid NOT NULL,
  org_id         uuid NOT NULL,
  member_id      uuid NOT NULL,
  device_user_id bigint NOT NULL,
  name           text NOT NULL,
  registration   text,
  photo_path     text,                            -- foto que está no aparelho (NULL = ainda não confirmou)
  photo_failed   text,                            -- foto que o aparelho recusou (não insiste na mesma)
  photo_error    text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, person_id)
);

-- passagens dos sócios
CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_gate_passages (
  id             bigserial PRIMARY KEY,
  org_id         uuid NOT NULL,
  device_id      uuid NOT NULL REFERENCES whatsapp_hub.ponto_devices(id) ON DELETE CASCADE,
  device_log_id  bigint NOT NULL,
  member_id      uuid REFERENCES whatsapp_hub.soc_members(id) ON DELETE SET NULL,
  dependent_id   uuid REFERENCES whatsapp_hub.soc_dependents(id) ON DELETE SET NULL,
  device_user_id bigint,
  event          int,
  passed_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device_id, device_log_id)
);
CREATE INDEX IF NOT EXISTS soc_gate_passages_member_idx ON whatsapp_hub.soc_gate_passages (member_id, passed_at DESC);
CREATE INDEX IF NOT EXISTS soc_gate_passages_device_idx ON whatsapp_hub.soc_gate_passages (device_id, passed_at DESC);

ALTER TABLE whatsapp_hub.soc_gate_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_gate_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_gate_passages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.soc_gate_ids, whatsapp_hub.soc_gate_state, whatsapp_hub.soc_gate_passages FROM anon, authenticated;
GRANT SELECT ON whatsapp_hub.soc_gate_passages TO authenticated;
DROP POLICY IF EXISTS soc_gate_passages_sel ON whatsapp_hub.soc_gate_passages;
CREATE POLICY soc_gate_passages_sel ON whatsapp_hub.soc_gate_passages FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active())
         AND ((SELECT whatsapp_hub.has_perm('socios.view')) OR (SELECT whatsapp_hub.has_perm('ponto.manage'))));
GRANT ALL ON whatsapp_hub.soc_gate_ids, whatsapp_hub.soc_gate_state, whatsapp_hub.soc_gate_passages TO service_role;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA whatsapp_hub TO service_role;

-- ---------------------------------------------------------------- quem pode entrar
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_gate_desired(p_org uuid)
RETURNS TABLE (person_id uuid, member_id uuid, dependent_id uuid, name text, registration text, photo_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  WITH ok AS (
    SELECT m.id, m.titulo, m.holder_name
      FROM soc_members m
     WHERE m.org_id = p_org AND m.contract_status = 'vigente'
       AND (m.has_agreement OR NOT EXISTS (
             SELECT 1 FROM soc_installments x
              WHERE x.member_id = m.id AND x.status = 'aberta'
                AND x.due_date < (now() AT TIME ZONE 'America/Rio_Branco')::date))
  ), people AS (
    SELECT ok.id AS person_id, ok.id AS member_id, NULL::uuid AS dependent_id, ok.holder_name AS name, ok.titulo AS registration FROM ok
    UNION ALL
    SELECT d.id, ok.id, d.id, d.name, ok.titulo FROM ok JOIN soc_dependents d ON d.member_id = ok.id AND d.status = 'ativo'
  )
  SELECT p.person_id, p.member_id, p.dependent_id, left(btrim(p.name), 60), p.registration, f.path
    FROM people p
    CROSS JOIN LATERAL (
      SELECT ff.path FROM soc_face_photos ff
       WHERE ff.member_id = p.member_id AND ff.dependent_id IS NOT DISTINCT FROM p.dependent_id AND ff.status = 'aprovada'
       ORDER BY ff.created_at DESC LIMIT 1
    ) f
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_gate_desired(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- conciliação (só a edge, service role)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_reconcile(p_device uuid, p_limit int DEFAULT 200)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  d ponto_devices%ROWTYPE;
  n int := 0;
  r record;
  v_users jsonb := '[]'::jsonb;
  v_groups jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO d FROM ponto_devices WHERE id = p_device FOR UPDATE;
  IF NOT FOUND OR d.purpose <> 'catraca' OR NOT d.is_active OR NOT d.gate_sync THEN RETURN 0; END IF;
  UPDATE ponto_devices SET gate_synced_at = now() WHERE id = d.id;
  -- fila ainda andando: espera terminar (não duplica)
  IF EXISTS (SELECT 1 FROM ponto_device_cmds WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind <> 'load_logs') THEN
    RETURN 0;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _gate_want (person_id uuid PRIMARY KEY, member_id uuid, dependent_id uuid, name text, registration text,
                                              photo_path text, device_user_id bigint) ON COMMIT DROP;
  TRUNCATE _gate_want;
  INSERT INTO _gate_want (person_id, member_id, dependent_id, name, registration, photo_path)
  SELECT * FROM _soc_gate_desired(d.org_id);
  INSERT INTO soc_gate_ids (person_id, org_id, member_id, dependent_id)
  SELECT w.person_id, d.org_id, w.member_id, w.dependent_id FROM _gate_want w
   WHERE NOT EXISTS (SELECT 1 FROM soc_gate_ids i WHERE i.person_id = w.person_id)
  ON CONFLICT (person_id) DO NOTHING;
  UPDATE _gate_want w SET device_user_id = i.device_user_id FROM soc_gate_ids i WHERE i.person_id = w.person_id;

  -- 1) sai do aparelho quem não pode mais entrar
  FOR r IN SELECT s.* FROM soc_gate_state s WHERE s.device_id = d.id
             AND NOT EXISTS (SELECT 1 FROM _gate_want w WHERE w.person_id = s.person_id) LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_delete', 'destroy_objects', jsonb_build_object(
      'object', 'users', 'where', jsonb_build_object('users', jsonb_build_object('id', r.device_user_id)),
      'person_id', r.person_id, 'member_id', r.member_id));
    DELETE FROM soc_gate_state WHERE device_id = d.id AND person_id = r.person_id;
    n := n + 1;
  END LOOP;

  -- 2) cadastro novo ou nome/nº mudou → users + grupo de acesso
  FOR r IN SELECT w.* FROM _gate_want w
             LEFT JOIN soc_gate_state s ON s.device_id = d.id AND s.person_id = w.person_id
            WHERE s.person_id IS NULL OR s.name IS DISTINCT FROM w.name OR s.registration IS DISTINCT FROM w.registration
            ORDER BY w.name LIMIT p_limit LOOP
    v_users := v_users || jsonb_build_array(jsonb_build_object('id', r.device_user_id, 'name', r.name,
                                                               'registration', coalesce(r.registration, '')));
    v_groups := v_groups || jsonb_build_array(jsonb_build_object('user_id', r.device_user_id, 'group_id', d.gate_group_id));
    INSERT INTO soc_gate_state (device_id, person_id, org_id, member_id, device_user_id, name, registration)
    VALUES (d.id, r.person_id, d.org_id, r.member_id, r.device_user_id, r.name, r.registration)
    ON CONFLICT (device_id, person_id) DO UPDATE SET name = EXCLUDED.name, registration = EXCLUDED.registration, updated_at = now();
    n := n + 1;
  END LOOP;
  IF jsonb_array_length(v_users) > 0 THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_users', 'create_or_modify_objects', jsonb_build_object('object', 'users', 'values', v_users));
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_groups', 'create_or_modify_objects', jsonb_build_object('object', 'user_groups', 'values', v_groups));
  END IF;

  -- 3) foto nova (ou trocada) — a edge baixa do bucket dos sócios, reduz e manda em lote
  FOR r IN SELECT w.*, s.photo_path AS cur FROM _gate_want w
             JOIN soc_gate_state s ON s.device_id = d.id AND s.person_id = w.person_id
            WHERE s.photo_path IS DISTINCT FROM w.photo_path AND s.photo_failed IS DISTINCT FROM w.photo_path
            ORDER BY w.name LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_photo', 'user_set_image_list', jsonb_build_object(
      'person_id', r.person_id, 'member_id', r.member_id, 'dependent_id', r.dependent_id,
      'user_id', r.device_user_id, 'path', r.photo_path));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_reconcile(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_reconcile(uuid, int) TO service_role;

-- ---------------------------------------------------------------- tela (ponto.manage)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_gate_device(p_device uuid)
RETURNS whatsapp_hub.ponto_devices LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE;
BEGIN
  SELECT * INTO d FROM ponto_devices WHERE id = p_device;
  IF NOT FOUND OR d.org_id <> current_org_id() OR NOT current_org_active() OR NOT has_perm('ponto.manage') THEN
    RAISE EXCEPTION 'Aparelho não encontrado ou sem permissão.';
  END IF;
  IF d.purpose <> 'catraca' THEN RAISE EXCEPTION 'Este aparelho é de ponto, não catraca.'; END IF;
  RETURN d;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_gate_device(uuid) FROM PUBLIC, anon, authenticated;

-- situação da catraca: quantos devem estar, quantos já estão, fila, últimas passagens
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_status(p_device uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; v_want int; v_today timestamptz;
BEGIN
  d := _soc_gate_device(p_device);
  SELECT count(*) INTO v_want FROM _soc_gate_desired(d.org_id);
  v_today := ((now() AT TIME ZONE 'America/Rio_Branco')::date)::timestamp AT TIME ZONE 'America/Rio_Branco';
  RETURN jsonb_build_object(
    'want', v_want,
    'users', (SELECT count(*) FROM soc_gate_state WHERE device_id = d.id),
    'photos', (SELECT count(*) FROM soc_gate_state WHERE device_id = d.id AND photo_path IS NOT NULL),
    'photo_errors', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'error', s.photo_error)), '[]'::jsonb)
                       FROM (SELECT * FROM soc_gate_state WHERE device_id = d.id AND photo_failed IS NOT NULL AND photo_path IS NULL
                              ORDER BY updated_at DESC LIMIT 10) s),
    'queue', (SELECT count(*) FROM ponto_device_cmds WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind <> 'load_logs'),
    'synced_at', d.gate_synced_at,
    'today', (SELECT count(*) FROM soc_gate_passages WHERE device_id = d.id AND passed_at >= v_today AND event = 7),
    'recent', (SELECT coalesce(jsonb_agg(x ORDER BY x.at DESC), '[]'::jsonb) FROM (
        SELECT p.passed_at AS at, p.event, p.member_id, m.titulo,
               coalesce(dp.name, m.holder_name) AS name, (p.dependent_id IS NOT NULL) AS dependent
          FROM soc_gate_passages p
          LEFT JOIN soc_members m ON m.id = p.member_id
          LEFT JOIN soc_dependents dp ON dp.id = p.dependent_id
         WHERE p.device_id = d.id ORDER BY p.passed_at DESC NULLS LAST LIMIT 15) x)
  );
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_status(uuid) TO authenticated;

-- reenviar tudo: esquece o que já foi (a próxima conciliação manda cadastro + foto de todo mundo de novo)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_resync(p_device uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE;
BEGIN
  d := _soc_gate_device(p_device);
  UPDATE ponto_device_cmds SET status = 'error', error = 'substituído por reenvio completo'
   WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind IN ('gate_users', 'gate_groups', 'gate_photo', 'gate_delete');
  DELETE FROM soc_gate_state WHERE device_id = d.id;
  UPDATE ponto_devices SET gate_synced_at = NULL WHERE id = d.id;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_resync(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_resync(uuid) TO authenticated;

-- tirar todos os sócios do aparelho (desliga o envio e põe a retirada de cada um na fila)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_clear(p_device uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; n int := 0; r record;
BEGIN
  d := _soc_gate_device(p_device);
  UPDATE ponto_devices SET gate_sync = false WHERE id = d.id;
  UPDATE ponto_device_cmds SET status = 'error', error = 'cancelado: sócios retirados do aparelho'
   WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind IN ('gate_users', 'gate_groups', 'gate_photo');
  FOR r IN SELECT * FROM soc_gate_state WHERE device_id = d.id LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_delete', 'destroy_objects', jsonb_build_object(
      'object', 'users', 'where', jsonb_build_object('users', jsonb_build_object('id', r.device_user_id)),
      'person_id', r.person_id, 'member_id', r.member_id));
    n := n + 1;
  END LOOP;
  DELETE FROM soc_gate_state WHERE device_id = d.id;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_clear(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_clear(uuid) TO authenticated;

-- ---------------------------------------------------------------- resultado da foto (edge)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_photo_result(p_device uuid, p_person uuid, p_path text, p_error text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE s soc_gate_state%ROWTYPE; d ponto_devices%ROWTYPE;
BEGIN
  SELECT * INTO s FROM soc_gate_state WHERE device_id = p_device AND person_id = p_person FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_error IS NOT NULL THEN
    UPDATE soc_gate_state SET photo_failed = p_path, photo_error = left(p_error, 300), updated_at = now()
     WHERE device_id = p_device AND person_id = p_person;
    RETURN;
  END IF;
  UPDATE soc_gate_state SET photo_path = p_path, photo_failed = NULL, photo_error = NULL, updated_at = now()
   WHERE device_id = p_device AND person_id = p_person;
  -- titular com rosto na catraca → situação facial "Cadastrado" (histórico do sócio grava pelo trigger)
  IF p_person = s.member_id THEN
    SELECT * INTO d FROM ponto_devices WHERE id = p_device;
    PERFORM set_config('whatsapp_hub.soc_reason', 'Rosto cadastrado na catraca ' || coalesce(d.name, ''), true);
    UPDATE soc_members SET facial_status = 'cadastrado' WHERE id = s.member_id AND facial_status <> 'cadastrado';
    PERFORM set_config('whatsapp_hub.soc_reason', '', true);
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_photo_result(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_photo_result(uuid, uuid, text, text) TO service_role;

-- cadastro recusado pelo aparelho → esquece (a próxima conciliação tenta de novo)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_users_failed(p_device uuid, p_user_ids bigint[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  DELETE FROM soc_gate_state WHERE device_id = p_device AND device_user_id = ANY(p_user_ids);
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_users_failed(uuid, bigint[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_users_failed(uuid, bigint[]) TO service_role;
