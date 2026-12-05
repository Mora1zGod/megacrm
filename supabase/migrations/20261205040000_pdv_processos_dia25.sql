-- =============================================================================
-- PDV: processos do dia a dia que faltavam para a abertura (05/12/2026, pedido do Gabriel: "essas pendências do dia 25 era bom nós fazer").
-- 1) Caixa esquecido aberto: o supervisor fecha o caixa de outra pessoa (pdv_session_force_close, com contagem e motivo) e a tela avisa
--    caixa aberto há mais de pdv_settings.session_max_hours (padrão 12 h).
-- 2) Gaveta cheia: pdv_cash_alert(sessão) diz só SIM/NÃO (o operador continua sem ver o esperado) quando o dinheiro passa de
--    pdv_settings.cash_alert_cents (padrão R$ 1.000; 0 = desligado) → a tela pede sangria.
-- 3) Devolver o saldo do cartão do parque (pdv_card_refund): em dinheiro (sai da gaveta = movimento 'devolucao') ou Pix (fica "a pagar"
--    para o financeiro em pdv_card_refunds); sempre com o supervisor (cartão ou PIN) do mesmo valor, salvo quem gerencia o PDV.
-- 4) Remarcar ingresso (pdv_ticket_reschedule): mesmo QR, data nova (hoje até dayuse_days_ahead), confere a lotação, supervisor; vale
--    também para ingresso de data que já passou e não foi usado. Histórico em pdv_ticket_events. As catracas tiram/põem o QR sozinhas.
-- 5) Entrada liberada "na mão" (pdv_manual_entry): pessoas + motivo + supervisor, fica registrada e conta na lotação do Day Use.
-- 6) Pedidos do quiosque (pdv_orders / pdv_order_deliver): o que foi comprado no totem para retirar no quiosque (e, se o ponto quiser,
--    as vendas do próprio balcão) até alguém marcar "Entregue".
-- 7) pdv_settings.block_no_stock: com estoque controlado, venda que deixaria o produto negativo é recusada ("acabou").
-- Idempotente. Funções existentes mudam por trechos (pg_temp._patch) — se produção divergir, para com "trecho não encontrado".
-- =============================================================================
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'processos dia 25: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- ---------------------------------------------------------------- colunas e tabelas
ALTER TABLE pdv_settings ADD COLUMN IF NOT EXISTS session_max_hours int NOT NULL DEFAULT 12;
ALTER TABLE pdv_settings ADD COLUMN IF NOT EXISTS cash_alert_cents bigint NOT NULL DEFAULT 100000;
ALTER TABLE pdv_settings ADD COLUMN IF NOT EXISTS block_no_stock boolean NOT NULL DEFAULT false;
ALTER TABLE pdv_settings DROP CONSTRAINT IF EXISTS pdv_settings_session_max_hours_check;
ALTER TABLE pdv_settings ADD CONSTRAINT pdv_settings_session_max_hours_check CHECK (session_max_hours BETWEEN 1 AND 72);
ALTER TABLE pdv_settings DROP CONSTRAINT IF EXISTS pdv_settings_cash_alert_cents_check;
ALTER TABLE pdv_settings ADD CONSTRAINT pdv_settings_cash_alert_cents_check CHECK (cash_alert_cents >= 0);

ALTER TABLE pdv_sessions ADD COLUMN IF NOT EXISTS force_closed boolean NOT NULL DEFAULT false;
ALTER TABLE pdv_points ADD COLUMN IF NOT EXISTS kds_counter boolean NOT NULL DEFAULT false;
ALTER TABLE pdv_sale_items ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE pdv_sale_items ADD COLUMN IF NOT EXISTS delivered_by uuid;

ALTER TABLE pdv_sup_auths DROP CONSTRAINT IF EXISTS pdv_sup_auths_action_check;
ALTER TABLE pdv_sup_auths ADD CONSTRAINT pdv_sup_auths_action_check
  CHECK (action IN ('cancelar', 'desconto', 'fechamento', 'devolucao', 'remarcar', 'entrada'));
