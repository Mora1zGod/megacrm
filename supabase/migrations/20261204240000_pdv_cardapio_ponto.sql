-- =============================================================================
-- PDV: "Cardápio do ponto" (04/12/2026, pedido do Gabriel: "criar um quiosque e adicionar itens e categorias de um jeito fácil —
-- hoje tenho que entrar em cada item para ativar no quiosque; funcionar igual para os totens").
-- pdv_point_menu_set(ponto, produtos[]) grava, de uma vez, QUAIS produtos aquele ponto vende:
--   * quiosque/bilheteria/estacionamento: liga/desliga o ponto na lista de pontos de cada produto (point_ids/point_kinds). Produto que
--     valia para "todos os pontos do tipo" (point_ids NULL) vira lista explícita com os pontos de antes (nada muda nos outros pontos).
--     Tirar do último ponto = point_ids '{}' (não vende em lugar nenhum; o produto continua cadastrado).
--   * totem: pdv_points.totem_products = lista do que aparece NAQUELE totem (NULL = tudo o que os pontos de origem vendem, como antes);
--     os pontos de origem (totem_sources) são recalculados pelos produtos escolhidos (de onde a comida sai = "RETIRE NO …").
-- _pdv_totem_source passa a respeitar totem_products (o banco recusa vender no totem o que não está no cardápio dele).
-- Idempotente.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.pdv_points ADD COLUMN IF NOT EXISTS totem_products uuid[];
COMMENT ON COLUMN whatsapp_hub.pdv_points.totem_products IS
  'Totem: produtos que aparecem neste totem (NULL = tudo o que os pontos de origem vendem). Gravado por pdv_point_menu_set.';

CREATE OR REPLACE FUNCTION whatsapp_hub._pdv_totem_source(t whatsapp_hub.pdv_points, pr whatsapp_hub.pdv_products)
 RETURNS whatsapp_hub.pdv_points
 LANGUAGE sql
 STABLE
 SET search_path TO 'whatsapp_hub', 'pg_temp'
AS $function$
  SELECT q.* FROM pdv_points q
   WHERE q.org_id = t.org_id AND q.is_active AND q.kind <> 'totem' AND q.id = ANY (coalesce(t.totem_sources, '{}'))
     AND q.kind = ANY (pr.point_kinds) AND (pr.point_ids IS NULL OR q.id = ANY (pr.point_ids))
     AND (t.totem_products IS NULL OR pr.id = ANY (t.totem_products))   -- 04/12/2026: cardápio do totem
   ORDER BY q.position, q.name LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION whatsapp_hub.pdv_point_menu_set(p_point uuid, p_products uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'whatsapp_hub', 'pg_temp'
AS $function$
DECLARE
  v_org uuid := _pdv_require('pdv.manage');
  pt pdv_points%ROWTYPE; pr pdv_products%ROWTYPE;
  v_ids uuid[]; v_src uuid[]; v_list uuid[]; v_sells boolean; v_want boolean; v_add int := 0; v_rem int := 0;
BEGIN
  SELECT * INTO pt FROM pdv_points WHERE id = p_point AND org_id = v_org;
  IF pt.id IS NULL THEN RAISE EXCEPTION 'Ponto de venda não encontrado.'; END IF;
  -- só produtos desta org
  SELECT coalesce(array_agg(DISTINCT x.id), '{}') INTO v_ids
    FROM pdv_products x WHERE x.org_id = v_org AND x.id = ANY (coalesce(p_products, '{}'));

  IF pt.kind = 'totem' THEN
    -- totem: só o que algum ponto ativo (não totem) vende e não é por peso; origem = 1º ponto que vende (prefere os que já eram origem)
    WITH esc AS (
      SELECT x.id, (SELECT q.id FROM pdv_points q
                     WHERE q.org_id = v_org AND q.is_active AND q.kind <> 'totem' AND q.kind = ANY (x.point_kinds)
                       AND (x.point_ids IS NULL OR q.id = ANY (x.point_ids))
                     ORDER BY (q.id = ANY (coalesce(pt.totem_sources, '{}'))) DESC, q.position, q.name LIMIT 1) AS src
        FROM pdv_products x WHERE x.id = ANY (v_ids) AND NOT coalesce(x.sold_by_weight, false))
    SELECT coalesce(array_agg(id) FILTER (WHERE src IS NOT NULL), '{}'), coalesce(array_agg(DISTINCT src) FILTER (WHERE src IS NOT NULL), '{}')
      INTO v_list, v_src FROM esc;
    UPDATE pdv_points SET totem_products = v_list, totem_sources = v_src WHERE id = pt.id;
    RETURN jsonb_build_object('ok', true, 'produtos', cardinality(v_list), 'ignorados', cardinality(v_ids) - cardinality(v_list));
  END IF;

  FOR pr IN SELECT * FROM pdv_products WHERE org_id = v_org ORDER BY position, name LOOP
    v_sells := pt.kind = ANY (pr.point_kinds) AND (pr.point_ids IS NULL OR pt.id = ANY (pr.point_ids));
    v_want := pr.id = ANY (v_ids);
    CONTINUE WHEN v_sells = v_want;
    -- lista explícita dos pontos onde ele vende hoje (NULL = todos os pontos dos tipos dele)
    v_list := coalesce(pr.point_ids, ARRAY(SELECT q.id FROM pdv_points q WHERE q.org_id = v_org AND q.kind <> 'totem' AND q.kind = ANY (pr.point_kinds)));
    IF v_want THEN
      UPDATE pdv_products SET point_ids = array_append(array_remove(v_list, pt.id), pt.id),
             point_kinds = CASE WHEN pt.kind = ANY (point_kinds) THEN point_kinds ELSE array_append(point_kinds, pt.kind) END
       WHERE id = pr.id;
      v_add := v_add + 1;
    ELSE
      UPDATE pdv_products SET point_ids = array_remove(v_list, pt.id) WHERE id = pr.id;
      v_rem := v_rem + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'incluidos', v_add, 'retirados', v_rem);
END $function$;

REVOKE ALL ON FUNCTION whatsapp_hub.pdv_point_menu_set(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.pdv_point_menu_set(uuid, uuid[]) TO authenticated, service_role;
