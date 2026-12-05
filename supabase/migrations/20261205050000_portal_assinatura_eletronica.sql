-- =============================================================================
-- Portal do Associado — Atualização do plano com ASSINATURA ELETRÔNICA (05/12/2026, roteiro do Gabriel).
-- * soc_members.address_complement (complemento do endereço; entra também no `address` montado).
-- * portal_otps.purpose 'assinatura': código de uso único para confirmar a identidade na hora de assinar (vai para o contato JÁ
--   validado do associado — o de antes de ele editar os dados).
-- * soc_addendum_acceptances ganha a trilha de evidências da assinatura: código de autenticação (único), IP, navegador, método de
--   autenticação, texto exato do aceite, nº do passaporte, SHA-256 do documento apresentado e do PDF final assinado. O PDF assinado fica
--   em soc_member_documents (kind 'aditivo_assinado', imutável) ligado por document_id; o portal só mostra o arquivo se o SHA-256 bater.
-- * Nada é preenchido pela tela da equipe: grava só a Edge Function portal-associado (service role), com o próprio associado logado —
--   sessão "ver como o associado" (modo equipe) é recusada.
-- Idempotente.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE soc_members ADD COLUMN IF NOT EXISTS address_complement text;
ALTER TABLE soc_members DROP CONSTRAINT IF EXISTS soc_members_complement_chk;
ALTER TABLE soc_members ADD CONSTRAINT soc_members_complement_chk CHECK (address_complement IS NULL OR length(address_complement) <= 80);

ALTER TABLE portal_otps DROP CONSTRAINT IF EXISTS portal_otps_purpose_check;
ALTER TABLE portal_otps ADD CONSTRAINT portal_otps_purpose_check CHECK (purpose IN ('login', 'set_password', 'assinatura'));

ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS signature_code text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS sign_ip text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS sign_user_agent text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS sign_auth text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS accept_text text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS passport text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS presented_sha256 text;
ALTER TABLE soc_addendum_acceptances ADD COLUMN IF NOT EXISTS signed_sha256 text;
CREATE UNIQUE INDEX IF NOT EXISTS soc_addendum_acceptances_sigcode_uq ON soc_addendum_acceptances (signature_code) WHERE signature_code IS NOT NULL;
ALTER TABLE soc_addendum_acceptances DROP CONSTRAINT IF EXISTS soc_addendum_acceptances_sign_chk;
ALTER TABLE soc_addendum_acceptances ADD CONSTRAINT soc_addendum_acceptances_sign_chk CHECK (
  coalesce(length(signature_code), 0) <= 40 AND coalesce(length(sign_ip), 0) <= 64 AND coalesce(length(sign_user_agent), 0) <= 400
  AND coalesce(length(sign_auth), 0) <= 120 AND coalesce(length(accept_text), 0) <= 600 AND coalesce(length(passport), 0) <= 40
  AND (presented_sha256 IS NULL OR presented_sha256 ~ '^[0-9a-f]{64}$') AND (signed_sha256 IS NULL OR signed_sha256 ~ '^[0-9a-f]{64}$'));

-- assinatura registrada não muda depois (só a revogação pela equipe, que já existe)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_acceptance_sig_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
BEGIN
  IF OLD.signature_code IS NOT NULL AND (
       NEW.signature_code IS DISTINCT FROM OLD.signature_code OR NEW.signed_sha256 IS DISTINCT FROM OLD.signed_sha256
    OR NEW.presented_sha256 IS DISTINCT FROM OLD.presented_sha256 OR NEW.document_id IS DISTINCT FROM OLD.document_id
    OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at OR NEW.sign_ip IS DISTINCT FROM OLD.sign_ip OR NEW.accept_text IS DISTINCT FROM OLD.accept_text) THEN
    RAISE EXCEPTION 'Assinatura eletrônica registrada não se altera.';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_soc_acceptance_sig_lock ON soc_addendum_acceptances;
CREATE TRIGGER zz_soc_acceptance_sig_lock BEFORE UPDATE ON soc_addendum_acceptances FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_acceptance_sig_lock();
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_acceptance_sig_lock() FROM PUBLIC, anon, authenticated;
