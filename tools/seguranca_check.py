#!/usr/bin/env python3
# =============================================================================
# Pente fino de SEGURANÇA do CRM (04/12/2026) — roda na VPS e SÓ LÊ. Não altera nada.
#
#   python3 seguranca_check.py            -> mostra o relatório e grava /root/seguranca-AAAAMMDD-HHMM.txt
#
# O que confere:
#   1. Login (GoTrue): cadastro público aberto?, captcha, 2FA, senha mínima, sessão, redirecionamentos permitidos
#   2. Usuários: quem tem acesso a cada organização, quem é administrador, contas sem organização, logins recentes
#   3. Banco: tabelas sem RLS, regras "liberado para todos", funções SECURITY DEFINER sem search_path,
#      o que o usuário anônimo (anon) consegue usar, buckets públicos
#   4. Servidor: portas abertas para a internet, firewall, SSH, fail2ban, cópias de segurança
# Nenhuma senha, chave ou token é mostrado: das configurações sai só o nome e o valor das que NÃO são segredo.
# =============================================================================
import datetime, json, os, re, subprocess, sys

OUT = []
def p(s=''):
    print(s); OUT.append(s)

def sh(cmd, timeout=30):
    try:
        r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
        return (r.stdout or '') + (r.stderr or '')
    except Exception as e:
        return f'(não deu para rodar: {e})'

def psql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-F', ' | '],
                       input='set role postgres;\n' + q, capture_output=True, text=True)
    if r.returncode != 0:
        p('    ERRO no banco: ' + r.stderr.strip()[-300:]); return []
    return [l for l in r.stdout.splitlines() if l.strip() and l.strip() not in ('SET', 'RESET')]

ALERTAS = []
def alerta(nivel, txt):
    ALERTAS.append((nivel, txt)); p(f'  >>> [{nivel}] {txt}')

# ------------------------------------------------------------------ 1. login (GoTrue)
p('=' * 78); p('1. LOGIN (Supabase Auth / GoTrue)'); p('=' * 78)
auth_ct = next((n for n in sh("docker ps --format '{{.Names}}'").split() if 'auth' in n), '')
env = {}
if auth_ct:
    raw = sh(f"docker inspect {auth_ct} --format '{{{{json .Config.Env}}}}'")
    try:
        for kv in json.loads(raw.strip()):
            k, _, v = kv.partition('='); env[k] = v
    except Exception:
        p('  (não consegui ler a configuração do container de login)')
p(f'  container: {auth_ct or "NÃO ENCONTRADO"}')
SEGREDO = re.compile(r'SECRET|PASSWORD$|PASS$|KEY|TOKEN|DSN|DATABASE_URL|SMTP_PASS|_PASS', re.I)
MOSTRAR = ['GOTRUE_DISABLE_SIGNUP', 'GOTRUE_MAILER_AUTOCONFIRM', 'GOTRUE_EXTERNAL_EMAIL_ENABLED', 'GOTRUE_EXTERNAL_PHONE_ENABLED',
           'GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED', 'GOTRUE_PASSWORD_MIN_LENGTH', 'GOTRUE_PASSWORD_REQUIRED_CHARACTERS',
           'GOTRUE_SECURITY_CAPTCHA_ENABLED', 'GOTRUE_SECURITY_CAPTCHA_PROVIDER', 'GOTRUE_MFA_TOTP_ENROLL_ENABLED', 'GOTRUE_MFA_TOTP_VERIFY_ENABLED',
           'GOTRUE_MFA_PHONE_ENROLL_ENABLED', 'GOTRUE_SESSIONS_INACTIVITY_TIMEOUT', 'GOTRUE_SESSIONS_TIMEBOX', 'GOTRUE_JWT_EXP',
           'GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED', 'GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION',
           'GOTRUE_SITE_URL', 'GOTRUE_URI_ALLOW_LIST', 'GOTRUE_MAILER_OTP_EXP']
for k in MOSTRAR:
    v = env.get(k)
    p(f'  {k} = {v if v is not None else "(não definido = padrão)"}')
for k in sorted(env):
    if k.startswith('GOTRUE_RATE_LIMIT') and not SEGREDO.search(k): p(f'  {k} = {env[k]}')
ext = sorted(k for k in env if re.match(r'GOTRUE_EXTERNAL_\w+_ENABLED', k) and env[k].lower() == 'true' and 'EMAIL' not in k)
if ext: p('  provedores externos ligados: ' + ', '.join(ext))

if not env:
    alerta('ALTO', 'Não consegui ler a configuração do login — me mande a saída de: docker ps --format "{{.Names}}"')
