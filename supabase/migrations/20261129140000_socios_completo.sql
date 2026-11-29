-- ============================================================================
-- SÓCIOS E PLANOS — telas 2, 3 e 4 do PROMPT MESTRE (29/11/2026)
-- ----------------------------------------------------------------------------
-- Planos versionados (soc_plans) com regras ESTRUTURADAS (nada jurídico escondido em texto livre):
--   vigência, manutenção, renovação, transferência, regra de dependentes, limite de pagantes, idade de isenção, cedente/CNPJ,
--   marco de início, versão contratual, estado comercial (rascunho / ativo para venda / inativo / legado / arquivado).
--   Valor desconhecido = 'a_validar' (nunca inventado). Plano que não é rascunho não muda regra: duplica versão.
-- Preços em tabela própria (soc_plan_prices) por lote × pessoas × vigência. Preço de plano publicado não se altera; encerra-se a
--   vigência e cadastra-se outro. O sócio guarda o preço contratado (price_id + acquisition_cents).
-- Documentos de plano e de sócio (PDF/imagem) no bucket privado whatsapp-hub-socios, com SHA-256; exclusão lógica.
-- Aditivo (soc_addenda): MINUTA → aprovado pelo jurídico → publicado para aceite → (aceite individual) → aplicável.
--   Sem aprovação só simula. Cláusulas pendentes (ex.: 3.5, 6.1, 7.1 do Infinity) travam a aprovação até serem liberadas uma a uma.
--   Nenhuma cobrança de manutenção é gerada aqui (fase de simulação).
-- Sócio: RG, endereço estruturado, responsável financeiro, contrato (data, marco, cedente, versão, preço). Troca de plano e de
--   situação do contrato só por função com MOTIVO. Dependente não se apaga: "retirado" com motivo. Limite do PRIME no banco.
-- Parcelas: escrita exige socios.finance.
-- Histórico com antes/depois (soc_events e soc_plan_events).
-- Idempotente. Não apaga dados.
-- ============================================================================
SET search_path TO whatsapp_hub, extensions, public;

