#!/usr/bin/env node
'use strict';

/*
 * OpenFigurinhas — servidor local.
 * Recebe o vídeo, corta o trecho escolhido com ffmpeg e gera:
 *   - MP4 512x512 com áudio (até 5 s) → vira figurinha com som no editor do WhatsApp
 *   - WebP animada 512x512 ≤ 500 KB  → figurinha animada (sem som) direto no WhatsApp Web/Desktop
 * Tudo roda em 127.0.0.1; nenhum arquivo sai do computador.
 */

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const TMP_DIR = path.join(ROOT, '.tmp');
const OUT_DIR = path.join(ROOT, 'exportadas');
const BASE_PORT = Number(process.env.PORT) || 3737;
const MAX_UPLOAD = 1024 * 1024 * 1024; // 1 GB
const MAX_DUR = 10; // o app limita a 5 s; aqui é só uma trava de segurança
const STICKER = 512;
const WEBP_LIMIT = 500 * 1024; // limite do WhatsApp para figurinha animada

const FFMPEG = resolveFfmpeg();
const media = new Map(); // id -> { id, file, name, duration, hasVideo, hasAudio }

function resolveFfmpeg() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    const p = require('ffmpeg-static');
    if (p && fs.existsSync(p)) return p;
  } catch (_) { /* sem ffmpeg-static: usa o do PATH */ }
  return 'ffmpeg';
}

// ---------------------------------------------------------------- ffmpeg

