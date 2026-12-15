'use strict';

/* OpenFigurinhas — interface */

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = (n, d = 1) => `${Number(n).toFixed(d).replace('.', ',')} s`;
const kb = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.round(b / 1024)} KB`);

const MAX_DUR = 5; // WhatsApp guarda até 5 s de áudio em figurinha feita de vídeo
const MIN_DUR = 0.3;

const S = {
  video: null, // { file, url, name, isImage, isGif, hasAudio }
  kind: 'video', // 'video' | 'image'
  imgPlaying: false,
  vis: 'privada',
  W: 0, H: 0, duration: 0,
  start: 0, dur: 3,
  mode: 'crop', cx: 0.5, cy: 0.5, zoom: 1,
  bg: '#000000', transparent: true,
  audioMode: 'original', audio: null, audioStart: 0, vol: 1,
  lastOutputs: [],
};

const video = $('#video');
const photo = $('#photo');
const srcEl = () => (S.kind === 'image' ? photo : video);
const isPlaying = () => (S.kind === 'image' ? S.imgPlaying : !video.paused);
const audioEl = new Audio();
audioEl.preload = 'auto';
const stage = $('#stage');
const cropEl = $('#crop');
const timeline = $('#timeline');
const sel = $('#sel');
const playhead = $('#playhead');
const pctx = $('#previewCanvas').getContext('2d');

// ------------------------------------------------------------------ utilidades

let toastTimer;
function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), error ? 5000 : 2600);
}

function busy(on, label = 'Gerando figurinha…', ratio = null) {
  $('#busy').hidden = !on;
  $('#busyLabel').textContent = label;
  const bar = $('#busyBar');
  bar.hidden = ratio == null;
  if (ratio != null) bar.firstElementChild.style.width = `${Math.round(clamp(ratio, 0, 1) * 100)}%`;
}

function loadInto(el, url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      el.removeEventListener('loadeddata', onOk);
      el.removeEventListener('error', onErr);
      clearTimeout(timer);
      ok ? resolve() : reject(new Error('não tocou'));
    };
    const onOk = () => finish(true);
    const onErr = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    el.addEventListener('loadeddata', onOk);
    el.addEventListener('error', onErr);
    el.src = url;
    el.load();
  });
}

function loadImg(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('não abriu')), timeoutMs);
    photo.onload = () => { clearTimeout(timer); photo.naturalWidth ? resolve() : reject(new Error('sem imagem')); };
    photo.onerror = () => { clearTimeout(timer); reject(new Error('não abriu')); };
    photo.src = url;
  });
}

const once = (el, ev) => new Promise((r) => el.addEventListener(ev, r, { once: true }));

// URLs locais (blob:) dos arquivos abertos; liberadas quando troca de arquivo
const blobUrls = { video: [], audio: [], out: [] };
function localUrl(group, blob) {
  const u = URL.createObjectURL(blob);
  blobUrls[group].push(u);
  return u;
}
function freeUrls(group) {
  blobUrls[group].forEach((u) => URL.revokeObjectURL(u));
  blobUrls[group] = [];
}

// ------------------------------------------------------------------ motor (ffmpeg no navegador)

function motor() {
  return window.Motor
    ? Promise.resolve(window.Motor)
    : new Promise((r) => window.addEventListener('motor-pronto', () => r(window.Motor), { once: true }));
}

// Garante o motor carregado. Na primeira vez baixa ~30 MB (depois fica no cache do navegador).
async function ensureMotor(what = 'Preparando') {
  const M = await motor();
  if (M.ready) return M;
  const show = (st) => {
    if (st.phase === 'download') {
      busy(true, `${what}: baixando o motor de figurinhas (só na primeira vez)…`, st.ratio || 0);
    } else if (st.phase === 'init') {
      busy(true, `${what}: iniciando o motor…`, 1);
    }
  };
  M.onState(show);
  show({ phase: 'download', ratio: 0 });
  try {
    await M.load();
  } finally {
    M.onState(() => {});
  }
  return M;
}

// Já começa a baixar o motor em segundo plano quando a pessoa entra na tela de criar
function prefetchMotor() {
  motor().then((M) => M.load()).catch(() => {});
}

// ------------------------------------------------------------------ carregar arquivo

const IMG_EXT = /\.(jpe?g|png|webp|bmp|avif|tiff?|heic|heif)$/i;
const isImageFile = (f) => (f.type ? f.type.startsWith('image/') && f.type !== 'image/gif' : IMG_EXT.test(f.name));

async function openVideo(file) {
  if (currentRoute().page !== 'criar') location.hash = '#/criar';
  if (!file) return;
  if (file.type.startsWith('audio/')) {
    toast('Esse arquivo é só áudio. Escolha uma foto, vídeo ou GIF (o áudio entra depois, em "Trocar").', true);
    return;
  }
  pause();
  const label = $('#upLabel');
  const original = label.textContent;
  showWelcome(true);
  freeUrls('video');
  try {
    const image = isImageFile(file);
    let url = localUrl('video', file);
    let hasAudio = null; // descoberto pelo motor (null = ainda não sei)

    if (image) {
      label.textContent = 'Abrindo foto…';
      try {
        await loadImg(url);
      } catch (_) {
        const M = await ensureMotor('Convertendo a foto');
        busy(true, 'Convertendo a foto pra prévia…');
        url = localUrl('video', await M.preview(file, true));
        await loadImg(url);
      }
      video.removeAttribute('src');
      video.load();
      S.kind = 'image';
      S.W = photo.naturalWidth;
      S.H = photo.naturalHeight;
      S.duration = MAX_DUR; // foto não tem tempo: a duração só vale pro MP4 com som
      hasAudio = false;
    } else {
      label.textContent = 'Abrindo vídeo…';
      try {
        await loadInto(video, url);
        if (!video.videoWidth) throw new Error('sem imagem');
      } catch (_) {
        // GIF, MKV, HEVC… o navegador não toca: o motor gera uma prévia em MP4
        const M = await ensureMotor('Abrindo o vídeo');
        busy(true, 'Convertendo pra prévia (formato que o navegador não toca)…');
        const info = await M.probe(file);
        if (!info.hasVideo) throw new Error('Não achei imagem nesse arquivo.');
        hasAudio = info.hasAudio;
        url = localUrl('video', await M.preview(file, false));
        await loadInto(video, url, 20000);
      }
      photo.removeAttribute('src');
      S.kind = 'video';
      S.W = video.videoWidth;
      S.H = video.videoHeight;
      S.duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      if (/\.gif$/i.test(file.name) || file.type === 'image/gif') hasAudio = false;
    }
    busy(false);

    S.video = { file, url, name: file.name, isImage: image, isGif: /\.gif$/i.test(file.name) || file.type === 'image/gif', hasAudio };
    S.start = 0;
    S.dur = Math.min(3, MAX_DUR, S.duration);
    $('#editor').classList.toggle('is-image', S.kind === 'image');
    S.cx = 0.5;
    S.cy = 0.5;
    S.zoom = 1;
    $('#zoom').value = 1;
    $('#name').value = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 40);

    // cada arquivo novo começa com o som dele (ou sem som / o áudio trocado, se já tiver um)
    S._mp4Touched = false;
    $('#fmtMp4').checked = S.kind === 'video';
    $('#fmtWebp').checked = true;
    applyHasAudio(hasAudio);

    showWelcome(false);
    layout();
    syncAll();
    if (S.kind === 'video') video.currentTime = 0;
    buildThumbs();

    // ainda não sei se o vídeo tem som: o motor descobre em segundo plano
    if (hasAudio == null) {
      const current = S.video;
      motor()
        .then((M) => M.load().then(() => M.probe(file)))
        .then((info) => { if (S.video === current) applyHasAudio(info.hasAudio); })
        .catch(() => {});
    }
  } catch (e) {
    busy(false);
    toast(e.message, true);
  } finally {
    label.textContent = original;
  }
}

// hasAudio: true / false / null (desconhecido → deixa "Original" ligado até saber)
function applyHasAudio(hasAudio) {
  if (S.video) S.video.hasAudio = hasAudio;
  const known = hasAudio !== null && hasAudio !== undefined;
  if (hasAudio || !known) {
    if (!(S.audioMode === 'replace' && S.audio)) S.audioMode = 'original';
  } else if (S.audioMode !== 'replace' || !S.audio) {
    S.audioMode = 'mute';
  }
  $('#segAudio [data-v="original"]').disabled = known && !hasAudio;
  setAudioMode(S.audioMode);
}

function showWelcome(on) {
  $('#welcome').hidden = !on;
  $('#editor').hidden = on;
  $('#btnNovo').hidden = on || !S.video || currentRoute().page !== 'criar';
}

// ------------------------------------------------------------------ miniaturas

let thumbsToken = 0;
async function buildThumbs() {
  const token = ++thumbsToken;
  const canvas = $('#thumbs');
  const dpr = window.devicePixelRatio || 1;
  const w = timeline.clientWidth;
  const h = timeline.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#161b20';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!S.video || !S.duration || S.kind === 'image') return;

  const cellW = clamp(h * (S.W / S.H), 40, 140) * dpr;
  const n = Math.max(1, Math.ceil(canvas.width / cellW));
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.src = S.video.url;
  try {
    await once(v, 'loadeddata');
  } catch (_) { return; }

  for (let i = 0; i < n; i++) {
    if (token !== thumbsToken) return;
    v.currentTime = Math.min(S.duration - 0.05, ((i + 0.5) / n) * S.duration);
    await once(v, 'seeked');
    const dw = cellW;
    const dh = canvas.height;
    const sr = S.W / S.H;
    const dr = dw / dh;
    let sx = 0, sy = 0, sw = S.W, sh = S.H;
    if (sr > dr) { sw = S.H * dr; sx = (S.W - sw) / 2; } else { sh = S.W / dr; sy = (S.H - sh) / 2; }
    ctx.drawImage(v, sx, sy, sw, sh, i * cellW, 0, dw, dh);
  }
  v.removeAttribute('src');
  v.load();
}

// ------------------------------------------------------------------ layout / crop

function videoRect() {
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  const scale = Math.min(sw / S.W, sh / S.H);
  const vw = S.W * scale;
  const vh = S.H * scale;
  return { scale, x: (sw - vw) / 2, y: (sh - vh) / 2, w: vw, h: vh };
}

function side() { return Math.min(S.W, S.H) / S.zoom; }

function clampCrop() {
  const s = side();
  const hx = s / 2 / S.W;
  const hy = s / 2 / S.H;
  S.cx = clamp(S.cx, hx, 1 - hx);
  S.cy = clamp(S.cy, hy, 1 - hy);
}

function cropPx() {
  clampCrop();
  const s = side();
  return { x: S.cx * S.W - s / 2, y: S.cy * S.H - s / 2, s };
}

function cropFractions() {
  const c = cropPx();
  return { x: c.x / S.W, y: c.y / S.H, w: c.s / S.W, h: c.s / S.H };
}

function layout() {
  if (!S.W) return;
  const r = videoRect();
  const c = cropPx();
  cropEl.style.left = `${r.x + c.x * r.scale}px`;
  cropEl.style.top = `${r.y + c.y * r.scale}px`;
  cropEl.style.width = `${c.s * r.scale}px`;
  cropEl.style.height = `${c.s * r.scale}px`;
  stage.classList.toggle('fit', S.mode === 'fit');
}

// arrastar o quadrado
(() => {
  let drag = null;
  cropEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    cropEl.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, cx: S.cx, cy: S.cy };
  });
  cropEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = videoRect();
    S.cx = drag.cx + (e.clientX - drag.x) / r.scale / S.W;
    S.cy = drag.cy + (e.clientY - drag.y) / r.scale / S.H;
    layout();
  });
  const end = () => (drag = null);
  cropEl.addEventListener('pointerup', end);
  cropEl.addEventListener('pointercancel', end);

  stage.addEventListener('wheel', (e) => {
    if (S.mode !== 'crop' || !S.W) return;
    e.preventDefault();
    setZoom(S.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
  }, { passive: false });
})();

function setZoom(z) {
  S.zoom = clamp(z, 1, 4);
  $('#zoom').value = S.zoom;
  $('#zoomLabel').textContent = `${S.zoom.toFixed(1).replace('.', ',')}×`;
  layout();
}

// ------------------------------------------------------------------ timeline

function syncTimeline() {
  if (!S.duration) return;
  const l = (S.start / S.duration) * 100;
  const w = (S.dur / S.duration) * 100;
  sel.style.left = `calc(${l}% - 0px)`;
  sel.style.width = `${w}%`;
  $('#shadeL').style.cssText = `left:0;width:${l}%`;
  $('#shadeR').style.cssText = `left:${l + w}%;right:0`;
  $('#selLabel').textContent = fmt(S.dur);
  $('#inStart').value = S.start.toFixed(1);
  $('#inDur').value = S.dur.toFixed(1);
  $('#inStart').max = Math.max(0, S.duration - MIN_DUR).toFixed(1);
  $('#inDur').max = Math.min(MAX_DUR, S.duration).toFixed(1);
  $('#totalLabel').textContent = S.kind === 'image'
    ? 'foto · a duração vale pro MP4 com som'
    : `vídeo de ${fmt(S.duration)}`;
  document.querySelectorAll('#durChips button').forEach((b) => {
    const d = Number(b.dataset.d);
    b.disabled = d > S.duration + 0.05;
    b.classList.toggle('on', Math.abs(d - S.dur) < 0.05);
  });
  syncAudioRange();
}

function setRange(start, dur, seekTo = 'start') {
  dur = clamp(dur, Math.min(MIN_DUR, S.duration), Math.min(MAX_DUR, S.duration));
  start = clamp(start, 0, Math.max(0, S.duration - dur));
  S.start = start;
  S.dur = dur;
  syncTimeline();
  if (seekTo === 'start') seek(S.start);
  else if (seekTo === 'end') seek(Math.max(S.start, S.start + S.dur - 0.05));
}

function tlTime(e) {
  const r = timeline.getBoundingClientRect();
  return clamp((e.clientX - r.left) / r.width, 0, 1) * S.duration;
}

(() => {
  let drag = null;
  timeline.addEventListener('pointerdown', (e) => {
    if (!S.duration) return;
    e.preventDefault();
    timeline.setPointerCapture(e.pointerId);
    const t = tlTime(e);
    const handle = e.target.dataset && e.target.dataset.h;
    const inSel = e.target === sel || sel.contains(e.target);
    if (handle) drag = { kind: handle, end: S.start + S.dur, start: S.start };
    else if (inSel) drag = { kind: 'move', t0: t, start: S.start };
    else {
      setRange(t - S.dur / 2, S.dur);
      drag = { kind: 'move', t0: t, start: S.start };
    }
  });
  timeline.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const t = tlTime(e);
    if (drag.kind === 'l') {
      const s = clamp(t, Math.max(0, drag.end - MAX_DUR), drag.end - MIN_DUR);
      setRange(s, drag.end - s, 'start');
    } else if (drag.kind === 'r') {
      const end = clamp(t, drag.start + MIN_DUR, Math.min(S.duration, drag.start + MAX_DUR));
      setRange(drag.start, end - drag.start, 'end');
    } else {
      setRange(drag.start + (t - drag.t0), S.dur, 'start');
    }
  });
  const end = () => {
    if (drag && drag.kind === 'r') seek(S.start);
    drag = null;
  };
  timeline.addEventListener('pointerup', end);
  timeline.addEventListener('pointercancel', end);
})();

// ------------------------------------------------------------------ reprodução

function seek(t) {
  if (!S.duration) return;
  if (S.kind === 'video') video.currentTime = clamp(t, 0, S.duration);
  syncAudioPosition();
}

function syncAudioPosition() {
  if (S.kind === 'image') {
    if (S.audio) try { audioEl.currentTime = S.audioStart; } catch (_) { /* carregando */ }
    return;
  }
  if (S.audioMode === 'replace' && S.audio) {
    const off = clamp(video.currentTime - S.start, 0, S.dur);
    try { audioEl.currentTime = S.audioStart + off; } catch (_) { /* ainda carregando */ }
  }
}

function play() {
  if (!S.video) return;
  if (S.kind === 'image') {
    if (S.audioMode !== 'replace' || !S.audio) {
      toast('Foto não tem som. Em "Áudio", use Trocar pra colocar uma música ou meme.');
      return;
    }
    applyAudio();
    syncAudioPosition();
    audioEl.play().catch(() => {});
    S.imgPlaying = true;
    $('#btnPlay').classList.add('playing');
    return;
  }
  if (video.currentTime < S.start - 0.05 || video.currentTime >= S.start + S.dur - 0.05) seek(S.start);
  applyAudio();
  video.play().catch(() => {});
  if (S.audioMode === 'replace' && S.audio) {
    syncAudioPosition();
    audioEl.play().catch(() => {});
  }
  $('#btnPlay').classList.add('playing');
}

function pause() {
  S.imgPlaying = false;
  video.pause();
  audioEl.pause();
  $('#btnPlay').classList.remove('playing');
}

function applyAudio() {
  video.muted = S.audioMode !== 'original';
  video.volume = Math.min(1, S.vol);
  audioEl.volume = Math.min(1, S.vol);
  if (S.audioMode !== 'replace') audioEl.pause();
}

function tick() {
  if (S.video && S.kind === 'image') {
    let t = 0;
    if (S.imgPlaying) {
      t = audioEl.currentTime - S.audioStart;
      if (t >= S.dur - 0.02 || audioEl.ended) { syncAudioPosition(); audioEl.play().catch(() => {}); t = 0; }
    }
    $('#timeLabel').textContent = `${fmt(Math.max(0, t))} / ${fmt(S.dur)}`;
    drawPreview();
  } else if (S.video && S.duration) {
    if (!video.paused && video.currentTime >= S.start + S.dur - 0.02) {
      video.currentTime = S.start;
      syncAudioPosition();
    }
    playhead.style.left = `${(video.currentTime / S.duration) * 100}%`;
    $('#timeLabel').textContent = `${fmt(Math.max(0, video.currentTime - S.start))} / ${fmt(S.dur)}`;
    drawPreview();
  }
  requestAnimationFrame(tick);
}

function drawPreview() {
  const c = pctx.canvas;
  pctx.clearRect(0, 0, c.width, c.height);
  const el = srcEl();
  if (!S.W || (S.kind === 'image' ? !photo.naturalWidth : video.readyState < 2)) return;
  if (S.mode === 'crop') {
    const p = cropPx();
    pctx.drawImage(el, p.x, p.y, p.s, p.s, 0, 0, c.width, c.height);
  } else {
    if (!S.transparent) {
      pctx.fillStyle = S.bg;
      pctx.fillRect(0, 0, c.width, c.height);
    }
    const sc = Math.min(c.width / S.W, c.height / S.H);
    const dw = S.W * sc;
    const dh = S.H * sc;
    pctx.drawImage(el, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
  }
}

// ------------------------------------------------------------------ áudio

function setAudioMode(m) {
  S.audioMode = m;
  document.querySelectorAll('#segAudio button').forEach((b) => b.classList.toggle('on', b.dataset.v === m));
  $('#replaceOpts').hidden = m !== 'replace';
  $('#volRow').hidden = m === 'mute';
  const notes = {
    original: 'Usa o som do próprio trecho do vídeo.',
    replace: 'Usa outro áudio (música, meme, sua voz) no lugar do som do vídeo.',
    mute: 'A figurinha fica sem som.',
  };
  if (S.kind === 'image') notes.mute = 'Vira figurinha sem som. Use "Trocar" pra colocar um áudio.';
  $('#audioNote').textContent = S.video && S.video.hasAudio === false && m === 'original'
    ? `Esse ${S.kind === 'image' ? 'arquivo' : 'vídeo'} não tem som. Use "Trocar" pra colocar um áudio.`
    : notes[m];
  applyAudio();
  if (S.kind === 'image' && m !== 'replace') pause();
  else if (isPlaying()) play();
  syncFormatLabels();
}

function syncAudioRange() {
  const r = $('#audioStart');
  if (!S.audio) {
    r.disabled = true;
    return;
  }
  const max = Math.max(0, (S.audio.duration || 0) - Math.min(S.dur, S.audio.duration || S.dur));
  r.disabled = max <= 0;
  r.max = max.toFixed(2);
  S.audioStart = clamp(S.audioStart, 0, max);
  r.value = S.audioStart;
  $('#audioStartLabel').textContent = fmt(S.audioStart);
}

async function openAudio(file) {
  if (!file) return;
  busy(true, 'Carregando áudio…');
  freeUrls('audio');
  try {
    const url = localUrl('audio', file);
    let duration = null;
    try {
      await loadInto(audioEl, url, 15000);
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) duration = audioEl.duration;
    } catch (_) {
      // o navegador não toca esse formato: o motor confere se tem som e quanto dura
      const M = await ensureMotor('Lendo o áudio');
      const info = await M.probeAudio(file);
      if (!info.hasAudio) throw new Error('Esse arquivo não tem áudio.');
      duration = info.duration;
      toast('O navegador não toca esse áudio na prévia, mas ele vai entrar na figurinha.');
    }
    S.audio = { file, url, name: file.name, duration };
    S.audioStart = 0;
    $('#audioName').textContent = file.name;
    $('#audioName').title = file.name;
    syncAudioRange();
    setAudioMode('replace');
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy(false);
  }
}

// ------------------------------------------------------------------ exportar

let exporting = false;
async function exportSticker() {
  if (!S.video || exporting) return;
  const formats = [];
  if ($('#fmtMp4').checked) formats.push('mp4');
  if ($('#fmtWebp').checked) formats.push('webp');
  const pub = S.vis === 'publica';
  if (pub && !formats.includes('webp')) formats.push('webp'); // a vitrine mostra a WebP
  if (!formats.length) return toast('Marque pelo menos um formato.', true);
  if (S.audioMode === 'replace' && !S.audio) return toast('Escolha o arquivo de áudio primeiro.', true);
  const name = $('#name').value.trim().slice(0, 40);
  const author = $('#author').value.trim().slice(0, 40);
  if (pub && !name) { $('#name').focus(); return toast('Dê um nome pra figurinha antes de publicar.', true); }
  if (pub && !window.Nuvem.configured) return toast('A biblioteca pública ainda não foi configurada (veja config.js).', true);
  try { localStorage.setItem('of-autor', author); } catch (_) { /* sem storage */ }

  pause();
  exporting = true;
  try {
    // vídeo de anúncio antes de salvar: só sai a figurinha se assistir
    if (window.Recompensa) {
      busy(true, 'Carregando anúncio… sua figurinha sai logo depois', null);
      const ad = await window.Recompensa.exibir();
      busy(false);
      if (ad === 'fechado') return toast('Assista o anúncio até o fim pra salvar a figurinha.', true);
    }
    const M = await ensureMotor('Preparando');
    busy(true, 'Gerando figurinha…', 0);
    if (S.video.hasAudio == null && !S.video.isImage) {
      const info = await M.probe(S.video.file);
      applyHasAudio(info.hasAudio);
    }
    const r = await M.exportSticker({
      file: S.video.file,
      isImage: S.kind === 'image',
      hasAudio: !!S.video.hasAudio,
      start: S.start,
      duration: S.dur,
      mode: S.mode,
      crop: cropFractions(),
      bg: S.bg,
      transparent: S.transparent,
      audio: { mode: S.audioMode, file: S.audio && S.audio.file, start: S.audioStart, volume: S.vol },
      formats,
      thumb: pub,
    }, (label, ratio) => busy(true, label, ratio));

    freeUrls('out');
    for (const o of r.outputs) o.url = localUrl('out', o.blob);

    let sticker = null;
    if (pub) {
      busy(true, 'Publicando na biblioteca…', null);
      try {
        sticker = await window.Nuvem.publish({
          name,
          author: author || 'Anônimo',
          kind: S.kind === 'image' ? 'foto' : S.video.isGif ? 'gif' : 'video',
          hasAudio: r.outputs.some((o) => o.format === 'mp4' && o.audio),
          duration: S.kind === 'image' && !formats.includes('mp4') ? null : Number(r.duration.toFixed(2)),
          outputs: r.outputs,
          thumb: r.thumb,
        });
      } catch (e) {
        console.error(e);
        toast(`Não consegui publicar: ${e.message}. A figurinha está pronta pra baixar.`, true);
      }
    }
    showResults({ outputs: r.outputs, name, sticker });
    if (sticker) loadLibrary();
  } catch (e) {
    console.error(e);
    toast(e.message, true);
  } finally {
    exporting = false;
    busy(false);
  }
}

function fileName(name, ext) {
  const base = String(name || 'figurinha')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${base || 'figurinha'}.${ext}`;
}

