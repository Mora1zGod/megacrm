#!/usr/bin/env python3
# =============================================================================
# EMERGÊNCIA (04/12/2026) — fecha o cadastro público do login do CRM. Roda na VPS.
#
#   python3 fecharcadastro.py            -> SIMULA: mostra a configuração atual, o que vai mudar e as contas suspeitas
#   python3 fecharcadastro.py --aplicar  -> muda, reinicia SÓ o serviço de login e confere
#
# Problema: o Auth estava com o cadastro público ABERTO (DISABLE_SIGNUP=false) e com cadastro por TELEFONE confirmado sozinho
# (phone_autoconfirm=true). Como a regra do banco (handle_new_user) aceita a organização/perfil que vem no cadastro, alguém de fora
# conseguiria criar uma conta já dentro de uma organização.
# Depois disto: /auth/v1/signup recusa (e-mail e telefone). Convite, cadastro por link (/cadastro/...), usuários dos totens e
# troca de senha CONTINUAM funcionando (usam a chave de administrador do servidor, não o cadastro público).
# Faz cópia do .env e do docker-compose antes. Não apaga nem bloqueia nenhuma conta: só LISTA as suspeitas para você conferir.
# =============================================================================
import json, os, re, shutil, subprocess, sys, time, urllib.request

APLICAR = '--aplicar' in sys.argv
QUER = {'GOTRUE_DISABLE_SIGNUP': 'true', 'GOTRUE_EXTERNAL_PHONE_ENABLED': 'false', 'GOTRUE_SMS_AUTOCONFIRM': 'false'}
ENV_KEYS = {'GOTRUE_DISABLE_SIGNUP': 'DISABLE_SIGNUP', 'GOTRUE_EXTERNAL_PHONE_ENABLED': 'ENABLE_PHONE_SIGNUP', 'GOTRUE_SMS_AUTOCONFIRM': 'ENABLE_PHONE_AUTOCONFIRM'}

def sh(cmd, check=False):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    if check and r.returncode != 0: sys.exit(f'Erro rodando: {cmd}\n{r.stderr.strip()[-600:]}\nNada mais foi feito.')
    return r.stdout.strip()

def psql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-F', ' | '],
                       input='set role postgres;\n' + q, capture_output=True, text=True)
    if r.returncode != 0: return ['(erro no banco: ' + r.stderr.strip()[-300:] + ')']
    return [l for l in r.stdout.splitlines() if l.strip() and l.strip() not in ('SET', 'RESET')]

ct = next((n for n in sh("docker ps --format '{{.Names}}'").split() if re.search(r'auth', n)), '')
if not ct: sys.exit('Não achei o container do login (auth). Me mande a saída de: docker ps --format "{{.Names}}". Nada foi feito.')
lab = json.loads(sh(f"docker inspect {ct} --format '{{{{json .Config.Labels}}}}'", check=True) or '{}')
proj, svc = lab.get('com.docker.compose.project', ''), lab.get('com.docker.compose.service', '')
wd = lab.get('com.docker.compose.project.working_dir', '/opt/amai-crm-supabase')
files = [f for f in lab.get('com.docker.compose.project.config_files', '').split(',') if f]
if not (proj and svc and files): sys.exit('Não consegui descobrir o docker compose do login. Nada foi feito.')

def env_atual():
    out = {}
    for kv in json.loads(sh(f"docker inspect {ct} --format '{{{{json .Config.Env}}}}'") or '[]'):
        k, _, v = kv.partition('='); out[k] = v
    return out

def mostra(e, titulo):
    print(titulo)
    for k in QUER: print(f'  {k} = {e.get(k, "(não definido)")}   (quer: {QUER[k]})')

e0 = env_atual()
print('MODO:', 'APLICAR' if APLICAR else 'SIMULACAO (nada muda)')
print(f'Login: container {ct} · serviço "{svc}" · projeto "{proj}" · pasta {wd}')
mostra(e0, 'Configuração AGORA:')

print('\nContas para conferir (criadas sem convite registrado, ou por telefone):')
sus = psql("""select coalesce(u.email, '(sem e-mail)'), coalesce(u.phone, '-'), to_char(u.created_at at time zone 'America/Rio_Branco', 'DD/MM/YY HH24:MI'),
                     coalesce(string_agg(o.name || ':' || a.role || ':' || a.status, ', '), 'sem organização')
                from auth.users u left join whatsapp_hub.app_users a on a.user_id = u.id left join whatsapp_hub.organizations o on o.id = a.org_id
               where (u.invited_at is null and coalesce(u.raw_user_meta_data->>'invited_by', '') = '' and coalesce(u.raw_user_meta_data->>'invited_org_id', '') <> '')
                  or coalesce(u.phone, '') <> '' or u.email is null
               group by u.id order by u.created_at;""")