-- ------------------------------------------------------------------------ permissões
INSERT INTO whatsapp_hub.permissions (key, module, action, label, sort) VALUES
  ('socios.finance',           'socios', 'finance',           'Lançar e baixar parcelas dos sócios', 1754),
  ('socios.plans',             'socios', 'plans',             'Gerenciar planos, preços e documentos de plano', 1755),
  ('socios.addendum_approve',  'socios', 'addendum_approve',  'Aprovar e publicar aditivos (jurídico)', 1756)
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module, action = EXCLUDED.action, sort = EXCLUDED.sort;
-- financeiro e planos: quem já cuidava (recad.manage). Aprovar aditivo: ninguém por padrão (só perfil administrador, ou liberar na mão).
INSERT INTO whatsapp_hub.role_permissions (role_id, permission_key)
SELECT DISTINCT rp.role_id, k FROM whatsapp_hub.role_permissions rp, unnest(ARRAY['socios.finance', 'socios.plans']) k
 WHERE rp.permission_key = 'recad.manage'
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------------ planos: regras estruturadas + versão
ALTER TABLE whatsapp_hub.soc_plans DROP CONSTRAINT IF EXISTS soc_plans_family_check;
ALTER TABLE whatsapp_hub.soc_plans ADD CONSTRAINT soc_plans_family_check CHECK (family IN ('amai10', 'infinity', 'prime', 'vitalicio', 'outro'));
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS commercial_status text NOT NULL DEFAULT 'rascunho';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS root_id uuid REFERENCES whatsapp_hub.soc_plans(id);
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS contract_version text;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS term_kind text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS term_value smallint;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS has_maintenance text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS auto_renew text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS transfer_rule text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS dependents_rule text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS paying_people_max smallint;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS child_free_age smallint;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS cedente_name text;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS cedente_cnpj text;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS start_milestone text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS default_rules text NOT NULL DEFAULT 'bloqueio_acesso';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS rules_status text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS summary text;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS internal_notes text;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS pocket_instructions text;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS published_by uuid;
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE whatsapp_hub.soc_plans ADD COLUMN IF NOT EXISTS updated_by uuid;
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('soc_plans_commercial_chk', 'commercial_status IN (''rascunho'', ''ativo'', ''inativo'', ''legado'', ''arquivado'')'),
    ('soc_plans_term_chk', 'term_kind IN (''meses'', ''anos_inauguracao'', ''vitalicio'', ''a_validar'')'),
    ('soc_plans_maint_chk', 'has_maintenance IN (''nao'', ''sim'', ''a_validar'')'),
    ('soc_plans_renew_chk', 'auto_renew IN (''nao'', ''sim'', ''a_validar'')'),
    ('soc_plans_transfer_chk', 'transfer_rule IN (''nao'', ''sim'', ''a_validar'')'),
    ('soc_plans_deprule_chk', 'dependents_rule IN (''prime_pagantes'', ''passaporte_individual'', ''conforme_contrato'', ''a_validar'')'),
    ('soc_plans_milestone_chk', 'start_milestone IN (''contratacao'', ''inauguracao'', ''a_validar'')'),
    ('soc_plans_default_chk', 'default_rules IN (''bloqueio_acesso'', ''a_validar'')'),
    ('soc_plans_rules_chk', 'rules_status IN (''a_validar'', ''validado'')'),
    ('soc_plans_cnpj_chk', 'cedente_cnpj IS NULL OR cedente_cnpj ~ ''^[0-9]{14}$'''),
    ('soc_plans_texts_chk', 'coalesce(length(summary), 0) <= 3000 AND coalesce(length(internal_notes), 0) <= 3000 AND coalesce(length(pocket_instructions), 0) <= 3000 AND coalesce(length(contract_version), 0) <= 80 AND coalesce(length(cedente_name), 0) <= 160'),
    ('soc_plans_nums_chk', '(paying_people_max IS NULL OR paying_people_max BETWEEN 1 AND 50) AND (child_free_age IS NULL OR child_free_age BETWEEN 0 AND 18) AND (term_value IS NULL OR term_value BETWEEN 1 AND 600)')
  ) AS t(name, expr) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.name) THEN
      EXECUTE format('ALTER TABLE whatsapp_hub.soc_plans ADD CONSTRAINT %I CHECK (%s)', c.name, c.expr);
    END IF;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_plan_prices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  plan_id      uuid NOT NULL REFERENCES whatsapp_hub.soc_plans(id) ON DELETE CASCADE,
  lote         smallint CHECK (lote IS NULL OR lote BETWEEN 1 AND 99),
  people       smallint CHECK (people IS NULL OR people BETWEEN 1 AND 50),
  price_cents  bigint NOT NULL CHECK (price_cents >= 0),
  valid_from   date NOT NULL,
  valid_to     date,
  note         text CHECK (note IS NULL OR length(note) <= 300),
  created_by   uuid DEFAULT auth.uid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS soc_plan_prices_plan_idx ON whatsapp_hub.soc_plan_prices (plan_id, lote, people, valid_from);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_plan_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  plan_id      uuid NOT NULL REFERENCES whatsapp_hub.soc_plans(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('contrato', 'aditivo', 'regulamento', 'anexo')),
  title        text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  version_label text CHECK (version_label IS NULL OR length(version_label) <= 80),
  path         text NOT NULL,
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes   bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  mime         text,
  uploaded_by  uuid DEFAULT auth.uid(),
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  deleted_by   uuid
);
CREATE INDEX IF NOT EXISTS soc_plan_documents_plan_idx ON whatsapp_hub.soc_plan_documents (plan_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_addenda (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  plan_id            uuid NOT NULL REFERENCES whatsapp_hub.soc_plans(id) ON DELETE CASCADE,
  title              text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  version_label      text CHECK (version_label IS NULL OR length(version_label) <= 80),
  status             text NOT NULL DEFAULT 'minuta_revisao' CHECK (status IN ('minuta_revisao', 'aprovado_juridico', 'publicado_aceite', 'revogado')),
  cedente_name       text CHECK (cedente_name IS NULL OR length(cedente_name) <= 160),
  cedente_cnpj       text CHECK (cedente_cnpj IS NULL OR cedente_cnpj ~ '^[0-9]{14}$'),
  holder_cents       bigint CHECK (holder_cents IS NULL OR holder_cents >= 0),
  dependent_cents    bigint CHECK (dependent_cents IS NULL OR dependent_cents >= 0),
  fixed_months       smallint CHECK (fixed_months IS NULL OR fixed_months BETWEEN 1 AND 120),
  adjust_pct         numeric(5,2) CHECK (adjust_pct IS NULL OR adjust_pct BETWEEN 0 AND 100),
  adjust_approved    boolean NOT NULL DEFAULT false,
  charge_start_rule  text NOT NULL DEFAULT 'mes_seguinte_abertura_fase1' CHECK (charge_start_rule IN ('mes_seguinte_abertura_fase1', 'a_validar')),
  phase1_opened_on   date,
  pending_clauses    text[] NOT NULL DEFAULT '{}',
  cleared_clauses    text[] NOT NULL DEFAULT '{}',
  legal_notes        text CHECK (legal_notes IS NULL OR length(legal_notes) <= 3000),
  document_id        uuid REFERENCES whatsapp_hub.soc_plan_documents(id),
  approved_at        timestamptz, approved_by uuid,
  published_at       timestamptz, published_by uuid,
  revoked_at         timestamptz, revoked_by uuid,
  created_by         uuid DEFAULT auth.uid(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_addenda_plan_idx ON whatsapp_hub.soc_addenda (plan_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_plan_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  plan_id      uuid NOT NULL REFERENCES whatsapp_hub.soc_plans(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  meta         jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor        uuid,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_plan_events_plan_idx ON whatsapp_hub.soc_plan_events (plan_id, at DESC);

-- ------------------------------------------------------------------------ sócio: titular completo + contrato
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS holder_rg text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS holder_rg_issuer text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS address_cep text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS address_street text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS address_number text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS address_district text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS address_city text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS address_uf text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS fin_resp_name text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS fin_resp_phone text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS contract_date date;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS start_milestone text NOT NULL DEFAULT 'a_validar';
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS contract_version text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS cedente_name text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS cedente_cnpj text;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS price_id uuid REFERENCES whatsapp_hub.soc_plan_prices(id);
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS acquisition_cents bigint;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS contract_lote smallint;
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('soc_members_rg_chk', 'coalesce(length(holder_rg), 0) <= 20 AND coalesce(length(holder_rg_issuer), 0) <= 20'),
    ('soc_members_addr_chk', '(address_cep IS NULL OR address_cep ~ ''^[0-9]{8}$'') AND (address_uf IS NULL OR address_uf ~ ''^[A-Z]{2}$'') AND coalesce(length(address_street), 0) <= 160 AND coalesce(length(address_number), 0) <= 20 AND coalesce(length(address_district), 0) <= 80 AND coalesce(length(address_city), 0) <= 80'),
    ('soc_members_finresp_chk', 'coalesce(length(fin_resp_name), 0) <= 120 AND (fin_resp_phone IS NULL OR fin_resp_phone ~ ''^[0-9]{10,13}$'')'),
    ('soc_members_milestone_chk', 'start_milestone IN (''contratacao'', ''inauguracao'', ''a_validar'')'),
    ('soc_members_cedente_chk', '(cedente_cnpj IS NULL OR cedente_cnpj ~ ''^[0-9]{14}$'') AND coalesce(length(cedente_name), 0) <= 160 AND coalesce(length(contract_version), 0) <= 80'),
    ('soc_members_acq_chk', '(acquisition_cents IS NULL OR acquisition_cents >= 0) AND (contract_lote IS NULL OR contract_lote BETWEEN 1 AND 99)')
  ) AS t(name, expr) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.name) THEN
      EXECUTE format('ALTER TABLE whatsapp_hub.soc_members ADD CONSTRAINT %I CHECK (%s)', c.name, c.expr);
    END IF;
  END LOOP;
END $$;

-- dependentes: não se apagam (retirado com motivo); situação dos documentos
ALTER TABLE whatsapp_hub.soc_dependents ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ativo';
ALTER TABLE whatsapp_hub.soc_dependents ADD COLUMN IF NOT EXISTS doc_status text NOT NULL DEFAULT 'pendente';
ALTER TABLE whatsapp_hub.soc_dependents ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE whatsapp_hub.soc_dependents ADD COLUMN IF NOT EXISTS removed_reason text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'soc_dependents_status_chk') THEN
    ALTER TABLE whatsapp_hub.soc_dependents ADD CONSTRAINT soc_dependents_status_chk CHECK (status IN ('ativo', 'retirado') AND doc_status IN ('pendente', 'conferido', 'faltante') AND coalesce(length(removed_reason), 0) <= 500);
  END IF;
END $$;

-- parcelas: tipo (aquisição; manutenção só depois do aditivo aplicável — aqui não se gera)
ALTER TABLE whatsapp_hub.soc_installments ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'aquisicao';
ALTER TABLE whatsapp_hub.soc_installments ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'crm';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'soc_installments_kind_chk') THEN
    ALTER TABLE whatsapp_hub.soc_installments ADD CONSTRAINT soc_installments_kind_chk CHECK (kind IN ('aquisicao') AND source IN ('crm', 'importacao', 'pocket'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_member_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id     uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  dependent_id  uuid REFERENCES whatsapp_hub.soc_dependents(id),
  kind          text NOT NULL CHECK (kind IN ('contrato_assinado', 'aditivo_assinado', 'documento_titular', 'documento_dependente', 'comprovante', 'outro')),
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  path          text NOT NULL,
  sha256        text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes    bigint,
  mime          text,
  uploaded_by   uuid DEFAULT auth.uid(),
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  deleted_by    uuid,
  delete_reason text CHECK (delete_reason IS NULL OR length(delete_reason) <= 300)
);
CREATE INDEX IF NOT EXISTS soc_member_documents_member_idx ON whatsapp_hub.soc_member_documents (member_id);

CREATE TABLE IF NOT EXISTS whatsapp_hub.soc_addendum_acceptances (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  member_id             uuid NOT NULL REFERENCES whatsapp_hub.soc_members(id) ON DELETE CASCADE,
  addendum_id           uuid NOT NULL REFERENCES whatsapp_hub.soc_addenda(id),
  accepted_at           timestamptz NOT NULL,
  method                text NOT NULL CHECK (method IN ('assinatura_digital', 'assinatura_fisica', 'aceite_eletronico')),
  evidence              text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 3 AND 500),
  document_id           uuid REFERENCES whatsapp_hub.soc_member_documents(id),
  addendum_version      text,
  addendum_sha256       text,
  dependents_validated  smallint NOT NULL DEFAULT 0 CHECK (dependents_validated BETWEEN 0 AND 50),
  registered_by         uuid DEFAULT auth.uid(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  revoked_at            timestamptz,
  revoked_by            uuid,
  revoke_reason         text
);
CREATE UNIQUE INDEX IF NOT EXISTS soc_addendum_acc_active_uq ON whatsapp_hub.soc_addendum_acceptances (member_id, addendum_id) WHERE revoked_at IS NULL;

-- ------------------------------------------------------------------------ guardas dos planos
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_plan_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_rpc boolean := coalesce(current_setting('whatsapp_hub.soc_rpc', true), '') = '1';
BEGIN
  NEW.name := btrim(NEW.name);
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NOT v_rpc THEN
      -- plano novo pela tela nasce rascunho, versão 1
      NEW.commercial_status := 'rascunho'; NEW.version := 1; NEW.root_id := NULL; NEW.published_at := NULL; NEW.published_by := NULL;
      NEW.rules_status := CASE WHEN NEW.rules_status = 'validado' THEN 'a_validar' ELSE NEW.rules_status END;
    END IF;
  ELSE
    NEW.org_id := OLD.org_id; NEW.created_at := OLD.created_at; NEW.version := OLD.version; NEW.root_id := OLD.root_id;
    NEW.updated_at := now(); NEW.updated_by := auth.uid();
    IF auth.uid() IS NOT NULL AND NOT v_rpc THEN
      NEW.published_at := OLD.published_at; NEW.published_by := OLD.published_by;
      IF NEW.commercial_status IS DISTINCT FROM OLD.commercial_status THEN
        RAISE EXCEPTION 'O estado comercial do plano muda pelos botões Publicar / Inativar / Arquivar.';
      END IF;
      IF NEW.rules_status IS DISTINCT FROM OLD.rules_status AND NEW.rules_status = 'validado' AND NOT has_perm('socios.addendum_approve') THEN
        RAISE EXCEPTION 'Só quem aprova pelo jurídico marca as regras como validadas.';
      END IF;
      -- regra contratual de plano publicado não muda: duplica a versão
      IF OLD.commercial_status <> 'rascunho' AND (
           NEW.family, NEW.term_kind, NEW.term_value, NEW.has_maintenance, NEW.auto_renew, NEW.transfer_rule, NEW.dependents_rule,
           NEW.paying_people_max, NEW.child_free_age, NEW.cedente_name, NEW.cedente_cnpj, NEW.start_milestone, NEW.contract_version,
           NEW.default_rules, NEW.lote, NEW.people_max, NEW.price_cents, NEW.term_months)
         IS DISTINCT FROM (
           OLD.family, OLD.term_kind, OLD.term_value, OLD.has_maintenance, OLD.auto_renew, OLD.transfer_rule, OLD.dependents_rule,
           OLD.paying_people_max, OLD.child_free_age, OLD.cedente_name, OLD.cedente_cnpj, OLD.start_milestone, OLD.contract_version,
           OLD.default_rules, OLD.lote, OLD.people_max, OLD.price_cents, OLD.term_months) THEN
        RAISE EXCEPTION 'Plano publicado não muda regra de contrato. Use "Duplicar versão" e publique a nova.';
      END IF;
    END IF;
  END IF;
  NEW.is_active := NEW.commercial_status = 'ativo';
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_plan_bi ON whatsapp_hub.soc_plans;
CREATE TRIGGER soc_plan_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_plans FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_plan_bi();

-- preço: org do plano; preço de plano publicado só "encerra" (valid_to) ou muda a nota; sem sobreposição de vigência
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_price_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_status text; v_org uuid;
BEGIN
  SELECT commercial_status, org_id INTO v_status, v_org FROM soc_plans WHERE id = NEW.plan_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Plano não encontrado.'; END IF;
  NEW.org_id := v_org;
  IF TG_OP = 'UPDATE' THEN
    NEW.plan_id := OLD.plan_id; NEW.created_at := OLD.created_at; NEW.created_by := OLD.created_by;
    IF v_status <> 'rascunho' AND (NEW.lote, NEW.people, NEW.price_cents, NEW.valid_from) IS DISTINCT FROM (OLD.lote, OLD.people, OLD.price_cents, OLD.valid_from) THEN
      RAISE EXCEPTION 'Preço de plano publicado não se altera: encerre a vigência e cadastre o novo preço.';
    END IF;
    IF OLD.valid_to IS NOT NULL AND NEW.valid_to IS DISTINCT FROM OLD.valid_to AND v_status <> 'rascunho' THEN
      RAISE EXCEPTION 'Vigência já encerrada não se reabre.';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM soc_plan_prices p WHERE p.plan_id = NEW.plan_id AND p.id <> NEW.id
               AND p.lote IS NOT DISTINCT FROM NEW.lote AND p.people IS NOT DISTINCT FROM NEW.people
               AND daterange(p.valid_from, coalesce(p.valid_to, 'infinity'::date), '[]') && daterange(NEW.valid_from, coalesce(NEW.valid_to, 'infinity'::date), '[]')) THEN
    RAISE EXCEPTION 'Já existe preço para este lote/composição nesse período. Encerre a vigência do anterior antes.';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_price_bi ON whatsapp_hub.soc_plan_prices;
CREATE TRIGGER soc_price_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_plan_prices FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_price_bi();

-- preço contratado por sócio não some
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_price_bd()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM soc_plans WHERE id = OLD.plan_id AND commercial_status <> 'rascunho') THEN
    RAISE EXCEPTION 'Preço de plano publicado não se apaga.';
  END IF;
  IF EXISTS (SELECT 1 FROM soc_members WHERE price_id = OLD.id) THEN RAISE EXCEPTION 'Preço usado em contrato não se apaga.'; END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS soc_price_bd ON whatsapp_hub.soc_plan_prices;
