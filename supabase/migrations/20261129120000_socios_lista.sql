-- ============================================================================
-- SÓCIOS — tela 1 (listagem) conforme o PROMPT MESTRE (29/11/2026)
-- ----------------------------------------------------------------------------
-- 1) Situações SEPARADAS (nunca um enum só):
--      contract_status      contrato: rascunho, aguardando_documentos, aguardando_aceite, vigente, encerrado, rescindido, transferido
--      registration_status  cadastro: pendente_analise, conferido, documentos_faltantes
--      financeiro           CALCULADO das parcelas reais: sem_lancamentos, em_dia, inadimplente, acordo (has_agreement)
--      acesso               CALCULADO: bloqueado (contrato não vigente ou inadimplente), facial_pendente, apto
--      pocket_status        espelho da situação no Pocket — só preenchido por importação/integração (NULL = sem dado do Pocket)
--    A antiga coluna `status` (que misturava tudo) vira `pocket_status`; o valor antigo serve só para o backfill do contrato e
--    é apagado onde não veio do Pocket (nada veio: ainda não há importação).
-- 2) Origem do dado: origin (crm, recadastro, importacao, pocket), external_ref, last_sync_at.
-- 3) Aditivo: addendum_status (nao_aplicavel, disponivel, enviado, aceito, recusado, revogado). Nada de "vigente" só porque há PDF.
-- 4) Cadastro facial: facial_status informado pela equipe até a integração Control iD (a tela diz isso).
-- 5) CPF protegido: a equipe NÃO lê holder_cpf da tabela (privilégio de coluna). A lista mostra mascarado; o completo só com
--    socios.cpf, pela função soc_member_cpf (registrada no histórico).
-- 6) Lista paginada no servidor: soc_members_page(filtros) e soc_members_summary() (SECURITY DEFINER com o mesmo predicado do RLS).
-- 7) Observação: soc_add_note (histórico, só inclusão).
-- Permissões novas: socios.cpf (ver CPF completo) e socios.export (exportar).
-- Idempotente.
-- ============================================================================
SET search_path TO whatsapp_hub, extensions, public;

INSERT INTO whatsapp_hub.permissions (key, module, action, label, sort) VALUES
  ('socios.cpf',    'socios', 'cpf',    'Ver CPF completo dos sócios', 1752),
  ('socios.export', 'socios', 'export', 'Exportar lista de sócios', 1753)
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module, action = EXCLUDED.action, sort = EXCLUDED.sort;
INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT DISTINCT rp.role_id, k FROM whatsapp_hub.role_permissions rp, unnest(ARRAY['socios.cpf', 'socios.export']) k
 WHERE rp.permission_key = 'recad.manage'
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------------ colunas
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS contract_status text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS registration_status text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS has_agreement boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS facial_status text NOT NULL DEFAULT 'nao_cadastrado';
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS addendum_status text NOT NULL DEFAULT 'nao_aplicavel';
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'crm';
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS external_ref text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS last_sync_at timestamptz;

-- status (misturado) → pocket_status, com backfill do contrato/cadastro a partir do valor antigo
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'whatsapp_hub' AND table_name = 'soc_members' AND column_name = 'status')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'whatsapp_hub' AND table_name = 'soc_members' AND column_name = 'pocket_status') THEN
    -- backfill sem disparar os triggers antigos (o _soc_log antigo lê NEW.status e não deve gravar histórico de migração)
    ALTER TABLE whatsapp_hub.soc_members DISABLE TRIGGER USER;
    UPDATE whatsapp_hub.soc_members SET
      origin = CASE WHEN recad_submission_id IS NOT NULL THEN 'recadastro' ELSE origin END,
      registration_status = COALESCE(registration_status, CASE WHEN recad_submission_id IS NOT NULL THEN 'conferido' ELSE 'pendente_analise' END),
      contract_status = COALESCE(contract_status, CASE status
        WHEN 'rescindido' THEN 'rescindido' WHEN 'transferido' THEN 'transferido' WHEN 'inativo' THEN 'encerrado'
        ELSE CASE WHEN recad_submission_id IS NOT NULL AND status IN ('ativo', 'inadimplente') THEN 'vigente' ELSE 'aguardando_documentos' END END);
    ALTER TABLE whatsapp_hub.soc_members RENAME COLUMN status TO pocket_status;
    ALTER TABLE whatsapp_hub.soc_members ALTER COLUMN pocket_status DROP NOT NULL;
    ALTER TABLE whatsapp_hub.soc_members ALTER COLUMN pocket_status DROP DEFAULT;
    UPDATE whatsapp_hub.soc_members SET pocket_status = NULL WHERE origin NOT IN ('pocket', 'importacao');
    ALTER TABLE whatsapp_hub.soc_members ENABLE TRIGGER USER;
  END IF;
