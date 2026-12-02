-- ============================================================================
-- Sócios: a situação decidida no CRM vence a do Pocket nos contadores (02/12/2026).
-- ----------------------------------------------------------------------------
-- Bug: sócio "Encerrado" no CRM continuava contando como "Pendente" (cadastro não conferido) e "Não lançado no Pocket", e a bolinha
-- ficava verde porque o Pocket dizia "ativo" (a bolinha foi corrigida na tela). Agora:
--   * Pendentes = cadastro/contrato em aberto, MENOS quem o CRM já encerrou/rescindiu/transferiu;
--   * Não lançados no Pocket = também ignora quem o CRM encerrou/rescindiu/transferiu;
--   * Divergência Pocket ganha o caso "CRM encerrou/rescindiu/transferiu mas o Pocket ainda diz ativo/pendente" (lembra de atualizar
--     o Pocket) e "CRM vigente mas o Pocket diz inativo".
-- Troca trechos no texto ATUAL das funções (pg_temp._patch): se produção estiver diferente, para com "trecho não encontrado". Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'socios: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- lista (filtros rápidos)
SELECT pg_temp._patch('whatsapp_hub.soc_members_page(jsonb)',
  $o$(p->>'quick' = 'pendentes' AND (r.registration_status <> 'conferido' OR r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')))$o$,
  $n$(p->>'quick' = 'pendentes' AND r.contract_status NOT IN ('encerrado', 'rescindido', 'transferido') AND (r.registration_status <> 'conferido' OR r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')))$n$);
SELECT pg_temp._patch('whatsapp_hub.soc_members_page(jsonb)',
  $o$(p->>'quick' = 'nao_lancados' AND mm.pocket_launched_at IS NULL AND coalesce(r.pocket_status, '') NOT IN ('rescindido', 'transferido', 'inativo'))$o$,
  $n$(p->>'quick' = 'nao_lancados' AND mm.pocket_launched_at IS NULL AND coalesce(r.pocket_status, '') NOT IN ('rescindido', 'transferido', 'inativo') AND r.contract_status NOT IN ('encerrado', 'rescindido', 'transferido'))$n$);

-- contadores
SELECT pg_temp._patch('whatsapp_hub.soc_members_summary()',
  $o$'pendentes', count(*) FILTER (WHERE registration_status <> 'conferido' OR contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')),$o$,
  $n$'pendentes', count(*) FILTER (WHERE contract_status NOT IN ('encerrado', 'rescindido', 'transferido') AND (registration_status <> 'conferido' OR contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite'))),$n$);
SELECT pg_temp._patch('whatsapp_hub.soc_members_summary()',
  $o$'nao_lancados', count(*) FILTER (WHERE pocket_launched_at IS NULL AND coalesce(pocket_status, '') NOT IN ('rescindido', 'transferido', 'inativo'))$o$,
  $n$'nao_lancados', count(*) FILTER (WHERE pocket_launched_at IS NULL AND coalesce(pocket_status, '') NOT IN ('rescindido', 'transferido', 'inativo') AND contract_status NOT IN ('encerrado', 'rescindido', 'transferido'))$n$);

-- divergência CRM × Pocket
SELECT pg_temp._patch('whatsapp_hub._soc_rows(uuid)',
  $o$           WHEN m.pocket_status IN ('rescindido', 'transferido') AND m.contract_status <> m.pocket_status THEN 'Pocket: ' || m.pocket_status
           ELSE NULL END,$o$,
  $n$           WHEN m.pocket_status IN ('rescindido', 'transferido') AND m.contract_status <> m.pocket_status THEN 'Pocket: ' || m.pocket_status
           WHEN m.contract_status IN ('encerrado', 'rescindido', 'transferido') AND m.pocket_status IN ('ativo', 'pendente', 'inadimplente')
             THEN 'CRM: ' || m.contract_status || ' · Pocket: ' || m.pocket_status || ' (atualizar o Pocket)'
           WHEN m.contract_status = 'vigente' AND m.pocket_status = 'inativo' THEN 'CRM: vigente · Pocket: inativo'
           ELSE NULL END,$n$);

NOTIFY pgrst, 'reload schema';
