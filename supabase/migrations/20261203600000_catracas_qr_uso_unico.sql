-- ============================================================================
-- Catracas: QR do sócio de USO ÚNICO, ligado ao agendamento (03/12/2026).
-- ----------------------------------------------------------------------------
-- Pedido do Gabriel: "o cara tem que gerar, usar e já era — expirar pra ele não passar pra outro. Tudo ligado a agendamento"
-- (o Day Use se agenda sozinho na compra e entra pelo módulo de bilheteria).
-- * O QR não existe mais "parado": nasce quando o sócio toca em "Gerar QR" no portal (soc_gate_qr_issue), só no DIA da visita
--   marcada em que a pessoa está (ou a qualquer dia se o agendamento estiver desligado), e vale até 23:59 desse dia.
-- * Passou na catraca (evento 7 da pessoa, depois de gerar) → soc_gate_qr_used apaga o QR (cai em todas as catracas na próxima
--   conferência, ~30 s). Gerar de novo troca o código (print antigo não serve).
-- * Os QRs antigos (fixos por pessoa) deixam de valer.
-- * O aparelho só lê QR com identifier.qrcode_identification_enabled = "1" (doc Control iD, iDFace 6.5.1+): faltava — por isso
--   "o QR não funciona". Vai junto com o modo alfanumérico e o nome escondido, 1x por catraca (gate_qr_mode_at zerado aqui).
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.soc_gate_ids ADD COLUMN IF NOT EXISTS qr_issued_at timestamptz;
ALTER TABLE whatsapp_hub.soc_gate_ids ADD COLUMN IF NOT EXISTS qr_expires_at timestamptz;
ALTER TABLE whatsapp_hub.soc_gate_ids ADD COLUMN IF NOT EXISTS qr_used_at timestamptz;
UPDATE whatsapp_hub.soc_gate_ids SET qr_value = NULL WHERE qr_value IS NOT NULL AND qr_expires_at IS NULL;

