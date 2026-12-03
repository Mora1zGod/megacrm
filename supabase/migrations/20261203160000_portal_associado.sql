-- ============================================================================
-- Portal do Associado + carnê no site (02/12/2026)
-- ----------------------------------------------------------------------------
-- CARNÊ: pedido do site com carne_installments (N) = entrada (carne_entry_pct % do preço de TABELA) paga no Pix ou no cartão
--   (payment_method continua 'pix'|'card' = como a ENTRADA é paga; todo o caminho Pix/Getnet/aviso fica igual) + N parcelas iguais
--   no boleto, criadas em soc_installments quando a entrada é paga (site_order_paid → _site_carne_installments). Vencimentos: mesmo dia,
--   meses seguintes ao pagamento da entrada. Sem juros, sem desconto do Pix. O boleto/Pix de cada parcela é gerado no portal ou no CRM.
-- PORTAL: o associado NÃO tem conta no Supabase Auth — nada do portal passa pelo PostgREST. Tudo é a Edge Function portal-associado
--   (service role, sempre filtrando pelo sócio da sessão). Tabelas portal_* sem policy para anon/authenticated (só service role);
--   a equipe vê situação e histórico por funções com permissão.
--   Login: CPF + senha (PBKDF2) + código de 6 números no WhatsApp OFICIAL (modelo de Autenticação da Meta) em aparelho novo; primeiro
--   acesso / esqueci a senha = código no WhatsApp. Bloqueio por tentativas, limites por IP/CPF, sessão curta, aparelho confiável 30 dias.
-- AGENDAMENTO (soc_visits), ESTACIONAMENTO (soc_parking_passes + soc_parking_checks), FOTO DO ROSTO (soc_face_photos).
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'portal: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- ---------------------------------------------------------------- configuração (por site/org)
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS carne_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS carne_entry_pct numeric(5,2) NOT NULL DEFAULT 25;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS carne_installments smallint NOT NULL DEFAULT 10;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS portal_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS portal_otp_template text NOT NULL DEFAULT 'amai_codigo_portal';
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS visit_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS visit_days_ahead smallint NOT NULL DEFAULT 30;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS visit_daily_capacity integer;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS visit_closed_weekdays smallint[] NOT NULL DEFAULT '{}';
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS parking_enabled boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  ALTER TABLE site_settings ADD CONSTRAINT site_settings_portal_chk CHECK (
    carne_entry_pct BETWEEN 5 AND 90 AND carne_installments BETWEEN 1 AND 24
    AND portal_otp_template ~ '^[a-z0-9_]{3,60}$'
    AND visit_days_ahead BETWEEN 1 AND 365 AND (visit_daily_capacity IS NULL OR visit_daily_capacity BETWEEN 1 AND 100000)
    AND visit_closed_weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[]);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------- carnê no pedido
