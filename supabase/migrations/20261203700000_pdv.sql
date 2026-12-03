-- ============================================================================
-- PDV do parque (03/12/2026): Bilheteria, Quiosques e Estacionamento — rota /pdv.
-- ----------------------------------------------------------------------------
-- * Pontos de venda (pdv_points: bilheteria | quiosque | estacionamento) e produtos (pdv_products: produto | day_use | estacionamento |
--   recarga), cada produto diz em que tipo de ponto é vendido. Preço SEMPRE do banco (a tela não manda preço, só a recarga manda o valor).
-- * Caixa (pdv_sessions): abrir com fundo de troco → vender → sangria/suprimento (pdv_cash_moves) → fechar contando o dinheiro
--   (esperado = fundo + dinheiro recebido − troco + suprimentos − sangrias; diferença gravada). 1 caixa aberto por ponto.
-- * Venda (pdv_sales + itens + pagamentos) só por pdv_sale_create: confere caixa aberto, ponto x produto, soma dos pagamentos = total,
--   troco só no dinheiro, saldo do cartão do parque, lotação do Day Use. Formas: dinheiro, Pix (conferido pelo caixa), maquininha
--   débito/crédito (POS avulso), cartão do parque (saldo RFID) e TEF débito/crédito (agente local com pinpad — ver docs/TEF-agente.md).
-- * Cartão do parque (pdv_cards): código de 10 caracteres lido pelo leitor RFID (teclado). Carga/recarga = produto 'recarga';
--   consumo = forma de pagamento 'cartao_parque'. Extrato em pdv_card_moves (saldo nunca negativo; só muda por função).
-- * Ingressos com QR (pdv_tickets): Day Use (vale no dia escolhido, catraca) e Estacionamento (vale no dia, leitor do estacionamento).
--   Código de 15 números; a catraca recebe o QR pelo usuário fixo 2 "DAY USE" e o estacionamento pelo usuário 1 "ESTACIONAMENTO"
--   (pdv_gate_reconcile, chamado pelo controlid-push). Passou → pdv_ticket_use → 'usado' e o QR sai de todos os aparelhos na hora.
-- * Cancelar venda (pdv.manage): só no caixa ainda aberto; ingressos não usados viram 'cancelado'; cartão: estorna consumo e,
--   se ainda houver saldo, a carga. TEF: o estorno no pinpad é feito no agente (o CRM só registra).
-- Permissões: pdv.view (relatórios), pdv.sell (operar caixa), pdv.manage (cadastros, cancelar, ajustar cartão).
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub, extensions, public;

