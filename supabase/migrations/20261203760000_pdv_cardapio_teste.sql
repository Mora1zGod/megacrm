-- PDV: quiosques AMAI MIX e AMAI CENTER + cardápio de TESTE (03/12/2026, pedido do Gabriel).
-- * AMAI MIX: sorvete a quilo (por peso), 11 picolés AMAI (6 com leite, 5 com água, 60 g), capinha à prova d'água para celular, protetor solar.
-- * AMAI CENTER: espetinhos (carne, frango, linguiça, misto + prato com arroz, farofa, vinagrete e batata), hambúrgueres (Burger, Salada,
--   Bacon, Duplo), adicional de batata, e as bebidas Coca-Cola do pedido com o ESTOQUE de hoje.
-- PREÇOS SÃO DE TESTE (a diretoria ainda não definiu) — trocar em PDV → Cadastros. Estoque em unidades; as caixas foram convertidas assim
-- (conferir e corrigir pelo ajuste de estoque): Coca lata 350 ml = 12/pacote (6.864 + 3.432 latas, como no pedido); Fanta 350 ml = 12/caixa;
-- Sprite Zero 510 ml = 12/caixa; Kapô 200 ml = 27/caixa; Del Valle 290 ml = 6/caixa; Powerade 500 ml = 6/caixa.
-- Só nas orgs do parque (com planos de sócio). Repetir não duplica (procura pelo nome).
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub, extensions, public;

