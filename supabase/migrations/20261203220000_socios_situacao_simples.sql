-- Situação do sócio em 4 grupos (03/12/2026, pedido do Gabriel: "por que tantos status? unificar"):
--   ATIVO        = contrato vigente e sem atraso  (ou, com contrato ainda em aberto no CRM, ativo no Pocket)
--   INADIMPLENTE = contrato vigente com parcela vencida (ou, em aberto, inadimplente no Pocket) — também conta como INATIVO
--   CANCELADO    = rescindido ou transferido (ou, em aberto, rescindido/transferido no Pocket)
--   INATIVO      = todo o resto: aguardando documentos/aceite/pagamento, rascunho, encerrado e os inadimplentes
-- soc_members_page ganha quick 'ativos' | 'inativos' | 'cancelados' (os antigos continuam valendo); soc_members_summary ganha os 3 contadores.
-- Idempotente (pg_temp._patch pula o que já foi aplicado).
SET search_path TO whatsapp_hub, extensions, public;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'situacao: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.soc_members_page(jsonb)',
  $o$(p->>'quick' = 'vigentes' AND r.contract_status = 'vigente')$o$,
  $n$(p->>'quick' = 'vigentes' AND r.contract_status = 'vigente')
            OR (p->>'quick' = 'ativos' AND ((r.contract_status = 'vigente' AND r.financial_status <> 'inadimplente')
                 OR (r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') AND r.pocket_status = 'ativo')))
            OR (p->>'quick' = 'cancelados' AND (r.contract_status IN ('rescindido', 'transferido')
                 OR (r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') AND r.pocket_status IN ('rescindido', 'transferido'))))
            OR (p->>'quick' = 'inativos' AND NOT (
                    (r.contract_status = 'vigente' AND r.financial_status <> 'inadimplente')
                 OR r.contract_status IN ('rescindido', 'transferido')
                 OR (r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') AND coalesce(r.pocket_status, '') IN ('ativo', 'rescindido', 'transferido'))))$n$);

SELECT pg_temp._patch('whatsapp_hub.soc_members_summary()',
  $o$'vigentes', count(*) FILTER (WHERE contract_status = 'vigente'),$o$,
  $n$'vigentes', count(*) FILTER (WHERE contract_status = 'vigente'),
    'ativos', count(*) FILTER (WHERE (contract_status = 'vigente' AND financial_status <> 'inadimplente')
                 OR (contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') AND pocket_status = 'ativo')),
    'cancelados', count(*) FILTER (WHERE contract_status IN ('rescindido', 'transferido')
                 OR (contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') AND pocket_status IN ('rescindido', 'transferido'))),
    'inativos', count(*) FILTER (WHERE NOT ((contract_status = 'vigente' AND financial_status <> 'inadimplente')
                 OR contract_status IN ('rescindido', 'transferido')
                 OR (contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') AND coalesce(pocket_status, '') IN ('ativo', 'rescindido', 'transferido')))),$n$);

NOTIFY pgrst, 'reload schema';
SELECT 'situacao simples' AS situacao;
