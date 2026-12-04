#!/usr/bin/env python3
# =============================================================================
# Conferência do PDV (04/12/2026) — NÃO MUDA NADA: faz uma venda de teste DENTRO de uma transação e desfaz (rollback).
#   python3 pdvcheck.py                 (Bilheteria, primeiro produto que ela vende)
#   python3 pdvcheck.py "AMAI MIX"      (outro ponto de venda)
# Mostra: o que existe no banco do PDV (migrações), o ponto, o produto e o ERRO EXATO do banco na venda (a tela resumia como
# "o banco ainda não tem o PDV"). Roda como o super admin (seu usuário), igual à tela.
# =============================================================================
import subprocess, sys
PONTO = sys.argv[1] if len(sys.argv) > 1 else 'Bilheteria'
def psql(q, stop=True):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-F', ' | ', '-q', '-v', 'ON_ERROR_STOP=1'],
                       input='set role postgres;\nset search_path to whatsapp_hub;\n' + q, capture_output=True, text=True)
    if r.returncode and stop: sys.exit('Erro no banco: ' + r.stderr[-600:])
    return r.returncode, [l for l in r.stdout.splitlines() if l.strip() and l.strip() not in ('SET', 'BEGIN', 'ROLLBACK')], r.stderr

print('=== 1) Partes do PDV no banco ===')
checks = [
    ('pdv base (20261203700000)', "to_regclass('whatsapp_hub.pdv_sales') is not null"),
    ('impressão (720000)', "to_regclass('whatsapp_hub.pdv_print_log') is not null"),
    ('peso/estoque (740000)', "exists (select 1 from information_schema.columns where table_schema='whatsapp_hub' and table_name='pdv_sale_items' and column_name='weight_g')"),
    ('totem (800000)', "exists (select 1 from information_schema.columns where table_schema='whatsapp_hub' and table_name='pdv_sale_items' and column_name='pickup_point_id')"),
    ('perfil totem (820000)', "exists (select 1 from whatsapp_hub.permissions where key='pdv.kiosk')"),
    ('telas novas (840000)', "exists (select 1 from information_schema.columns where table_schema='whatsapp_hub' and table_name='pdv_sales' and column_name='customer_doc')"),
    ('estacionamento pago (tabela de tickets)', "to_regclass('whatsapp_hub.soc_parking_tickets') is not null"),
]
for label, cond in checks:
    rc, out, err = psql(f'select ({cond})::text;', stop=False)
    print(f"  {'OK ' if out and out[-1] == 'true' else 'FALTA'}  {label}" + (f'  ({err.strip()[-120:]})' if rc else ''))

rc, u, _ = psql("select id, coalesce(email, '') from auth.users where (raw_app_meta_data->>'is_super_admin')::boolean order by created_at limit 1;")
if not u: sys.exit('Sem super admin para simular a venda.')
uid, email = [x.strip() for x in u[0].split(' | ')]
rc, pt, _ = psql(f"""select p.id, p.org_id, p.name, p.kind from pdv_points p join organizations o on o.id = p.org_id
  where o.status = 'active' and p.is_active and p.name ilike '{PONTO.replace("'", "''")}%' order by p.position limit 1;""")
if not pt: sys.exit(f'Ponto de venda "{PONTO}" não encontrado (ou desativado).')
pid, org, pname, pkind = [x.strip() for x in pt[0].split(' | ')]
rc, pr, _ = psql(f"""select id, name, kind, price_cents from pdv_products where org_id = '{org}' and is_active and kind not in ('recarga')
  and '{pkind}' = any(point_kinds) and (point_ids is null or '{pid}' = any(point_ids)) and not coalesce(sold_by_weight, false) and price_cents > 0
  order by position, name limit 1;""")
if not pr: sys.exit(f'Nenhum produto ativo com preço vendido em "{pname}".')
prid, prname, prkind, price = [x.strip() for x in pr[0].split(' | ')]
print(f'\n=== 2) Venda de teste (desfeita no fim) ===\n  Usuário: {email} · Ponto: {pname} ({pkind}) · Produto: {prname} ({prkind}) R$ {int(price)/100:.2f}')
claims = '{"sub":"%s","role":"authenticated","session_id":null,"app_metadata":{"org_id":"%s","is_super_admin":true}}' % (uid, org)
visit = ", 'visit_date', to_char(now() at time zone 'America/Rio_Branco', 'YYYY-MM-DD')" if prkind in ('day_use', 'estacionamento') else ''
rc, out, err = psql(f"""begin;
select set_config('request.jwt.claims', '{claims}', true) is not null;
set local role authenticated;
select 'caixa: ' || coalesce((select id::text from pdv_sessions where point_id = '{pid}' and status = 'aberto' limit 1), 'nenhum aberto — abrindo um de teste');
select coalesce((select id from pdv_sessions where point_id = '{pid}' and status = 'aberto' limit 1), pdv_session_open('{pid}', 0)) as sid \\gset
select 'VENDA OK (desfeita): ' || left(pdv_sale_create(:'sid', jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', '{prid}', 'qty', 1{visit})),
  'payments', jsonb_build_array(jsonb_build_object('method', 'dinheiro', 'amount_cents', {price}, 'received_cents', {price})),
  'discount_cents', 0, 'customer_name', 'TESTE (desfeito)', 'customer_doc', null))::text, 200);
rollback;""", stop=False)
for l in out: print(' ', l)
if rc:
    print('  ERRO NA VENDA (é isto que a tela escondia):')
    for l in err.strip().splitlines()[-6:]: print('   ', l)
print('\nNada foi gravado (tudo desfeito). Me mande esta saída.')
