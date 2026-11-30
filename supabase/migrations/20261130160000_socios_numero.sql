-- Sócios: nº do passaporte dos importados do Pocket + lista em ordem crescente do nº (30/11/2026).
-- 1) Quem veio do Pocket sem nº recebe o nº do título do Pocket (external_ref 'pocket:<nº>'), se esse nº não estiver em uso por outro sócio.
-- 2) soc_members_page ganha a ordem 'numero' (1, 2, 3 … numérica; sem nº no fim) e ela vira a padrão.
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

SELECT set_config('whatsapp_hub.soc_rpc', '1', true), set_config('whatsapp_hub.soc_reason', 'Nº do passaporte = título do Pocket', true);
UPDATE whatsapp_hub.soc_members m SET titulo = substr(m.external_ref, 8)
 WHERE m.titulo IS NULL AND m.external_ref ~ '^pocket:[0-9]+$'
   AND NOT EXISTS (SELECT 1 FROM whatsapp_hub.soc_members o WHERE o.org_id = m.org_id AND o.titulo = substr(m.external_ref, 8));

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_members_page(p jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := current_org_id();
  q text := btrim(coalesce(p->>'q', ''));
  qd text := regexp_replace(coalesce(p->>'q', ''), '\D', '', 'g');
  qn text;
  lim int := least(greatest(coalesce((p->>'limit')::int, 25), 1), 200);
  off int := greatest(coalesce((p->>'offset')::int, 0), 0);
  srt text := coalesce(p->>'sort', 'numero');
  v_total int; v_rows jsonb;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para ver sócios.'; END IF;
  qn := lower(translate(q, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'));
  WITH f AS (
    SELECT r.* FROM _soc_rows(v_org) r
     WHERE (q = '' OR lower(translate(r.holder_name, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')) LIKE '%' || qn || '%'
            OR lower(coalesce(r.titulo, '')) LIKE '%' || lower(q) || '%'
            OR (length(qd) >= 4 AND (r.cpf_digits LIKE '%' || qd || '%' OR coalesce(r.holder_phone, '') LIKE '%' || qd || '%')))
       AND (p->>'family' IS NULL OR r.plan_family = p->>'family' OR (p->>'family' = 'sem_plano' AND r.plan_id IS NULL))
       AND (p->>'plan_id' IS NULL OR r.plan_id = (p->>'plan_id')::uuid)
       AND (p->>'contract' IS NULL OR r.contract_status = p->>'contract')
       AND (p->>'registration' IS NULL OR r.registration_status = p->>'registration')
       AND (p->>'financial' IS NULL OR r.financial_status = p->>'financial')
       AND (p->>'access' IS NULL OR r.access_status = p->>'access')
       AND (p->>'origin' IS NULL OR r.origin = p->>'origin')
       AND (p->>'addendum' IS NULL OR r.addendum_status = p->>'addendum')
       AND (p->>'due_from' IS NULL OR r.next_due >= (p->>'due_from')::date)
       AND (p->>'due_to' IS NULL OR r.next_due <= (p->>'due_to')::date)
       AND (p->>'quick' IS NULL
            OR (p->>'quick' = 'vigentes' AND r.contract_status = 'vigente')
            OR (p->>'quick' = 'pendentes' AND (r.registration_status <> 'conferido' OR r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')))
            OR (p->>'quick' = 'inadimplentes' AND r.financial_status = 'inadimplente')
            OR (p->>'quick' = 'transferidos' AND r.contract_status = 'transferido')
            OR (p->>'quick' = 'encerrados' AND r.contract_status IN ('encerrado', 'rescindido'))
            OR (p->>'quick' = 'facial_pendente' AND r.access_status = 'facial_pendente')
            OR (p->>'quick' = 'bloqueados' AND r.access_status = 'bloqueado')
            OR (p->>'quick' = 'divergencia' AND r.divergence IS NOT NULL))
  ), o AS (
    SELECT f.*, row_number() OVER (ORDER BY
      CASE WHEN srt = 'nome_desc' THEN NULL ELSE lower(f.holder_name) END ASC NULLS LAST,
      CASE WHEN srt = 'nome_desc' THEN lower(f.holder_name) END DESC NULLS LAST) AS rn_name,
      row_number() OVER (ORDER BY f.next_due ASC NULLS LAST, lower(f.holder_name)) AS rn_due,
      row_number() OVER (ORDER BY f.created_at DESC) AS rn_new,
      row_number() OVER (ORDER BY f.contract_status, lower(f.holder_name)) AS rn_contract,
      row_number() OVER (ORDER BY CASE WHEN f.titulo ~ '^[0-9]{1,15}$' THEN f.titulo::bigint END ASC NULLS LAST, f.titulo ASC NULLS LAST, lower(f.holder_name)) AS rn_num
      FROM f
  )
  SELECT (SELECT count(*) FROM f),
         coalesce(jsonb_agg(to_jsonb(x) - 'cpf_digits' - 'rn_name' - 'rn_due' - 'rn_new' - 'rn_contract' - 'rn_num' - 'k' ORDER BY x.k), '[]'::jsonb)
    INTO v_total, v_rows
    FROM (SELECT o.*, CASE srt WHEN 'vencimento' THEN o.rn_due WHEN 'recentes' THEN o.rn_new WHEN 'contrato' THEN o.rn_contract WHEN 'numero' THEN o.rn_num ELSE o.rn_name END AS k
            FROM o ORDER BY k LIMIT lim OFFSET off) x;
  RETURN jsonb_build_object('total', v_total, 'rows', v_rows, 'cpf_full', has_perm('socios.cpf'));
END $$;

NOTIFY pgrst, 'reload schema';
SELECT 'numeros preenchidos' AS k, count(*) FILTER (WHERE titulo IS NOT NULL AND external_ref LIKE 'pocket:%') AS com_numero,
       count(*) FILTER (WHERE titulo IS NULL AND external_ref LIKE 'pocket:%') AS sem_numero_conflito
  FROM whatsapp_hub.soc_members;
