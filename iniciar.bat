@echo off
chcp 65001 >nul
title OpenFigurinhas
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js nao encontrado.
  echo  Instale a versao LTS em https://nodejs.org e abra este arquivo de novo.
  echo.
  start "" https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules\ffmpeg-static" (
  echo.
  echo  Primeira vez: instalando o ffmpeg ^(so acontece uma vez^)...
  echo.
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo.
    echo  Falhou ao instalar. Confira sua internet e tente de novo.
    pause
    exit /b 1
  )
)

node server.js
pause
