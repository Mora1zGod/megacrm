-- Sócios: campos que o Pocket tem e o CRM não tinha (30/11/2026).
-- Telefone fixo (o celular continua em holder_phone), nº do processo, dia de pagamento,
-- frequência e valor da manutenção (titular + dependentes, como no Pocket) e forma de pagamento combinada.
-- O nº do passaporte do CRM continua sendo `titulo`; o "Título" interno do Pocket vai em external_ref = 'pocket:<nº>'.
-- Só acrescenta colunas (nullable). Nada é apagado.
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS holder_phone2 text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS process_number text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS payment_day smallint;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS maintenance_frequency text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS maintenance_cents bigint;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS payment_method_note text;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('soc_members_phone2_chk', 'holder_phone2 IS NULL OR holder_phone2 ~ ''^[0-9]{10,13}$'''),
    ('soc_members_process_chk', 'process_number IS NULL OR length(btrim(process_number)) BETWEEN 1 AND 60'),
    ('soc_members_payday_chk', 'payment_day IS NULL OR payment_day BETWEEN 1 AND 31'),
    ('soc_members_maintfreq_chk', 'maintenance_frequency IS NULL OR maintenance_frequency IN (''mensal'', ''anual'', ''vitalicia'')'),
    ('soc_members_maintval_chk', 'maintenance_cents IS NULL OR maintenance_cents >= 0'),
    ('soc_members_paynote_chk', 'payment_method_note IS NULL OR length(payment_method_note) <= 500')
  ) AS t(name, expr) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.name) THEN
      EXECUTE format('ALTER TABLE whatsapp_hub.soc_members ADD CONSTRAINT %I CHECK (%s)', c.name, c.expr);
    END IF;
  END LOOP;
END $$;

-- CPF continua protegido: o SELECT de authenticated é por coluna, então as novas entram na lista.
GRANT SELECT (holder_phone2, process_number, payment_day, maintenance_frequency, maintenance_cents, payment_method_note)
  ON whatsapp_hub.soc_members TO authenticated;

CREATE INDEX IF NOT EXISTS soc_members_external_ref_idx ON whatsapp_hub.soc_members (org_id, external_ref) WHERE external_ref IS NOT NULL;

NOTIFY pgrst, 'reload schema';
