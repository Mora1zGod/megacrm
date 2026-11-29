-- ============================================================================
-- PLANOS — canais de venda (29/11/2026)
-- Onde cada plano é VENDIDO: site, bilheteria, totem, atendimento (equipe/AMAIA). Ordem de exibição no site.
-- Só plano "ativo para venda" tem canal: legado (AMAI 10, Infinity, Vitalício), inativo, rascunho e arquivado ficam
-- com canais vazios — continuam existindo para os sócios (acesso/benefícios), mas não aparecem para venda em lugar nenhum.
-- O site vai ler pela função soc_public_plans(org) chamada no SERVIDOR (Edge Function com service role) — nada aberto para anônimo.
-- Idempotente.
-- ============================================================================
SET search_path TO whatsapp_hub, extensions, public;

ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS sale_channels text[] NOT NULL DEFAULT '{}';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS site_order smallint;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'soc_plans_channels_chk') THEN
    ALTER TABLE whatsapp_hub.soc_plans ADD CONSTRAINT soc_plans_channels_chk
      CHECK (sale_channels <@ ARRAY['site', 'bilheteria', 'totem', 'atendimento']::text[] AND (site_order IS NULL OR site_order BETWEEN 0 AND 999));
  END IF;
END $$;

-- canal só em plano ativo (o trigger de plano roda antes; este garante depois de qualquer mudança de estado)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_plan_channels()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  NEW.sale_channels := ARRAY(SELECT DISTINCT unnest(coalesce(NEW.sale_channels, '{}')) ORDER BY 1);
  IF NEW.commercial_status <> 'ativo' THEN NEW.sale_channels := '{}'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_plan_zz_channels ON whatsapp_hub.soc_plans;
CREATE TRIGGER soc_plan_zz_channels BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_plans FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_plan_channels();

-- vitrine pública (site): só ativos com canal "site" e preço vigente hoje; sem dado interno
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_public_plans(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  WITH t AS (SELECT (now() AT TIME ZONE 'America/Rio_Branco')::date AS d)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.name, 'family', p.family, 'summary', p.summary,
           'term_kind', p.term_kind, 'term_value', p.term_value, 'paying_people_max', p.paying_people_max, 'child_free_age', p.child_free_age,
           'prices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', pp.id, 'lote', pp.lote, 'people', pp.people, 'price_cents', pp.price_cents) ORDER BY pp.lote, pp.people), '[]'::jsonb)
                        FROM soc_plan_prices pp, t WHERE pp.plan_id = p.id AND pp.valid_from <= t.d AND (pp.valid_to IS NULL OR pp.valid_to >= t.d))
         ) ORDER BY p.site_order NULLS LAST, p.name), '[]'::jsonb)
    FROM soc_plans p, organizations o, t
   WHERE p.org_id = p_org AND o.id = p_org AND o.status = 'active'
     AND p.commercial_status = 'ativo' AND 'site' = ANY(p.sale_channels)
     AND EXISTS (SELECT 1 FROM soc_plan_prices pp WHERE pp.plan_id = p.id AND pp.valid_from <= t.d AND (pp.valid_to IS NULL OR pp.valid_to >= t.d))
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_public_plans(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_public_plans(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_public_plans(uuid) TO authenticated, service_role;

-- PRIME ANUAL já é vendido no site e pela equipe/AMAIA
UPDATE whatsapp_hub.soc_plans SET sale_channels = ARRAY['atendimento', 'site']
 WHERE name = 'AMAI PRIME ANUAL' AND commercial_status = 'ativo' AND sale_channels = '{}';

NOTIFY pgrst, 'reload schema';
SELECT 'canais de venda instalados' AS situacao,
       (SELECT count(*) FROM whatsapp_hub.soc_plans WHERE 'site' = ANY(sale_channels)) AS planos_no_site;
