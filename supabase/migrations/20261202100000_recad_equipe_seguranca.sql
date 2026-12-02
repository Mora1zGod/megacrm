-- ============================================================================
-- 02/12/2026 — (1) Recadastramento aberto PELA EQUIPE  (2) arquivos: nada que rode script em bucket público.
-- ----------------------------------------------------------------------------
-- (1) Quem não consegue usar o link: a AMAIA transfere ([HANDOFF]) e a atendente cria o envio na Central
--     ("Novo pela equipe"). recad_team_create(p) cria o envio como "Incompleto" (status 'enviando'), com created_by = quem criou,
--     consentimento = a confirmação da atendente de que o associado autorizou. Depois a equipe usa o que já existe na Central
--     (Anexar arquivo, dependentes, Editar dados) e "Concluir envio". Não passa pelo limite de 5 envios/IP do formulário público.
--     Mesmo bloqueio de repetição do formulário: CPF com envio novo/em análise/pendente/conferido/lançado → recusa com o protocolo.
-- (2) Depois do ataque ao sistema anterior (foto com script escondido, 01/12/2026): o bucket PÚBLICO de logos deixa de aceitar SVG
--     (SVG pode carregar script) e o bucket público de mídias do agente passa a aceitar só imagem, vídeo, áudio e PDF.
--     Arquivos já guardados não mudam. Os demais buckets com upload de fora já tinham lista fechada (imagem/PDF).
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.recad_submissions ADD COLUMN IF NOT EXISTS created_by uuid;   -- NULL = o próprio associado pelo link

-- created_by só o banco grava (a tela não muda)
CREATE OR REPLACE FUNCTION whatsapp_hub._recad_sub_created_by_lock()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF current_user = 'authenticated' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Esse campo do recadastramento não pode ser alterado.';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recad_sub_created_by_lock ON whatsapp_hub.recad_submissions;
CREATE TRIGGER recad_sub_created_by_lock BEFORE UPDATE ON whatsapp_hub.recad_submissions
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._recad_sub_created_by_lock();

