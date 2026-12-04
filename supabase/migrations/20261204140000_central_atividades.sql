-- ============================================================================
-- Central de atividades da equipe (04/12/2026 — pedido do Gabriel: "ver tudo que está sendo feito, onde clicou, o que criou")
-- ----------------------------------------------------------------------------
-- activity_log: telas abertas e cliques (botões, links, abas, menus) enviados pelo CRM em lotes (activity_track). Nunca guarda
-- o que foi DIGITADO (nem campos, nem senhas) — só o nome do botão/tela. Não se altera nem se apaga pela tela (só a limpeza
-- automática de 180 dias).
-- activity_feed(...): uma linha do tempo única juntando activity_log + os registros que o sistema já guardava: acessos e usuários
-- (access_audit_log), financeiro e compras (fin_audit_log), sócios e planos (soc_events/soc_plan_events), recadastramento
-- (recad_events), PDV (vendas e cancelamentos, cartões), site (site_audit) e login com código (staff_mfa_events).
-- Só quem tem audit.view (Ver auditoria) enxerga. Idempotente.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS whatsapp_hub;
SET search_path TO whatsapp_hub;

CREATE TABLE IF NOT EXISTS whatsapp_hub.activity_log (
  id         bigserial PRIMARY KEY,
  org_id     uuid NOT NULL REFERENCES whatsapp_hub.organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('tela', 'clique')),
  path       text CHECK (length(path) <= 300),
  label      text CHECK (length(label) <= 160),
  at         timestamptz NOT NULL DEFAULT now(),
  ip         text
);
ALTER TABLE whatsapp_hub.activity_log ADD COLUMN IF NOT EXISTS ip text;   -- IP de quem clicou (04/12/2026: pedido do Gabriel)
CREATE INDEX IF NOT EXISTS activity_log_org_at_idx ON whatsapp_hub.activity_log (org_id, at DESC);
CREATE INDEX IF NOT EXISTS activity_log_user_at_idx ON whatsapp_hub.activity_log (org_id, user_id, at DESC);
ALTER TABLE whatsapp_hub.activity_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON whatsapp_hub.activity_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON whatsapp_hub.activity_log TO service_role;
GRANT USAGE ON SEQUENCE whatsapp_hub.activity_log_id_seq TO service_role;
DROP POLICY IF EXISTS activity_log_read ON whatsapp_hub.activity_log;
CREATE POLICY activity_log_read ON whatsapp_hub.activity_log FOR SELECT TO authenticated
  USING (org_id = (SELECT whatsapp_hub.current_org_id()) AND (SELECT whatsapp_hub.has_perm('audit.view')));
GRANT SELECT ON whatsapp_hub.activity_log TO authenticated;

