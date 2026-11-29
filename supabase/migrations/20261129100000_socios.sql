-- ============================================================================
-- SÓCIOS (29/11/2026) — cadastro próprio de associados, para sair do Pocket.
-- ----------------------------------------------------------------------------
--   soc_plans         planos (AMAI 10, AMAI Infinity, AMAI PRIME por lote)
--   soc_members       titular + plano + situação (mesmas do Pocket) + contrato
--   soc_dependents    dependentes do titular
--   soc_installments  parcelas do contrato (a pagar / paga / cancelada)
--   soc_events        histórico (gravado pelos triggers; a tela só lê)
--   soc_from_recad()  recadastramento conferido → associado, sem redigitar
--
-- Permissões: socios.view (ver) e socios.manage (cadastrar/alterar). Nada se
-- apaga: associado muda de situação; parcela é cancelada. Dependente pode ser
-- retirado (fica no histórico).
-- O Pocket continua ligado; isto roda em paralelo.
-- Idempotente. Só cria coisas novas.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub, extensions, public;

INSERT INTO whatsapp_hub.permissions (key, module, action, label, sort) VALUES
  ('socios.view',   'socios', 'view',   'Ver sócios (associados, planos e parcelas)', 1750),
  ('socios.manage', 'socios', 'manage', 'Cadastrar e alterar sócios, planos e parcelas', 1751)
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module, action = EXCLUDED.action, sort = EXCLUDED.sort;

-- Quem já cuida do recadastramento passa a ver/cuidar dos sócios.
INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT DISTINCT rp.role_id, 'socios.view' FROM whatsapp_hub.role_permissions rp WHERE rp.permission_key = 'recad.view'
ON CONFLICT DO NOTHING;
INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT DISTINCT rp.role_id, 'socios.manage' FROM whatsapp_hub.role_permissions rp WHERE rp.permission_key = 'recad.manage'
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------------ planos
CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_plans (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL DEFAULT whatsapp_hub.current_org_id() REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  family       text NOT NULL CHECK (family IN ('amai10', 'infinity', 'prime', 'outro')),
  lote         smallint CHECK (lote IS NULL OR lote BETWEEN 1 AND 99),
  people_max   smallint CHECK (people_max IS NULL OR people_max BETWEEN 1 AND 50),
  price_cents  bigint CHECK (price_cents IS NULL OR price_cents >= 0),
  term_months  smallint CHECK (term_months IS NULL OR term_months BETWEEN 1 AND 600),
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

-- ------------------------------------------------------------------------ associados
CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_members (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid NOT NULL DEFAULT whatsapp_hub.current_org_id() REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  titulo               text CHECK (titulo IS NULL OR length(btrim(titulo)) BETWEEN 1 AND 40),
  plan_id              uuid REFERENCES whatsapp_hub.soc_plans(id) ON DELETE SET NULL,
  status               text NOT NULL DEFAULT 'pendente'
                         CHECK (status IN ('pendente', 'ativo', 'inadimplente', 'inativo', 'transferido', 'rescindido')),
  holder_name          text NOT NULL CHECK (length(btrim(holder_name)) BETWEEN 3 AND 120),
  holder_cpf           text NOT NULL CHECK (holder_cpf ~ '^[0-9]{11}$'),
  holder_birth         date,
  holder_phone         text CHECK (holder_phone IS NULL OR holder_phone ~ '^[0-9]{10,13}$'),
  holder_email         text CHECK (holder_email IS NULL OR length(holder_email) <= 254),
  address              text CHECK (address IS NULL OR length(address) <= 300),
  start_date           date,
  renewal_date         date,
  people_count         smallint CHECK (people_count IS NULL OR people_count BETWEEN 1 AND 50),
  notes                text CHECK (notes IS NULL OR length(notes) <= 2000),
  contact_id           uuid REFERENCES whatsapp_hub.contacts(id) ON DELETE SET NULL,
  recad_submission_id  uuid UNIQUE REFERENCES whatsapp_hub.recad_submissions(id) ON DELETE SET NULL,
  created_by           uuid DEFAULT auth.uid(),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, holder_cpf)
);
CREATE UNIQUE INDEX IF NOT EXISTS soc_members_titulo_uq ON whatsapp_hub.soc_members (org_id, titulo) WHERE titulo IS NOT NULL;
CREATE INDEX IF NOT EXISTS soc_members_org_status_idx ON whatsapp_hub.soc_members (org_id, status);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_dependents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL DEFAULT whatsapp_hub.current_org_id() REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id     uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 120),
  cpf           text CHECK (cpf IS NULL OR cpf ~ '^[0-9]{11}$'),
  birth_date    date,
  relationship  text NOT NULL DEFAULT 'outro'
                  CHECK (relationship IN ('pai', 'mae', 'sogro', 'sogra', 'conjuge', 'filho', 'outro')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_dependents_member_idx ON whatsapp_hub.soc_dependents (member_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_installments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL DEFAULT whatsapp_hub.current_org_id() REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id     uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  number        smallint NOT NULL CHECK (number BETWEEN 0 AND 600),   -- 0 = entrada
  due_date      date NOT NULL,
  amount_cents  bigint NOT NULL CHECK (amount_cents >= 0),
  status        text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'paga', 'cancelada')),
  paid_at       date,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (member_id, number)
);
CREATE INDEX IF NOT EXISTS soc_inst_org_due_idx ON whatsapp_hub.soc_installments (org_id, status, due_date);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor       uuid,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_events_member_idx ON whatsapp_hub.soc_events (member_id, at DESC);