END $$;
UPDATE whatsapp_hub.soc_members SET registration_status = 'pendente_analise' WHERE registration_status IS NULL;
UPDATE whatsapp_hub.soc_members SET contract_status = 'aguardando_documentos' WHERE contract_status IS NULL;
ALTER TABLE whatsapp_hub.soc_members ALTER COLUMN contract_status SET DEFAULT 'aguardando_documentos';
ALTER TABLE whatsapp_hub.soc_members ALTER COLUMN contract_status SET NOT NULL;
ALTER TABLE whatsapp_hub.soc_members ALTER COLUMN registration_status SET DEFAULT 'pendente_analise';
ALTER TABLE whatsapp_hub.soc_members ALTER COLUMN registration_status SET NOT NULL;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('soc_members_contract_chk', 'contract_status IN (''rascunho'', ''aguardando_documentos'', ''aguardando_aceite'', ''vigente'', ''encerrado'', ''rescindido'', ''transferido'')'),
    ('soc_members_registration_chk', 'registration_status IN (''pendente_analise'', ''conferido'', ''documentos_faltantes'')'),
    ('soc_members_facial_chk', 'facial_status IN (''nao_cadastrado'', ''pendente'', ''cadastrado'')'),
    ('soc_members_addendum_chk', 'addendum_status IN (''nao_aplicavel'', ''disponivel'', ''enviado'', ''aceito'', ''recusado'', ''revogado'')'),
    ('soc_members_origin_chk', 'origin IN (''crm'', ''recadastro'', ''importacao'', ''pocket'')')
  ) AS t(name, expr) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.name) THEN
      EXECUTE format('ALTER TABLE whatsapp_hub.soc_members ADD CONSTRAINT %I CHECK (%s)', c.name, c.expr);
    END IF;
  END LOOP;
END $$;
DROP INDEX IF EXISTS whatsapp_hub.soc_members_org_status_idx;
CREATE INDEX IF NOT EXISTS soc_members_org_contract_idx ON whatsapp_hub.soc_members (org_id, contract_status);
CREATE INDEX IF NOT EXISTS soc_members_org_name_idx ON whatsapp_hub.soc_members (org_id, holder_name);

