-- ============================================================================
-- Catracas: mensagens da tela do iDFace (liberado / não autorizado / não identificado) definidas pelo CRM (03/12/2026).
-- ----------------------------------------------------------------------------
-- set_configuration seção "identifier": custom_auth_message / custom_deny_message / custom_not_identified_message + enable_custom_*
-- (doc "Customize Event Messages" da Control iD — só iDFace/iDFace Max, firmware recente). Texto vazio = volta a mensagem de fábrica.
-- A mensagem é UMA por tipo (o aparelho não sabe o motivo do bloqueio): por isso o padrão sugerido manda procurar a recepção.
-- Vai pela fila do Push (comando 'raw'); fica guardada em ponto_devices.gate_messages para a tela mostrar. Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS gate_messages jsonb;

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_set_messages(p_device uuid, p_auth text, p_deny text, p_unknown text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; a text := btrim(coalesce(p_auth, '')); n text := btrim(coalesce(p_deny, '')); u text := btrim(coalesce(p_unknown, ''));
BEGIN
  d := _soc_gate_device(p_device);
  IF length(a) > 60 OR length(n) > 60 OR length(u) > 60 THEN RAISE EXCEPTION 'Cada mensagem pode ter no máximo 60 letras (a tela da catraca é pequena).'; END IF;
  UPDATE ponto_devices SET gate_messages = jsonb_build_object('auth', a, 'deny', n, 'unknown', u, 'at', now()) WHERE id = d.id;
  INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
  VALUES (d.org_id, d.id, 'raw', 'set_configuration', jsonb_build_object('identifier', jsonb_build_object(
    'custom_auth_message', a, 'enable_custom_auth_message', CASE WHEN a = '' THEN '0' ELSE '1' END,
    'custom_deny_message', n, 'enable_custom_deny_message', CASE WHEN n = '' THEN '0' ELSE '1' END,
    'custom_not_identified_message', u, 'enable_custom_not_identified_message', CASE WHEN u = '' THEN '0' ELSE '1' END)));
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_set_messages(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_set_messages(uuid, text, text, text) TO authenticated;
