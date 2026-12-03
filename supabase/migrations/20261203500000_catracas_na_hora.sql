-- ============================================================================
-- Catracas: mudança que afeta quem entra vale na próxima consulta do aparelho (até ~30 s), sem esperar a conferência de 2 min (03/12/2026).
-- ----------------------------------------------------------------------------
-- Visita marcada/remarcada/cancelada, foto nova/limpa, parcela paga/vencida, contrato ou dependente mudou → zera ponto_devices.gate_synced_at
-- das catracas da org; a edge controlid-push confere na próxima consulta (o aparelho consulta a cada 30 s). Só marca — não manda nada sozinho.
-- Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION whatsapp_hub._soc_gate_poke()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  v_org := CASE WHEN TG_OP = 'DELETE' THEN OLD.org_id ELSE NEW.org_id END;
  UPDATE ponto_devices SET gate_synced_at = NULL
   WHERE org_id = v_org AND purpose = 'catraca' AND gate_sync AND gate_synced_at IS NOT NULL;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub._soc_gate_poke() FROM PUBLIC, anon, authenticated;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['soc_visits', 'soc_face_photos', 'soc_installments', 'soc_members', 'soc_dependents'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zz_soc_gate_poke ON whatsapp_hub.%I', t);
    EXECUTE format('CREATE TRIGGER zz_soc_gate_poke AFTER INSERT OR UPDATE OR DELETE ON whatsapp_hub.%I FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_gate_poke()', t);
  END LOOP;
END $$;