-- ------------------------------------------------------------------------ histórico com as situações separadas
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_member uuid; v_org uuid; v_kind text; v_meta jsonb := '{}'::jsonb;
BEGIN
  IF TG_TABLE_NAME = 'soc_members' THEN
    v_member := NEW.id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN
      v_kind := CASE WHEN NEW.recad_submission_id IS NOT NULL THEN 'criado_do_recadastro' ELSE 'criado' END;
      v_meta := jsonb_build_object('contrato', NEW.contract_status, 'origem', NEW.origin);
    ELSE
      -- uma linha por mudança relevante (antes → depois)
      IF NEW.contract_status IS DISTINCT FROM OLD.contract_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'contrato', jsonb_build_object('de', OLD.contract_status, 'para', NEW.contract_status), auth.uid());
      END IF;
      IF NEW.registration_status IS DISTINCT FROM OLD.registration_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'cadastro', jsonb_build_object('de', OLD.registration_status, 'para', NEW.registration_status), auth.uid());
      END IF;
      IF NEW.facial_status IS DISTINCT FROM OLD.facial_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'facial', jsonb_build_object('de', OLD.facial_status, 'para', NEW.facial_status), auth.uid());
      END IF;
      IF NEW.addendum_status IS DISTINCT FROM OLD.addendum_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'aditivo', jsonb_build_object('de', OLD.addendum_status, 'para', NEW.addendum_status), auth.uid());
      END IF;
      IF NEW.has_agreement IS DISTINCT FROM OLD.has_agreement THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'acordo', jsonb_build_object('para', NEW.has_agreement), auth.uid());
      END IF;
      IF NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'plano', '{}'::jsonb, auth.uid());
      END IF;
      IF (NEW.holder_name, NEW.holder_cpf, NEW.holder_birth, NEW.holder_phone, NEW.holder_email, NEW.address, NEW.titulo, NEW.start_date, NEW.renewal_date, NEW.people_count, NEW.notes)
         IS DISTINCT FROM (OLD.holder_name, OLD.holder_cpf, OLD.holder_birth, OLD.holder_phone, OLD.holder_email, OLD.address, OLD.titulo, OLD.start_date, OLD.renewal_date, OLD.people_count, OLD.notes) THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'dados', '{}'::jsonb, auth.uid());
      END IF;
      RETURN NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'soc_dependents' THEN
    IF TG_OP = 'DELETE' THEN
      v_member := OLD.member_id; v_org := OLD.org_id; v_kind := 'dependente_retirado'; v_meta := jsonb_build_object('nome', OLD.name);
    ELSE
      v_member := NEW.member_id; v_org := NEW.org_id;
      v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'dependente_incluido' ELSE 'dependente_editado' END;
      v_meta := jsonb_build_object('nome', NEW.name);
    END IF;
  ELSE
    v_member := NEW.member_id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN v_kind := 'parcela_criada';
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN v_kind := 'parcela_' || NEW.status;
    ELSE v_kind := 'parcela_editada'; END IF;
    v_meta := jsonb_build_object('numero', NEW.number, 'valor', NEW.amount_cents);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM soc_members WHERE id = v_member) THEN RETURN NULL; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, v_kind, v_meta, auth.uid());
  RETURN NULL;
END $$;

-- origem/sincronização só mudam por importação/integração (service role), nunca pela tela
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_member_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  NEW.holder_name := btrim(NEW.holder_name);
  NEW.titulo := nullif(btrim(NEW.titulo), '');
  IF TG_OP = 'UPDATE' THEN
    NEW.org_id := OLD.org_id; NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
    IF auth.uid() IS NOT NULL THEN
      NEW.origin := OLD.origin; NEW.external_ref := OLD.external_ref; NEW.last_sync_at := OLD.last_sync_at; NEW.pocket_status := OLD.pocket_status;
    END IF;
  ELSIF auth.uid() IS NOT NULL AND NEW.origin NOT IN ('crm', 'recadastro') THEN
    NEW.origin := 'crm'; NEW.external_ref := NULL; NEW.last_sync_at := NULL; NEW.pocket_status := NULL;
  END IF;
  IF NEW.plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM soc_plans p WHERE p.id = NEW.plan_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'Plano de outra organização.';
  END IF;
  RETURN NEW;
END $$;

