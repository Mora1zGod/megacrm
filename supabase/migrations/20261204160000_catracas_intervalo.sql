-- =============================================================================
-- Catracas: intervalo entre entradas da mesma pessoa (04/12/2026, pedido do Gabriel)
-- Problema: o sócio passava o rosto numa catraca e podia sair liberando as outras (deixando entrar quem não é sócio).
-- Não dá para bloquear o dia todo: sem catraca de saída, quem vai ao carro e volta tem de passar de novo.
-- Regra: passou (evento 7, rosto ou QR) em QUALQUER catraca → fica bloqueado em TODAS por N minutos (site_settings.gate_cooldown_min,
-- padrão 3; 0 = desligado). Depois volta sozinho ao normal (agendamento/regras de sempre).
-- Como: a conciliação (soc_gate_reconcile) fecha a janela da pessoa (begin/end = 01/01/2000, o mesmo valor de "sem agendamento",
-- que não depende do fuso do aparelho) enquanto o intervalo não passou; uma passagem nova cutuca as catracas (trigger) e o bloqueio
-- chega em ~10 s; a reabertura vem na conferência periódica (até 2 min depois do fim do intervalo).
-- Idempotente. Troca só um trecho do texto ATUAL de soc_gate_reconcile (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS gate_cooldown_min smallint NOT NULL DEFAULT 3;
DO $$ BEGIN
  ALTER TABLE whatsapp_hub.site_settings ADD CONSTRAINT site_settings_gate_cooldown_chk CHECK (gate_cooldown_min BETWEEN 0 AND 60);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS soc_gate_passages_recent_idx ON whatsapp_hub.soc_gate_passages (org_id, passed_at DESC) WHERE event = 7;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'catracas intervalo: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.soc_gate_reconcile(uuid,integer)',
$old$  -- 0) catraca sempre no modo QR alfanumérico (1x)$old$,
$new$  -- intervalo entre entradas: passou em qualquer catraca há menos de N min → janela fechada em todas até passar o intervalo
  UPDATE _gate_want w SET begin_at = 946684800, end_at = 946684800
   WHERE EXISTS (SELECT 1 FROM soc_gate_passages p
                  WHERE p.org_id = d.org_id AND p.event = 7 AND p.member_id = w.member_id
                    AND p.dependent_id IS NOT DISTINCT FROM w.dependent_id
                    AND p.passed_at > now() - make_interval(mins => coalesce((SELECT s.gate_cooldown_min FROM site_settings s WHERE s.org_id = d.org_id LIMIT 1), 0)));

  -- 0) catraca sempre no modo QR alfanumérico (1x)$new$);

-- passagem de sócio → confere as catracas na próxima consulta (~3 s) em vez de esperar 2 min
DROP TRIGGER IF EXISTS zz_soc_gate_poke ON whatsapp_hub.soc_gate_passages;
CREATE TRIGGER zz_soc_gate_poke AFTER INSERT ON whatsapp_hub.soc_gate_passages
  FOR EACH ROW WHEN (NEW.event = 7 AND NEW.member_id IS NOT NULL) EXECUTE FUNCTION whatsapp_hub._soc_gate_poke();
