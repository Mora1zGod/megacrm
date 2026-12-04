-- ============================================================================
-- PDV — telas novas (03/12/2026, layout enviado pelo Gabriel: Caixa, Vendas e caixas, Configurações, Central de Cartões)
-- ----------------------------------------------------------------------------
--   * pdv_products.code (código do produto, aparece no caixa e entra na busca) e image_url (foto do produto no bucket PÚBLICO
--     whatsapp-hub-pdv/<org>/produtos/…, só imagem, 3 MB). Gravação por pdv_product_extra_save (pdv.manage).
--   * Central de Cartões: pdv_card_events (consulta, bloqueio, desbloqueio, segunda via, transferência, dados) — só leitura para a equipe;
--     pdv_card_read (consulta que fica registrada), pdv_card_admin ganha 'transferir' e 'segunda_via' (move o saldo com extrato dos dois
--     lados, segunda via bloqueia o cartão antigo), pdv_cards_day (resumo do dia + últimas leituras).
-- Idempotente. Não apaga nada.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

-- ---------------------------------------------------------------- produto: código e foto
ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS code text;
ALTER TABLE whatsapp_hub.pdv_products ADD COLUMN IF NOT EXISTS image_url text;
ALTER TABLE whatsapp_hub.pdv_products DROP CONSTRAINT IF EXISTS pdv_products_code_chk;
ALTER TABLE whatsapp_hub.pdv_products ADD CONSTRAINT pdv_products_code_chk CHECK (code IS NULL OR length(code) BETWEEN 1 AND 20);
ALTER TABLE whatsapp_hub.pdv_products DROP CONSTRAINT IF EXISTS pdv_products_image_chk;
ALTER TABLE whatsapp_hub.pdv_products ADD CONSTRAINT pdv_products_image_chk CHECK (image_url IS NULL OR (length(image_url) <= 500 AND image_url ~ '^https://'));

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('whatsapp-hub-pdv', 'whatsapp-hub-pdv', true, 3145728, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
DROP POLICY IF EXISTS pdv_files_upload ON storage.objects;
CREATE POLICY pdv_files_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'whatsapp-hub-pdv'
    AND (storage.foldername(name))[1] = (SELECT whatsapp_hub.current_org_id())::text
    AND (storage.foldername(name))[2] = 'produtos'
    AND (SELECT whatsapp_hub.current_org_active())
    AND (SELECT whatsapp_hub.has_perm('pdv.manage')));

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_product_extra_save(p_id uuid, p_code text, p_image_url text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); v_img text := nullif(btrim(coalesce(p_image_url, '')), '');
BEGIN
  -- foto só do nosso bucket e da pasta da própria org (nada de link de fora)
  IF v_img IS NOT NULL AND position(('/storage/v1/object/public/whatsapp-hub-pdv/' || v_org::text || '/produtos/') IN v_img) = 0 THEN
    RAISE EXCEPTION 'Foto inválida: envie a imagem pela tela do produto.';
  END IF;
  UPDATE pdv_products SET code = nullif(upper(btrim(coalesce(p_code, ''))), ''), image_url = v_img, updated_at = now()
   WHERE id = p_id AND org_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produto não encontrado.'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_product_extra_save(uuid, text, text) TO authenticated;

-- ---------------------------------------------------------------- cartões: eventos, transferência, segunda via
ALTER TABLE whatsapp_hub.pdv_card_moves DROP CONSTRAINT IF EXISTS pdv_card_moves_kind_check;
ALTER TABLE whatsapp_hub.pdv_card_moves ADD CONSTRAINT pdv_card_moves_kind_check
  CHECK (kind IN ('carga', 'consumo', 'estorno_carga', 'estorno_consumo', 'ajuste', 'transf_saida', 'transf_entrada'));

CREATE TABLE IF NOT EXISTS whatsapp_hub.pdv_card_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  card_id    uuid NOT NULL REFERENCES whatsapp_hub.pdv_cards(id),
  kind       text NOT NULL CHECK (kind IN ('consulta', 'bloqueio', 'desbloqueio', 'segunda_via', 'transferencia', 'dados')),
  note       text,
  point_id   uuid REFERENCES whatsapp_hub.pdv_points(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdv_card_events_card_idx ON whatsapp_hub.pdv_card_events (card_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pdv_card_events_org_idx ON whatsapp_hub.pdv_card_events (org_id, created_at DESC);
ALTER TABLE whatsapp_hub.pdv_card_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pdv_card_events_sel ON whatsapp_hub.pdv_card_events;
CREATE POLICY pdv_card_events_sel ON whatsapp_hub.pdv_card_events FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.current_org_active())
         AND ((SELECT whatsapp_hub.has_perm('pdv.view')) OR (SELECT whatsapp_hub.has_perm('pdv.sell'))));
