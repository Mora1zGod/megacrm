#!/usr/bin/env python3
# =============================================================================
# Catracas Control iD do AMAI PARK (04/12/2026) — confere e cadastra no CRM, e gera o teste de rede para o computador do parque.
#
#   python3 catracas.py                -> SÓ CONFERE (nada muda): aparelhos no CRM, se estão falando com o CRM (Push),
#                                         fila de comandos, erros, sócios no aparelho × sócios que deveriam estar.
#                                         Gera /root/catracas_rede.ps1 (teste de rede para rodar num PC do parque).
#   python3 catracas.py --aplicar      -> cadastra no CRM as catracas da lista que ainda não existem (nome "Catraca N", uso "catraca",
#                                         envio de sócios DESLIGADO — liga na tela depois que o Push responder) e gera o .ps1 de novo.
#   python3 catracas.py --reenviar     -> manda TODOS os sócios de novo para as catracas com envio ligado
#                                         (precisa depois da troca para o modo Pro 50k, que apagou os cadastros locais).
#   --org "AMAI PARK"                  -> escolhe a organização (padrão: a que tem "amai park" no nome).
#   --pessoa "Gabriel"                 -> SÓ CONFERE uma pessoa: se o CRM libera hoje, agendamento, o que cada catraca já recebeu
#                                         (cadastro/foto), comandos na fila e as últimas leituras dela em cada catraca (liberou/negou e por quê).
#
# O .ps1 leva o endereço Push (secreto) de cada catraca: fica só no /root (permissão 600) e no seu computador.
# Nada aqui mostra token, senha ou endereço Push na tela.
# Leitores do estacionamento (.20/.22/.24/.26): --aplicar cadastra como uso "estacionamento" (QR do ticket pago libera a cancela).
# =============================================================================
import os, re, subprocess, sys

APLICAR = '--aplicar' in sys.argv
REENVIAR = '--reenviar' in sys.argv
COM_TESTES = '--com-testes' in sys.argv   # cadastra Catraca 1–6 mesmo existindo as catracas de teste (que ficam como estão)
PESSOA = sys.argv[sys.argv.index('--pessoa') + 1] if '--pessoa' in sys.argv and sys.argv.index('--pessoa') + 1 < len(sys.argv) else None
ORG_ARG = sys.argv[sys.argv.index('--org') + 1] if '--org' in sys.argv and sys.argv.index('--org') + 1 < len(sys.argv) else None
API = 'https://api-crm.amaipark.com'
PS1 = '/root/catracas_rede.ps1'

# lista do Gabriel (04/12/2026) — IPs da VLAN 20 "Catracas"
CATRACAS = [  # (número, ip, serial da etiqueta, firmware, situação, ativa no CRM)
    (1, '192.168.20.10', '0X0200/007A37', '7.13.3', 'em uso', True),
    (2, '192.168.20.12', '0X0200/007A38', '7.13.3', 'em uso', True),
    (3, '192.168.20.14', '0X0200/007AA7', '7.13.3', 'em uso', True),
    (4, '192.168.20.16', '0X0200/007AA6', '7.13.3', 'em uso', True),
    (5, '192.168.20.13', '0X0200/007A80', '7.3.8', 'reserva (ligada; atualizar firmware)', True),
    (6, '192.168.20.11', '0X0200/007A53', '7.3.8', 'reserva (desligada; firmware e senha de fábrica)', False),
]
# leitores de QR que liberam as cancelas do estacionamento (iDFace) — uso "estacionamento" no CRM (04/12/2026)
LEITORES = [('Estacionamento 20', '192.168.20.20'), ('Estacionamento 22', '192.168.20.22'), ('Estacionamento 24', '192.168.20.24'), ('Estacionamento 26', '192.168.20.26')]

def psql(q):
    r = subprocess.run(['docker', 'exec', '-i', 'amai-crm-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'],
                       input='set role postgres;\n' + q, capture_output=True, text=True)
    if r.returncode != 0: sys.exit('ERRO no banco: ' + r.stderr.strip()[-400:] + '\nNada foi alterado.')
    return [l.split('\t') for l in r.stdout.splitlines() if l.strip() and l.strip() not in ('SET', 'RESET', 'BEGIN', 'COMMIT')]