// ------------------------------------------------------------------ WhatsApp

/*
 * Mandar a figurinha pro WhatsApp. Site nenhum consegue pôr figurinha direto no WhatsApp
 * (isso só app instalado faz), então cada aparelho tem o caminho que funciona:
 *   PC (WhatsApp Web/Desktop): arrastar o .webp pra conversa → vai como figurinha (animada também).
 *   iPhone: copiar a imagem e colar na conversa → o WhatsApp manda como figurinha.
 *   Android: compartilhar o .webp com o WhatsApp.
 *   Com som (todos): o MP4 vira figurinha com som no editor do WhatsApp no celular
 *   (Figurinhas → Criar → escolher o vídeo → 🔊 som original).
 */
const ZAP = { item: null, device: 'pc' };

function detectDevice() {
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return 'pc';
}

async function zapBlob(src) {
  return src instanceof Blob ? src : (await fetch(src)).blob();
}

async function zapShare(src, fname, type) {
  const file = new File([await zapBlob(src)], fname, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return true; console.warn(e); }
  }
  return false;
}

async function zapDownload(src, fname) {
  const blob = await zapBlob(src);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// WebP → PNG 512×512 transparente (o iPhone cola PNG; a WebP animada vira o 1º quadro)
function zapPng(src) {
  return zapBlob(src).then((blob) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 512;
      c.getContext('2d').drawImage(img, 0, 0, 512, 512);
      URL.revokeObjectURL(img.src);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
    };
    img.onerror = () => reject(new Error('imagem'));
    img.src = URL.createObjectURL(blob);
  }));
}

