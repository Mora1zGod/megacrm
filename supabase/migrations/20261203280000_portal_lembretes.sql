-- Aviso de vencimento das parcelas do sócio (03/12/2026, pedido do Gabriel: "o cliente tem que ser avisado da data de vencimento").
-- A função portal-lembretes roda 1x por dia (08:20 no Acre) e avisa: 3 dias antes e no dia do vencimento, por WhatsApp oficial
-- (modelo de UTILIDADE da Meta, criado pela tela Portal do associado) ou, sem o modelo aprovado, por e-mail.
-- Liga/desliga em Portal do associado > Configurações (vem DESLIGADO: os sócios antigos ainda pagam pelo sistema antigo).
-- A baixa da parcela continua automática pelo aviso do ASAAS (fin-asaas-webhook → soc_charge_paid).
-- soc_reminders guarda cada aviso (1 por parcela e tipo) para nunca mandar duas vezes. Idempotente.
SET search_path TO whatsapp_hub, extensions, public;

ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS portal_reminders_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS portal_reminder_template text NOT NULL DEFAULT 'amai_lembrete_parcela';

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_reminders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id      uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  installment_id uuid NOT NULL REFERENCES whatsapp_hub.soc_installments(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('d3', 'd0')),
  channel        text CHECK (channel IN ('whatsapp', 'email', 'falhou')),
  error          text,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (installment_id, kind)
);
CREATE INDEX IF NOT EXISTS soc_reminders_member_idx ON whatsapp_hub.soc_reminders (member_id, sent_at DESC);
ALTER TABLE whatsapp_hub.soc_reminders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS soc_reminders_select ON whatsapp_hub.soc_reminders;
CREATE POLICY soc_reminders_select ON whatsapp_hub.soc_reminders FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')));
REVOKE ALL ON whatsapp_hub.soc_reminders FROM anon;
GRANT SELECT ON whatsapp_hub.soc_reminders TO authenticated;
GRANT ALL ON whatsapp_hub.soc_reminders TO service_role;

DO $$
BEGIN
  BEGIN PERFORM cron.unschedule('portal-lembretes-daily'); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM cron.schedule('portal-lembretes-daily', '20 13 * * *', $c$SELECT whatsapp_hub._cron_invoke_edge('portal-lembretes')$c$);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron indisponível — aviso de vencimento não agendado: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
SELECT 'aviso de vencimento' AS situacao;