DO $$
DECLARE o record; v_mix uuid; v_center uuid; r record; v_id uuid;
BEGIN
  FOR o IN SELECT DISTINCT org_id FROM soc_plans LOOP
    INSERT INTO pdv_points (org_id, name, kind, position) VALUES (o.org_id, 'AMAI MIX', 'quiosque', 4) ON CONFLICT (org_id, name) DO NOTHING;
    INSERT INTO pdv_points (org_id, name, kind, position) VALUES (o.org_id, 'AMAI CENTER', 'quiosque', 5) ON CONFLICT (org_id, name) DO NOTHING;
    SELECT id INTO v_mix FROM pdv_points WHERE org_id = o.org_id AND name = 'AMAI MIX';
    SELECT id INTO v_center FROM pdv_points WHERE org_id = o.org_id AND name = 'AMAI CENTER';
    -- "Quiosque 1" de exemplo some do caixa (fica no histórico; reativa em Cadastros se quiser)
    UPDATE pdv_points SET is_active = false WHERE org_id = o.org_id AND name = 'Quiosque 1'
       AND NOT EXISTS (SELECT 1 FROM pdv_sessions s WHERE s.point_id = pdv_points.id);

    FOR r IN SELECT * FROM (VALUES
      -- ponto, nome, categoria, preço (centavos; por peso = por kg), por peso, estoque (un) ou null, ordem
      ('mix', 'Sorvete self-service (kg)', 'Sorvetes', 6990, true, NULL::bigint, 1),
      ('mix', 'Picolé Leite Condensado', 'Picolés com leite', 800, false, NULL, 10),
      ('mix', 'Picolé Morango', 'Picolés com leite', 800, false, NULL, 11),
      ('mix', 'Picolé Chocolate', 'Picolés com leite', 800, false, NULL, 12),
      ('mix', 'Picolé Açaí', 'Picolés com leite', 800, false, NULL, 13),
      ('mix', 'Picolé Cupuaçu', 'Picolés com leite', 800, false, NULL, 14),
      ('mix', 'Picolé Flocos', 'Picolés com leite', 800, false, NULL, 15),
      ('mix', 'Picolé Limão', 'Picolés com água', 600, false, NULL, 20),
      ('mix', 'Picolé Groselha', 'Picolés com água', 600, false, NULL, 21),
      ('mix', 'Picolé Abacaxi', 'Picolés com água', 600, false, NULL, 22),
      ('mix', 'Picolé Uva', 'Picolés com água', 600, false, NULL, 23),
      ('mix', 'Picolé Menta', 'Picolés com água', 600, false, NULL, 24),
      ('mix', 'Capinha à prova d''água para celular', 'Conveniência', 3000, false, NULL, 30),
      ('mix', 'Protetor solar', 'Conveniência', 4500, false, NULL, 31),
      ('center', 'Espetinho de carne', 'Amai Espeto', 1200, false, NULL, 1),
      ('center', 'Espetinho de frango', 'Amai Espeto', 1000, false, NULL, 2),
      ('center', 'Espetinho de linguicinha', 'Amai Espeto', 1000, false, NULL, 3),
      ('center', 'Espetinho misto', 'Amai Espeto', 1200, false, NULL, 4),
      ('center', 'Prato do espeto (arroz, farofa, vinagrete e batata)', 'Amai Espeto', 3000, false, NULL, 5),
      ('center', 'Burger (pão, carne, queijo, molho)', 'Amai Burger', 2500, false, NULL, 10),
      ('center', 'Salada (pão, carne, queijo, tomate, alface, molho)', 'Amai Burger', 2800, false, NULL, 11),
      ('center', 'Bacon (pão, carne, queijo, bacon, molho)', 'Amai Burger', 3000, false, NULL, 12),
      ('center', 'Duplo (2 carnes, queijo, bacon, alface, tomate, molho)', 'Amai Burger', 3800, false, NULL, 13),
      ('center', 'Adicional: batata frita', 'Adicionais', 500, false, NULL, 14),
      ('center', 'Coca-Cola Zero lata 350 ml', 'Bebidas', 700, false, 6864::bigint, 20),
      ('center', 'Coca-Cola Original lata 350 ml', 'Bebidas', 700, false, 3432, 21),
      ('center', 'Fanta Laranja lata 350 ml', 'Bebidas', 700, false, 2640, 22),
      ('center', 'Fanta Uva lata 350 ml', 'Bebidas', 700, false, 720, 23),
      ('center', 'Sprite Zero 510 ml', 'Bebidas', 900, false, 600, 24),
      ('center', 'Kapô Uva 200 ml', 'Bebidas', 500, false, 1080, 25),
      ('center', 'Kapô Morango 200 ml', 'Bebidas', 500, false, 675, 26),
      ('center', 'Kapô Laranja 200 ml', 'Bebidas', 500, false, 405, 27),
      ('center', 'Del Valle Uva 290 ml', 'Bebidas', 700, false, 210, 28),
      ('center', 'Del Valle Pêssego 290 ml', 'Bebidas', 700, false, 120, 29),
      ('center', 'Del Valle Manga 290 ml', 'Bebidas', 700, false, 60, 30),
      ('center', 'Powerade Mountain Blast 500 ml', 'Bebidas', 1000, false, 72, 31),
      ('center', 'Powerade Limão 500 ml', 'Bebidas', 1000, false, 48, 32),
      ('center', 'Powerade Laranja 500 ml', 'Bebidas', 1000, false, 30, 33),
      ('center', 'Powerade Uva 500 ml', 'Bebidas', 1000, false, 30, 34)
    ) AS t(pt, name, cat, price, weight, stock, pos) LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM pdv_products WHERE org_id = o.org_id AND name = r.name);
      INSERT INTO pdv_products (org_id, name, kind, category, price_cents, point_kinds, point_ids, is_active, position, sold_by_weight, track_stock, stock_qty, stock_unit)
      VALUES (o.org_id, r.name, 'produto', r.cat, r.price, ARRAY['quiosque'], ARRAY[CASE WHEN r.pt = 'mix' THEN v_mix ELSE v_center END],
              true, r.pos, r.weight, r.stock IS NOT NULL, coalesce(r.stock, 0), 'un')
      RETURNING id INTO v_id;
      IF r.stock IS NOT NULL THEN
        INSERT INTO pdv_stock_moves (org_id, product_id, kind, delta, balance_after, reason)
        VALUES (o.org_id, v_id, 'entrada', r.stock, r.stock, 'Estoque inicial informado em 03/12/2026 (pedido Coca-Cola)');
      END IF;
    END LOOP;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
