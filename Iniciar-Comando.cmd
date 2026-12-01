@echo off
rem Arranca o Comando Casa 3D escondido (se ja estiver a correr, so abre a casa no navegador)
cd /d "%~dp0"
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath node -ArgumentList 'hub\server.mjs','--open' -WorkingDirectory '%~dp0' -WindowStyle Hidden"

