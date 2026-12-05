-- =============================================================================
-- PDV: fechamento de caixa CEGO + diferença grande só com o supervisor (05/12/2026, processos do dia a dia — pedido do Gabriel:
-- "o sistema é um formador de processos").
-- * O operador conta a gaveta SEM ver quanto deveria ter (a tela deixa de mostrar o "esperado"; o banco calcula).
-- * Diferença (sobra ou falta) acima de pdv_settings.close_diff_limit_cents (padrão R$ 10,00): o caixa NÃO fecha sozinho —
--   volta {needs_supervisor, difference_cents}; é preciso justificar (5+ letras) e, para quem não gerencia o PDV, o supervisor
--   autoriza com o cartão ou o PIN (vale 'fechamento' do mesmo valor). Fica gravado quem autorizou e como.
-- * O operador NÃO fica sabendo de quanto é a diferença (nem o tamanho): só que "não bate". Depois do 1º "não bate", qualquer nova
--   tentativa de fechar (de quem não gerencia o PDV) exige o supervisor — assim não dá para ir chutando valores até passar.
-- * pdv_session_close(sessão, contado, observação, vale) — a versão de 3 argumentos chama esta (sem vale).
-- Idempotente.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS close_diff_limit_cents bigint NOT NULL DEFAULT 1000 CHECK (close_diff_limit_cents >= 0);
ALTER TABLE whatsapp_hub.pdv_sessions ADD COLUMN IF NOT EXISTS diff_authorized_by uuid;
ALTER TABLE whatsapp_hub.pdv_sessions ADD COLUMN IF NOT EXISTS diff_auth_method text;
ALTER TABLE whatsapp_hub.pdv_sessions ADD COLUMN IF NOT EXISTS close_mismatch_at timestamptz;

ALTER TABLE whatsapp_hub.pdv_sup_auths DROP CONSTRAINT IF EXISTS pdv_sup_auths_action_check;
ALTER TABLE whatsapp_hub.pdv_sup_auths ADD CONSTRAINT pdv_sup_auths_action_check CHECK (action IN ('cancelar', 'desconto', 'fechamento'));

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'fechamento cego: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- a autorização aceita a ação nova
SELECT pg_temp._patch('whatsapp_hub.pdv_sup_authorize(text,bigint,uuid,text,text)',
$o$IF p_action NOT IN ('cancelar', 'desconto') THEN$o$,
$n$IF p_action NOT IN ('cancelar', 'desconto', 'fechamento') THEN$n$);

-- configurações: limite da diferença
DO $$ BEGIN
  IF position('close_diff_limit_cents' in pg_get_functiondef('whatsapp_hub.pdv_settings_save(jsonb)'::regprocedure)) = 0 THEN
    PERFORM pg_temp._patch('whatsapp_hub.pdv_settings_save(jsonb)',
      $o$cancel_pin_enabled = $o$,
      $n$close_diff_limit_cents = CASE WHEN p ? 'close_diff_limit_cents' THEN greatest(coalesce((p->>'close_diff_limit_cents')::bigint, 1000), 0) ELSE close_diff_limit_cents END,
           cancel_pin_enabled = $n$);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_session_close(p_session uuid, p_counted_cents bigint, p_notes text, p_auth uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $function$
DECLARE v_org uuid := _pdv_require('pdv.sell'); v_sum jsonb; v_diff bigint; v_lim bigint; v_by uuid; v_how text; a pdv_sup_auths%ROWTYPE;
        v_mgr boolean := has_perm('pdv.manage'); v_prev timestamptz; v_big boolean;
BEGIN
  SELECT close_mismatch_at INTO v_prev FROM pdv_sessions WHERE id = p_session AND org_id = v_org AND status = 'aberto' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caixa já fechado.'; END IF;
  IF p_counted_cents IS NULL OR p_counted_cents < 0 THEN RAISE EXCEPTION 'Informe o dinheiro contado na gaveta.'; END IF;
  v_sum := _pdv_session_summary(p_session);
  v_diff := p_counted_cents - (v_sum->>'expected_cash_cents')::bigint;
  v_lim := coalesce((SELECT close_diff_limit_cents FROM pdv_settings WHERE org_id = v_org), 1000);
  v_big := abs(v_diff) > v_lim;
  IF v_big AND length(btrim(coalesce(p_notes, ''))) < 5 THEN
    -- não bate: marca a sessão (a próxima tentativa já exige o supervisor) e só diz "não bate" — sem valor para quem só vende
    UPDATE pdv_sessions SET close_mismatch_at = coalesce(close_mismatch_at, now()) WHERE id = p_session;
    RETURN jsonb_build_object('ok', false, 'mismatch', true, 'needs_note', true, 'needs_supervisor', NOT v_mgr)
      || CASE WHEN v_mgr THEN jsonb_build_object('difference_cents', v_diff, 'limit_cents', v_lim) ELSE '{}'::jsonb END;
  END IF;
  IF v_mgr THEN
    IF v_big OR v_prev IS NOT NULL THEN v_by := auth.uid(); v_how := 'gerente'; END IF;
  ELSIF v_big OR v_prev IS NOT NULL THEN
    IF p_auth IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'mismatch', v_big, 'needs_note', false, 'needs_supervisor', true);
    END IF;
    a := _pdv_sup_take(v_org, p_auth, 'fechamento', NULL);
    v_by := a.supervisor_id; v_how := a.method;
  END IF;
  UPDATE pdv_sessions SET status = 'fechado', closed_by = auth.uid(), closed_at = now(), counted_cents = p_counted_cents,
         expected_cents = (v_sum->>'expected_cash_cents')::bigint, summary = v_sum, notes = nullif(btrim(coalesce(p_notes, '')), ''),
         diff_authorized_by = v_by, diff_auth_method = v_how
   WHERE id = p_session;
  RETURN v_sum || jsonb_build_object('ok', true, 'counted_cents', p_counted_cents, 'difference_cents', v_diff);
END $function$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_session_close(p_session uuid, p_counted_cents bigint, p_notes text)
 RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'whatsapp_hub', 'pg_temp' AS $$
  SELECT whatsapp_hub.pdv_session_close(p_session, p_counted_cents, p_notes, NULL::uuid)
$$;

REVOKE ALL ON FUNCTION whatsapp_hub.pdv_session_close(uuid, bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_session_close(uuid, bigint, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION whatsapp_hub.pdv_session_close(uuid, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_session_close(uuid, bigint, text) TO authenticated, service_role;
