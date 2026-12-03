-- ============================================================================
-- Catracas: com agendamento ligado, o sócio só passa NO DIA da visita marcada (03/12/2026).
-- ----------------------------------------------------------------------------
-- Teste do Gabriel: cancelou/remarcou a visita e a catraca continuou liberando — a 1ª versão só olhava contrato/parcelas/foto.
-- Agora, quando site_settings.visit_enabled = true:
--   * cada pessoa (titular ou dependente) recebe na catraca uma JANELA de validade = o dia da próxima visita marcada
--     (status agendada/compareceu, data >= hoje no Acre) em que ELA está na lista de pessoas da visita;
--   * sem visita = janela no passado (fica cadastrada com o rosto, mas a catraca não libera);
--   * a janela vai nos campos begin_time/end_time do usuário (as colunas "Data/Horário Início/Fim" da tela da catraca) — o rosto não
--     é apagado nem reenviado: remarcar/cancelar só muda a janela (modify_objects) na próxima conferência (até 2 min).
-- Agendamento desligado = sem janela (begin/end 0 = sem limite).
-- Fuso: o iDFace pode guardar a hora como "local" ou como UTC; a janela vai de 00:00 (contado como UTC) a 23:59:59 + 5 h, então cobre o
-- dia inteiro do Acre nos dois jeitos (sobra só a madrugada do dia seguinte até 04:59 ou a noite anterior a partir das 19:00, com o
-- parque fechado). ASSUMIDO até o teste: begin_time/end_time em segundos (Unix) e 0 = sem limite.
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.soc_gate_state ADD COLUMN IF NOT EXISTS begin_at bigint;
ALTER TABLE whatsapp_hub.soc_gate_state ADD COLUMN IF NOT EXISTS end_at bigint;

DROP FUNCTION IF EXISTS whatsapp_hub._soc_gate_desired(uuid);
CREATE FUNCTION whatsapp_hub._soc_gate_desired(p_org uuid)
RETURNS TABLE (person_id uuid, member_id uuid, dependent_id uuid, name text, registration text, photo_path text, begin_at bigint, end_at bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  WITH cfg AS (
    SELECT coalesce((SELECT s.visit_enabled FROM site_settings s WHERE s.org_id = p_org LIMIT 1), false) AS need,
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
  SELECT p.person_id, p.member_id, p.dependent_id, left(btrim(p.name), 60), p.registration, f.path,
         CASE WHEN NOT cfg.need THEN 0::bigint
              WHEN v.visit_date IS NULL THEN 946684800::bigint                                  -- 01/01/2000: janela vencida
              ELSE extract(epoch FROM v.visit_date::timestamp)::bigint END,
         CASE WHEN NOT cfg.need THEN 0::bigint
              WHEN v.visit_date IS NULL THEN 946684800::bigint
              ELSE extract(epoch FROM v.visit_date::timestamp)::bigint + 86399 + 5 * 3600 END
    FROM people p
    CROSS JOIN cfg
    CROSS JOIN LATERAL (
      SELECT ff.path FROM soc_face_photos ff
       WHERE ff.member_id = p.member_id AND ff.dependent_id IS NOT DISTINCT FROM p.dependent_id AND ff.status = 'aprovada'
       ORDER BY ff.created_at DESC LIMIT 1
    ) f
    LEFT JOIN LATERAL (
      SELECT sv.visit_date FROM soc_visits sv
       WHERE cfg.need AND sv.member_id = p.member_id AND sv.status IN ('agendada', 'compareceu') AND sv.visit_date >= cfg.today
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(sv.people) e WHERE e->>'id' = p.pkey)
       ORDER BY sv.visit_date LIMIT 1
    ) v ON true
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_gate_desired(uuid) FROM PUBLIC, anon, authenticated;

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
  IF EXISTS (SELECT 1 FROM ponto_device_cmds WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind <> 'load_logs') THEN
    RETURN 0;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _gate_want (person_id uuid PRIMARY KEY, member_id uuid, dependent_id uuid, name text, registration text,
                                              photo_path text, begin_at bigint, end_at bigint, device_user_id bigint) ON COMMIT DROP;
  TRUNCATE _gate_want;
  INSERT INTO _gate_want (person_id, member_id, dependent_id, name, registration, photo_path, begin_at, end_at)
  SELECT * FROM _soc_gate_desired(d.org_id);
  INSERT INTO soc_gate_ids (person_id, org_id, member_id, dependent_id)
  SELECT w.person_id, d.org_id, w.member_id, w.dependent_id FROM _gate_want w
   WHERE NOT EXISTS (SELECT 1 FROM soc_gate_ids i WHERE i.person_id = w.person_id)
  ON CONFLICT (person_id) DO NOTHING;
  UPDATE _gate_want w SET device_user_id = i.device_user_id FROM soc_gate_ids i WHERE i.person_id = w.person_id;

  -- 1) sai do aparelho quem não pode mais entrar (contrato, parcela vencida, foto)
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

  -- 3) já está no aparelho e mudou nome/nº ou a janela (remarcou, cancelou, passou o dia) → atualiza só o cadastro (rosto fica)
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

  -- 4) foto nova (ou trocada)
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

-- atualização que o aparelho recusou → esquece a linha (a próxima conferência tenta de novo)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_users_failed(p_device uuid, p_user_ids bigint[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  DELETE FROM soc_gate_state WHERE device_id = p_device AND device_user_id = ANY(p_user_ids);
$$;

-- situação da catraca: + quantos podem passar HOJE (janela de hoje ou sem agendamento)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_status(p_device uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; v_want int; v_today_ok int; v_today timestamptz; v_day bigint;
BEGIN
  d := _soc_gate_device(p_device);
  v_day := extract(epoch FROM ((now() AT TIME ZONE 'America/Rio_Branco')::date)::timestamp)::bigint;
  SELECT count(*), count(*) FILTER (WHERE x.begin_at = 0 OR x.begin_at = v_day) INTO v_want, v_today_ok FROM _soc_gate_desired(d.org_id) x;
  v_today := ((now() AT TIME ZONE 'America/Rio_Branco')::date)::timestamp AT TIME ZONE 'America/Rio_Branco';
  RETURN jsonb_build_object(
    'want', v_want,
    'today_ok', v_today_ok,
    'visit_required', coalesce((SELECT s.visit_enabled FROM site_settings s WHERE s.org_id = d.org_id LIMIT 1), false),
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

-- pessoas que já estão nas catracas: confere a janela na próxima conferência
UPDATE whatsapp_hub.ponto_devices SET gate_synced_at = NULL WHERE purpose = 'catraca';
