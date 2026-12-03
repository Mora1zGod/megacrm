-- ============================================================================
-- Catracas: tela sem o nome da pessoa (03/12/2026).
-- ----------------------------------------------------------------------------
-- Mesmo com só o primeiro nome, o iDFace desenha o nome POR CIMA da mensagem ("GABRIEL" sobre "Não autorizado"). O aparelho tem
-- general.hide_name_on_identification = "1" (doc Control iD, Configuration Parameters): esconde o nome no quadro de liberado e de
-- bloqueado → fica só "Autorizado" / "Não autorizado". Vai junto com o ajuste de modo QR, 1x por catraca (gate_qr_mode_at);
-- zerar gate_qr_mode_at aqui faz as catracas já ligadas receberem na próxima conferência (~30 s). Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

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
  IF v_qr_on THEN
    UPDATE soc_gate_ids i SET qr_value = _soc_gate_qr_new()
      FROM _gate_want w WHERE i.person_id = w.person_id AND i.qr_value IS NULL;
  END IF;
  UPDATE _gate_want w SET device_user_id = i.device_user_id, qr_value = CASE WHEN v_qr_on THEN i.qr_value END
    FROM soc_gate_ids i WHERE i.person_id = w.person_id;

  -- 0) catraca sempre no modo QR alfanumérico (1x): o Day Use vai entrar SEMPRE por QR; a chave só decide o QR do SÓCIO
  IF d.gate_qr_mode_at IS NULL THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'raw', 'set_configuration', jsonb_build_object('face_id', jsonb_build_object('qrcode_legacy_mode_enabled', '0'), 'general', jsonb_build_object('hide_name_on_identification', '1')));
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

UPDATE whatsapp_hub.ponto_devices SET gate_qr_mode_at = NULL, gate_synced_at = NULL WHERE purpose = 'catraca' AND gate_sync;