ALTER TABLE pdv_cash_moves DROP CONSTRAINT IF EXISTS pdv_cash_moves_kind_check;
ALTER TABLE pdv_cash_moves ADD CONSTRAINT pdv_cash_moves_kind_check CHECK (kind IN ('sangria', 'suprimento', 'devolucao'));
ALTER TABLE pdv_card_moves DROP CONSTRAINT IF EXISTS pdv_card_moves_kind_check;
ALTER TABLE pdv_card_moves ADD CONSTRAINT pdv_card_moves_kind_check
  CHECK (kind IN ('carga', 'consumo', 'estorno_carga', 'estorno_consumo', 'ajuste', 'transf_saida', 'transf_entrada', 'devolucao'));

CREATE TABLE IF NOT EXISTS pdv_card_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  card_id uuid NOT NULL REFERENCES pdv_cards(id),
  session_id uuid REFERENCES pdv_sessions(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  method text NOT NULL CHECK (method IN ('dinheiro', 'pix')),
  pix_key text CHECK (pix_key IS NULL OR length(pix_key) <= 120),
  customer_name text CHECK (customer_name IS NULL OR length(customer_name) <= 120),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  authorized_by uuid, auth_method text,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz, paid_by uuid
);
CREATE INDEX IF NOT EXISTS pdv_card_refunds_org_idx ON pdv_card_refunds (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pdv_ticket_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  ticket_id uuid NOT NULL REFERENCES pdv_tickets(id),
  kind text NOT NULL CHECK (kind IN ('remarcado')),
  from_date date, to_date date,
  reason text CHECK (reason IS NULL OR length(reason) <= 300),
  authorized_by uuid, auth_method text,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_ticket_events_ticket_idx ON pdv_ticket_events (ticket_id);

CREATE TABLE IF NOT EXISTS pdv_manual_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  day date NOT NULL,
  people int NOT NULL CHECK (people BETWEEN 1 AND 50),
  kind text NOT NULL CHECK (kind IN ('cortesia', 'problema_ingresso', 'socio', 'outro')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  point_id uuid REFERENCES pdv_points(id),
  authorized_by uuid, auth_method text,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_manual_entries_day_idx ON pdv_manual_entries (org_id, day);

-- leitura no padrão das outras tabelas do PDV (escrita só pelas funções)
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pdv_card_refunds', 'pdv_ticket_events', 'pdv_manual_entries'] LOOP
    EXECUTE format('ALTER TABLE whatsapp_hub.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON whatsapp_hub.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON whatsapp_hub.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON whatsapp_hub.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON whatsapp_hub.%I', t || '_sel', t);
    EXECUTE format($p$CREATE POLICY %I ON whatsapp_hub.%I FOR SELECT TO authenticated USING (
      org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active())
      AND ((SELECT whatsapp_hub.has_perm('pdv.view')) OR (SELECT whatsapp_hub.has_perm('pdv.sell'))))$p$, t || '_sel', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- autorização: ações novas
SELECT pg_temp._patch('whatsapp_hub.pdv_sup_authorize(text,bigint,uuid,text,text)',
$o$IF p_action NOT IN ('cancelar', 'desconto', 'fechamento') THEN$o$,
$n$IF p_action NOT IN ('cancelar', 'desconto', 'fechamento', 'devolucao', 'remarcar', 'entrada') THEN$n$);

-- quem gerencia o PDV passa direto; os outros precisam do vale do supervisor desta ação (e do valor, quando há valor)
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_sup_or_mgr(p_org uuid, p_auth uuid, p_action text, p_amount bigint, OUT by_id uuid, OUT how text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE a pdv_sup_auths%ROWTYPE;
BEGIN
  IF has_perm('pdv.manage') THEN by_id := auth.uid(); how := 'gerente'; RETURN; END IF;
  IF p_auth IS NULL THEN RAISE EXCEPTION 'Precisa da autorização do supervisor (cartão ou PIN).'; END IF;
  a := _pdv_sup_take(p_org, p_auth, p_action, p_amount);
  by_id := a.supervisor_id; how := a.method;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_sup_or_mgr(uuid, uuid, text, bigint) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- resumo do caixa: devolução em dinheiro sai da gaveta
SELECT pg_temp._patch('whatsapp_hub._pdv_session_summary(uuid)',
$o$DECLARE s pdv_sessions%ROWTYPE; v_cash bigint; v_sup bigint; v_san bigint;$o$,
$n$DECLARE s pdv_sessions%ROWTYPE; v_cash bigint; v_sup bigint; v_san bigint; v_dev bigint;$n$);
SELECT pg_temp._patch('whatsapp_hub._pdv_session_summary(uuid)',
$o$    INTO v_sup, v_san FROM pdv_cash_moves WHERE session_id = p_session;$o$,
$n$    INTO v_sup, v_san FROM pdv_cash_moves WHERE session_id = p_session;
  SELECT coalesce(sum(amount_cents), 0) INTO v_dev FROM pdv_cash_moves WHERE session_id = p_session AND kind = 'devolucao';$n$);
SELECT pg_temp._patch('whatsapp_hub._pdv_session_summary(uuid)',
$o$'expected_cash_cents', s.opening_cents + v_cash + v_sup - v_san,$o$,
$n$'expected_cash_cents', s.opening_cents + v_cash + v_sup - v_san - v_dev, 'devolucao_cents', v_dev,$n$);

-- ---------------------------------------------------------------- configurações
SELECT pg_temp._patch('whatsapp_hub.pdv_settings_save(jsonb)',
$o$    updated_at = now()$o$,
$n$    session_max_hours = CASE WHEN p ? 'session_max_hours' THEN least(72, greatest(1, coalesce((p->>'session_max_hours')::int, 12))) ELSE session_max_hours END,
    cash_alert_cents = CASE WHEN p ? 'cash_alert_cents' THEN greatest(0, coalesce((p->>'cash_alert_cents')::bigint, 0)) ELSE cash_alert_cents END,
    block_no_stock = CASE WHEN p ? 'block_no_stock' THEN coalesce((p->>'block_no_stock')::boolean, false) ELSE block_no_stock END,
    updated_at = now()$n$);

-- ---------------------------------------------------------------- 1) supervisor fecha o caixa de outra pessoa
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_session_force_close(p_session uuid, p_counted_cents bigint, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); s pdv_sessions%ROWTYPE; v_sum jsonb; v_diff bigint;
BEGIN
  SELECT * INTO s FROM pdv_sessions WHERE id = p_session AND org_id = v_org FOR UPDATE;
  IF NOT FOUND OR s.status <> 'aberto' THEN RAISE EXCEPTION 'Caixa já fechado.'; END IF;
  IF p_counted_cents IS NULL OR p_counted_cents < 0 THEN RAISE EXCEPTION 'Conte o dinheiro da gaveta e informe o valor.'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'Explique por que o caixa está sendo fechado pelo supervisor.'; END IF;
  v_sum := _pdv_session_summary(p_session);
  v_diff := p_counted_cents - (v_sum->>'expected_cash_cents')::bigint;
  UPDATE pdv_sessions SET status = 'fechado', closed_by = auth.uid(), closed_at = now(), counted_cents = p_counted_cents,
         expected_cents = (v_sum->>'expected_cash_cents')::bigint, summary = v_sum, force_closed = true,
         notes = left('Fechado pelo supervisor: ' || btrim(p_reason), 500), diff_authorized_by = auth.uid(), diff_auth_method = 'gerente'
   WHERE id = p_session;
  RETURN v_sum || jsonb_build_object('ok', true, 'counted_cents', p_counted_cents, 'difference_cents', v_diff);
END $$;

-- ---------------------------------------------------------------- 2) gaveta cheia (só sim/não para quem vende)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_cash_alert(p_session uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); v_lim bigint; v_exp bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = p_session AND org_id = v_org AND status = 'aberto') THEN RETURN jsonb_build_object('alert', false); END IF;
  v_lim := coalesce((SELECT cash_alert_cents FROM pdv_settings WHERE org_id = v_org), 100000);
  IF v_lim <= 0 THEN RETURN jsonb_build_object('alert', false); END IF;
  v_exp := (_pdv_session_summary(p_session)->>'expected_cash_cents')::bigint;
  RETURN jsonb_build_object('alert', v_exp > v_lim);
