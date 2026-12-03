-- Compra paga no site = sócio ATIVO com número (03/12/2026, pedido do Gabriel depois da 1ª compra real).
-- 1) site_order_paid: sócio novo nasce com contrato "vigente" (a bolinha fica Ativo) e recebe o próximo nº de passaporte
--    (`titulo` = maior número da org + 1, com trava por org para duas compras juntas não pegarem o mesmo). O cadastro continua
--    "pendente de análise" (a equipe ainda confere documentos) e o acesso segue pedindo a foto do rosto (facial pendente).
--    Quem já era sócio (mesmo CPF) com contrato ainda em aberto também fica vigente e ganha número se não tiver.
-- 2) Pedidos do site já pagos antes desta versão: mesmo ajuste (só sócios de origem 'site' com contrato em aberto).
-- 3) Lista de sócios, ordem padrão "Nº (maior primeiro)": sócio sem número aparece no TOPO (mais novo primeiro), não no fim.
-- 4) site_orders.welcome_sent_at: e-mail de boas-vindas 1 vez por pedido (edge _shared/soc-welcome.ts).
-- 5) Cartão no próprio site pelo ASAAS (site_settings.card_provider, padrão 'asaas').
-- ATENÇÃO na transição: o Pocket gera o Título dele. Se o mesmo número for usado lá para outra pessoa, a importação do
-- Pocket não sobrescreve (índice único por org) — conferir ao lançar no Pocket.
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'socio ativo: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

ALTER TABLE site_orders ADD COLUMN IF NOT EXISTS welcome_sent_at timestamptz;

-- 5) Cartão NO SITE pelo ASAAS (igual ao site antigo do Pocket: parcelas 1x..12x na própria página). 'getnet' = formulário da Getnet.
--    Os dados do cartão passam só em memória pela edge site-public a caminho do ASAAS (nunca gravados).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS card_provider text NOT NULL DEFAULT 'asaas';
DO $$ BEGIN
  ALTER TABLE site_settings ADD CONSTRAINT site_settings_card_provider_chk CHECK (card_provider IN ('asaas', 'getnet'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE site_orders ADD COLUMN IF NOT EXISTS card_provider text;
ALTER TABLE site_orders ADD COLUMN IF NOT EXISTS card_attempts smallint NOT NULL DEFAULT 0;
UPDATE site_orders SET card_provider = 'getnet' WHERE payment_method = 'card' AND card_provider IS NULL;

-- próximo nº de passaporte da org (só números puros contam); trava até o fim da transação
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_next_titulo(p_org uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('soc_titulo:' || p_org::text));
  RETURN (coalesce((SELECT max(titulo::bigint) FROM soc_members WHERE org_id = p_org AND titulo ~ '^[0-9]{1,15}$'), 0) + 1)::text;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_next_titulo(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub._soc_next_titulo(uuid) TO service_role;

-- 1) sócio novo: número + vigente
SELECT pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  'INSERT INTO soc_members (org_id, plan_id, price_id, acquisition_cents,',
  'INSERT INTO soc_members (org_id, titulo, plan_id, price_id, acquisition_cents,');
SELECT pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  $o$VALUES (o.org_id, o.plan_id, o.price_id, CASE WHEN o.carne_installments IS NOT NULL THEN o.list_cents ELSE coalesce(p_value_cents, o.amount_cents) END, v_price.lote, o.people, 'aguardando_documentos',$o$,
  $n$VALUES (o.org_id, _soc_next_titulo(o.org_id), o.plan_id, o.price_id, CASE WHEN o.carne_installments IS NOT NULL THEN o.list_cents ELSE coalesce(p_value_cents, o.amount_cents) END, v_price.lote, o.people, 'vigente',$n$);
-- já era sócio: contrato em aberto passa a vigente; sem número ganha um
DO $do$ BEGIN
IF position('IF NOT v_created THEN' in pg_get_functiondef('whatsapp_hub.site_order_paid(uuid, date, bigint, text)'::regprocedure)) = 0 THEN
PERFORM pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  $o$    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)$o$,
  $n$    IF NOT v_created THEN
      UPDATE soc_members SET titulo = coalesce(titulo, _soc_next_titulo(o.org_id)),
             contract_status = CASE WHEN contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') THEN 'vigente' ELSE contract_status END
       WHERE id = v_member AND (titulo IS NULL OR contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite'));
    END IF;
    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)$n$);
END IF;
END $do$;

-- 2) pedidos já pagos (um a um, na ordem do pagamento, para os números saírem em sequência)
DO $$
DECLARE r record;
BEGIN
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  FOR r IN
    SELECT DISTINCT ON (m.id) m.id, m.org_id, o.code, o.paid_at
      FROM site_orders o JOIN soc_members m ON m.id = o.member_id
     WHERE o.status = 'pago' AND m.origin = 'site'
       AND (m.titulo IS NULL OR m.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite'))
     ORDER BY m.id, o.paid_at
  LOOP
    PERFORM set_config('whatsapp_hub.soc_reason', 'Compra no site, pedido ' || r.code || ' (ativado na atualização de 03/12)', true);
    UPDATE soc_members SET titulo = coalesce(titulo, _soc_next_titulo(r.org_id)),
           contract_status = CASE WHEN contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') THEN 'vigente' ELSE contract_status END
     WHERE id = r.id;
  END LOOP;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;
-- quem já foi pago antes não recebe e-mail automático agora (a equipe usa "Reenviar boas-vindas")
UPDATE site_orders SET welcome_sent_at = coalesce(paid_at, now()) WHERE status = 'pago' AND welcome_sent_at IS NULL;

-- 3) sem número no topo da ordem padrão
SELECT pg_temp._patch('whatsapp_hub.soc_members_page(jsonb)',
  $o$THEN f.titulo::bigint END DESC NULLS LAST, f.titulo DESC NULLS LAST, lower(f.holder_name)) AS rn_num_desc$o$,
  $n$THEN f.titulo::bigint END DESC NULLS FIRST, f.titulo DESC NULLS FIRST, f.created_at DESC) AS rn_num_desc$n$);

NOTIFY pgrst, 'reload schema';
SELECT 'socio do site ativo' AS situacao,
       (SELECT count(*) FROM soc_members WHERE origin = 'site' AND contract_status = 'vigente') AS socios_site_vigentes;
