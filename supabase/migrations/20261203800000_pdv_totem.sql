-- ============================================================================
-- PDV — TOTEM de autoatendimento (03/12/2026, pedido do Gabriel)
-- ----------------------------------------------------------------------------
-- O cliente compra sozinho no totem: Day Use, estacionamento, recarga do cartão do parque e comida dos quiosques; informa o CPF;
-- paga com cartão no pinpad (TEF) ou Pix (QR na tela, conferido no ASAAS pelo servidor); o comprovante sai impresso e a comida diz
-- "RETIRE NO AMAI MIX / AMAI CENTER".
--   * pdv_points.kind ganha 'totem' + totem_sources (pontos de ORIGEM: o totem vende o que eles vendem — bilheteria, estacionamento,
--     quiosques escolhidos). Produto por peso não sai no totem.
--   * pdv_sale_items.pickup_point_id = quiosque onde a comida é retirada (vem da origem do produto).
--   * pdv_totem_pix: Pix do totem (ASAAS). Só a edge pdv-totem grava (service role) e só ela marca 'pago' depois de conferir no
--     ASAAS. pdv_sale_create no totem aceita só TEF ou Pix 'pago' deste caixa, com o mesmo valor, uma vez ('usado').
--   * CPF obrigatório e válido nas vendas do totem; sem desconto.
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.pdv_points DROP CONSTRAINT IF EXISTS pdv_points_kind_check;
ALTER TABLE whatsapp_hub.pdv_points ADD CONSTRAINT pdv_points_kind_check CHECK (kind IN ('bilheteria', 'quiosque', 'estacionamento', 'totem'));
ALTER TABLE whatsapp_hub.pdv_points ADD COLUMN IF NOT EXISTS totem_sources uuid[];
ALTER TABLE whatsapp_hub.pdv_sale_items ADD COLUMN IF NOT EXISTS pickup_point_id uuid REFERENCES whatsapp_hub.pdv_points(id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_totem_pix (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  point_id         uuid NOT NULL REFERENCES whatsapp_hub.pdv_points(id),
  session_id       uuid NOT NULL REFERENCES whatsapp_hub.pdv_sessions(id),
  amount_cents     bigint NOT NULL CHECK (amount_cents > 0),
  cart             jsonb NOT NULL,                     -- itens + CPF (para terminar a venda se o totem reiniciar depois do pagamento)
  status           text NOT NULL DEFAULT 'criando' CHECK (status IN ('criando', 'aguardando', 'pago', 'usado', 'cancelado', 'expirado', 'erro')),
  asaas_payment_id text,
  pix_payload      text,
  pix_image        text,                               -- base64 do QR (png) devolvido pelo ASAAS
  expires_at       timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  paid_at          timestamptz,
  sale_id          uuid REFERENCES whatsapp_hub.pdv_sales(id),
  error_message    text,
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_totem_pix_session_idx ON whatsapp_hub.pdv_totem_pix (session_id, status);
ALTER TABLE whatsapp_hub.pdv_totem_pix ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pdv_totem_pix_select ON whatsapp_hub.pdv_totem_pix;
CREATE POLICY pdv_totem_pix_select ON whatsapp_hub.pdv_totem_pix FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active())
         AND ((SELECT whatsapp_hub.has_perm('pdv.sell')) OR (SELECT whatsapp_hub.has_perm('pdv.view'))));
REVOKE INSERT, UPDATE, DELETE ON whatsapp_hub.pdv_totem_pix FROM authenticated, anon;
GRANT SELECT ON whatsapp_hub.pdv_totem_pix TO authenticated;
GRANT ALL ON whatsapp_hub.pdv_totem_pix TO service_role;

-- ponto de origem de um produto no totem (o 1º ponto de origem ativo que vende o produto)
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_totem_source(t whatsapp_hub.pdv_points, pr whatsapp_hub.pdv_products) RETURNS whatsapp_hub.pdv_points
LANGUAGE sql STABLE SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT q.* FROM pdv_points q
   WHERE q.org_id = t.org_id AND q.is_active AND q.kind <> 'totem' AND q.id = ANY (coalesce(t.totem_sources, '{}'))
     AND q.kind = ANY (pr.point_kinds) AND (pr.point_ids IS NULL OR q.id = ANY (pr.point_ids))
   ORDER BY q.position, q.name LIMIT 1