REVOKE INSERT, UPDATE, DELETE ON whatsapp_hub.pdv_card_events FROM authenticated, anon;
GRANT SELECT ON whatsapp_hub.pdv_card_events TO authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_card_event(p_card uuid, p_kind text, p_note text, p_point uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
  INSERT INTO pdv_card_events (org_id, card_id, kind, note, point_id, created_by)
  SELECT c.org_id, c.id, p_kind, left(p_note, 300), (SELECT id FROM pdv_points WHERE id = p_point AND org_id = c.org_id), auth.uid()
    FROM pdv_cards c WHERE c.id = p_card
$$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._pdv_card_event(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;

-- consulta pela Central de Cartões (fica registrada); devolve o mesmo do pdv_card_lookup + criado em / telefone
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_card_read(p_code text, p_point uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); c pdv_cards%ROWTYPE; r jsonb;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  r := pdv_card_lookup(p_code);
  SELECT * INTO c FROM pdv_cards WHERE org_id = v_org AND code = _pdv_card_code(p_code);
  IF FOUND THEN
    PERFORM _pdv_card_event(c.id, 'consulta', NULL, p_point);
    r := r || jsonb_build_object('created_at', c.created_at, 'holder_phone', c.holder_phone);
  END IF;
  RETURN r;
END $$;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_card_read(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_card_admin(p_code text, p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := _pdv_require('pdv.manage'); c pdv_cards%ROWTYPE; d pdv_cards%ROWTYPE; v_to text; v_amt bigint; v_reason text;
BEGIN
  SELECT * INTO c FROM pdv_cards WHERE org_id = v_org AND code = _pdv_card_code(p_code) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cartão não encontrado.'; END IF;
  v_reason := btrim(coalesce(p->>'reason', ''));
  IF p_action = 'bloquear' THEN
    UPDATE pdv_cards SET status = 'bloqueado' WHERE id = c.id;
    PERFORM _pdv_card_event(c.id, 'bloqueio', nullif(v_reason, ''), NULL);
  ELSIF p_action = 'desbloquear' THEN
    UPDATE pdv_cards SET status = 'ativo' WHERE id = c.id;
    PERFORM _pdv_card_event(c.id, 'desbloqueio', nullif(v_reason, ''), NULL);
  ELSIF p_action = 'dados' THEN
    UPDATE pdv_cards SET holder_name = nullif(btrim(p->>'holder_name'), ''), holder_phone = nullif(regexp_replace(coalesce(p->>'holder_phone', ''), '\D', '', 'g'), '') WHERE id = c.id;
    PERFORM _pdv_card_event(c.id, 'dados', NULL, NULL);
  ELSIF p_action = 'ajuste' THEN
    IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Explique o motivo do ajuste.'; END IF;
    PERFORM _pdv_card_move(c.id, 'ajuste', (p->>'amount_cents')::bigint, NULL, NULL, v_reason);
  ELSIF p_action IN ('transferir', 'segunda_via') THEN
    IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Explique o motivo.'; END IF;
    v_to := _pdv_card_code(p->>'to_code');
    IF v_to !~ '^[A-Z0-9]{10}$' THEN RAISE EXCEPTION 'Passe o cartão de destino no leitor (código de 10 caracteres).'; END IF;
    IF v_to = c.code THEN RAISE EXCEPTION 'O cartão de destino é o mesmo.'; END IF;
    -- destino: cria se for cartão novo (segunda via) — com o mesmo titular
    INSERT INTO pdv_cards (org_id, code, holder_name, holder_phone, created_by)
    VALUES (v_org, v_to, CASE WHEN p_action = 'segunda_via' THEN c.holder_name END, CASE WHEN p_action = 'segunda_via' THEN c.holder_phone END, auth.uid())
    ON CONFLICT (org_id, code) DO NOTHING;
    SELECT * INTO d FROM pdv_cards WHERE org_id = v_org AND code = v_to FOR UPDATE;
    IF d.status <> 'ativo' THEN RAISE EXCEPTION 'O cartão de destino está bloqueado.'; END IF;
    v_amt := CASE WHEN p_action = 'segunda_via' THEN c.balance_cents ELSE coalesce((p->>'amount_cents')::bigint, c.balance_cents) END;
    IF v_amt < 0 OR v_amt > c.balance_cents THEN RAISE EXCEPTION 'Valor maior que o saldo do cartão.'; END IF;
    IF p_action = 'transferir' AND v_amt = 0 THEN RAISE EXCEPTION 'Cartão sem saldo para transferir.'; END IF;
    IF v_amt > 0 THEN
      PERFORM _pdv_card_move(c.id, 'transf_saida', -v_amt, NULL, NULL, 'Para o cartão ' || v_to || ' · ' || v_reason);
      PERFORM _pdv_card_move(d.id, 'transf_entrada', v_amt, NULL, NULL, 'Do cartão ' || c.code || ' · ' || v_reason);
    END IF;
    IF p_action = 'segunda_via' THEN
      IF d.holder_name IS NULL AND c.holder_name IS NOT NULL THEN UPDATE pdv_cards SET holder_name = c.holder_name, holder_phone = coalesce(holder_phone, c.holder_phone) WHERE id = d.id; END IF;
      UPDATE pdv_cards SET status = 'bloqueado' WHERE id = c.id;
      PERFORM _pdv_card_event(c.id, 'segunda_via', 'Novo cartão ' || v_to || ' · ' || v_reason, NULL);
      PERFORM _pdv_card_event(d.id, 'segunda_via', 'Segunda via do cartão ' || c.code, NULL);
      RETURN pdv_card_lookup(d.code);
    END IF;
    PERFORM _pdv_card_event(c.id, 'transferencia', 'Para ' || v_to || ': ' || v_reason, NULL);
    PERFORM _pdv_card_event(d.id, 'transferencia', 'Do cartão ' || c.code, NULL);
  ELSE RAISE EXCEPTION 'Ação inválida.';
  END IF;
  RETURN pdv_card_lookup(c.code);
END $$;

-- resumo do dia (Acre) da Central de Cartões
CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_cards_day(p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); d date := coalesce(p_day, (now() AT TIME ZONE 'America/Rio_Branco')::date);
        t0 timestamptz; t1 timestamptz; r jsonb;
BEGIN
  IF v_org IS NULL OR NOT current_org_active() OR NOT (has_perm('pdv.sell') OR has_perm('pdv.view')) THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  t0 := (d::timestamp AT TIME ZONE 'America/Rio_Branco'); t1 := t0 + interval '1 day';
  SELECT jsonb_build_object(
    'day', d,
    'consultas', (SELECT count(*) FROM pdv_card_events WHERE org_id = v_org AND kind = 'consulta' AND created_at >= t0 AND created_at < t1),
    'recargas', (SELECT count(*) FROM pdv_card_moves WHERE org_id = v_org AND kind = 'carga' AND created_at >= t0 AND created_at < t1),
    'recargas_cents', (SELECT coalesce(sum(amount_cents), 0) FROM pdv_card_moves WHERE org_id = v_org AND kind = 'carga' AND created_at >= t0 AND created_at < t1),
    'bloqueios', (SELECT count(*) FROM pdv_card_events WHERE org_id = v_org AND created_at >= t0 AND created_at < t1
                   AND (kind = 'bloqueio' OR (kind = 'segunda_via' AND note LIKE 'Novo cartão%'))),
    'entradas', (SELECT count(*) FROM pdv_tickets WHERE org_id = v_org AND kind = 'day_use' AND status = 'usado' AND visit_date = d),
    'last_read', (SELECT jsonb_build_object('code', c.code, 'holder_name', c.holder_name, 'at', e.created_at, 'point', p.name)
                    FROM pdv_card_events e JOIN pdv_cards c ON c.id = e.card_id LEFT JOIN pdv_points p ON p.id = e.point_id
                   WHERE e.org_id = v_org AND e.kind = 'consulta' ORDER BY e.created_at DESC LIMIT 1)
  ) INTO r;
  RETURN r;
END $$;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_cards_day(date) TO authenticated;

SELECT 'pdv telas: ok' AS resultado;
NOTIFY pgrst, 'reload schema';