elif env.get('GOTRUE_DISABLE_SIGNUP', 'false').lower() != 'true':
    alerta('CRÍTICO', 'Cadastro público do login está ABERTO (GOTRUE_DISABLE_SIGNUP não é true). Qualquer pessoa com a chave pública do site '
                      'pode chamar /auth/v1/signup. Fechar (convites e cadastro por link continuam funcionando).')
if env and env.get('GOTRUE_SECURITY_CAPTCHA_ENABLED', 'false').lower() != 'true':
    alerta('ALTO', 'Login do CRM sem captcha (robô pode tentar senhas à vontade).')
if env.get('GOTRUE_MFA_TOTP_VERIFY_ENABLED', '').lower() == 'false':
    p('  (2FA por aplicativo desligado no servidor)')
try:
    if env and int(env.get('GOTRUE_PASSWORD_MIN_LENGTH', '6')) < 10: alerta('MÉDIO', f"Senha mínima de {env.get('GOTRUE_PASSWORD_MIN_LENGTH', '6')} caracteres (recomendado 10+ com letras e números).")
except ValueError:
    pass
if env.get('GOTRUE_MAILER_AUTOCONFIRM', 'false').lower() == 'true':
    alerta('ALTO', 'E-mail é confirmado sozinho (MAILER_AUTOCONFIRM=true).')
uri = env.get('GOTRUE_URI_ALLOW_LIST', '')
if '*' in re.sub(r'https://[a-z0-9.-]+\.amaipark\.com/\*\*', '', uri.replace('*.amaipark.com', '')): alerta('MÉDIO', f'Lista de redirecionamento com curinga amplo: {uri}')

# ------------------------------------------------------------------ 2. usuários
p(); p('=' * 78); p('2. USUÁRIOS E ACESSOS'); p('=' * 78)
p('  organizações:')
for l in psql("select o.name, o.status, (select count(*) from whatsapp_hub.app_users a where a.org_id = o.id and a.status = 'active') from whatsapp_hub.organizations o order by o.name;"):
    p('    ' + l + ' usuário(s) ativo(s)')
p('  super administradores:')
for l in psql("select u.email, coalesce(to_char(u.last_sign_in_at at time zone 'America/Rio_Branco','DD/MM/YY HH24:MI'),'nunca') from auth.users u where exists (select 1 from whatsapp_hub.app_users a where a.user_id = u.id and a.is_super_admin) order by 1;"):
    p('    ' + l)
p('  administradores por organização (perfil de acesso total):')
for l in psql("""select o.name, u.email, a.status from whatsapp_hub.app_users a join auth.users u on u.id = a.user_id join whatsapp_hub.organizations o on o.id = a.org_id
                 left join whatsapp_hub.access_roles r on r.id = a.access_role_id
                 where coalesce(r.is_admin, a.role::text = 'admin') order by o.name, u.email;"""):
    p('    ' + l)
cnt = psql("select count(*) from auth.users u where not exists (select 1 from whatsapp_hub.app_users a where a.user_id = u.id);")
p(f'  contas de login SEM organização nenhuma: {cnt[0] if cnt else "?"}')
for l in psql("select u.email, to_char(u.created_at at time zone 'America/Rio_Branco','DD/MM/YY'), coalesce(u.raw_user_meta_data->>'invited_by','-') from auth.users u where not exists (select 1 from whatsapp_hub.app_users a where a.user_id = u.id) order by u.created_at desc limit 20;"):
    p('    ' + l)
p('  contas criadas nos últimos 60 dias (confira se reconhece todas):')
for l in psql("""select u.email, to_char(u.created_at at time zone 'America/Rio_Branco','DD/MM/YY'),
                        case when u.invited_at is not null then 'convite' else coalesce(u.raw_user_meta_data->>'invited_by', 'SEM CONVITE') end,
                        coalesce(string_agg(o.name || ':' || a.status, ', '), 'sem org')
                   from auth.users u left join whatsapp_hub.app_users a on a.user_id = u.id left join whatsapp_hub.organizations o on o.id = a.org_id
                  where u.created_at > now() - interval '60 days' group by u.id order by u.created_at desc;"""):
    p('    ' + l)
p('  falhas de login nas últimas 24 h (por e-mail, top 10):')
for l in psql("""select coalesce(payload->'traits'->>'user_email', payload->>'actor_username', '?'), count(*)
                   from auth.audit_log_entries where created_at > now() - interval '24 hours'
                    and (payload->>'action') in ('login_failed','user_signedup','user_invited') group by 1 order by 2 desc limit 10;"""):
    p('    ' + l)
