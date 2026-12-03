-- Biblioteca de mídia do site: "permission denied for table site_audit" ao enviar arquivo (03/12/2026).
-- O gatilho _site_media_biu grava a trilha em site_audit, mas rodava com o usuário da tela (que só pode LER site_audit).
-- Passa a rodar como dono (igual ao _site_settings_audit). O gatilho continua conferindo a pasta da organização e preenche
-- created_by com quem enviou (auth.uid() lê o token mesmo como dono). Idempotente.
SET search_path TO whatsapp_hub;
DO $do$
BEGIN
  IF to_regprocedure('whatsapp_hub._site_media_biu()') IS NULL THEN RAISE NOTICE 'Biblioteca do site não instalada — nada a fazer.'; RETURN; END IF;
  ALTER FUNCTION whatsapp_hub._site_media_biu() SECURITY DEFINER;
  REVOKE ALL ON FUNCTION whatsapp_hub._site_media_biu() FROM PUBLIC, anon, authenticated;
END $do$;
SELECT 'biblioteca do site: envio corrigido' AS situacao;