CREATE TRIGGER soc_price_bd BEFORE DELETE ON whatsapp_hub.soc_plan_prices FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_price_bd();

-- documentos: caminho da própria org/plano ou sócio, arquivo existente; depois só a exclusão lógica (1 vez)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_doc_bi()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid; v_owner uuid; v_prefix text;
BEGIN
  IF TG_TABLE_NAME = 'soc_plan_documents' THEN
    SELECT org_id INTO v_org FROM soc_plans WHERE id = NEW.plan_id; v_owner := NEW.plan_id; v_prefix := 'planos';
  ELSE
    SELECT org_id INTO v_org FROM soc_members WHERE id = NEW.member_id; v_owner := NEW.member_id; v_prefix := 'socios';
    IF NEW.dependent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM soc_dependents d WHERE d.id = NEW.dependent_id AND d.member_id = NEW.member_id) THEN
      RAISE EXCEPTION 'Dependente de outro sócio.';
    END IF;
  END IF;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Registro não encontrado.'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.org_id := v_org; NEW.uploaded_at := now(); NEW.deleted_at := NULL; NEW.deleted_by := NULL;
    IF auth.uid() IS NOT NULL THEN
      NEW.uploaded_by := auth.uid();
      IF NEW.path NOT LIKE v_org::text || '/' || v_prefix || '/' || v_owner::text || '/%' OR NEW.path LIKE '%..%' THEN
        RAISE EXCEPTION 'Caminho de arquivo inválido.';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'whatsapp-hub-socios' AND o.name = NEW.path) THEN
        RAISE EXCEPTION 'Arquivo não encontrado no armazenamento.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: só a exclusão lógica, uma vez
  IF OLD.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Documento já excluído.'; END IF;
  IF (to_jsonb(NEW) - 'deleted_at' - 'deleted_by' - 'delete_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'deleted_at' - 'deleted_by' - 'delete_reason') THEN
    RAISE EXCEPTION 'Documento enviado não se altera (só a exclusão lógica).';
  END IF;
  IF NEW.deleted_at IS NOT NULL THEN NEW.deleted_at := now(); NEW.deleted_by := auth.uid(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_plan_doc_bi ON whatsapp_hub.soc_plan_documents;
CREATE TRIGGER soc_plan_doc_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_plan_documents FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_doc_bi();
DROP TRIGGER IF EXISTS soc_member_doc_bi ON whatsapp_hub.soc_member_documents;
CREATE TRIGGER soc_member_doc_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_member_documents FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_doc_bi();

-- aditivo: valores só mudam na minuta; situação e liberação de cláusula só por função
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_addendum_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid; v_rpc boolean := coalesce(current_setting('whatsapp_hub.soc_rpc', true), '') = '1';
BEGIN
  SELECT org_id INTO v_org FROM soc_plans WHERE id = NEW.plan_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Plano não encontrado.'; END IF;
  IF NEW.document_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM soc_plan_documents d WHERE d.id = NEW.document_id AND d.plan_id = NEW.plan_id AND d.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'O documento do aditivo tem de ser do mesmo plano.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.org_id := v_org;
    IF auth.uid() IS NOT NULL AND NOT v_rpc THEN
      NEW.status := 'minuta_revisao'; NEW.cleared_clauses := '{}'; NEW.adjust_approved := false;
      NEW.approved_at := NULL; NEW.approved_by := NULL; NEW.published_at := NULL; NEW.published_by := NULL; NEW.created_by := auth.uid();
    END IF;
    RETURN NEW;
  END IF;
  NEW.org_id := OLD.org_id; NEW.plan_id := OLD.plan_id; NEW.created_at := OLD.created_at; NEW.created_by := OLD.created_by; NEW.updated_at := now();
  IF auth.uid() IS NOT NULL AND NOT v_rpc THEN
    IF (NEW.status, NEW.cleared_clauses, NEW.adjust_approved, NEW.approved_at, NEW.approved_by, NEW.published_at, NEW.published_by, NEW.revoked_at, NEW.revoked_by)
       IS DISTINCT FROM (OLD.status, OLD.cleared_clauses, OLD.adjust_approved, OLD.approved_at, OLD.approved_by, OLD.published_at, OLD.published_by, OLD.revoked_at, OLD.revoked_by) THEN
      RAISE EXCEPTION 'Situação do aditivo e liberação de cláusulas só pelos botões do fluxo jurídico.';
    END IF;
    IF OLD.status <> 'minuta_revisao' AND (to_jsonb(NEW) - 'updated_at' - 'phase1_opened_on' - 'legal_notes') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'phase1_opened_on' - 'legal_notes') THEN
      RAISE EXCEPTION 'Aditivo aprovado não muda valores nem regras. Crie nova minuta.';
    END IF;
    IF NEW.phase1_opened_on IS DISTINCT FROM OLD.phase1_opened_on AND NOT has_perm('socios.addendum_approve') THEN
      RAISE EXCEPTION 'A data de abertura da 1ª fase só é informada por quem aprova aditivos.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_addendum_bi ON whatsapp_hub.soc_addenda;
CREATE TRIGGER soc_addendum_bi BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_addenda FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_addendum_bi();

-- aceite: só por função; depois só revogar
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_acceptance_bu()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('whatsapp_hub.soc_rpc', true), '') <> '1' AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Aceite só pelo registro de aceite.';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_acceptance_bu ON whatsapp_hub.soc_addendum_acceptances;
CREATE TRIGGER soc_acceptance_bu BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_addendum_acceptances FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_acceptance_bu();

-- ------------------------------------------------------------------------ histórico dos planos (antes/depois)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_diff(a jsonb, b jsonb, skip text[])
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_object_agg(k, jsonb_build_object('de', a->k, 'para', b->k)), '{}'::jsonb)
    FROM (SELECT DISTINCT k FROM (SELECT jsonb_object_keys(a) k UNION SELECT jsonb_object_keys(b)) s) keys
   WHERE NOT (k = ANY(skip)) AND (a->k) IS DISTINCT FROM (b->k)
$$;