def lit(s): return "'" + str(s).replace("'", "''") + "'"
def ago(sec):
    if sec in ('', None): return 'nunca'
    s = int(float(sec))
    if s < 60: return f'há {s} s'
    if s < 3600: return f'há {s // 60} min'
    if s < 86400: return f'há {s // 3600} h {s % 3600 // 60} min'
    return f'há {s // 86400} dia(s)'

print('MODO:', 'APLICAR (cadastra as que faltam)' if APLICAR else 'SÓ CONFERE (nada muda)', '+ REENVIAR SÓCIOS' if REENVIAR else '')

# ------------------------------------------------------------------ organização
orgs = psql("select id, name from whatsapp_hub.organizations where coalesce(status,'active') <> 'deleted' order by name;")
if ORG_ARG: alvo = [o for o in orgs if o[1].strip().lower() == ORG_ARG.strip().lower()]
else: alvo = [o for o in orgs if 'amai park' in o[1].lower()]
if len(alvo) != 1:
    print('\nNão achei UMA organização do parque. Organizações:'); [print('  -', o[1]) for o in orgs]
    sys.exit('Rode de novo com --org "NOME EXATO". Nada foi alterado.')
ORG, ORGN = alvo[0]
print(f'Organização: {ORGN}')

# ------------------------------------------------------------------ função Push no ar?
code = subprocess.run(['curl', '-s', '-o', '/dev/null', '-m', '15', '-w', '%{http_code}', f'{API}/functions/v1/controlid-push/teste-invalido/push?deviceId=0'], capture_output=True, text=True).stdout.strip()
print(f'Função controlid-push (o que as catracas chamam): {"NO AR" if code in ("401", "403", "404", "200") else "PROBLEMA"} (resposta {code or "nenhuma"} para um endereço falso — o esperado é recusar)')

def aparelhos():
    return psql(f"""
select d.id, d.name, d.purpose, d.is_active, coalesce(d.gate_sync,false), coalesce(d.device_serial,''),
       coalesce(extract(epoch from now() - d.last_seen_at)::int::text, ''), (d.gate_synced_at is not null),
       (select count(*) from whatsapp_hub.soc_gate_state s where s.device_id = d.id),
       (select count(*) from whatsapp_hub.ponto_device_cmds c where c.device_id = d.id and c.status in ('pending','sent') and c.kind <> 'load_logs'),
       (select count(*) from whatsapp_hub.ponto_device_cmds c where c.device_id = d.id and c.status = 'error' and coalesce(c.done_at, c.created_at) > now() - interval '6 hours'),
       coalesce((select left(regexp_replace(c.error, '\\s+', ' ', 'g'), 90) from whatsapp_hub.ponto_device_cmds c where c.device_id = d.id and c.status = 'error' order by c.id desc limit 1), ''),
       (select count(*) from whatsapp_hub.soc_gate_passages p where p.device_id = d.id and p.event = 7
          and p.passed_at >= ((now() at time zone 'America/Rio_Branco')::date)::timestamp at time zone 'America/Rio_Branco'),
       d.push_token
  from whatsapp_hub.ponto_devices d where d.org_id = {lit(ORG)} order by d.purpose, d.name;""")

devs = aparelhos()
num = lambda name: (lambda m: int(m.group(1)) if m else None)(re.search(r'catraca\s*0?(\d+)', name, re.I))
por_num = {num(d[1]): d for d in devs if d[2] == 'catraca' and num(d[1]) is not None}
faltam = [c for c in CATRACAS if c[0] not in por_num]

# ------------------------------------------------------------------ diagnóstico de uma pessoa
EVT = {1: 'aparelho inválido', 2: 'regra inválida', 3: 'NÃO IDENTIFICADO (rosto não reconhecido)', 4: 'identificação pendente', 5: 'tempo esgotado',
       6: 'ACESSO NEGADO (fora do horário/agendamento ou regra)', 7: 'LIBERADO', 8: 'pendente', 9: 'não é administrador', 10: 'não identificado',
       11: 'botoeira', 12: 'pela interface web', 13: 'desistiu (não girou a catraca)', 14: 'sem resposta', 15: 'interfonia'}
