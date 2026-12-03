@echo off
REM Agente do caixa AMAI Park: impressora termica (direto) + TEF Getcard/Scope.
REM Para abrir junto com o Windows, rode iniciar-com-windows.bat uma vez.
cd /d "%~dp0"
title Agente do caixa - PDV AMAI Park
where node >nul 2>nul || ( echo Instale o Node.js LTS em https://nodejs.org e abra de novo. & pause & exit /b 1 )
node agent.js
pause