CREATE OR REPLACE FUNCTION whatsapp_hub._soc_plan_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_plan uuid; v_org uuid; v_kind text; v_meta jsonb; v_reason text := nullif(current_setting('whatsapp_hub.soc_reason', true), '');
BEGIN
  IF TG_TABLE_NAME = 'soc_plans' THEN
    v_plan := NEW.id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN v_kind := 'plano_criado'; v_meta := jsonb_build_object('nome', NEW.name, 'versao', NEW.version);
    ELSE
      v_meta := _soc_diff(to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at', 'updated_by', 'is_active', 'published_at', 'published_by']);
      IF v_meta = '{}'::jsonb THEN RETURN NULL; END IF;
      v_kind := CASE WHEN v_meta ? 'commercial_status' THEN 'estado_comercial' ELSE 'plano_alterado' END;
    END IF;
  ELSIF TG_TABLE_NAME = 'soc_plan_prices' THEN
    IF TG_OP = 'DELETE' THEN
      v_plan := OLD.plan_id; v_org := OLD.org_id; v_kind := 'preco_removido';
      v_meta := jsonb_build_object('lote', OLD.lote, 'pessoas', OLD.people, 'valor', OLD.price_cents, 'de', OLD.valid_from);
    ELSE
      v_plan := NEW.plan_id; v_org := NEW.org_id;
      v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'preco_incluido' ELSE 'preco_alterado' END;
      v_meta := jsonb_build_object('lote', NEW.lote, 'pessoas', NEW.people, 'valor', NEW.price_cents, 'de', NEW.valid_from, 'ate', NEW.valid_to)
                || CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_object('mudou', _soc_diff(to_jsonb(OLD), to_jsonb(NEW), ARRAY[]::text[])) ELSE '{}'::jsonb END;
    END IF;
  ELSIF TG_TABLE_NAME = 'soc_plan_documents' THEN
    v_plan := NEW.plan_id; v_org := NEW.org_id;
    v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'documento_incluido' ELSE 'documento_excluido' END;
    v_meta := jsonb_build_object('titulo', NEW.title, 'tipo', NEW.kind, 'sha256', NEW.sha256);
  ELSE -- soc_addenda
    v_plan := NEW.plan_id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN v_kind := 'aditivo_criado'; v_meta := jsonb_build_object('titulo', NEW.title, 'situacao', NEW.status);
    ELSE
      v_meta := _soc_diff(to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at']);
      IF v_meta = '{}'::jsonb THEN RETURN NULL; END IF;
      v_kind := CASE WHEN v_meta ? 'status' THEN 'aditivo_situacao' WHEN v_meta ? 'cleared_clauses' THEN 'aditivo_clausula' ELSE 'aditivo_alterado' END;
      v_meta := v_meta || jsonb_build_object('titulo', NEW.title);
    END IF;
  END IF;
  IF v_reason IS NOT NULL THEN v_meta := v_meta || jsonb_build_object('motivo', v_reason); END IF;
  INSERT INTO soc_plan_events (org_id, plan_id, kind, meta, actor) VALUES (v_org, v_plan, v_kind, v_meta, auth.uid());
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS soc_plan_log ON whatsapp_hub.soc_plans;
CREATE TRIGGER soc_plan_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_plans FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_plan_log();
DROP TRIGGER IF EXISTS soc_price_log ON whatsapp_hub.soc_plan_prices;
CREATE TRIGGER soc_price_log AFTER INSERT OR UPDATE OR DELETE ON whatsapp_hub.soc_plan_prices FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_plan_log();
DROP TRIGGER IF EXISTS soc_plan_doc_log ON whatsapp_hub.soc_plan_documents;
CREATE TRIGGER soc_plan_doc_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_plan_documents FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_plan_log();
DROP TRIGGER IF EXISTS soc_addendum_log ON whatsapp_hub.soc_addenda;
CREATE TRIGGER soc_addendum_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_addenda FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_plan_log();

-- ------------------------------------------------------------------------ sócio: guardas (contrato, plano e aditivo só por função)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_member_bi()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_rpc boolean := coalesce(current_setting('whatsapp_hub.soc_rpc', true), '') = '1'; v_plan soc_plans%ROWTYPE;
BEGIN
  NEW.holder_name := btrim(NEW.holder_name);
  NEW.titulo := nullif(btrim(NEW.titulo), '');
  NEW.address_uf := nullif(upper(btrim(NEW.address_uf)), '');
  IF TG_OP = 'UPDATE' THEN
    NEW.org_id := OLD.org_id; NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
    IF auth.uid() IS NOT NULL THEN
      NEW.origin := OLD.origin; NEW.external_ref := OLD.external_ref; NEW.last_sync_at := OLD.last_sync_at; NEW.pocket_status := OLD.pocket_status;
      IF NOT v_rpc THEN
        IF NEW.contract_status IS DISTINCT FROM OLD.contract_status THEN
          RAISE EXCEPTION 'A situação do contrato muda pelo botão "Mudar situação" (com motivo).';
        END IF;
        IF NEW.addendum_status IS DISTINCT FROM OLD.addendum_status THEN
          RAISE EXCEPTION 'A situação do aditivo muda pelo fluxo de aceite.';
        END IF;
        IF OLD.plan_id IS NOT NULL AND NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
          RAISE EXCEPTION 'Troca de plano só pelo fluxo "Migrar plano" (com motivo).';
        END IF;
      END IF;
    END IF;
  ELSIF auth.uid() IS NOT NULL THEN
    IF NEW.origin NOT IN ('crm', 'recadastro') THEN
      NEW.origin := 'crm'; NEW.external_ref := NULL; NEW.last_sync_at := NULL; NEW.pocket_status := NULL;
    END IF;
    IF NOT v_rpc THEN
      IF NEW.contract_status NOT IN ('rascunho', 'aguardando_documentos', 'aguardando_aceite') THEN
        RAISE EXCEPTION 'Sócio novo começa em rascunho, aguardando documentos ou aguardando aceite.';
      END IF;
      NEW.addendum_status := 'nao_aplicavel';
    END IF;
  END IF;
  IF NEW.plan_id IS NOT NULL THEN
    SELECT * INTO v_plan FROM soc_plans p WHERE p.id = NEW.plan_id;
    IF v_plan.org_id IS DISTINCT FROM NEW.org_id THEN RAISE EXCEPTION 'Plano de outra organização.'; END IF;
    IF (TG_OP = 'INSERT' OR NEW.plan_id IS DISTINCT FROM OLD.plan_id) AND v_plan.commercial_status NOT IN ('ativo', 'legado') THEN
      RAISE EXCEPTION 'Este plano não está disponível (só planos ativos para venda ou legados).';
    END IF;
  END IF;
  IF NEW.price_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.price_id IS DISTINCT FROM OLD.price_id)
     AND NOT EXISTS (SELECT 1 FROM soc_plan_prices pp WHERE pp.id = NEW.price_id AND pp.plan_id = NEW.plan_id) THEN
    RAISE EXCEPTION 'O preço escolhido não é deste plano.';
  END IF;
  RETURN NEW;
END $$;

-- dependente: retirada lógica; limite de pagantes (só planos com limite, ex. PRIME)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_dep_rules()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_max smallint; v_free smallint; v_paying int; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'retirado' AND NEW.status = 'ativo' AND auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'Dependente retirado não volta: inclua de novo (fica no histórico).';
    END IF;
    IF NEW.status = 'retirado' AND OLD.status = 'ativo' THEN
      IF length(btrim(coalesce(NEW.removed_reason, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da retirada.'; END IF;
      NEW.removed_at := now();
    END IF;
  END IF;
  IF NEW.status = 'ativo' THEN
    SELECT p.paying_people_max, p.child_free_age INTO v_max, v_free
      FROM soc_members m JOIN soc_plans p ON p.id = m.plan_id WHERE m.id = NEW.member_id;
    IF v_max IS NOT NULL THEN
      SELECT 1 + count(*) INTO v_paying FROM soc_dependents d
       WHERE d.member_id = NEW.member_id AND d.status = 'ativo' AND d.id <> NEW.id
         AND (v_free IS NULL OR d.birth_date IS NULL OR d.birth_date <= (v_today - make_interval(years => v_free))::date);
      IF v_free IS NULL OR NEW.birth_date IS NULL OR NEW.birth_date <= (v_today - make_interval(years => v_free))::date THEN v_paying := v_paying + 1; END IF;
      IF v_paying > v_max THEN
        RAISE EXCEPTION 'Limite do plano: até % pessoas pagantes contando o titular (crianças abaixo de % anos não contam).', v_max, coalesce(v_free, 0);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_dep_rules ON whatsapp_hub.soc_dependents;
CREATE TRIGGER soc_dep_rules BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_dependents FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_dep_rules();
-- sem exclusão física de dependente daqui em diante
DROP POLICY IF EXISTS soc_dependents_del ON whatsapp_hub.soc_dependents;
REVOKE DELETE ON whatsapp_hub.soc_dependents FROM authenticated;

-- histórico do sócio com antes/depois e motivo
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_member uuid; v_org uuid; v_kind text; v_meta jsonb := '{}'::jsonb; d jsonb; v_reason text := nullif(current_setting('whatsapp_hub.soc_reason', true), '');
  r jsonb;
BEGIN
  r := CASE WHEN v_reason IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('motivo', v_reason) END;
  IF TG_TABLE_NAME = 'soc_members' THEN
    v_member := NEW.id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN
      v_kind := CASE WHEN NEW.recad_submission_id IS NOT NULL THEN 'criado_do_recadastro' ELSE 'criado' END;
      v_meta := jsonb_build_object('contrato', NEW.contract_status, 'origem', NEW.origin);
    ELSE
      IF NEW.contract_status IS DISTINCT FROM OLD.contract_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'contrato', jsonb_build_object('de', OLD.contract_status, 'para', NEW.contract_status) || r, auth.uid());
      END IF;
      IF NEW.registration_status IS DISTINCT FROM OLD.registration_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'cadastro', jsonb_build_object('de', OLD.registration_status, 'para', NEW.registration_status) || r, auth.uid());
      END IF;
      IF NEW.facial_status IS DISTINCT FROM OLD.facial_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'facial', jsonb_build_object('de', OLD.facial_status, 'para', NEW.facial_status) || r, auth.uid());
      END IF;
      IF NEW.addendum_status IS DISTINCT FROM OLD.addendum_status THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'aditivo', jsonb_build_object('de', OLD.addendum_status, 'para', NEW.addendum_status) || r, auth.uid());
      END IF;
      IF NEW.has_agreement IS DISTINCT FROM OLD.has_agreement THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'acordo', jsonb_build_object('para', NEW.has_agreement) || r, auth.uid());
      END IF;
      IF NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'plano',
          jsonb_build_object('de', (SELECT name FROM soc_plans WHERE id = OLD.plan_id), 'para', (SELECT name FROM soc_plans WHERE id = NEW.plan_id)) || r, auth.uid());
      END IF;
      -- dados: antes/depois por campo (CPF só "alterado", sem o número)
      d := _soc_diff(to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at', 'contract_status', 'registration_status', 'facial_status', 'addendum_status',
             'has_agreement', 'plan_id', 'origin', 'external_ref', 'last_sync_at', 'pocket_status', 'holder_cpf', 'created_at', 'created_by']);
      IF NEW.holder_cpf IS DISTINCT FROM OLD.holder_cpf THEN d := d || jsonb_build_object('holder_cpf', jsonb_build_object('de', '•••', 'para', '•••')); END IF;
      IF d <> '{}'::jsonb THEN
        INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, 'dados', jsonb_build_object('campos', d) || r, auth.uid());
      END IF;
      RETURN NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'soc_dependents' THEN
    v_member := NEW.member_id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN v_kind := 'dependente_incluido'; v_meta := jsonb_build_object('nome', NEW.name);
    ELSIF NEW.status = 'retirado' AND OLD.status = 'ativo' THEN v_kind := 'dependente_retirado'; v_meta := jsonb_build_object('nome', NEW.name, 'motivo', NEW.removed_reason);
    ELSE
      v_kind := 'dependente_editado';
      v_meta := jsonb_build_object('nome', NEW.name, 'campos', _soc_diff(to_jsonb(OLD), to_jsonb(NEW), ARRAY['cpf']))
                || CASE WHEN NEW.cpf IS DISTINCT FROM OLD.cpf THEN jsonb_build_object('cpf', 'alterado') ELSE '{}'::jsonb END;
    END IF;
  ELSIF TG_TABLE_NAME = 'soc_member_documents' THEN
    v_member := NEW.member_id; v_org := NEW.org_id;
    v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'documento_incluido' ELSE 'documento_excluido' END;
    v_meta := jsonb_build_object('titulo', NEW.title, 'tipo', NEW.kind, 'sha256', NEW.sha256, 'motivo', NEW.delete_reason);
  ELSIF TG_TABLE_NAME = 'soc_addendum_acceptances' THEN
    v_member := NEW.member_id; v_org := NEW.org_id;
    v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'aceite_registrado' ELSE 'aceite_revogado' END;
    v_meta := jsonb_build_object('forma', NEW.method, 'evidencia', NEW.evidence, 'em', NEW.accepted_at, 'dependentes_validados', NEW.dependents_validated, 'motivo', NEW.revoke_reason);
  ELSE -- soc_installments
    v_member := NEW.member_id; v_org := NEW.org_id;
    IF TG_OP = 'INSERT' THEN v_kind := 'parcela_criada';
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN v_kind := 'parcela_' || NEW.status;
    ELSE v_kind := 'parcela_editada'; END IF;
    v_meta := jsonb_build_object('numero', NEW.number, 'valor', NEW.amount_cents)
              || CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_object('campos', _soc_diff(to_jsonb(OLD), to_jsonb(NEW), ARRAY['paid_at'])) ELSE '{}'::jsonb END;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM soc_members WHERE id = v_member) THEN RETURN NULL; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, v_member, v_kind, v_meta || r, auth.uid());
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS soc_dep_log ON whatsapp_hub.soc_dependents;
CREATE TRIGGER soc_dep_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_dependents FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_log();
DROP TRIGGER IF EXISTS soc_member_doc_log ON whatsapp_hub.soc_member_documents;
CREATE TRIGGER soc_member_doc_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_member_documents FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_log();
DROP TRIGGER IF EXISTS soc_acceptance_log ON whatsapp_hub.soc_addendum_acceptances;
CREATE TRIGGER soc_acceptance_log AFTER INSERT OR UPDATE ON whatsapp_hub.soc_addendum_acceptances FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_log();

