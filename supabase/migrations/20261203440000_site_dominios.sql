-- Domínios públicos do site e do Portal do Associado (03/12/2026).
-- site_settings.site_domain / portal_domain: quando preenchidos, os links que o sistema manda (boas-vindas por e-mail e WhatsApp,
-- aviso de vencimento) usam https://<domínio> em vez de crm.amaipark.com/site/<apelido>. Vazio = jeito antigo.
-- Só subdomínio de amaipark.com (o navegador também só abre esses domínios no modo público — src/lib/publicHosts.ts).
SET search_path TO whatsapp_hub;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS site_domain text;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS portal_domain text;
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_settings_domains_chk') THEN
    ALTER TABLE site_settings ADD CONSTRAINT site_settings_domains_chk CHECK (
      (site_domain IS NULL OR site_domain ~ '^[a-z0-9-]+\.amaipark\.com$') AND
      (portal_domain IS NULL OR portal_domain ~ '^[a-z0-9-]+\.amaipark\.com$'));
  END IF;
END $do$;
SELECT 'dominios do site' AS situacao;
