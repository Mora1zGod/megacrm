-- ============================================================================
-- SITE — vitrine e venda de passaportes (30/11/2026)
-- ----------------------------------------------------------------------------
-- site_settings  : 1 linha por org — site ligado, apelido público (slug), WhatsApp de vendas, textos, atrações e dúvidas.
-- site_orders    : pedido feito no site. Só a Edge Function site-public (service role) cria/atualiza; a equipe só lê
--                  (Parque → Site) e pode cancelar pedido aguardando pagamento.
-- Pagamento: Pix pelo ASAAS (a mesma conta do Financeiro). O aviso de pago chega no fin-asaas-webhook
--   (externalReference = 'site:<pedido>') → site_order_paid(): marca pago (idempotente), cria/acha o sócio
--   (contrato "aguardando documentos", cadastro "pendente de análise", origem 'site'), dependentes e a parcela paga.
--   Nunca vira "vigente" sozinho. Cartão (Getnet) entra depois, com credenciais e documentação.
-- O que o site mostra vem de soc_public_plans(org): plano ativo + canal "site" + preço vigente.
-- Idempotente.
-- ============================================================================
SET search_path TO whatsapp_hub, extensions, public;

-- origem/fonte "site" nos sócios e parcelas
ALTER TABLE whatsapp_hub.soc_members DROP CONSTRAINT IF EXISTS soc_members_origin_chk;
ALTER TABLE whatsapp_hub.soc_members ADD CONSTRAINT soc_members_origin_chk CHECK (origin IN ('crm', 'recadastro', 'importacao', 'pocket', 'site'));
ALTER TABLE whatsapp_hub.soc_installments DROP CONSTRAINT IF EXISTS soc_installments_kind_chk;
ALTER TABLE whatsapp_hub.soc_installments ADD CONSTRAINT soc_installments_kind_chk CHECK (kind IN ('aquisicao') AND source IN ('crm', 'importacao', 'pocket', 'site'));

CREATE TABLE IF NOT EXISTS whatsapp_hub.site_settings (
  org_id        uuid PRIMARY KEY REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  enabled       boolean NOT NULL DEFAULT false,
  public_slug   text UNIQUE CHECK (public_slug ~ '^[a-z0-9-]{2,40}$'),
  sales_whatsapp text CHECK (sales_whatsapp IS NULL OR sales_whatsapp ~ '^[0-9]{10,13}$'),
  sales_email   text CHECK (sales_email IS NULL OR length(sales_email) <= 254),
  address       text CHECK (address IS NULL OR length(address) <= 300),
  hero_title    text CHECK (hero_title IS NULL OR length(hero_title) <= 120),
  hero_subtitle text CHECK (hero_subtitle IS NULL OR length(hero_subtitle) <= 300),
  about         text CHECK (about IS NULL OR length(about) <= 3000),
  notice        text CHECK (notice IS NULL OR length(notice) <= 300),
  attractions   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attractions) = 'array'),
  faq           jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(faq) = 'array'),
  pix_enabled   boolean NOT NULL DEFAULT true,
  hero_images   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hero_images) = 'array'),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid
);

