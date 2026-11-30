@echo off
title Servidor Comprobantes v2.0
cd /d "%~dp0"
echo ====================================================
echo  Iniciando Servidor Comprobantes v2.0 (Puerto 8085)
echo ====================================================
start "" http://localhost:8085/
node server.js
pause
