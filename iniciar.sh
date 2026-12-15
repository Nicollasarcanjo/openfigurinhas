#!/usr/bin/env bash
# OpenFigurinhas — macOS / Linux
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js não encontrado. Instale em https://nodejs.org"
  exit 1
fi

if [ ! -d node_modules/ffmpeg-static ]; then
  echo "Primeira vez: instalando o ffmpeg (só acontece uma vez)..."
  npm install --no-fund --no-audit
fi

exec node server.js