sig = psql("select count(*) from auth.audit_log_entries where payload->>'action' = 'user_signedup' and created_at > now() - interval '90 days';")
if sig and sig[0].isdigit() and int(sig[0]) > 0:
    alerta('ALTO', f'{sig[0]} cadastro(s) pelo /signup público nos últimos 90 dias — confira se foram você.')

# ------------------------------------------------------------------ 3. banco
p(); p('=' * 78); p('3. BANCO (RLS, funções, anônimo, storage)'); p('=' * 78)
SCH = "('whatsapp_hub','public','storage')"
norls = psql(f"""select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where c.relkind in ('r','p') and n.nspname in ('whatsapp_hub','public') and not c.relrowsecurity order by 1;""")
p(f'  tabelas SEM RLS ({len(norls)}):')
for l in norls: p('    ' + l)
exp = [l for l in norls if not l.startswith('ERRO') and l.split('.')[0] == 'whatsapp_hub']
if exp: alerta('ALTO', f'{len(exp)} tabela(s) do CRM sem RLS (lista acima) — usuário logado de QUALQUER organização lê/grava.')
aberta = psql(f"""select schemaname || '.' || tablename || ' [' || policyname || '] ' || cmd || ' para ' || array_to_string(roles, ',')
                   from pg_policies where schemaname in {SCH} and (coalesce(qual,'') in ('true','(true)') or coalesce(with_check,'') in ('true','(true)'))
                   order by 1;""")
p(f'  regras (policies) "liberado para todos" ({len(aberta)}):')
for l in aberta: p('    ' + l)
if [l for l in aberta if not l.startswith('ERRO') and ('anon' in l or 'public' in l.split(' para ')[-1])]:
    alerta('ALTO', 'Há regra "liberado para todos" valendo para anon/public (lista acima).')
anon_sch = psql("select has_schema_privilege('anon','whatsapp_hub','USAGE');")
p(f'  anônimo usa o schema whatsapp_hub? {anon_sch[0] if anon_sch else "?"}')
if anon_sch and anon_sch[0] == 't': alerta('ALTO', 'O usuário anônimo (sem login) enxerga o schema whatsapp_hub.')
anon_tab = psql("""select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where c.relkind in ('r','p','v','m') and n.nspname in ('whatsapp_hub','public')
                      and has_table_privilege('anon', c.oid, 'SELECT') and has_schema_privilege('anon', n.oid, 'USAGE') order by 1;""")
p(f'  tabelas/visões que o ANÔNIMO consegue ler ({len(anon_tab)}):')
for l in anon_tab[:40]: p('    ' + l)
anon_fn = psql("""select n.nspname || '.' || p.proname || case when p.prosecdef then ' (SECURITY DEFINER)' else '' end
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname in ('whatsapp_hub','public') and has_function_privilege('anon', p.oid, 'EXECUTE') and has_schema_privilege('anon', n.oid, 'USAGE')
                    and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1;""")
p(f'  funções que o ANÔNIMO consegue chamar ({len(anon_fn)}):')
for l in anon_fn[:60]: p('    ' + l)
if [l for l in anon_fn if 'SECURITY DEFINER' in l]:
    alerta('MÉDIO', 'Há função SECURITY DEFINER chamável sem login (lista acima) — conferir uma a uma.')
nosp = psql("""select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname in ('whatsapp_hub','public') and p.prosecdef
                  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')
                  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1;""")
p(f'  funções SECURITY DEFINER sem search_path fixo ({len(nosp)}):')
for l in nosp[:60]: p('    ' + l)
if [l for l in nosp if not l.startswith('ERRO')]: alerta('MÉDIO', f'{len(nosp)} função(ões) SECURITY DEFINER sem search_path (risco de sequestro de função).')
p('  buckets do storage (público? limite? tipos):')
for l in psql("select id, public, coalesce(file_size_limit::text,'sem limite'), coalesce(array_to_string(allowed_mime_types, ','), 'QUALQUER TIPO') from storage.buckets order by public desc, id;"):
    p('    ' + l)
    parts = [x.strip() for x in l.split('|')]
    if len(parts) >= 4 and parts[1] == 't' and parts[3] == 'QUALQUER TIPO':
        alerta('MÉDIO', f'Bucket PÚBLICO "{parts[0]}" aceita qualquer tipo de arquivo (html/svg com script).')
p('  extensões e versão do Postgres:')
for l in psql("select version();"): p('    ' + l[:120])
p('  conexões ao banco agora (por usuário/origem):')
for l in psql("select usename, coalesce(host(client_addr),'local'), count(*) from pg_stat_activity where usename is not null group by 1,2 order by 3 desc limit 12;"):
    p('    ' + l)

