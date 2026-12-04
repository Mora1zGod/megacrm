#!/usr/bin/env python3
# =============================================================================
# Conferência da LOJA antes de abrir as vendas (04/12/2026) — SÓ LÊ, não muda nada e não cria pedido.
#   python3 lojacheck.py
# Confere: chaves do site (vendas/Pix/cartão), credenciais do ASAAS/Getnet/captcha (só se existem — nunca mostra valor),
# vitrine (planos e preços que o site mostra), captcha EXIGIDO no checkout (pedido sem captcha tem de ser recusado),
# limite por IP sem dar para enganar com cabeçalho falso, avisos de pagamento falsos recusados (ASAAS/Getnet),
# visitante sem login não lê pedidos, cabeçalhos de segurança da loja e login com código da equipe.
# =============================================================================
import json, re, secrets, subprocess, sys
API = 'https://api-crm.amaipark.com'
OK, BAD, WARN = '  OK   ', '  RISCO', '  ATENÇÃO'
res = {'ok': 0, 'bad': 0, 'warn': 0}
def mark(kind, txt):
    res[kind] += 1; print({'ok': OK, 'bad': BAD, 'warn': WARN}[kind], txt)

def psql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-F', '\t', '-q', '-v', 'ON_ERROR_STOP=1'],
                       input='set role postgres;\n' + q, capture_output=True, text=True)
    if r.returncode: sys.exit('Erro no banco: ' + r.stderr[-300:])
    return [l.split('\t') for l in r.stdout.splitlines() if l.strip() and l.strip() not in ('SET',)]
def curl(args, data=None):
    cmd = ['curl', '-s', '-m', '25', '-A', 'Mozilla/5.0 lojacheck'] + args
    if data is not None: cmd += ['-H', 'Content-Type: application/json', '--data-binary', '@-']
    r = subprocess.run(cmd, input=json.dumps(data) if data is not None else None, capture_output=True, text=True)
    return r.stdout
def post(fn, data, headers=(), query=''):
    out = curl(['-w', '\n%{http_code}', '-X', 'POST', f'{API}/functions/v1/{fn}{query}', *sum([['-H', h] for h in headers], [])], data)
    body, _, code = out.rpartition('\n')
    try: j = json.loads(body)
    except Exception: j = {}
    return int(code or 0), j

anon = ''
for line in open('/opt/amai-crm-supabase/.env', encoding='utf-8'):
    m = re.match(r'\s*ANON_KEY\s*=\s*"?([^"\s]+)', line)
    if m: anon = m.group(1)
AH = [f'apikey: {anon}', f'Authorization: Bearer {anon}'] if anon else []

print('=== 1) Configuração da loja ===')
rows = psql("""select s.org_id, o.name, s.public_slug, s.enabled, coalesce(s.sales_enabled,true), s.pix_enabled, s.card_enabled, coalesce(s.card_provider,'asaas'),
  s.card_max_installments, s.pix_discount_pct, coalesce(s.site_domain,''), coalesce(s.carne_enabled,false)
  from whatsapp_hub.site_settings s join whatsapp_hub.organizations o on o.id = s.org_id where o.status = 'active' and s.enabled order by o.name;""")
if not rows: sys.exit('Nenhum site ligado. Nada a conferir.')
org, oname, slug, en, sales, pix, card, prov, inst, disc, dom, carne = rows[0]
print(f'  Loja: {oname} · /site/{slug} · domínio {dom or "(nenhum)"}')
print(f'  Vendas: {"LIGADAS" if sales == "t" else "pausadas"} · Pix: {"sim" if pix == "t" else "não"} (desconto {disc}%) · Cartão: {"sim" if card == "t" else "não"} ({prov}, até {inst}x) · Carnê: {"sim" if carne == "t" else "não"}')