-- ------------------------------------------------------------------------ regras
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_member_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  NEW.holder_name := btrim(NEW.holder_name);
  NEW.titulo := nullif(btrim(NEW.titulo), '');
  IF TG_OP = 'UPDATE' THEN
    NEW.org_id := OLD.org_id; NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
  END IF;
  IF NEW.plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM soc_plans p WHERE p.id = NEW.plan_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'Plano de outra organização.';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_member_bi ON whatsapp_hub.soc_members;
CREATE TRIGGER soc_member_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_members
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_member_bi();

-- Filhas herdam a org do titular (nunca de fora).
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_child_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM soc_members WHERE id = NEW.member_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Associado não encontrado.'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.member_id <> OLD.member_id THEN RAISE EXCEPTION 'Não é possível mudar de associado.'; END IF;
  NEW.org_id := v_org;
  IF TG_TABLE_NAME = 'soc_installments' THEN
    IF NEW.status = 'paga' AND NEW.paid_at IS NULL THEN NEW.paid_at := (now() AT TIME ZONE 'America/Rio_Branco')::date; END IF;
    IF NEW.status <> 'paga' THEN NEW.paid_at := NULL; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_dep_bi ON whatsapp_hub.soc_dependents;
CREATE TRIGGER soc_dep_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_dependents
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_child_bi();
DROP TRIGGER IF EXISTS soc_inst_bi ON whatsapp_hub.soc_installments;
CREATE TRIGGER soc_inst_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_installments
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_child_bi();

-- Histórico (SECURITY DEFINER: a equipe não grava em soc_events direto).
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_member uuid; v_org uuid; v_kind text; v_meta jsonb := '{}'::jsonb;
BEGIN
  IF TG_TABLE_NAME = 'soc_members' THEN
    v_member := NEW.id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN
      v_kind := CASE WHEN NEW.recad_submission_id IS NOT NULL THEN 'criado_do_recadastro' ELSE 'criado' END;
      v_meta := jsonb_build_object('status', NEW.status);
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      v_kind := 'status'; v_meta := jsonb_build_object('de', OLD.status, 'para', NEW.status);
    ELSIF NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
      v_kind := 'plano';
    ELSE
      v_kind := 'dados';
    END IF;
  ELSIF TG_TABLE_NAME = 'soc_dependents' THEN
    IF TG_OP = 'DELETE' THEN
      v_member := OLD.member_id; v_org := OLD.org_id; v_kind := 'dependente_retirado'; v_meta := jsonb_build_object('nome', OLD.name);
    ELSE
      v_member := NEW.member_id; v_org := NEW.org_id;
      v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'dependente_incluido' ELSE 'dependente_editado' END;
      v_meta := jsonb_build_object('nome', NEW.name);
    END IF;
  ELSE -- soc_installments
    v_member := NEW.member_id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN
      v_kind := 'parcela_criada';
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      v_kind := 'parcela_' || NEW.status;
    ELSE
      v_kind := 'parcela_editada';
    END IF;
    v_meta := jsonb_build_object('numero', NEW.number, 'valor', NEW.amount_cents);
  END IF;
  -- associado apagado em cascata (só por fora da tela): sem histórico
  IF NOT EXISTS (SELECT 1 FROM soc_members WHERE id = v_member) THEN RETURN NULL; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, v_kind, v_meta, auth.uid());
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS soc_member_log ON whatsapp_hub.soc_members;
CREATE TRIGGER soc_member_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_members
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_log();
DROP TRIGGER IF EXISTS soc_dep_log ON whatsapp_hub.soc_dependents;
CREATE TRIGGER soc_dep_log AFTER INSERT OR UPDATE OR DELETE ON whatsapp_hub.soc_dependents
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_log();
DROP TRIGGER IF EXISTS soc_inst_log ON whatsapp_hub.soc_installments;
CREATE TRIGGER soc_inst_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_installments
  FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_log();

