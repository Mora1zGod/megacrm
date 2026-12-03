@echo off
REM Agente TEF do PDV AMAI Park (Getcard/Scope). Coloque um atalho deste arquivo em shell:startup para abrir com o Windows.
cd /d "%~dp0"
title Agente TEF - PDV AMAI Park
node agent.js
pause