creds = {r[0] for r in psql(f"select key from public.org_settings where org_id = '{org}' and coalesce(value_encrypted,'') <> '';")}
def has(k): return k in creds
(mark('ok', 'ASAAS: chave da API cadastrada') if has('asaas_api_key') else mark('bad', 'ASAAS sem chave da API: Pix/cartão não funcionam'))
(mark('ok', 'ASAAS: token do aviso de pagamento (webhook) cadastrado') if has('asaas_webhook_token') else mark('bad', 'ASAAS sem token do webhook: pagamento não dá baixa sozinho'))
(mark('ok', 'Captcha (Turnstile) cadastrado para a loja') if has('turnstile_secret') and has('turnstile_site_key') else mark('bad', 'Captcha da loja NÃO cadastrado: robôs podem criar pedidos e testar cartões'))
if card == 't' and prov.startswith('getnet'):
    (mark('ok', 'Getnet: credenciais cadastradas') if has('getnet_client_id') else mark('bad', 'Cartão pela Getnet ligado, mas sem credenciais'))

print('\n=== 2) Vitrine (o que o site mostra) ===')
code, site = post('site-public', {'action': 'site', 'site': slug}, AH)
plans = site.get('plans') or []
if code != 200 or not site.get('ok', True): mark('bad', f'O site não respondeu ({code})')
else:
    for p in plans[:6]:
        prices = p.get('prices') or []
        cents = [x.get('price_cents') for x in prices if isinstance(x.get('price_cents'), int)]
        print(f'  · {p.get("name")}: {len(prices)} preço(s)' + (f', de R$ {min(cents)/100:,.2f} a R$ {max(cents)/100:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.') if cents else ''))
    (mark('ok', f'{len(plans)} plano(s) à venda no site') if plans else mark('warn', 'Nenhum plano à venda no site (Planos e passaportes → canal "Site")'))
    capkey = site.get('captcha')
    print(f'  Vendas abertas no site: {"sim" if site.get("sales_open") else "NÃO"} · pode comprar: {"sim" if site.get("can_buy") else "NÃO"}')
    (mark('ok', 'O site recebe a chave do captcha') if capkey else mark('bad', 'O site NÃO recebe chave de captcha (captcha desligado)'))

print('\n=== 3) Pedido sem captcha tem de ser RECUSADO ===')
# vai SEM token (vazio): o servidor recusa antes de falar com a Cloudflare — nunca cria pedido nem cobrança
if not has('turnstile_secret'):
    mark('warn', 'Teste pulado: sem captcha cadastrado, um pedido de teste viraria cobrança de verdade')
elif not plans or not (plans[0].get('prices') or []):
    mark('warn', 'Teste pulado: nenhum plano com preço à venda')
else:
    p0 = plans[0]; pr0 = p0['prices'][0]
    meth = 'pix' if pix == 't' else 'card'
    code, j = post('site-public', {'action': 'checkout', 'site': slug, 'method': meth, 'accept_terms': True, 'plan_id': p0.get('id'), 'price_id': pr0.get('id'),
                                   'holder': {'name': 'Teste Seguranca Robo', 'cpf': '52998224725', 'email': 'teste@exemplo.com', 'phone': '68999990000',
                                              'birth': '1990-01-01', 'cep': '69900000', 'number': '1', 'uf': 'AC', 'city': 'Rio Branco', 'street': 'Rua Teste'},
                                   'dependents': [], 'captcha': ''}, AH)
    if code == 403: mark('ok', 'Pedido sem captcha foi recusado (nenhum pedido criado)')
    elif code in (400, 409, 429): mark('warn', f'O pedido parou antes do captcha ({code}: {str(j.get("error") or j)[:110]}) — teste inconclusivo')
    else: mark('bad', f'Pedido sem captcha NÃO foi recusado (resposta {code}: {str(j)[:120]}) — me mande esta saída')