if PESSOA:
    t = '%' + PESSOA.strip().replace('%', '') + '%'
    gente = psql(f"""
select i.person_id, i.device_user_id, coalesce(d.name, m.holder_name), m.id, (d.id is not null)
  from whatsapp_hub.soc_gate_ids i join whatsapp_hub.soc_members m on m.id = i.member_id
  left join whatsapp_hub.soc_dependents d on d.id = i.dependent_id
 where i.org_id = {lit(ORG)} and coalesce(d.name, m.holder_name) ilike {lit(t)} order by 3 limit 5;""")
    if not gente:
        sys.exit(f'\nNinguém com "{PESSOA}" no nome já recebeu número de catraca (o CRM ainda não mandou essa pessoa para nenhuma catraca).\n'
                 'Confira em Sócios: contrato vigente, parcelas em dia e foto do rosto APROVADA.')
    for pid, uid, nome, mid, dep in gente:
        print('\n' + '=' * 100 + f'\n{nome}  ({"dependente" if dep == "t" else "titular"})  — número na catraca: {uid}')
        w = psql(f"""select begin_at, end_at, coalesce(photo_path,''),
                      to_char(to_timestamp(begin_at) at time zone 'UTC','DD/MM HH24:MI'), to_char(to_timestamp(end_at) at time zone 'UTC','DD/MM HH24:MI')
                     from whatsapp_hub._soc_gate_desired({lit(ORG)}) where person_id = {lit(pid)};""")
        if not w: print('  CRM HOJE: NÃO libera (saiu da lista: contrato, parcela vencida ou foto) → as catracas recebem o comando de apagar.')
        else:
            b, e, ph, bt, et = w[0]
            janela = 'qualquer dia (sem agendamento obrigatório)' if b == '0' else 'SEM agendamento futuro → bloqueado' if b == '946684800' else f'de {bt} até {et} (hora do aparelho)'
            print(f'  CRM HOJE: libera — janela: {janela}; foto aprovada: {"sim" if ph else "NÃO"}')
        for v in psql(f"""select to_char(visit_date,'DD/MM/YYYY'), status, to_char(created_at at time zone 'America/Rio_Branco','DD/MM HH24:MI'),
                                 (select string_agg(x->>'id', ',') from jsonb_array_elements(people) x)
                            from whatsapp_hub.soc_visits where member_id = {lit(mid)} and visit_date >= current_date - 1 order by visit_date limit 5;"""):
            print(f'  Agendamento {v[0]}: {v[1]} (feito {v[2]})' + ('' if (('titular' if dep != 't' else pid) in (v[3] or '').split(',')) else '  ← ESTA PESSOA NÃO ESTÁ NA LISTA DO AGENDAMENTO'))
        for dv in psql(f"""
select d.name, d.is_active, coalesce(d.gate_sync,false), coalesce(extract(epoch from now()-d.last_seen_at)::int::text,''),
       (st.person_id is not null), coalesce(st.photo_path,''), coalesce(st.photo_failed,''), coalesce(left(st.photo_error,80),''),
       coalesce(to_char(st.updated_at at time zone 'America/Rio_Branco','DD/MM HH24:MI'),''),
       (select count(*) from whatsapp_hub.ponto_device_cmds c where c.device_id = d.id and c.status in ('pending','sent') and c.kind <> 'load_logs')
  from whatsapp_hub.ponto_devices d left join whatsapp_hub.soc_gate_state st on st.device_id = d.id and st.person_id = {lit(pid)}
 where d.org_id = {lit(ORG)} and d.purpose = 'catraca' and d.is_active order by d.name;"""):
            nm, act, sync, sec, has, ph, pf, pe, up, q = dv
            sem_foto = not (w and w[0][2])
            est = 'NÃO enviada (envio desligado)' if sync != 't' else ('cadastro OK' + (', foto OK' if ph else ', sem rosto (entra só por QR)' if sem_foto else ', FOTO AINDA NÃO CONFIRMADA') if has == 't' else 'AINDA NÃO RECEBEU o cadastro')
            if pf: est += f' — FOTO RECUSADA pelo aparelho: {pe or "sem motivo"}'
            print(f'  {nm:<16} {"online" if sec and int(sec) < 180 else "OFFLINE":<8} {est}' + (f' (atualizado {up})' if up else '') + (f' · {q} comando(s) na fila' if q != '0' else ''))
            for lg in psql(f"""select to_char(coalesce(l.marked_at, l.received_at) at time zone 'America/Rio_Branco','DD/MM HH24:MI:SS'), l.event, coalesce(l.note,'')
                                  from whatsapp_hub.ponto_device_logs l join whatsapp_hub.ponto_devices d on d.id = l.device_id
                                 where d.name = {lit(nm)} and d.org_id = {lit(ORG)} and l.device_user_id = {uid} and l.received_at > now() - interval '1 day'
                                 order by l.id desc limit 4;"""):
                print(f'      leitura {lg[0]}: {EVT.get(int(lg[1] or 0), "evento " + str(lg[1]))} {lg[2]}')
    print('\nÚltimas leituras SEM pessoa (rosto não reconhecido) em cada catraca, 2 h:')
    for lg in psql(f"""select d.name, to_char(coalesce(l.marked_at,l.received_at) at time zone 'America/Rio_Branco','DD/MM HH24:MI:SS'), l.event
                          from whatsapp_hub.ponto_device_logs l join whatsapp_hub.ponto_devices d on d.id = l.device_id
                         where d.org_id = {lit(ORG)} and d.purpose = 'catraca' and coalesce(l.device_user_id,0) = 0 and l.received_at > now() - interval '2 hours'
                         order by l.id desc limit 12;"""):
        print(f'  {lg[0]:<16} {lg[1]}: {EVT.get(int(lg[2] or 0), "evento " + str(lg[2]))}')
    sys.exit(0)

