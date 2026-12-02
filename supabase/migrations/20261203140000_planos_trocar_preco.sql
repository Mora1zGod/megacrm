-- Trocar o valor de preços de plano publicado num passo só (02/12/2026).
-- Antes: "Encerrar" cada linha e depois "Incluir" cada uma (6 vezes no PRIME); incluir antes de encerrar dava "Já existe preço…".
-- soc_plan_price_change(plano, vale_de, [{price_id, price_cents}], nota): para cada linha, encerra no dia ANTERIOR a "vale de" e cria a nova
-- (mesmo lote/pessoas) a partir de "vale de". Tudo numa transação: se uma linha falhar, nenhuma muda.
-- SECURITY INVOKER: valem o RLS (socios.plans) e os triggers de sempre (quem já contratou guarda o preço; histórico em soc_plan_events).
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_plan_price_change(p_plan uuid, p_from date, p_items jsonb, p_note text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  it jsonb; r soc_plan_prices%ROWTYPE; v_cents bigint; v_n int := 0;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF NOT (SELECT has_perm('socios.plans')) THEN RAISE EXCEPTION 'Seu perfil não permite alterar preços de planos.'; END IF;
  IF p_from IS NULL THEN RAISE EXCEPTION 'Informe a partir de quando vale o novo valor.'; END IF;
  IF p_from < (now() AT TIME ZONE 'America/Rio_Branco')::date THEN RAISE EXCEPTION 'O novo valor não pode começar no passado.'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Nenhum valor para alterar.'; END IF;
  IF jsonb_array_length(p_items) > 60 THEN RAISE EXCEPTION 'Valores demais de uma vez.'; END IF;
  IF length(v_note) > 300 THEN v_note := left(v_note, 300); END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO r FROM soc_plan_prices WHERE id = (it->>'price_id')::uuid AND plan_id = p_plan FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Preço não encontrado neste plano.'; END IF;
    v_cents := (it->>'price_cents')::bigint;
    IF v_cents IS NULL OR v_cents <= 0 OR v_cents > 100000000 THEN RAISE EXCEPTION 'Valor inválido (lote %, % pessoa(s)).', coalesce(r.lote::text, '—'), coalesce(r.people::text, '—'); END IF;
    IF v_cents = r.price_cents THEN CONTINUE; END IF;
    IF r.valid_to IS NOT NULL AND r.valid_to < p_from THEN
      RAISE EXCEPTION 'O preço do lote %, % pessoa(s) já termina antes dessa data.', coalesce(r.lote::text, '—'), coalesce(r.people::text, '—');
    END IF;
    IF p_from <= r.valid_from THEN
      RAISE EXCEPTION 'O novo valor tem de começar depois de % (início do preço atual do lote %, % pessoa(s)).',
        to_char(r.valid_from, 'DD/MM/YYYY'), coalesce(r.lote::text, '—'), coalesce(r.people::text, '—');
    END IF;
    UPDATE soc_plan_prices SET valid_to = p_from - 1 WHERE id = r.id;
    INSERT INTO soc_plan_prices (plan_id, lote, people, price_cents, valid_from, valid_to, note)
    VALUES (p_plan, r.lote, r.people, v_cents, p_from, r.valid_to,
            coalesce(v_note, 'Novo valor (antes ' || to_char(r.price_cents / 100.0, 'FM999G999G990D00') || ')'));
    v_n := v_n + 1;
  END LOOP;
  IF v_n = 0 THEN RAISE EXCEPTION 'Nenhum valor mudou.'; END IF;
  RETURN v_n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_plan_price_change(uuid, date, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_plan_price_change(uuid, date, jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
SELECT 'troca de preço instalada' AS situacao;
