@echo off
REM Cria um atalho do agente na pasta "Inicializar" do Windows (abre sozinho quando o computador liga).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Agente do caixa AMAI.lnk'); $s.TargetPath='%~dp0iniciar.bat'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Save()"
echo Pronto: o agente vai abrir sozinho quando o Windows ligar.
pause
