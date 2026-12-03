-- Transferência do passaporte para OUTRA PESSOA, com o MESMO número (03/12/2026, pedido do Gabriel).
-- O sócio (nº, plano, preço, vigência e parcelas) continua o mesmo; muda o TITULAR. O titular anterior fica em soc_transfers
-- (CPF completo só para quem tem socios.cpf, pela função) e no histórico. Dependentes do antigo saem (motivo: transferência),
-- o acesso ao Portal é zerado (o novo titular faz o "Primeiro acesso"), fotos do rosto antigas saem e o cadastro volta para análise.
-- Só bloqueia plano com transfer_rule = 'nao'. Cobrança em aberto bloqueia (cancele antes: o boleto/Pix está no CPF antigo).
-- Também: foto enviada pelo portal passa a valer na hora (o servidor refaz a imagem); a equipe ainda pode recusar depois.
-- Boas-vindas também pelo WhatsApp (modelo portal_welcome_template) e sessão do portal aberta pela equipe (staff_user_id).
-- Idempotente.
SET search_path TO whatsapp_hub, extensions, public;

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_transfers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  titulo      text,
  from_name   text NOT NULL,
  from_cpf    text,
  from_phone  text,
  from_email  text,
  to_name     text NOT NULL,
  reason      text NOT NULL,
  by_user     uuid,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_transfers_member_idx ON whatsapp_hub.soc_transfers (member_id, at DESC);
ALTER TABLE whatsapp_hub.soc_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS soc_transfers_select ON whatsapp_hub.soc_transfers;
CREATE POLICY soc_transfers_select ON whatsapp_hub.soc_transfers FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')));
REVOKE ALL ON whatsapp_hub.soc_transfers FROM anon, authenticated;
GRANT SELECT (id, org_id, member_id, titulo, from_name, to_name, reason, by_user, at) ON whatsapp_hub.soc_transfers TO authenticated;
GRANT ALL ON whatsapp_hub.soc_transfers TO service_role;

