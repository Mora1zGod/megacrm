-- =============================================================================
-- Portal do associado: "Atualização cadastral" (04/12/2026, pedido do Gabriel)
-- Na 1ª entrada no portal, todo associado passa por um assistente (Seus dados → Dependentes → Confirmação → Finalizar) que
-- completa o cadastro do titular (endereço, RG, contatos) e confere os dependentes. No Infinity, o aceite do aditivo vai junto,
-- discreto ("Li e concordo com a atualização do meu plano"). Quando conclui, grava a data aqui e o assistente não volta.
-- Quem grava é a edge function portal-associado (service role). Idempotente.
-- =============================================================================
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS portal_profile_done_at timestamptz;
COMMENT ON COLUMN whatsapp_hub.soc_members.portal_profile_done_at IS
  'Quando o associado concluiu a atualização cadastral do portal (null = o assistente aparece no próximo acesso).';