-- recadastro conferido → sócio: cadastro "conferido", contrato aguardando confirmação (não declara vigente sozinho)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_from_recad(p_submission uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE s recad_submissions%ROWTYPE; v_id uuid; v_plan uuid; v_org uuid := current_org_id();
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.manage') AND has_perm('recad.view')) THEN
    RAISE EXCEPTION 'Sem permissão para cadastrar sócios.';
  END IF;
  SELECT * INTO s FROM recad_submissions WHERE id = p_submission AND org_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recadastramento não encontrado.'; END IF;
  IF s.status NOT IN ('conferido', 'lancado') THEN
    RAISE EXCEPTION 'Só recadastramento conferido (pronto para lançar) ou lançado vira sócio.';
  END IF;
  SELECT id INTO v_id FROM soc_members WHERE org_id = v_org AND (recad_submission_id = s.id OR holder_cpf = s.holder_cpf) LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('member_id', v_id, 'created', false); END IF;
  SELECT id INTO v_plan FROM soc_plans WHERE org_id = v_org AND is_active AND family = s.plan ORDER BY name LIMIT 1;
  INSERT INTO soc_members (org_id, titulo, plan_id, contract_status, registration_status, origin, holder_name, holder_cpf, holder_birth,
                           holder_phone, holder_email, people_count, contact_id, recad_submission_id)
  VALUES (v_org, nullif(btrim(s.passport_number), ''), v_plan, 'aguardando_documentos', 'conferido', 'recadastro', s.holder_name, s.holder_cpf,
          s.holder_birth, s.holder_phone, s.holder_email, s.people_count, s.contact_id, s.id)
  RETURNING id INTO v_id;
  INSERT INTO soc_dependents (org_id, member_id, name, cpf, birth_date, relationship)
  SELECT v_org, v_id, p.name, p.cpf, p.birth_date, p.relationship FROM recad_people p WHERE p.submission_id = s.id ORDER BY p.position;
  RETURN jsonb_build_object('member_id', v_id, 'created', true);
END $$;

-- ------------------------------------------------------------------------ CPF protegido
REVOKE SELECT ON whatsapp_hub.soc_members FROM authenticated;
GRANT SELECT (id, org_id, titulo, plan_id, pocket_status, holder_name, holder_birth, holder_phone, holder_email, address, start_date,
              renewal_date, people_count, notes, contact_id, recad_submission_id, created_by, created_at, updated_at, contract_status,
              registration_status, has_agreement, facial_status, addendum_status, origin, external_ref, last_sync_at)
  ON whatsapp_hub.soc_members TO authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub._soc_mask_cpf(c text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN c ~ '^[0-9]{11}$' THEN '•••.' || substr(c, 4, 3) || '.' || substr(c, 7, 3) || '-••' ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_cpf(p_member uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v text; v_org uuid := current_org_id();
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view') AND has_perm('socios.cpf')) THEN
    RAISE EXCEPTION 'Sem permissão para ver o CPF completo.';
  END IF;
  SELECT holder_cpf INTO v FROM soc_members WHERE id = p_member AND org_id = v_org;
  IF v IS NULL THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, p_member, 'cpf_visualizado', '{}'::jsonb, auth.uid());
  RETURN v;
END $$;

-- ------------------------------------------------------------------------ observação (histórico, só inclusão)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_add_note(p_member uuid, p_text text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); t text := btrim(coalesce(p_text, ''));
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  IF length(t) < 2 OR length(t) > 2000 THEN RAISE EXCEPTION 'A observação precisa ter entre 2 e 2.000 caracteres.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM soc_members WHERE id = p_member AND org_id = v_org) THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, p_member, 'observacao', jsonb_build_object('texto', t), auth.uid());
END $$;

-- ------------------------------------------------------------------------ linha calculada da lista
DROP VIEW IF EXISTS whatsapp_hub.soc_members_list_v;
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_rows(v_org uuid)
RETURNS TABLE (
  id uuid, titulo text, holder_name text, cpf_masked text, holder_phone text, contact_id uuid, recad_submission_id uuid,
  plan_id uuid, plan_name text, plan_family text, plan_lote smallint, people_count smallint, dep_count int,
  contract_status text, registration_status text, financial_status text, access_status text, facial_status text,
  addendum_status text, origin text, pocket_status text, divergence text, inst_total int, inst_paid int, inst_late int,
  next_due date, created_at timestamptz, cpf_digits text
) LANGUAGE sql STABLE SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT m.id, m.titulo, m.holder_name, _soc_mask_cpf(m.holder_cpf), m.holder_phone, m.contact_id, m.recad_submission_id,
         m.plan_id, p.name, p.family, p.lote, m.people_count,
         (SELECT count(*) FROM soc_dependents d WHERE d.member_id = m.id)::int,
         m.contract_status, m.registration_status, f.fin,
         CASE WHEN m.contract_status <> 'vigente' OR f.fin = 'inadimplente' THEN 'bloqueado'
              WHEN m.facial_status <> 'cadastrado' THEN 'facial_pendente' ELSE 'apto' END,
         m.facial_status, m.addendum_status, m.origin, m.pocket_status,
         CASE
           WHEN m.pocket_status IS NULL THEN NULL
           WHEN m.pocket_status = 'inadimplente' AND f.fin <> 'inadimplente' THEN 'Pocket: inadimplente · CRM: não'
           WHEN m.pocket_status <> 'inadimplente' AND f.fin = 'inadimplente' THEN 'CRM: inadimplente · Pocket: não'
           WHEN m.pocket_status IN ('rescindido', 'transferido') AND m.contract_status <> m.pocket_status THEN 'Pocket: ' || m.pocket_status
           ELSE NULL END,
         i.total::int, i.paid::int, i.late::int, i.next_due, m.created_at, m.holder_cpf
    FROM soc_members m
    LEFT JOIN soc_plans p ON p.id = m.plan_id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE x.status <> 'cancelada') AS total,
             count(*) FILTER (WHERE x.status = 'paga') AS paid,
             count(*) FILTER (WHERE x.status = 'aberta' AND x.due_date < (now() AT TIME ZONE 'America/Rio_Branco')::date) AS late,
             min(x.due_date) FILTER (WHERE x.status = 'aberta') AS next_due
        FROM soc_installments x WHERE x.member_id = m.id
    ) i ON true
    CROSS JOIN LATERAL (SELECT CASE
        WHEN m.has_agreement THEN 'acordo'
        WHEN i.late > 0 THEN 'inadimplente'
        WHEN i.total = 0 THEN 'sem_lancamentos'
        ELSE 'em_dia' END AS fin) f
   WHERE m.org_id = v_org
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_rows(uuid) FROM PUBLIC, anon, authenticated;