-- CPF com dígitos verificadores
CREATE OR REPLACE FUNCTION whatsapp_hub._recad_cpf_ok(c text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE s int; d int; i int;
BEGIN
  IF c IS NULL OR c !~ '^[0-9]{11}$' OR c ~ '^(\d)\1{10}$' THEN RETURN false; END IF;
  s := 0; FOR i IN 1..9 LOOP s := s + substr(c, i, 1)::int * (11 - i); END LOOP;
  d := (s * 10) % 11; IF d = 10 THEN d := 0; END IF;
  IF d <> substr(c, 10, 1)::int THEN RETURN false; END IF;
  s := 0; FOR i IN 1..10 LOOP s := s + substr(c, i, 1)::int * (12 - i); END LOOP;
  d := (s * 10) % 11; IF d = 10 THEN d := 0; END IF;
  RETURN d = substr(c, 11, 1)::int;
END $$;

-- p: {plan, people_count?, passport_number?, holder_name, holder_cpf, holder_birth?, holder_email?, holder_phone?, portal_access, authorized:true}
CREATE OR REPLACE FUNCTION whatsapp_hub.recad_team_create(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := current_org_id();
  v_plan text := p->>'plan';
  v_people smallint;
  v_name text := btrim(regexp_replace(coalesce(p->>'holder_name', ''), '\s+', ' ', 'g'));
  v_cpf text := regexp_replace(coalesce(p->>'holder_cpf', ''), '\D', '', 'g');
  v_email text := nullif(lower(btrim(coalesce(p->>'holder_email', ''))), '');
  v_phone text := nullif(regexp_replace(coalesce(p->>'holder_phone', ''), '\D', '', 'g'), '');
  v_birth date;
  v_pass text := nullif(btrim(coalesce(p->>'passport_number', '')), '');
  v_portal text := coalesce(p->>'portal_access', 'email');
  v_dup bigint;
  v_id uuid; v_prot bigint;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT current_org_active() OR NOT has_perm('recad.manage') THEN
    RAISE EXCEPTION 'Seu perfil não permite abrir recadastramento.';
  END IF;
  IF coalesce((p->>'authorized')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirme que o associado autorizou a equipe a fazer o recadastramento por ele.';
  END IF;
  IF v_plan NOT IN ('amai10', 'infinity', 'nao_sei') THEN RAISE EXCEPTION 'Escolha o passaporte.'; END IF;
  IF length(v_name) < 3 OR length(v_name) > 120 OR v_name !~ ' ' THEN RAISE EXCEPTION 'Informe o nome completo do titular.'; END IF;
  IF NOT _recad_cpf_ok(v_cpf) THEN RAISE EXCEPTION 'CPF do titular inválido.'; END IF;
  IF v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN RAISE EXCEPTION 'E-mail inválido.'; END IF;
  IF v_phone IS NOT NULL THEN
    v_phone := regexp_replace(v_phone, '^55(\d{10,11})$', '\1');
    IF v_phone !~ '^[0-9]{10,11}$' THEN RAISE EXCEPTION 'WhatsApp inválido: informe DDD + número.'; END IF;
  END IF;
  IF v_portal NOT IN ('email', 'whatsapp') THEN RAISE EXCEPTION 'Escolha como o associado recebe o acesso ao Portal.'; END IF;
  IF v_portal = 'email' AND v_email IS NULL THEN RAISE EXCEPTION 'Para receber o acesso por e-mail, informe o e-mail.'; END IF;
  IF v_portal = 'whatsapp' AND v_phone IS NULL THEN RAISE EXCEPTION 'Para receber o acesso por WhatsApp, informe o WhatsApp.'; END IF;
  IF v_pass IS NOT NULL AND length(v_pass) > 40 THEN RAISE EXCEPTION 'Nº do passaporte muito longo.'; END IF;
  IF nullif(p->>'holder_birth', '') IS NOT NULL THEN
    BEGIN v_birth := (p->>'holder_birth')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Data de nascimento inválida.'; END;
    IF v_birth > current_date OR v_birth < date '1900-01-01' THEN RAISE EXCEPTION 'Data de nascimento inválida.'; END IF;
  END IF;
  IF v_plan = 'amai10' THEN
    v_people := nullif(p->>'people_count', '')::smallint;
    IF v_people IS NULL OR v_people NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'AMAI 10: informe de 1 a 10 pessoas (contando o titular).'; END IF;
  END IF;

  SELECT s.protocol INTO v_dup FROM recad_submissions s
   WHERE s.org_id = v_org AND s.holder_cpf = v_cpf AND s.status IN ('novo', 'em_analise', 'pendente', 'conferido', 'lancado')
   ORDER BY s.created_at LIMIT 1;
  IF v_dup IS NOT NULL THEN
    RAISE EXCEPTION 'Este CPF já tem recadastramento enviado (protocolo %). Abra esse protocolo na Central.', v_dup;
  END IF;

  INSERT INTO recad_submissions (org_id, link_id, status, plan, people_count, passport_number, holder_name, holder_cpf, holder_birth,
                                 holder_email, holder_phone, portal_access, consent_at, ip, user_agent, created_by)
  VALUES (v_org, (SELECT l.id FROM recad_links l WHERE l.org_id = v_org AND l.is_active ORDER BY l.created_at DESC LIMIT 1),
          'enviando', v_plan, v_people, v_pass, v_name, v_cpf, v_birth, v_email, v_phone, v_portal, now(), NULL, 'equipe', auth.uid())
  RETURNING id, protocol INTO v_id, v_prot;

  INSERT INTO recad_events (org_id, submission_id, kind, actor, meta)
  VALUES (v_org, v_id, 'criado_equipe', auth.uid(), jsonb_build_object('texto', 'Aberto pela equipe com autorização do associado'));
  RETURN jsonb_build_object('id', v_id, 'protocol', v_prot);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.recad_team_create(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.recad_team_create(jsonb) TO authenticated;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._recad_cpf_ok(text) FROM PUBLIC, anon;

-- ------------------------------------------------------------------ (2) buckets públicos sem tipos que rodam script
UPDATE storage.buckets SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']
 WHERE id = 'whatsapp-hub-logos';
UPDATE storage.buckets SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime',
  'video/webm', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/webm', 'application/pdf']
 WHERE id = 'whatsapp-hub-agent-media';

NOTIFY pgrst, 'reload schema';
