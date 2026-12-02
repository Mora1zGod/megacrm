-- ============================================================================
-- 03/12/2026 — SITE: cartão de crédito pela GETNET (Web Checkout) + desconto no Pix
-- ----------------------------------------------------------------------------
-- Pix continua pelo ASAAS. Cartão: o site cria um "payment intent" na Getnet e abre a tela de pagamento DA GETNET
-- — número do cartão nunca passa pelo nosso servidor. O aviso de pago chega na Edge Function getnet-webhook
-- (Basic auth), que CONFERE na Getnet (GET do intent) antes de chamar site_order_paid().
--   site_settings.card_enabled          liga o cartão no site (precisa das credenciais em Configurações → Getnet)
--   site_settings.card_max_installments só o que o site MOSTRA ("até 12x"); quem manda nas parcelas é a configuração da Getnet
--   site_settings.pix_discount_pct      desconto do Pix sobre o preço da tabela (0 = sem desconto)
--   site_settings.company_doc           CNPJ / razão social no rodapé do site
--   site_orders.list_cents              preço da tabela (antes do desconto do Pix); amount_cents = o que foi cobrado
--   site_orders.getnet_intents          todos os payment_intent_id gerados para o pedido (o último vale; um antigo pago também baixa)
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'site cartão: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS card_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS card_max_installments smallint NOT NULL DEFAULT 12;
ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS pix_discount_pct numeric(4,2) NOT NULL DEFAULT 0;
ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS company_doc text;

ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS list_cents bigint;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS getnet_intents text[] NOT NULL DEFAULT '{}';
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS getnet_payment_id text;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS card_installments smallint;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS getnet_redirect_url text;    -- tela de pagamento da Getnet (vale 1 h)
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS getnet_intent_at timestamptz;
-- endereço completo: a Getnet exige rua e número no cartão (antifraude)
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_street text;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_number text;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_district text;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_complement text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_settings_card_chk') THEN
    ALTER TABLE whatsapp_hub.site_settings ADD CONSTRAINT site_settings_card_chk CHECK (card_max_installments BETWEEN 1 AND 12
      AND pix_discount_pct >= 0 AND pix_discount_pct <= 30 AND coalesce(length(company_doc), 0) <= 200);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_orders_card_chk') THEN
    ALTER TABLE whatsapp_hub.site_orders ADD CONSTRAINT site_orders_card_chk CHECK ((list_cents IS NULL OR list_cents >= amount_cents)
      AND (card_installments IS NULL OR card_installments BETWEEN 1 AND 24) AND cardinality(getnet_intents) <= 20
      AND coalesce(length(holder_street), 0) <= 60 AND coalesce(length(holder_number), 0) <= 10
      AND coalesce(length(holder_district), 0) <= 40 AND coalesce(length(holder_complement), 0) <= 60
      AND coalesce(length(getnet_redirect_url), 0) <= 2000);
  END IF;
END $$;

ALTER TABLE whatsapp_hub.site_orders DROP CONSTRAINT IF EXISTS site_orders_payment_method_check;
ALTER TABLE whatsapp_hub.site_orders DROP CONSTRAINT IF EXISTS site_orders_method_chk;
ALTER TABLE whatsapp_hub.site_orders ADD CONSTRAINT site_orders_method_chk CHECK (payment_method IN ('pix', 'card'));

CREATE INDEX IF NOT EXISTS site_orders_getnet_idx ON whatsapp_hub.site_orders USING gin (getnet_intents);

-- histórico do sócio diz por onde pagou
SELECT pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  $o$'Pagamento confirmado (Pix) — pedido do site '$o$,
  $n$'Pagamento confirmado (' || CASE WHEN o.payment_method = 'card' THEN 'cartão, Getnet' ELSE 'Pix' END || ') — pedido do site '$n$);

-- sócio criado pelo site recebe rua/número/bairro quando o pedido tiver (cartão pede)
SELECT pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  $o$cedente_name, cedente_cnpj, start_milestone, address_cep, address_city, address_uf)$o$,
  $n$cedente_name, cedente_cnpj, start_milestone, address_cep, address_city, address_uf, address_street, address_number, address_district)$n$);
SELECT pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  $o$              o.holder_cep, o.holder_city, o.holder_uf)$o$,
  $n$              o.holder_cep, o.holder_city, o.holder_uf, o.holder_street, o.holder_number, o.holder_district)$n$);

NOTIFY pgrst, 'reload schema';
SELECT 'site cartão instalado' AS situacao,
       (SELECT count(*) FROM whatsapp_hub.site_orders) AS pedidos,
       (SELECT count(*) FROM whatsapp_hub.site_settings WHERE card_enabled) AS sites_com_cartao;