END $$;

-- ---------------------------------------------------------------- 3) devolver o saldo do cartão
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_card_refund(p_session uuid, p_code text, p_amount bigint, p_method text, p_reason text, p_auth uuid, p jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); c pdv_cards%ROWTYPE; v_bal bigint; v_id uuid; v_by uuid; v_how text;
        v_pix text := nullif(btrim(coalesce(p->>'pix_key', '')), ''); v_name text := nullif(btrim(coalesce(p->>'customer_name', '')), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = p_session AND org_id = v_org AND status = 'aberto') THEN RAISE EXCEPTION 'Abra o caixa para devolver saldo.'; END IF;
  SELECT * INTO c FROM pdv_cards WHERE org_id = v_org AND code = _pdv_card_code(p_code) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cartão não encontrado.'; END IF;
  IF p_method NOT IN ('dinheiro', 'pix') THEN RAISE EXCEPTION 'Devolução só em dinheiro ou Pix.'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Informe o valor a devolver.'; END IF;
  IF p_amount > c.balance_cents THEN RAISE EXCEPTION 'Valor maior que o saldo do cartão.'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'Explique o motivo da devolução.'; END IF;
  IF p_method = 'pix' AND (v_pix IS NULL OR length(v_pix) < 5) THEN RAISE EXCEPTION 'Informe a chave Pix do cliente.'; END IF;
  SELECT by_id, how INTO v_by, v_how FROM _pdv_sup_or_mgr(v_org, p_auth, 'devolucao', p_amount);
  v_bal := _pdv_card_move(c.id, 'devolucao', -p_amount, NULL, p_session,
                          'Devolução em ' || CASE WHEN p_method = 'pix' THEN 'Pix' ELSE 'dinheiro' END || ' · ' || btrim(p_reason));
  INSERT INTO pdv_card_refunds (org_id, card_id, session_id, amount_cents, method, pix_key, customer_name, reason, authorized_by, auth_method)
  VALUES (v_org, c.id, p_session, p_amount, p_method, v_pix, coalesce(v_name, c.holder_name), btrim(p_reason), v_by, v_how)
  RETURNING id INTO v_id;
  IF p_method = 'dinheiro' THEN
    INSERT INTO pdv_cash_moves (org_id, session_id, kind, amount_cents, reason, created_by)
    VALUES (v_org, p_session, 'devolucao', p_amount, left('Devolução do cartão ' || c.code || ' · ' || btrim(p_reason), 200), auth.uid());
  END IF;
  RETURN jsonb_build_object('refund_id', v_id, 'code', c.code, 'amount_cents', p_amount, 'method', p_method, 'balance_cents', v_bal);
