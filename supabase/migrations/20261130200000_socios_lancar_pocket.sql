-- Sócios → Pocket (30/11/2026). Enquanto o Pocket é o sistema oficial, a equipe trabalha na ficha do sócio no CRM e lança no Pocket
-- (à mão ou pela extensão do navegador, que lê os campos data-pocket da aba "Pocket"). Aqui fica registrado quem lançou e quando.
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS pocket_launched_at timestamptz;
ALTER TABLE whatsapp_hub.soc_members ADD COLUMN IF NOT EXISTS pocket_launched_by uuid;
GRANT SELECT (pocket_launched_at, pocket_launched_by) ON whatsapp_hub.soc_members TO authenticated;

-- a tela não grava esses dois campos direto: só pela função abaixo (com histórico)
CREATE OR REPLACE FUNCTION whatsapp_hub._soc_member_pocket_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND coalesce(current_setting('whatsapp_hub.soc_rpc', true), '') <> '1' THEN
    IF TG_OP = 'INSERT' THEN NEW.pocket_launched_at := NULL; NEW.pocket_launched_by := NULL;
    ELSE NEW.pocket_launched_at := OLD.pocket_launched_at; NEW.pocket_launched_by := OLD.pocket_launched_by; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS soc_member_pocket_guard ON whatsapp_hub.soc_members;
CREATE TRIGGER soc_member_pocket_guard BEFORE INSERT OR UPDATE ON whatsapp_hub.soc_members FOR EACH ROW EXECUTE FUNCTION whatsapp_hub._soc_member_pocket_guard();

-- marcar / desmarcar "lançado no Pocket" (socios.manage); fica no histórico do sócio
CREATE OR REPLACE FUNCTION whatsapp_hub.soc_member_pocket_launched(p_member uuid, p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); m soc_members%ROWTYPE;
BEGIN
  IF NOT (current_org_active() AND has_perm('socios.manage')) THEN RAISE EXCEPTION 'Sem permissão para alterar sócios.'; END IF;
  SELECT * INTO m FROM soc_members WHERE id = p_member AND org_id = v_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sócio não encontrado.'; END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '1', true);
  IF p_undo THEN
    UPDATE soc_members SET pocket_launched_at = NULL, pocket_launched_by = NULL WHERE id = m.id;
    INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, m.id, 'pocket_lancamento_desfeito', jsonb_build_object('antes', m.pocket_launched_at), auth.uid());
  ELSE
    UPDATE soc_members SET pocket_launched_at = now(), pocket_launched_by = auth.uid() WHERE id = m.id;
    INSERT INTO soc_events (org_id, member_id, kind, meta, actor) VALUES (v_org, m.id, 'lancado_pocket', '{}'::jsonb, auth.uid());
  END IF;
  PERFORM set_config('whatsapp_hub.soc_rpc', '', true);
  RETURN jsonb_build_object('pocket_launched_at', CASE WHEN p_undo THEN NULL ELSE now() END);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.soc_member_pocket_launched(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.soc_member_pocket_launched(uuid, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