/*
 * item: { name, webp, mp4, hasAudio, animated }  (webp/mp4: Blob ou URL)
 * onUse(): chamado quando a pessoa baixa/manda (pra contar download na biblioteca)
 */
function openZap(item, onUse) {
  ZAP.item = item;
  ZAP.onUse = onUse || null;
  renderZap(detectDevice());
  $('#modalZap').hidden = false;
}

function closeZap() { $('#modalZap').hidden = true; }

function renderZap(device) {
  ZAP.device = device;
  const it = ZAP.item;
  const names = { android: 'Android', ios: 'iPhone', pc: 'Computador (WhatsApp Web)' };
  $('#zapDevice').textContent = `Passo a passo pro ${names[device]}`;
  const tabs = `<div class="seg tabs">${Object.entries({ android: 'Android', ios: 'iPhone', pc: 'Computador' })
    .map(([k, v]) => `<button type="button" data-zapdev="${k}" class="${k === device ? 'on' : ''}">${v}</button>`).join('')}</div>`;

  const blocks = [];
  if (it.webp) {
    if (device === 'pc') {
      blocks.push(`<div class="how"><h4>Figurinha${it.animated ? ' animada' : ''}</h4><ol>
        <li>Clique no botão: o arquivo <b>.webp</b> é baixado e o WhatsApp Web abre.</li>
        <li>Abra a conversa e <b>arraste o arquivo</b> pra dentro dela.</li>
        <li>Ele vai como figurinha. Favorite ⭐ pra usar de novo.</li></ol>
        <button class="btn primary" data-zap="pc-webp">Baixar e abrir o WhatsApp Web</button></div>`);
    }
  }
  if (device !== 'pc') {
    // Celular: compartilhar o arquivo direto com o WhatsApp chega como FOTO (o WhatsApp só aceita
    // figurinha de fora vinda de app instalado). O que vira figurinha de verdade é o editor do
    // próprio WhatsApp: salvar na galeria → Figurinhas → Criar.
    const video = !!it.mp4 && (it.animated || it.hasAudio);
    const som = it.hasAudio ? ' com som' : '';
    blocks.push(`<div class="how"><h4>Virar figurinha no WhatsApp${som}${it.hasAudio ? ' 🔊' : ''}</h4><ol>
      <li>Toque em <b>${video ? 'Salvar vídeo' : 'Salvar imagem'}</b> e escolha <b>${device === 'ios' ? (video ? 'Salvar vídeo' : 'Salvar imagem') : 'Salvar / Baixar'}</b>.</li>
      <li>No WhatsApp, abra qualquer conversa e toque em 😊 → <b>Figurinhas</b> → <b>Criar</b>.</li>
      <li>Escolha ${video ? 'o vídeo' : 'a imagem'} que você salvou.</li>
      ${it.hasAudio ? '<li><b>Pra liberar o áudio:</b> toque no ícone de som 🔊 e selecione <b>Som original</b>. Sem isso ela fica muda.</li>' : ''}
      <li><b>Lá em cima</b>, toque no ícone de borda pra <b>tirar a borda branca</b>.</li>
      <li>Toque em enviar. Ela vai como figurinha: toque nela e em ⭐ pra favoritar.</li></ol>
      ${it.hasAudio ? '<p class="muted small">Figurinha com som está chegando aos poucos no WhatsApp. Se não aparecer o ícone de som, atualize o app.</p>' : ''}
      <button class="btn primary" data-zap="${video ? 'mobile-mp4' : 'mobile-img'}">${video ? 'Salvar vídeo' : 'Salvar imagem'}</button></div>`);
    if (device === 'ios' && it.webp) {
      blocks.push(`<div class="how"><h4>Atalho: copiar e colar${it.animated ? ' (sem animação)' : ''}</h4><ol>
        <li>Toque em <b>Copiar figurinha</b>.</li>
        <li>Na conversa, toque e segure no campo de mensagem e escolha <b>Colar</b>.</li></ol>
        <button class="btn" data-zap="ios-copy">Copiar figurinha</button></div>`);
    }
    $('#zapBody').innerHTML = tabs + blocks.join('');
    return;
  }
  if (it.mp4) {
    const som = it.hasAudio ? ' com som' : '';
    if (device === 'pc') {
      blocks.push(`<div class="how"><h4>Figurinha${som} (pelo celular)</h4>
        <p>${it.hasAudio ? 'Figurinha com som' : 'Figurinha de vídeo'} só dá pra criar no WhatsApp do celular:</p><ol>
        <li>Baixe o <b>MP4</b> e mande pra você mesmo no WhatsApp.</li>
        <li>No celular, salve o vídeo na galeria.</li>
        <li>Em qualquer conversa: 😊 → <b>Figurinhas</b> → <b>Criar</b> → escolha o vídeo.</li>
        ${it.hasAudio ? '<li>Toque no ícone de <b>som 🔊</b> e escolha o <b>som original</b>.</li>' : ''}
        <li>Envie e favorite ⭐.</li></ol>
        <button class="btn" data-zap="mp4-download">Baixar MP4${som}</button></div>`);
    } else {
      blocks.push(`<div class="how"><h4>Figurinha${som}${it.hasAudio ? ' 🔊' : ''}</h4><ol>
        <li>Toque em <b>Salvar vídeo</b> e escolha <b>Salvar vídeo</b> / <b>Salvar na galeria</b>.</li>
        <li>No WhatsApp, em qualquer conversa: 😊 → <b>Figurinhas</b> → <b>Criar</b> → escolha o vídeo.</li>
        ${it.hasAudio ? '<li>No editor, toque no ícone de <b>som 🔊</b> e escolha o <b>som original</b>.</li>' : ''}
        <li>Envie e favorite ⭐.</li></ol>
        ${it.hasAudio ? '<p class="muted small">Figurinha com som está chegando aos poucos no WhatsApp. Se não aparecer o ícone de som, atualize o app.</p>' : ''}
        <button class="btn ${it.webp ? '' : 'primary'}" data-zap="mobile-mp4">Salvar vídeo</button></div>`);
    }
  }
  $('#zapBody').innerHTML = tabs + blocks.join('');
}