CREATE OR REPLACE FUNCTION whatsapp_hub._soc_gate_desired(p_org uuid)
RETURNS TABLE (person_id uuid, member_id uuid, dependent_id uuid, name text, registration text, photo_path text, begin_at bigint, end_at bigint,
               qr_value text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  WITH cfg AS (
    SELECT coalesce((SELECT s.visit_enabled FROM site_settings s WHERE s.org_id = p_org LIMIT 1), false) AS need,
           coalesce((SELECT s.gate_qr_enabled FROM site_settings s WHERE s.org_id = p_org LIMIT 1), false) AS qr,
           (now() AT TIME ZONE 'America/Rio_Branco')::date AS today
  ), ok AS (
    SELECT m.id, m.titulo, m.holder_name
      FROM soc_members m
     WHERE m.org_id = p_org AND m.contract_status = 'vigente'
       AND (m.has_agreement OR NOT EXISTS (
             SELECT 1 FROM soc_installments x
              WHERE x.member_id = m.id AND x.status = 'aberta'
                AND x.due_date < (now() AT TIME ZONE 'America/Rio_Branco')::date))
  ), people AS (
    SELECT ok.id AS person_id, ok.id AS member_id, NULL::uuid AS dependent_id, ok.holder_name AS name, ok.titulo AS registration, 'titular' AS pkey FROM ok
    UNION ALL
    SELECT d.id, ok.id, d.id, d.name, ok.titulo, d.id::text FROM ok JOIN soc_dependents d ON d.member_id = ok.id AND d.status = 'ativo'
  )
  SELECT p.person_id, p.member_id, p.dependent_id, left(upper(split_part(regexp_replace(btrim(coalesce(p.name, '')), '\s+', ' ', 'g'), ' ', 1)), 12), p.registration, f.path,
         CASE WHEN NOT cfg.need THEN 0::bigint
              WHEN v.visit_date IS NULL THEN 946684800::bigint
              ELSE extract(epoch FROM v.visit_date::timestamp)::bigint END,
         CASE WHEN NOT cfg.need THEN 0::bigint
              WHEN v.visit_date IS NULL THEN 946684800::bigint
              ELSE extract(epoch FROM v.visit_date::timestamp)::bigint + 86399 + 5 * 3600 END,
         CASE WHEN cfg.qr AND i.qr_expires_at > now() THEN i.qr_value END
    FROM people p
    CROSS JOIN cfg
    LEFT JOIN LATERAL (
      SELECT ff.path FROM soc_face_photos ff
       WHERE ff.member_id = p.member_id AND ff.dependent_id IS NOT DISTINCT FROM p.dependent_id AND ff.status = 'aprovada'
       ORDER BY ff.created_at DESC LIMIT 1
    ) f ON true
    LEFT JOIN soc_gate_ids i ON i.person_id = p.person_id
    LEFT JOIN LATERAL (
      SELECT sv.visit_date FROM soc_visits sv
       WHERE cfg.need AND sv.member_id = p.member_id AND sv.status IN ('agendada', 'compareceu') AND sv.visit_date >= cfg.today
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(sv.people) e WHERE e->>'id' = p.pkey)
       ORDER BY sv.visit_date LIMIT 1
    ) v ON true
   WHERE f.path IS NOT NULL OR cfg.qr
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_gate_desired(uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_reconcile(p_device uuid, p_limit int DEFAULT 200)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  d ponto_devices%ROWTYPE;
  n int := 0;
  r record;
  v_qr_on boolean;
  v_users jsonb := '[]'::jsonb;
  v_groups jsonb := '[]'::jsonb;
  v_qrs jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO d FROM ponto_devices WHERE id = p_device FOR UPDATE;
  IF NOT FOUND OR d.purpose <> 'catraca' OR NOT d.is_active OR NOT d.gate_sync THEN RETURN 0; END IF;
  UPDATE ponto_devices SET gate_synced_at = now() WHERE id = d.id;
  IF EXISTS (SELECT 1 FROM ponto_device_cmds WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind <> 'load_logs') THEN
    RETURN 0;
  END IF;
  v_qr_on := coalesce((SELECT s.gate_qr_enabled FROM site_settings s WHERE s.org_id = d.org_id LIMIT 1), false);

  CREATE TEMP TABLE IF NOT EXISTS _gate_want (person_id uuid PRIMARY KEY, member_id uuid, dependent_id uuid, name text, registration text,
                                              photo_path text, begin_at bigint, end_at bigint, qr_value text, device_user_id bigint) ON COMMIT DROP;
  TRUNCATE _gate_want;
  INSERT INTO _gate_want (person_id, member_id, dependent_id, name, registration, photo_path, begin_at, end_at, qr_value)
  SELECT * FROM _soc_gate_desired(d.org_id);
  INSERT INTO soc_gate_ids (person_id, org_id, member_id, dependent_id)
  SELECT w.person_id, d.org_id, w.member_id, w.dependent_id FROM _gate_want w
   WHERE NOT EXISTS (SELECT 1 FROM soc_gate_ids i WHERE i.person_id = w.person_id)
  ON CONFLICT (person_id) DO NOTHING;
  -- QR do sócio NÃO nasce aqui: só quando ele gera no portal (soc_gate_qr_issue), vale até o fim do dia e cai no 1º uso.
  UPDATE _gate_want w SET device_user_id = i.device_user_id, qr_value = CASE WHEN v_qr_on AND i.qr_expires_at > now() THEN i.qr_value END
    FROM soc_gate_ids i WHERE i.person_id = w.person_id;

  -- 0) catraca sempre no modo QR alfanumérico (1x): o Day Use vai entrar SEMPRE por QR; a chave só decide o QR do SÓCIO
  IF d.gate_qr_mode_at IS NULL THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'raw', 'set_configuration', jsonb_build_object('face_id', jsonb_build_object('qrcode_legacy_mode_enabled', '0'), 'general', jsonb_build_object('hide_name_on_identification', '1'),
                                                    'identifier', jsonb_build_object('qrcode_identification_enabled', '1')));
    UPDATE ponto_devices SET gate_qr_mode_at = now() WHERE id = d.id;
    n := n + 1;
  END IF;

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

  -- 2) pessoa nova → cria (users + grupo de acesso), já com a janela do agendamento
  FOR r IN SELECT w.* FROM _gate_want w
            WHERE NOT EXISTS (SELECT 1 FROM soc_gate_state s WHERE s.device_id = d.id AND s.person_id = w.person_id)
            ORDER BY w.name LIMIT p_limit LOOP
    v_users := v_users || jsonb_build_array(jsonb_build_object('id', r.device_user_id, 'name', r.name,
                 'registration', coalesce(r.registration, ''), 'begin_time', r.begin_at, 'end_time', r.end_at));
    v_groups := v_groups || jsonb_build_array(jsonb_build_object('user_id', r.device_user_id, 'group_id', d.gate_group_id));
    INSERT INTO soc_gate_state (device_id, person_id, org_id, member_id, device_user_id, name, registration, begin_at, end_at)
    VALUES (d.id, r.person_id, d.org_id, r.member_id, r.device_user_id, r.name, r.registration, r.begin_at, r.end_at);
    n := n + 1;
  END LOOP;
  IF jsonb_array_length(v_users) > 0 THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_users', 'create_objects', jsonb_build_object('object', 'users', 'values', v_users));
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_groups', 'create_objects', jsonb_build_object('object', 'user_groups', 'values', v_groups));
  END IF;

  -- 3) já está no aparelho e mudou nome/nº ou a janela → atualiza só o cadastro
  FOR r IN SELECT w.* FROM _gate_want w
             JOIN soc_gate_state s ON s.device_id = d.id AND s.person_id = w.person_id
            WHERE s.name IS DISTINCT FROM w.name OR s.registration IS DISTINCT FROM w.registration
               OR s.begin_at IS DISTINCT FROM w.begin_at OR s.end_at IS DISTINCT FROM w.end_at
            ORDER BY w.name LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_modify', 'modify_objects', jsonb_build_object(
      'object', 'users',
      'values', jsonb_build_object('name', r.name, 'registration', coalesce(r.registration, ''), 'begin_time', r.begin_at, 'end_time', r.end_at),
      'where', jsonb_build_object('users', jsonb_build_object('id', r.device_user_id))));
    UPDATE soc_gate_state SET name = r.name, registration = r.registration, begin_at = r.begin_at, end_at = r.end_at, updated_at = now()
     WHERE device_id = d.id AND person_id = r.person_id;
    n := n + 1;
  END LOOP;

  -- 4) foto nova (ou trocada) — só quem tem foto
  FOR r IN SELECT w.*, s.photo_path AS cur FROM _gate_want w
             JOIN soc_gate_state s ON s.device_id = d.id AND s.person_id = w.person_id
            WHERE w.photo_path IS NOT NULL AND s.photo_path IS DISTINCT FROM w.photo_path AND s.photo_failed IS DISTINCT FROM w.photo_path
            ORDER BY w.name LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_photo', 'user_set_image_list', jsonb_build_object(
      'person_id', r.person_id, 'member_id', r.member_id, 'dependent_id', r.dependent_id,
      'user_id', r.device_user_id, 'path', r.photo_path));
    n := n + 1;
  END LOOP;

  -- 5) QR: apaga o que mudou/foi desligado e cria os novos (depois do cadastro do usuário, que já está na fila)
  FOR r IN SELECT w.qr_value AS want_qr, s.qr_value AS cur_qr, s.device_user_id, s.person_id FROM soc_gate_state s
             LEFT JOIN _gate_want w ON w.person_id = s.person_id
            WHERE s.device_id = d.id AND s.qr_value IS DISTINCT FROM w.qr_value LIMIT p_limit LOOP
    IF r.cur_qr IS NOT NULL THEN
      INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
      VALUES (d.org_id, d.id, 'gate_qr_del', 'destroy_objects', jsonb_build_object(
        'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('user_id', r.device_user_id))));
    END IF;
    IF r.want_qr IS NOT NULL THEN
      v_qrs := v_qrs || jsonb_build_array(jsonb_build_object('id', r.device_user_id, 'value', r.want_qr, 'user_id', r.device_user_id));
    END IF;
    UPDATE soc_gate_state SET qr_value = r.want_qr, updated_at = now() WHERE device_id = d.id AND person_id = r.person_id;
    n := n + 1;
  END LOOP;
  IF jsonb_array_length(v_qrs) > 0 THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_qr', 'create_objects', jsonb_build_object('object', 'qrcodes', 'values', v_qrs));
  END IF;
  RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION whatsapp_hub._soc_gate_desired(uuid) TO service_role;

-- Gera (ou troca) o QR da pessoa para HOJE. Erro = texto para o sócio.
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_qr_issue(p_member uuid, p_dependent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid; v_person uuid := coalesce(p_dependent, p_member); w record; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
        v_day date; v_exp timestamptz; v_qr text;
BEGIN
  SELECT org_id INTO v_org FROM soc_members WHERE id = p_member;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  IF p_dependent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM soc_dependents WHERE id = p_dependent AND member_id = p_member) THEN
    RAISE EXCEPTION 'Integrante não encontrado.';
  END IF;
  IF NOT coalesce((SELECT s.gate_qr_enabled FROM site_settings s WHERE s.org_id = v_org LIMIT 1), false) THEN
    RAISE EXCEPTION 'A entrada por QR Code está desligada.';
  END IF;
  SELECT * INTO w FROM _soc_gate_desired(v_org) x WHERE x.person_id = v_person;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entrada bloqueada no momento. Fale com a Central de Atendimento.'; END IF;
  IF w.begin_at = 946684800 THEN RAISE EXCEPTION 'Marque uma visita no Agendamento: o QR só é gerado no dia da visita.'; END IF;
  IF w.begin_at > 0 THEN
    v_day := (to_timestamp(w.begin_at) AT TIME ZONE 'UTC')::date;
    IF v_day <> v_today THEN RAISE EXCEPTION 'O QR só pode ser gerado no dia da visita (%).', to_char(v_day, 'DD/MM'); END IF;
  END IF;
  v_exp := ((v_today + 1)::timestamp AT TIME ZONE 'America/Rio_Branco') - interval '1 second';
  v_qr := _soc_gate_qr_new();
  INSERT INTO soc_gate_ids (person_id, org_id, member_id, dependent_id) VALUES (v_person, v_org, p_member, p_dependent)
  ON CONFLICT (person_id) DO NOTHING;
  UPDATE soc_gate_ids SET qr_value = v_qr, qr_issued_at = now(), qr_expires_at = v_exp, qr_used_at = NULL WHERE person_id = v_person;
  RETURN jsonb_build_object('qr', v_qr, 'expires_at', v_exp);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_qr_issue(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_qr_issue(uuid, uuid) TO service_role;

-- Passou na catraca (liberado) depois de gerar o QR → o QR acaba. Só conta passagem DEPOIS de gerar (log atrasado não queima o novo).
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_qr_used(p_device uuid, p_device_user_id bigint, p_passed_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid; n int;
BEGIN
  SELECT org_id INTO v_org FROM ponto_devices WHERE id = p_device AND purpose = 'catraca';
  IF v_org IS NULL THEN RETURN false; END IF;
  UPDATE soc_gate_ids SET qr_value = NULL, qr_expires_at = NULL, qr_used_at = coalesce(p_passed_at, now())
   WHERE org_id = v_org AND device_user_id = p_device_user_id AND qr_value IS NOT NULL
     AND (p_passed_at IS NULL OR qr_issued_at IS NULL OR p_passed_at >= qr_issued_at - interval '1 minute');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_qr_used(uuid, bigint, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_qr_used(uuid, bigint, timestamptz) TO service_role;

-- gerou/usou QR → catracas conferem na próxima consulta (~30 s)
DROP TRIGGER IF EXISTS zz_soc_gate_poke ON whatsapp_hub.soc_gate_ids;
CREATE TRIGGER zz_soc_gate_poke AFTER UPDATE OF qr_value ON whatsapp_hub.soc_gate_ids
  FOR EACH ROW WHEN (OLD.qr_value IS DISTINCT FROM NEW.qr_value) EXECUTE FUNCTION whatsapp_hub._soc_gate_poke();

UPDATE whatsapp_hub.ponto_devices SET gate_qr_mode_at = NULL, gate_synced_at = NULL WHERE purpose = 'catraca' AND gate_sync;