END $$;

-- financeiro marca o Pix como pago
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_card_refund_paid(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage');
BEGIN
  UPDATE pdv_card_refunds SET paid_at = now(), paid_by = auth.uid() WHERE id = p_id AND org_id = v_org AND method = 'pix' AND paid_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Devolução não encontrada ou já paga.'; END IF;
END $$;

-- ---------------------------------------------------------------- 4) remarcar ingresso
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_ticket_reschedule(p_code text, p_date date, p_reason text, p_auth uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); t pdv_tickets%ROWTYPE; st pdv_settings%ROWTYPE; v_used int; v_by uuid; v_how text;
        v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  SELECT * INTO st FROM pdv_settings WHERE org_id = v_org FOR UPDATE;   -- serializa com as vendas (lotação)
  SELECT * INTO t FROM pdv_tickets WHERE org_id = v_org AND code = regexp_replace(coalesce(p_code, ''), '\D', '', 'g') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ingresso não encontrado.'; END IF;
  IF t.status = 'usado' THEN RAISE EXCEPTION 'Este ingresso já foi usado em %.', to_char(t.used_at AT TIME ZONE 'America/Rio_Branco', 'DD/MM HH24:MI'); END IF;
  IF t.status <> 'valido' THEN RAISE EXCEPTION 'Ingresso cancelado.'; END IF;
  IF p_date IS NULL OR p_date < v_today OR p_date > v_today + coalesce(st.dayuse_days_ahead, 30) THEN
    RAISE EXCEPTION 'Escolha uma data entre hoje e %.', to_char(v_today + coalesce(st.dayuse_days_ahead, 30), 'DD/MM');
  END IF;
  IF p_date = t.visit_date THEN RAISE EXCEPTION 'O ingresso já é para essa data.'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'Explique o motivo da troca de data.'; END IF;
  IF t.kind = 'day_use' AND st.dayuse_daily_capacity IS NOT NULL THEN
    SELECT count(*) INTO v_used FROM pdv_tickets WHERE org_id = v_org AND kind = 'day_use' AND visit_date = p_date AND status IN ('valido', 'usado');
    v_used := v_used + coalesce((SELECT sum(people) FROM pdv_manual_entries WHERE org_id = v_org AND day = p_date), 0)::int;
    IF v_used + 1 > st.dayuse_daily_capacity THEN RAISE EXCEPTION 'Day Use de % lotado.', to_char(p_date, 'DD/MM'); END IF;
  END IF;
  SELECT by_id, how INTO v_by, v_how FROM _pdv_sup_or_mgr(v_org, p_auth, 'remarcar', NULL);
  UPDATE pdv_tickets SET visit_date = p_date WHERE id = t.id;
  INSERT INTO pdv_ticket_events (org_id, ticket_id, kind, from_date, to_date, reason, authorized_by, auth_method)
  VALUES (v_org, t.id, 'remarcado', t.visit_date, p_date, btrim(p_reason), v_by, v_how);
  RETURN jsonb_build_object('ok', true, 'ticket_id', t.id, 'sale_id', t.sale_id, 'kind', t.kind, 'from', t.visit_date, 'to', p_date);
