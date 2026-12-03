-- Segurança do Portal do Associado (03/12/2026, depois do ataque ao sistema antigo por "foto" com script):
-- 1) Limpeza diária (pg_cron 03:50): registros do portal (logins, códigos, IP) com mais de 6 meses — como promete a Política de
--    Privacidade (Marco Civil, art. 15); sessões vencidas há 7 dias; códigos usados/vencidos há 7 dias; aparelhos confiáveis vencidos.
-- 2) Alerta de ataque no Monitoramento (WhatsApp da equipe, pelo monitor-alerts que já existe):
--    * alguém tentou mandar arquivo que NÃO é foto pelo portal (foto_recusada) — na 1ª tentativa;
--    * 20+ senhas/códigos errados no portal em 15 min (tentativa de adivinhar senha).
-- Idempotente. Precisa do 20261203160000_portal_associado.sql.
SET search_path TO whatsapp_hub, extensions, public;

CREATE INDEX IF NOT EXISTS portal_events_at_idx ON whatsapp_hub.portal_events (at);
CREATE INDEX IF NOT EXISTS portal_events_org_kind_idx ON whatsapp_hub.portal_events (org_id, kind, at DESC);

CREATE OR REPLACE FUNCTION whatsapp_hub.portal_cleanup()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE e int; s int; o int; d int;
BEGIN
  DELETE FROM portal_events WHERE at < now() - interval '6 months';
  GET DIAGNOSTICS e = ROW_COUNT;
  DELETE FROM portal_sessions WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS s = ROW_COUNT;
  DELETE FROM portal_otps WHERE coalesce(used_at, expires_at) < now() - interval '7 days';
  GET DIAGNOSTICS o = ROW_COUNT;
  DELETE FROM portal_devices WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS d = ROW_COUNT;
  RETURN jsonb_build_object('eventos', e, 'sessoes', s, 'codigos', o, 'aparelhos', d);
END $$;
REVOKE ALL ON FUNCTION whatsapp_hub.portal_cleanup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION whatsapp_hub.portal_cleanup() TO service_role;

DO $$
BEGIN
  BEGIN PERFORM cron.unschedule('portal-cleanup-daily'); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM cron.schedule('portal-cleanup-daily', '50 3 * * *', $c$SELECT whatsapp_hub.portal_cleanup()$c$);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron indisponível — limpeza do portal não agendada: %', SQLERRM;
END $$;

-- alertas do portal no monitor_check (antes do bloco do gasto do WhatsApp)
CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_fn);
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'portal seguranca: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

DO $do$
BEGIN
  IF to_regprocedure('whatsapp_hub.monitor_check(uuid)') IS NULL THEN
    RAISE NOTICE 'Monitoramento não instalado — alertas do portal ficam para depois.'; RETURN;
  END IF;
  PERFORM pg_temp._patch('whatsapp_hub.monitor_check(uuid)',
  $o$  w := d->'wa_gasto';$o$,
  $n$  -- Portal do Associado: arquivo que não é foto (tentativa de ataque) e muitas senhas/códigos errados
  IF to_regclass('whatsapp_hub.portal_events') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM portal_events WHERE org_id = p_org AND kind = 'foto_recusada' AND at > now() - interval '1 hour') THEN
      a := a || jsonb_build_object('kind', 'portal_foto', 'texto',
        format('🚨 Portal do Associado: %s tentativa(s) de enviar arquivo que NÃO é foto na última hora (IP %s). Nada foi guardado. Confira em Portal do associado.',
               (SELECT count(*) FROM portal_events WHERE org_id = p_org AND kind = 'foto_recusada' AND at > now() - interval '1 hour'),
               (SELECT ip FROM portal_events WHERE org_id = p_org AND kind = 'foto_recusada' ORDER BY at DESC LIMIT 1)));
    END IF;
    IF (SELECT count(*) FROM portal_events WHERE org_id = p_org AND kind IN ('senha_errada', 'codigo_errado') AND at > now() - interval '15 minutes') >= 20 THEN
      a := a || jsonb_build_object('kind', 'portal_senhas', 'texto',
        format('🚨 Portal do Associado: %s senhas/códigos errados nos últimos 15 min — possível tentativa de invasão. Os bloqueios automáticos estão ativos.',
               (SELECT count(*) FROM portal_events WHERE org_id = p_org AND kind IN ('senha_errada', 'codigo_errado') AND at > now() - interval '15 minutes')));
    END IF;
  END IF;
  w := d->'wa_gasto';$n$);
END $do$;

NOTIFY pgrst, 'reload schema';
SELECT 'portal seguranca' AS situacao;