# ------------------------------------------------------------------ cadastrar as que faltam
if faltam:
    print(f'\nCatracas da lista que NÃO estão no CRM: {", ".join("Catraca " + str(c[0]) for c in faltam)}')
    outras = [d[1] for d in devs if d[2] == 'catraca' and num(d[1]) is None]
    if APLICAR and outras and not COM_TESTES:
        print(f'  NÃO cadastrei: já existem catracas no CRM com outro nome ({", ".join(outras)}). Renomeie para "Catraca N" na tela')
        print('  (Catracas e acessos) se forem as mesmas, ou rode com --aplicar --com-testes para cadastrar as 6 novas. Nada foi alterado.')
    elif APLICAR:
        comp = psql(f"select id from whatsapp_hub.fin_companies where org_id = {lit(ORG)} order by is_default desc, coalesce(is_active,true) desc, created_at limit 1;")
        if not comp: sys.exit('A organização não tem empresa (estabelecimento) cadastrada no Financeiro. Nada foi alterado.')
        vals = ',\n'.join(f"({lit(ORG)}, {lit(comp[0][0])}, {lit('Catraca ' + str(c[0]))}, 'catraca', {'true' if c[5] else 'false'}, {'true' if c[4] == 'em uso' else 'false'})" for c in faltam)
        psql(f"begin;\ninsert into whatsapp_hub.ponto_devices (org_id, company_id, name, purpose, is_active, gate_sync) values\n{vals};\ncommit;")
        print('  CADASTRADAS: Catraca 1 a 4 com "Enviar sócios" LIGADO (recebem todos os sócios assim que o Push responder);')
        print('  Catraca 5 com envio desligado; Catraca 6 desativada.' + (f' As de teste ({", ".join(outras)}) ficaram como estavam.' if outras else ''))
        devs = aparelhos(); por_num = {num(d[1]): d for d in devs if d[2] == 'catraca' and num(d[1]) is not None}
    else:
        print('  (rode com --aplicar para cadastrar)')

# ------------------------------------------------------------------ leitores do estacionamento
por_nome = {d[1].strip().lower(): d for d in devs if d[2] == 'estacionamento'}
faltam_l = [l for l in LEITORES if l[0].lower() not in por_nome]
if faltam_l:
    print(f'\nLeitores do estacionamento que NÃO estão no CRM: {", ".join(l[0] for l in faltam_l)}')
    if APLICAR:
        comp = psql(f"select id from whatsapp_hub.fin_companies where org_id = {lit(ORG)} order by is_default desc, coalesce(is_active,true) desc, created_at limit 1;")
        if not comp: sys.exit('A organização não tem empresa (estabelecimento) cadastrada no Financeiro. Nada foi alterado.')
        vals = ',\n'.join(f"({lit(ORG)}, {lit(comp[0][0])}, {lit(l[0])}, 'estacionamento', true, true)" for l in faltam_l)
        psql(f"begin;\ninsert into whatsapp_hub.ponto_devices (org_id, company_id, name, purpose, is_active, gate_sync) values\n{vals};\ncommit;")
        print('  CADASTRADOS como "Estacionamento (QR do ticket)", envio ligado: recebem os QRs dos tickets pagos de hoje assim que o Push responder.')
        devs = aparelhos(); por_num = {num(d[1]): d for d in devs if d[2] == 'catraca' and num(d[1]) is not None}
        por_nome = {d[1].strip().lower(): d for d in devs if d[2] == 'estacionamento'}
    else:
        print('  (rode com --aplicar para cadastrar)')