ALTER TABLE site_orders ADD COLUMN IF NOT EXISTS carne_installments smallint;
ALTER TABLE site_orders ADD COLUMN IF NOT EXISTS carne_entry_pct numeric(5,2);
DO $$ BEGIN
  ALTER TABLE site_orders ADD CONSTRAINT site_orders_carne_chk CHECK (
    (carne_installments IS NULL AND carne_entry_pct IS NULL)
    OR (carne_installments BETWEEN 1 AND 24 AND carne_entry_pct BETWEEN 5 AND 90 AND list_cents IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- rótulo da parcela (Entrada, Parcela 3/10); mostrado no portal e no CRM
ALTER TABLE soc_installments ADD COLUMN IF NOT EXISTS label text;
DO $$ BEGIN
  ALTER TABLE soc_installments ADD CONSTRAINT soc_installments_label_chk CHECK (label IS NULL OR length(label) <= 40);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Valores do carnê (centavos): entrada = arredondado; parcelas iguais, a ÚLTIMA leva a diferença dos centavos.
CREATE OR REPLACE FUNCTION whatsapp_hub.site_carne_split(p_total bigint, p_pct numeric, p_n int)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  WITH e AS (SELECT round(p_total * p_pct / 100.0)::bigint AS entry),
       r AS (SELECT entry, p_total - entry AS rest, ((p_total - entry) / p_n)::bigint AS each FROM e)
  SELECT jsonb_build_object('entry', entry, 'each', each, 'last', rest - each * (p_n - 1), 'n', p_n, 'total', p_total) FROM r
$$;

-- Cria a entrada (paga) e as N parcelas (abertas) do carnê. Chamada só por site_order_paid.
CREATE OR REPLACE FUNCTION whatsapp_hub._site_carne_installments(p_order uuid, p_member uuid, p_day date, p_paid bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE o site_orders%ROWTYPE; s jsonb; v_base int; k int;
BEGIN
  SELECT * INTO o FROM site_orders WHERE id = p_order;
  s := site_carne_split(o.list_cents, o.carne_entry_pct, o.carne_installments);
  v_base := coalesce((SELECT max(number) FROM soc_installments WHERE member_id = p_member), 0);
  INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source, label)
  VALUES (o.org_id, p_member, v_base + 1, p_day, coalesce(p_paid, o.amount_cents), 'paga', p_day, 'site', 'Entrada');
  FOR k IN 1..o.carne_installments LOOP
    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, source, label)
    VALUES (o.org_id, p_member, v_base + 1 + k, (p_day + make_interval(months => k))::date,
            CASE WHEN k = o.carne_installments THEN (s->>'last')::bigint ELSE (s->>'each')::bigint END, 'aberta', 'site',
            'Parcela ' || k || '/' || o.carne_installments);
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._site_carne_installments(uuid, uuid, date, bigint) FROM PUBLIC, anon, authenticated;

-- (só 1 vez: rodar de novo depois do 20261203180000 aninhava o bloco — 03/12/2026)
DO $do$ BEGIN
IF position('_site_carne_installments(o.id, v_member' in pg_get_functiondef('whatsapp_hub.site_order_paid(uuid, date, bigint, text)'::regprocedure)) = 0 THEN
PERFORM pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
$o$    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)
    VALUES (o.org_id, v_member, coalesce((SELECT max(number) FROM soc_installments WHERE member_id = v_member), 0) + 1,
            v_day, coalesce(p_value_cents, o.amount_cents), 'paga', v_day, 'site');$o$,
$n$    IF o.carne_installments IS NOT NULL THEN
      PERFORM _site_carne_installments(o.id, v_member, v_day, p_value_cents);
    ELSE
    INSERT INTO soc_installments (org_id, member_id, number, due_date, amount_cents, status, paid_at, source)
    VALUES (o.org_id, v_member, coalesce((SELECT max(number) FROM soc_installments WHERE member_id = v_member), 0) + 1,
            v_day, coalesce(p_value_cents, o.amount_cents), 'paga', v_day, 'site');
    END IF;$n$);
END IF;
END $do$;
-- (pula se já aplicado — inclusive depois do 20261203180000, que acrescenta o nº do passaporte nesta mesma linha)
DO $$ BEGIN
  IF position('THEN o.list_cents ELSE coalesce(p_value_cents, o.amount_cents) END, v_price.lote' in pg_get_functiondef('whatsapp_hub.site_order_paid(uuid, date, bigint, text)'::regprocedure)) = 0 THEN
    PERFORM pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
      'VALUES (o.org_id, o.plan_id, o.price_id, coalesce(p_value_cents, o.amount_cents), v_price.lote',
      'VALUES (o.org_id, o.plan_id, o.price_id, CASE WHEN o.carne_installments IS NOT NULL THEN o.list_cents ELSE coalesce(p_value_cents, o.amount_cents) END, v_price.lote');
  END IF;