async function zapAction(kind) {
  const it = ZAP.item;
  const webpName = fileName(it.name, 'webp');
  const mp4Name = fileName(it.name, 'mp4');
  try {
    if (kind === 'pc-webp') {
      await zapDownload(it.webp, webpName);
      window.open('https://web.whatsapp.com/', '_blank', 'noopener');
      toast('Figurinha baixada. Arraste o .webp pra conversa no WhatsApp Web 😉');
    } else if (kind === 'ios-copy') {
      // o Safari exige que a cópia comece no próprio toque: passa a promessa direto
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': zapPng(it.webp) })]);
      toast('Figurinha copiada! Agora cole na conversa do WhatsApp.');
    } else if (kind === 'mobile-img') {
      // PNG transparente: a galeria do iPhone e do Android aceita, e o Criar do WhatsApp lê
      const png = await zapPng(it.webp);
      const pngName = fileName(it.name, 'png');
      if (!(await zapShare(png, pngName, 'image/png'))) {
        await zapDownload(png, pngName);
        toast('Imagem salva. Agora use Figurinhas → Criar no WhatsApp.');
      }
    } else if (kind === 'mobile-mp4') {
      if (!(await zapShare(it.mp4, mp4Name, 'video/mp4'))) {
        await zapDownload(it.mp4, mp4Name);
        toast('Vídeo baixado. Agora use Figurinhas → Criar no WhatsApp.');
      }
    } else if (kind === 'mp4-download') {
      await zapDownload(it.mp4, mp4Name);
      toast('MP4 baixado. Mande pra você no WhatsApp e crie a figurinha no celular.');
    }
    if (ZAP.onUse) ZAP.onUse();
  } catch (e) {
    console.error(e);
    toast(kind === 'ios-copy' ? 'Não consegui copiar. Use o botão Salvar vídeo ou baixe a figurinha.' : `Não deu certo: ${e.message}`, true);
  }
}

