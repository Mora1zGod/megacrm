-- Anexos dos cartões (Tarefas e quadros) deixam de ser PÚBLICOS (03/12/2026, conferência de segurança do tudo8).
-- Antes: bucket card-attachments público — quem tivesse o link abria o arquivo, sem login. Agora: só quem está logado E enxerga o
-- cartão (o RLS do board_cards decide: mesma organização/permissão). A tela abre com link temporário (1 h).
-- Arquivos: "<id do cartão>/<arquivo>". Os links guardados em card_attachments.url continuam servindo de identificador.
-- As policies antigas do bucket (quaisquer nomes) são trocadas por estas. Idempotente.
DO $do$
DECLARE r record; v_cond text := $c$bucket_id = 'card-attachments' AND EXISTS (SELECT 1 FROM whatsapp_hub.board_cards c WHERE c.id::text = split_part(name, '/', 1))$c$;
BEGIN
  IF to_regclass('storage.objects') IS NULL OR to_regclass('whatsapp_hub.board_cards') IS NULL THEN
    RAISE NOTICE 'Storage ou quadros não instalados — nada a fazer.'; RETURN;
  END IF;
  UPDATE storage.buckets SET public = false WHERE id = 'card-attachments';
  FOR r IN SELECT policyname FROM pg_policies
            WHERE schemaname = 'storage' AND tablename = 'objects'
              AND (coalesce(qual, '') ILIKE '%card-attachments%' OR coalesce(with_check, '') ILIKE '%card-attachments%')
              AND policyname NOT LIKE 'card_attach_%' LOOP
    EXECUTE format('DROP POLICY %I ON storage.objects', r.policyname);
  END LOOP;
  EXECUTE 'DROP POLICY IF EXISTS card_attach_read ON storage.objects';
  EXECUTE 'CREATE POLICY card_attach_read ON storage.objects FOR SELECT TO authenticated USING (' || v_cond || ')';
  EXECUTE 'DROP POLICY IF EXISTS card_attach_insert ON storage.objects';
  EXECUTE 'CREATE POLICY card_attach_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (' || v_cond || ')';
  EXECUTE 'DROP POLICY IF EXISTS card_attach_delete ON storage.objects';
  EXECUTE 'CREATE POLICY card_attach_delete ON storage.objects FOR DELETE TO authenticated USING (' || v_cond || ')';
END $do$;

SELECT 'anexos dos cartoes privados' AS situacao;