function runFfmpeg(args, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(FFMPEG, ['-hide_banner', '-nostdin', ...args], { windowsHide: true });
    } catch (e) {
      return reject(e);
    }
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d;
      if (stderr.length > 200000) stderr = stderr.slice(-100000);
    });
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    proc.on('error', (e) => {
      clearTimeout(timer);
      if (e.code === 'ENOENT') e.message = 'ffmpeg não encontrado. Rode "npm install" de novo.';
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

async function ffmpegOrThrow(args, what) {
  const { code, stderr } = await runFfmpeg(args);
  if (code !== 0) {
    const tail = stderr.trim().split('\n').slice(-6).join('\n');
    console.error(`[ffmpeg] ${what} falhou:\n${tail}`);
    throw httpError(500, `Não consegui gerar ${what}. Detalhe: ${tail.split('\n').pop()}`);
  }
}

async function probe(file) {
  const { stderr } = await runFfmpeg(['-i', file]);
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + parseFloat(d[3]) : null;
  const streams = stderr.split('\n').filter((l) => /Stream #/.test(l));
  const hasVideo = streams.some((l) => /: Video:/.test(l) && !/attached pic/.test(l));
  const hasAudio = streams.some((l) => /: Audio:/.test(l));
  return { duration, hasVideo, hasAudio };
}

// ---------------------------------------------------------------- helpers

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(httpError(413, 'Requisição grande demais.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (_) {
        reject(httpError(400, 'JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

const num = (v, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fx = (n) => Number(n).toFixed(4);

function slug(s) {
  const out = String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return out || 'figurinha';
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
};
const mimeOf = (f) => MIME[path.extname(f).toLowerCase()] || 'application/octet-stream';

function serveFile(req, res, file, extraHeaders = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { error: 'Arquivo não encontrado.' });
    const headers = {
      'Content-Type': mimeOf(file),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    };
    const range = req.headers.range;
    const m = range && /bytes=(\d*)-(\d*)/.exec(range);
    if (m && (m[1] || m[2])) {
      let start;
      let end;
      if (!m[1]) {
        start = Math.max(0, st.size - Number(m[2]));
        end = st.size - 1;
      } else {
        start = Number(m[1]);
        end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      }
      if (start >= st.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function detached(cmd, args, opts = {}) {
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, ...opts });
    p.on('error', () => {});
    p.unref();
    return true;
  } catch (_) {
    return false;
  }
}

function openInBrowser(url) {
  if (process.platform === 'win32') return detached('cmd', ['/c', 'start', '""', url], { windowsVerbatimArguments: true });
  if (process.platform === 'darwin') return detached('open', [url]);
  return detached('xdg-open', [url]);
}

function exportedFile(name) {
  const base = path.basename(String(name || ''));
  const file = path.join(OUT_DIR, base);
  if (!base || !fs.existsSync(file)) throw httpError(404, 'Figurinha não encontrada na pasta exportadas.');
  return file;
}

// ---------------------------------------------------------------- filtros

function sanitizeCrop(c = {}) {
  let w = clamp(num(c.w, 1), 0.02, 1);
  let h = clamp(num(c.h, 1), 0.02, 1);
  const x = clamp(num(c.x, 0), 0, 1 - w);
  const y = clamp(num(c.y, 0), 0, 1 - h);
  return { x, y, w, h };
}

function videoFilter({ mode, crop, bg, transparent, fps, webp }) {
  const f = [];
  if (mode === 'fit') {
    f.push(`scale=${STICKER}:${STICKER}:force_original_aspect_ratio=decrease:flags=lanczos`, 'setsar=1');
    if (webp && transparent) f.push('format=rgba', `pad=${STICKER}:${STICKER}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`);
    else f.push(`pad=${STICKER}:${STICKER}:(ow-iw)/2:(oh-ih)/2:color=0x${bg}`);
  } else {
    const c = sanitizeCrop(crop);
    f.push(
      `crop=w=trunc(iw*${fx(c.w)}/2)*2:h=trunc(ih*${fx(c.h)}/2)*2:x=trunc(iw*${fx(c.x)}):y=trunc(ih*${fx(c.y)})`,
      `scale=${STICKER}:${STICKER}:flags=lanczos`,
      'setsar=1'
    );
  }
  f.push(`fps=${fps}`);
  if (!webp) f.push('format=yuv420p');
  return f.join(',');
}

function audioFilter(volume, dur) {
  const fade = Math.min(0.15, dur / 4);
  return [
    `volume=${volume.toFixed(2)}`,
    'apad',
    `atrim=0:${dur.toFixed(3)}`,
    'afade=t=in:d=0.03',
    `afade=t=out:st=${(dur - fade).toFixed(3)}:d=${fade.toFixed(3)}`,
  ].join(',');
}

// ---------------------------------------------------------------- rotas

async function handleUpload(req, res) {
  const rawName = req.headers['x-filename'] ? decodeURIComponent(String(req.headers['x-filename'])) : 'arquivo';
  let ext = path.extname(rawName).toLowerCase();
  if (!/^\.[a-z0-9]{1,5}$/.test(ext)) ext = '.bin';
  const id = crypto.randomBytes(8).toString('hex');
  const file = path.join(TMP_DIR, id + ext);

  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(file);
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_UPLOAD) {
        req.unpipe(ws);
        ws.destroy();
        req.destroy();
        reject(httpError(413, 'Arquivo grande demais (máx. 1 GB).'));
      }
    });
    req.on('error', reject);
    ws.on('error', reject);
    ws.on('finish', resolve);
    req.pipe(ws);
  });

  const info = await probe(file);
  if (!info.hasVideo && !info.hasAudio) {
    await fsp.unlink(file).catch(() => {});
    throw httpError(400, 'Esse arquivo não parece ser vídeo nem áudio.');
  }
  const item = { id, file, name: rawName, ...info };
  media.set(id, item);
  json(res, 200, { id, name: rawName, ...info, url: `/media/${id}` });
}

// Converte para um MP4 leve que qualquer navegador toca (HEVC, GIF, MKV etc.)
async function handlePreview(res, id) {
  const src = media.get(id);
  if (!src) throw httpError(404, 'Vídeo não encontrado. Carregue de novo.');
  const pid = `${id}p`;
  if (!media.has(pid)) {
    const out = path.join(TMP_DIR, `${pid}.mp4`);
    const args = ['-y', '-i', src.file, '-map', '0:v:0'];
    if (src.hasAudio) args.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k', '-ac', '2');
    args.push(
      '-vf', "scale=-2:'trunc(min(720,ih)/2)*2',format=yuv420p",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26',
      '-movflags', '+faststart', out
    );
    await ffmpegOrThrow(args, 'a prévia do vídeo');
    const info = await probe(out);
    media.set(pid, { id: pid, file: out, name: src.name, ...info });
  }
  const p = media.get(pid);
  json(res, 200, { id: pid, url: `/media/${pid}`, duration: p.duration });
}

async function handleExport(req, res) {
  const b = await readJson(req);
  const src = media.get(String(b.videoId || ''));
  if (!src || !src.hasVideo) throw httpError(404, 'Vídeo não encontrado. Carregue de novo.');

  const total = src.duration || Infinity;
  const start = clamp(num(b.start), 0, Number.isFinite(total) ? Math.max(0, total - 0.1) : 1e9);
  let dur = clamp(num(b.duration, 3), 0.2, MAX_DUR);
  if (Number.isFinite(total)) dur = Math.max(0.2, Math.min(dur, total - start));

  const mode = b.mode === 'fit' ? 'fit' : 'crop';
  const bg = /^#?[0-9a-f]{6}$/i.test(String(b.bg || '')) ? String(b.bg).replace('#', '') : '000000';
  const transparent = b.transparent !== false;
  const formats = Array.isArray(b.formats) ? b.formats.filter((f) => f === 'mp4' || f === 'webp') : ['mp4', 'webp'];
  if (!formats.length) throw httpError(400, 'Escolha pelo menos um formato.');

  // áudio
  const a = b.audio || {};
  const volume = clamp(num(a.volume, 1), 0, 3);
  let audioInput = null; // { file, start }
  let audioMode = a.mode;
  if (audioMode === 'replace') {
    const am = media.get(String(a.id || ''));
    if (!am || !am.hasAudio) throw httpError(400, 'Escolha o arquivo de áudio para trocar o som.');
    audioInput = { file: am.file, start: clamp(num(a.start), 0, am.duration || 1e9) };
  } else if (audioMode !== 'mute' && src.hasAudio) {
    audioMode = 'original';
  } else {
    audioMode = 'mute';
  }

  await fsp.mkdir(OUT_DIR, { recursive: true });
  const base = `${slug(b.name)}-${stamp()}`;
  const outputs = [];
  const input = ['-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', src.file];

  if (formats.includes('mp4')) {
    const out = path.join(OUT_DIR, `${base}.mp4`);
    const args = ['-y', ...input];
    if (audioInput) args.push('-ss', audioInput.start.toFixed(3), '-t', dur.toFixed(3), '-i', audioInput.file);
    args.push('-map', '0:v:0');
    if (audioMode === 'original') args.push('-map', '0:a:0');
    if (audioMode === 'replace') args.push('-map', '1:a:0');
    if (audioMode === 'mute') args.push('-an');
    else args.push('-af', audioFilter(volume, dur), '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100');
    args.push(
      '-vf', videoFilter({ mode, crop: b.crop, bg, transparent, fps: 30, webp: false }),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '-map_metadata', '-1', '-t', dur.toFixed(3), out
    );
    await ffmpegOrThrow(args, 'o MP4');
    const st = await fsp.stat(out);
    outputs.push({
      format: 'mp4',
      file: path.basename(out),
      url: `/exportadas/${encodeURIComponent(path.basename(out))}`,
      size: st.size,
      audio: audioMode !== 'mute',
      note: audioMode === 'mute' ? 'sem áudio' : 'com áudio',
    });
  }

  if (formats.includes('webp')) {
    const out = path.join(OUT_DIR, `${base}.webp`);
    // vai baixando qualidade/fps até caber em 500 KB
    const tries = [
      { fps: 15, q: 75 }, { fps: 15, q: 60 }, { fps: 12, q: 50 },
      { fps: 10, q: 40 }, { fps: 10, q: 28 }, { fps: 8, q: 20 },
    ];
    let used = null;
    let size = 0;
    for (const t of tries) {
      const args = [
        '-y', ...input, '-map', '0:v:0', '-an',
        '-vf', videoFilter({ mode, crop: b.crop, bg, transparent, fps: t.fps, webp: true }),
        '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '6', '-q:v', String(t.q),
        '-loop', '0', '-preset', 'default', '-map_metadata', '-1', '-t', dur.toFixed(3), out,
      ];
      await ffmpegOrThrow(args, 'a WebP');
      size = (await fsp.stat(out)).size;
      used = t;
      if (size <= WEBP_LIMIT) break;
    }
    outputs.push({
      format: 'webp',
      file: path.basename(out),
      url: `/exportadas/${encodeURIComponent(path.basename(out))}`,
      size,
      fits: size <= WEBP_LIMIT,
      note: `${used.fps} fps · qualidade ${used.q}`,
    });
  }

  console.log(`[export] ${base} (${dur.toFixed(1)} s, áudio: ${audioMode}) → ${outputs.map((o) => o.format).join(', ')}`);
  json(res, 200, { outputs, duration: dur, folder: OUT_DIR });
}

async function handleAction(req, res, action) {
  const b = action === 'abrir-pasta' ? {} : await readJson(req);
  const win = process.platform === 'win32';

  if (action === 'abrir-pasta') {
    await fsp.mkdir(OUT_DIR, { recursive: true });
    const ok = win ? detached('explorer.exe', [OUT_DIR]) : detached(process.platform === 'darwin' ? 'open' : 'xdg-open', [OUT_DIR]);
    return json(res, ok ? 200 : 500, ok ? { ok } : { error: 'Não consegui abrir a pasta.' });
  }

  const file = exportedFile(b.file);

  if (action === 'revelar') {
    let ok;
    if (win) ok = detached('explorer.exe', [`/select,"${file}"`], { windowsVerbatimArguments: true });
    else if (process.platform === 'darwin') ok = detached('open', ['-R', file]);
    else ok = detached('xdg-open', [OUT_DIR]);
    return json(res, ok ? 200 : 500, ok ? { ok } : { error: 'Não consegui abrir a pasta.' });
  }

  if (action === 'copiar') {
    if (!win) throw httpError(501, 'Copiar o arquivo só funciona no Windows. Use "Mostrar na pasta" e arraste.');
    const ps = `Set-Clipboard -LiteralPath '${file.replace(/'/g, "''")}'`;
    const { code } = await new Promise((resolve) => {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
      p.on('error', () => resolve({ code: 1 }));
      p.on('close', (c) => resolve({ code: c }));
    });
    if (code !== 0) throw httpError(500, 'Não consegui copiar o arquivo.');
    return json(res, 200, { ok: true });
  }

  throw httpError(404, 'Ação desconhecida.');
}

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);

  if (req.method === 'POST' && p === '/api/upload') return handleUpload(req, res);
  if (req.method === 'POST' && p === '/api/export') return handleExport(req, res);
  if (req.method === 'POST' && p.startsWith('/api/preview/')) return handlePreview(res, p.slice('/api/preview/'.length));
  if (req.method === 'POST' && p.startsWith('/api/acao/')) return handleAction(req, res, p.slice('/api/acao/'.length));
  if (req.method === 'GET' && p === '/api/status') return json(res, 200, { ok: true, ffmpeg: FFMPEG, platform: process.platform });

  if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, 'Método não permitido.');

  if (p.startsWith('/media/')) {
    const item = media.get(p.slice('/media/'.length));
    if (!item) throw httpError(404, 'Mídia não encontrada.');
    return serveFile(req, res, item.file);
  }
  if (p.startsWith('/exportadas/')) {
    const file = exportedFile(p.slice('/exportadas/'.length));
    const extra = url.searchParams.has('baixar')
      ? { 'Content-Disposition': `attachment; filename="${path.basename(file)}"` }
      : {};
    return serveFile(req, res, file, extra);
  }

  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) throw httpError(403, 'Proibido.');
  return serveFile(req, res, file);
}

// ---------------------------------------------------------------- start

async function main() {
  await fsp.mkdir(OUT_DIR, { recursive: true });
  await fsp.rm(TMP_DIR, { recursive: true, force: true }).catch(() => {});
  await fsp.mkdir(TMP_DIR, { recursive: true });

  const server = http.createServer((req, res) => {
    route(req, res).catch((e) => {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      if (!res.headersSent) json(res, status, { error: e.message || 'Erro inesperado.' });
      else res.end();
    });
  });
  server.requestTimeout = 0;

  let port = BASE_PORT;
  const listen = () =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

  for (;;) {
    try {
      await listen();
      break;
    } catch (e) {
      if (e.code === 'EADDRINUSE' && port < BASE_PORT + 20) port++;
      else throw e;
    }
  }

  const url = `http://localhost:${port}`;
  console.log('');
  console.log('  OpenFigurinhas rodando em ' + url);
  console.log('  Figurinhas salvas em ' + OUT_DIR);
  console.log('  (feche esta janela para encerrar)');
  console.log('');
  if (!process.argv.includes('--no-open')) openInBrowser(url);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
