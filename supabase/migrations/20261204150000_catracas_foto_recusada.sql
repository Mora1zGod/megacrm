-- =============================================================================
-- Catracas: foto do rosto recusada/trocada para "sem foto" SAI do aparelho (04/12/2026)
-- Achado no teste do Gabriel: com o QR do sócio ligado, quem perde a foto aprovada continua na lista das catracas (entra só por QR),
-- mas a conciliação só MANDAVA foto nova — nunca tirava a antiga. O rosto recusado seguia no aparelho e, com o mesmo rosto em dois
-- cadastros (100 e 101), a catraca escolhia o errado e negava.
-- Agora: pessoa que continua liberada SEM foto, mas que tem foto no aparelho → apaga o usuário do aparelho (destroy_objects, o mesmo
-- comando já usado para quem sai) e cria de novo na mesma conciliação, sem rosto (cadastro + grupo + QR do dia, se houver).
-- Idempotente. Troca só um trecho do texto ATUAL de soc_gate_reconcile (pg_temp._patch); se produção divergir, para com erro.
-- =============================================================================
SET search_path TO whatsapp_hub;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN
    RAISE EXCEPTION 'catracas foto recusada: trecho não encontrado em % → %', p_fn, left(p_old, 90);
  END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.soc_gate_reconcile(uuid,integer)',
$old$  -- 2) pessoa nova → cria (users + grupo de acesso), já com a janela do agendamento
$old$,
$new$  -- 1b) continua liberada, mas a foto aprovada sumiu (recusada/excluída) e o rosto ainda está no aparelho → apaga e recria sem rosto
  FOR r IN SELECT s.* FROM soc_gate_state s JOIN _gate_want w ON w.person_id = s.person_id
            WHERE s.device_id = d.id AND w.photo_path IS NULL AND s.photo_path IS NOT NULL LIMIT p_limit LOOP
    INSERT INTO ponto_device_cmds (org_id, device_id, kind, endpoint, body)
    VALUES (d.org_id, d.id, 'gate_delete', 'destroy_objects', jsonb_build_object(
      'object', 'users', 'where', jsonb_build_object('users', jsonb_build_object('id', r.device_user_id)),
      'person_id', r.person_id, 'member_id', r.member_id, 'motivo', 'foto do rosto retirada'));
    DELETE FROM soc_gate_state WHERE device_id = d.id AND person_id = r.person_id;
    n := n + 1;
  END LOOP;

  -- 2) pessoa nova → cria (users + grupo de acesso), já com a janela do agendamento
$new$);

-- foto recusada/excluída também cutuca as catracas na hora (o trigger zz_soc_gate_poke já cobre soc_face_photos)
DO $$ BEGIN RAISE NOTICE 'catracas: foto recusada agora sai do aparelho'; END $$;
