-- Sócios na transição com o Pocket (30/11/2026): a lista mostra e filtra pela situação do Pocket e pelo "lançado no Pocket".
-- soc_members_page: filtros p.pocket (situação do Pocket ou 'sem'), p.launched ('sim'/'nao'), quick 'pocket_ativos' e 'nao_lancados'
-- (não lançados = sem marcação, ignorando rescindido/transferido/inativo no Pocket); cada linha traz pocket_launched_at.
-- soc_members_summary: contadores pocket_ativos e nao_lancados. Precisa do 20261130200000 (coluna pocket_launched_at).
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_members_page(p jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := current_org_id();
  q text := btrim(coalesce(p->>'q', ''));
  qd text := regexp_replace(coalesce(p->>'q', ''), '\D', '', 'g');
  qn text;
  lim int := least(greatest(coalesce((p->>'limit')::int, 25), 1), 1000);
  off int := greatest(coalesce((p->>'offset')::int, 0), 0);
  srt text := coalesce(p->>'sort', 'numero_desc');
  v_total int; v_rows jsonb;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para ver sócios.'; END IF;
  qn := lower(translate(q, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'));
  WITH f AS (
    SELECT r.*, mm.pocket_launched_at FROM _soc_rows(v_org) r JOIN soc_members mm ON mm.id = r.id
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
       AND (p->>'pocket' IS NULL OR r.pocket_status = p->>'pocket' OR (p->>'pocket' = 'sem' AND r.pocket_status IS NULL))
       AND (p->>'launched' IS NULL OR (p->>'launched' = 'sim') = (mm.pocket_launched_at IS NOT NULL))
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
            OR (p->>'quick' = 'divergencia' AND r.divergence IS NOT NULL)
            OR (p->>'quick' = 'pocket_ativos' AND r.pocket_status = 'ativo')
            OR (p->>'quick' = 'nao_lancados' AND mm.pocket_launched_at IS NULL AND coalesce(r.pocket_status, '') NOT IN ('rescindido', 'transferido', 'inativo')))
  ), o AS (
    SELECT f.*, row_number() OVER (ORDER BY
      CASE WHEN srt = 'nome_desc' THEN NULL ELSE lower(f.holder_name) END ASC NULLS LAST,
      CASE WHEN srt = 'nome_desc' THEN lower(f.holder_name) END DESC NULLS LAST) AS rn_name,
      row_number() OVER (ORDER BY f.next_due ASC NULLS LAST, lower(f.holder_name)) AS rn_due,
      row_number() OVER (ORDER BY f.created_at DESC) AS rn_new,
      row_number() OVER (ORDER BY f.contract_status, lower(f.holder_name)) AS rn_contract,
      row_number() OVER (ORDER BY CASE WHEN f.titulo ~ '^[0-9]{1,15}$' THEN f.titulo::bigint END ASC NULLS LAST, f.titulo ASC NULLS LAST, lower(f.holder_name)) AS rn_num,
      row_number() OVER (ORDER BY CASE WHEN f.titulo ~ '^[0-9]{1,15}$' THEN f.titulo::bigint END DESC NULLS LAST, f.titulo DESC NULLS LAST, lower(f.holder_name)) AS rn_num_desc,
      row_number() OVER (ORDER BY f.next_due DESC NULLS LAST, lower(f.holder_name)) AS rn_due_desc,
      row_number() OVER (ORDER BY f.contract_status DESC, lower(f.holder_name)) AS rn_contract_desc
      FROM f
  )
  SELECT (SELECT count(*) FROM f),
         coalesce(jsonb_agg(to_jsonb(x) - 'cpf_digits' - 'rn_name' - 'rn_due' - 'rn_new' - 'rn_contract' - 'rn_num' - 'rn_num_desc' - 'rn_due_desc' - 'rn_contract_desc' - 'k' ORDER BY x.k), '[]'::jsonb)
    INTO v_total, v_rows
    FROM (SELECT o.*, CASE srt WHEN 'vencimento' THEN o.rn_due WHEN 'recentes' THEN o.rn_new WHEN 'contrato' THEN o.rn_contract WHEN 'numero' THEN o.rn_num WHEN 'numero_desc' THEN o.rn_num_desc WHEN 'vencimento_desc' THEN o.rn_due_desc WHEN 'contrato_desc' THEN o.rn_contract_desc ELSE o.rn_name END AS k
            FROM o ORDER BY k LIMIT lim OFFSET off) x;
  RETURN jsonb_build_object('total', v_total, 'rows', v_rows, 'cpf_full', has_perm('socios.cpf'));
END $$;


CREATE OR REPLACE FUNCTION whatsapp_hub.soc_members_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); r jsonb;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para ver sócios.'; END IF;
  SELECT jsonb_build_object(
    'total', count(*),
    'vigentes', count(*) FILTER (WHERE contract_status = 'vigente'),
    'pendentes', count(*) FILTER (WHERE registration_status <> 'conferido' OR contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')),
    'inadimplentes', count(*) FILTER (WHERE financial_status = 'inadimplente'),
    'transferidos', count(*) FILTER (WHERE contract_status = 'transferido'),
    'encerrados', count(*) FILTER (WHERE contract_status IN ('encerrado', 'rescindido')),
    'facial_pendente', count(*) FILTER (WHERE access_status = 'facial_pendente'),
    'bloqueados', count(*) FILTER (WHERE access_status = 'bloqueado'),
    'divergencia', count(*) FILTER (WHERE divergence IS NOT NULL),
    'com_pocket', count(*) FILTER (WHERE origin IN ('pocket', 'importacao')),
    'pocket_ativos', count(*) FILTER (WHERE pocket_status = 'ativo'),
    'nao_lancados', count(*) FILTER (WHERE pocket_launched_at IS NULL AND coalesce(pocket_status, '') NOT IN ('rescindido', 'transferido', 'inativo'))
  ) INTO r FROM (SELECT x.*, mm.pocket_launched_at FROM _soc_rows(v_org) x JOIN soc_members mm ON mm.id = x.id) s;
  RETURN r;
END $$;

NOTIFY pgrst, 'reload schema';
