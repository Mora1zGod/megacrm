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
#
# O .ps1 leva o endereço Push (secreto) de cada catraca: fica só no /root (permissão 600) e no seu computador.
# Nada aqui mostra token, senha ou endereço Push na tela. Faciais da portaria: só entram no teste de rede (não são cadastradas).
# =============================================================================
import os, re, subprocess, sys

APLICAR = '--aplicar' in sys.argv
REENVIAR = '--reenviar' in sys.argv
COM_TESTES = '--com-testes' in sys.argv   # cadastra Catraca 1–6 mesmo existindo as catracas de teste (que ficam como estão)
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
FACIAIS = [('Facial Portaria 20', '192.168.20.20'), ('Facial Portaria 22', '192.168.20.22'), ('Facial Portaria 24', '192.168.20.24'), ('Facial Portaria 26', '192.168.20.26')]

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
for n, ip in FACIAIS:
    linhas.append(f"  @{{ Nome = {ps_str(n)}; Ip = {ps_str(ip)}; Serial = ''; Firmware = ''; Url = ''; Periodo = '' }}")
ps = r'''# =============================================================================
# Teste de rede das catracas Control iD (gerado pelo CRM em __DATA__) — AMAI PARK
# Rode num computador que enxerga a VLAN 20 (192.168.20.x):
#     powershell -ExecutionPolicy Bypass -File catracas_rede.ps1            -> só confere (nada muda nos aparelhos)
#     powershell -ExecutionPolicy Bypass -File catracas_rede.ps1 -Aplicar   -> grava o endereço Push do CRM nas catracas que estão diferentes
#                                                                           e acerta a hora das catracas pela hora deste computador
#     ... -Aplicar -HoraPortaria                                             -> também acerta a hora das faciais da portaria
# ESTE ARQUIVO É SECRETO: tem o endereço Push de cada catraca. Não mande para ninguém. A senha é pedida na hora e não fica salva.
# =============================================================================
param([switch]$Aplicar, [switch]$HoraPortaria)
$ErrorActionPreference = 'Stop'
$aparelhos = @(
__LISTA__
)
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
  $r = [ordered]@{ Aparelho = $a.Nome; IP = $a.Ip; Rede = ''; Login = ''; Serial = ''; Firmware = ''; Hora = ''; Push = ''; Resultado = '' }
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
      if ($Aplicar -and [math]::Abs($dif) -gt 2 -and ($a.Nome -like 'Catraca*' -or $HoraPortaria)) {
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
  if (-not $a.Url -and $a.Nome -like 'Catraca*') { $obs += 'não está cadastrada no CRM' }
  if (-not $a.Url -and $a.Nome -notlike 'Catraca*') { $obs += 'portaria: fora do sistema de ingressos' }
  $r.Resultado = $(if ($obs) { $obs -join '; ' } else { 'ok' })
  try { Api $a.Ip 'logout.fcgi' @{} $s | Out-Null } catch { }
  $out += [pscustomobject]$r
}
$senha = $null
$out | Format-Table -AutoSize -Wrap
Write-Host 'Push "CRM (certo)" = a catraca chama o CRM. Depois disso a tela Catracas e acessos mostra ONLINE em poucos segundos.'
Write-Host 'Se continuar OFFLINE com Push certo: a VLAN 20 precisa sair para a internet (HTTPS para api-crm.amaipark.com, porta 443).'
'''.replace('__LISTA__', '\n'.join(linhas)).replace('__OUTROS__', '\n'.join(f"  {ps_str(d[13])} = {ps_str(d[1])}" for d in devs if d[2] in ('catraca', 'estacionamento') and d not in por_num.values())).replace('__DATA__', subprocess.run(['date', '+%d/%m/%Y %H:%M'], capture_output=True, text=True).stdout.strip())
with open(PS1, 'w', encoding='utf-8-sig', newline='\r\n') as f: f.write(ps)
os.chmod(PS1, 0o600)
sem = [c[0] for c in CATRACAS if c[0] not in por_num]
print(f'\nTeste de rede gerado: {PS1}' + (f' (Catraca {", ".join(map(str, sem))} sem endereço: não estão no CRM)' if sem else ''))
print('Baixe e rode num computador do parque que enxerga 192.168.20.x (comando na conversa). Me mande as duas saídas.')
