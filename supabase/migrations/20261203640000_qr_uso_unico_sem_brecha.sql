-- ============================================================================
-- Catracas/estacionamento: QR de uso único SEM brecha (03/12/2026).
-- ----------------------------------------------------------------------------
-- Teste do Gabriel: passou com o QR e a catraca deixou passar de novo (o QR só saía do aparelho na conferência seguinte, que
-- espera a fila andar), e o portal deixava "Gerar QR" de novo depois de entrar.
-- * soc_gate_qr_issue: quem já passou HOJE (rosto ou QR) não gera outro — 1 entrada por pessoa por dia; agendou 10 pessoas = até 10 QRs.
-- * soc_gate_qr_used: além de apagar o QR, já põe na fila o "apagar QR" de TODAS as catracas (o controlid-push entrega esse pedido
--   na frente de tudo). Ticket do estacionamento usado/cancelado: o mesmo, por trigger.
-- * Catracas e estacionamento consultam o CRM a cada 3 s (push_request_period) e as passagens são lidas a cada 6 s.
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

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
  -- 1 entrada por pessoa por dia: já passou hoje (rosto ou QR) → não gera outro (senão daria para entrar e passar o QR para alguém)
  IF EXISTS (SELECT 1 FROM soc_gate_passages ps
              WHERE ps.member_id = p_member AND ps.dependent_id IS NOT DISTINCT FROM p_dependent AND ps.event = 7
                AND ps.passed_at >= (v_today::timestamp AT TIME ZONE 'America/Rio_Branco'))
     OR EXISTS (SELECT 1 FROM soc_gate_ids gi WHERE gi.person_id = v_person
                AND gi.qr_used_at >= (v_today::timestamp AT TIME ZONE 'America/Rio_Branco')) THEN
    RAISE EXCEPTION 'Esta pessoa já entrou hoje. O QR vale 1 entrada por pessoa por dia.';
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

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_gate_qr_used(p_device uuid, p_device_user_id bigint, p_passed_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid; n int; r record;
BEGIN
  SELECT org_id INTO v_org FROM ponto_devices WHERE id = p_device AND purpose = 'catraca';
  IF v_org IS NULL THEN RETURN false; END IF;
  UPDATE soc_gate_ids SET qr_value = NULL, qr_expires_at = NULL, qr_used_at = coalesce(p_passed_at, now())
   WHERE org_id = v_org AND device_user_id = p_device_user_id AND qr_value IS NOT NULL
     AND (p_passed_at IS NULL OR qr_issued_at IS NULL OR p_passed_at >= qr_issued_at - interval '1 minute');
  GET DIAGNOSTICS n = ROW_COUNT;
  -- tira o QR de todas as catracas JÁ (não espera a conferência)
  FOR r IN SELECT s.device_id FROM soc_gate_state s JOIN ponto_devices d ON d.id = s.device_id
            WHERE s.org_id = v_org AND s.device_user_id = p_device_user_id AND s.qr_value IS NOT NULL AND d.is_active LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (v_org, r.device_id, 'gate_qr_del', 'destroy_objects', jsonb_build_object(
      'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('user_id', p_device_user_id))));
    UPDATE soc_gate_state SET qr_value = NULL, updated_at = now() WHERE device_id = r.device_id AND device_user_id = p_device_user_id;
  END LOOP;
  RETURN n > 0;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_gate_qr_used(uuid, bigint, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_gate_qr_used(uuid, bigint, timestamptz) TO service_role;

-- ticket do estacionamento deixou de ser 'pago' (usado/cancelado/expirado) → sai de todos os aparelhos já
CREATE OR REPLACE FUNCTION whatsapp_hub._park_gate_drop()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE r record;
BEGIN
  IF OLD.status = 'pago' AND NEW.status <> 'pago' THEN
    FOR r IN SELECT s.device_id FROM park_gate_state s WHERE s.org_id = NEW.org_id AND s.code = NEW.code LOOP
      INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
      VALUES (NEW.org_id, r.device_id, 'park_qr_del', 'destroy_objects', jsonb_build_object(
        'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('id', NEW.code::bigint))));
      DELETE FROM park_gate_state WHERE device_id = r.device_id AND code = NEW.code;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._park_gate_drop() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_park_gate_drop ON whatsapp_hub.soc_parking_tickets;
CREATE TRIGGER zz_park_gate_drop AFTER UPDATE OF status ON whatsapp_hub.soc_parking_tickets
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._park_gate_drop();

-- catraca/estacionamento: consulta o CRM a cada 3 s (o ponto continua em 30 s)
INSERT INTO whatsapp_hub.ponto_device_cmds (org_id, device_id, kind, endpoint, body)
SELECT d.org_id, d.id, 'raw', 'set_configuration', '{"push_server": {"push_request_period": "3"}}'::jsonb
  FROM whatsapp_hub.ponto_devices d WHERE d.purpose IN ('catraca', 'estacionamento') AND d.is_active;