$$;

-- cadastro de ponto: aceita 'totem' e as origens dele (pontos da mesma org, que não sejam totem)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_point_save(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v_id uuid; v_src uuid[]; v_kind text;
BEGIN
  IF p ? 'totem_sources' THEN
    SELECT array_agg(q.id) INTO v_src FROM pdv_points q
     WHERE q.org_id = v_org AND q.kind <> 'totem' AND q.id IN (SELECT (x)::uuid FROM jsonb_array_elements_text(p->'totem_sources') x);
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO pdv_points (org_id, name, kind, is_active, position, totem_sources)
    VALUES (v_org, btrim(p->>'name'), p->>'kind', coalesce((p->>'is_active')::boolean, true), coalesce((p->>'position')::int, 0),
            CASE WHEN p->>'kind' = 'totem' THEN v_src END)
    RETURNING id INTO v_id;
  ELSE
    SELECT kind INTO v_kind FROM pdv_points WHERE id = p_id AND org_id = v_org;
    UPDATE pdv_points SET name = coalesce(btrim(p->>'name'), name), is_active = coalesce((p->>'is_active')::boolean, is_active),
           position = coalesce((p->>'position')::int, position),
           totem_sources = CASE WHEN v_kind = 'totem' AND p ? 'totem_sources' THEN v_src ELSE totem_sources END
     WHERE id = p_id AND org_id = v_org RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Ponto de venda não encontrado.'; END IF;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_sale_create(p_session uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := _pdv_require('pdv.sell'); s pdv_sessions%ROWTYPE; pt pdv_points%ROWTYPE; st pdv_settings%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
  it jsonb; pay jsonb; pr pdv_products%ROWTYPE; v_qty int; v_unit bigint; v_date date; v_card pdv_cards%ROWTYPE; v_code text;
  v_sub bigint := 0; v_disc bigint := greatest(coalesce((p->>'discount_cents')::bigint, 0), 0); v_total bigint; v_paid bigint := 0;
  v_change bigint := 0; v_sale uuid; v_num bigint; v_item uuid; v_has_recarga boolean := false; v_used int; k int;
  v_tickets jsonb := '[]'::jsonb; v_cards jsonb := '[]'::jsonb; v_cash_due bigint; v_recv bigint; v_bal bigint;
  v_g int; v_line bigint; v_stock jsonb := '[]'::jsonb; v_src pdv_points%ROWTYPE; v_pick uuid; v_tp pdv_totem_pix%ROWTYPE; v_doc text;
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
    IF pt.kind = 'totem' THEN
      -- totem: vende o que os pontos de ORIGEM dele vendem (bilheteria, estacionamento, quiosques escolhidos); peso não
      v_src := _pdv_totem_source(pt, pr);
      IF v_src.id IS NULL THEN RAISE EXCEPTION '"%" não é vendido neste totem.', pr.name; END IF;
      IF pr.sold_by_weight THEN RAISE EXCEPTION '"%" é vendido por peso: só no balcão.', pr.name; END IF;
    ELSIF NOT (pt.kind = ANY (pr.point_kinds)) OR (pr.point_ids IS NOT NULL AND NOT (pt.id = ANY (pr.point_ids))) THEN RAISE EXCEPTION '"%" não é vendido neste ponto.', pr.name; END IF;
    v_qty := coalesce((it->>'qty')::int, 1);
    IF pr.sold_by_weight THEN
      v_g := (it->>'weight_g')::int;
      IF v_g IS NULL OR v_g < 1 OR v_g > 20000 THEN RAISE EXCEPTION 'Informe o peso de "%" (em gramas).', pr.name; END IF;
      IF v_qty <> 1 THEN RAISE EXCEPTION 'Produto por peso vai um por linha.'; END IF;
    END IF;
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
    v_sub := v_sub + CASE WHEN pr.sold_by_weight THEN round(pr.price_cents * (it->>'weight_g')::int / 1000.0)::bigint ELSE v_unit * v_qty END;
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

  -- totem: CPF obrigatório (válido)
  v_doc := nullif(regexp_replace(coalesce(p->>'customer_doc', ''), '\D', '', 'g'), '');
  IF pt.kind = 'totem' AND (v_doc IS NULL OR length(v_doc) <> 11 OR NOT _recad_cpf_ok(v_doc)) THEN RAISE EXCEPTION 'Digite um CPF válido.'; END IF;

  -- 2) confere os pagamentos
  IF jsonb_typeof(p->'payments') <> 'array' OR (jsonb_array_length(p->'payments') = 0 AND v_total > 0) THEN RAISE EXCEPTION 'Informe o pagamento.'; END IF;
  FOR pay IN SELECT x FROM jsonb_array_elements(p->'payments') x LOOP
    IF (pay->>'amount_cents')::bigint IS NULL OR (pay->>'amount_cents')::bigint <= 0 THEN RAISE EXCEPTION 'Valor de pagamento inválido.'; END IF;
    IF pay->>'method' = 'cartao_parque' AND v_has_recarga THEN RAISE EXCEPTION 'Recarga não se paga com o próprio saldo do cartão.'; END IF;
    IF pay->>'method' LIKE 'tef_%' AND NOT st.tef_enabled THEN RAISE EXCEPTION 'TEF desligado nas configurações do PDV.'; END IF;
    IF pay->>'method' LIKE 'tef_%' AND coalesce(btrim(pay->'tef'->>'nsu'), '') = '' THEN RAISE EXCEPTION 'TEF sem NSU: a transação não foi aprovada no pinpad.'; END IF;
    IF pt.kind = 'totem' THEN
      -- no totem só cartão (TEF) ou Pix CONFERIDO no ASAAS (pdv_totem_pix pago pelo servidor, deste caixa, valor igual, não usado)
      IF pay->>'method' NOT IN ('tef_debito', 'tef_credito', 'pix') THEN RAISE EXCEPTION 'No totem o pagamento é só cartão ou Pix.'; END IF;
      IF pay->>'method' = 'pix' THEN
        SELECT * INTO v_tp FROM pdv_totem_pix WHERE id = nullif(pay->>'totem_pix_id', '')::uuid AND org_id = v_org FOR UPDATE;
        IF NOT FOUND OR v_tp.status <> 'pago' OR v_tp.sale_id IS NOT NULL OR v_tp.session_id <> s.id OR v_tp.amount_cents <> (pay->>'amount_cents')::bigint THEN
          RAISE EXCEPTION 'Pix não confirmado para esta compra.';
        END IF;
      END IF;
    END IF;
    v_paid := v_paid + (pay->>'amount_cents')::bigint;
  END LOOP;
  IF v_paid <> v_total THEN RAISE EXCEPTION 'Pagamentos (R$ %) diferentes do total (R$ %).', replace(to_char(v_paid / 100.0, 'FM999990.00'), '.', ','), replace(to_char(v_total / 100.0, 'FM999990.00'), '.', ','); END IF;

  -- 3) grava
  v_num := st.last_sale_number + 1;
  UPDATE pdv_settings SET last_sale_number = v_num WHERE org_id = v_org;
  IF pt.kind = 'totem' AND v_disc > 0 THEN RAISE EXCEPTION 'Totem não dá desconto.'; END IF;
  INSERT INTO pdv_sales (org_id, number, point_id, session_id, subtotal_cents, discount_cents, total_cents, customer_name, customer_doc, created_by)
  VALUES (v_org, v_num, s.point_id, s.id, v_sub, v_disc, v_total, nullif(btrim(coalesce(p->>'customer_name', '')), ''), v_doc, auth.uid())
  RETURNING id INTO v_sale;

  FOR it IN SELECT x FROM jsonb_array_elements(p->'items') x LOOP
    SELECT * INTO pr FROM pdv_products WHERE id = (it->>'product_id')::uuid;
    v_qty := coalesce((it->>'qty')::int, 1);
    v_unit := CASE WHEN pr.kind = 'recarga' THEN (it->>'amount_cents')::bigint ELSE pr.price_cents END;
    v_g := CASE WHEN pr.sold_by_weight THEN (it->>'weight_g')::int END;
    v_line := CASE WHEN pr.sold_by_weight THEN round(pr.price_cents * v_g / 1000.0)::bigint ELSE v_unit * v_qty END;
    v_date := CASE WHEN pr.kind IN ('day_use', 'estacionamento') THEN coalesce((it->>'visit_date')::date, v_today) END;
    v_card := NULL; v_pick := NULL;
    IF pt.kind = 'totem' THEN v_src := _pdv_totem_source(pt, pr); IF v_src.kind = 'quiosque' THEN v_pick := v_src.id; END IF; END IF;
    IF pr.kind = 'recarga' THEN
      v_code := _pdv_card_code(it->>'card_code');
      INSERT INTO pdv_cards (org_id, code, holder_name, created_by) VALUES (v_org, v_code, nullif(btrim(coalesce(it->>'holder_name', '')), ''), auth.uid())
      ON CONFLICT (org_id, code) DO NOTHING;
      SELECT * INTO v_card FROM pdv_cards WHERE org_id = v_org AND code = v_code;
      IF v_card.status <> 'ativo' THEN RAISE EXCEPTION 'Cartão % bloqueado.', v_code; END IF;
    END IF;
    INSERT INTO pdv_sale_items (org_id, sale_id, product_id, kind, description, qty, unit_cents, total_cents, visit_date, card_id, weight_g, pickup_point_id)
    VALUES (v_org, v_sale, pr.id, pr.kind, pr.name || CASE WHEN pr.kind = 'recarga' THEN ' — cartão ' || v_code ELSE '' END,
            v_qty, v_unit, v_line, v_date, v_card.id, v_g, v_pick)
    RETURNING id INTO v_item;
    -- estoque (só produto com controle ligado; por peso baixa em gramas). Pode ficar negativo: a venda não trava o caixa, a tela avisa.
    IF pr.track_stock THEN
      UPDATE pdv_products SET stock_qty = stock_qty - coalesce(v_g, v_qty) WHERE id = pr.id RETURNING stock_qty INTO v_bal;
      INSERT INTO pdv_stock_moves (org_id, product_id, kind, delta, balance_after, sale_id, created_by)
      VALUES (v_org, pr.id, 'venda', -coalesce(v_g, v_qty), v_bal, v_sale, auth.uid());
      v_stock := v_stock || jsonb_build_object('product', pr.name, 'stock', v_bal);
    END IF;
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
    IF pt.kind = 'totem' AND pay->>'method' = 'pix' THEN
      UPDATE pdv_totem_pix SET status = 'usado', sale_id = v_sale WHERE id = (pay->>'totem_pix_id')::uuid;
    END IF;
    INSERT INTO pdv_payments (org_id, sale_id, method, amount_cents, received_cents, change_cents, card_id, tef_nsu, tef_auth, tef_brand, tef_installments, tef_receipt)
    VALUES (v_org, v_sale, pay->>'method', v_cash_due, v_recv, CASE WHEN pay->>'method' = 'dinheiro' THEN v_recv - v_cash_due ELSE 0 END, v_card.id,
            left(nullif(btrim(pay->'tef'->>'nsu'), ''), 40), left(nullif(btrim(pay->'tef'->>'auth'), ''), 40), left(nullif(btrim(pay->'tef'->>'brand'), ''), 40),
            nullif(pay->'tef'->>'installments', '')::smallint, left(pay->'tef'->>'receipt', 4000));
  END LOOP;

  RETURN jsonb_build_object('sale_id', v_sale, 'number', v_num, 'total_cents', v_total, 'change_cents', v_change, 'tickets', v_tickets, 'cards', v_cards, 'stock', v_stock);
END $$;

-- O totem abre o próprio caixa (sem fundo de troco: não recebe dinheiro)
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_sale_create(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_point_save(uuid, jsonb) TO authenticated;

SELECT 'totem: ' || count(*) || ' ponto(s) do tipo totem' FROM whatsapp_hub.pdv_points WHERE kind = 'totem';
NOTIFY pgrst, 'reload schema';
