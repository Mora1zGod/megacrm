#!/usr/bin/env python3
# =============================================================================
# Usuários dos TOTENS de autoatendimento (03/12/2026) — roda na VPS do CRM.
#
#   python3 totem_usuarios.py                      -> SIMULA (mostra o que vai criar; nada muda)
#   python3 totem_usuarios.py --aplicar            -> cria totem01@amaipark.com
#   python3 totem_usuarios.py --de 1 --ate 28 --aplicar   -> cria totem01 ... totem28
#   opções: --prefixo totem  --dominio amaipark.com  --org <uuid da organização>
#
# A SENHA é pedida na tela (não aparece enquanto digita) e vale para todos os criados nesta rodada. Ela nunca fica em arquivo,
# log ou banco em texto (o Auth guarda só o hash). Usuário que já existe NÃO tem a senha trocada: só recebe o perfil "Totem".
# Cada usuário nasce com o perfil "Totem" (pdv.sell + pdv.kiosk): ao entrar no CRM vai direto para /totem.
# Precisa da migração 20261203820000_perfil_totem.sql (perfil Totem) aplicada antes.
# =============================================================================
import getpass, json, os, re, subprocess, sys, urllib.request, urllib.error

ENV = '/opt/amai-crm-supabase/.env'
API = 'https://api-crm.amaipark.com'

def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv): return sys.argv[i + 1]
    return default

APLICAR = '--aplicar' in sys.argv
DE, ATE = int(arg('--de', '1')), int(arg('--ate', arg('--de', '1')))
PREFIXO, DOMINIO, ORG = arg('--prefixo', 'totem'), arg('--dominio', 'amaipark.com'), arg('--org')
if not (1 <= DE <= ATE <= 99): sys.exit('Use --de e --ate entre 1 e 99 (ex.: --de 1 --ate 28).')
if not re.fullmatch(r'[a-z0-9._-]{2,30}', PREFIXO) or not re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,}', DOMINIO): sys.exit('Prefixo ou domínio inválido.')

def psql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-At'],
                       input='set role postgres;\n' + q, capture_output=True, text=True)
    if r.returncode != 0: sys.exit('Erro no banco: ' + r.stderr.strip()[-800:])
    return [l for l in r.stdout.splitlines() if l.strip() and l.strip() not in ('SET', 'RESET')]

def lit(s): return "'" + str(s).replace("'", "''") + "'"

# organização com o perfil Totem
orgs = [l.split('|') for l in psql("select o.id, o.name, r.id from whatsapp_hub.organizations o join whatsapp_hub.access_roles r on r.org_id = o.id and r.name = 'Totem' and r.is_system where o.status = 'active' order by o.name;")]
if not orgs: sys.exit('Não achei o perfil "Totem". Rode antes o tudo42 (migração do perfil Totem). Nada foi feito.')
if ORG: orgs = [o for o in orgs if o[0] == ORG]
if len(orgs) != 1:
    for o in orgs: print(f'  {o[0]}  {o[1]}')
    sys.exit('Mais de uma organização com o perfil Totem: rode de novo com --org <id> (lista acima). Nada foi feito.' if orgs else 'Organização não encontrada.')
org_id, org_name, role_id = orgs[0]

emails = [f'{PREFIXO}{n:02d}@{DOMINIO}' for n in range(DE, ATE + 1)]
exist = {l.split('|')[0]: l.split('|')[1] for l in psql('select lower(email), id from auth.users where lower(email) in (' + ','.join(lit(e) for e in emails) + ');')}
print('MODO:', 'APLICAR' if APLICAR else 'SIMULACAO (nada muda)')
print(f'Organização: {org_name}  ·  perfil Totem: {role_id}')
for e in emails: print(f'  {e}: ' + ('já existe -> só garante o perfil Totem (senha NÃO muda)' if e in exist else 'novo -> será criado'))
if not APLICAR: sys.exit('\nTudo certo. Rode de novo com --aplicar para criar.')

novos = [e for e in emails if e not in exist]
senha = ''
if novos:
    senha = getpass.getpass(f'Senha para os {len(novos)} usuário(s) novo(s) (não aparece ao digitar): ')
    if len(senha) < 6: sys.exit('Senha curta demais (mínimo 6). Nada foi feito.')
    if getpass.getpass('Repita a senha: ') != senha: sys.exit('As senhas não são iguais. Nada foi feito.')

key = ''
for line in open(ENV, encoding='utf-8'):
    m = re.match(r'\s*(SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY)\s*=\s*"?([^"\s]+)', line)
    if m: key = m.group(2)
if not key: sys.exit(f'Não achei a SERVICE_ROLE_KEY em {ENV}. Nada foi feito.')

def criar(email, n):
    # 04/12/2026: o convite tem de estar registrado no banco antes (handle_new_user recusa conta sem ele)
    psql(f"select whatsapp_hub.auth_invite_register({lit(email)}, {lit(org_id)}, 'operator', 'totem_usuarios.py');")
    body = json.dumps({'email': email, 'password': senha, 'email_confirm': True,
                       'user_metadata': {'invited_org_id': org_id, 'invited_role': 'operator', 'invited_by': 'totem_usuarios.py', 'full_name': f'Totem {n:02d}'}}).encode()
    req = urllib.request.Request(f'{API}/auth/v1/admin/users', data=body, method='POST',
                                 headers={'apikey': key, 'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r: return json.loads(r.read().decode())['id']
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'Auth recusou ({e.code}): {e.read().decode()[:300]}')

ok = 0
for n in range(DE, ATE + 1):
    e = f'{PREFIXO}{n:02d}@{DOMINIO}'
    try:
        uid = exist.get(e) or criar(e, n)
        # perfil Totem na org (o trigger do convite já criou a linha em app_users; se não existir, cria)
        psql(f"""insert into whatsapp_hub.app_users (user_id, org_id, role, accepted_at) values ({lit(uid)}, {lit(org_id)}, 'operator', now())
                   on conflict (user_id, org_id) do nothing;
                 update whatsapp_hub.app_users set access_role_id = {lit(role_id)}, job_title = 'Totem', display_name = {lit(f'Totem {n:02d}')},
                        must_change_password = false, status = 'active'
                  where user_id = {lit(uid)} and org_id = {lit(org_id)};""")
        print(f'  OK  {e}' + ('' if e in exist else '  (criado)'))
        ok += 1
    except Exception as ex:  # um com erro não para os outros
        print(f'  ERRO {e}: {ex}')
senha = ''
print(f'\nPronto: {ok} de {ATE - DE + 1}. Entre no CRM com o e-mail do totem e a senha que você digitou: ele abre direto o /totem.')
