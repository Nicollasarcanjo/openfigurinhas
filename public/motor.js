/*
 * OpenFigurinhas — motor de figurinhas no navegador (ffmpeg.wasm).
 * Nada é enviado pra servidor nenhum: o arquivo é lido direto do computador do usuário.
 * Expõe window.Motor (o resto da interface é script comum).
 */
import { FFmpeg } from './vendor/ffmpeg-0.12.15/index.js';
import { toBlobURL } from './vendor/ffmpeg-util-0.12.2/index.js';

const CFG = window.CONFIG || {};
const CORE_BASE = CFG.ffmpegCoreBase || 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';

const STICKER = 512;
const THUMB = 160; // miniatura da vitrine (WebP estática, poucos KB)
const WEBP_LIMIT = 500 * 1024; // figurinha animada
const WEBP_STATIC_LIMIT = 100 * 1024; // figurinha estática

let ff = null;
let loading = null;
let logs = [];
let progressCb = null;
const listeners = new Set();

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const fx = (n) => Number(n).toFixed(4);

function emit(state) {
  for (const fn of listeners) fn(state);
}

// ------------------------------------------------------------------ carregar

function load() {
  if (ff) return Promise.resolve(ff);
  if (loading) return loading;
  loading = (async () => {
    emit({ phase: 'download', ratio: 0 });
    const inst = new FFmpeg();
    inst.on('log', ({ message }) => {
      logs.push(message);
      if (logs.length > 400) logs = logs.slice(-200);
    });
    inst.on('progress', ({ progress }) => progressCb && progressCb(clamp(progress, 0, 1)));
    const coreURL = await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, 'text/javascript');
    const wasmURL = await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm', true, ({ received, total }) => {
      emit({ phase: 'download', ratio: total > 0 ? received / total : 0, received });
    });
    emit({ phase: 'init' });
    await inst.load({ coreURL, wasmURL });
    ff = inst;
    emit({ phase: 'ready' });
    return ff;
  })().catch((e) => {
    loading = null;
    emit({ phase: 'error', error: e });
    throw new Error('Não consegui carregar o motor de figurinhas. Confira a internet e tente de novo.');
  });
  return loading;
}

// ------------------------------------------------------------------ arquivos

// Cada arquivo fica montado (WORKERFS) numa pasta própria: o ffmpeg lê direto do File, sem copiar pra memória.
const mounts = new Map(); // dir -> File

async function mount(dir, file) {
  await load();
  if (mounts.get(dir) === file) return `/${dir}/${file.name}`;
  if (mounts.has(dir)) {
    await ff.unmount(`/${dir}`).catch(() => {});
    await ff.deleteDir(`/${dir}`).catch(() => {});
  }
  await ff.createDir(`/${dir}`).catch(() => {});
  await ff.mount('WORKERFS', { files: [file] }, `/${dir}`);
  mounts.set(dir, file);
  return `/${dir}/${file.name}`;
}

async function run(args, what) {
  logs = [];
  const code = await ff.exec(['-hide_banner', ...args]);
  if (code !== 0) {
    const tail = logs.filter((l) => l.trim()).slice(-4).join(' · ');
    console.error(`[motor] ${what} falhou`, logs.slice(-20));
    throw new Error(`Não consegui gerar ${what}. ${tail.slice(-160)}`);
  }
}

async function readOut(name, type) {
  const data = await ff.readFile(name);
  await ff.deleteFile(name).catch(() => {});
  return new Blob([data.buffer], { type });
}

// ------------------------------------------------------------------ analisar

async function probe(dir, file) {
  const p = await mount(dir, file);
  logs = [];
  await ff.exec(['-hide_banner', '-i', p]); // sem saída: só lê o cabeçalho
  const text = logs.join('\n');
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + parseFloat(d[3]) : null;
  const streams = text.split('\n').filter((l) => /Stream #/.test(l));
  const hasVideo = streams.some((l) => /: Video:/.test(l) && !/attached pic/.test(l));
  const hasAudio = streams.some((l) => /: Audio:/.test(l));
  return { duration, hasVideo, hasAudio };
}

// Vídeo/foto num formato que o navegador não mostra (HEVC, MKV, GIF, TIFF…) → MP4/PNG de prévia
async function preview(file, isImage) {
  const p = await mount('v', file);
  if (isImage) {
    await run(['-y', '-i', p, '-frames:v', '1', 'previa.png'], 'a prévia da foto');
    return readOut('previa.png', 'image/png');
  }
  const info = await probe('v', file);
  const args = ['-y', '-i', p, '-t', '60', '-map', '0:v:0'];
  if (info.hasAudio) args.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '96k', '-ac', '2');
  args.push(
    '-vf', "scale=-2:'trunc(min(480,ih)/2)*2',format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-movflags', '+faststart', 'previa.mp4'
  );
  await run(args, 'a prévia do vídeo');
  return readOut('previa.mp4', 'video/mp4');
}

// ------------------------------------------------------------------ filtros

function sanitizeCrop(c = {}) {
  const w = clamp(num(c.w, 1), 0.02, 1);
  const h = clamp(num(c.h, 1), 0.02, 1);
  return { x: clamp(num(c.x, 0), 0, 1 - w), y: clamp(num(c.y, 0), 0, 1 - h), w, h };
}