END $$;

-- catracas: data trocada = o QR sai de onde estava hoje (fila urgente) e as catracas conferem de novo
CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_ticket_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE r record; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  IF TG_OP = 'UPDATE' AND ((OLD.status = 'valido' AND NEW.status <> 'valido') OR (OLD.visit_date IS DISTINCT FROM NEW.visit_date AND NEW.visit_date <> v_today)) THEN
    FOR r IN SELECT s.device_id FROM pdv_gate_state s WHERE s.org_id = NEW.org_id AND s.code = NEW.code LOOP
      INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
      VALUES (NEW.org_id, r.device_id, CASE WHEN NEW.kind = 'day_use' THEN 'gate_qr_del' ELSE 'park_qr_del' END, 'destroy_objects', jsonb_build_object(
        'object', 'qrcodes', 'where', jsonb_build_object('qrcodes', jsonb_build_object('id', NEW.code::bigint))));
      DELETE FROM pdv_gate_state WHERE device_id = r.device_id AND code = NEW.code;
    END LOOP;
  END IF;
  IF NEW.visit_date = v_today OR (TG_OP = 'UPDATE' AND OLD.visit_date = v_today) THEN
    UPDATE ponto_devices SET gate_synced_at = NULL
     WHERE org_id = NEW.org_id AND gate_sync AND gate_synced_at IS NOT NULL
       AND purpose = CASE WHEN NEW.kind = 'day_use' THEN 'catraca' ELSE 'estacionamento' END;
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_ticket_gate() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_pdv_ticket_gate ON whatsapp_hub.pdv_tickets;
CREATE TRIGGER zz_pdv_ticket_gate AFTER INSERT OR UPDATE OF status, visit_date ON whatsapp_hub.pdv_tickets
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._pdv_ticket_gate();

