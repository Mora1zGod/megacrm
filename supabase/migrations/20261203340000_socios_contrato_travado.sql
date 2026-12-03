-- Dados do contrato TRAVADOS depois de ativo (03/12/2026, pedido do Gabriel: "tem coisa aqui que não pode ser alterada").
-- Com o contrato fora de rascunho/aguardando, a tela NÃO altera: nº do passaporte, data do contrato, marco/início/fim da vigência,
-- pessoas, versão contratual, cedente/CNPJ, valor e lote contratados. Campo VAZIO ainda pode ser preenchido (sócios antigos do Pocket).
-- Corrigir valor já preenchido: soc_member_contract_fix (só quem aprova regras/aditivos = administrador, com motivo, fica no histórico).
-- Funções do sistema (soc_rpc: compra no site, transferência, migração de plano) continuam podendo. Idempotente.
SET search_path TO whatsapp_hub, extensions, public;

CREATE OR REPLACE FUNCTION whatsapp_hub._soc_member_contract_lock() RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE o jsonb; n jsonb; k text;
        v_labels jsonb := '{"titulo":"Nº do passaporte","contract_date":"Data do contrato","start_milestone":"Marco de início","start_date":"Início da vigência",
          "renewal_date":"Fim da vigência","people_count":"Pessoas no contrato","contract_version":"Versão contratual","cedente_name":"Cedente",
          "cedente_cnpj":"CNPJ do cedente","acquisition_cents":"Valor de aquisição","contract_lote":"Lote"}';
BEGIN
  IF auth.uid() IS NULL OR coalesce(current_setting('whatsapp_hub.soc_rpc', true), '') = '1' THEN RETURN NEW; END IF;
  IF OLD.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') THEN RETURN NEW; END IF;
  o := to_jsonb(OLD); n := to_jsonb(NEW);
  FOR k IN SELECT jsonb_object_keys(v_labels) LOOP
    IF o->k IS NOT NULL AND o->>k IS NOT NULL AND (n->k) IS DISTINCT FROM (o->k) THEN
      RAISE EXCEPTION 'Contrato ativo: "%" não se altera aqui. Para corrigir, use "Corrigir dados do contrato" (administrador, com motivo).', v_labels->>k;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_soc_member_contract_lock ON whatsapp_hub.soc_members;
CREATE TRIGGER zz_soc_member_contract_lock BEFORE UPDATE ON whatsapp_hub.soc_members
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_member_contract_lock();

-- correção autorizada (p: só as chaves que mudam; valores em texto como a tela manda)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_contract_fix(p_member uuid, p jsonb, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE r text := btrim(coalesce(p_reason, '')); k text;
        v_ok text[] := ARRAY['titulo', 'contract_date', 'start_milestone', 'start_date', 'renewal_date', 'people_count', 'contract_version', 'cedente_name', 'cedente_cnpj'];
BEGIN
  PERFORM _soc_need('socios.manage');
  IF NOT has_perm('socios.addendum_approve') THEN RAISE EXCEPTION 'Só administrador corrige dados de contrato ativo.'; END IF;
  IF length(r) < 5 THEN RAISE EXCEPTION 'Informe o motivo da correção (mínimo 5 letras).'; END IF;
  IF NOT EXISTS (SELECT 1 FROM soc_members WHERE id = p_member AND org_id = current_org_id()) THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  FOR k IN SELECT jsonb_object_keys(coalesce(p, '{}')) LOOP
    IF NOT k = ANY (v_ok) THEN RAISE EXCEPTION 'Campo não pode ser corrigido por aqui: %', k; END IF;
  END LOOP;
  IF p ? 'cedente_cnpj' AND nullif(p->>'cedente_cnpj', '') IS NOT NULL AND p->>'cedente_cnpj' !~ '^[0-9]{14}$' THEN RAISE EXCEPTION 'CNPJ do cedente com 14 números.'; END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', 'Correção de dados do contrato: ' || r, true);
  UPDATE soc_members SET
    titulo = CASE WHEN p ? 'titulo' THEN nullif(btrim(p->>'titulo'), '') ELSE titulo END,
    contract_date = CASE WHEN p ? 'contract_date' THEN nullif(p->>'contract_date', '')::date ELSE contract_date END,
    start_milestone = CASE WHEN p ? 'start_milestone' THEN coalesce(nullif(p->>'start_milestone', ''), 'a_validar') ELSE start_milestone END,
    start_date = CASE WHEN p ? 'start_date' THEN nullif(p->>'start_date', '')::date ELSE start_date END,
    renewal_date = CASE WHEN p ? 'renewal_date' THEN nullif(p->>'renewal_date', '')::date ELSE renewal_date END,
    people_count = CASE WHEN p ? 'people_count' THEN nullif(p->>'people_count', '')::smallint ELSE people_count END,
    contract_version = CASE WHEN p ? 'contract_version' THEN nullif(btrim(p->>'contract_version'), '') ELSE contract_version END,
    cedente_name = CASE WHEN p ? 'cedente_name' THEN nullif(btrim(p->>'cedente_name'), '') ELSE cedente_name END,
    cedente_cnpj = CASE WHEN p ? 'cedente_cnpj' THEN nullif(p->>'cedente_cnpj', '') ELSE cedente_cnpj END
  WHERE id = p_member;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_member_contract_fix(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_member_contract_fix(uuid, jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
SELECT 'contrato travado' AS situacao;
