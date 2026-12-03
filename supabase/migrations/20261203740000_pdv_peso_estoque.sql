-- ============================================================================
-- PDV: produto por PESO (sorvete a quilo), ESTOQUE por produto e produto só em quiosques escolhidos (03/12/2026).
-- * pdv_products.sold_by_weight: preço = por kg; a venda manda weight_g (gramas) e o total = preço × g / 1000 (arredondado).
-- * pdv_products.track_stock + stock_qty (em unidades; produto por peso em gramas) + pdv_stock_moves (extrato: venda, cancelamento,
--   ajuste, entrada). A venda baixa e o cancelamento devolve. Estoque pode ficar negativo (o caixa não trava; a tela avisa).
-- * pdv_products.point_ids: NULL = todos os pontos do tipo; lista = só esses pontos (ex.: picolé só no AMAI MIX).
-- * pdv_stock_adjust(produto, quantidade, tipo, motivo) — pdv.manage.
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub, extensions, public;

ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS sold_by_weight boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS track_stock boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS stock_qty bigint NOT NULL DEFAULT 0;
ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS stock_unit text NOT NULL DEFAULT 'un' CHECK (stock_unit IN ('un', 'g'));
ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS point_ids uuid[];
ALTER TABLE whatsapp_hub.pdv_sale_items ADD COLUMN IF NOT EXISTS weight_g integer CHECK (weight_g IS NULL OR weight_g BETWEEN 1 AND 20000);

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_stock_moves (
  id            bigserial PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES whatsapp_hub.pdv_products(id),
  kind          text NOT NULL CHECK (kind IN ('venda', 'cancelamento', 'ajuste', 'entrada')),
  delta         bigint NOT NULL,
  balance_after bigint NOT NULL,
  sale_id       uuid REFERENCES whatsapp_hub.pdv_sales(id),
  reason        text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_stock_moves_prod_idx ON whatsapp_hub.pdv_stock_moves (product_id, created_at DESC);
ALTER TABLE whatsapp_hub.pdv_stock_moves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.pdv_stock_moves FROM anon, authenticated;
GRANT SELECT ON whatsapp_hub.pdv_stock_moves TO authenticated;
GRANT ALL ON whatsapp_hub.pdv_stock_moves TO service_role;
DROP POLICY IF EXISTS pdv_stock_moves_sel ON whatsapp_hub.pdv_stock_moves;
CREATE POLICY pdv_stock_moves_sel ON whatsapp_hub.pdv_stock_moves FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active())
         AND ((SELECT whatsapp_hub.has_perm('pdv.view')) OR (SELECT whatsapp_hub.has_perm('pdv.sell'))));

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_stock_adjust(p_product uuid, p_qty bigint, p_kind text, p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v_bal bigint;
BEGIN
  IF p_kind NOT IN ('ajuste', 'entrada') THEN RAISE EXCEPTION 'Tipo inválido.'; END IF;
  IF p_qty IS NULL OR p_qty = 0 THEN RAISE EXCEPTION 'Informe a quantidade.'; END IF;
  IF p_kind = 'entrada' AND p_qty < 0 THEN RAISE EXCEPTION 'Entrada é sempre positiva.'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Explique o motivo (ex.: contagem, nota fiscal).'; END IF;
  UPDATE pdv_products SET stock_qty = stock_qty + p_qty, track_stock = true WHERE id = p_product AND org_id = v_org RETURNING stock_qty INTO v_bal;
  IF v_bal IS NULL THEN RAISE EXCEPTION 'Produto não encontrado.'; END IF;
  INSERT INTO pdv_stock_moves (org_id, product_id, kind, delta, balance_after, reason, created_by) VALUES (v_org, p_product, p_kind, p_qty, v_bal, btrim(p_reason), auth.uid());
  RETURN v_bal;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.pdv_stock_adjust(uuid, bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_stock_adjust(uuid, bigint, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_product_save(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v_id uuid; v_kinds text[]; v_pids uuid[];
BEGIN
  IF p ? 'point_kinds' THEN SELECT array_agg(x) INTO v_kinds FROM jsonb_array_elements_text(p->'point_kinds') x; END IF;
  IF jsonb_typeof(p->'point_ids') = 'array' THEN
    SELECT array_agg(x::uuid) INTO v_pids FROM jsonb_array_elements_text(p->'point_ids') x;
    IF EXISTS (SELECT 1 FROM unnest(v_pids) u WHERE NOT EXISTS (SELECT 1 FROM pdv_points WHERE id = u AND org_id = v_org)) THEN RAISE EXCEPTION 'Ponto de venda inválido.'; END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO pdv_products (org_id, name, kind, category, price_cents, point_kinds, point_ids, is_active, position, sold_by_weight, track_stock, stock_unit)
    VALUES (v_org, btrim(p->>'name'), coalesce(p->>'kind', 'produto'), nullif(btrim(p->>'category'), ''), coalesce((p->>'price_cents')::bigint, 0),
            coalesce(v_kinds, ARRAY['bilheteria']), v_pids, coalesce((p->>'is_active')::boolean, true), coalesce((p->>'position')::int, 0),
            coalesce((p->>'sold_by_weight')::boolean, false), coalesce((p->>'track_stock')::boolean, false), coalesce(nullif(p->>'stock_unit', ''), 'un'))
    RETURNING id INTO v_id;
  ELSE
    -- tipo não muda depois de criado (relatórios e ingressos dependem dele)
    UPDATE pdv_products SET name = coalesce(btrim(p->>'name'), name),
           category = CASE WHEN p ? 'category' THEN nullif(btrim(p->>'category'), '') ELSE category END,
           price_cents = coalesce((p->>'price_cents')::bigint, price_cents), point_kinds = coalesce(v_kinds, point_kinds),
           is_active = coalesce((p->>'is_active')::boolean, is_active), position = coalesce((p->>'position')::int, position),
           point_ids = CASE WHEN p ? 'point_ids' THEN v_pids ELSE point_ids END,
           sold_by_weight = coalesce((p->>'sold_by_weight')::boolean, sold_by_weight), track_stock = coalesce((p->>'track_stock')::boolean, track_stock),
           stock_unit = coalesce(nullif(p->>'stock_unit', ''), stock_unit), updated_at = now()
     WHERE id = p_id AND org_id = v_org RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Produto não encontrado.'; END IF;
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
  v_g int; v_line bigint; v_stock jsonb := '[]'::jsonb;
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
    IF NOT (pt.kind = ANY (pr.point_kinds)) OR (pr.point_ids IS NOT NULL AND NOT (pt.id = ANY (pr.point_ids))) THEN RAISE EXCEPTION '"%" não é vendido neste ponto.', pr.name; END IF;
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
    v_g := CASE WHEN pr.sold_by_weight THEN (it->>'weight_g')::int END;
    v_line := CASE WHEN pr.sold_by_weight THEN round(pr.price_cents * v_g / 1000.0)::bigint ELSE v_unit * v_qty END;
    v_date := CASE WHEN pr.kind IN ('day_use', 'estacionamento') THEN coalesce((it->>'visit_date')::date, v_today) END;
    v_card := NULL;
    IF pr.kind = 'recarga' THEN
      v_code := _pdv_card_code(it->>'card_code');
      INSERT INTO pdv_cards (org_id, code, holder_name, created_by) VALUES (v_org, v_code, nullif(btrim(coalesce(it->>'holder_name', '')), ''), auth.uid())
      ON CONFLICT (org_id, code) DO NOTHING;
      SELECT * INTO v_card FROM pdv_cards WHERE org_id = v_org AND code = v_code;
      IF v_card.status <> 'ativo' THEN RAISE EXCEPTION 'Cartão % bloqueado.', v_code; END IF;
    END IF;
    INSERT INTO pdv_sale_items (org_id, sale_id, product_id, kind, description, qty, unit_cents, total_cents, visit_date, card_id, weight_g)
    VALUES (v_org, v_sale, pr.id, pr.kind, pr.name || CASE WHEN pr.kind = 'recarga' THEN ' — cartão ' || v_code ELSE '' END,
            v_qty, v_unit, v_line, v_date, v_card.id, v_g)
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
    INSERT INTO pdv_payments (org_id, sale_id, method, amount_cents, received_cents, change_cents, card_id, tef_nsu, tef_auth, tef_brand, tef_installments, tef_receipt)
    VALUES (v_org, v_sale, pay->>'method', v_cash_due, v_recv, CASE WHEN pay->>'method' = 'dinheiro' THEN v_recv - v_cash_due ELSE 0 END, v_card.id,
            left(nullif(btrim(pay->'tef'->>'nsu'), ''), 40), left(nullif(btrim(pay->'tef'->>'auth'), ''), 40), left(nullif(btrim(pay->'tef'->>'brand'), ''), 40),
            nullif(pay->'tef'->>'installments', '')::smallint, left(pay->'tef'->>'receipt', 4000));
  END LOOP;

  RETURN jsonb_build_object('sale_id', v_sale, 'number', v_num, 'total_cents', v_total, 'change_cents', v_change, 'tickets', v_tickets, 'cards', v_cards, 'stock', v_stock);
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
  -- devolve o estoque do que a venda baixou
  FOR r IN SELECT product_id, -delta AS back FROM pdv_stock_moves WHERE sale_id = p_sale AND kind = 'venda' LOOP
    UPDATE pdv_products SET stock_qty = stock_qty + r.back WHERE id = r.product_id;
    INSERT INTO pdv_stock_moves (org_id, product_id, kind, delta, balance_after, sale_id, created_by)
    SELECT v_org, r.product_id, 'cancelamento', r.back, stock_qty, p_sale, auth.uid() FROM pdv_products WHERE id = r.product_id;
  END LOOP;
  UPDATE pdv_sales SET status = 'cancelada', canceled_by = auth.uid(), canceled_at = now(), cancel_reason = btrim(p_reason) WHERE id = p_sale;
END $$;


NOTIFY pgrst, 'reload schema';
