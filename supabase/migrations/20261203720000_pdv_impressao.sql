-- PDV: impressão térmica (Elgin i9, 80 mm) — textos legais por tipo de comprovante, cabeçalho da empresa e registro de cada
-- impressão (a reimpressão sai marcada "2ª VIA" e fica no histórico). Idempotente. (03/12/2026)
-- Os textos padrão abaixo são um ponto de partida: devem ser revisados pelo jurídico (Configurações do PDV → Textos dos comprovantes).
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub, extensions, public;

ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS terms_sale    text CHECK (terms_sale    IS NULL OR length(terms_sale)    <= 1500);
ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS terms_dayuse  text CHECK (terms_dayuse  IS NULL OR length(terms_dayuse)  <= 1500);
ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS terms_parking text CHECK (terms_parking IS NULL OR length(terms_parking) <= 1500);
ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS terms_card    text CHECK (terms_card    IS NULL OR length(terms_card)    <= 1500);

UPDATE whatsapp_hub.pdv_settings SET terms_sale = coalesce(terms_sale,
'Documento sem valor fiscal. Comprovante de pagamento da operação realizada neste caixa. Confira o troco e os produtos antes de sair do caixa. Guarde este comprovante: ele é necessário para qualquer solicitação de troca, cancelamento ou reembolso, que segue o Regimento Interno e o Código de Defesa do Consumidor.'),
  terms_dayuse = coalesce(terms_dayuse,
'Ingresso válido somente na data impressa e para UMA entrada: após a leitura na catraca o QR Code perde a validade. O ingresso é ao portador: guarde-o como dinheiro; o parque não emite outro em caso de perda, extravio ou cópia já utilizada. A entrada implica o conhecimento e a aceitação do Regimento Interno (disponível na bilheteria e no site), inclusive regras de segurança, idade, altura e uso das atrações. Menores de 18 anos somente acompanhados do responsável legal. Remarcação, cancelamento e reembolso conforme o Regimento Interno e o Código de Defesa do Consumidor.'),
  terms_parking = coalesce(terms_parking,
'Ticket válido somente na data impressa e para UMA liberação: após a leitura o QR Code perde a validade. Apresente este ticket na saída. Não deixe objetos de valor à vista no veículo. Respeite a sinalização e o limite de velocidade. Ocorrências devem ser comunicadas à administração antes de deixar o estacionamento.'),
  terms_card = coalesce(terms_card,
'O cartão do parque é ao portador: quem estiver com ele pode usar o saldo. Em caso de perda ou roubo, comunique a bilheteria com este comprovante para bloqueio do saldo restante. O saldo vale para consumo nos pontos de venda do parque. Devolução de saldo não utilizado conforme o Regimento Interno e o Código de Defesa do Consumidor, mediante este comprovante.');

-- registro de impressões (quem, quando, o quê) — reimpressão = "2ª VIA"
CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_print_log (
  id         bigserial PRIMARY KEY,
  org_id     uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  sale_id    uuid REFERENCES whatsapp_hub.pdv_sales(id),
  session_id uuid REFERENCES whatsapp_hub.pdv_sessions(id),
  kind       text NOT NULL CHECK (kind IN ('venda', 'fechamento', 'movimento', 'cancelamento')),
  printed_by uuid,
  printed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_print_log_sale_idx ON whatsapp_hub.pdv_print_log (sale_id);
ALTER TABLE whatsapp_hub.pdv_print_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.pdv_print_log FROM anon, authenticated;
GRANT SELECT ON whatsapp_hub.pdv_print_log TO authenticated;
GRANT ALL ON whatsapp_hub.pdv_print_log TO service_role;
DROP POLICY IF EXISTS pdv_print_log_sel ON whatsapp_hub.pdv_print_log;
CREATE POLICY pdv_print_log_sel ON whatsapp_hub.pdv_print_log FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active())
         AND ((SELECT whatsapp_hub.has_perm('pdv.view')) OR (SELECT whatsapp_hub.has_perm('pdv.sell'))));