-- consulta do ingresso (para a tela de remarcar) — não marca como usado
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_ticket_info(p_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); t pdv_tickets%ROWTYPE; v pdv_sales%ROWTYPE;
BEGIN
  SELECT * INTO t FROM pdv_tickets WHERE org_id = v_org AND code = regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;
  SELECT * INTO v FROM pdv_sales WHERE id = t.sale_id;
  RETURN jsonb_build_object('found', true, 'id', t.id, 'code', t.code, 'kind', t.kind, 'status', t.status, 'visit_date', t.visit_date,
    'used_at', t.used_at, 'sale_id', t.sale_id, 'sale_number', v.number, 'customer_name', v.customer_name,
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('from', e.from_date, 'to', e.to_date, 'reason', e.reason, 'at', e.created_at) ORDER BY e.created_at)
                         FROM pdv_ticket_events e WHERE e.ticket_id = t.id), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- 5) entrada liberada na mão
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_manual_entry(p_people int, p_kind text, p_reason text, p_auth uuid, p_point uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); v_by uuid; v_how text; v_id uuid; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
        v_cap int; v_used int;
BEGIN
  IF p_people IS NULL OR p_people < 1 OR p_people > 50 THEN RAISE EXCEPTION 'Quantas pessoas? (1 a 50)'; END IF;
  IF p_kind NOT IN ('cortesia', 'problema_ingresso', 'socio', 'outro') THEN RAISE EXCEPTION 'Escolha o tipo da liberação.'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'Explique o motivo da liberação.'; END IF;
  IF p_point IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pdv_points WHERE id = p_point AND org_id = v_org) THEN RAISE EXCEPTION 'Ponto inválido.'; END IF;
  SELECT by_id, how INTO v_by, v_how FROM _pdv_sup_or_mgr(v_org, p_auth, 'entrada', NULL);
  INSERT INTO pdv_manual_entries (org_id, day, people, kind, reason, point_id, authorized_by, auth_method)
  VALUES (v_org, v_today, p_people, p_kind, btrim(p_reason), p_point, v_by, v_how) RETURNING id INTO v_id;
  SELECT dayuse_daily_capacity INTO v_cap FROM pdv_settings WHERE org_id = v_org;
  SELECT count(*) INTO v_used FROM pdv_tickets WHERE org_id = v_org AND kind = 'day_use' AND visit_date = v_today AND status IN ('valido', 'usado');
  v_used := v_used + coalesce((SELECT sum(people) FROM pdv_manual_entries WHERE org_id = v_org AND day = v_today), 0)::int;
  RETURN jsonb_build_object('id', v_id, 'capacity', v_cap, 'used', v_used);
END $$;

-- lotação do Day Use na venda passa a contar as entradas liberadas na mão
SELECT pg_temp._patch('whatsapp_hub.pdv_sale_create(uuid,jsonb)',
$o$      SELECT count(*) INTO v_used FROM pdv_tickets WHERE org_id = v_org AND kind = 'day_use' AND visit_date = v_date AND status IN ('valido', 'usado');$o$,
$n$      SELECT count(*) INTO v_used FROM pdv_tickets WHERE org_id = v_org AND kind = 'day_use' AND visit_date = v_date AND status IN ('valido', 'usado');
      v_used := v_used + coalesce((SELECT sum(me.people) FROM pdv_manual_entries me WHERE me.org_id = v_org AND me.day = v_date), 0)::int;$n$);

-- ---------------------------------------------------------------- 7) bloquear venda sem estoque
SELECT pg_temp._patch('whatsapp_hub.pdv_sale_create(uuid,jsonb)',
$o$      UPDATE pdv_products SET stock_qty = stock_qty - coalesce(v_g, v_qty) WHERE id = pr.id RETURNING stock_qty INTO v_bal;$o$,
$n$      UPDATE pdv_products SET stock_qty = stock_qty - coalesce(v_g, v_qty) WHERE id = pr.id RETURNING stock_qty INTO v_bal;
      IF v_bal < 0 AND st.block_no_stock THEN
        RAISE EXCEPTION '"%" acabou: só % no estoque.', pr.name, greatest(v_bal + coalesce(v_g, v_qty), 0);
      END IF;$n$);