# ------------------------------------------------------------------ reenviar sócios
if REENVIAR:
    alvo_r = [d for d in devs if d[2] == 'catraca' and d[3] == 't' and d[4] == 't']
    if not alvo_r: print('\nREENVIAR: nenhuma catraca com "Enviar sócios" ligado. Ligue na tela (Catracas e acessos) e rode de novo.')
    else:
        ids = ', '.join(lit(d[0]) for d in alvo_r)
        psql(f"""begin;
update whatsapp_hub.ponto_device_cmds set status = 'error', error = 'substituído por reenvio completo (modo Pro 50k)'
 where device_id in ({ids}) and status in ('pending','sent') and kind in ('gate_users','gate_groups','gate_photo','gate_delete');
delete from whatsapp_hub.soc_gate_state where device_id in ({ids});
update whatsapp_hub.ponto_devices set gate_synced_at = null where id in ({ids});
commit;""")
        print(f'\nREENVIAR: {len(alvo_r)} catraca(s) vão receber todos os sócios de novo nos próximos minutos: {", ".join(d[1] for d in alvo_r)}')
        devs = aparelhos()

# ------------------------------------------------------------------ relatório
want = psql(f"select count(*) from whatsapp_hub._soc_gate_desired({lit(ORG)});")
want = int(want[0][0]) if want else 0
print(f'\nSócios que DEVERIAM estar nas catracas (em dia e com foto aprovada): {want}')
print('\n' + '=' * 100)
print(f'{"Aparelho":<22}{"Uso":<15}{"No CRM":<12}{"Falou com o CRM":<24}{"Envio":<9}{"Sócios":<10}{"Fila":<6}{"Erros 6h":<9}Entradas hoje')
print('=' * 100)
for d in devs:
    _, name, purpose, act, sync, serial, sec, synced, users, queue, errs, lasterr, today, _tok = d
    online = sec != '' and int(sec) < 180
    st = ('ONLINE ' if online else 'OFFLINE ') + ago(sec)
    print(f'{name[:21]:<22}{purpose:<15}{"ativo" if act == "t" else "desativado":<12}{st[:23]:<24}{("ligado" if sync == "t" else "deslig.") if purpose == "catraca" else "—":<9}'
          f'{(users + "/" + str(want)) if purpose == "catraca" else "—":<10}{queue:<6}{errs:<9}{today}')
    if serial: print(f'{"":<22}deviceId informado pelo aparelho: {serial}')
    if lasterr and int(errs) > 0: print(f'{"":<22}último erro: {lasterr}')
if not devs: print('(nenhum aparelho Control iD cadastrado nesta organização)')

print('\nComo ler:')
print('  * "Falou com o CRM" ONLINE = o aparelho está chamando o endereço Push (a cada ~3 s nas catracas). OFFLINE/nunca = Push não configurado,')
print('    sem internet na VLAN 20, ou aparelho desligado → rode o teste de rede no computador do parque.')
print('  * Sócios X/Y: X = sócios que o CRM já mandou para a catraca, Y = os que deveriam estar. Depois do modo Pro 50k o aparelho foi')
print('    apagado: se X > 0 mas a catraca não reconhece ninguém, rode com --reenviar.')

# ------------------------------------------------------------------ teste de rede (PowerShell) com o endereço Push de cada catraca
def ps_str(s): return "'" + str(s).replace("'", "''") + "'"
linhas = []
for c in CATRACAS:
    d = por_num.get(c[0])
    url = f'{API}/functions/v1/controlid-push/{d[13]}' if d else ''
    linhas.append(f"  @{{ Nome = {ps_str('Catraca ' + str(c[0]))}; Ip = {ps_str(c[1])}; Serial = {ps_str(c[2])}; Firmware = {ps_str(c[3])}; Url = {ps_str(url)}; Periodo = '3' }}")