-- marca a impressão e devolve quantas vezes já tinha sido impressa (0 = original)
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_print_mark(p_kind text, p_sale uuid, p_session uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); n int;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  IF p_sale IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pdv_sales WHERE id = p_sale AND org_id = v_org) THEN RAISE EXCEPTION 'Venda não encontrada.'; END IF;
  IF p_session IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pdv_sessions WHERE id = p_session AND org_id = v_org) THEN RAISE EXCEPTION 'Caixa não encontrado.'; END IF;
  SELECT count(*) INTO n FROM pdv_print_log WHERE org_id = v_org AND kind = p_kind
     AND sale_id IS NOT DISTINCT FROM p_sale AND session_id IS NOT DISTINCT FROM p_session;
  INSERT INTO pdv_print_log (org_id, sale_id, session_id, kind, printed_by) VALUES (v_org, p_sale, p_session, p_kind, auth.uid());
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.pdv_print_mark(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_print_mark(text, uuid, uuid) TO authenticated;

-- cabeçalho do comprovante = empresa padrão da org (razão social, CNPJ, endereço, telefone) + nomes dos operadores
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_receipt_header() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); c record;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  SELECT * INTO c FROM fin_companies WHERE org_id = v_org AND is_active ORDER BY is_default DESC, created_at LIMIT 1;
  RETURN jsonb_build_object(
    'name', coalesce(c.name, ''), 'legal_name', coalesce(c.legal_name, c.name, ''), 'cnpj', coalesce(c.cnpj, ''),
    'address', concat_ws(', ', nullif(c.street, ''), nullif(c.street_number, ''), nullif(c.district, '')),
    'city', concat_ws(' - ', nullif(c.city, ''), nullif(c.state, '')), 'phone', coalesce(c.phone, ''),
    'operators', (SELECT coalesce(jsonb_object_agg(u.user_id, coalesce(nullif(u.display_name, ''), split_part(au.email, '@', 1))), '{}'::jsonb)
                    FROM app_users u LEFT JOIN auth.users au ON au.id = u.user_id WHERE u.org_id = v_org));
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.pdv_receipt_header() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_receipt_header() TO authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_settings_save(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage');
BEGIN
  INSERT INTO pdv_settings (org_id) VALUES (v_org) ON CONFLICT DO NOTHING;
  UPDATE pdv_settings SET
    dayuse_daily_capacity = CASE WHEN p ? 'dayuse_daily_capacity' THEN nullif(p->>'dayuse_daily_capacity', '')::int ELSE dayuse_daily_capacity END,
    dayuse_days_ahead = coalesce((p->>'dayuse_days_ahead')::int, dayuse_days_ahead),
    tef_enabled = coalesce((p->>'tef_enabled')::boolean, tef_enabled),
    tef_agent_url = coalesce(nullif(p->>'tef_agent_url', ''), tef_agent_url),
    receipt_footer = CASE WHEN p ? 'receipt_footer' THEN nullif(p->>'receipt_footer', '') ELSE receipt_footer END,
    terms_sale    = CASE WHEN p ? 'terms_sale'    THEN nullif(btrim(p->>'terms_sale'), '')    ELSE terms_sale END,
    terms_dayuse  = CASE WHEN p ? 'terms_dayuse'  THEN nullif(btrim(p->>'terms_dayuse'), '')  ELSE terms_dayuse END,
    terms_parking = CASE WHEN p ? 'terms_parking' THEN nullif(btrim(p->>'terms_parking'), '') ELSE terms_parking END,
    terms_card    = CASE WHEN p ? 'terms_card'    THEN nullif(btrim(p->>'terms_card'), '')    ELSE terms_card END,
    updated_at = now()
  WHERE org_id = v_org;
END $$;

NOTIFY pgrst, 'reload schema';
