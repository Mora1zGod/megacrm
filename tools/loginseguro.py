#!/usr/bin/env python3
# =============================================================================
# Login seguro (04/12/2026) — liga no servidor de login (Auth/GoTrue) do CRM:
#   * captcha OBRIGATÓRIO (Cloudflare Turnstile, o mesmo widget "AMAI site" que já tem crm.amaipark.com) em: login, esqueci a senha
#   * senha nova com pelo menos 8 caracteres, com letras e números
#
#   python3 loginseguro.py            -> SIMULA (confere tudo; nada muda)
#   python3 loginseguro.py --aplicar  -> muda, reinicia SÓ o serviço de login e confere. Deu errado = volta sozinho.
#
# Precisa ANTES: tudo43 aplicado (função staff-mfa) e o CRM novo no ar (v d35c0e3 ou depois — a tela de login manda o captcha).
# O segredo do Turnstile vem da própria configuração do CRM (credencial cifrada), pela função staff-mfa com a chave de serviço;
# ele vai para o .env da pasta do Supabase (só o root lê) e nunca é mostrado na tela.
# Senhas que já existem continuam valendo; a regra vale para senha nova/trocada.
# =============================================================================
import json, os, re, shutil, subprocess, sys, time

APLICAR = '--aplicar' in sys.argv
API = 'https://api-crm.amaipark.com'
CRM = 'https://crm.amaipark.com'
REQ_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789'
WANT = {
    'GOTRUE_SECURITY_CAPTCHA_ENABLED': 'true',
    'GOTRUE_SECURITY_CAPTCHA_PROVIDER': 'turnstile',
    'GOTRUE_SECURITY_CAPTCHA_SECRET': '${CRM_CAPTCHA_SECRET}',
    'GOTRUE_PASSWORD_MIN_LENGTH': '8',
    'GOTRUE_PASSWORD_REQUIRED_CHARACTERS': REQ_CHARS,
}

def sh(cmd, check=False):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    if check and r.returncode != 0: raise SystemExit(f'Erro rodando: {cmd.split(" ")[0]} …\n{r.stderr.strip()[-600:]}')
    return r.stdout.strip()

ct = next((n for n in sh("docker ps --format '{{.Names}}'").split() if re.search(r'auth', n)), '')
if not ct: sys.exit('Não achei o container do login (auth). Nada foi feito.')
lab = json.loads(sh(f"docker inspect {ct} --format '{{{{json .Config.Labels}}}}'") or '{}')
proj, svc = lab.get('com.docker.compose.project', ''), lab.get('com.docker.compose.service', '')
wd = lab.get('com.docker.compose.project.working_dir', '/opt/amai-crm-supabase')
files = [f for f in lab.get('com.docker.compose.project.config_files', '').split(',') if f]
envf = os.path.join(wd, '.env')
if not (proj and svc and files and os.path.exists(envf)): sys.exit('Não consegui descobrir o docker compose do login. Nada foi feito.')

def env_atual():
    out = {}
    for kv in json.loads(sh(f"docker inspect {ct} --format '{{{{json .Config.Env}}}}'") or '[]'):
        k, _, v = kv.partition('='); out[k] = v
    return out

print('MODO:', 'APLICAR' if APLICAR else 'SIMULACAO (nada muda)')
e0 = env_atual()
print('Agora:')
for k in WANT:
    v = e0.get(k)
    print(f'  {k} = {"(definido)" if k.endswith("SECRET") and v else (v if v is not None else "(não definido)")}')

# 1) o CRM no ar já manda o captcha?
html = sh(f"curl -s -m 20 -A 'Mozilla/5.0 loginseguro' {CRM}/")
js = re.findall(r'/assets/[A-Za-z0-9_.-]+\.js', html)
front_ok = False
for f in js[:6]:
    body = sh(f"curl -s -m 30 -A 'Mozilla/5.0 loginseguro' {CRM}{f}")
    if 'captcha_site_key' in body or 'staff-mfa' in body: front_ok = True; break
if not front_ok:
    # a tela de login pode estar num arquivo separado: procura nos que o index carrega
    for f in js[:1]:
        idx = sh(f"curl -s -m 30 -A 'Mozilla/5.0 loginseguro' {CRM}{f}")
        for chunk in re.findall(r'assets/(LoginPage[-A-Za-z0-9_]*\.js)', idx)[:2]:
            if 'captcha' in sh(f"curl -s -m 30 -A 'Mozilla/5.0 loginseguro' {CRM}/assets/{chunk}"): front_ok = True