-- ------------------------------------------------------------------------ RLS
ALTER TABLE whatsapp_hub.soc_plan_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_plan_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_addenda ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_plan_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_member_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_hub.soc_addendum_acceptances ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t record;
BEGIN
  -- leitura: socios.view em tudo
  FOR t IN SELECT unnest(ARRAY['soc_plan_prices', 'soc_plan_documents', 'soc_addenda', 'soc_plan_events', 'soc_member_documents', 'soc_addendum_acceptances']) AS n LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_sel ON whatsapp_hub.%1$s', t.n);
    EXECUTE format($p$CREATE POLICY %1$s_sel ON whatsapp_hub.%1$s FOR SELECT TO authenticated
      USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')))$p$, t.n);
  END LOOP;
  -- escrita por permissão
  FOR t IN SELECT * FROM (VALUES ('soc_plans', 'socios.plans'), ('soc_plan_prices', 'socios.plans'), ('soc_plan_documents', 'socios.plans'),
                                 ('soc_addenda', 'socios.plans'), ('soc_member_documents', 'socios.manage'), ('soc_installments', 'socios.finance')) AS x(n, perm) LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_ins ON whatsapp_hub.%1$s', t.n);
    EXECUTE format($p$CREATE POLICY %1$s_ins ON whatsapp_hub.%1$s FOR INSERT TO authenticated
      WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm(%2$L)))$p$, t.n, t.perm);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_upd ON whatsapp_hub.%1$s', t.n);
    EXECUTE format($p$CREATE POLICY %1$s_upd ON whatsapp_hub.%1$s FOR UPDATE TO authenticated
      USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm(%2$L)))
      WITH CHECK (org_id = (SELECT whatsapp_hub.current_org_id()))$p$, t.n, t.perm);
  END LOOP;
END $$;
-- preço só se apaga em plano rascunho (trigger confere)
DROP POLICY IF EXISTS soc_plan_prices_del ON whatsapp_hub.soc_plan_prices;
CREATE POLICY soc_plan_prices_del ON whatsapp_hub.soc_plan_prices FOR DELETE TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.plans')));

REVOKE ALL ON whatsapp_hub.soc_plan_prices, whatsapp_hub.soc_plan_documents, whatsapp_hub.soc_addenda, whatsapp_hub.soc_plan_events,
  whatsapp_hub.soc_member_documents, whatsapp_hub.soc_addendum_acceptances FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_hub.soc_plan_prices TO authenticated;
GRANT SELECT, INSERT, UPDATE ON whatsapp_hub.soc_plan_documents, whatsapp_hub.soc_addenda, whatsapp_hub.soc_member_documents TO authenticated;
GRANT SELECT ON whatsapp_hub.soc_plan_events, whatsapp_hub.soc_addendum_acceptances TO authenticated;
GRANT ALL ON whatsapp_hub.soc_plan_prices, whatsapp_hub.soc_plan_documents, whatsapp_hub.soc_addenda, whatsapp_hub.soc_plan_events,
  whatsapp_hub.soc_member_documents, whatsapp_hub.soc_addendum_acceptances TO service_role;

-- sócio: colunas novas na leitura (CPF continua fora)
GRANT SELECT (id, org_id, titulo, plan_id, pocket_status, holder_name, holder_birth, holder_phone, holder_email, address, start_date,
              renewal_date, people_count, notes, contact_id, recad_submission_id, created_by, created_at, updated_at, contract_status,
              registration_status, has_agreement, facial_status, addendum_status, origin, external_ref, last_sync_at,
              holder_rg, holder_rg_issuer, address_cep, address_street, address_number, address_district, address_city, address_uf,
              fin_resp_name, fin_resp_phone, contract_date, start_milestone, contract_version, cedente_name, cedente_cnpj, price_id,
              acquisition_cents, contract_lote)
  ON whatsapp_hub.soc_members TO authenticated;

-- Storage privado
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('whatsapp-hub-socios', 'whatsapp-hub-socios', false, 15728640, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
DROP POLICY IF EXISTS socios_files_read ON storage.objects;
CREATE POLICY socios_files_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'whatsapp-hub-socios'
    AND (storage.foldername(name))[1] = (SELECT whatsapp_hub.current_org_id())::text
    AND (SELECT whatsapp_hub.current_org_active())
    AND (SELECT whatsapp_hub.has_perm('socios.view')));
DROP POLICY IF EXISTS socios_files_upload ON storage.objects;
CREATE POLICY socios_files_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'whatsapp-hub-socios'
    AND (storage.foldername(name))[1] = (SELECT whatsapp_hub.current_org_id())::text
    AND (SELECT whatsapp_hub.current_org_active())
    AND (((storage.foldername(name))[2] = 'planos' AND (SELECT whatsapp_hub.has_perm('socios.plans'))
          AND EXISTS (SELECT 1 FROM whatsapp_hub.soc_plans p WHERE p.id::text = (storage.foldername(name))[3] AND p.org_id = (SELECT whatsapp_hub.current_org_id())))
      OR ((storage.foldername(name))[2] = 'socios' AND (SELECT whatsapp_hub.has_perm('socios.manage'))
          AND EXISTS (SELECT 1 FROM whatsapp_hub.soc_members m WHERE m.id::text = (storage.foldername(name))[3] AND m.org_id = (SELECT whatsapp_hub.current_org_id())))));

-- ------------------------------------------------------------------------ funções (fluxos com motivo)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_need(p_perm text)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view') AND has_perm(p_perm)) THEN RAISE EXCEPTION 'Sem permissão para isso.'; END IF;
END $$;