END $$;
SELECT pg_temp._patch('whatsapp_hub.site_order_paid(uuid, date, bigint, text)',
  $o$jsonb_build_object('texto', 'Pagamento confirmado (' || CASE$o$,
  $n$jsonb_build_object('texto', CASE WHEN o.carne_installments IS NOT NULL THEN 'Carnê: entrada paga + ' || o.carne_installments || ' parcelas no boleto criadas. ' ELSE '' END || 'Pagamento confirmado (' || CASE$n$);

-- ---------------------------------------------------------------- portal: contas, sessões, códigos, aparelhos, histórico
CREATE TABLE IF NOT EXISTS portal_accounts (
  member_id      uuid PRIMARY KEY REFERENCES soc_members(id) ON DELETE CASCADE,
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  pass_hash      text,                 -- base64 PBKDF2-SHA256
  pass_salt      text,
  pass_iter      integer,
  password_set_at timestamptz,
  failed_count   smallint NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  disabled       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS portal_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES soc_members(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,     -- sha256 hex do token (o token em si nunca é guardado)
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  ip          text,
  user_agent  text
);
CREATE INDEX IF NOT EXISTS portal_sessions_member_idx ON portal_sessions (member_id, created_at DESC);
CREATE TABLE IF NOT EXISTS portal_otps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES soc_members(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('login', 'set_password')),
  code_hash   text NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  attempts    smallint NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  ip          text
);
CREATE INDEX IF NOT EXISTS portal_otps_member_idx ON portal_otps (member_id, created_at DESC);
CREATE TABLE IF NOT EXISTS portal_devices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES soc_members(id) ON DELETE CASCADE,
  device_hash text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);
CREATE TABLE IF NOT EXISTS portal_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      uuid REFERENCES organizations(id) ON DELETE CASCADE,
  member_id   uuid REFERENCES soc_members(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  ok          boolean NOT NULL DEFAULT true,
  ip          text,
  cpf_hash    text,                       -- para limitar tentativas por CPF sem guardar o CPF digitado
  meta        jsonb NOT NULL DEFAULT '{}',
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS portal_events_ip_idx ON portal_events (ip, at DESC);
CREATE INDEX IF NOT EXISTS portal_events_cpf_idx ON portal_events (cpf_hash, at DESC);
CREATE INDEX IF NOT EXISTS portal_events_member_idx ON portal_events (member_id, at DESC);

-- ---------------------------------------------------------------- agendamento de visita
CREATE TABLE IF NOT EXISTS soc_visits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id    uuid NOT NULL REFERENCES soc_members(id) ON DELETE CASCADE,
  visit_date   date NOT NULL,
  people       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(people) = 'array'),
  people_count smallint NOT NULL CHECK (people_count BETWEEN 1 AND 50),
  status       text NOT NULL DEFAULT 'agendada' CHECK (status IN ('agendada', 'cancelada', 'compareceu', 'faltou')),
  created_via  text NOT NULL DEFAULT 'portal' CHECK (created_via IN ('portal', 'crm')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS soc_visits_one_per_day ON soc_visits (member_id, visit_date) WHERE status = 'agendada';
CREATE INDEX IF NOT EXISTS soc_visits_day_idx ON soc_visits (org_id, visit_date);

-- ---------------------------------------------------------------- estacionamento (QR do sócio)
CREATE TABLE IF NOT EXISTS soc_parking_passes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES soc_members(id) ON DELETE CASCADE,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{12}$'),
  plates      text[] NOT NULL DEFAULT '{}' CHECK (cardinality(plates) <= 3),
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS soc_parking_one_active ON soc_parking_passes (member_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS soc_parking_checks (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  pass_id     uuid REFERENCES soc_parking_passes(id) ON DELETE SET NULL,
  member_id   uuid REFERENCES soc_members(id) ON DELETE SET NULL,
  code        text NOT NULL,
  result      text NOT NULL,
  checked_by  uuid,
  at          timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- foto do rosto (conferida pela equipe)
CREATE TABLE IF NOT EXISTS soc_face_photos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id     uuid NOT NULL REFERENCES soc_members(id) ON DELETE CASCADE,
  dependent_id  uuid REFERENCES soc_dependents(id) ON DELETE CASCADE,   -- NULL = titular
  path          text NOT NULL,
  status        text NOT NULL DEFAULT 'enviada' CHECK (status IN ('enviada', 'aprovada', 'recusada', 'substituida')),
  reject_reason text CHECK (reject_reason IS NULL OR length(reject_reason) <= 300),
  reviewed_by   uuid,
  reviewed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS soc_face_member_idx ON soc_face_photos (member_id, created_at DESC);

-- ---------------------------------------------------------------- RLS: portal_* só service role; equipe lê o resto por permissão
ALTER TABLE portal_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE soc_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE soc_parking_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE soc_parking_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE soc_face_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON portal_accounts, portal_sessions, portal_otps, portal_devices, portal_events FROM anon, authenticated;
REVOKE ALL ON soc_visits, soc_parking_passes, soc_parking_checks, soc_face_photos FROM anon, authenticated;
GRANT SELECT ON soc_visits, soc_parking_passes, soc_parking_checks, soc_face_photos TO authenticated;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['soc_visits', 'soc_parking_passes', 'soc_parking_checks', 'soc_face_photos'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_sel ON whatsapp_hub.%1$s', t);
    EXECUTE format($p$CREATE POLICY %1$s_sel ON whatsapp_hub.%1$s FOR SELECT TO authenticated
      USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active()) AND (SELECT whatsapp_hub.has_perm('socios.view')))$p$, t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- funções da EQUIPE (CRM)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_member_org(p_member uuid, p_perm text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v uuid;
BEGIN
  SELECT org_id INTO v FROM soc_members WHERE id = p_member;
  IF v IS NULL OR v <> current_org_id() OR NOT current_org_active() OR NOT has_perm(p_perm) THEN
    RAISE EXCEPTION 'Sem permissão para este associado.';
  END IF;
  RETURN v;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_member_org(uuid, text) FROM PUBLIC, anon;

-- Situação do acesso ao portal (sem nada secreto)
CREATE OR REPLACE FUNCTION whatsapp_hub.portal_member_status(p_member uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _soc_member_org(p_member, 'socios.view'); a portal_accounts%ROWTYPE;
BEGIN
  SELECT * INTO a FROM portal_accounts WHERE member_id = p_member;
  RETURN jsonb_build_object(
    'has_password', a.pass_hash IS NOT NULL, 'password_set_at', a.password_set_at, 'last_login_at', a.last_login_at,
    'locked_until', CASE WHEN a.locked_until > now() THEN a.locked_until END, 'disabled', coalesce(a.disabled, false),
    'active_sessions', (SELECT count(*) FROM portal_sessions WHERE member_id = p_member AND revoked_at IS NULL AND expires_at > now()),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'ok', ok, 'at', at, 'ip', ip) ORDER BY at DESC), '[]')
                 FROM (SELECT * FROM portal_events WHERE member_id = p_member ORDER BY at DESC LIMIT 15) e));
END $$;

-- Bloquear/liberar acesso ou zerar a senha (o associado cria outra pelo código no WhatsApp). Derruba as sessões.
CREATE OR REPLACE FUNCTION whatsapp_hub.portal_member_admin(p_member uuid, p_action text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _soc_member_org(p_member, 'socios.manage');
BEGIN
  IF p_action NOT IN ('reset_password', 'disable', 'enable', 'unlock') THEN RAISE EXCEPTION 'Ação inválida.'; END IF;
  INSERT INTO portal_accounts (member_id, org_id) VALUES (p_member, v_org) ON CONFLICT (member_id) DO NOTHING;
  UPDATE portal_accounts SET
    pass_hash = CASE WHEN p_action = 'reset_password' THEN NULL ELSE pass_hash END,
    pass_salt = CASE WHEN p_action = 'reset_password' THEN NULL ELSE pass_salt END,
    password_set_at = CASE WHEN p_action = 'reset_password' THEN NULL ELSE password_set_at END,
    disabled = CASE p_action WHEN 'disable' THEN true WHEN 'enable' THEN false ELSE disabled END,
    failed_count = CASE WHEN p_action IN ('unlock', 'reset_password', 'enable') THEN 0 ELSE failed_count END,
    locked_until = CASE WHEN p_action IN ('unlock', 'reset_password', 'enable') THEN NULL ELSE locked_until END
  WHERE member_id = p_member;
  IF p_action IN ('reset_password', 'disable') THEN
    UPDATE portal_sessions SET revoked_at = now() WHERE member_id = p_member AND revoked_at IS NULL;
    UPDATE portal_devices SET revoked_at = now() WHERE member_id = p_member AND revoked_at IS NULL;
  END IF;
  INSERT INTO portal_events (org_id, member_id, kind, meta) VALUES (v_org, p_member, 'equipe_' || p_action, jsonb_build_object('by', auth.uid()));
  INSERT INTO soc_events (org_id, member_id, kind, actor, meta)
  VALUES (v_org, p_member, 'observacao', auth.uid(), jsonb_build_object('texto', 'Portal do associado: ' ||
    CASE p_action WHEN 'reset_password' THEN 'senha zerada (o associado cria outra com o código no WhatsApp)' WHEN 'disable' THEN 'acesso bloqueado'
                  WHEN 'enable' THEN 'acesso liberado' ELSE 'desbloqueado após tentativas erradas' END));
END $$;

-- Visita: equipe marca compareceu / faltou / cancelada
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_visit_set_status(p_visit uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v soc_visits%ROWTYPE;
BEGIN
  SELECT * INTO v FROM soc_visits WHERE id = p_visit FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agendamento não encontrado.'; END IF;
  PERFORM _soc_member_org(v.member_id, 'socios.manage');
  IF p_status NOT IN ('agendada', 'cancelada', 'compareceu', 'faltou') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
  UPDATE soc_visits SET status = p_status, updated_at = now(), updated_by = auth.uid() WHERE id = p_visit;
END $$;

-- Estacionamento: conferir o QR (equipe). Devolve o que o porteiro precisa ver e registra a conferência.
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_parking_check(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_code text := upper(regexp_replace(coalesce(p_code, ''), '^AMAIEST:|[^A-Za-z0-9]', '', 'gi'));
        p soc_parking_passes%ROWTYPE; m soc_members%ROWTYPE; v_plan text; v_res text; v_ok boolean := false;
BEGIN
  IF current_org_id() IS NULL OR NOT current_org_active() OR NOT has_perm('socios.view') THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  SELECT * INTO p FROM soc_parking_passes WHERE code = v_code AND org_id = current_org_id();
  IF NOT FOUND THEN v_res := 'nao_encontrado';
  ELSIF p.revoked_at IS NOT NULL THEN v_res := 'cancelado';
  ELSE
    SELECT * INTO m FROM soc_members WHERE id = p.member_id;
    SELECT name INTO v_plan FROM soc_plans WHERE id = m.plan_id;
    IF m.contract_status IN ('rescindido', 'transferido', 'encerrado') THEN v_res := 'contrato_' || m.contract_status;
    ELSE v_res := 'ok'; v_ok := true; END IF;
  END IF;
  INSERT INTO soc_parking_checks (org_id, pass_id, member_id, code, result, checked_by)
  VALUES (current_org_id(), p.id, p.member_id, left(v_code, 20), v_res, auth.uid());
  RETURN jsonb_build_object('ok', v_ok, 'result', v_res, 'member_id', p.member_id, 'holder_name', m.holder_name, 'titulo', m.titulo,
    'plan', v_plan, 'contract_status', m.contract_status, 'plates', to_jsonb(p.plates),
    'visit_today', EXISTS (SELECT 1 FROM soc_visits WHERE member_id = p.member_id AND status = 'agendada'
                             AND visit_date = (now() AT TIME ZONE 'America/Rio_Branco')::date));
END $$;

-- Foto do rosto: equipe aprova ou recusa (com motivo, que o associado vê no portal)
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_face_review(p_photo uuid, p_approve boolean, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE f soc_face_photos%ROWTYPE;
BEGIN
  SELECT * INTO f FROM soc_face_photos WHERE id = p_photo FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foto não encontrada.'; END IF;
  PERFORM _soc_member_org(f.member_id, 'socios.manage');
  IF f.status <> 'enviada' THEN RAISE EXCEPTION 'Esta foto já foi conferida.'; END IF;
  IF NOT p_approve AND length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Diga o motivo da recusa (o associado vai ver).'; END IF;
  UPDATE soc_face_photos SET status = CASE WHEN p_approve THEN 'aprovada' ELSE 'recusada' END,
         reject_reason = CASE WHEN p_approve THEN NULL ELSE left(btrim(p_reason), 300) END, reviewed_by = auth.uid(), reviewed_at = now()
   WHERE id = p_photo;
  IF p_approve THEN
    UPDATE soc_face_photos SET status = 'substituida'
     WHERE member_id = f.member_id AND id <> f.id AND status = 'aprovada' AND dependent_id IS NOT DISTINCT FROM f.dependent_id;
  END IF;
  INSERT INTO soc_events (org_id, member_id, kind, actor, meta) VALUES (f.org_id, f.member_id, 'observacao', auth.uid(),
    jsonb_build_object('texto', 'Foto do rosto ' || CASE WHEN p_approve THEN 'aprovada' ELSE 'recusada: ' || left(btrim(p_reason), 300) END
      || CASE WHEN f.dependent_id IS NULL THEN ' (titular)' ELSE ' (dependente)' END
      || CASE WHEN p_approve THEN '. Cadastre no reconhecimento facial e mude a situação facial do sócio.' ELSE '' END));
END $$;

REVOKE EXECUTE ON FUNCTION whatsapp_hub.portal_member_status(uuid), whatsapp_hub.portal_member_admin(uuid, text),
  whatsapp_hub.soc_visit_set_status(uuid, text), whatsapp_hub.soc_parking_check(text), whatsapp_hub.soc_face_review(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.portal_member_status(uuid), whatsapp_hub.portal_member_admin(uuid, text),
  whatsapp_hub.soc_visit_set_status(uuid, text), whatsapp_hub.soc_parking_check(text), whatsapp_hub.soc_face_review(uuid, boolean, text),
  whatsapp_hub.site_carne_split(bigint, numeric, int) TO authenticated;

NOTIFY pgrst, 'reload schema';
SELECT 'portal do associado instalado' AS situacao;
