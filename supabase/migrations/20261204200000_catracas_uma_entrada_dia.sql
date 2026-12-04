-- =============================================================================
-- Catracas: UMA entrada por dia (04/12/2026, pedido do Gabriel)
-- O intervalo de minutos (20261204160000) deixava a pessoa passar o rosto de novo depois do intervalo. Agora, com
-- site_settings.gate_once_per_day ligado, quem passou HOJE (evento 7, rosto ou QR, em qualquer catraca, dia do Acre) fica com a
-- janela fechada em todas até a meia-noite. Quem sai e volta no mesmo dia entra pela pulseira (controle da equipe).
-- O bloqueio chega às catracas pelo mesmo caminho do intervalo (~10 s depois da passagem); reabre na 1ª conferência do dia seguinte.
-- Idempotente. Troca só um trecho do texto ATUAL de soc_gate_reconcile (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.site_settings ADD COLUMN IF NOT EXISTS gate_once_per_day boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'catracas 1 entrada/dia: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.soc_gate_reconcile(uuid,integer)',
$old$                    AND p.passed_at > now() - make_interval(mins => coalesce((SELECT s.gate_cooldown_min FROM site_settings s WHERE s.org_id = d.org_id LIMIT 1), 0)));$old$,
$new$                    AND (p.passed_at > now() - make_interval(mins => coalesce((SELECT s.gate_cooldown_min FROM site_settings s WHERE s.org_id = d.org_id LIMIT 1), 0))
                         -- 04/12/2026: 1 entrada por dia (sai e volta = pulseira)
                         OR (coalesce((SELECT s.gate_once_per_day FROM site_settings s WHERE s.org_id = d.org_id LIMIT 1), false)
                             AND p.passed_at >= ((now() AT TIME ZONE 'America/Rio_Branco')::date)::timestamp AT TIME ZONE 'America/Rio_Branco')));$new$);
