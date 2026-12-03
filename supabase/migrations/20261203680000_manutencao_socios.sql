-- Taxa de manutenção dos sócios (03/12/2026)
-- Regras (diretoria, 03/12): cobrança mensal a partir de 01/02/2027 (janeiro isento: inauguração em 25/12/2026), aviso no dia 1 e
-- vencimento no dia 5. Só contrato VIGENTE.
--   AMAI INFINITY (aditivo v21, cláusula 3.4, deslocada 1 mês): valor ÚNICO por passaporte — R$ 159,90 de fev/2027 a jan/2028,
--     R$ 229,90 de fev/2028 a jan/2029, R$ 299,90 a partir de fev/2029 SÓ com a 2ª fase aberta (senão continua 229,90).
--     A partir de 2030 (IPCA + 5 p.p.) a equipe inclui a linha nova na tabela — o sistema não inventa índice.
--   AMAI 10: valor fixo POR PESSOA × pessoas do passaporte. Valor ainda não definido → vazio = não cobra.
--   AMAI PRIME: não tem.
-- soc_maint_config (1 por org) guarda tudo isso; gravação só por soc_maint_config_save (socios.finance).
-- soc_maint_generate cria as parcelas "Manutenção MM/AAAA" (kind 'manutencao', ref_month) — 1 por sócio e mês, NUNCA duplica
-- (índice único; parcela cancelada não volta). Cron diário 05:05 no Acre gera o mês corrente para as orgs com a cobrança ligada.
SET search_path TO whatsapp_hub, extensions, public;

-- ------------------------------------------------------------------ parcelas: tipo manutenção + mês de referência
ALTER TABLE whatsapp_hub.soc_installments ADD COLUMN IF NOT EXISTS ref_month date;
DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO d FROM pg_constraint
   WHERE conname = 'soc_installments_kind_chk' AND conrelid = 'whatsapp_hub.soc_installments'::regclass;
  IF d IS NOT NULL AND d NOT LIKE '%manutencao%' THEN
    d := replace(d, '(kind = ''aquisicao''::text)', '(kind = ANY (ARRAY[''aquisicao''::text, ''manutencao''::text]))');
    IF d NOT LIKE '%manutencao%' THEN RAISE EXCEPTION 'soc_installments_kind_chk diferente do esperado: %', d; END IF;
    EXECUTE 'ALTER TABLE whatsapp_hub.soc_installments DROP CONSTRAINT soc_installments_kind_chk';
    EXECUTE 'ALTER TABLE whatsapp_hub.soc_installments ADD CONSTRAINT soc_installments_kind_chk ' || d;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS soc_inst_maint_once ON whatsapp_hub.soc_installments (member_id, ref_month) WHERE kind = 'manutencao';

-- ------------------------------------------------------------------ configuração
CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_maint_config (
  org_id              uuid PRIMARY KEY REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  enabled             boolean NOT NULL DEFAULT false,
  start_month         date NOT NULL DEFAULT '2027-02-01' CHECK (extract(day FROM start_month) = 1),
  due_day             smallint NOT NULL DEFAULT 5 CHECK (due_day BETWEEN 1 AND 28),
  notify_day          smallint NOT NULL DEFAULT 1 CHECK (notify_day BETWEEN 1 AND 28),
  -- [{from:'AAAA-MM-01', cents, phase2?:true}] — vale a última linha com from <= mês (phase2 só com a 2ª fase aberta)
  infinity_schedule   jsonb NOT NULL DEFAULT '[{"from":"2027-02-01","cents":15990},{"from":"2028-02-01","cents":22990},{"from":"2029-02-01","cents":29990,"phase2":true}]'::jsonb,
  phase2_opened_on    date,
  amai10_person_cents bigint CHECK (amai10_person_cents IS NULL OR amai10_person_cents > 0),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          uuid,
  CHECK (notify_day <= due_day),
  CHECK (jsonb_typeof(infinity_schedule) = 'array')
);
ALTER TABLE whatsapp_hub.soc_maint_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS soc_maint_config_select ON whatsapp_hub.soc_maint_config;
CREATE POLICY soc_maint_config_select ON whatsapp_hub.soc_maint_config FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')));
REVOKE ALL ON whatsapp_hub.soc_maint_config FROM anon, authenticated;
GRANT SELECT ON whatsapp_hub.soc_maint_config TO authenticated;
GRANT ALL ON whatsapp_hub.soc_maint_config TO service_role;