CREATE TABLE IF NOT EXISTS whatsapp_hub.site_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  code            text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{8}$'),
  status          text NOT NULL DEFAULT 'aguardando_pagamento' CHECK (status IN ('aguardando_pagamento', 'pago', 'cancelado', 'expirado', 'falhou')),
  plan_id         uuid NOT NULL REFERENCES whatsapp_hub.soc_plans(id),
  price_id        uuid NOT NULL REFERENCES whatsapp_hub.soc_plan_prices(id),
  plan_name       text NOT NULL,
  people          smallint NOT NULL CHECK (people BETWEEN 1 AND 50),
  amount_cents    bigint NOT NULL CHECK (amount_cents > 0),
  holder_name     text NOT NULL,
  holder_cpf      text NOT NULL CHECK (holder_cpf ~ '^[0-9]{11}$'),
  holder_email    text NOT NULL,
  holder_phone    text NOT NULL CHECK (holder_phone ~ '^[0-9]{10,11}$'),
  holder_birth    date,
  dependents      jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(dependents) = 'array'),
  terms_version   text,
  terms_accepted_at timestamptz NOT NULL,
  payment_method  text NOT NULL DEFAULT 'pix' CHECK (payment_method IN ('pix')),
  asaas_customer_id text,
  asaas_payment_id  text,
  pix_payload     text,
  pix_image       text,
  invoice_url     text,
  due_date        date,
  paid_at         timestamptz,
  paid_cents      bigint,
  member_id       uuid REFERENCES whatsapp_hub.soc_members(id),
  error_message   text,
  last_event      text,
  ip              text,
  user_agent      text,
  canceled_by     uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_orders_org_idx ON whatsapp_hub.site_orders (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS site_orders_ip_idx ON whatsapp_hub.site_orders (ip, created_at);
CREATE INDEX IF NOT EXISTS site_orders_cpf_idx ON whatsapp_hub.site_orders (holder_cpf, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS site_orders_asaas_uq ON whatsapp_hub.site_orders (asaas_payment_id) WHERE asaas_payment_id IS NOT NULL;

ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS hero_images jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS social jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_cep text;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_city text;
ALTER TABLE whatsapp_hub.site_orders ADD COLUMN IF NOT EXISTS holder_uf text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_orders_addr_chk') THEN
    ALTER TABLE whatsapp_hub.site_orders ADD CONSTRAINT site_orders_addr_chk CHECK ((holder_cep IS NULL OR holder_cep ~ '^[0-9]{8}$')
      AND (holder_uf IS NULL OR holder_uf ~ '^[A-Z]{2}$') AND coalesce(length(holder_city), 0) <= 80);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_settings_social_chk') THEN
    ALTER TABLE whatsapp_hub.site_settings ADD CONSTRAINT site_settings_social_chk CHECK (jsonb_typeof(social) = 'object');
  END IF;
END $$;

-- fotos do site (capa e atrações): bucket PÚBLICO (o site é público); a equipe com site.manage sobe em <org>/…
-- Sem policy de UPDATE/DELETE: trocar foto = subir outra e apontar para ela (a antiga fica guardada).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('whatsapp-hub-site', 'whatsapp-hub-site', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
DROP POLICY IF EXISTS site_files_upload ON storage.objects;
CREATE POLICY site_files_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'whatsapp-hub-site'
    AND (storage.foldername(name))[1] = (SELECT whatsapp_hub.current_org_id())::text
    AND (SELECT whatsapp_hub.current_org_active())
    AND (SELECT whatsapp_hub.has_perm('site.manage')));

-- equipe: só pode cancelar pedido que ainda não foi pago
CREATE OR REPLACE FUNCTION whatsapp_hub._site_order_bu()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    IF (to_jsonb(NEW) - 'status' - 'updated_at' - 'canceled_by') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at' - 'canceled_by')
       OR NEW.status <> 'cancelado' OR OLD.status <> 'aguardando_pagamento' THEN
      RAISE EXCEPTION 'Pela tela só dá para cancelar pedido que ainda aguarda pagamento.';
    END IF;
    NEW.canceled_by := auth.uid();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS site_order_bu ON whatsapp_hub.site_orders;
CREATE TRIGGER site_order_bu BEFORE UPDATE ON whatsapp_hub.site_orders FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._site_order_bu();

CREATE OR REPLACE FUNCTION whatsapp_hub._site_settings_bu()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  NEW.updated_at := now(); NEW.updated_by := auth.uid();
  IF TG_OP = 'UPDATE' THEN NEW.org_id := OLD.org_id; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS site_settings_bu ON whatsapp_hub.site_settings;
CREATE TRIGGER site_settings_bu BEFORE INSERT OR UPDATE ON whatsapp_hub.site_settings FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._site_settings_bu();

-- permissões
INSERT INTO whatsapp_hub.permissions (key, module, action, label, sort) VALUES
  ('site.view',   'site', 'view',   'Ver pedidos do site', 1760),
  ('site.manage', 'site', 'manage', 'Configurar o site e cancelar pedidos', 1761)
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module, action = EXCLUDED.action, sort = EXCLUDED.sort;
INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT DISTINCT rp.role_id, k FROM whatsapp_hub.role_permissions rp, unnest(ARRAY['site.view', 'site.manage']) k
 WHERE rp.permission_key = 'socios.manage'
ON CONFLICT DO NOTHING;

ALTER TABLE whatsapp_hub.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.site_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_settings_sel ON whatsapp_hub.site_settings;
CREATE POLICY site_settings_sel ON whatsapp_hub.site_settings FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('site.view')));
DROP POLICY IF EXISTS site_settings_ins ON whatsapp_hub.site_settings;
CREATE POLICY site_settings_ins ON whatsapp_hub.site_settings FOR INSERT TO authenticated
  WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('site.manage')));
DROP POLICY IF EXISTS site_settings_upd ON whatsapp_hub.site_settings;
CREATE POLICY site_settings_upd ON whatsapp_hub.site_settings FOR UPDATE TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('site.manage')))
  WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()));
DROP POLICY IF EXISTS site_orders_sel ON whatsapp_hub.site_orders;
CREATE POLICY site_orders_sel ON whatsapp_hub.site_orders FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('site.view')));
DROP POLICY IF EXISTS site_orders_upd ON whatsapp_hub.site_orders;
CREATE POLICY site_orders_upd ON whatsapp_hub.site_orders FOR UPDATE TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('site.manage')))
  WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()));
REVOKE ALL ON whatsapp_hub.site_settings, whatsapp_hub.site_orders FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON whatsapp_hub.site_settings TO authenticated;
GRANT SELECT, UPDATE ON whatsapp_hub.site_orders TO authenticated;
GRANT ALL ON whatsapp_hub.site_settings, whatsapp_hub.site_orders TO service_role;

