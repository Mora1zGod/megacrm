#!/usr/bin/env python3
# =============================================================================
# O que o PORTAL mostra para um sócio (04/12/2026) — SÓ LÊ, não muda nada.
#   python3 portal_socio.py 929          (nº do passaporte)
# Mostra: plano/família, situação do aditivo no CRM, aditivos do Infinity, aceites, o que o portal decide (documentos e pop-up do
# aditivo), últimas trocas no histórico, últimas entradas no portal (pela equipe = "modo equipe": o pop-up NÃO aparece nesse modo)
# e se a função portal-associado da VPS é a mesma do repositório.
# =============================================================================
import hashlib, subprocess, sys
if len(sys.argv) < 2: sys.exit('Use: python3 portal_socio.py <nº do passaporte>')
tit = ''.join(ch for ch in sys.argv[1] if ch.isalnum())[:20]
REPO_PORTAL = 'c8ece7c504cf87de07c18bef57c881b5d6b2f3920a1fe6c9de504a5972f7c8d9'
def psql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-F', ' | ', '-q', '-v', 'ON_ERROR_STOP=1'],
                       input='set role postgres;\nset search_path to whatsapp_hub;\n' + q, capture_output=True, text=True)
    if r.returncode: sys.exit('Erro no banco: ' + r.stderr[-400:])
    return [l for l in r.stdout.splitlines() if l.strip() and l.strip() != 'SET']

rows = psql(f"""select m.id, m.titulo, m.holder_name, coalesce(p.name, '(sem plano)'), coalesce(p.family, '-'), coalesce(p.commercial_status, '-'),
  m.contract_status, m.addendum_status, coalesce(m.plan_id::text, '')
  from soc_members m left join soc_plans p on p.id = m.plan_id where m.titulo = '{tit}' order by m.created_at;""")
if not rows: sys.exit(f'Nenhum sócio com o nº {tit}.')
for row in rows:
    mid, t, name, plan, fam, pstat, cst, ast, pid = [x.strip() for x in row.split(' | ')]
    print(f'=== Nº {t} · {name}')
    print(f'  Plano: {plan} (família {fam}, {pstat}) · contrato no CRM: {cst} · aditivo no CRM: {ast}')
    ads = psql(f"""select a.id, a.title, coalesce(a.version_label, ''), a.status, p.name, p.family from soc_addenda a join soc_plans p on p.id = a.plan_id
      where a.org_id = (select org_id from soc_members where id = '{mid}') order by a.created_at;""")
    print('  Aditivos cadastrados:' if ads else '  Aditivos cadastrados: nenhum')
    for a in ads: print('    ·', a)
    acc = psql(f"""select a.title, x.method, x.accepted_at, coalesce(x.revoked_at::text, 'ativo') from soc_addendum_acceptances x join soc_addenda a on a.id = x.addendum_id
      where x.member_id = '{mid}' order by x.accepted_at;""")
    print('  Aceites do sócio:' if acc else '  Aceites do sócio: nenhum')
    for a in acc: print('    ·', a)
    # mesma regra do portal-associado (infinityAddendum + docs)
    if fam == 'infinity':
        pend = psql(f"""with ad as (select a.id from soc_addenda a join soc_plans p on p.id = a.plan_id
                 where a.org_id = (select org_id from soc_members where id = '{mid}') and a.status <> 'revogado' and p.family = 'infinity' order by a.created_at limit 1)
          select case when not exists (select 1 from ad) then 'sem aditivo do Infinity cadastrado (pop-up não aparece)'
                      when exists (select 1 from soc_addendum_acceptances x, ad where x.member_id = '{mid}' and x.addendum_id = ad.id and x.revoked_at is null)
                      then 'já aceito (pop-up não aparece mais)' else 'PENDENTE (pop-up aparece ao entrar — menos no modo equipe)' end;""")[0]
        print('  Portal → Documentos: Regimento + Política (sem contrato — o do Infinity é físico)')
        print('  Portal → Aditivo:', pend)
    elif fam == 'prime':
        print('  Portal → Documentos: Contrato (preenchido) + Regimento + Política · sem aditivo')
    else:
        print(f'  Portal → Documentos: Regimento + Política · sem aditivo (família {fam})')
    ev = psql(f"""select to_char(at at time zone 'America/Rio_Branco', 'DD/MM HH24:MI'), kind, left(meta::text, 140) from soc_events
      where member_id = '{mid}' order by at desc limit 6;""")
    print('  Histórico (últimos):')
    for e in ev: print('    ·', e)
    ses = psql(f"""select to_char(created_at at time zone 'America/Rio_Branco', 'DD/MM HH24:MI'), case when staff_user_id is null then 'o próprio sócio' else 'EQUIPE (modo equipe)' end
      from portal_sessions where member_id = '{mid}' order by created_at desc limit 5;""") if psql("select to_regclass('whatsapp_hub.portal_sessions') is not null and exists (select 1 from information_schema.columns where table_schema = 'whatsapp_hub' and table_name = 'portal_sessions' and column_name = 'staff_user_id');")[0] == 't' else []
    if ses:
        print('  Entradas no portal (últimas):')
        for s in ses: print('    ·', s)
try:
    h = hashlib.sha256(open('/opt/amai-crm-supabase/volumes/functions/portal-associado/index.ts', 'rb').read()).hexdigest()
    print('\nFunção portal-associado na VPS:', 'igual ao repositório' if h == REPO_PORTAL else f'DIFERENTE do repositório ({h[:12]})')
except Exception as ex:
    print('\nFunção portal-associado: não consegui ler (', ex, ')')
print('\nMe mande esta saída.')
