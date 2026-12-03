-- ============================================================================
-- Estacionamento: o iDFace da entrada lê o QR do ticket pago e libera (03/12/2026).
-- ----------------------------------------------------------------------------
-- Pedido do Gabriel: "pagou o Pix do estacionamento → QR para liberar lá na outra facial".
-- Mesmo jeito das catracas (modo Push, banco DENTRO do aparelho — funciona mesmo com a internet oscilando):
-- * ponto_devices.purpose ganha 'estacionamento'. O aparelho recebe 1 usuário fixo "ESTACIONAMENTO" (id 1, sem rosto) e, para
--   cada ticket PAGO de HOJE, um objeto qrcodes {id = código do ticket, value = código (15 dígitos), user_id = 1}.
--   Ticket usado, cancelado ou de outro dia → sai do aparelho na próxima conferência.
-- * Passou (access_log evento 7 com qrcode_value) → controlid-push chama park_ticket_use (o ticket vira 'usado', uma vez só) e a
--   conferência seguinte apaga o QR do aparelho (~30 s). O código é o mesmo que a equipe confere pelo CRM (park_ticket_check).
-- * Pagou → trigger põe o aparelho para conferir na próxima consulta (~30 s): o QR já passa a abrir.
-- * Leitura de QR no iDFace: face_id.qrcode_legacy_mode_enabled "0" + identifier.qrcode_identification_enabled "1" (1x por aparelho).
-- O leitor em modo ONLINE (função parking-gate, iDAccess) continua existindo para quem preferir.
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.ponto_devices DROP CONSTRAINT IF EXISTS ponto_devices_purpose_chk;
ALTER TABLE whatsapp_hub.ponto_devices ADD CONSTRAINT ponto_devices_purpose_chk CHECK (purpose IN ('ponto', 'catraca', 'estacionamento'));
ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS park_user_at timestamptz;   -- usuário fixo "ESTACIONAMENTO" já enviado

CREATE TABLE IF NOT EXISTS whatsapp_hub.park_gate_state (
  device_id  uuid NOT NULL REFERENCES whatsapp_hub.ponto_devices(id) ON DELETE CASCADE,
  code       text NOT NULL,
  org_id     uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  ticket_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, code)
);
ALTER TABLE whatsapp_hub.park_gate_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.park_gate_state FROM anon, authenticated;
GRANT ALL ON whatsapp_hub.park_gate_state TO service_role;

