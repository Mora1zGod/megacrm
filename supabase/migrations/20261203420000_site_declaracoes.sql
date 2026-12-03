-- Declarações e autorizações do checkout do site (03/12/2026, pedido do Gabriel): as 9 declarações do site antigo, sem o aviso de
-- "PDF disponível" (documento só se visualiza). Publica como versão nova do conteúdo do site (entra no Histórico, dá para voltar).
-- Só troca o texto de quem ainda está com o texto curto antigo (não tem a declaração de biometria); quem já mudou na tela fica como está.
-- O aceite de cada pedido grava o texto publicado (accepted_docs.decl_body). Idempotente.
SET search_path TO whatsapp_hub;
DO $do$
DECLARE r record; v_txt text := $t$Declaro que tive acesso, para leitura, aos documentos oficiais do {plano} (contrato, Regimento Interno e Política de Privacidade) antes da assinatura deste Termo.

Compreendi todas as condições do {plano} e concordo com os termos do Contrato de Cessão de Direito de Uso e do Regimento Interno do AMAI PARK.

Autorizo o tratamento dos meus dados pessoais e dos beneficiários para execução do contrato, gestão do programa e controle de acesso ao parque, conforme a Lei Geral de Proteção de Dados (LGPD).

*Autorizo o uso dos meus dados biométricos (reconhecimento facial) e dos meus dependentes/beneficiários para identificação e controle de acesso ao parque.*

Declaro que as informações prestadas neste Termo são verdadeiras e assumo a responsabilidade por sua atualização sempre que houver alteração.

Declaro que compreendi que o acesso ao parque está sujeito às regras operacionais previstas no Regimento Interno e ao cumprimento das obrigações contratuais.

Comprometo-me a manter meus dados cadastrais e dos beneficiários sempre atualizados.

Estou ciente de que o uso do {plano} está condicionado ao cumprimento do Regimento Interno do parque.

A contratação foi realizada por livre e espontânea manifestação de vontade, sem coação ou vício de consentimento.$t$; v_new integer; v_c jsonb;
BEGIN
  IF to_regclass('whatsapp_hub.site_content') IS NULL THEN RAISE NOTICE 'Conteúdo do site não instalado — nada a fazer.'; RETURN; END IF;
  FOR r IN SELECT * FROM site_content
            WHERE coalesce(published #>> '{checkout,decl_body}', '') NOT ILIKE '%dados biométricos%' FOR UPDATE LOOP
    v_c := jsonb_set(r.published, '{checkout}', coalesce(r.published -> 'checkout', '{}'::jsonb) || jsonb_build_object('decl_body', v_txt));
    v_new := r.published_version + 1;
    UPDATE site_content SET published = v_c, published_version = v_new, published_at = now(), published_by = NULL,
           draft = jsonb_set(r.draft, '{checkout}', coalesce(r.draft -> 'checkout', '{}'::jsonb) || jsonb_build_object('decl_body', v_txt))
     WHERE org_id = r.org_id;
    INSERT INTO site_content_history (org_id, version, content, note, published_by)
    VALUES (r.org_id, v_new, v_c, 'Declarações e autorizações: as 9 declarações (atualização do sistema)', NULL);
    INSERT INTO site_audit (org_id, actor, action, detail) VALUES (r.org_id, NULL, 'publicado', jsonb_build_object('versao', v_new, 'nota', 'declarações (atualização do sistema)'));
  END LOOP;
END $do$;
SELECT 'declaracoes do site publicadas' AS situacao;
