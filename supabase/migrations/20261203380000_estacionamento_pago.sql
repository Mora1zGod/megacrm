-- Estacionamento PAGO pelo portal (03/12/2026, pedido do Gabriel).
-- O sócio escolhe o DIA, paga um Pix (ASAAS, externalReference 'park:<ticket>') e recebe um QR de USO ÚNICO, válido só naquele dia.
-- Na portaria, o leitor Control iD (iDAccess/iDAccess Nano, modo online) manda o código para a função parking-gate, que libera a
-- cancela uma vez (park_ticket_use). Sem leitor, a equipe confere pelo CRM (park_ticket_check).
-- Preço fixo (site_settings.parking_price_cents) com desconto por família de passaporte (parking_discounts, ex.: {"infinity":50}).
-- O código é NUMÉRICO (15 dígitos) para funcionar em qualquer modo de QR do Control iD (numérico ou alfanumérico).
-- Futuro (anotado): totem (CPF do sócio → desconto) e venda aberta junto com o day use no site.
-- Idempotente.
SET search_path TO whatsapp_hub, extensions, public;

ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS parking_price_cents integer CHECK (parking_price_cents IS NULL OR parking_price_cents BETWEEN 0 AND 100000);
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS parking_discounts jsonb NOT NULL DEFAULT '{"infinity": 50}';
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS parking_days_ahead integer NOT NULL DEFAULT 30 CHECK (parking_days_ahead BETWEEN 0 AND 365);
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS parking_gate_token_hash text;   -- segredo do leitor vai no caminho da URL; aqui só o SHA-256
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS parking_gate_action text NOT NULL DEFAULT 'sec_box' CHECK (parking_gate_action IN ('door', 'sec_box'));

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_parking_tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id       uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  visit_date      date NOT NULL,
  code            text NOT NULL UNIQUE CHECK (code ~ '^[1-9][0-9]{14}$'),
  price_cents     integer NOT NULL,
  discount_pct    numeric(5,2) NOT NULL DEFAULT 0,
  amount_cents    integer NOT NULL CHECK (amount_cents >= 0),
  status          text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando', 'pago', 'usado', 'cancelado', 'expirado')),
  asaas_payment_id text,
  pix_payload     text,
  invoice_url     text,
  paid_at         timestamptz,
  used_at         timestamptz,
  used_by         text,                -- 'leitor:<device_id>' ou 'equipe:<user>'
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_parking_tickets_member_idx ON whatsapp_hub.soc_parking_tickets (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS soc_parking_tickets_day_idx ON whatsapp_hub.soc_parking_tickets (org_id, visit_date);
ALTER TABLE whatsapp_hub.soc_parking_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS soc_parking_tickets_select ON whatsapp_hub.soc_parking_tickets;
CREATE POLICY soc_parking_tickets_select ON whatsapp_hub.soc_parking_tickets FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')));
REVOKE ALL ON whatsapp_hub.soc_parking_tickets FROM anon, authenticated;
GRANT SELECT ON whatsapp_hub.soc_parking_tickets TO authenticated;
GRANT ALL ON whatsapp_hub.soc_parking_tickets TO service_role;

-- pago (webhook do ASAAS, já conferido no ASAAS) — idempotente
CREATE OR REPLACE FUNCTION whatsapp_hub.park_ticket_paid(p_ticket uuid, p_value_cents bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE t soc_parking_tickets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM soc_parking_tickets WHERE id = p_ticket FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ticket não encontrado'); END IF;
  IF t.status <> 'aguardando' THEN RETURN jsonb_build_object('ok', true, 'already', t.status); END IF;
  IF p_value_cents IS NOT NULL AND p_value_cents < t.amount_cents THEN RETURN jsonb_build_object('ok', false, 'error', 'valor pago menor que o do ticket'); END IF;
  UPDATE soc_parking_tickets SET status = 'pago', paid_at = now() WHERE id = t.id;
  INSERT INTO soc_events (org_id, member_id, kind, meta) VALUES (t.org_id, t.member_id, 'observacao',
    jsonb_build_object('texto', 'Estacionamento pago para ' || to_char(t.visit_date, 'DD/MM/YYYY') || ' (R$ ' || to_char(t.amount_cents / 100.0, 'FM999990D00') || ').'));
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_ticket_paid(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_ticket_paid(uuid, bigint) TO service_role;

-- usar na portaria (leitor ou equipe): libera UMA vez, só no dia do ticket. Trava a linha: dois leitores ao mesmo tempo não passam.
CREATE OR REPLACE FUNCTION whatsapp_hub.park_ticket_use(p_org uuid, p_code text, p_by text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE t soc_parking_tickets%ROWTYPE; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date; v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
        m soc_members%ROWTYPE;
BEGIN
  SELECT * INTO t FROM soc_parking_tickets WHERE code = v_code AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'QR não encontrado'); END IF;
  SELECT * INTO m FROM soc_members WHERE id = t.member_id;
  IF t.status = 'usado' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'QR já usado às ' || to_char(t.used_at AT TIME ZONE 'America/Rio_Branco', 'HH24:MI'), 'nome', m.holder_name, 'titulo', m.titulo); END IF;
  IF t.status <> 'pago' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Estacionamento não pago', 'nome', m.holder_name, 'titulo', m.titulo); END IF;
  IF t.visit_date <> v_today THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Vale só em ' || to_char(t.visit_date, 'DD/MM/YYYY'), 'nome', m.holder_name, 'titulo', m.titulo); END IF;
  UPDATE soc_parking_tickets SET status = 'usado', used_at = now(), used_by = left(coalesce(p_by, '?'), 80) WHERE id = t.id;
  RETURN jsonb_build_object('ok', true, 'nome', m.holder_name, 'titulo', m.titulo, 'ticket', t.id);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_ticket_use(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_ticket_use(uuid, text, text) TO service_role;

-- equipe confere pelo CRM (leitor parado): mesma regra, registra quem
CREATE OR REPLACE FUNCTION whatsapp_hub.park_ticket_check(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para isso.'; END IF;
  RETURN park_ticket_use(current_org_id(), p_code, 'equipe:' || coalesce(auth.uid()::text, '?'));
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_ticket_check(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_ticket_check(text) TO authenticated;

-- Pix não pago até o fim do dia escolhido → expirado (a limpeza do portal roda 1x/dia)
CREATE OR REPLACE FUNCTION whatsapp_hub.park_ticket_expire() RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  WITH x AS (UPDATE soc_parking_tickets SET status = 'expirado'
              WHERE status IN ('aguardando', 'pago') AND visit_date < (now() AT TIME ZONE 'America/Rio_Branco')::date RETURNING 1)
  SELECT count(*)::int FROM x;
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.park_ticket_expire() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.park_ticket_expire() TO service_role;
DO $$
BEGIN
  BEGIN PERFORM cron.unschedule('park-ticket-expire'); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM cron.schedule('park-ticket-expire', '10 5 * * *', $c$SELECT whatsapp_hub.park_ticket_expire()$c$);
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_cron indisponível: %', SQLERRM;
END $$;

-- ---------------------------------------------------------- REAGENDAMENTO da visita (03/12/2026)
-- O associado troca a data da visita marcada. Taxa no CRM (site_settings.visit_reschedule_fee_cents; vazio/0 = grátis).
-- Com taxa: Pix do ASAAS ('resch:<visita>'); a nova data só vale quando o Pix cai (visit_reschedule_apply).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS visit_reschedule_fee_cents integer CHECK (visit_reschedule_fee_cents IS NULL OR visit_reschedule_fee_cents BETWEEN 0 AND 100000);
ALTER TABLE soc_visits ADD COLUMN IF NOT EXISTS reschedule_to date;
ALTER TABLE soc_visits ADD COLUMN IF NOT EXISTS reschedule_fee_cents integer;
ALTER TABLE soc_visits ADD COLUMN IF NOT EXISTS reschedule_payment_id text;
ALTER TABLE soc_visits ADD COLUMN IF NOT EXISTS reschedule_pix text;
ALTER TABLE soc_visits ADD COLUMN IF NOT EXISTS rescheduled_from date;
ALTER TABLE soc_visits ADD COLUMN IF NOT EXISTS reschedule_count integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION whatsapp_hub.visit_reschedule_apply(p_visit uuid, p_value_cents bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v soc_visits%ROWTYPE;
BEGIN
  SELECT * INTO v FROM soc_visits WHERE id = p_visit FOR UPDATE;
  IF NOT FOUND OR v.reschedule_to IS NULL THEN RETURN jsonb_build_object('ok', true, 'ignored', 'sem reagendamento pendente'); END IF;
  IF p_value_cents IS NOT NULL AND v.reschedule_fee_cents IS NOT NULL AND p_value_cents < v.reschedule_fee_cents THEN
    RETURN jsonb_build_object('ok', false, 'error', 'valor pago menor que a taxa');
  END IF;
  UPDATE soc_visits SET rescheduled_from = visit_date, visit_date = v.reschedule_to, status = 'agendada', reschedule_count = reschedule_count + 1,
         reschedule_to = NULL, reschedule_pix = NULL, updated_at = now() WHERE id = v.id;
  INSERT INTO soc_events (org_id, member_id, kind, meta) VALUES (v.org_id, v.member_id, 'observacao', jsonb_build_object('texto',
    'Visita reagendada de ' || to_char(v.visit_date, 'DD/MM/YYYY') || ' para ' || to_char(v.reschedule_to, 'DD/MM/YYYY')
    || CASE WHEN coalesce(v.reschedule_fee_cents, 0) > 0 THEN ' (taxa paga: R$ ' || to_char(v.reschedule_fee_cents / 100.0, 'FM999990D00') || ')' ELSE ' (sem taxa)' END || '.'));
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.visit_reschedule_apply(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.visit_reschedule_apply(uuid, bigint) TO service_role;

NOTIFY pgrst, 'reload schema';
SELECT 'estacionamento pago' AS situacao;