print('CRM no ar já manda o captcha no login:', 'SIM' if front_ok else 'NÃO')
if not front_ok: sys.exit('\nO CRM novo (v d35c0e3) ainda não está no ar. Faça o git push do catracas32, espere a Vercel publicar e rode de novo.\n'
                          'Ligar o captcha antes disso trancaria o login de todo mundo. Nada foi feito.')

# 2) segredo do Turnstile pela staff-mfa (chave de serviço do .env)
srv = ''
for line in open(envf, encoding='utf-8'):
    m = re.match(r'\s*(SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY)\s*=\s*"?([^"\s]+)', line)
    if m: srv = m.group(2)
if not srv: sys.exit('Não achei a SERVICE_ROLE_KEY no .env. Nada foi feito.')
res = subprocess.run(['curl', '-s', '-m', '30', '-A', 'Mozilla/5.0 loginseguro', '-X', 'POST', f'{API}/functions/v1/staff-mfa',
                      '-H', f'Authorization: Bearer {srv}', '-H', f'apikey: {srv}', '-H', 'Content-Type: application/json',
                      '-d', '{"action":"captcha_secret"}'], capture_output=True, text=True)
try: d = json.loads(res.stdout)
except Exception: sys.exit('A função staff-mfa não respondeu (o tudo43 já foi aplicado?). Nada foi feito.\n' + res.stdout[:300])
if not d.get('ok') or not d.get('secret'): sys.exit('Não consegui o segredo do captcha: ' + str(d.get('error'))[:200] + '. Nada foi feito.')
secret = d['secret']
print('Segredo do captcha: encontrado (não será mostrado).')

if all(e0.get(k) == (secret if k.endswith('SECRET') else v) for k, v in WANT.items()):
    sys.exit('\nJá está tudo ligado. Nada a fazer.')
if not APLICAR: sys.exit('\nTudo certo. Rode de novo com --aplicar para ligar.')

stamp = time.strftime('%Y%m%d_%H%M%S')
for f in [envf] + files: shutil.copy2(f, f'{f}.antes-loginseguro-{stamp}')
print(f'Cópias: .env e docker-compose com sufixo .antes-loginseguro-{stamp}')

def volta(motivo):
    for f in [envf] + files:
        b = f'{f}.antes-loginseguro-{stamp}'
        if os.path.exists(b): shutil.copy2(b, f)
    try: recria()
    except SystemExit: pass
    sys.exit(f'\nDEU ERRO ({motivo}): voltei os arquivos como estavam e reiniciei o login. Me mande esta saída.')

def recria():
    fargs = ' '.join(f'-f {f}' for f in files)
    sh(f'cd {wd} && docker compose -p {proj} {fargs} --env-file {envf} up -d --no-deps --force-recreate {svc}', check=True)
    time.sleep(8)

# .env: o segredo
txt = open(envf, encoding='utf-8').read()
txt = re.sub(r'^CRM_CAPTCHA_SECRET=.*\n?', '', txt, flags=re.M).rstrip('\n') + f'\nCRM_CAPTCHA_SECRET={secret}\n'
open(envf, 'w', encoding='utf-8').write(txt); os.chmod(envf, 0o600)

# compose: as variáveis no serviço do login (logo depois do GOTRUE_DISABLE_SIGNUP)
alterou = False
for f in files:
    t = open(f, encoding='utf-8').read()
    m = re.search(r'^(\s*)GOTRUE_DISABLE_SIGNUP\s*:.*$', t, re.M)
    if not m: continue
    ind = m.group(1)
    for k in WANT: t = re.sub(rf'^\s*{k}\s*:.*\n', '', t, flags=re.M)
    m = re.search(r'^(\s*)GOTRUE_DISABLE_SIGNUP\s*:.*$', t, re.M)
    add = ''.join(f'{ind}{k}: "{v}"\n' for k, v in WANT.items())
    t = t[:m.end() + 1] + add + t[m.end() + 1:]
    open(f, 'w', encoding='utf-8').write(t); alterou = True
if not alterou: volta('não achei a linha GOTRUE_DISABLE_SIGNUP no docker-compose')

try: recria()
except SystemExit as ex: volta(str(ex)[:300])
if sh(f"docker inspect {ct} --format '{{{{.State.Running}}}} {{{{.State.Restarting}}}}'") != 'true false': volta('o login não ficou de pé')
e1 = env_atual()
ok = all(e1.get(k) == (secret if k.endswith('SECRET') else v) for k, v in WANT.items())
print('Depois:')
for k in WANT:
    v = e1.get(k)
    print(f'  {k} = {"(definido)" if k.endswith("SECRET") and v else v}')
if not ok: volta('o login não pegou a configuração')
print('\nPRONTO: captcha obrigatório no login e senha nova com 8+ letras e números. Entre de novo no CRM para testar e me mande esta saída.')