-- situação do contrato (encerrado/rescindido/transferido exigem motivo; transferido só se o plano permite)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_set_contract(p_member uuid, p_status text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE m soc_members%ROWTYPE; v_transfer text; r text := btrim(coalesce(p_reason, ''));
BEGIN
  PERFORM _soc_need('socios.manage');
  SELECT * INTO m FROM soc_members WHERE id = p_member AND org_id = current_org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  IF m.contract_status = p_status THEN RETURN; END IF;
  IF p_status IN ('encerrado', 'rescindido', 'transferido') AND length(r) < 5 THEN RAISE EXCEPTION 'Informe o motivo (mínimo 5 letras).'; END IF;
  IF p_status = 'transferido' THEN
    SELECT transfer_rule INTO v_transfer FROM soc_plans WHERE id = m.plan_id;
    IF coalesce(v_transfer, 'a_validar') <> 'sim' THEN
      RAISE EXCEPTION 'Este plano não permite transferência pelo contrato (ou a regra ainda está a validar pelo jurídico).';
    END IF;
  END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', r, true);
  UPDATE soc_members SET contract_status = p_status WHERE id = p_member;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;

-- migrar plano (com motivo; guarda o preço contratado novo, se informado)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_change_plan(p_member uuid, p_plan uuid, p_reason text, p_price uuid DEFAULT NULL, p_acquisition_cents bigint DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE r text := btrim(coalesce(p_reason, '')); v_lote smallint;
BEGIN
  PERFORM _soc_need('socios.manage');
  IF length(r) < 5 THEN RAISE EXCEPTION 'Informe o motivo da migração (mínimo 5 letras).'; END IF;
  IF NOT EXISTS (SELECT 1 FROM soc_members WHERE id = p_member AND org_id = current_org_id()) THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  IF p_price IS NOT NULL THEN SELECT lote INTO v_lote FROM soc_plan_prices WHERE id = p_price AND plan_id = p_plan; END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', r, true);
  UPDATE soc_members SET plan_id = p_plan, price_id = p_price, contract_lote = coalesce(v_lote, contract_lote),
         acquisition_cents = coalesce(p_acquisition_cents, (SELECT price_cents FROM soc_plan_prices WHERE id = p_price), acquisition_cents),
         contract_version = (SELECT contract_version FROM soc_plans WHERE id = p_plan),
         addendum_status = CASE WHEN (SELECT family FROM soc_plans WHERE id = p_plan) = 'infinity' THEN addendum_status ELSE 'nao_aplicavel' END
   WHERE id = p_member;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;

-- estado comercial do plano
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_plan_set_status(p_plan uuid, p_status text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE p soc_plans%ROWTYPE; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  PERFORM _soc_need('socios.plans');
  SELECT * INTO p FROM soc_plans WHERE id = p_plan AND org_id = current_org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Plano não encontrado.'; END IF;
  IF p.commercial_status = p_status THEN RETURN; END IF;
  IF p_status NOT IN ('ativo', 'inativo', 'legado', 'arquivado') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
  IF p.commercial_status = 'arquivado' THEN RAISE EXCEPTION 'Plano arquivado não volta. Duplique a versão.'; END IF;
  IF p_status = 'ativo' THEN
    IF p.rules_status <> 'validado' THEN RAISE EXCEPTION 'Para vender, as regras do plano precisam estar validadas pelo jurídico.'; END IF;
    IF p.term_kind = 'a_validar' OR p.transfer_rule = 'a_validar' OR p.has_maintenance = 'a_validar' THEN
      RAISE EXCEPTION 'Para vender, preencha vigência, manutenção e transferência (nada "a validar").';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM soc_plan_prices pp WHERE pp.plan_id = p_plan AND pp.valid_from <= v_today AND (pp.valid_to IS NULL OR pp.valid_to >= v_today)) THEN
      RAISE EXCEPTION 'Para vender, cadastre ao menos um preço vigente hoje.';
    END IF;
    IF p.cedente_cnpj IS NULL THEN RAISE EXCEPTION 'Para vender, informe o cedente/CNPJ do contrato.'; END IF;
  END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', btrim(coalesce(p_reason, '')), true);
  UPDATE soc_plans SET commercial_status = p_status,
         published_at = CASE WHEN p_status = 'ativo' THEN now() ELSE published_at END,
         published_by = CASE WHEN p_status = 'ativo' THEN auth.uid() ELSE published_by END
   WHERE id = p_plan;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;

-- duplicar versão (rascunho novo, mesmo "root"; preços vigentes copiados como rascunho)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_plan_duplicate(p_plan uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE p soc_plans%ROWTYPE; v_root uuid; v_ver int; v_id uuid; v_name text; v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date;
BEGIN
  PERFORM _soc_need('socios.plans');
  SELECT * INTO p FROM soc_plans WHERE id = p_plan AND org_id = current_org_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'Plano não encontrado.'; END IF;
  v_root := coalesce(p.root_id, p.id);
  SELECT max(version) + 1 INTO v_ver FROM soc_plans WHERE coalesce(root_id, id) = v_root;
  v_name := left(regexp_replace(p.name, '\s*\(v\d+\)$', ''), 70) || ' (v' || v_ver || ')';
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  INSERT INTO soc_plans (org_id, name, family, lote, people_max, price_cents, term_months, commercial_status, version, root_id, contract_version,
                         term_kind, term_value, has_maintenance, auto_renew, transfer_rule, dependents_rule, paying_people_max, child_free_age,
                         cedente_name, cedente_cnpj, start_milestone, default_rules, rules_status, summary, internal_notes, pocket_instructions)
  VALUES (p.org_id, v_name, p.family, p.lote, p.people_max, p.price_cents, p.term_months, 'rascunho', v_ver, v_root, p.contract_version,
          p.term_kind, p.term_value, p.has_maintenance, p.auto_renew, p.transfer_rule, p.dependents_rule, p.paying_people_max, p.child_free_age,
          p.cedente_name, p.cedente_cnpj, p.start_milestone, p.default_rules, 'a_validar', p.summary, p.internal_notes, p.pocket_instructions)
  RETURNING id INTO v_id;
  INSERT INTO soc_plan_prices (org_id, plan_id, lote, people, price_cents, valid_from, note)
  SELECT p.org_id, v_id, pp.lote, pp.people, pp.price_cents, greatest(pp.valid_from, v_today), 'Copiado da versão ' || p.version
    FROM soc_plan_prices pp WHERE pp.plan_id = p_plan AND (pp.valid_to IS NULL OR pp.valid_to >= v_today);
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  RETURN v_id;
END $$;

-- aditivo: liberar cláusula pendente (uma a uma, com nota)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_addendum_clear_clause(p_addendum uuid, p_clause text, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE a soc_addenda%ROWTYPE;
BEGIN
  PERFORM _soc_need('socios.addendum_approve');
  SELECT * INTO a FROM soc_addenda WHERE id = p_addendum AND org_id = current_org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Aditivo não encontrado.'; END IF;
  IF a.status <> 'minuta_revisao' THEN RAISE EXCEPTION 'Só na minuta em revisão.'; END IF;
  IF NOT (p_clause = ANY(a.pending_clauses)) THEN RAISE EXCEPTION 'Cláusula % não está pendente.', p_clause; END IF;
  IF length(btrim(coalesce(p_note, ''))) < 5 THEN RAISE EXCEPTION 'Escreva a conclusão do jurídico sobre a cláusula.'; END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', 'Cláusula ' || p_clause || ': ' || btrim(p_note), true);
  UPDATE soc_addenda SET cleared_clauses = array(SELECT DISTINCT unnest(cleared_clauses || ARRAY[p_clause]) ORDER BY 1) WHERE id = p_addendum;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;

-- aditivo: situação (aprovar exige todas as cláusulas liberadas + documento final com hash; publicar exige aprovado)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_addendum_set_status(p_addendum uuid, p_status text, p_reason text DEFAULT NULL, p_adjust_approved boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE a soc_addenda%ROWTYPE; v_n int := 0;
BEGIN
  PERFORM _soc_need('socios.addendum_approve');
  SELECT * INTO a FROM soc_addenda WHERE id = p_addendum AND org_id = current_org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Aditivo não encontrado.'; END IF;
  IF p_status = 'aprovado_juridico' THEN
    IF a.status <> 'minuta_revisao' THEN RAISE EXCEPTION 'Só minuta em revisão pode ser aprovada.'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(a.pending_clauses) c WHERE NOT (c = ANY(a.cleared_clauses))) THEN
      RAISE EXCEPTION 'Há cláusulas pendentes de revisão jurídica.';
    END IF;
    IF a.document_id IS NULL THEN RAISE EXCEPTION 'Anexe a versão jurídica final (PDF) antes de aprovar.'; END IF;
    IF a.holder_cents IS NULL OR a.dependent_cents IS NULL THEN RAISE EXCEPTION 'Valores do aditivo incompletos.'; END IF;
  ELSIF p_status = 'publicado_aceite' THEN
    IF a.status <> 'aprovado_juridico' THEN RAISE EXCEPTION 'Só aditivo aprovado pelo jurídico é publicado para aceite.'; END IF;
  ELSIF p_status = 'revogado' THEN
    IF a.status = 'revogado' THEN RETURN '{}'::jsonb; END IF;
    IF length(btrim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'Informe o motivo da revogação.'; END IF;
  ELSE
    RAISE EXCEPTION 'Situação inválida.';
  END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  PERFORM set_config('whatsapp_hub.soc_reason', btrim(coalesce(p_reason, '')), true);
  UPDATE soc_addenda SET status = p_status,
         adjust_approved = CASE WHEN p_status = 'aprovado_juridico' THEN coalesce(p_adjust_approved, false) ELSE adjust_approved END,
         approved_at = CASE WHEN p_status = 'aprovado_juridico' THEN now() ELSE approved_at END,
         approved_by = CASE WHEN p_status = 'aprovado_juridico' THEN auth.uid() ELSE approved_by END,
         published_at = CASE WHEN p_status = 'publicado_aceite' THEN now() ELSE published_at END,
         published_by = CASE WHEN p_status = 'publicado_aceite' THEN auth.uid() ELSE published_by END,
         revoked_at = CASE WHEN p_status = 'revogado' THEN now() ELSE revoked_at END,
         revoked_by = CASE WHEN p_status = 'revogado' THEN auth.uid() ELSE revoked_by END
   WHERE id = p_addendum;
  -- publicado: sócios do mesmo produto passam a "disponível para aceite" (só quem estava "não se aplica")
  IF p_status = 'publicado_aceite' THEN
    PERFORM set_config('whatsapp_hub.soc_reason', 'Aditivo publicado para aceite: ' || a.title, true);
    UPDATE soc_members m SET addendum_status = 'disponivel'
      FROM soc_plans p, soc_plans ap
     WHERE m.org_id = a.org_id AND p.id = m.plan_id AND ap.id = a.plan_id AND p.family = ap.family
       AND m.addendum_status = 'nao_aplicavel' AND m.contract_status NOT IN ('encerrado', 'rescindido', 'transferido');
    GET DIAGNOSTICS v_n = ROW_COUNT;
  ELSIF p_status = 'revogado' THEN
    PERFORM set_config('whatsapp_hub.soc_reason', 'Aditivo revogado: ' || btrim(p_reason), true);
    UPDATE soc_members m SET addendum_status = 'revogado'
     WHERE m.org_id = a.org_id AND m.addendum_status IN ('disponivel', 'enviado', 'aceito')
       AND EXISTS (SELECT 1 FROM soc_plans p, soc_plans ap WHERE p.id = m.plan_id AND ap.id = a.plan_id AND p.family = ap.family);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE soc_addendum_acceptances SET revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'Aditivo revogado: ' || btrim(p_reason)
     WHERE addendum_id = p_addendum AND revoked_at IS NULL;
  END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
  RETURN jsonb_build_object('socios_afetados', v_n);
END $$;

-- aditivo do sócio: enviado / recusado / aceito (aceite com evidência) / revogar aceite
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_addendum(p_member uuid, p_addendum uuid, p_action text, p jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE m soc_members%ROWTYPE; a soc_addenda%ROWTYPE; v_doc soc_plan_documents%ROWTYPE; v_fam text; v_afam text; v_deps int; v_at timestamptz;
BEGIN
  PERFORM _soc_need('socios.manage');
  SELECT * INTO m FROM soc_members WHERE id = p_member AND org_id = current_org_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  SELECT * INTO a FROM soc_addenda WHERE id = p_addendum AND org_id = current_org_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'Aditivo não encontrado.'; END IF;
  SELECT family INTO v_fam FROM soc_plans WHERE id = m.plan_id;
  SELECT family INTO v_afam FROM soc_plans WHERE id = a.plan_id;
  IF v_fam IS DISTINCT FROM v_afam THEN RAISE EXCEPTION 'Este aditivo não é do produto deste sócio.'; END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  IF p_action IN ('enviado', 'recusado') THEN
    IF a.status <> 'publicado_aceite' THEN RAISE EXCEPTION 'O aditivo ainda não foi publicado para aceite (está como %).', a.status; END IF;
    PERFORM set_config('whatsapp_hub.soc_reason', btrim(coalesce(p->>'motivo', '')), true);
    UPDATE soc_members SET addendum_status = p_action WHERE id = p_member;
  ELSIF p_action = 'aceito' THEN
    IF a.status <> 'publicado_aceite' THEN RAISE EXCEPTION 'Aceite só de aditivo publicado para aceite.'; END IF;
    IF length(btrim(coalesce(p->>'evidence', ''))) < 3 THEN RAISE EXCEPTION 'Informe a evidência do aceite (protocolo, link da assinatura, nº do documento).'; END IF;
    IF coalesce(p->>'method', '') NOT IN ('assinatura_digital', 'assinatura_fisica', 'aceite_eletronico') THEN RAISE EXCEPTION 'Forma de aceite inválida.'; END IF;
    v_at := coalesce((p->>'accepted_at')::timestamptz, now());
    IF v_at > now() + interval '5 minutes' THEN RAISE EXCEPTION 'Data do aceite no futuro.'; END IF;
    SELECT count(*) INTO v_deps FROM soc_dependents WHERE member_id = p_member AND status = 'ativo' AND doc_status = 'conferido';
    SELECT * INTO v_doc FROM soc_plan_documents WHERE id = a.document_id;
    INSERT INTO soc_addendum_acceptances (org_id, member_id, addendum_id, accepted_at, method, evidence, document_id, addendum_version, addendum_sha256, dependents_validated, registered_by)
    VALUES (m.org_id, p_member, p_addendum, v_at, p->>'method', btrim(p->>'evidence'), nullif(p->>'document_id', '')::uuid, coalesce(a.version_label, v_doc.version_label), v_doc.sha256, v_deps, auth.uid());
    PERFORM set_config('whatsapp_hub.soc_reason', 'Aceite registrado (' || (p->>'method') || ')', true);
    UPDATE soc_members SET addendum_status = 'aceito' WHERE id = p_member;
  ELSIF p_action = 'revogar_aceite' THEN
    IF length(btrim(coalesce(p->>'motivo', ''))) < 5 THEN RAISE EXCEPTION 'Informe o motivo.'; END IF;
    UPDATE soc_addendum_acceptances SET revoked_at = now(), revoked_by = auth.uid(), revoke_reason = btrim(p->>'motivo')
     WHERE member_id = p_member AND addendum_id = p_addendum AND revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Não há aceite ativo.'; END IF;
    PERFORM set_config('whatsapp_hub.soc_reason', btrim(p->>'motivo'), true);
    UPDATE soc_members SET addendum_status = 'revogado' WHERE id = p_member;
  ELSE
    RAISE EXCEPTION 'Ação inválida.';
  END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  PERFORM set_config('whatsapp_hub.soc_reason', '', true);
END $$;

-- abrir documento fica no histórico
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_doc_opened(p_doc uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE d soc_member_documents%ROWTYPE;
BEGIN
  PERFORM _soc_need('socios.view');
  SELECT * INTO d FROM soc_member_documents WHERE id = p_doc AND org_id = current_org_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'Documento não encontrado.'; END IF;
  INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (d.org_id, d.member_id, 'documento_aberto', jsonb_build_object('titulo', d.title), auth.uid());
END $$;

-- catálogo de planos com contagens (tela 2)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_plans_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); v_today date := (now() AT TIME ZONE 'America/Rio_Branco')::date; r jsonb;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.view')) THEN RAISE EXCEPTION 'Sem permissão para ver planos.'; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'family', x->>'name'), '[]'::jsonb) INTO r FROM (
    SELECT to_jsonb(p) - 'org_id' || jsonb_build_object(
      'members', (SELECT count(*) FROM soc_members m WHERE m.plan_id = p.id),
      'members_active', (SELECT count(*) FROM soc_members m WHERE m.plan_id = p.id AND m.contract_status = 'vigente'),
      'prices_current', (SELECT count(*) FROM soc_plan_prices pp WHERE pp.plan_id = p.id AND pp.valid_from <= v_today AND (pp.valid_to IS NULL OR pp.valid_to >= v_today)),
      'price_min', (SELECT min(price_cents) FROM soc_plan_prices pp WHERE pp.plan_id = p.id AND pp.valid_from <= v_today AND (pp.valid_to IS NULL OR pp.valid_to >= v_today)),
      'price_max', (SELECT max(price_cents) FROM soc_plan_prices pp WHERE pp.plan_id = p.id AND pp.valid_from <= v_today AND (pp.valid_to IS NULL OR pp.valid_to >= v_today)),
      'lotes', (SELECT coalesce(jsonb_agg(DISTINCT pp.lote) FILTER (WHERE pp.lote IS NOT NULL), '[]'::jsonb) FROM soc_plan_prices pp WHERE pp.plan_id = p.id AND (pp.valid_to IS NULL OR pp.valid_to >= v_today)),
      'people_range', (SELECT jsonb_build_array(min(pp.people), max(pp.people)) FROM soc_plan_prices pp WHERE pp.plan_id = p.id AND (pp.valid_to IS NULL OR pp.valid_to >= v_today)),
      'docs', (SELECT count(*) FROM soc_plan_documents d WHERE d.plan_id = p.id AND d.deleted_at IS NULL),
      'addendum', (SELECT jsonb_build_object('id', a.id, 'status', a.status, 'title', a.title) FROM soc_addenda a WHERE a.plan_id = p.id AND a.status <> 'revogado' ORDER BY a.created_at DESC LIMIT 1)
    ) AS x
    FROM soc_plans p WHERE p.org_id = v_org
  ) s;
  RETURN r;
END $$;

-- recadastro → sócio: escolhe plano ativo OU legado da família
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_from_recad(p_submission uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE s recad_submissions%ROWTYPE; v_id uuid; v_plan soc_plans%ROWTYPE; v_org uuid := current_org_id();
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
  SELECT * INTO v_plan FROM soc_plans WHERE org_id = v_org AND commercial_status IN ('ativo', 'legado') AND family = s.plan
   ORDER BY (commercial_status = 'legado') DESC, version DESC, name LIMIT 1;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  INSERT INTO soc_members (org_id, titulo, plan_id, contract_status, registration_status, origin, holder_name, holder_cpf, holder_birth,
                           holder_phone, holder_email, people_count, contact_id, recad_submission_id, contract_version, cedente_name, cedente_cnpj,
                           start_milestone)
  VALUES (v_org, nullif(btrim(s.passport_number), ''), v_plan.id, 'aguardando_documentos', 'conferido', 'recadastro', s.holder_name, s.holder_cpf,
          s.holder_birth, s.holder_phone, s.holder_email, s.people_count, s.contact_id, s.id, v_plan.contract_version, v_plan.cedente_name,
          v_plan.cedente_cnpj, coalesce(v_plan.start_milestone, 'a_validar'))
  RETURNING id INTO v_id;
  INSERT INTO soc_dependents (org_id, member_id, name, cpf, birth_date, relationship)
  SELECT v_org, v_id, p.name, p.cpf, p.birth_date, p.relationship FROM recad_people p WHERE p.submission_id = s.id ORDER BY p.position;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  RETURN jsonb_build_object('member_id', v_id, 'created', true);
END $$;

-- lista: dependentes só os ativos
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_rows(v_org uuid)
RETURNS TABLE (
  id uuid, titulo text, holder_name text, cpf_masked text, holder_phone text, contact_id uuid, recad_submission_id uuid,
  plan_id uuid, plan_name text, plan_family text, plan_lote smallint, people_count smallint, dep_count int,
  contract_status text, registration_status text, financial_status text, access_status text, facial_status text,
  addendum_status text, origin text, pocket_status text, divergence text, inst_total int, inst_paid int, inst_late int,
  next_due date, created_at timestamptz, cpf_digits text
) LANGUAGE sql STABLE SET search_path = whatsapp_hub, pg_temp AS $$
  SELECT m.id, m.titulo, m.holder_name, _soc_mask_cpf(m.holder_cpf), m.holder_phone, m.contact_id, m.recad_submission_id,
         m.plan_id, p.name, p.family, coalesce(m.contract_lote, p.lote), m.people_count,
         (SELECT count(*) FROM soc_dependents d WHERE d.member_id = m.id AND d.status = 'ativo')::int,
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

REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_member_set_contract(uuid, text, text), whatsapp_hub.soc_member_change_plan(uuid, uuid, text, uuid, bigint),
  whatsapp_hub.soc_plan_set_status(uuid, text, text), whatsapp_hub.soc_plan_duplicate(uuid), whatsapp_hub.soc_addendum_clear_clause(uuid, text, text),
  whatsapp_hub.soc_addendum_set_status(uuid, text, text, boolean), whatsapp_hub.soc_member_addendum(uuid, uuid, text, jsonb),
  whatsapp_hub.soc_doc_opened(uuid), whatsapp_hub.soc_plans_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_member_set_contract(uuid, text, text), whatsapp_hub.soc_member_change_plan(uuid, uuid, text, uuid, bigint),
  whatsapp_hub.soc_plan_set_status(uuid, text, text), whatsapp_hub.soc_plan_duplicate(uuid), whatsapp_hub.soc_addendum_clear_clause(uuid, text, text),
  whatsapp_hub.soc_addendum_set_status(uuid, text, text, boolean), whatsapp_hub.soc_member_addendum(uuid, uuid, text, jsonb),
  whatsapp_hub.soc_doc_opened(uuid), whatsapp_hub.soc_plans_overview() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_need(text), whatsapp_hub._soc_diff(jsonb, jsonb, text[]) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------ dados iniciais (orgs que já têm os planos AMAI semeados)
-- Fonte: PROMPT MESTRE + contratos de referência (AMAI 10 e PRIME: cedente AMAI PARK LTDA 45.216.669/0001-53).
-- O que os documentos não dizem fica 'a_validar'. Nada vira "ativo para venda" sozinho, exceto o PRIME (já vendido hoje no 1º lote).
DO $$
DECLARE o record; v_prime uuid; v_inf uuid;
BEGIN
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  FOR o IN SELECT DISTINCT org_id FROM whatsapp_hub.soc_plans WHERE name IN ('AMAI 10', 'AMAI Infinity') LOOP
    -- já migrado? (marca = plano "AMAI PRIME ANUAL")
    CONTINUE WHEN EXISTS (SELECT 1 FROM whatsapp_hub.soc_plans WHERE org_id = o.org_id AND name = 'AMAI PRIME ANUAL');

    UPDATE whatsapp_hub.soc_plans SET commercial_status = 'legado', term_kind = 'anos_inauguracao', term_value = 10, transfer_rule = 'nao',
           dependents_rule = 'passaporte_individual', has_maintenance = 'sim', start_milestone = 'inauguracao',
           cedente_name = 'AMAI PARK LTDA', cedente_cnpj = '45216669000153', rules_status = 'a_validar',
           summary = 'Direito de uso por 10 anos contados da inauguração. Cada dependente com passaporte individual. Taxas de manutenção/administração conforme contrato. Intransferível (cláusula 2.5).'
     WHERE org_id = o.org_id AND name = 'AMAI 10' AND commercial_status = 'rascunho';
    UPDATE whatsapp_hub.soc_plans SET commercial_status = 'legado', term_kind = 'vitalicio', transfer_rule = 'a_validar',
           dependents_rule = 'conforme_contrato', has_maintenance = 'a_validar', start_milestone = 'a_validar', rules_status = 'a_validar',
           summary = 'Contrato histórico de uso vitalício. Regras do contrato original de cada titular continuam valendo. O aditivo de manutenção é proposta separada (minuta).'
     WHERE org_id = o.org_id AND name = 'AMAI Infinity' AND commercial_status = 'rascunho'
     RETURNING id INTO v_inf;

    INSERT INTO whatsapp_hub.soc_plans (org_id, name, family, commercial_status, term_kind, term_value, term_months, has_maintenance, auto_renew,
           transfer_rule, dependents_rule, paying_people_max, child_free_age, cedente_name, cedente_cnpj, start_milestone, default_rules, rules_status,
           summary, published_at)
    VALUES (o.org_id, 'AMAI PRIME ANUAL', 'prime', 'ativo', 'meses', 12, 12, 'nao', 'nao', 'nao', 'prime_pagantes', 6, 4,
            'AMAI PARK LTDA', '45216669000153', 'contratacao', 'bloqueio_acesso', 'validado',
            '12 meses, sem manutenção mensal, sem renovação automática, intransferível. Titular + até 5 dependentes pagantes; menores de 4 anos isentos (com comprovação) fora do limite e incluídos como pagantes ao completar 4 anos, conforme contrato. Inadimplência suspende o acesso.',
            now())
    RETURNING id INTO v_prime;
    -- preços: os do 1º lote que estavam nos planos por pessoa (conferir com a diretoria)
    INSERT INTO whatsapp_hub.soc_plan_prices (org_id, plan_id, lote, people, price_cents, valid_from, note)
    SELECT o.org_id, v_prime, coalesce(p.lote, 1), p.people_max, p.price_cents, p.created_at::date,
           'Migrado de "' || p.name || '" — conferir com a diretoria'
      FROM whatsapp_hub.soc_plans p
     WHERE p.org_id = o.org_id AND p.family = 'prime' AND p.id <> v_prime AND p.price_cents IS NOT NULL AND p.people_max IS NOT NULL;
    -- os planos por pessoa ficam arquivados (sócios que apontam para eles continuam apontando)
    UPDATE whatsapp_hub.soc_plans SET commercial_status = 'arquivado'
     WHERE org_id = o.org_id AND family = 'prime' AND id <> v_prime AND commercial_status = 'rascunho';

    INSERT INTO whatsapp_hub.soc_plans (org_id, name, family, commercial_status, rules_status, summary)
    VALUES (o.org_id, 'Passaporte Vitalício', 'vitalicio', 'legado', 'a_validar', 'Produto antigo. Regras a validar: sem contrato de referência anexado.')
    ON CONFLICT (org_id, name) DO NOTHING;

    IF v_inf IS NOT NULL AND NOT EXISTS (SELECT 1 FROM whatsapp_hub.soc_addenda WHERE plan_id = v_inf) THEN
      INSERT INTO whatsapp_hub.soc_addenda (org_id, plan_id, title, version_label, status, cedente_name, cedente_cnpj, holder_cents, dependent_cents,
             fixed_months, adjust_pct, adjust_approved, charge_start_rule, pending_clauses, legal_notes)
      VALUES (o.org_id, v_inf, 'Aditivo AMAI Infinity — manutenção mensal', 'Minuta recebida em 29/11/2026', 'minuta_revisao',
              'AMAZON EVENTOS LTDA', '34519287000182', 7500, 3990, 12, 10, false, 'mes_seguinte_abertura_fase1', ARRAY['3.5', '6.1', '7.1'],
              'MINUTA pendente de revisão jurídica das cláusulas 3.5, 6.1 e 7.1. O cedente consta só no cabeçalho da minuta (o campo do CNPJ no texto está em branco): confirmar. Multa, cancelamento, quitação e sucessão NÃO são automatizados. Só para quem aderir; sem cobrança retroativa; exigível a partir do mês seguinte à abertura real da 1ª fase.');
    END IF;
  END LOOP;
  -- sócios já cadastrados herdam versão/cedente do plano (se vazios)
  UPDATE whatsapp_hub.soc_members m SET cedente_name = p.cedente_name, cedente_cnpj = p.cedente_cnpj, start_milestone = p.start_milestone
    FROM whatsapp_hub.soc_plans p
   WHERE p.id = m.plan_id AND m.cedente_cnpj IS NULL AND p.cedente_cnpj IS NOT NULL;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
END $$;
-- plano criado à mão antes desta versão: continua disponível como estava (ativo → ativo; desativado → inativo)
DO $$
BEGIN
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  UPDATE whatsapp_hub.soc_plans SET commercial_status = CASE WHEN is_active THEN 'legado' ELSE 'inativo' END
   WHERE commercial_status = 'rascunho' AND published_at IS NULL AND created_at < now() - interval '1 second'
     AND name NOT IN ('AMAI PRIME ANUAL') AND EXISTS (SELECT 1 FROM whatsapp_hub.soc_members m WHERE m.plan_id = soc_plans.id);
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
END $$;

NOTIFY pgrst, 'reload schema';

SELECT 'socios completo instalado' AS situacao,
       (SELECT count(*) FROM whatsapp_hub.soc_plans) AS planos,
       (SELECT count(*) FROM whatsapp_hub.soc_plan_prices) AS precos,
       (SELECT count(*) FROM whatsapp_hub.soc_addenda) AS aditivos;
