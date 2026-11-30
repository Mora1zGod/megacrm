-- Sócios: cobrança das parcelas pelo ASAAS (Pix ou boleto) com baixa automática (30/11/2026).
-- soc_charges: 1 cobrança por envio (no máximo 1 em aberto por parcela). Só a Edge Function soc-cobranca (service role) grava;
-- a tela só lê (socios.view). O webhook fin-asaas-webhook (externalReference 'soc:<cobrança>') chama soc_charge_paid /
-- soc_charge_refunded: pagou → parcela 'paga' com a data do pagamento; estorno → parcela volta a 'aberta'. Tudo fica no histórico do sócio.
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS asaas_customer_id text;   -- cliente no ASAAS (só o servidor usa)

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_charges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id        uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  installment_id   uuid NOT NULL REFERENCES whatsapp_hub.soc_installments(id) ON DELETE CASCADE,
  provider         text NOT NULL DEFAULT 'asaas' CHECK (provider = 'asaas'),
  provider_id      text,
  billing_type     text NOT NULL CHECK (billing_type IN ('PIX', 'BOLETO')),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'paid', 'canceled', 'failed', 'refunded', 'expired')),
  value_cents      bigint NOT NULL CHECK (value_cents > 0),
  due_date         date NOT NULL,
  invoice_url      text,
  bank_slip_url    text,
  pix_payload      text,
  paid_at          date,
  paid_value_cents bigint,
  error_message    text,
  last_event       text,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS soc_charges_one_open ON whatsapp_hub.soc_charges (installment_id) WHERE status IN ('pending', 'open');
CREATE UNIQUE INDEX IF NOT EXISTS soc_charges_provider_idx ON whatsapp_hub.soc_charges (provider, provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS soc_charges_member_idx ON whatsapp_hub.soc_charges (member_id, created_at DESC);

CREATE OR REPLACE FUNCTION whatsapp_hub._soc_charges_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS soc_charges_touch ON whatsapp_hub.soc_charges;
CREATE TRIGGER soc_charges_touch BEFORE UPDATE ON whatsapp_hub.soc_charges FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_charges_touch();

ALTER TABLE whatsapp_hub.soc_charges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS soc_charges_sel ON whatsapp_hub.soc_charges;
CREATE POLICY soc_charges_sel ON whatsapp_hub.soc_charges FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')));
REVOKE ALL ON whatsapp_hub.soc_charges FROM anon, authenticated;
GRANT SELECT ON whatsapp_hub.soc_charges TO authenticated;
GRANT ALL ON whatsapp_hub.soc_charges TO service_role;

-- pagamento confirmado (só o webhook, service role). Idempotente: pagar de novo não faz nada.
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_charge_paid(p_charge uuid, p_paid_date date, p_value_cents bigint, p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE c soc_charges%ROWTYPE; i soc_installments%ROWTYPE; v_day date := coalesce(p_paid_date, (now() AT TIME ZONE 'America/Rio_Branco')::date);
BEGIN
  SELECT * INTO c FROM soc_charges WHERE id = p_charge FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cobrança não encontrada.'; END IF;
  IF c.status = 'paid' THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;
  PERFORM set_config('whatsapp_hub.soc_reason', 'Pago pelo ASAAS (' || c.billing_type || ')', true);
  UPDATE soc_charges SET status = 'paid', paid_at = v_day, paid_value_cents = p_value_cents, last_event = p_event, error_message = NULL WHERE id = c.id;
  SELECT * INTO i FROM soc_installments WHERE id = c.installment_id FOR UPDATE;
  IF i.status = 'aberta' THEN
    UPDATE soc_installments SET status = 'paga', paid_at = v_day WHERE id = i.id;
  ELSE
    UPDATE soc_charges SET error_message = 'Pago no ASAAS, mas a parcela estava ' || i.status || ' no CRM — confira.' WHERE id = c.id;
  END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor)
  VALUES (c.org_id, c.member_id, 'cobranca_paga', jsonb_build_object('parcela', i.number, 'forma', c.billing_type, 'valor', p_value_cents, 'data', v_day), NULL);
  RETURN jsonb_build_object('ok', true);
END $$;

-- estorno (só o webhook): a parcela volta a "aberta"
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_charge_refunded(p_charge uuid, p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE c soc_charges%ROWTYPE; i soc_installments%ROWTYPE;
BEGIN
  SELECT * INTO c FROM soc_charges WHERE id = p_charge FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cobrança não encontrada.'; END IF;
  IF c.status = 'refunded' THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;
  PERFORM set_config('whatsapp_hub.soc_reason', 'Estornado no ASAAS', true);
  UPDATE soc_charges SET status = 'refunded', last_event = p_event WHERE id = c.id;
  SELECT * INTO i FROM soc_installments WHERE id = c.installment_id FOR UPDATE;
  IF c.status = 'paid' AND i.status = 'paga' THEN UPDATE soc_installments SET status = 'aberta' WHERE id = i.id; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor)
  VALUES (c.org_id, c.member_id, 'cobranca_estornada', jsonb_build_object('parcela', i.number, 'forma', c.billing_type, 'valor', c.value_cents), NULL);
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_charge_paid(uuid, date, bigint, text), whatsapp_hub.soc_charge_refunded(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_charge_paid(uuid, date, bigint, text), whatsapp_hub.soc_charge_refunded(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