$('#zapBody').addEventListener('click', (e) => {
  const dev = e.target.closest('[data-zapdev]');
  if (dev) return renderZap(dev.dataset.zapdev);
  const act = e.target.closest('[data-zap]');
  if (act) zapAction(act.dataset.zap);
});
$('#btnFecharZap').addEventListener('click', closeZap);
$('#modalZap').addEventListener('click', (e) => { if (e.target.id === 'modalZap') closeZap(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modalZap').hidden) { e.stopImmediatePropagation(); closeZap(); } }, true);
window.openZap = openZap;

function showResults(d) {
  const outputs = d.outputs;
  S.lastOutputs = outputs;
  const pub = !!d.sticker;
  $('#resultTitle').textContent = pub ? 'Figurinha publicada 🎉' : 'Figurinha pronta 🎉';
  $('#resultInfo').innerHTML = pub
    ? `<span class="badge">🌎 Pública</span> Já está na biblioteca pra todo mundo baixar. <a href="#/f/${d.sticker.id}">Ver a página dela</a>`
    : '<span class="badge muted-badge">🔒 Privada</span> Feita no seu navegador e não enviada pra lugar nenhum. Baixe agora: ela some quando você fechar a página.';
  $('#btnVerBiblioteca').hidden = !pub;
  const box = $('#results');
  box.innerHTML = '';
  for (const o of outputs) {
    const el = document.createElement('div');
    el.className = 'result';
    const media = o.format === 'webp'
      ? `<img src="${o.url}" alt="Figurinha WebP">`
      : `<video src="${o.url}" autoplay loop muted playsinline></video>${o.audio ? '<span class="sound-dot" title="Tem áudio">🔊</span>' : ''}`;
    let badge = '';
    if (o.format === 'webp') badge = o.fits ? '<span class="badge">cabe no WhatsApp</span>' : `<span class="badge warn">acima de ${Math.round(o.limit / 1024)} KB</span>`;
    else badge = o.audio ? '<span class="badge">com áudio</span>' : '<span class="badge warn">sem áudio</span>';
    el.innerHTML = `
      <div class="thumb checker">${media}</div>
      <div class="meta"><b>${o.format === 'mp4' ? (o.audio ? 'MP4 com áudio' : 'MP4') : (o.still ? 'WebP estática' : 'WebP animada')}</b>${badge}</div>
      <div class="muted small">${kb(o.size)} · ${o.note}</div>
      <div class="acts">
        <button class="btn primary whats" type="button">WhatsApp</button>
        <a class="btn primary" href="${o.url}" download="${fileName(d.name, o.format)}">Baixar</a>
      </div>`;
    el.querySelector('.whats').addEventListener('click', () => {
      const w = outputs.find((x) => x.format === 'webp');
      const m = outputs.find((x) => x.format === 'mp4');
      openZap({
        name: d.name,
        webp: w ? w.blob : null,
        mp4: m ? m.blob : null,
        hasAudio: !!(m && m.audio),
        animated: !!(w ? !w.still : m),
      });
    });
    if (o.format === 'mp4') {
      const v = el.querySelector('video');
      el.querySelector('.thumb').addEventListener('click', () => {
        v.muted = !v.muted;
        if (!v.muted) { v.currentTime = 0; v.play(); }
      });
      el.querySelector('.thumb').title = 'Clique pra ouvir';
    }
    box.appendChild(el);
  }
  setupTutorial(d.name, outputs);
  $('#modal').hidden = false;
}

// Tutorial "Como colocar no WhatsApp": o Criar do próprio WhatsApp é o que gera figurinha
// de verdade (animada e com som). Aqui só deixamos o arquivo certo na galeria.
function setupTutorial(name, outputs) {
  const m = outputs.find((o) => o.format === 'mp4');
  const w = outputs.find((o) => o.format === 'webp');
  const video = !!m && !(w && w.still && !m.audio);
  const pc = detectDevice() === 'pc';
  const arq = video ? 'o vídeo' : 'a imagem';
  document.querySelectorAll('#howZap .howArq').forEach((s) => { s.textContent = arq; });
  $('#howSom').hidden = !(m && m.audio);
  $('#howPc').hidden = !pc;
  $('#howPasso1').hidden = pc;
  const btn = $('#btnSalvarGaleria');
  btn.textContent = pc ? (video ? 'Baixar vídeo' : 'Baixar imagem') : (video ? 'Salvar vídeo na galeria' : 'Salvar imagem na galeria');
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const blob = video ? m.blob : await zapPng(w.blob);
      const fname = fileName(name, video ? 'mp4' : 'png');
      const type = video ? 'video/mp4' : 'image/png';
      // no celular a tela de compartilhar tem "Salvar vídeo/imagem", que vai direto pra galeria
      if (pc || !(await zapShare(blob, fname, type))) {
        await zapDownload(blob, fname);
        if (!pc) toast('Salvo nos downloads. Se não aparecer na galeria, abra o arquivo e salve.');
      }
    } catch (e) {
      console.warn(e);
      toast('Não consegui salvar. Use o botão Baixar.');
    } finally {
      btn.disabled = false;
    }
  };
}

function closeModal() {
  $('#modal').hidden = true;
  $('#results').querySelectorAll('video').forEach((v) => v.pause());
}

// ------------------------------------------------------------------ eventos

function syncAll() {
  syncTimeline();
  layout();
  setZoom(S.zoom);
  setAudioMode(S.audioMode);
}

$('#fileVideo').addEventListener('change', (e) => { openVideo(e.target.files[0]); e.target.value = ''; });
$('#fileAudio').addEventListener('change', (e) => { openAudio(e.target.files[0]); e.target.value = ''; });
$('#btnNovo').addEventListener('click', () => { pause(); $('#fileVideo').click(); });
$('#btnOutra').addEventListener('click', () => { closeModal(); pause(); $('#fileVideo').click(); });
$('#btnVerBiblioteca').addEventListener('click', closeModal);
$('#btnPlay').addEventListener('click', () => (isPlaying() ? pause() : play()));

function setVis(v) {
  if (v === 'publica' && !window.Nuvem.configured) {
    toast('A biblioteca pública ainda não foi configurada (config.js). Por enquanto só dá pra criar privada.', true);
    v = 'privada';
  }
  S.vis = v;
  document.querySelectorAll('#segVis button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  $('#visNote').innerHTML = v === 'publica'
    ? 'Aparece na <b>biblioteca</b> com o nome e o autor, e qualquer pessoa pode baixar.'
    : 'Só você vê. Feita no seu navegador e <b>não enviada pra lugar nenhum</b>.';
  $('#btnExport').textContent = v === 'publica' ? 'Gerar e publicar' : 'Gerar figurinha';
}
$('#segVis').addEventListener('click', (e) => { const v = e.target.dataset && e.target.dataset.v; if (v) setVis(v); });
setVis('privada');
try { $('#author').value = localStorage.getItem('of-autor') || ''; } catch (_) { /* sem storage */ }

function syncFormatLabels() {
  const img = S.kind === 'image';
  const withSound = img ? S.audioMode === 'replace' : S.audioMode !== 'mute';
  $('#fmtMp4Title').textContent = withSound ? 'MP4 com áudio' : 'MP4';
  $('#fmtMp4Note').textContent = img
    ? (withSound ? `a foto vira vídeo de ${fmt(S.dur)} com o som, pra figurinha com áudio` : 'só faz sentido com som: use Trocar no áudio')
    : (withSound ? 'vira figurinha com som no WhatsApp' : 'vídeo sem som');
  $('#fmtWebpTitle').textContent = img ? 'WebP estática' : 'WebP animada';
  $('#fmtWebpNote').textContent = img ? 'figurinha normal, até 100 KB' : 'figurinha sem som, direto no WhatsApp Web';
  if (img && !withSound) $('#fmtMp4').checked = false;
  if (img && withSound && !S._mp4Touched) $('#fmtMp4').checked = true;
}
$('#fmtMp4').addEventListener('change', () => (S._mp4Touched = true));
$('#btnExport').addEventListener('click', exportSticker);
$('#btnFechar').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

$('#durChips').addEventListener('click', (e) => {
  const d = Number(e.target.dataset && e.target.dataset.d);
  if (d) { setRange(S.start, d); syncFormatLabels(); }
});
$('#inStart').addEventListener('change', (e) => setRange(Number(e.target.value) || 0, S.dur));
$('#inDur').addEventListener('change', (e) => setRange(S.start, Number(e.target.value) || S.dur));

$('#zoom').addEventListener('input', (e) => setZoom(Number(e.target.value)));
$('#segMode').addEventListener('click', (e) => {
  const v = e.target.dataset && e.target.dataset.v;
  if (!v) return;
  S.mode = v;
  document.querySelectorAll('#segMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  $('#cropOpts').hidden = v !== 'crop';
  $('#fitOpts').hidden = v !== 'fit';
  layout();
});
$('#transp').addEventListener('change', (e) => (S.transparent = e.target.checked));
$('#bg').addEventListener('input', (e) => (S.bg = e.target.value));

$('#segAudio').addEventListener('click', (e) => {
  const v = e.target.dataset && e.target.dataset.v;
  if (!v) return;
  if (v === 'replace' && !S.audio) {
    setAudioMode('replace');
    $('#fileAudio').click();
    return;
  }
  setAudioMode(v);
});
$('#audioStart').addEventListener('input', (e) => {
  S.audioStart = Number(e.target.value);
  $('#audioStartLabel').textContent = fmt(S.audioStart);
  syncAudioPosition();
});
$('#vol').addEventListener('input', (e) => {
  S.vol = Number(e.target.value);
  $('#volLabel').textContent = `${Math.round(S.vol * 100)}%`;
  applyAudio();
});

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space' && S.video && !$('#editor').hidden && !$('#pgCriar').hidden) {
    e.preventDefault();
    isPlaying() ? pause() : play();
  }
  if (e.key === 'Escape') closeModal();
});

// arrastar arquivo pra janela
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (!f) return;
  if (f.type.startsWith('audio/') && S.video && currentRoute().page === 'criar') openAudio(f);
  else openVideo(f);
});

let resizeTimer;
window.addEventListener('resize', () => {
  if ($('#pgCriar').hidden) return;
  layout();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(buildThumbs, 200);
});
video.addEventListener('pause', () => $('#btnPlay').classList.remove('playing'));

requestAnimationFrame(tick);
