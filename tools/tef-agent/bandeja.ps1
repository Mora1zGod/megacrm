# =============================================================================
# Agente do caixa AMAI Park — ícone perto do relógio do Windows (sem janela aberta).
# Abre o agent.js escondido, reabre sozinho se ele parar e mostra um ícone com menu:
#   Copiar token · Ver registro · Reiniciar o agente
# Não tem "Sair" de propósito (funcionário não fecha sem querer). Para parar: Gerenciador de Tarefas → node.exe / powershell.exe.
# =============================================================================
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $dir

# um só por computador
$created = $false
$mutex = [System.Threading.Mutex]::new($true, 'Local\AgenteCaixaAMAI', [ref]$created)
if (-not $created) { exit }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
$icon = New-Object System.Windows.Forms.NotifyIcon
if (Test-Path "$dir\agente.ico") { $icon.Icon = New-Object System.Drawing.Icon("$dir\agente.ico") } else { $icon.Icon = [System.Drawing.SystemIcons]::Application }
$icon.Visible = $true
$script:proc = $null

function PortaOcupada {
  $c = New-Object Net.Sockets.TcpClient
  try { $r = $c.BeginConnect('127.0.0.1', 7171, $null, $null); $ok = $r.AsyncWaitHandle.WaitOne(500); if ($ok) { $c.EndConnect($r) }; return $ok } catch { return $false } finally { $c.Close() }
}
function Iniciar {
  if (-not $node) { $icon.Text = 'Agente do caixa: instale o Node.js (nodejs.org)'; return }
  if ($script:proc -and -not $script:proc.HasExited) { return }
  if (PortaOcupada) { $icon.Text = 'Agente do caixa: já está aberto em outra janela'; return }
  $script:proc = Start-Process -FilePath $node -ArgumentList 'agent.js' -WorkingDirectory $dir -WindowStyle Hidden -PassThru
  $icon.Text = 'Agente do caixa AMAI: funcionando'
}
function Parar { if ($script:proc -and -not $script:proc.HasExited) { try { $script:proc.Kill() } catch {} ; Start-Sleep -Milliseconds 500 } }

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$titulo = $menu.Items.Add('Agente do caixa AMAI Park'); $titulo.Enabled = $false
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$copiar = $menu.Items.Add('Copiar token (colar no CRM)')
$copiar.add_Click({
  try {
    $t = (Get-Content "$dir\config.json" -Raw | ConvertFrom-Json).token
    if ($t) { [System.Windows.Forms.Clipboard]::SetText($t); $icon.ShowBalloonTip(3000, 'Agente do caixa', 'Token copiado. Cole no CRM: Configurações → Agente do caixa.', 'Info') }
  } catch { $icon.ShowBalloonTip(3000, 'Agente do caixa', 'O agente ainda não criou o token. Espere uns segundos.', 'Warning') }
})
$verlog = $menu.Items.Add('Ver registro')
$verlog.add_Click({ if (Test-Path "$dir\agent.log") { Start-Process notepad.exe "$dir\agent.log" } })
$reiniciar = $menu.Items.Add('Reiniciar o agente')
$reiniciar.add_Click({ Parar; Iniciar; $icon.ShowBalloonTip(2000, 'Agente do caixa', 'Agente reiniciado.', 'Info') })
$icon.ContextMenuStrip = $menu
$icon.add_DoubleClick({ $copiar.PerformClick() })

Iniciar
$icon.ShowBalloonTip(3000, 'Agente do caixa AMAI', 'Funcionando aqui perto do relógio (impressora e TEF).', 'Info')

# vigia: se o agente parar, abre de novo
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({ if (-not $script:proc -or $script:proc.HasExited) { Iniciar } })
$timer.Start()

[System.Windows.Forms.Application]::Run()