-- ---------------------------------------------------------------- 6) pedidos do quiosque
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_orders(p_point uuid, p_delivered boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := current_org_id(); pt pdv_points%ROWTYPE; v jsonb;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  SELECT * INTO pt FROM pdv_points WHERE id = p_point AND org_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ponto não encontrado.'; END IF;
  WITH it AS (
    SELECT i.*, s.number, s.created_at AS sale_at, s.customer_name, s.point_id AS sale_point
      FROM pdv_sale_items i JOIN pdv_sales s ON s.id = i.sale_id
     WHERE i.org_id = v_org AND s.status = 'concluida' AND s.created_at > now() - interval '18 hours'
       AND (i.pickup_point_id = pt.id OR (pt.kds_counter AND s.point_id = pt.id AND i.kind = 'produto' AND i.pickup_point_id IS NULL))
  ), g AS (
    SELECT it.sale_id, max(it.number) AS number, max(it.sale_at) AS sale_at, max(it.customer_name) AS customer_name,
           bool_or(it.sale_point <> pt.id) AS from_totem,
           max(it.delivered_at) FILTER (WHERE it.delivered_at IS NOT NULL) AS delivered_at, bool_and(it.delivered_at IS NOT NULL) AS done,
           jsonb_agg(jsonb_build_object('description', it.description, 'qty', it.qty, 'weight_g', it.weight_g) ORDER BY it.description) AS items
      FROM it GROUP BY it.sale_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('sale_id', g.sale_id, 'number', g.number, 'created_at', g.sale_at, 'customer_name', g.customer_name,
                                               'from_totem', g.from_totem, 'delivered_at', g.delivered_at, 'items', g.items)
                            ORDER BY g.sale_at), '[]'::jsonb)
    INTO v FROM g WHERE g.done = p_delivered;
  IF p_delivered THEN
    SELECT coalesce(jsonb_agg(x ORDER BY x->>'delivered_at' DESC), '[]'::jsonb) INTO v FROM (SELECT x FROM jsonb_array_elements(v) x LIMIT 200) y;
  END IF;
  RETURN jsonb_build_object('point', pt.name, 'kds_counter', pt.kds_counter, 'orders', v);
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_order_deliver(p_sale uuid, p_point uuid, p_undo boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.sell'); pt pdv_points%ROWTYPE;
BEGIN
  SELECT * INTO pt FROM pdv_points WHERE id = p_point AND org_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ponto não encontrado.'; END IF;
  UPDATE pdv_sale_items i SET delivered_at = CASE WHEN p_undo THEN NULL ELSE now() END, delivered_by = CASE WHEN p_undo THEN NULL ELSE auth.uid() END
    FROM pdv_sales s
   WHERE i.sale_id = p_sale AND s.id = i.sale_id AND i.org_id = v_org
     AND (i.pickup_point_id = pt.id OR (s.point_id = pt.id AND i.kind = 'produto' AND i.pickup_point_id IS NULL));
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado neste ponto.'; END IF;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_point_kds_set(p_point uuid, p_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage');
BEGIN
  UPDATE pdv_points SET kds_counter = coalesce(p_on, false) WHERE id = p_point AND org_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ponto não encontrado.'; END IF;
END $$;

-- ---------------------------------------------------------------- permissões das funções
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pdv_session_force_close(uuid,bigint,text)', 'pdv_cash_alert(uuid)', 'pdv_card_refund(uuid,text,bigint,text,text,uuid,jsonb)',
    'pdv_card_refund_paid(uuid)', 'pdv_ticket_reschedule(text,date,text,uuid)', 'pdv_ticket_info(text)',
    'pdv_manual_entry(int,text,text,uuid,uuid)', 'pdv_orders(uuid,boolean)', 'pdv_order_deliver(uuid,uuid,boolean)', 'pdv_point_kds_set(uuid,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION whatsapp_hub.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION whatsapp_hub.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