# ------------------------------------------------------------------ 4. servidor
p(); p('=' * 78); p('4. SERVIDOR (VPS)'); p('=' * 78)
p('  portas abertas para FORA (0.0.0.0 / [::]):')
ports = sh("ss -tlnpH 2>/dev/null | awk '{print $4, $6}'")
abertas = []
for l in ports.splitlines():
    addr = l.split(' ')[0]
    if addr.startswith(('0.0.0.0:', '*:', '[::]:')):
        abertas.append(l); p('    ' + l[:140])
for porta, nome in (('5432', 'Postgres'), ('6543', 'Pooler do banco'), ('8000', 'Kong (API sem o Caddy)'), ('8443', 'Kong HTTPS'), ('3000', 'Studio'), ('4000', 'Analytics/Logflare'), ('9999', 'GoTrue')):
    if any(re.search(rf':{porta}\b', a.split(' ')[0]) for a in abertas):
        alerta('CRÍTICO' if porta in ('5432', '6543', '3000') else 'ALTO', f'Porta {porta} ({nome}) aberta para a internet — deveria estar só em 127.0.0.1 ou fechada no firewall.')
p('  docker publicando portas:')
for l in sh("docker ps --format '{{.Names}} -> {{.Ports}}'").splitlines():
    if '0.0.0.0' in l or ':::' in l: p('    ' + l[:160])
p('  firewall (ufw):')
fw = sh('ufw status 2>/dev/null || echo "ufw não instalado"')
for l in fw.splitlines()[:25]: p('    ' + l)
if 'inactive' in fw or 'não instalado' in fw: alerta('ALTO', 'Firewall (ufw) desligado. Atenção: o Docker passa por cima do ufw nas portas publicadas — conferir as portas acima.')
p('  SSH:')
sshd = sh("sshd -T 2>/dev/null | grep -Ei '^(permitrootlogin|passwordauthentication|pubkeyauthentication|maxauthtries|port) '")
for l in sshd.splitlines(): p('    ' + l)
if re.search(r'passwordauthentication yes', sshd, re.I): alerta('ALTO', 'SSH aceita SENHA (o ideal é só chave). Antes de desligar, confirme que a sua chave funciona.')
if re.search(r'permitrootlogin yes', sshd, re.I): alerta('MÉDIO', 'SSH aceita root com senha (PermitRootLogin yes). Recomendado: prohibit-password.')
f2b = sh('systemctl is-active fail2ban 2>/dev/null').strip()
p(f'  fail2ban: {f2b or "não instalado"}')
if f2b != 'active': alerta('MÉDIO', 'fail2ban não está ativo (bloqueio de quem erra a senha do SSH muitas vezes).')
upd = sh("systemctl is-enabled unattended-upgrades 2>/dev/null").strip()
p(f'  atualizações automáticas de segurança: {upd or "não instalado"}')
p('  atualizações pendentes:')
p('    ' + (sh("apt list --upgradable 2>/dev/null | grep -c security") or '?').strip() + ' de segurança')
p('  cópias de segurança do banco (/opt/backups):')
bk = sh("ls -lt --time-style=+%d/%m/%Y_%H:%M /opt/backups/amai-crm 2>/dev/null | head -6")
for l in bk.splitlines(): p('    ' + l)
cron_bk = sh("crontab -l 2>/dev/null | grep -i -E 'backup|pg_dump' | head -3")
p('  backup automático no cron: ' + (cron_bk.strip() or 'NENHUM'))
if not cron_bk.strip(): alerta('ALTO', 'Sem backup automático diário do banco (só as cópias feitas pelos scripts de atualização). E nada fora da VPS.')
p('  disco:')
for l in sh("df -h / /opt 2>/dev/null | sort -u").splitlines(): p('    ' + l)

# ------------------------------------------------------------------ resumo
p(); p('=' * 78); p('RESUMO DOS ALERTAS'); p('=' * 78)
ordem = {'CRÍTICO': 0, 'ALTO': 1, 'MÉDIO': 2}
for n, t in sorted(ALERTAS, key=lambda x: ordem.get(x[0], 9)): p(f'  [{n}] {t}')
if not ALERTAS: p('  Nenhum alerta automático. Me mande o relatório mesmo assim para eu conferir as listas.')
arq = f"/root/seguranca-{datetime.datetime.now().strftime('%Y%m%d-%H%M')}.txt"
try:
    with open(arq, 'w', encoding='utf-8') as f: f.write('\n'.join(OUT) + '\n')
    os.chmod(arq, 0o600)
    p(f'\nRelatório salvo em {arq} (só o root lê). Nada foi alterado. Me mande este relatório.')
except Exception as e:
    p(f'\n(não consegui salvar o arquivo: {e})')
