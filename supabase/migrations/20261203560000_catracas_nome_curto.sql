-- ============================================================================
-- Catracas: tela do iDFace sem texto encavalado (03/12/2026).
-- ----------------------------------------------------------------------------
-- O aparelho desenha o NOME da pessoa e a MENSAGEM no mesmo quadro: nome completo + mensagem longa ficavam um por cima do outro
-- ("GABRIEL MO…" sobre "Não autorizado…"). Agora vai para o aparelho só o PRIMEIRO NOME (até 12 letras, maiúsculas) e as mensagens
-- curtas: "Autorizado" / "Não autorizado" / "Não identificado". A troca do nome chega sozinha na próxima conferência (modify_objects).
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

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
         CASE WHEN cfg.qr THEN i.qr_value END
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
GRANT EXECUTE ON FUNCTION whatsapp_hub._soc_gate_desired(uuid) TO service_role;

-- Mensagens curtas em todas as catracas (as que a equipe já tinha mudado também: o texto longo era o que encavalava).
UPDATE whatsapp_hub.ponto_devices
   SET gate_messages = jsonb_build_object('auth', 'Autorizado', 'deny', 'Não autorizado', 'unknown', 'Não identificado', 'at', now())
 WHERE purpose = 'catraca';
INSERT INTO whatsapp_hub.ponto_device_cmds (org_id, device_id, kind, endpoint, body)
SELECT d.org_id, d.id, 'raw', 'set_configuration', jsonb_build_object('identifier', jsonb_build_object(
         'custom_auth_message', 'Autorizado', 'enable_custom_auth_message', '1',
         'custom_deny_message', 'Não autorizado', 'enable_custom_deny_message', '1',
         'custom_not_identified_message', 'Não identificado', 'enable_custom_not_identified_message', '1'))
  FROM whatsapp_hub.ponto_devices d WHERE d.purpose = 'catraca';
UPDATE whatsapp_hub.ponto_devices SET gate_synced_at = NULL WHERE purpose = 'catraca';
