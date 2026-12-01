@echo off
rem Para o Comando Casa 3D e o tunel
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hub\parar.ps1"
echo Comando Casa 3D parado.
timeout /t 2 >nul

