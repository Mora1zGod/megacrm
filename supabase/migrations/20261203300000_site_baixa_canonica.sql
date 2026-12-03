-- Baixa do pedido do site (site_order_paid) — trecho final reescrito de um jeito só (03/12/2026).
-- Motivo: rodar as atualizações cumulativas várias vezes aninhou o bloco do carnê (IF carnê … ELSE IF NOT v_created … IF carnê …).
-- Funcionava, mas o sócio que JÁ existia e comprava pelo carnê não ganhava nº/vigente, e cada atualização aninhava de novo.
-- Também: cada compra vira passaporte novo (mesmo CPF já sócio) e passa a preencher início e vigência do plano (AMAI PRIME = 12 meses a partir da compra), só se estiverem vazios.
-- Troca o texto entre o fim do cadastro dos dependentes e o registro do histórico. Idempotente (marcador "amai: baixa v2").
SET search_path TO whatsapp_hub, extensions, public;

DO $do$
DECLARE d text; a int; b int; s text; m text; v_new text;
BEGIN
  d := pg_get_functiondef('whatsapp_hub.site_order_paid(uuid, date, bigint, text)'::regprocedure);
  IF position('-- amai: baixa v2' in d) > 0 THEN RETURN; END IF;
  -- começo = o primeiro dos dois blocos que vêm depois do cadastro do sócio
  a := position(E'    IF o.carne_installments IS NOT NULL THEN\n      PERFORM _site_carne_installments' in d);
  m := E'    IF NOT v_created THEN\n      UPDATE soc_members SET titulo';
  IF position(m in d) > 0 AND (a = 0 OR position(m in d) < a) THEN a := position(m in d); END IF;
  IF a = 0 THEN
    m := E'    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)';
    a := position(m in d);
  END IF;
  b := position(E'    INSERT INTO soc_events (org_id, member_id, kind, meta) VALUES (o.org_id, v_member, ''observacao'',' in d);
  IF a = 0 OR b = 0 OR b < a THEN RAISE EXCEPTION 'baixa canonica: trecho não encontrado em site_order_paid'; END IF;
  v_new := $n$    -- amai: baixa v2 (03/12/2026)
    IF NOT v_created THEN
      UPDATE soc_members SET titulo = coalesce(titulo, _soc_next_titulo(o.org_id)),
             contract_status = CASE WHEN contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') THEN 'vigente' ELSE contract_status END
       WHERE id = v_member AND (titulo IS NULL OR contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite'));
    END IF;
    -- início e vigência pelo plano (só preenche o que está vazio)
    UPDATE soc_members SET start_date = coalesce(start_date, v_day),
           renewal_date = coalesce(renewal_date, (v_day + make_interval(months => (CASE WHEN v_plan.term_kind = 'meses' THEN v_plan.term_value ELSE v_plan.term_months END)::int))::date)
     WHERE id = v_member AND (CASE WHEN v_plan.term_kind = 'meses' THEN v_plan.term_value ELSE v_plan.term_months END) IS NOT NULL
       AND v_plan.term_kind IN ('meses', 'a_validar') AND (start_date IS NULL OR renewal_date IS NULL);
    IF o.carne_installments IS NOT NULL THEN
      PERFORM _site_carne_installments(o.id, v_member, v_day, p_value_cents);
    ELSE
      INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)
      VALUES (o.org_id, v_member, coalesce((SELECT max(number) FROM soc_installments WHERE member_id = v_member), 0) + 1,
              v_day, coalesce(p_value_cents, o.amount_cents), 'paga', v_day, 'site');
    END IF;
$n$;
  s := substr(d, 1, a - 1) || v_new || substr(d, b);
  EXECUTE s;
END $do$;

-- a mesma pessoa (CPF) pode ter mais de um passaporte: sai a trava de 1 sócio por CPF (fica o índice para busca)
ALTER TABLE whatsapp_hub.soc_members DROP CONSTRAINT IF EXISTS soc_members_org_id_holder_cpf_key;
CREATE INDEX IF NOT EXISTS soc_members_org_cpf_idx ON whatsapp_hub.soc_members (org_id, holder_cpf);

-- Cada compra no site = um PASSAPORTE NOVO, mesmo que o CPF já seja sócio (Gabriel, 03/12/2026). Só reaproveita o cadastro
-- que ainda não virou passaporte: sem nº e com o contrato em aberto (ex.: cadastro feito pela equipe esperando o pagamento).
DO $do$
DECLARE d text;
  v_old text := 'SELECT id INTO v_member FROM soc_members WHERE org_id = o.org_id AND holder_cpf = o.holder_cpf;';
  v_new text := 'SELECT id INTO v_member FROM soc_members WHERE org_id = o.org_id AND holder_cpf = o.holder_cpf AND titulo IS NULL'
             || ' AND contract_status IN (''rascunho'', ''aguardando_documentos'', ''aguardando_aceite'') ORDER BY created_at DESC LIMIT 1;';
BEGIN
  d := pg_get_functiondef('whatsapp_hub.site_order_paid(uuid, date, bigint, text)'::regprocedure);
  IF position(v_new in d) > 0 THEN RETURN; END IF;
  IF position(v_old in d) = 0 THEN RAISE EXCEPTION 'baixa canonica: busca do sócio pelo CPF não encontrada em site_order_paid'; END IF;
  EXECUTE replace(d, v_old, v_new);
END $do$;

-- sócios do site que ficaram sem início/vigência (com a regra do plano em meses)
DO $do$
BEGIN
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', 'Vigência do plano preenchida (compra no site)', true);
  UPDATE whatsapp_hub.soc_members m
     SET start_date = coalesce(m.start_date, m.contract_date),
         renewal_date = coalesce(m.renewal_date, (m.contract_date + make_interval(months => (CASE WHEN p.term_kind = 'meses' THEN p.term_value ELSE p.term_months END)::int))::date)
    FROM whatsapp_hub.soc_plans p
   WHERE p.id = m.plan_id AND m.origin = 'site' AND m.contract_date IS NOT NULL
     AND p.term_kind IN ('meses', 'a_validar') AND (CASE WHEN p.term_kind = 'meses' THEN p.term_value ELSE p.term_months END) IS NOT NULL
     AND (m.start_date IS NULL OR m.renewal_date IS NULL);
END $do$;

NOTIFY pgrst, 'reload schema';
SELECT 'baixa do site ajustada' AS situacao;