-- ------------------------------------------------------------------------ RLS
ALTER TABLE whatsapp_hub.soc_plans        ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_members      ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_dependents   ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_events       ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['soc_plans', 'soc_members', 'soc_dependents', 'soc_installments', 'soc_events'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_sel ON whatsapp_hub.%1$s', t);
    EXECUTE format($p$CREATE POLICY %1$s_sel ON whatsapp_hub.%1$s FOR SELECT TO authenticated
      USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')))$p$, t);
    IF t <> 'soc_events' THEN
      EXECUTE format('DROP POLICY IF EXISTS %1$s_ins ON whatsapp_hub.%1$s', t);
      EXECUTE format($p$CREATE POLICY %1$s_ins ON whatsapp_hub.%1$s FOR INSERT TO authenticated
        WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.manage')))$p$, t);
      EXECUTE format('DROP POLICY IF EXISTS %1$s_upd ON whatsapp_hub.%1$s', t);
      EXECUTE format($p$CREATE POLICY %1$s_upd ON whatsapp_hub.%1$s FOR UPDATE TO authenticated
        USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.manage')))
        WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()))$p$, t);
    END IF;
  END LOOP;
END $$;
-- Só dependente pode ser retirado (associado muda de situação; parcela é cancelada).
DROP POLICY IF EXISTS soc_dependents_del ON whatsapp_hub.soc_dependents;
CREATE POLICY soc_dependents_del ON whatsapp_hub.soc_dependents FOR DELETE TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.manage')));

REVOKE ALL ON whatsapp_hub.soc_plans, whatsapp_hub.soc_members, whatsapp_hub.soc_dependents, whatsapp_hub.soc_installments, whatsapp_hub.soc_events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON whatsapp_hub.soc_plans, whatsapp_hub.soc_members, whatsapp_hub.soc_installments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_hub.soc_dependents TO authenticated;
GRANT SELECT ON whatsapp_hub.soc_events TO authenticated;
GRANT ALL ON whatsapp_hub.soc_plans, whatsapp_hub.soc_members, whatsapp_hub.soc_dependents, whatsapp_hub.soc_installments, whatsapp_hub.soc_events TO service_role;

-- ------------------------------------------------------------------------ recadastro → associado
-- Só envio Conferido ou Lançado. Já existe associado do envio ou do mesmo CPF → devolve esse (created=false).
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
  INSERT INTO soc_members (org_id, titulo, plan_id, status, holder_name, holder_cpf, holder_birth, holder_phone, holder_email,
                           people_count, contact_id, recad_submission_id)
  VALUES (v_org, nullif(btrim(s.passport_number), ''), v_plan, 'ativo', s.holder_name, s.holder_cpf, s.holder_birth, s.holder_phone,
          s.holder_email, s.people_count, s.contact_id, s.id)
  RETURNING id INTO v_id;
  INSERT INTO soc_dependents (org_id, member_id, name, cpf, birth_date, relationship)
  SELECT v_org, v_id, p.name, p.cpf, p.birth_date, p.relationship FROM recad_people p WHERE p.submission_id = s.id ORDER BY p.position;
  RETURN jsonb_build_object('member_id', v_id, 'created', true);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_from_recad(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_from_recad(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------------------ planos iniciais (orgs AMAI)
INSERT INTO whatsapp_hub.soc_plans (org_id, name, family, lote, people_max, price_cents, term_months)
SELECT o.id, v.name, v.family, v.lote, v.people_max, v.price_cents, v.term_months
  FROM whatsapp_hub.organizations o
 CROSS JOIN (VALUES
   ('AMAI 10',                              'amai10',   NULL::smallint, 10::smallint, NULL::bigint, NULL::smallint),
   ('AMAI Infinity',                        'infinity', NULL,           NULL,         NULL,         NULL),
   ('AMAI PRIME ANUAL · 1º lote · 1 pessoa',  'prime',  1,              1,            180000,       12),
   ('AMAI PRIME ANUAL · 1º lote · 2 pessoas', 'prime',  1,              2,            300000,       12),
   ('AMAI PRIME ANUAL · 1º lote · 3 pessoas', 'prime',  1,              3,            420000,       12),
   ('AMAI PRIME ANUAL · 1º lote · 4 pessoas', 'prime',  1,              4,            540000,       12),
   ('AMAI PRIME ANUAL · 1º lote · 5 pessoas', 'prime',  1,              5,            630000,       12),
   ('AMAI PRIME ANUAL · 1º lote · 6 pessoas', 'prime',  1,              6,            720000,       12)
 ) AS v(name, family, lote, people_max, price_cents, term_months)
 WHERE o.status = 'active' AND o.name ILIKE '%amai%'
ON CONFLICT (org_id, name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE whatsapp_hub.soc_members; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

SELECT 'socios instalado' AS situacao,
       (SELECT count(*) FROM whatsapp_hub.soc_plans) AS planos,
       (SELECT count(*) FROM whatsapp_hub.role_permissions WHERE permission_key LIKE 'socios.%') AS perfis_liberados;