-- valor do mês (centavos) para um sócio; NULL = não cobra
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_maint_amount(c whatsapp_hub.soc_maint_config, p_family text, p_people int, p_month date)
RETURNS bigint LANGUAGE plpgsql STABLE SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE r jsonb; v bigint; p2 date;
BEGIN
  IF p_month < c.start_month THEN RETURN NULL; END IF;
  IF p_family = 'infinity' THEN
    -- 2ª fase: vale a partir do mês seguinte à abertura (como a 1ª fase: exigível no mês seguinte)
    p2 := CASE WHEN c.phase2_opened_on IS NULL THEN NULL ELSE (date_trunc('month', c.phase2_opened_on) + interval '1 month')::date END;
    FOR r IN SELECT x FROM jsonb_array_elements(c.infinity_schedule) x ORDER BY (x->>'from')::date LOOP
      CONTINUE WHEN (r->>'from')::date > p_month;
      CONTINUE WHEN coalesce((r->>'phase2')::boolean, false) AND (p2 IS NULL OR p_month < p2);
      v := (r->>'cents')::bigint;
    END LOOP;
    RETURN CASE WHEN v > 0 THEN v ELSE NULL END;
  ELSIF p_family = 'amai10' THEN
    IF c.amai10_person_cents IS NULL THEN RETURN NULL; END IF;
    RETURN c.amai10_person_cents * greatest(coalesce(p_people, 1), 1);
  END IF;
  RETURN NULL; -- prime e outros: não tem
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_maint_amount(whatsapp_hub.soc_maint_config, text, int, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_maint_config_save(p jsonb)
RETURNS whatsapp_hub.soc_maint_config LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); r jsonb; out soc_maint_config;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT has_perm('socios.finance') THEN
    RAISE EXCEPTION 'Sem permissão para configurar a manutenção (socios.finance).';
  END IF;
  IF p ? 'infinity_schedule' THEN
    IF jsonb_typeof(p->'infinity_schedule') <> 'array' OR jsonb_array_length(p->'infinity_schedule') > 30 THEN RAISE EXCEPTION 'Tabela do Infinity inválida.'; END IF;
    FOR r IN SELECT x FROM jsonb_array_elements(p->'infinity_schedule') x LOOP
      IF (r->>'from') !~ '^\d{4}-\d{2}-01$' OR (r->>'cents') !~ '^\d{1,7}$' OR (r->>'cents')::bigint <= 0 THEN
        RAISE EXCEPTION 'Linha da tabela do Infinity inválida (mês no dia 1 e valor maior que zero).';
      END IF;
    END LOOP;
  END IF;
  INSERT INTO soc_maint_config (org_id) VALUES (v_org) ON CONFLICT (org_id) DO NOTHING;
  UPDATE soc_maint_config SET
    enabled             = coalesce((p->>'enabled')::boolean, enabled),
    start_month         = coalesce((p->>'start_month')::date, start_month),
    due_day             = coalesce((p->>'due_day')::smallint, due_day),
    notify_day          = coalesce((p->>'notify_day')::smallint, notify_day),
    infinity_schedule   = coalesce(p->'infinity_schedule', infinity_schedule),
    phase2_opened_on    = CASE WHEN p ? 'phase2_opened_on' THEN nullif(p->>'phase2_opened_on', '')::date ELSE phase2_opened_on END,
    amai10_person_cents = CASE WHEN p ? 'amai10_person_cents' THEN nullif(p->>'amai10_person_cents', '')::bigint ELSE amai10_person_cents END,
    updated_at = now(), updated_by = auth.uid()
  WHERE org_id = v_org RETURNING * INTO out;
  RETURN out;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_maint_config_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_maint_config_save(jsonb) TO authenticated;

