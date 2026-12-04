@echo off
REM Instala o agente do caixa: abre sozinho quando o Windows liga, SEM janela (icone perto do relogio).
cd /d "%~dp0"
where node >nul 2>nul || ( echo Instale o Node.js LTS em https://nodejs.org e rode de novo. & pause & exit /b 1 )
REM tira o atalho antigo (que abria a janela preta)
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Agente do caixa AMAI.lnk" >nul 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Agente do caixa AMAI.lnk'); $s.TargetPath=$env:WINDIR+'\System32\wscript.exe'; $s.Arguments='\"%~dp0iniciar-oculto.vbs\"'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0agente.ico'; $s.Save()"
REM se a janela antiga estiver aberta, feche ela antes; agora abre o novo
start "" wscript.exe "%~dp0iniciar-oculto.vbs"
echo.
echo Pronto: o agente esta rodando (icone perto do relogio) e abre sozinho quando o Windows ligar.
echo Clique com o botao direito no icone para "Copiar token".
pause