function videoFilter({ mode, crop, bg, transparent, fps, webp, still }) {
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
  if (!still) f.push(`fps=${fps}`);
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

// ------------------------------------------------------------------ gerar

/*
 * opts: { file, isImage, hasAudio, start, duration, mode, crop, bg, transparent,
 *         audio: { mode, file, start, volume }, formats: ['mp4','webp'], thumb: bool }
 * onProgress(label, ratio)
 */
async function exportSticker(opts, onProgress = () => {}) {
  await load();
  const isImg = !!opts.isImage;
  const src = await mount('v', opts.file);

  const dur = isImg ? clamp(num(opts.duration, 3), 0.5, 5) : clamp(num(opts.duration, 3), 0.2, 5);
  const start = isImg ? 0 : Math.max(0, num(opts.start));
  const mode = opts.mode === 'fit' ? 'fit' : 'crop';
  const bg = /^#?[0-9a-f]{6}$/i.test(String(opts.bg || '')) ? String(opts.bg).replace('#', '') : '000000';
  const transparent = opts.transparent !== false;
  const formats = (opts.formats || []).filter((f) => f === 'mp4' || f === 'webp');
  if (!formats.length) throw new Error('Escolha pelo menos um formato.');

  const a = opts.audio || {};
  const volume = clamp(num(a.volume, 1), 0, 3);
  let audioMode = a.mode;
  let audioSrc = null;
  if (audioMode === 'replace') {
    if (!a.file) throw new Error('Escolha o arquivo de áudio para trocar o som.');
    audioSrc = await mount('a', a.file);
  } else if (audioMode !== 'mute' && opts.hasAudio && !isImg) {
    audioMode = 'original';
  } else {
    audioMode = 'mute';
  }

  const input = isImg
    ? ['-loop', '1', '-framerate', '30', '-t', dur.toFixed(3), '-i', src]
    : ['-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', src];

  const outputs = [];
  let thumb = null;
  const steps = formats.length + (opts.thumb ? 1 : 0);
  let step = 0;
  const track = (label) => {
    const base = step / steps;
    onProgress(label, base);
    progressCb = (r) => onProgress(label, base + r / steps);
  };

  try {
    if (formats.includes('mp4')) {
      track('Gerando MP4…');
      const args = ['-y', ...input];
      if (audioSrc) args.push('-ss', clamp(num(a.start), 0, 1e6).toFixed(3), '-t', dur.toFixed(3), '-i', audioSrc);
      args.push('-map', '0:v:0');
      if (audioMode === 'original') args.push('-map', '0:a:0');
      if (audioMode === 'replace') args.push('-map', '1:a:0');
      if (audioMode === 'mute') args.push('-an');
      else args.push('-af', audioFilter(volume, dur), '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100');
      args.push(
        '-vf', videoFilter({ mode, crop: opts.crop, bg, transparent, fps: 30, webp: false }),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', '-map_metadata', '-1', '-t', dur.toFixed(3), 'saida.mp4'
      );
      await run(args, 'o MP4');
      const blob = await readOut('saida.mp4', 'video/mp4');
      outputs.push({ format: 'mp4', blob, size: blob.size, audio: audioMode !== 'mute', note: audioMode === 'mute' ? 'sem áudio' : 'com áudio' });
      step++;
    }

    if (formats.includes('webp')) {
      track(isImg ? 'Gerando WebP…' : 'Gerando WebP animada…');
      const limit = isImg ? WEBP_STATIC_LIMIT : WEBP_LIMIT;
      // vai baixando qualidade/fps até caber no limite do WhatsApp
      const tries = isImg
        ? [{ q: 90 }, { q: 75 }, { q: 60 }, { q: 45 }, { q: 30 }]
        : [{ fps: 15, q: 70 }, { fps: 12, q: 50 }, { fps: 10, q: 35 }, { fps: 8, q: 20 }];
      let blob = null;
      let used = null;
      for (const t of tries) {
        const args = isImg
          ? ['-y', '-i', src, '-map', '0:v:0', '-an',
            '-vf', videoFilter({ mode, crop: opts.crop, bg, transparent, webp: true, still: true }),
            '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '4', '-q:v', String(t.q),
            '-map_metadata', '-1', 'saida.webp']
          : ['-y', ...input, '-map', '0:v:0', '-an',
            '-vf', videoFilter({ mode, crop: opts.crop, bg, transparent, fps: t.fps, webp: true }),
            '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '4', '-q:v', String(t.q),
            '-loop', '0', '-preset', 'default', '-map_metadata', '-1', '-t', dur.toFixed(3), 'saida.webp'];
        await run(args, 'a WebP');
        blob = await readOut('saida.webp', 'image/webp');
        used = t;
        if (blob.size <= limit) break;
      }
      outputs.push({
        format: 'webp', still: isImg, blob, size: blob.size, limit, fits: blob.size <= limit,
        note: isImg ? `estática · qualidade ${used.q}` : `${used.fps} fps · qualidade ${used.q}`,
      });
      step++;
    }

    if (opts.thumb) {
      // um quadro do meio do trecho, já enquadrado, em 160 px: é o que a vitrine mostra
      track('Gerando miniatura…');
      const seek = isImg ? [] : ['-ss', (start + dur / 2).toFixed(3)];
      await run([
        '-y', ...seek, '-i', src, '-map', '0:v:0', '-an',
        '-vf', `${videoFilter({ mode, crop: opts.crop, bg, transparent, webp: true, still: true })},scale=${THUMB}:${THUMB}:flags=lanczos`,
        '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '6', '-q:v', '60',
        '-map_metadata', '-1', 'mini.webp',
      ], 'a miniatura');
      thumb = await readOut('mini.webp', 'image/webp');
      step++;
    }
  } finally {
    progressCb = null;
  }
  onProgress('Pronto', 1);
  return { outputs, thumb, duration: dur, audioMode };
}

window.Motor = {
  load,
  probe: (file) => probe('v', file),
  probeAudio: (file) => probe('a', file),
  preview,
  exportSticker,
  onState: (fn) => listeners.add(fn),
  get ready() { return !!ff; },
};
window.dispatchEvent(new Event('motor-pronto'));
