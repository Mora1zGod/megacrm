-- =============================================================================
-- Troca de plano para o AMAI Infinity já deixa o aditivo pendente (04/12/2026, teste do Gabriel com o nº 929: Prime → Infinity)
-- O portal já decide pela FAMÍLIA do plano (Infinity/AMAI 10: só Regimento + Política, sem contrato — o deles é físico; Infinity:
-- pop-up do aditivo até aceitar). Faltava o CRM: soc_member_change_plan mantinha "não se aplica" no aditivo de quem ENTRA no Infinity.
-- Agora, ao migrar para um plano da família infinity: já aceitou o aditivo (aceite ativo) → 'aceito'; existe aditivo do Infinity não
-- revogado → 'disponivel' (o mesmo que o portal mostra no pop-up); senão, fica como estava. Saindo do Infinity → 'nao_aplicavel' (como já era).
-- Idempotente. Troca só um trecho do texto ATUAL de soc_member_change_plan (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'infinity troca de plano: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.soc_member_change_plan(uuid,uuid,text,uuid,bigint)',
$old$         addendum_status = CASE WHEN (SELECT family FROM soc_plans WHERE id = p_plan) = 'infinity' THEN addendum_status ELSE 'nao_aplicavel' END$old$,
$new$         addendum_status = CASE WHEN (SELECT family FROM soc_plans WHERE id = p_plan) = 'infinity' THEN
             CASE WHEN EXISTS (SELECT 1 FROM soc_addendum_acceptances x JOIN soc_addenda a ON a.id = x.addendum_id JOIN soc_plans ap ON ap.id = a.plan_id
                                WHERE x.member_id = p_member AND x.revoked_at IS NULL AND a.status <> 'revogado' AND ap.family = 'infinity') THEN 'aceito'
                  WHEN EXISTS (SELECT 1 FROM soc_addenda a JOIN soc_plans ap ON ap.id = a.plan_id
                                WHERE a.org_id = current_org_id() AND a.status <> 'revogado' AND ap.family = 'infinity') THEN 'disponivel'   -- 04/12/2026: entra no Infinity = aditivo pendente
                  ELSE addendum_status END
           ELSE 'nao_aplicavel' END$new$);

-- quem JÁ foi migrado para o Infinity e ficou "não se aplica" (ex.: o teste do nº 929) passa a "disponível" — sem aceite ainda
DO $$
DECLARE v_n int;
BEGIN
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', 'Plano Infinity: aditivo pendente de aceite no portal', true);
  UPDATE soc_members m SET addendum_status = 'disponivel'
    FROM soc_plans p
   WHERE p.id = m.plan_id AND p.family = 'infinity' AND m.addendum_status = 'nao_aplicavel'
     AND m.contract_status NOT IN ('encerrado', 'rescindido', 'transferido')
     AND EXISTS (SELECT 1 FROM soc_events e WHERE e.member_id = m.id AND e.kind = 'plano' AND e.at > now() - interval '7 days')
     AND EXISTS (SELECT 1 FROM soc_addenda a JOIN soc_plans ap ON ap.id = a.plan_id WHERE a.org_id = m.org_id AND a.status <> 'revogado' AND ap.family = 'infinity')
     AND NOT EXISTS (SELECT 1 FROM soc_addendum_acceptances x WHERE x.member_id = m.id AND x.revoked_at IS NULL);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
  RAISE NOTICE 'infinity: % sócio(s) migrado(s) recentemente ficaram com o aditivo pendente', v_n;
END $$;