-- p: {name, cpf, birth?, phone?, email?}
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_transfer(p_member uuid, p jsonb, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE m soc_members%ROWTYPE; v_rule text; r text := btrim(coalesce(p_reason, ''));
        v_name text := upper(regexp_replace(btrim(coalesce(p->>'name', '')), '\s+', ' ', 'g'));
        v_cpf text := regexp_replace(coalesce(p->>'cpf', ''), '\D', '', 'g');
        v_phone text := nullif(regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'), '');
        v_email text := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
        v_birth date;
BEGIN
  PERFORM _soc_need('socios.manage');
  SELECT * INTO m FROM soc_members WHERE id = p_member AND org_id = current_org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  IF m.contract_status IN ('encerrado', 'rescindido', 'transferido') THEN RAISE EXCEPTION 'Contrato encerrado não se transfere.'; END IF;
  SELECT transfer_rule INTO v_rule FROM soc_plans WHERE id = m.plan_id;
  -- plano que PROÍBE transferência: só passa com "autorizado pela diretoria" de quem aprova regras/aditivos (fica no histórico)
  IF v_rule = 'nao' THEN
    IF NOT coalesce((p->>'override')::boolean, false) THEN
      RAISE EXCEPTION 'O contrato deste plano diz que o passaporte não é transferível. Para transferir mesmo assim, marque "Autorizado pela diretoria" (só administrador).';
    END IF;
    IF NOT has_perm('socios.addendum_approve') THEN
      RAISE EXCEPTION 'Só um administrador (permissão de aprovar regras e aditivos) pode autorizar transferência fora do contrato.';
    END IF;
    r := r || ' [autorizado pela diretoria: contrato do plano não prevê transferência]';
  END IF;
  IF length(r) < 5 THEN RAISE EXCEPTION 'Informe o motivo (mínimo 5 letras).'; END IF;
  IF length(v_name) < 5 OR position(' ' in v_name) = 0 THEN RAISE EXCEPTION 'Informe o nome completo do novo titular.'; END IF;
  IF NOT _recad_cpf_ok(v_cpf) THEN RAISE EXCEPTION 'CPF do novo titular inválido.'; END IF;
  IF v_cpf = m.holder_cpf THEN RAISE EXCEPTION 'O novo titular é a mesma pessoa.'; END IF;
  IF EXISTS (SELECT 1 FROM soc_members x WHERE x.org_id = m.org_id AND x.holder_cpf = v_cpf AND x.id <> m.id
               AND x.contract_status NOT IN ('encerrado', 'rescindido', 'transferido')) THEN
    RAISE EXCEPTION 'Esse CPF já é titular de outro passaporte ativo.';
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'E-mail inválido.'; END IF;
  IF v_phone IS NOT NULL AND length(v_phone) NOT BETWEEN 10 AND 13 THEN RAISE EXCEPTION 'Celular inválido.'; END IF;
  BEGIN v_birth := nullif(p->>'birth', '')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Data de nascimento inválida.'; END;
  IF EXISTS (SELECT 1 FROM soc_charges WHERE member_id = m.id AND status IN ('pending', 'open')) THEN
    RAISE EXCEPTION 'Há cobrança (Pix/boleto) em aberto no nome do titular atual. Cancele na aba Parcelas antes de transferir.';
  END IF;

  INSERT INTO soc_transfers (org_id, member_id, titulo, from_name, from_cpf, from_phone, from_email, to_name, reason, by_user)
  VALUES (m.org_id, m.id, m.titulo, m.holder_name, m.holder_cpf, m.holder_phone, m.holder_email, v_name, r, auth.uid());

  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', 'Transferência do passaporte: ' || r, true);
  -- dependentes do titular anterior saem (o novo inclui os dele)
  UPDATE soc_dependents SET status = 'retirado', removed_reason = 'Transferência do passaporte para ' || v_name
   WHERE member_id = m.id AND status = 'ativo';
  UPDATE soc_members SET holder_name = v_name, holder_cpf = v_cpf, holder_birth = v_birth, holder_phone = v_phone, holder_email = v_email,
         holder_rg = NULL, holder_rg_issuer = NULL, address = NULL, address_cep = NULL, address_street = NULL, address_number = NULL,
         address_district = NULL, address_city = NULL, address_uf = NULL, fin_resp_name = NULL, fin_resp_phone = NULL,
         asaas_customer_id = NULL, contact_id = NULL, registration_status = 'pendente_analise', facial_status = 'nao_cadastrado'
   WHERE id = m.id;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
  -- portal do titular anterior: sem acesso (o novo faz o primeiro acesso com o CPF dele)
  IF to_regclass('whatsapp_hub.portal_accounts') IS NOT NULL THEN
    UPDATE portal_sessions SET revoked_at = now() WHERE member_id = m.id AND revoked_at IS NULL;
    DELETE FROM portal_devices WHERE member_id = m.id;
    DELETE FROM portal_otps WHERE member_id = m.id;
    DELETE FROM portal_accounts WHERE member_id = m.id;
  END IF;
  IF to_regclass('whatsapp_hub.soc_face_photos') IS NOT NULL THEN
    UPDATE soc_face_photos SET status = 'substituida' WHERE member_id = m.id AND status IN ('enviada', 'aprovada');
  END IF;
  INSERT INTO soc_events (org_id, member_id, kind, actor, meta) VALUES (m.org_id, m.id, 'observacao', auth.uid(),
    jsonb_build_object('texto', 'Passaporte nº ' || coalesce(m.titulo, '—') || ' transferido de ' || m.holder_name || ' (CPF ' || _soc_mask_cpf(m.holder_cpf) || ') para '
      || v_name || ' (CPF ' || _soc_mask_cpf(v_cpf) || '). Motivo: ' || r || '. Dependentes anteriores retirados; o novo titular faz o primeiro acesso ao portal.'));
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_member_transfer(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_member_transfer(uuid, jsonb, text) TO authenticated;

-- a equipe pode recusar também uma foto que já valeu (o portal aprova sozinho)
DO $do$
DECLARE d text;
BEGIN
  IF to_regprocedure('whatsapp_hub.soc_face_review(uuid, boolean, text)') IS NULL THEN RETURN; END IF;
  d := pg_get_functiondef('whatsapp_hub.soc_face_review(uuid, boolean, text)'::regprocedure);
  IF position($q$f.status NOT IN ('enviada', 'aprovada')$q$ in d) > 0 THEN RETURN; END IF;
  d := replace(d, $q$IF f.status <> 'enviada' THEN RAISE EXCEPTION 'Esta foto já foi conferida.'; END IF;$q$,
                  $q$IF f.status NOT IN ('enviada', 'aprovada') OR (p_approve AND f.status = 'aprovada') THEN RAISE EXCEPTION 'Esta foto já foi conferida.'; END IF;$q$);
  EXECUTE d;
END $do$;

ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS portal_welcome_template text NOT NULL DEFAULT 'amai_boas_vindas';
-- "ver como o associado" (lupa da lista de Sócios): sessão do portal aberta pela equipe fica marcada com quem abriu
ALTER TABLE whatsapp_hub.portal_sessions ADD COLUMN IF NOT EXISTS staff_user_id uuid;

NOTIFY pgrst, 'reload schema';
SELECT 'transferencia do passaporte' AS situacao;