-- ------------------------------------------------------------------ permissões
INSERT INTO whatsapp_hub.permissions (key, module, action, label, sort) VALUES
  ('pdv.view',   'pdv', 'view',   'Ver vendas e caixas do PDV', 1780),
  ('pdv.sell',   'pdv', 'sell',   'Operar caixa do PDV (abrir, vender, fechar)', 1781),
  ('pdv.manage', 'pdv', 'manage', 'Configurar PDV, cancelar vendas e ajustar cartões', 1782)
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module, action = EXCLUDED.action, sort = EXCLUDED.sort;
INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT DISTINCT rp.role_id, k FROM whatsapp_hub.role_permissions rp, unnest(ARRAY['pdv.view', 'pdv.sell', 'pdv.manage']) k
 WHERE rp.permission_key = 'socios.manage'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_require(p_perm text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id();
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT has_perm(p_perm) THEN
    RAISE EXCEPTION 'Sem permissão (%).', p_perm;
  END IF;
  RETURN v_org;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_require(text) FROM PUBLIC, anon;

-- ------------------------------------------------------------------ tabelas
CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_settings (
  org_id               uuid PRIMARY KEY REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  dayuse_daily_capacity integer CHECK (dayuse_daily_capacity IS NULL OR dayuse_daily_capacity > 0),
  dayuse_days_ahead    integer NOT NULL DEFAULT 60 CHECK (dayuse_days_ahead BETWEEN 0 AND 365),
  tef_enabled          boolean NOT NULL DEFAULT false,
  tef_agent_url        text NOT NULL DEFAULT 'http://127.0.0.1:7171' CHECK (tef_agent_url ~ '^http://(127\.0\.0\.1|localhost)(:[0-9]{2,5})?$'),
  receipt_footer       text CHECK (receipt_footer IS NULL OR length(receipt_footer) <= 300),
  last_sale_number     bigint NOT NULL DEFAULT 0,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_points (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL DEFAULT whatsapp_hub.current_org_id() REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 60),
  kind        text NOT NULL CHECK (kind IN ('bilheteria', 'quiosque', 'estacionamento')),
  is_active   boolean NOT NULL DEFAULT true,
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_products (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL DEFAULT whatsapp_hub.current_org_id() REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  kind        text NOT NULL DEFAULT 'produto' CHECK (kind IN ('produto', 'day_use', 'estacionamento', 'recarga')),
  category    text CHECK (category IS NULL OR length(category) <= 40),
  price_cents bigint NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  point_kinds text[] NOT NULL DEFAULT ARRAY['bilheteria'] CHECK (point_kinds <@ ARRAY['bilheteria', 'quiosque', 'estacionamento']),
  is_active   boolean NOT NULL DEFAULT true,
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'recarga' OR NOT is_active OR price_cents > 0)
);
CREATE INDEX IF NOT EXISTS pdv_products_org_idx ON whatsapp_hub.pdv_products (org_id, is_active, position);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  point_id       uuid NOT NULL REFERENCES whatsapp_hub.pdv_points(id),
  status         text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'fechado')),
  opened_by      uuid NOT NULL,
  opened_at      timestamptz NOT NULL DEFAULT now(),
  opening_cents  bigint NOT NULL DEFAULT 0 CHECK (opening_cents >= 0),
  closed_by      uuid,
  closed_at      timestamptz,
  expected_cents bigint,
  counted_cents  bigint CHECK (counted_cents IS NULL OR counted_cents >= 0),
  summary        jsonb,
  notes          text CHECK (notes IS NULL OR length(notes) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS pdv_sessions_one_open ON whatsapp_hub.pdv_sessions (point_id) WHERE status = 'aberto';
CREATE INDEX IF NOT EXISTS pdv_sessions_org_idx ON whatsapp_hub.pdv_sessions (org_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_cash_moves (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  session_id   uuid NOT NULL REFERENCES whatsapp_hub.pdv_sessions(id),
  kind         text NOT NULL CHECK (kind IN ('sangria', 'suprimento')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  reason       text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 200),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_cards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  code         text NOT NULL CHECK (code ~ '^[A-Z0-9]{10}$'),
  holder_name  text CHECK (holder_name IS NULL OR length(holder_name) <= 80),
  holder_phone text CHECK (holder_phone IS NULL OR holder_phone ~ '^[0-9]{10,13}$'),
  balance_cents bigint NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  status       text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'bloqueado')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_sales (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  number         bigint NOT NULL,
  point_id       uuid NOT NULL REFERENCES whatsapp_hub.pdv_points(id),
  session_id     uuid NOT NULL REFERENCES whatsapp_hub.pdv_sessions(id),
  status         text NOT NULL DEFAULT 'concluida' CHECK (status IN ('concluida', 'cancelada')),
  subtotal_cents bigint NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents bigint NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents    bigint NOT NULL CHECK (total_cents >= 0),
  customer_name  text CHECK (customer_name IS NULL OR length(customer_name) <= 80),
  customer_doc   text CHECK (customer_doc IS NULL OR customer_doc ~ '^[0-9]{11}([0-9]{3})?$'),
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  canceled_by    uuid,
  canceled_at    timestamptz,
  cancel_reason  text,
  UNIQUE (org_id, number)
);
CREATE INDEX IF NOT EXISTS pdv_sales_session_idx ON whatsapp_hub.pdv_sales (session_id, created_at);
CREATE INDEX IF NOT EXISTS pdv_sales_org_idx ON whatsapp_hub.pdv_sales (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_sale_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  sale_id      uuid NOT NULL REFERENCES whatsapp_hub.pdv_sales(id) ON DELETE CASCADE,
  product_id   uuid REFERENCES whatsapp_hub.pdv_products(id),
  kind         text NOT NULL,
  description  text NOT NULL,
  qty          integer NOT NULL CHECK (qty BETWEEN 1 AND 999),
  unit_cents   bigint NOT NULL CHECK (unit_cents >= 0),
  total_cents  bigint NOT NULL CHECK (total_cents >= 0),
  visit_date   date,
  card_id      uuid REFERENCES whatsapp_hub.pdv_cards(id)
);
CREATE INDEX IF NOT EXISTS pdv_sale_items_sale_idx ON whatsapp_hub.pdv_sale_items (sale_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  sale_id        uuid NOT NULL REFERENCES whatsapp_hub.pdv_sales(id) ON DELETE CASCADE,
  method         text NOT NULL CHECK (method IN ('dinheiro', 'pix', 'maquininha_debito', 'maquininha_credito', 'cartao_parque', 'tef_debito', 'tef_credito')),
  amount_cents   bigint NOT NULL CHECK (amount_cents > 0),
  received_cents bigint,
  change_cents   bigint NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  card_id        uuid REFERENCES whatsapp_hub.pdv_cards(id),
  tef_nsu        text CHECK (tef_nsu IS NULL OR length(tef_nsu) <= 40),
  tef_auth       text CHECK (tef_auth IS NULL OR length(tef_auth) <= 40),
  tef_brand      text CHECK (tef_brand IS NULL OR length(tef_brand) <= 40),
  tef_installments smallint,
  tef_receipt    text CHECK (tef_receipt IS NULL OR length(tef_receipt) <= 4000),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (method = 'dinheiro' OR change_cents = 0),
  CHECK (method NOT LIKE 'tef_%' OR tef_nsu IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS pdv_payments_sale_idx ON whatsapp_hub.pdv_payments (sale_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_card_moves (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  card_id       uuid NOT NULL REFERENCES whatsapp_hub.pdv_cards(id),
  kind          text NOT NULL CHECK (kind IN ('carga', 'consumo', 'estorno_carga', 'estorno_consumo', 'ajuste')),
  amount_cents  bigint NOT NULL,           -- com sinal: carga +, consumo −
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  sale_id       uuid REFERENCES whatsapp_hub.pdv_sales(id),
  session_id    uuid REFERENCES whatsapp_hub.pdv_sessions(id),
  note          text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_card_moves_card_idx ON whatsapp_hub.pdv_card_moves (card_id, created_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_tickets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  sale_id     uuid NOT NULL REFERENCES whatsapp_hub.pdv_sales(id),
  item_id     uuid NOT NULL REFERENCES whatsapp_hub.pdv_sale_items(id),
  kind        text NOT NULL CHECK (kind IN ('day_use', 'estacionamento')),
  visit_date  date NOT NULL,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[1-9][0-9]{14}$'),
  status      text NOT NULL DEFAULT 'valido' CHECK (status IN ('valido', 'usado', 'cancelado')),
  used_at     timestamptz,
  used_by     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_tickets_day_idx ON whatsapp_hub.pdv_tickets (org_id, kind, visit_date, status);

-- estado dos QRs do PDV em cada aparelho (catraca = Day Use; estacionamento = ticket de balcão)
CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_gate_state (
  device_id  uuid NOT NULL REFERENCES whatsapp_hub.ponto_devices(id) ON DELETE CASCADE,
  code       text NOT NULL,
  org_id     uuid NOT NULL,
  ticket_id  uuid,
  PRIMARY KEY (device_id, code)
);
ALTER TABLE whatsapp_hub.ponto_devices ADD COLUMN IF NOT EXISTS pdv_dayuse_user_at timestamptz;

-- ------------------------------------------------------------------ RLS (só leitura pela tela; escrita só por função)
DO $$
DECLARE t text; p text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pdv_settings', 'pdv_points', 'pdv_products', 'pdv_sessions', 'pdv_cash_moves', 'pdv_cards', 'pdv_sales',
                           'pdv_sale_items', 'pdv_payments', 'pdv_card_moves', 'pdv_tickets', 'pdv_gate_state'] LOOP
    EXECUTE format('ALTER TABLE whatsapp_hub.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON whatsapp_hub.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON whatsapp_hub.%I TO service_role', t);
    CONTINUE WHEN t = 'pdv_gate_state';
    EXECUTE format('GRANT SELECT ON whatsapp_hub.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON whatsapp_hub.%I', t || '_sel', t);
    p := CASE WHEN t IN ('pdv_settings', 'pdv_points', 'pdv_products')
              THEN '((SELECT whatsapp_hub.has_perm(''pdv.view'')) OR (SELECT whatsapp_hub.has_perm(''pdv.sell'')))'
              ELSE '((SELECT whatsapp_hub.has_perm(''pdv.view'')) OR (SELECT whatsapp_hub.has_perm(''pdv.sell'')))' END;
    EXECUTE format('CREATE POLICY %I ON whatsapp_hub.%I FOR SELECT TO authenticated USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND %s)', t || '_sel', t, p);
  END LOOP;
END $$;

-- ------------------------------------------------------------------ cadastros (pdv.manage)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_settings_save(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage');
BEGIN
  INSERT INTO pdv_settings (org_id) VALUES (v_org) ON CONFLICT DO NOTHING;
  UPDATE pdv_settings SET
    dayuse_daily_capacity = CASE WHEN p ? 'dayuse_daily_capacity' THEN nullif(p->>'dayuse_daily_capacity', '')::int ELSE dayuse_daily_capacity END,
    dayuse_days_ahead = coalesce((p->>'dayuse_days_ahead')::int, dayuse_days_ahead),
    tef_enabled = coalesce((p->>'tef_enabled')::boolean, tef_enabled),
    tef_agent_url = coalesce(nullif(p->>'tef_agent_url', ''), tef_agent_url),
    receipt_footer = CASE WHEN p ? 'receipt_footer' THEN nullif(p->>'receipt_footer', '') ELSE receipt_footer END,
    updated_at = now()
  WHERE org_id = v_org;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_point_save(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v_id uuid;
BEGIN
  IF p_id IS NULL THEN
    INSERT INTO pdv_points (org_id, name, kind, is_active, position)
    VALUES (v_org, btrim(p->>'name'), p->>'kind', coalesce((p->>'is_active')::boolean, true), coalesce((p->>'position')::int, 0))
    RETURNING id INTO v_id;
  ELSE
    UPDATE pdv_points SET name = coalesce(btrim(p->>'name'), name), is_active = coalesce((p->>'is_active')::boolean, is_active),
           position = coalesce((p->>'position')::int, position)
     WHERE id = p_id AND org_id = v_org RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Ponto de venda não encontrado.'; END IF;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_product_save(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v_id uuid; v_kinds text[];
BEGIN
  IF p ? 'point_kinds' THEN SELECT array_agg(x) INTO v_kinds FROM jsonb_array_elements_text(p->'point_kinds') x; END IF;
  IF p_id IS NULL THEN
    INSERT INTO pdv_products (org_id, name, kind, category, price_cents, point_kinds, is_active, position)
    VALUES (v_org, btrim(p->>'name'), coalesce(p->>'kind', 'produto'), nullif(btrim(p->>'category'), ''), coalesce((p->>'price_cents')::bigint, 0),
            coalesce(v_kinds, ARRAY['bilheteria']), coalesce((p->>'is_active')::boolean, true), coalesce((p->>'position')::int, 0))
    RETURNING id INTO v_id;
  ELSE
    -- tipo não muda depois de criado (relatórios e ingressos dependem dele)
    UPDATE pdv_products SET name = coalesce(btrim(p->>'name'), name),
           category = CASE WHEN p ? 'category' THEN nullif(btrim(p->>'category'), '') ELSE category END,
           price_cents = coalesce((p->>'price_cents')::bigint, price_cents), point_kinds = coalesce(v_kinds, point_kinds),
           is_active = coalesce((p->>'is_active')::boolean, is_active), position = coalesce((p->>'position')::int, position), updated_at = now()
     WHERE id = p_id AND org_id = v_org RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Produto não encontrado.'; END IF;
  END IF;
  RETURN v_id;
END $$;

-- ------------------------------------------------------------------ caixa
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_session_open(p_point uuid, p_opening_cents bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pdv_points WHERE id = p_point AND org_id = v_org AND is_active) THEN RAISE EXCEPTION 'Ponto de venda não encontrado.'; END IF;
  IF EXISTS (SELECT 1 FROM pdv_sessions WHERE point_id = p_point AND status = 'aberto') THEN RAISE EXCEPTION 'Este ponto já tem um caixa aberto.'; END IF;
  INSERT INTO pdv_sessions (org_id, point_id, opened_by, opening_cents) VALUES (v_org, p_point, auth.uid(), greatest(coalesce(p_opening_cents, 0), 0))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_cash_move(p_session uuid, p_kind text, p_amount bigint, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = p_session AND org_id = v_org AND status = 'aberto') THEN RAISE EXCEPTION 'Caixa fechado.'; END IF;
  INSERT INTO pdv_cash_moves (org_id, session_id, kind, amount_cents, reason, created_by) VALUES (v_org, p_session, p_kind, p_amount, btrim(p_reason), auth.uid());
END $$;

-- resumo do caixa (tela e fechamento)
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_session_summary(p_session uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE s pdv_sessions%ROWTYPE; v_cash bigint; v_sup bigint; v_san bigint; v_methods jsonb; v_sales int; v_total bigint; v_canc int;
BEGIN
  SELECT * INTO s FROM pdv_sessions WHERE id = p_session;
  SELECT coalesce(sum(p.amount_cents), 0) INTO v_cash FROM pdv_payments p JOIN pdv_sales v ON v.id = p.sale_id
   WHERE v.session_id = p_session AND v.status = 'concluida' AND p.method = 'dinheiro';
  SELECT coalesce(sum(amount_cents) FILTER (WHERE kind = 'suprimento'), 0), coalesce(sum(amount_cents) FILTER (WHERE kind = 'sangria'), 0)
    INTO v_sup, v_san FROM pdv_cash_moves WHERE session_id = p_session;
  SELECT coalesce(jsonb_object_agg(method, total), '{}'::jsonb) INTO v_methods FROM (
    SELECT p.method, sum(p.amount_cents) AS total FROM pdv_payments p JOIN pdv_sales v ON v.id = p.sale_id
     WHERE v.session_id = p_session AND v.status = 'concluida' GROUP BY p.method) x;
  SELECT count(*) FILTER (WHERE status = 'concluida'), coalesce(sum(total_cents) FILTER (WHERE status = 'concluida'), 0), count(*) FILTER (WHERE status = 'cancelada')
    INTO v_sales, v_total, v_canc FROM pdv_sales WHERE session_id = p_session;
  RETURN jsonb_build_object('opening_cents', s.opening_cents, 'cash_sales_cents', v_cash, 'suprimento_cents', v_sup, 'sangria_cents', v_san,
    'expected_cash_cents', s.opening_cents + v_cash + v_sup - v_san, 'by_method', v_methods, 'sales', v_sales, 'total_cents', v_total, 'canceled', v_canc);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_session_summary(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_session_summary(p_session uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id();
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = p_session AND org_id = v_org) THEN RAISE EXCEPTION 'Caixa não encontrado.'; END IF;
  RETURN _pdv_session_summary(p_session);
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_session_close(p_session uuid, p_counted_cents bigint, p_notes text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); v_sum jsonb;
BEGIN
  PERFORM 1 FROM pdv_sessions WHERE id = p_session AND org_id = v_org AND status = 'aberto' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caixa já fechado.'; END IF;
  IF p_counted_cents IS NULL OR p_counted_cents < 0 THEN RAISE EXCEPTION 'Informe o dinheiro contado na gaveta.'; END IF;
  v_sum := _pdv_session_summary(p_session);
  UPDATE pdv_sessions SET status = 'fechado', closed_by = auth.uid(), closed_at = now(), counted_cents = p_counted_cents,
         expected_cents = (v_sum->>'expected_cash_cents')::bigint, summary = v_sum, notes = nullif(btrim(coalesce(p_notes, '')), '')
   WHERE id = p_session;
  RETURN v_sum || jsonb_build_object('counted_cents', p_counted_cents, 'difference_cents', p_counted_cents - (v_sum->>'expected_cash_cents')::bigint);
END $$;

-- ------------------------------------------------------------------ cartão do parque
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_card_code(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_card_lookup(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); c pdv_cards%ROWTYPE; v_moves jsonb;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  SELECT * INTO c FROM pdv_cards WHERE org_id = v_org AND code = _pdv_card_code(p_code);
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false, 'code', _pdv_card_code(p_code)); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'amount_cents', amount_cents, 'balance_after', balance_after, 'at', created_at, 'note', note) ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_moves FROM (SELECT * FROM pdv_card_moves WHERE card_id = c.id ORDER BY created_at DESC LIMIT 15) m;
  RETURN jsonb_build_object('found', true, 'id', c.id, 'code', c.code, 'holder_name', c.holder_name, 'balance_cents', c.balance_cents, 'status', c.status, 'moves', v_moves);
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_card_move(p_card uuid, p_kind text, p_amount bigint, p_sale uuid, p_session uuid, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE c pdv_cards%ROWTYPE; v_new bigint;
BEGIN
  SELECT * INTO c FROM pdv_cards WHERE id = p_card FOR UPDATE;
  v_new := c.balance_cents + p_amount;
  IF v_new < 0 THEN RAISE EXCEPTION 'Saldo insuficiente no cartão % (saldo R$ %).', c.code, replace(to_char(c.balance_cents / 100.0, 'FM999990.00'), '.', ','); END IF;
  UPDATE pdv_cards SET balance_cents = v_new WHERE id = p_card;
  INSERT INTO pdv_card_moves (org_id, card_id, kind, amount_cents, balance_after, sale_id, session_id, note, created_by)
  VALUES (c.org_id, p_card, p_kind, p_amount, v_new, p_sale, p_session, p_note, auth.uid());
  RETURN v_new;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_card_move(uuid, text, bigint, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_card_admin(p_code text, p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); c pdv_cards%ROWTYPE;
BEGIN
  SELECT * INTO c FROM pdv_cards WHERE org_id = v_org AND code = _pdv_card_code(p_code) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cartão não encontrado.'; END IF;
  IF p_action = 'bloquear' THEN UPDATE pdv_cards SET status = 'bloqueado' WHERE id = c.id;
  ELSIF p_action = 'desbloquear' THEN UPDATE pdv_cards SET status = 'ativo' WHERE id = c.id;
  ELSIF p_action = 'dados' THEN
    UPDATE pdv_cards SET holder_name = nullif(btrim(p->>'holder_name'), ''), holder_phone = nullif(regexp_replace(coalesce(p->>'holder_phone', ''), '\D', '', 'g'), '') WHERE id = c.id;
  ELSIF p_action = 'ajuste' THEN
    IF length(btrim(coalesce(p->>'reason', ''))) < 5 THEN RAISE EXCEPTION 'Explique o motivo do ajuste.'; END IF;
    PERFORM _pdv_card_move(c.id, 'ajuste', (p->>'amount_cents')::bigint, NULL, NULL, btrim(p->>'reason'));
  ELSE RAISE EXCEPTION 'Ação inválida.';
  END IF;
  RETURN pdv_card_lookup(c.code);
END $$;

-- ------------------------------------------------------------------ venda
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_new_code() RETURNS text LANGUAGE plpgsql VOLATILE SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v text;
BEGIN
  LOOP
    v := (1 + floor(random() * 9))::int::text || lpad(floor(random() * 1e14)::bigint::text, 14, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM pdv_tickets WHERE code = v) AND NOT EXISTS (SELECT 1 FROM soc_parking_tickets WHERE code = v);
  END LOOP;
  RETURN v;
END $$;

-- p = {items:[{product_id, qty, amount_cents? (recarga), visit_date? (day_use/estacionamento), card_code? (recarga)}],
--      payments:[{method, amount_cents, received_cents? (dinheiro), card_code? (cartao_parque), tef:{nsu, auth, brand, installments, receipt}}],
--      discount_cents?, customer_name?, customer_doc?}
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sale_create(p_session uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := _pdv_require('pdv.sell'); s pdv_sessions%ROWTYPE; pt pdv_points%ROWTYPE; st pdv_settings%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
  it jsonb; pay jsonb; pr pdv_products%ROWTYPE; v_qty int; v_unit bigint; v_date date; v_card pdv_cards%ROWTYPE; v_code text;
  v_sub bigint := 0; v_disc bigint := greatest(coalesce((p->>'discount_cents')::bigint, 0), 0); v_total bigint; v_paid bigint := 0;
  v_change bigint := 0; v_sale uuid; v_num bigint; v_item uuid; v_has_recarga boolean := false; v_used int; k int;
  v_tickets jsonb := '[]'::jsonb; v_cards jsonb := '[]'::jsonb; v_cash_due bigint; v_recv bigint; v_bal bigint;
BEGIN
  SELECT * INTO s FROM pdv_sessions WHERE id = p_session AND org_id = v_org FOR UPDATE;
  IF NOT FOUND OR s.status <> 'aberto' THEN RAISE EXCEPTION 'Caixa fechado. Abra o caixa para vender.'; END IF;
  SELECT * INTO pt FROM pdv_points WHERE id = s.point_id;
  INSERT INTO pdv_settings (org_id) VALUES (v_org) ON CONFLICT DO NOTHING;
  SELECT * INTO st FROM pdv_settings WHERE org_id = v_org FOR UPDATE;   -- também serializa a numeração e a lotação do Day Use
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') = 0 THEN RAISE EXCEPTION 'Carrinho vazio.'; END IF;
  IF jsonb_array_length(p->'items') > 60 THEN RAISE EXCEPTION 'Itens demais numa venda.'; END IF;

  -- 1) confere os itens e soma (preço do banco)
  FOR it IN SELECT x FROM jsonb_array_elements(p->'items') x LOOP
    SELECT * INTO pr FROM pdv_products WHERE id = (it->>'product_id')::uuid AND org_id = v_org AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto não encontrado ou inativo.'; END IF;
    IF NOT (pt.kind = ANY (pr.point_kinds)) THEN RAISE EXCEPTION '"%" não é vendido neste ponto.', pr.name; END IF;
    v_qty := coalesce((it->>'qty')::int, 1);
    IF v_qty < 1 OR v_qty > 999 THEN RAISE EXCEPTION 'Quantidade inválida em "%".', pr.name; END IF;
    IF pr.kind = 'recarga' THEN
      v_has_recarga := true;
      IF v_qty <> 1 THEN RAISE EXCEPTION 'Recarga é uma por cartão.'; END IF;
      v_unit := (it->>'amount_cents')::bigint;
      IF v_unit IS NULL OR v_unit < 100 OR v_unit > 500000 THEN RAISE EXCEPTION 'Valor da recarga entre R$ 1,00 e R$ 5.000,00.'; END IF;
      IF _pdv_card_code(it->>'card_code') !~ '^[A-Z0-9]{10}$' THEN RAISE EXCEPTION 'Passe o cartão no leitor (código de 10 caracteres).'; END IF;
    ELSE
      v_unit := pr.price_cents;
    END IF;
    IF pr.kind IN ('day_use', 'estacionamento') THEN
      v_date := coalesce((it->>'visit_date')::date, v_today);
      IF v_date < v_today OR v_date > v_today + st.dayuse_days_ahead THEN RAISE EXCEPTION 'Data inválida para "%".', pr.name; END IF;
      IF v_qty > 50 THEN RAISE EXCEPTION 'Máximo de 50 ingressos por item.'; END IF;
    END IF;
    v_sub := v_sub + v_unit * v_qty;
  END LOOP;
  IF v_disc > v_sub THEN RAISE EXCEPTION 'Desconto maior que a venda.'; END IF;
  v_total := v_sub - v_disc;

  -- lotação do Day Use por dia (ingressos válidos/usados do dia + os desta venda)
  IF st.dayuse_daily_capacity IS NOT NULL THEN
    FOR v_date, k IN
      SELECT coalesce((x->>'visit_date')::date, v_today), sum(coalesce((x->>'qty')::int, 1))::int
        FROM jsonb_array_elements(p->'items') x JOIN pdv_products pp ON pp.id = (x->>'product_id')::uuid AND pp.kind = 'day_use'
       GROUP BY 1 LOOP
      SELECT count(*) INTO v_used FROM pdv_tickets WHERE org_id = v_org AND kind = 'day_use' AND visit_date = v_date AND status IN ('valido', 'usado');
      IF v_used + k > st.dayuse_daily_capacity THEN
        RAISE EXCEPTION 'Day Use de % lotado: restam % ingresso(s).', to_char(v_date, 'DD/MM'), greatest(st.dayuse_daily_capacity - v_used, 0);
      END IF;
    END LOOP;
  END IF;

  -- 2) confere os pagamentos
  IF jsonb_typeof(p->'payments') <> 'array' OR (jsonb_array_length(p->'payments') = 0 AND v_total > 0) THEN RAISE EXCEPTION 'Informe o pagamento.'; END IF;
  FOR pay IN SELECT x FROM jsonb_array_elements(p->'payments') x LOOP
    IF (pay->>'amount_cents')::bigint IS NULL OR (pay->>'amount_cents')::bigint <= 0 THEN RAISE EXCEPTION 'Valor de pagamento inválido.'; END IF;
    IF pay->>'method' = 'cartao_parque' AND v_has_recarga THEN RAISE EXCEPTION 'Recarga não se paga com o próprio saldo do cartão.'; END IF;
    IF pay->>'method' LIKE 'tef_%' AND NOT st.tef_enabled THEN RAISE EXCEPTION 'TEF desligado nas configurações do PDV.'; END IF;
    IF pay->>'method' LIKE 'tef_%' AND coalesce(btrim(pay->'tef'->>'nsu'), '') = '' THEN RAISE EXCEPTION 'TEF sem NSU: a transação não foi aprovada no pinpad.'; END IF;
    v_paid := v_paid + (pay->>'amount_cents')::bigint;
  END LOOP;
  IF v_paid <> v_total THEN RAISE EXCEPTION 'Pagamentos (R$ %) diferentes do total (R$ %).', replace(to_char(v_paid / 100.0, 'FM999990.00'), '.', ','), replace(to_char(v_total / 100.0, 'FM999990.00'), '.', ','); END IF;

  -- 3) grava
  v_num := st.last_sale_number + 1;
  UPDATE pdv_settings SET last_sale_number = v_num WHERE org_id = v_org;
  INSERT INTO pdv_sales (org_id, number, point_id, session_id, subtotal_cents, discount_cents, total_cents, customer_name, customer_doc, created_by)
  VALUES (v_org, v_num, s.point_id, s.id, v_sub, v_disc, v_total, nullif(btrim(coalesce(p->>'customer_name', '')), ''),
          nullif(regexp_replace(coalesce(p->>'customer_doc', ''), '\D', '', 'g'), ''), auth.uid())
  RETURNING id INTO v_sale;

  FOR it IN SELECT x FROM jsonb_array_elements(p->'items') x LOOP
    SELECT * INTO pr FROM pdv_products WHERE id = (it->>'product_id')::uuid;
    v_qty := coalesce((it->>'qty')::int, 1);
    v_unit := CASE WHEN pr.kind = 'recarga' THEN (it->>'amount_cents')::bigint ELSE pr.price_cents END;
    v_date := CASE WHEN pr.kind IN ('day_use', 'estacionamento') THEN coalesce((it->>'visit_date')::date, v_today) END;
    v_card := NULL;
    IF pr.kind = 'recarga' THEN
      v_code := _pdv_card_code(it->>'card_code');
      INSERT INTO pdv_cards (org_id, code, holder_name, created_by) VALUES (v_org, v_code, nullif(btrim(coalesce(it->>'holder_name', '')), ''), auth.uid())
      ON CONFLICT (org_id, code) DO NOTHING;
      SELECT * INTO v_card FROM pdv_cards WHERE org_id = v_org AND code = v_code;
      IF v_card.status <> 'ativo' THEN RAISE EXCEPTION 'Cartão % bloqueado.', v_code; END IF;
    END IF;
    INSERT INTO pdv_sale_items (org_id, sale_id, product_id, kind, description, qty, unit_cents, total_cents, visit_date, card_id)
    VALUES (v_org, v_sale, pr.id, pr.kind, pr.name || CASE WHEN pr.kind = 'recarga' THEN ' — cartão ' || v_code ELSE '' END,
            v_qty, v_unit, v_unit * v_qty, v_date, v_card.id)
    RETURNING id INTO v_item;
    IF pr.kind = 'recarga' THEN
      v_bal := _pdv_card_move(v_card.id, 'carga', v_unit, v_sale, s.id, 'Venda nº ' || v_num);
      v_cards := v_cards || jsonb_build_object('code', v_code, 'balance_cents', v_bal, 'kind', 'carga', 'amount_cents', v_unit);
    ELSIF pr.kind IN ('day_use', 'estacionamento') THEN
      FOR k IN 1..v_qty LOOP
        v_code := _pdv_new_code();
        INSERT INTO pdv_tickets (org_id, sale_id, item_id, kind, visit_date, code) VALUES (v_org, v_sale, v_item, pr.kind, v_date, v_code);
        v_tickets := v_tickets || jsonb_build_object('code', v_code, 'kind', pr.kind, 'name', pr.name, 'visit_date', v_date);
      END LOOP;
    END IF;
  END LOOP;

  FOR pay IN SELECT x FROM jsonb_array_elements(p->'payments') x LOOP
    v_card := NULL; v_recv := NULL; v_cash_due := (pay->>'amount_cents')::bigint;
    IF pay->>'method' = 'dinheiro' THEN
      v_recv := coalesce((pay->>'received_cents')::bigint, v_cash_due);
      IF v_recv < v_cash_due THEN RAISE EXCEPTION 'Dinheiro recebido menor que o valor.'; END IF;
      v_change := v_change + (v_recv - v_cash_due);
    ELSIF pay->>'method' = 'cartao_parque' THEN
      SELECT * INTO v_card FROM pdv_cards WHERE org_id = v_org AND code = _pdv_card_code(pay->>'card_code');
      IF NOT FOUND THEN RAISE EXCEPTION 'Cartão não encontrado.'; END IF;
      IF v_card.status <> 'ativo' THEN RAISE EXCEPTION 'Cartão % bloqueado.', v_card.code; END IF;
      v_bal := _pdv_card_move(v_card.id, 'consumo', -v_cash_due, v_sale, s.id, 'Venda nº ' || v_num);
      v_cards := v_cards || jsonb_build_object('code', v_card.code, 'balance_cents', v_bal, 'kind', 'consumo', 'amount_cents', v_cash_due);
    END IF;
    INSERT INTO pdv_payments (org_id, sale_id, method, amount_cents, received_cents, change_cents, card_id, tef_nsu, tef_auth, tef_brand, tef_installments, tef_receipt)
    VALUES (v_org, v_sale, pay->>'method', v_cash_due, v_recv, CASE WHEN pay->>'method' = 'dinheiro' THEN v_recv - v_cash_due ELSE 0 END, v_card.id,
            left(nullif(btrim(pay->'tef'->>'nsu'), ''), 40), left(nullif(btrim(pay->'tef'->>'auth'), ''), 40), left(nullif(btrim(pay->'tef'->>'brand'), ''), 40),
            nullif(pay->'tef'->>'installments', '')::smallint, left(pay->'tef'->>'receipt', 4000));
  END LOOP;

  RETURN jsonb_build_object('sale_id', v_sale, 'number', v_num, 'total_cents', v_total, 'change_cents', v_change, 'tickets', v_tickets, 'cards', v_cards);
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sale_cancel(p_sale uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v pdv_sales%ROWTYPE; r record; c pdv_cards%ROWTYPE;
BEGIN
  SELECT * INTO v FROM pdv_sales WHERE id = p_sale AND org_id = v_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Venda não encontrada.'; END IF;
  IF v.status = 'cancelada' THEN RETURN; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'Explique o motivo do cancelamento.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = v.session_id AND status = 'aberto') THEN
    RAISE EXCEPTION 'Só dá para cancelar venda de caixa ainda aberto.';
  END IF;
  IF EXISTS (SELECT 1 FROM pdv_tickets WHERE sale_id = p_sale AND status = 'usado') THEN
    RAISE EXCEPTION 'Esta venda tem ingresso já usado na catraca/estacionamento.';
  END IF;
  -- cartão: devolve o consumo; tira a carga (só se o saldo ainda cobre)
  FOR r IN SELECT * FROM pdv_card_moves WHERE sale_id = p_sale AND kind IN ('carga', 'consumo') LOOP
    SELECT * INTO c FROM pdv_cards WHERE id = r.card_id;
    IF r.kind = 'carga' AND c.balance_cents < r.amount_cents THEN
      RAISE EXCEPTION 'O cartão % já gastou parte da recarga (saldo R$ %).', c.code, replace(to_char(c.balance_cents / 100.0, 'FM999990.00'), '.', ',');
    END IF;
    PERFORM _pdv_card_move(r.card_id, CASE WHEN r.kind = 'carga' THEN 'estorno_carga' ELSE 'estorno_consumo' END, -r.amount_cents, p_sale, v.session_id,
                           'Cancelamento da venda nº ' || v.number);
  END LOOP;
  UPDATE pdv_tickets SET status = 'cancelado' WHERE sale_id = p_sale AND status = 'valido';
  UPDATE pdv_sales SET status = 'cancelada', canceled_by = auth.uid(), canceled_at = now(), cancel_reason = btrim(p_reason) WHERE id = p_sale;
END $$;

-- ------------------------------------------------------------------ ingressos na catraca / estacionamento
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_ticket_use(p_org uuid, p_code text, p_kind text, p_by text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE t pdv_tickets%ROWTYPE; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date; v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
BEGIN
  SELECT * INTO t FROM pdv_tickets WHERE code = v_code AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'QR não encontrado'); END IF;
  IF p_kind IS NOT NULL AND t.kind <> p_kind THEN RETURN jsonb_build_object('ok', false, 'motivo', 'QR de outro tipo'); END IF;
  IF t.status = 'usado' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'QR já usado às ' || to_char(t.used_at AT TIME ZONE 'America/Rio_Branco', 'HH24:MI')); END IF;
  IF t.status <> 'valido' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Ingresso cancelado'); END IF;
  IF t.visit_date <> v_today THEN RETURN jsonb_build_object('ok', false, 'motivo', 'Vale só em ' || to_char(t.visit_date, 'DD/MM/YYYY')); END IF;
  UPDATE pdv_tickets SET status = 'usado', used_at = now(), used_by = left(coalesce(p_by, '?'), 80) WHERE id = t.id;
  RETURN jsonb_build_object('ok', true, 'ticket', t.id, 'kind', t.kind);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.pdv_ticket_use(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_ticket_use(uuid, text, text, text) TO service_role;

-- equipe confere na mão (leitor parado)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_ticket_check(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell');
BEGIN
  RETURN pdv_ticket_use(v_org, p_code, NULL, 'equipe:' || coalesce(auth.uid()::text, '?'));
END $$;

-- Coloca/tira os QRs dos ingressos do PDV no aparelho. Catraca: Day Use do dia (usuário fixo 2 "DAY USE");
-- estacionamento: ticket de balcão do dia (usuário fixo 1 "ESTACIONAMENTO", criado pelo park_gate_reconcile).
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_gate_reconcile(p_device uuid, p_limit int DEFAULT 200) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d ponto_devices%ROWTYPE; n int := 0; r record; v_qrs jsonb := '[]'::jsonb; v_kind text; v_user int;
        v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  SELECT * INTO d FROM ponto_devices WHERE id = p_device FOR UPDATE;
  IF NOT FOUND OR NOT d.is_active OR NOT d.gate_sync OR d.purpose NOT IN ('catraca', 'estacionamento') THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM ponto_device_cmds WHERE device_id = d.id AND status IN ('pending', 'sent') AND kind <> 'load_logs') THEN RETURN 0; END IF;
  IF d.gate_qr_mode_at IS NULL THEN RETURN 0; END IF;   -- a leitura de QR é ligada pela conferência dos sócios/estacionamento
  IF d.purpose = 'catraca' THEN
    v_kind := 'day_use'; v_user := 2;
    IF d.pdv_dayuse_user_at IS NULL THEN
      INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
      VALUES (d.org_id, d.id, 'gate_users', 'create_objects', jsonb_build_object('object', 'users', 'values',
        jsonb_build_array(jsonb_build_object('id', 2, 'name', 'DAY USE', 'registration', '', 'begin_time', 0, 'end_time', 0))));
      INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
      VALUES (d.org_id, d.id, 'gate_groups', 'create_objects', jsonb_build_object('object', 'user_groups', 'values',
        jsonb_build_array(jsonb_build_object('user_id', 2, 'group_id', d.gate_group_id))));
      UPDATE ponto_devices SET pdv_dayuse_user_at = now() WHERE id = d.id;
      RETURN 2;
    END IF;
  ELSE
    v_kind := 'estacionamento'; v_user := 1;
    IF d.park_user_at IS NULL THEN RETURN 0; END IF;
  END IF;
  FOR r IN SELECT s.code FROM pdv_gate_state s
            WHERE s.device_id = d.id
              AND NOT EXISTS (SELECT 1 FROM pdv_tickets t WHERE t.org_id = d.org_id AND t.code = s.code AND t.status = 'valido' AND t.visit_date = v_today)
            LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, CASE WHEN v_kind = 'day_use' THEN 'gate_qr_del' ELSE 'park_qr_del' END, 'destroy_objects', jsonb_build_object(
      'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('id', r.code::bigint))));
    DELETE FROM pdv_gate_state WHERE device_id = d.id AND code = r.code;
    n := n + 1;
  END LOOP;
  FOR r IN SELECT t.id, t.code FROM pdv_tickets t
            WHERE t.org_id = d.org_id AND t.kind = v_kind AND t.status = 'valido' AND t.visit_date = v_today
              AND NOT EXISTS (SELECT 1 FROM pdv_gate_state s WHERE s.device_id = d.id AND s.code = t.code)
            ORDER BY t.created_at LIMIT p_limit LOOP
    v_qrs := v_qrs || jsonb_build_array(jsonb_build_object('id', r.code::bigint, 'value', r.code, 'user_id', v_user));
    INSERT INTO pdv_gate_state (device_id, code, org_id, ticket_id) VALUES (d.id, r.code, d.org_id, r.id);
    n := n + 1;
  END LOOP;
  IF jsonb_array_length(v_qrs) > 0 THEN
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, CASE WHEN v_kind = 'day_use' THEN 'gate_qr' ELSE 'park_qr' END, 'create_objects', jsonb_build_object('object', 'qrcodes', 'values', v_qrs));
  END IF;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.pdv_gate_reconcile(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_gate_reconcile(uuid, int) TO service_role;

-- ingresso novo → aparelhos conferem já; deixou de valer → o QR sai de todos os aparelhos na hora (fila urgente)
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_ticket_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE r record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'valido' AND NEW.status <> 'valido' THEN
    FOR r IN SELECT s.device_id FROM pdv_gate_state s WHERE s.org_id = NEW.org_id AND s.code = NEW.code LOOP
      INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
      VALUES (NEW.org_id, r.device_id, CASE WHEN NEW.kind = 'day_use' THEN 'gate_qr_del' ELSE 'park_qr_del' END, 'destroy_objects', jsonb_build_object(
        'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('id', NEW.code::bigint))));
      DELETE FROM pdv_gate_state WHERE device_id = r.device_id AND code = NEW.code;
    END LOOP;
  END IF;
  IF NEW.visit_date = (now() AT TIME ZONE 'America/Rio_Branco')::date THEN
    UPDATE ponto_devices SET gate_synced_at = NULL
     WHERE org_id = NEW.org_id AND gate_sync AND gate_synced_at IS NOT NULL
       AND purpose = CASE WHEN NEW.kind = 'day_use' THEN 'catraca' ELSE 'estacionamento' END;
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_ticket_gate() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_pdv_ticket_gate ON whatsapp_hub.pdv_tickets;
CREATE TRIGGER zz_pdv_ticket_gate AFTER INSERT OR UPDATE OF status ON whatsapp_hub.pdv_tickets
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._pdv_ticket_gate();

-- virada do dia: catracas conferem logo cedo (QRs de Day Use do dia anterior saem, os de hoje entram)
DO $$
BEGIN
  BEGIN PERFORM cron.unschedule('pdv-gate-midnight'); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM cron.schedule('pdv-gate-midnight', '3 5 * * *',
    $c$UPDATE whatsapp_hub.ponto_devices SET gate_synced_at = NULL WHERE purpose IN ('catraca', 'estacionamento') AND gate_sync$c$);
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_cron indisponível: %', SQLERRM;
END $$;

-- ------------------------------------------------------------------ permissões de execução
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pdv_settings_save(jsonb)', 'pdv_point_save(uuid, jsonb)', 'pdv_product_save(uuid, jsonb)', 'pdv_session_open(uuid, bigint)',
    'pdv_cash_move(uuid, text, bigint, text)', 'pdv_session_summary(uuid)', 'pdv_session_close(uuid, bigint, text)', 'pdv_card_lookup(text)',
    'pdv_card_admin(text, text, jsonb)', 'pdv_sale_create(uuid, jsonb)', 'pdv_sale_cancel(uuid, text)', 'pdv_ticket_check(text)'] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION whatsapp_hub.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION whatsapp_hub.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_new_code() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ pontos e produtos iniciais (orgs com o parque: têm planos de sócio)
INSERT INTO whatsapp_hub.pdv_settings (org_id) SELECT DISTINCT org_id FROM whatsapp_hub.soc_plans ON CONFLICT DO NOTHING;
INSERT INTO whatsapp_hub.pdv_points (org_id, name, kind, position)
SELECT o.org_id, v.name, v.kind, v.pos FROM (SELECT DISTINCT org_id FROM whatsapp_hub.soc_plans) o,
  (VALUES ('Bilheteria', 'bilheteria', 1), ('Quiosque 1', 'quiosque', 2), ('Estacionamento', 'estacionamento', 3)) AS v(name, kind, pos)
ON CONFLICT (org_id, name) DO NOTHING;
-- valores de Day Use não definidos: nascem INATIVOS com R$ 0 (a equipe põe o preço e ativa); estacionamento usa o preço do portal
INSERT INTO whatsapp_hub.pdv_products (org_id, name, kind, category, price_cents, point_kinds, is_active, position)
SELECT o.org_id, v.name, v.kind, v.cat, v.price, v.pk, v.act, v.pos
  FROM (SELECT DISTINCT org_id FROM whatsapp_hub.soc_plans) o,
  (VALUES ('Recarga do cartão', 'recarga', 'Cartão', 0::bigint, ARRAY['bilheteria'], true, 1),
          ('Day Use — inteira', 'day_use', 'Ingressos', 0::bigint, ARRAY['bilheteria'], false, 2),
          ('Day Use — meia', 'day_use', 'Ingressos', 0::bigint, ARRAY['bilheteria'], false, 3)) AS v(name, kind, cat, price, pk, act, pos)
 WHERE NOT EXISTS (SELECT 1 FROM whatsapp_hub.pdv_products x WHERE x.org_id = o.org_id AND x.name = v.name);
INSERT INTO whatsapp_hub.pdv_products (org_id, name, kind, category, price_cents, point_kinds, is_active, position)
SELECT s.org_id, 'Estacionamento (dia)', 'estacionamento', 'Estacionamento', coalesce(s.parking_price_cents, 0), ARRAY['estacionamento', 'bilheteria'], coalesce(s.parking_price_cents, 0) > 0, 10
  FROM whatsapp_hub.site_settings s
 WHERE s.org_id IN (SELECT org_id FROM whatsapp_hub.soc_plans)
   AND NOT EXISTS (SELECT 1 FROM whatsapp_hub.pdv_products x WHERE x.org_id = s.org_id AND x.kind = 'estacionamento');

NOTIFY pgrst, 'reload schema';