-- Gera (ou simula, p_dry) as parcelas de manutenção do mês. Equipe: só a própria org, socios.finance, mês atual ou o próximo.
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_maint_generate(p_org uuid, p_month date, p_dry boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  c soc_maint_config; v_month date := date_trunc('month', p_month)::date; v_due date;
  v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
  m record; v_amt bigint; n_new int := 0; n_have int := 0; tot bigint := 0; items jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF p_org IS DISTINCT FROM current_org_id() OR NOT current_org_active() OR NOT has_perm('socios.finance') THEN
      RAISE EXCEPTION 'Sem permissão para gerar a manutenção (socios.finance).';
    END IF;
    IF v_month > (date_trunc('month', v_today) + interval '1 month')::date THEN
      RAISE EXCEPTION 'Só dá para gerar o mês atual ou o próximo.';
    END IF;
  END IF;
  SELECT * INTO c FROM soc_maint_config WHERE org_id = p_org;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Manutenção ainda não configurada.'); END IF;
  IF NOT p_dry AND NOT c.enabled THEN RETURN jsonb_build_object('ok', false, 'error', 'Cobrança de manutenção desligada.'); END IF;
  IF v_month < c.start_month THEN
    RETURN jsonb_build_object('ok', true, 'month', v_month, 'created', 0, 'existing', 0, 'total_cents', 0, 'items', '[]'::jsonb,
      'note', 'Antes do início da cobrança (' || to_char(c.start_month, 'MM/YYYY') || ').');
  END IF;
  v_due := v_month + (c.due_day - 1);
  FOR m IN
    SELECT s.id, s.holder_name, s.titulo, s.people_count, p.family
      FROM soc_members s JOIN soc_plans p ON p.id = s.plan_id
     WHERE s.org_id = p_org AND s.contract_status = 'vigente' AND p.family IN ('infinity', 'amai10')
     ORDER BY s.titulo NULLS LAST, s.holder_name
  LOOP
    v_amt := _soc_maint_amount(c, m.family, m.people_count, v_month);
    CONTINUE WHEN v_amt IS NULL;
    IF EXISTS (SELECT 1 FROM soc_installments WHERE member_id = m.id AND kind = 'manutencao' AND ref_month = v_month) THEN
      n_have := n_have + 1; CONTINUE;
    END IF;
    n_new := n_new + 1; tot := tot + v_amt;
    IF jsonb_array_length(items) < 500 THEN
      items := items || jsonb_build_object('member_id', m.id, 'name', m.holder_name, 'titulo', m.titulo, 'family', m.family,
        'people', m.people_count, 'amount_cents', v_amt);
    END IF;
    IF NOT p_dry THEN
      INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, source, kind, ref_month, label)
      VALUES (p_org, m.id, coalesce((SELECT max(number) FROM soc_installments WHERE member_id = m.id), 0) + 1, v_due, v_amt,
              'aberta', 'crm', 'manutencao', v_month, 'Manutenção ' || to_char(v_month, 'MM/YYYY'))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'dry', p_dry, 'month', v_month, 'due_date', v_due, 'created', n_new, 'existing', n_have,
    'total_cents', tot, 'items', items);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_maint_generate(uuid, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_maint_generate(uuid, date, boolean) TO authenticated, service_role;

-- cron: mês corrente (Acre) para cada org com a cobrança ligada e ativa
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_maint_run()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE o record; v_month date := date_trunc('month', (now() AT TIME ZONE 'America/Rio_Branco'))::date;
BEGIN
  FOR o IN SELECT c.org_id FROM soc_maint_config c JOIN organizations g ON g.id = c.org_id
            WHERE c.enabled AND g.status = 'active' AND c.start_month <= v_month LOOP
    BEGIN
      PERFORM soc_maint_generate(o.org_id, v_month, false);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'manutenção org %: %', o.org_id, SQLERRM;
    END;
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_maint_run() FROM PUBLIC, anon, authenticated;

-- aviso no dia 1: tipo novo no soc_reminders (portal-lembretes)
DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO d FROM pg_constraint
   WHERE conrelid = 'whatsapp_hub.soc_reminders'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%d3%';
  IF d IS NOT NULL AND d NOT LIKE '%aviso%' THEN
    EXECUTE (SELECT 'ALTER TABLE whatsapp_hub.soc_reminders DROP CONSTRAINT ' || quote_ident(conname) FROM pg_constraint
              WHERE conrelid = 'whatsapp_hub.soc_reminders'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%d3%');
    ALTER TABLE whatsapp_hub.soc_reminders ADD CONSTRAINT soc_reminders_kind_check CHECK (kind IN ('d3', 'd0', 'aviso'));
  END IF;
END $$;

-- org AMAI (a que tem sócios Infinity): configuração criada DESLIGADA — a equipe confere e liga em Parque → Portal do associado
INSERT INTO whatsapp_hub.soc_maint_config (org_id)
SELECT DISTINCT p.org_id FROM whatsapp_hub.soc_plans p WHERE p.family IN ('infinity', 'amai10')
ON CONFLICT (org_id) DO NOTHING;

DO $$
BEGIN
  BEGIN PERFORM cron.unschedule('soc-maint-daily'); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM cron.schedule('soc-maint-daily', '5 10 * * *', $c$SELECT whatsapp_hub.soc_maint_run()$c$);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron indisponível — geração da manutenção não agendada: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