-- p: {q, family, plan_id, contract, registration, financial, access, origin, addendum, due_from, due_to, quick, sort, limit, offset}
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_members_page(p jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE
  v_org uuid := current_org_id();
  q text := btrim(coalesce(p->>'q', ''));
  qd text := regexp_replace(coalesce(p->>'q', ''), '\D', '', 'g');
  qn text;
  lim int := least(greatest(coalesce((p->>'limit')::int, 25), 1), 200);
  off int := greatest(coalesce((p->>'offset')::int, 0), 0);
  srt text := coalesce(p->>'sort', 'nome');
  v_total int; v_rows jsonb;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para ver sócios.'; END IF;
  qn := lower(translate(q, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'));
  WITH f AS (
    SELECT r.* FROM _soc_rows(v_org) r
     WHERE (q = '' OR lower(translate(r.holder_name, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')) LIKE '%' || qn || '%'
            OR lower(coalesce(r.titulo, '')) LIKE '%' || lower(q) || '%'
            OR (length(qd) >= 4 AND (r.cpf_digits LIKE '%' || qd || '%' OR coalesce(r.holder_phone, '') LIKE '%' || qd || '%')))
       AND (p->>'family' IS NULL OR r.plan_family = p->>'family' OR (p->>'family' = 'sem_plano' AND r.plan_id IS NULL))
       AND (p->>'plan_id' IS NULL OR r.plan_id = (p->>'plan_id')::uuid)
       AND (p->>'contract' IS NULL OR r.contract_status = p->>'contract')
       AND (p->>'registration' IS NULL OR r.registration_status = p->>'registration')
       AND (p->>'financial' IS NULL OR r.financial_status = p->>'financial')
       AND (p->>'access' IS NULL OR r.access_status = p->>'access')
       AND (p->>'origin' IS NULL OR r.origin = p->>'origin')
       AND (p->>'addendum' IS NULL OR r.addendum_status = p->>'addendum')
       AND (p->>'due_from' IS NULL OR r.next_due >= (p->>'due_from')::date)
       AND (p->>'due_to' IS NULL OR r.next_due <= (p->>'due_to')::date)
       AND (p->>'quick' IS NULL
            OR (p->>'quick' = 'vigentes' AND r.contract_status = 'vigente')
            OR (p->>'quick' = 'pendentes' AND (r.registration_status <> 'conferido' OR r.contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')))
            OR (p->>'quick' = 'inadimplentes' AND r.financial_status = 'inadimplente')
            OR (p->>'quick' = 'transferidos' AND r.contract_status = 'transferido')
            OR (p->>'quick' = 'encerrados' AND r.contract_status IN ('encerrado', 'rescindido'))
            OR (p->>'quick' = 'facial_pendente' AND r.access_status = 'facial_pendente')
            OR (p->>'quick' = 'bloqueados' AND r.access_status = 'bloqueado')
            OR (p->>'quick' = 'divergencia' AND r.divergence IS NOT NULL))
  ), o AS (
    SELECT f.*, row_number() OVER (ORDER BY
      CASE WHEN srt = 'nome_desc' THEN NULL ELSE lower(f.holder_name) END ASC NULLS LAST,
      CASE WHEN srt = 'nome_desc' THEN lower(f.holder_name) END DESC NULLS LAST) AS rn_name,
      row_number() OVER (ORDER BY f.next_due ASC NULLS LAST, lower(f.holder_name)) AS rn_due,
      row_number() OVER (ORDER BY f.created_at DESC) AS rn_new,
      row_number() OVER (ORDER BY f.contract_status, lower(f.holder_name)) AS rn_contract
      FROM f
  )
  SELECT (SELECT count(*) FROM f),
         coalesce(jsonb_agg(to_jsonb(x) - 'cpf_digits' - 'rn_name' - 'rn_due' - 'rn_new' - 'rn_contract' - 'k' ORDER BY x.k), '[]'::jsonb)
    INTO v_total, v_rows
    FROM (SELECT o.*, CASE srt WHEN 'vencimento' THEN o.rn_due WHEN 'recentes' THEN o.rn_new WHEN 'contrato' THEN o.rn_contract ELSE o.rn_name END AS k
            FROM o ORDER BY k LIMIT lim OFFSET off) x;
  RETURN jsonb_build_object('total', v_total, 'rows', v_rows, 'cpf_full', has_perm('socios.cpf'));
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.soc_members_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); r jsonb;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para ver sócios.'; END IF;
  SELECT jsonb_build_object(
    'total', count(*),
    'vigentes', count(*) FILTER (WHERE contract_status = 'vigente'),
    'pendentes', count(*) FILTER (WHERE registration_status <> 'conferido' OR contract_status IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite')),
    'inadimplentes', count(*) FILTER (WHERE financial_status = 'inadimplente'),
    'transferidos', count(*) FILTER (WHERE contract_status = 'transferido'),
    'encerrados', count(*) FILTER (WHERE contract_status IN ('encerrado', 'rescindido')),
    'facial_pendente', count(*) FILTER (WHERE access_status = 'facial_pendente'),
    'bloqueados', count(*) FILTER (WHERE access_status = 'bloqueado'),
    'divergencia', count(*) FILTER (WHERE divergence IS NOT NULL),
    'com_pocket', count(*) FILTER (WHERE origin IN ('pocket', 'importacao'))
  ) INTO r FROM _soc_rows(v_org);
  RETURN r;
END $$;

REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_members_page(jsonb), whatsapp_hub.soc_members_summary(), whatsapp_hub.soc_member_cpf(uuid),
  whatsapp_hub.soc_add_note(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_members_page(jsonb), whatsapp_hub.soc_members_summary(), whatsapp_hub.soc_member_cpf(uuid),
  whatsapp_hub.soc_add_note(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT 'socios lista instalada' AS situacao,
       (SELECT count(*) FROM whatsapp_hub.soc_members) AS socios,
       (SELECT count(*) FROM whatsapp_hub.soc_members WHERE pocket_status IS NOT NULL) AS com_dado_do_pocket;
