-- =============================================================================
-- Planos: mudar o fim de preço que ainda não acabou, desarquivar e editar plano sem ninguém vinculado (04/12/2026, pedido do Gabriel:
-- "não consigo editar nem reativar planos desativados" — preço de 2 pessoas do AMAI PRIME com fim em 04/12 não dava para trocar).
--  1) _soc_price_bi: o fim de uma vigência que AINDA NÃO CHEGOU (hoje ou depois) pode mudar — encurtar até ontem ou voltar a "sem fim".
--     Fim que já passou continua travado (histórico).
--  2) soc_plan_price_change: o novo valor nasce "sem fim" (antes herdava o fim do preço antigo — trocar um preço de teste que acabava
--     hoje criava outro que também acabava hoje).
--  3) soc_plan_set_status: plano arquivado pode voltar para "fora de venda" (inativo) — Desarquivar; dali publica normalmente.
--  4) _soc_plan_bi: regra de contrato de plano publicado só fica travada se alguém já está vinculado (sócio ou pedido do site).
--     Plano sem ninguém (ex.: arquivados de importação) edita como rascunho.
-- Idempotente. Troca só trechos do texto ATUAL das funções (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'planos editar/reativar: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- 1) fim de vigência que ainda não chegou pode mudar
SELECT pg_temp._patch('whatsapp_hub._soc_price_bi()',
$old$    IF OLD.valid_to IS NOT NULL AND NEW.valid_to IS DISTINCT FROM OLD.valid_to AND v_status <> 'rascunho' THEN
      RAISE EXCEPTION 'Vigência já encerrada não se reabre.';
    END IF;$old$,
$new$    -- 04/12/2026: o fim que ainda não chegou (hoje ou depois) muda — encurtar até ontem ou voltar a "sem fim"; fim passado não muda
    IF OLD.valid_to IS NOT NULL AND NEW.valid_to IS DISTINCT FROM OLD.valid_to AND v_status <> 'rascunho'
       AND (OLD.valid_to < (now() AT TIME ZONE 'America/Rio_Branco')::date
            OR (NEW.valid_to IS NOT NULL AND NEW.valid_to < (now() AT TIME ZONE 'America/Rio_Branco')::date - 1)) THEN
      RAISE EXCEPTION 'Vigência já encerrada não se reabre (só dá para mudar o fim que ainda não chegou).';
    END IF;$new$);

-- 2) novo valor nasce sem fim
SELECT pg_temp._patch('whatsapp_hub.soc_plan_price_change(uuid,date,jsonb,text)',
$old$    VALUES (p_plan, r.lote, r.people, v_cents, p_from, r.valid_to,$old$,
$new$    VALUES (p_plan, r.lote, r.people, v_cents, p_from, NULL,   -- 04/12/2026: novo valor sem fim$new$);

-- 3) desarquivar (volta para fora de venda)
SELECT pg_temp._patch('whatsapp_hub.soc_plan_set_status(uuid,text,text)',
$old$  IF p.commercial_status = 'arquivado' THEN RAISE EXCEPTION 'Plano arquivado não volta. Duplique a versão.'; END IF;$old$,
$new$  IF p.commercial_status = 'arquivado' AND p_status <> 'inativo' THEN   -- 04/12/2026: desarquivar = volta para fora de venda
    RAISE EXCEPTION 'Plano arquivado volta primeiro para "fora de venda" (Desarquivar). Depois publique.';
  END IF;$new$);

-- 4) regra de contrato travada só com alguém vinculado
SELECT pg_temp._patch('whatsapp_hub._soc_plan_bi()',
$old$      IF OLD.commercial_status <> 'rascunho' AND ($old$,
$new$      IF OLD.commercial_status <> 'rascunho'
         AND (EXISTS (SELECT 1 FROM soc_members m WHERE m.plan_id = OLD.id) OR EXISTS (SELECT 1 FROM site_orders o WHERE o.plan_id = OLD.id))   -- 04/12/2026
         AND ($new$);
