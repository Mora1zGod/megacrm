-- Nome do sócio SEMPRE em MAIÚSCULAS (03/12/2026, pedido do Gabriel: "padronizar... no portal, pré-preenchido, nos e-mails").
-- Triggers BEFORE "zz_*" (rodam depois das que já existem, por ordem de nome) em soc_members.holder_name,
-- soc_dependents.name e site_orders.holder_name: tira espaço sobrando e põe em maiúsculas (com acento: ção → ÇÃO,
-- sem depender da configuração de idioma do banco). Os já cadastrados são ajustados uma vez (sem gerar histórico).
-- Idempotente.
SET search_path TO whatsapp_hub, extensions, public;

CREATE OR REPLACE FUNCTION whatsapp_hub.name_upper(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(translate(upper(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))),
                          'áàâãäéèêëíìîïóòôõöúùûüçñý', 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ'), '')
$$;

CREATE OR REPLACE FUNCTION whatsapp_hub._name_upper_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.holder_name := coalesce(whatsapp_hub.name_upper(NEW.holder_name), NEW.holder_name); RETURN NEW; END $$;
CREATE OR REPLACE FUNCTION whatsapp_hub._name_upper_dep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.name := coalesce(whatsapp_hub.name_upper(NEW.name), NEW.name); RETURN NEW; END $$;

DROP TRIGGER IF EXISTS zz_soc_member_upper ON whatsapp_hub.soc_members;
CREATE TRIGGER zz_soc_member_upper BEFORE INSERT OR UPDATE OF holder_name ON whatsapp_hub.soc_members
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._name_upper_member();
DROP TRIGGER IF EXISTS zz_soc_dep_upper ON whatsapp_hub.soc_dependents;
CREATE TRIGGER zz_soc_dep_upper BEFORE INSERT OR UPDATE OF name ON whatsapp_hub.soc_dependents
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._name_upper_dep();
DROP TRIGGER IF EXISTS zz_site_order_upper ON whatsapp_hub.site_orders;
CREATE TRIGGER zz_site_order_upper BEFORE INSERT OR UPDATE OF holder_name ON whatsapp_hub.site_orders
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._name_upper_member();

-- os que já existem: ajuste único, sem passar pelas regras/histórico (só o nome muda)
ALTER TABLE whatsapp_hub.soc_members DISABLE TRIGGER USER;
UPDATE whatsapp_hub.soc_members SET holder_name = whatsapp_hub.name_upper(holder_name)
 WHERE holder_name IS DISTINCT FROM whatsapp_hub.name_upper(holder_name) AND whatsapp_hub.name_upper(holder_name) IS NOT NULL;
ALTER TABLE whatsapp_hub.soc_members ENABLE TRIGGER USER;
ALTER TABLE whatsapp_hub.soc_dependents DISABLE TRIGGER USER;
UPDATE whatsapp_hub.soc_dependents SET name = whatsapp_hub.name_upper(name)
 WHERE name IS DISTINCT FROM whatsapp_hub.name_upper(name) AND whatsapp_hub.name_upper(name) IS NOT NULL;
ALTER TABLE whatsapp_hub.soc_dependents ENABLE TRIGGER USER;
ALTER TABLE whatsapp_hub.site_orders DISABLE TRIGGER USER;
UPDATE whatsapp_hub.site_orders SET holder_name = whatsapp_hub.name_upper(holder_name)
 WHERE holder_name IS DISTINCT FROM whatsapp_hub.name_upper(holder_name) AND whatsapp_hub.name_upper(holder_name) IS NOT NULL;
ALTER TABLE whatsapp_hub.site_orders ENABLE TRIGGER USER;

NOTIFY pgrst, 'reload schema';
SELECT 'nomes em maiusculas' AS situacao,
       (SELECT count(*) FROM whatsapp_hub.soc_members WHERE holder_name <> upper(holder_name)) AS socios_fora_do_padrao;