for l in sus or ['  nenhuma']: print('  ' + l)
cad = psql("""select coalesce(payload->'traits'->>'user_email', payload->'traits'->>'user_phone', payload->>'actor_username', '?'),
                     to_char(created_at at time zone 'America/Rio_Branco', 'DD/MM/YY HH24:MI'), coalesce(ip_address, '')
                from auth.audit_log_entries where payload->>'action' = 'user_signedup' order by created_at desc limit 30;""")
print('Cadastros feitos pelo /signup público (registro do login, últimos 30):')
for l in cad or ['  nenhum']: print('  ' + l)
print('  (o cadastro por link /cadastro/... e os totens também aparecem aqui; o que importa é e-mail/telefone que você NÃO reconhece)')

if all(e0.get(k, '').lower() == v for k, v in QUER.items()):
    sys.exit('\nJá está fechado. Nada a fazer.')
if not APLICAR: sys.exit('\nRode de novo com --aplicar para fechar o cadastro público.')

os.chdir(wd)
if not os.path.exists(os.path.join(wd, '.env')): sys.exit(f'Não achei {wd}/.env. Nada foi feito.')
stamp = time.strftime('%Y%m%d_%H%M%S')
envf = os.path.join(wd, '.env')
for f in [envf] + files:
    if os.path.exists(f): shutil.copy2(f, f'{f}.antes-fecharcadastro-{stamp}')
print(f'\nCópias: .env e docker-compose com sufixo .antes-fecharcadastro-{stamp}')

# 1) variáveis do .env (padrão do Supabase self-hosted: GOTRUE_DISABLE_SIGNUP: ${DISABLE_SIGNUP} …)
txt = open(envf, encoding='utf-8').read() if os.path.exists(envf) else ''
for gk, ek in ENV_KEYS.items():
    if re.search(rf'^{ek}=', txt, re.M): txt = re.sub(rf'^{ek}=.*$', f'{ek}={QUER[gk]}', txt, flags=re.M)
    else: txt += f'\n{ek}={QUER[gk]}\n'
open(envf, 'w', encoding='utf-8').write(txt)

def recria():
    fargs = ' '.join(f'-f {f}' for f in files)
    sh(f'docker compose -p {proj} {fargs} --env-file {envf} up -d --no-deps --force-recreate {svc}', check=True)
    time.sleep(8)

def rodando():
    return sh(f"docker inspect {ct} --format '{{{{.State.Running}}}} {{{{.State.Restarting}}}}'") == 'true false'

def volta(motivo):
    for f in [envf] + files:
        b = f'{f}.antes-fecharcadastro-{stamp}'
        if os.path.exists(b): shutil.copy2(b, f)
    try: recria()
    except SystemExit: pass
    sys.exit(f'\nDEU ERRO ({motivo}): voltei os arquivos como estavam e reiniciei o login. Me mande esta saída.')

try: recria()
except SystemExit as ex: volta(str(ex)[:300])
if not rodando(): volta('o login não ficou de pé')
e1 = env_atual()
if not all(e1.get(k, '').lower() == v for k, v in QUER.items()):
    # 2) o compose tem o valor fixo no próprio arquivo: troca lá também
    for f in files:
        t = open(f, encoding='utf-8').read(); t0 = t
        for gk in QUER:
            t = re.sub(rf'^(\s*{gk}\s*:\s*).*$', rf'\g<1>"{QUER[gk]}"', t, flags=re.M)
        if t != t0: open(f, 'w', encoding='utf-8').write(t)
    try: recria()
    except SystemExit as ex: volta(str(ex)[:300])
    if not rodando(): volta('o login não ficou de pé')
    e1 = env_atual()
mostra(e1, '\nConfiguração DEPOIS:')

# confere de fora, como a internet vê
ok_fora = '?'
try:
    anon = next((l.split('=', 1)[1].strip().strip('"') for l in open(envf, encoding='utf-8') if re.match(r'\s*ANON_KEY\s*=', l)), '')
    if anon:
        req = urllib.request.Request('https://api-crm.amaipark.com/auth/v1/settings', headers={'apikey': anon})
        d = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
        ok_fora = f"disable_signup={d.get('disable_signup')} · phone={d.get('external', {}).get('phone')} · phone_autoconfirm={d.get('phone_autoconfirm')}"
except Exception as ex:
    ok_fora = f'não deu para conferir de fora ({ex})'
print('Visto de fora (api-crm.amaipark.com):', ok_fora)
if all(e1.get(k, '').lower() == v for k, v in QUER.items()):
    print('\nPRONTO: cadastro público FECHADO. Convites, cadastro por link e totens continuam. Me mande esta saída (inclusive a lista de contas).')
else:
    print('\nATENÇÃO: o login não pegou a configuração nova. Me mande esta saída. (As cópias estão na pasta, nada foi apagado.)')