-- pago → sócio (idempotente; só service role). O pagamento SEMPRE fica registrado: se não der para criar o sócio
-- (ex.: plano saiu de venda no meio do caminho), o pedido fica "pago" com o aviso em error_message para a equipe resolver.
-- Dependente que não passa nas regras do plano (limite de pagantes etc.) não entra — vai para o histórico do sócio.
CREATE OR REPLACE FUNCTION whatsapp_hub.site_order_paid(p_order uuid, p_paid_date date, p_value_cents bigint, p_event text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE o site_orders%ROWTYPE; v_member uuid; v_plan soc_plans%ROWTYPE; v_price soc_plan_prices%ROWTYPE; d jsonb;
        v_created boolean := false; v_day date; v_skipped text[] := '{}'; v_err text;
BEGIN
  SELECT * INTO o FROM site_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
  IF o.status = 'pago' THEN RETURN jsonb_build_object('member_id', o.member_id, 'already', true); END IF;
  v_day := coalesce(p_paid_date, (now() AT TIME ZONE 'America/Rio_Branco')::date);
  UPDATE site_orders SET status = 'pago', paid_at = now(), paid_cents = coalesce(p_value_cents, amount_cents), last_event = p_event,
         error_message = NULL WHERE id = o.id;
  SELECT * INTO v_plan FROM soc_plans WHERE id = o.plan_id;
  SELECT * INTO v_price FROM soc_plan_prices WHERE id = o.price_id;
  BEGIN
    PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
    PERFORM set_config('whatsapp_hub.soc_reason', 'Compra no site, pedido ' || o.code, true);
    SELECT id INTO v_member FROM soc_members WHERE org_id = o.org_id AND holder_cpf = o.holder_cpf;
    IF v_member IS NULL THEN
      INSERT INTO soc_members (org_id, plan_id, price_id, acquisition_cents, contract_lote, people_count, contract_status, registration_status, origin,
                               external_ref, holder_name, holder_cpf, holder_birth, holder_phone, holder_email, contract_date, contract_version,
                               cedente_name, cedente_cnpj, start_milestone, address_cep, address_city, address_uf)
      VALUES (o.org_id, o.plan_id, o.price_id, coalesce(p_value_cents, o.amount_cents), v_price.lote, o.people, 'aguardando_documentos',
              'pendente_analise', 'site', 'site:' || o.code, o.holder_name, o.holder_cpf, o.holder_birth, o.holder_phone, o.holder_email,
              v_day, coalesce(o.terms_version, v_plan.contract_version), v_plan.cedente_name, v_plan.cedente_cnpj, coalesce(v_plan.start_milestone, 'a_validar'),
              o.holder_cep, o.holder_city, o.holder_uf)
      RETURNING id INTO v_member;
      v_created := true;
      FOR d IN SELECT * FROM jsonb_array_elements(o.dependents) LOOP
        BEGIN
          INSERT INTO soc_dependents (org_id, member_id, name, cpf, birth_date, relationship)
          VALUES (o.org_id, v_member, left(btrim(d->>'name'), 120), nullif(d->>'cpf', ''), nullif(d->>'birth_date', '')::date,
                  CASE WHEN d->>'relationship' IN ('pai', 'mae', 'sogro', 'sogra', 'conjuge', 'filho', 'outro') THEN d->>'relationship' ELSE 'outro' END);
        EXCEPTION WHEN others THEN
          v_skipped := v_skipped || (coalesce(d->>'name', '?') || ' (' || SQLERRM || ')');
        END;
      END LOOP;
    END IF;
    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)
    VALUES (o.org_id, v_member, coalesce((SELECT max(number) FROM soc_installments WHERE member_id = v_member), 0) + 1,
            v_day, coalesce(p_value_cents, o.amount_cents), 'paga', v_day, 'site');
    INSERT INTO soc_events (org_id, member_id, kind, meta) VALUES (o.org_id, v_member, 'observacao',
      jsonb_build_object('texto', 'Pagamento confirmado (Pix) — pedido do site ' || o.code || ', ' || o.plan_name || ', ' || o.people || ' pessoa(s)'
        || CASE WHEN v_created THEN '' ELSE '. Já era sócio: confira se é compra nova ou repetida.' END
        || CASE WHEN cardinality(v_skipped) > 0 THEN '. Dependentes NÃO incluídos: ' || array_to_string(v_skipped, '; ') ELSE '' END));
    UPDATE site_orders SET member_id = v_member WHERE id = o.id;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    UPDATE site_orders SET error_message = left('Pago, mas o sócio não foi criado: ' || v_err, 500) WHERE id = o.id;
    v_member := NULL;
  END;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
  RETURN jsonb_build_object('member_id', v_member, 'created', v_created, 'error', v_err);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.site_order_paid(uuid, date, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.site_order_paid(uuid, date, bigint, text) TO service_role;

-- vitrine também traz a idade de isenção / limite (já trazia) — nada a mudar aqui; o site usa soc_public_plans(org).

NOTIFY pgrst, 'reload schema';
SELECT 'site instalado' AS situacao, (SELECT count(*) FROM whatsapp_hub.site_orders) AS pedidos;
