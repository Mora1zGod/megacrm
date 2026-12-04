-- ============================================================================
-- Sem login, nada do CRM (04/12/2026 — pente fino de segurança)
-- ----------------------------------------------------------------------------
-- O relatório da VPS mostrou: o papel `anon` (quem chama a API sem login, só com a chave pública do site) tinha USAGE no schema
-- whatsapp_hub (migração 20260422120014, feita para o "Testar conexão" do /setup) e EXECUTE em 123 funções — no Postgres toda
-- função nasce executável por PUBLIC. As tabelas estavam protegidas pelo RLS, mas funções SECURITY DEFINER rodam como dono.
-- Site, Portal do associado, recadastramento, cadastro por link, catracas e webhooks NÃO usam esse caminho (passam pelas Edge
-- Functions com a chave do servidor), então nada público para.
-- O que esta migração faz (idempotente):
--   1. Antes de tirar o PUBLIC, dá EXECUTE explícito a authenticated/service_role em toda função que eles já conseguiam executar
--      (ninguém logado perde nada; o que estava revogado de authenticated continua revogado).
--   2. Tira EXECUTE de PUBLIC e anon em todas as funções do whatsapp_hub e o USAGE do schema para anon.
--   3. Função criada daqui para frente ainda nasce com EXECUTE para PUBLIC (padrão do Postgres), mas sem o USAGE do schema o anon
--      não chega nela. NUNCA devolver o USAGE do whatsapp_hub ao anon.
--   4. Tabelas de credenciais/instalação em public (app_settings, org_settings, _bootstrap_state): sem nenhum acesso para anon/authenticated
--      (já tinham RLS sem policy — fica explícito).
--   5. Bucket público whatsapp-hub-agent-media: só imagem, vídeo, áudio e PDF (antes aceitava html/svg com script).
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

DO $$
DECLARE r record; n_auth int := 0; n_srv int := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'whatsapp_hub' AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    IF has_function_privilege('authenticated', r.oid, 'EXECUTE') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig); n_auth := n_auth + 1;
    END IF;
    IF has_function_privilege('service_role', r.oid, 'EXECUTE') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); n_srv := n_srv + 1;
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
  END LOOP;
  RAISE NOTICE 'funções: % com authenticated, % com service_role; anon/PUBLIC sem nenhuma', n_auth, n_srv;
END $$;

REVOKE USAGE ON SCHEMA whatsapp_hub FROM anon;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_settings', 'org_settings', '_bootstrap_state'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets
       SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime',
                                      'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/wav', 'application/pdf']
     WHERE id = 'whatsapp-hub-agent-media';
  END IF;
END $$;

SELECT 'anon sem acesso: ok · anon usa whatsapp_hub? ' || has_schema_privilege('anon', 'whatsapp_hub', 'USAGE')::text
    || ' · funções que anon executa: ' || (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                                             WHERE n.nspname = 'whatsapp_hub' AND has_function_privilege('anon', p.oid, 'EXECUTE'))::text;
NOTIFY pgrst, 'reload schema';
