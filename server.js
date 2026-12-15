#!/usr/bin/env node
'use strict';

/*
 * OpenFigurinhas — servidor de desenvolvimento.
 * O site é 100% estático (pasta public/): as figurinhas são feitas no navegador com ffmpeg.wasm
 * e a biblioteca pública fica no Supabase. Este arquivo só serve a pasta public/ pra testar
 * localmente; em produção quem serve é o Cloudflare Pages (ou qualquer hospedagem estática).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PUBLIC_DIR = path.join(__dirname, 'public');
const BASE_PORT = Number(process.env.PORT) || 3737;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método não permitido.');
  let p;
  try {
    p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (_) {
    return send(res, 400, 'Endereço inválido.');
  }
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Proibido.');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Não encontrado.');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

function openInBrowser(url) {
  const [cmd, args, opts] = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '""', url], { windowsVerbatimArguments: true }]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url], {}];
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, ...opts });
    p.on('error', () => {});
    p.unref();
  } catch (_) { /* sem navegador */ }
}

let port = BASE_PORT;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && port < BASE_PORT + 20) {
    port++;
    server.listen(port, '127.0.0.1');
  } else {
    console.error(e);
    process.exit(1);
  }
});
server.on('listening', () => {
  const url = `http://localhost:${port}`;
  console.log('');
  console.log('  OpenFigurinhas rodando em ' + url);
  console.log('  (servidor só de desenvolvimento; feche esta janela para encerrar)');
  console.log('');
  if (!process.argv.includes('--no-open')) openInBrowser(url);
});
server.listen(port, '127.0.0.1');