CREATE OR REPLACE FUNCTION whatsapp_hub.park_gate_reconcile(p_device uuid, p_limit int DEFAULT 200)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; n int := 0; r record; v_qrs jsonb := '[]'::jsonb;
        v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  SELECT * INTO d FROM ponto_devices WHERE id = p_device FOR UPDATE;
  IF NOT FOUND OR d.purpose <> 'estacionamento' OR NOT d.is_active OR NOT d.gate_sync THEN RETURN 0; END IF;
  UPDATE ponto_devices SET gate_synced_at = now() WHERE id = d.id;
  IF EXISTS (SELECT 1 FROM ponto_device_cmds WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind <> 'load_logs') THEN
    RETURN 0;
  END IF;

  -- 0) leitura de QR ligada + nome escondido (1x)
  IF d.gate_qr_mode_at IS NULL THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'raw', 'set_configuration', jsonb_build_object(
      'face_id', jsonb_build_object('qrcode_legacy_mode_enabled', '0'),
      'general', jsonb_build_object('hide_name_on_identification', '1'),
      'identifier', jsonb_build_object('qrcode_identification_enabled', '1')));
    UPDATE ponto_devices SET gate_qr_mode_at = now() WHERE id = d.id;
    n := n + 1;
  END IF;
  -- 1) usuário fixo dono dos QRs (1x)
  IF d.park_user_at IS NULL THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_users', 'create_objects', jsonb_build_object('object', 'users', 'values',
      jsonb_build_array(jsonb_build_object('id', 1, 'name', 'ESTACIONAMENTO', 'registration', '', 'begin_time', 0, 'end_time', 0))));
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_groups', 'create_objects', jsonb_build_object('object', 'user_groups', 'values',
      jsonb_build_array(jsonb_build_object('user_id', 1, 'group_id', d.gate_group_id))));
    UPDATE ponto_devices SET park_user_at = now() WHERE id = d.id;
    n := n + 2;
  END IF;
  -- 2) sai do aparelho: usado, cancelado, expirado ou de outro dia
  FOR r IN SELECT s.code FROM park_gate_state s
            WHERE s.device_id = d.id
              AND NOT EXISTS (SELECT 1 FROM soc_parking_tickets t WHERE t.org_id = d.org_id AND t.code = s.code
                                AND t.status = 'pago' AND t.visit_date = v_today)
            LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'park_qr_del', 'destroy_objects', jsonb_build_object(
      'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('id', r.code::bigint))));
    DELETE FROM park_gate_state WHERE device_id = d.id AND code = r.code;
    n := n + 1;
  END LOOP;
  -- 3) entra no aparelho: ticket PAGO de hoje
  FOR r IN SELECT t.id, t.code FROM soc_parking_tickets t
            WHERE t.org_id = d.org_id AND t.status = 'pago' AND t.visit_date = v_today
              AND NOT EXISTS (SELECT 1 FROM park_gate_state s WHERE s.device_id = d.id AND s.code = t.code)
            ORDER BY t.paid_at NULLS LAST LIMIT p_limit LOOP
    v_qrs := v_qrs || jsonb_build_array(jsonb_build_object('id', r.code::bigint, 'value', r.code, 'user_id', 1));
    INSERT INTO park_gate_state (device_id, code, org_id, ticket_id) VALUES (d.id, r.code, d.org_id, r.id);
    n := n + 1;
  END LOOP;
  IF jsonb_array_length(v_qrs) > 0 THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'park_qr', 'create_objects', jsonb_build_object('object', 'qrcodes', 'values', v_qrs));
  END IF;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_gate_reconcile(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_gate_reconcile(uuid, int) TO service_role;

-- tela: quantos QRs estão no aparelho e quantos tickets pagos de hoje ainda não foram usados
CREATE OR REPLACE FUNCTION whatsapp_hub.park_gate_status(p_device uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  SELECT * INTO d FROM ponto_devices WHERE id = p_device AND org_id = current_org_id();
  IF NOT FOUND OR NOT (current_org_active() AND has_perm('ponto.manage')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  RETURN jsonb_build_object(
    'on_device', (SELECT count(*) FROM park_gate_state WHERE device_id = d.id),
    'paid_today', (SELECT count(*) FROM soc_parking_tickets WHERE org_id = d.org_id AND visit_date = v_today AND status = 'pago'),
    'used_today', (SELECT count(*) FROM soc_parking_tickets WHERE org_id = d.org_id AND visit_date = v_today AND status = 'usado'),
    'synced_at', d.gate_synced_at, 'qr_ready', d.gate_qr_mode_at IS NOT NULL AND d.park_user_at IS NOT NULL);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_gate_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_gate_status(uuid) TO authenticated;

-- reenviar tudo (ex.: aparelho trocado/zerado)
CREATE OR REPLACE FUNCTION whatsapp_hub.park_gate_resync(p_device uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF NOT (current_org_active() AND has_perm('ponto.manage')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM ponto_devices WHERE id = p_device AND org_id = current_org_id() AND purpose = 'estacionamento') THEN
    RAISE EXCEPTION 'Aparelho não encontrado.';
  END IF;
  DELETE FROM park_gate_state WHERE device_id = p_device;
  UPDATE ponto_devices SET park_user_at = NULL, gate_qr_mode_at = NULL, gate_synced_at = NULL WHERE id = p_device;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_gate_resync(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_gate_resync(uuid) TO authenticated;

-- pagou / usou / cancelou → os aparelhos do estacionamento conferem na próxima consulta (~30 s)
CREATE OR REPLACE FUNCTION whatsapp_hub._park_gate_poke()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  UPDATE ponto_devices SET gate_synced_at = NULL
   WHERE org_id = NEW.org_id AND purpose = 'estacionamento' AND gate_sync AND gate_synced_at IS NOT NULL;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._park_gate_poke() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_park_gate_poke ON whatsapp_hub.soc_parking_tickets;
CREATE TRIGGER zz_park_gate_poke AFTER INSERT OR UPDATE OF status ON whatsapp_hub.soc_parking_tickets
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._park_gate_poke();

-- a virada do dia também troca os QRs: a limpeza diária já expira os tickets; aqui só garante a conferência logo cedo
DO $$
BEGIN
  BEGIN PERFORM cron.unschedule('park-gate-midnight'); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM cron.schedule('park-gate-midnight', '2 5 * * *',
    $c$UPDATE whatsapp_hub.ponto_devices SET gate_synced_at = NULL WHERE purpose = 'estacionamento' AND gate_sync$c$);
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_cron indisponível: %', SQLERRM;
END $$;