for n, ip in LEITORES:
    d = por_nome.get(n.lower())
    url = f'{API}/functions/v1/controlid-push/{d[13]}' if d else ''
    linhas.append(f"  @{{ Nome = {ps_str(n)}; Ip = {ps_str(ip)}; Serial = ''; Firmware = ''; Url = {ps_str(url)}; Periodo = '3' }}")
ps = r'''# =============================================================================
# Teste de rede das catracas Control iD (gerado pelo CRM em __DATA__) — AMAI PARK
# Rode num computador que enxerga a VLAN 20 (192.168.20.x):
#     powershell -ExecutionPolicy Bypass -File catracas_rede.ps1            -> só confere (nada muda nos aparelhos)
#     powershell -ExecutionPolicy Bypass -File catracas_rede.ps1 -Aplicar   -> grava o endereço Push do CRM nas catracas que estão diferentes
#                                                                           e acerta a hora das catracas pela hora deste computador
#     ... -Somente 20                                                        -> só o aparelho 192.168.20.20 (pode ser "20,22")
#     ... -Aplicar -Standalone -Somente 20                                   -> leitor do estacionamento: grava o Push E tira do modo online
#                                                                           (o leitor passa a decidir sozinho pelos QRs que o CRM manda)
#     ... -VoltarOnline -Somente 20                                          -> desfaz: leitor volta ao modo online (o sistema antigo decide)
#                                                                           e o endereço Push fica vazio
# A saída também fica em catracas_saida.txt (mesma pasta), sem senha nem endereço Push.
# ESTE ARQUIVO É SECRETO: tem o endereço Push de cada catraca. Não mande para ninguém. A senha é pedida na hora e não fica salva.
# =============================================================================
param([switch]$Aplicar, [switch]$HoraPortaria, [switch]$Standalone, [switch]$VoltarOnline, [string]$Somente)
$ErrorActionPreference = 'Stop'
$aparelhos = @(
__LISTA__
)
if ($Somente) {
  $quais = $Somente.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  $aparelhos = @($aparelhos | Where-Object { $ip = $_.Ip; @($quais | Where-Object { $ip -eq $_ -or $ip.EndsWith('.' + $_) }).Count -gt 0 })
  if (-not $aparelhos) { Write-Host "Nenhum aparelho com $Somente na lista." -ForegroundColor Red; exit 1 }
}
# outros cadastros do CRM (para dizer para qual o aparelho está apontando hoje)
$outros = @{
__OUTROS__
}
function Porta80($ip) {
  $c = New-Object Net.Sockets.TcpClient
  try { $r = $c.BeginConnect($ip, 80, $null, $null); if (-not $r.AsyncWaitHandle.WaitOne(2500)) { return $false }; $c.EndConnect($r); return $true } catch { return $false } finally { $c.Close() }
}
function Api($ip, $path, $body, $s) {
  $u = "http://$ip/$path"; if ($s) { $u += "?session=$s" }
  Invoke-RestMethod -Method Post -Uri $u -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6 -Compress) -TimeoutSec 10
}
function Texto($sec) { [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)) }
Write-Host ''
Write-Host ('MODO: ' + $(if ($Aplicar) { 'APLICAR (grava o endereço Push do CRM nas catracas)' } else { 'SÓ CONFERE (nada muda)' })) -ForegroundColor Cyan
$senha = Texto (Read-Host 'Senha do usuário admin dos aparelhos (se for diferente em algum, ele pergunta depois)' -AsSecureString)
$out = @()
foreach ($a in $aparelhos) {
  Write-Host ("Conferindo {0} ({1})..." -f $a.Nome, $a.Ip)
  $r = [ordered]@{ Aparelho = $a.Nome; IP = $a.Ip; Rede = ''; Login = ''; Serial = ''; Firmware = ''; Hora = ''; Modo = ''; Usuarios = ''; Push = ''; Resultado = '' }
  if (-not (Porta80 $a.Ip)) { $r.Rede = 'SEM RESPOSTA'; $r.Resultado = 'desligado, cabo/VLAN ou IP errado'; $out += [pscustomobject]$r; continue }
  $r.Rede = 'ok'
  $s = $null
  try { $s = (Api $a.Ip 'login.fcgi' @{ login = 'admin'; password = $senha } $null).session } catch { }
  if (-not $s) {
    $outra = Read-Host ("  Senha recusada em {0}. Digite a senha dela (Enter = pular)" -f $a.Nome) -AsSecureString
    $t = Texto $outra
    if ($t) { try { $s = (Api $a.Ip 'login.fcgi' @{ login = 'admin'; password = $t } $null).session } catch { } }
  }
  if (-not $s) { $r.Login = 'RECUSADO'; $r.Resultado = 'senha do admin diferente'; $out += [pscustomobject]$r; continue }
  $r.Login = 'ok'
  try {
    $i = Api $a.Ip 'system_information.fcgi' @{} $s
    $r.Serial = [string]$i.serial
    $r.Firmware = [string]$i.version
    if ($i.time) {
      $h = [DateTimeOffset]::FromUnixTimeSeconds([int64]$i.time).UtcDateTime
      $dif = [math]::Round(([datetime]::Now - $h).TotalMinutes)
      $r.Hora = $h.ToString('dd/MM HH:mm') + $(if ([math]::Abs($dif) -gt 2) { " (ERRADA: $dif min)" } else { ' (ok)' })
      if ($Aplicar -and [math]::Abs($dif) -gt 2) {
        try {
        $n = Get-Date
        Api $a.Ip 'set_system_time.fcgi' @{ day = $n.Day; month = $n.Month; year = $n.Year; hour = $n.Hour; minute = $n.Minute; second = $n.Second } $s | Out-Null
        $i2 = Api $a.Ip 'system_information.fcgi' @{} $s
        $d2 = [math]::Round(([datetime]::Now - [DateTimeOffset]::FromUnixTimeSeconds([int64]$i2.time).UtcDateTime).TotalMinutes)
        $r.Hora = $(if ([math]::Abs($d2) -le 2) { (Get-Date).ToString('dd/MM HH:mm') + ' (ACERTADA)' } else { $r.Hora + ' (não acertou)' })
        } catch { $r.Hora += ' (não acertou)' }
      }
    }
  } catch { $r.Serial = '(sem informação)' }
  $obs = @()
  # modo de operação: online (outro sistema decide cada leitura) x standalone (o aparelho decide pelo que o CRM mandou)
  $online = ''
  try {
    $g = Api $a.Ip 'get_configuration.fcgi' @{ general = @('online', 'local_identification') } $s
    $online = [string]$g.general.online
    $r.Modo = $(if ($online -eq '1') { $(if ([string]$g.general.local_identification -eq '1') { 'ONLINE (Pro)' } else { 'ONLINE (Enterprise)' }) } else { 'standalone' })
  } catch { $r.Modo = '(não li)' }
  if ($a.Nome -like 'Estacionamento*') {
    try {
      $us = Api $a.Ip 'load_objects.fcgi' @{ object = 'users'; fields = @('id', 'name') } $s
      $lista = @($us.users)
      $u1 = $lista | Where-Object { [string]$_.id -eq '1' } | Select-Object -First 1
      $r.Usuarios = [string]$lista.Count + $(if ($u1) { ' (id 1: ' + [string]$u1.name + ')' } else { ' (id 1 livre)' })
    } catch { $r.Usuarios = '(não li)' }
  }
  $n1 = ($r.Serial -replace '[^0-9A-Za-z]', '').ToUpper(); $n2 = ($a.Serial -replace '[^0-9A-Za-z]', '').ToUpper()
  if ($n1 -and $n2.Length -ge 6 -and $n1 -notlike ('*' + $n2.Substring($n2.Length - 6) + '*')) { $obs += "serial diferente da lista ($($a.Serial))" }
  if ($a.Firmware -and $r.Firmware -and $r.Firmware -notlike "*$($a.Firmware)*") { $obs += "firmware $($r.Firmware) (lista: $($a.Firmware))" }
  try {
    $c = Api $a.Ip 'get_configuration.fcgi' @{ push_server = @('push_remote_address', 'push_request_period') } $s
    $atual = [string]$c.push_server.push_remote_address
    if (-not $atual) { $r.Push = 'VAZIO' }
    elseif ($a.Url -and $atual -eq $a.Url) { $r.Push = 'CRM (certo)' }
    elseif ($atual -like '*controlid-push*') { $tk = $atual.Split('/')[-1]; $r.Push = $(if ($outros.ContainsKey($tk)) { 'CRM: ' + $outros[$tk] } else { 'CRM, outro cadastro' }) }
    else { $r.Push = 'outro servidor' }
    if ($Aplicar -and $a.Url -and $atual -ne $a.Url) {
      $cfg = @{ push_server = @{ push_remote_address = $a.Url; push_request_timeout = '30000'; push_request_period = $a.Periodo } }
      Api $a.Ip 'set_configuration.fcgi' $cfg $s | Out-Null
      $c = Api $a.Ip 'get_configuration.fcgi' @{ push_server = @('push_remote_address') } $s
      $r.Push = $(if ([string]$c.push_server.push_remote_address -eq $a.Url) { 'GRAVADO agora' } else { 'NÃO gravou' })
    }
  } catch { $r.Push = '(não li)' }
  if ($VoltarOnline -and $a.Nome -like 'Estacionamento*') {
    try {
      Api $a.Ip 'set_configuration.fcgi' @{ general = @{ online = '1' }; push_server = @{ push_remote_address = '' } } $s | Out-Null
      $g = Api $a.Ip 'get_configuration.fcgi' @{ general = @('online') } $s
      $r.Modo = $(if ([string]$g.general.online -eq '1') { 'ONLINE (VOLTOU agora)' } else { 'NÃO voltou' }); $r.Push = 'apagado'
    } catch { $r.Modo += ' (não voltou)' }
  }
  if ($Aplicar -and $Standalone -and $a.Url -and $a.Nome -like 'Estacionamento*' -and $online -eq '1') {
    try {
      Api $a.Ip 'set_configuration.fcgi' @{ general = @{ online = '0' } } $s | Out-Null
      $g = Api $a.Ip 'get_configuration.fcgi' @{ general = @('online') } $s
      $r.Modo = $(if ([string]$g.general.online -eq '0') { 'standalone (MUDADO agora; antes online)' } else { 'NÃO mudou' })
    } catch { $r.Modo += ' (não mudou)' }
  }
  if (-not $a.Url -and $a.Nome -like 'Catraca*') { $obs += 'não está cadastrada no CRM' }
  if (-not $a.Url -and $a.Nome -notlike 'Catraca*') { $obs += 'não está cadastrado no CRM' }
  if ($a.Nome -like 'Estacionamento*' -and $online -eq '1') { $obs += 'em modo ONLINE: outro sistema decide; para o QR do CRM abrir use -Aplicar -Standalone' }
  $r.Resultado = $(if ($obs) { $obs -join '; ' } else { 'ok' })
  try { Api $a.Ip 'logout.fcgi' @{} $s | Out-Null } catch { }
  $out += [pscustomobject]$r
}
$senha = $null
$out | Format-Table -AutoSize -Wrap
try { $out | Format-List | Out-File -FilePath (Join-Path $PSScriptRoot 'catracas_saida.txt') -Encoding utf8 } catch { }
Write-Host 'Push "CRM (certo)" = a catraca chama o CRM. Depois disso a tela Catracas e acessos mostra ONLINE em poucos segundos.'
Write-Host 'Se continuar OFFLINE com Push certo: a VLAN 20 precisa sair para a internet (HTTPS para api-crm.amaipark.com, porta 443).'
'''.replace('__LISTA__', '\n'.join(linhas)).replace('__OUTROS__', '\n'.join(f"  {ps_str(d[13])} = {ps_str(d[1])}" for d in devs if d[2] in ('catraca', 'estacionamento') and d not in por_num.values() and d not in por_nome.values())).replace('__DATA__', subprocess.run(['date', '+%d/%m/%Y %H:%M'], capture_output=True, text=True).stdout.strip())
with open(PS1, 'w', encoding='utf-8-sig', newline='\r\n') as f: f.write(ps)
os.chmod(PS1, 0o600)
sem = [c[0] for c in CATRACAS if c[0] not in por_num]
print(f'\nTeste de rede gerado: {PS1}' + (f' (Catraca {", ".join(map(str, sem))} sem endereço: não estão no CRM)' if sem else ''))
print('Baixe e rode num computador do parque que enxerga 192.168.20.x (comando na conversa). Me mande as duas saídas.')