print('\n=== 4) Limite por IP não se engana com cabeçalho falso ===')
fake = ''.join(secrets.choice('ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for _ in range(8))
def status(extra=()):
    c, _ = post('site-public', {'action': 'status', 'site': slug, 'code': fake, 'cpf': '52998224725'}, AH + list(extra)); return c
a = [status() for _ in range(23)]                       # a) 23 consultas do mesmo IP → tem de travar depois de 20
if 429 not in a:
    mark('warn', f'O limite de consultas não travou em 23 tentativas (respostas: {sorted(set(a))}) — me mande esta saída')
else:
    print(f'       limite de consultas travou na tentativa {a.index(429) + 1}')
    # 404 = o servidor respondeu a consulta = o IP falso furou o limite. 429 = limite segurou. 403 = barrado antes (também ok).
    b = [status([f'X-Forwarded-For: 10.9.{i}.{i}']) for i in range(3)] + [status([f'X-Real-IP: 10.9.{i}.{i}']) for i in range(3)] \
        + [status([f'X-Forwarded-For: 10.9.{i}.1, 10.9.{i}.2', f'X-Real-IP: 10.9.{i}.3']) for i in range(3)]
    furou = [c for c in b if c not in (429, 403)]
    (mark('ok', f'Trocar o IP no cabeçalho NÃO fura o limite (respostas: {sorted(set(b))})') if not furou
     else mark('bad', f'Com IP falso no cabeçalho o limite foi furado (respostas: {b}) — me mande esta saída'))
print('       (este servidor fica 10 min com o limite de consultas cheio — não afeta clientes)')

print('\n=== 5) Aviso de pagamento falso ===')
c, _ = post('fin-asaas-webhook', {'event': 'PAYMENT_RECEIVED', 'payment': {'id': 'pay_falso', 'externalReference': 'site:00000000-0000-0000-0000-000000000000'}}, ['asaas-access-token: falso'], f'?org={org}')
(mark('ok', 'ASAAS: aviso com token errado recusado (401). Mesmo com o token certo, o CRM confere o pagamento direto no ASAAS') if c == 401 else mark('bad', f'ASAAS: aviso falso não recusado ({c})'))
c, _ = post('getnet-webhook', {'payment_id': 'x', 'status': 'APPROVED'}, [], f'?org={org}')
(mark('ok', f'Getnet: aviso sem senha recusado ({c})') if c in (401, 403, 404) else mark('bad', f'Getnet: aviso sem senha não recusado ({c})'))

print('\n=== 6) Visitante sem login não lê pedidos nem clientes ===')
for t in ('site_orders', 'soc_members', 'site_settings'):
    out = curl(['-w', '\n%{http_code}', f'{API}/rest/v1/{t}?select=*&limit=1', '-H', 'Accept-Profile: whatsapp_hub', *sum([['-H', h] for h in AH], [])])
    body, _, code = out.rpartition('\n')
    leaked = body.strip().startswith('[{')
    (mark('bad', f'{t}: visitante LEU dados ({code})') if leaked else mark('ok', f'{t}: bloqueado para visitante ({code})'))

print('\n=== 6b) Ninguém cria conta sozinho ===')
try:
    st = json.loads(curl([f'{API}/auth/v1/settings', '-H', f'apikey: {anon}']) or '{}')
    (mark('ok', 'Cadastro aberto de contas está DESLIGADO (só a equipe convida)') if st.get('disable_signup') is True
     else mark('bad', f'Qualquer um pode criar conta no login (disable_signup={st.get("disable_signup")})'))
except Exception as ex:
    mark('warn', f'Não consegui ler a configuração do login ({ex})')

print('\n=== 7) Cabeçalhos de segurança da loja ===')
host = dom or 'loja.amaipark.com'
hdr = curl(['-I', f'https://{host}/']).lower()
for k, nome in (('strict-transport-security', 'HTTPS obrigatório (HSTS)'), ('x-frame-options', 'não abre dentro de site de golpe (X-Frame)'),
                ('x-content-type-options', 'nosniff'), ('content-security-policy', 'CSP')):
    (mark('ok', f'{host}: {nome}') if k in hdr else mark('warn', f'{host}: falta {nome}'))

print('\n=== 8) Equipe (quem mexe no site e no dinheiro) ===')
mfa = psql("select count(*) filter (where staff_mfa_required), count(*) from whatsapp_hub.organizations where status = 'active';")[0]
(mark('ok', f'Login com código ligado em {mfa[0]} de {mfa[1]} organização(ões)') if mfa[0] != '0' else
 mark('warn', 'Login com código DESLIGADO: senha vazada de alguém da equipe dá acesso ao CRM. Ligue em Configurações → Login com código'))
adm = psql(f"""select count(*) from whatsapp_hub.app_users u left join whatsapp_hub.access_roles r on r.id = u.access_role_id
  where u.org_id = '{org}' and u.status = 'active' and (r.is_admin or u.role = 'admin');""")[0][0]
print(f'  Administradores ativos na {oname}: {adm}')

print(f"\nRESUMO: {res['ok']} ok · {res['warn']} atenção · {res['bad']} risco")
print('Me mande esta saída.')