-- O CRM manda até 60 registros por vez: [{k:'tela'|'clique', p:'/caminho', l:'rótulo', t:'2026-12-04T10:00:00Z'}]
CREATE OR REPLACE FUNCTION whatsapp_hub.activity_track(p_items jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); v_user uuid := auth.uid(); n int := 0; it jsonb; v_at timestamptz; v_ip text;
BEGIN
  IF v_user IS NULL OR v_org IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RETURN 0; END IF;
  BEGIN v_ip := nullif(whatsapp_hub._req_ip(), '0.0.0.0'); EXCEPTION WHEN others THEN v_ip := NULL; END;   -- _req_ip vem da 20261204170000
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LIMIT 60 LOOP
    CONTINUE WHEN (it->>'k') NOT IN ('tela', 'clique');
    BEGIN v_at := (it->>'t')::timestamptz; EXCEPTION WHEN others THEN v_at := now(); END;
    IF v_at IS NULL OR v_at > now() + interval '1 minute' OR v_at < now() - interval '30 minutes' THEN v_at := now(); END IF;
    INSERT INTO activity_log (org_id, user_id, kind, path, label, at, ip)
    VALUES (v_org, v_user, it->>'k', left(nullif(btrim(it->>'p'), ''), 300), left(nullif(regexp_replace(btrim(it->>'l'), '\s+', ' ', 'g'), ''), 160), v_at, left(v_ip, 64));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.activity_track(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.activity_track(jsonb) TO authenticated, service_role;

-- Linha do tempo. p_source: NULL (tudo) | tela | clique | acesso | financeiro | socios | recad | pdv | site | login
DROP FUNCTION IF EXISTS whatsapp_hub.activity_summary(timestamptz, timestamptz);
DROP FUNCTION IF EXISTS whatsapp_hub.activity_feed(timestamptz, timestamptz, uuid, text, text, int, int);
CREATE OR REPLACE FUNCTION whatsapp_hub.activity_feed(p_from timestamptz, p_to timestamptz, p_user uuid DEFAULT NULL, p_source text DEFAULT NULL,
                                                      p_q text DEFAULT NULL, p_limit int DEFAULT 100, p_offset int DEFAULT 0)
RETURNS TABLE (at timestamptz, user_id uuid, source text, action text, detail text, path text, ip text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
DECLARE v_org uuid := current_org_id(); v_q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
BEGIN
  IF v_org IS NULL OR NOT coalesce(has_perm('audit.view'), false) THEN RAISE EXCEPTION 'Sem permissão para ver as atividades da equipe.'; END IF;
  RETURN QUERY
  SELECT f.at, f.user_id, f.source, f.action, f.detail, f.path, f.ip FROM (
    SELECT a.at, a.user_id, a.kind AS source,
           CASE a.kind WHEN 'tela' THEN 'Abriu a tela' ELSE 'Clicou' END AS action, a.label AS detail, a.path, a.ip
      FROM activity_log a
     WHERE a.org_id = v_org AND a.at >= p_from AND a.at < p_to AND (p_source IS NULL OR p_source = a.kind) AND (p_user IS NULL OR a.user_id = p_user)
    UNION ALL
    SELECT l.created_at, l.actor_id, CASE WHEN l.entity_type = 'auth' THEN 'login' ELSE 'acesso' END,
           CASE l.action WHEN 'auth.login' THEN 'Entrou no CRM' WHEN 'auth.logout' THEN 'Saiu do CRM' ELSE l.action END,
           l.summary || coalesce(' · ' || nullif(l.metadata->>'device', ''), ''), NULL, nullif(l.metadata->>'ip', '')
      FROM access_audit_log l
     WHERE l.org_id = v_org AND l.created_at >= p_from AND l.created_at < p_to AND (p_source IS NULL OR p_source IN ('acesso', 'login'))
       AND (p_user IS NULL OR l.actor_id = p_user)
    UNION ALL
    SELECT fa.created_at, fa.actor_id, 'financeiro',
           CASE WHEN fa.action = 'INSERT' THEN 'Criou ' ELSE 'Alterou ' END ||
           CASE WHEN fa.table_name LIKE 'pur_%' OR fa.table_name LIKE 'inv_%' THEN 'compras/estoque: ' ELSE '' END ||
           CASE fa.table_name WHEN 'fin_entries' THEN 'lançamento' WHEN 'fin_installments' THEN 'parcela' WHEN 'fin_settlements' THEN 'baixa (pagamento/recebimento)'
             WHEN 'fin_transfers' THEN 'transferência' WHEN 'fin_parties' THEN 'fornecedor/cliente' WHEN 'fin_accounts' THEN 'conta bancária'
             WHEN 'fin_chart_accounts' THEN 'plano de contas' WHEN 'fin_companies' THEN 'empresa' WHEN 'fin_charges' THEN 'cobrança'
             ELSE replace(fa.table_name, '_', ' ') END,
           coalesce(fa."after"->>'description', fa."after"->>'name', fa."after"->>'trade_name', fa."after"->>'number', fa.record_id), NULL, NULL
      FROM fin_audit_log fa
     WHERE fa.org_id = v_org AND fa.created_at >= p_from AND fa.created_at < p_to AND (p_source IS NULL OR p_source = 'financeiro')
       AND (p_user IS NULL OR fa.actor_id = p_user)
    UNION ALL
    SELECT e.at, e.actor, 'socios', 'Sócio: ' || replace(e.kind, '_', ' '), coalesce(m.holder_name, '') || coalesce(' · nº ' || m.titulo::text, ''), NULL, NULL
      FROM soc_events e LEFT JOIN soc_members m ON m.id = e.member_id
     WHERE e.org_id = v_org AND e.at >= p_from AND e.at < p_to AND (p_source IS NULL OR p_source = 'socios') AND (p_user IS NULL OR e.actor = p_user)
    UNION ALL
    SELECT e.at, e.actor, 'socios', 'Plano: ' || replace(e.kind, '_', ' '), p.name, NULL, NULL
      FROM soc_plan_events e LEFT JOIN soc_plans p ON p.id = e.plan_id
     WHERE e.org_id = v_org AND e.at >= p_from AND e.at < p_to AND (p_source IS NULL OR p_source = 'socios') AND (p_user IS NULL OR e.actor = p_user)
    UNION ALL
    SELECT e.at, e.actor, 'recad', 'Recadastramento: ' || replace(e.kind, '_', ' '), s.holder_name, NULL, NULL
      FROM recad_events e LEFT JOIN recad_submissions s ON s.id = e.submission_id
     WHERE e.org_id = v_org AND e.at >= p_from AND e.at < p_to AND e.actor IS NOT NULL AND (p_source IS NULL OR p_source = 'recad')
       AND (p_user IS NULL OR e.actor = p_user)
    UNION ALL
    SELECT s.created_at, s.created_by, 'pdv', 'Venda no PDV nº ' || s.number,
           'R$ ' || replace(to_char(s.total_cents / 100.0, 'FM999G999G990D00'), '.', ','), NULL, NULL
      FROM pdv_sales s
     WHERE s.org_id = v_org AND s.created_at >= p_from AND s.created_at < p_to AND (p_source IS NULL OR p_source = 'pdv') AND (p_user IS NULL OR s.created_by = p_user)
    UNION ALL
    SELECT s.canceled_at, s.canceled_by, 'pdv', 'Cancelou a venda do PDV nº ' || s.number, s.cancel_reason, NULL, NULL
      FROM pdv_sales s
     WHERE s.org_id = v_org AND s.canceled_at >= p_from AND s.canceled_at < p_to AND (p_source IS NULL OR p_source = 'pdv') AND (p_user IS NULL OR s.canceled_by = p_user)
    UNION ALL
    SELECT ce.created_at, ce.created_by, 'pdv', 'Cartão do parque: ' || replace(ce.kind, '_', ' '), coalesce(c.code, '') || coalesce(' · ' || ce.note, ''), NULL, NULL
      FROM pdv_card_events ce LEFT JOIN pdv_cards c ON c.id = ce.card_id
     WHERE ce.org_id = v_org AND ce.created_at >= p_from AND ce.created_at < p_to AND ce.kind <> 'consulta' AND (p_source IS NULL OR p_source = 'pdv')
       AND (p_user IS NULL OR ce.created_by = p_user)
    UNION ALL
    SELECT sa.at, sa.actor, 'site', 'Site: ' || replace(sa.action, '_', ' '), left(sa.detail::text, 160), NULL, NULL
      FROM site_audit sa
     WHERE sa.org_id = v_org AND sa.at >= p_from AND sa.at < p_to AND (p_source IS NULL OR p_source = 'site') AND (p_user IS NULL OR sa.actor = p_user)
    UNION ALL
    SELECT me.at, me.user_id, 'login',
           CASE me.kind WHEN 'enviado' THEN 'Pediu código de acesso' WHEN 'codigo_ok' THEN 'Confirmou o código de acesso'
             WHEN 'codigo_errado' THEN 'Errou o código de acesso' WHEN 'aparelho_ok' THEN 'Entrou por computador lembrado'
             WHEN 'ligado' THEN 'LIGOU o login com código' WHEN 'desligado' THEN 'DESLIGOU o login com código'
             WHEN 'aparelho_esquecido' THEN 'Esqueceu um computador'
             WHEN 'fora_da_rede' THEN 'TENTOU ENTRAR FORA DA REDE DO PARQUE (barrado)' WHEN 'rede_ligada' THEN 'LIGOU o acesso só na rede do parque'
             WHEN 'rede_desligada' THEN 'DESLIGOU o acesso só na rede do parque' WHEN 'rede_incluida' THEN 'Cadastrou uma rede do parque'
             WHEN 'rede_removida' THEN 'Tirou uma rede do parque' WHEN 'aparelho_liberado' THEN 'Liberou um aparelho fora do parque'
             WHEN 'aparelho_bloqueado' THEN 'Bloqueou um aparelho fora do parque' ELSE me.kind END,
           coalesce(me.meta->>'channel', me.meta->>'cidr', ''), NULL, me.ip
      FROM staff_mfa_events me
     WHERE (me.org_id = v_org OR me.org_id IS NULL AND EXISTS (SELECT 1 FROM app_users au WHERE au.user_id = me.user_id AND au.org_id = v_org))
       AND me.at >= p_from AND me.at < p_to AND me.kind <> 'captcha' AND (p_source IS NULL OR p_source = 'login') AND (p_user IS NULL OR me.user_id = p_user)
  ) f
  WHERE v_q IS NULL OR lower(coalesce(f.action, '') || ' ' || coalesce(f.detail, '') || ' ' || coalesce(f.path, '')) LIKE '%' || v_q || '%'
  ORDER BY f.at DESC
  LIMIT least(greatest(coalesce(p_limit, 100), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0);
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.activity_feed(timestamptz, timestamptz, uuid, text, text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.activity_feed(timestamptz, timestamptz, uuid, text, text, int, int) TO authenticated, service_role;

-- Resumo por pessoa no período (telas, cliques, ações e última atividade)
CREATE OR REPLACE FUNCTION whatsapp_hub.activity_summary(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (user_id uuid, telas bigint, cliques bigint, acoes bigint, primeira timestamptz, ultima timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = whatsapp_hub, pg_temp AS $$
BEGIN
  IF current_org_id() IS NULL OR NOT coalesce(has_perm('audit.view'), false) THEN RAISE EXCEPTION 'Sem permissão para ver as atividades da equipe.'; END IF;
  RETURN QUERY
  SELECT x.user_id,
         count(*) FILTER (WHERE x.source = 'tela'), count(*) FILTER (WHERE x.source = 'clique'),
         count(*) FILTER (WHERE x.source NOT IN ('tela', 'clique')), min(x.at), max(x.at)
    FROM activity_feed(p_from, p_to, NULL, NULL, NULL, 500000, 0) x
   WHERE x.user_id IS NOT NULL
   GROUP BY x.user_id
   ORDER BY max(x.at) DESC;
END $$;
REVOKE EXECUTE ON FUNCTION whatsapp_hub.activity_summary(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION whatsapp_hub.activity_summary(timestamptz, timestamptz) TO authenticated, service_role;

-- Limpeza: telas/cliques com mais de 180 dias (os outros registros seguem as regras de cada módulo)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'activity-log-cleanup';
    PERFORM cron.schedule('activity-log-cleanup', '37 8 * * *', $c$DELETE FROM whatsapp_hub.activity_log WHERE at < now() - interval '180 days'$c$);
  END IF;
END $$;

SELECT 'central de atividades: ok';
NOTIFY pgrst, 'reload schema';
