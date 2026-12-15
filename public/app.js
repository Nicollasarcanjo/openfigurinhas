'use strict';

/* OpenFigurinhas — interface */

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = (n, d = 1) => `${Number(n).toFixed(d).replace('.', ',')} s`;
const kb = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.round(b / 1024)} KB`);

const MAX_DUR = 5; // WhatsApp guarda até 5 s de áudio em figurinha feita de vídeo
const MIN_DUR = 0.3;

const S = {
  video: null, // { id, url, name, duration, hasAudio }
  W: 0, H: 0, duration: 0,
  start: 0, dur: 3,
  mode: 'crop', cx: 0.5, cy: 0.5, zoom: 1,
  bg: '#000000', transparent: true,
  audioMode: 'original', audio: null, audioStart: 0, vol: 1,
  lastOutputs: [],
};

const video = $('#video');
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

function busy(on, label = 'Gerando figurinha…') {
  $('#busy').hidden = !on;
  $('#busyLabel').textContent = label;
}

async function api(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : '{}',
  });
  let d;
  try { d = await r.json(); } catch (_) { d = {}; }
  if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
  return d;
}

function upload(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let d;
      try { d = JSON.parse(xhr.responseText); } catch (_) { d = { error: 'Resposta inválida do servidor.' }; }
      if (xhr.status < 300) resolve(d);
      else reject(new Error(d.error || 'Falha no envio.'));
    };
    xhr.onerror = () => reject(new Error('Sem conexão com o OpenFigurinhas. Ele ainda está aberto?'));
    xhr.send(file);
  });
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

const once = (el, ev) => new Promise((r) => el.addEventListener(ev, r, { once: true }));

// ------------------------------------------------------------------ carregar vídeo

async function openVideo(file) {
  if (!file) return;
  pause();
  const prog = $('#upProgress');
  const label = $('#upLabel');
  const original = label.textContent;
  showWelcome(true);
  prog.hidden = false;
  prog.firstElementChild.style.width = '0%';
  label.textContent = `Enviando ${file.name}…`;
  try {
    const info = await upload(file, (p) => (prog.firstElementChild.style.width = `${Math.round(p * 100)}%`));
    if (!info.hasVideo) throw new Error('Esse arquivo não tem vídeo. Use "Trocar áudio" pra áudios.');
    label.textContent = 'Abrindo vídeo…';

    let url = info.url;
    try {
      await loadInto(video, url);
      if (!video.videoWidth) throw new Error('sem imagem');
    } catch (_) {
      label.textContent = 'Convertendo pra prévia (formato que o navegador não toca)…';
      const pv = await api(`/api/preview/${info.id}`);
      url = pv.url;
      await loadInto(video, url, 20000);
    }

    S.video = { ...info, url };
    S.W = video.videoWidth;
    S.H = video.videoHeight;
    S.duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : info.duration || 0;
    S.start = 0;
    S.dur = Math.min(3, MAX_DUR, S.duration);
    S.cx = 0.5;
    S.cy = 0.5;
    S.zoom = 1;
    $('#zoom').value = 1;
    $('#name').value = file.name.replace(/\.[^.]+$/, '').slice(0, 40);

    if (!info.hasAudio && S.audioMode === 'original') setAudioMode('mute');
    $('#segAudio [data-v="original"]').disabled = !info.hasAudio;

    showWelcome(false);
    layout();
    syncAll();
    video.currentTime = 0;
    buildThumbs();
  } catch (e) {
    toast(e.message, true);
  } finally {
    prog.hidden = true;
    label.textContent = original;
  }
}

function showWelcome(on) {
  $('#welcome').hidden = !on;
  $('#editor').hidden = on;
  $('#btnNovo').hidden = on || !S.video;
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
  if (!S.video || !S.duration) return;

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
  $('#totalLabel').textContent = `vídeo de ${fmt(S.duration)}`;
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
  video.currentTime = clamp(t, 0, S.duration);
  syncAudioPosition();
}

function syncAudioPosition() {
  if (S.audioMode === 'replace' && S.audio) {
    const off = clamp(video.currentTime - S.start, 0, S.dur);
    try { audioEl.currentTime = S.audioStart + off; } catch (_) { /* ainda carregando */ }
  }
}

function play() {
  if (!S.video) return;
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
  if (S.video && S.duration) {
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
  if (!S.W || video.readyState < 2) return;
  if (S.mode === 'crop') {
    const p = cropPx();
    pctx.drawImage(video, p.x, p.y, p.s, p.s, 0, 0, c.width, c.height);
  } else {
    if (!S.transparent) {
      pctx.fillStyle = S.bg;
      pctx.fillRect(0, 0, c.width, c.height);
    }
    const sc = Math.min(c.width / S.W, c.height / S.H);
    const dw = S.W * sc;
    const dh = S.H * sc;
    pctx.drawImage(video, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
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
  $('#audioNote').textContent = S.video && !S.video.hasAudio && m !== 'replace'
    ? 'Esse vídeo não tem som. Use "Trocar" pra colocar um áudio.'
    : notes[m];
  applyAudio();
  if (!video.paused) play();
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
  try {
    const info = await upload(file);
    if (!info.hasAudio) throw new Error('Esse arquivo não tem áudio.');
    await loadInto(audioEl, info.url, 15000).catch(() => {
      toast('O navegador não toca esse áudio na prévia, mas ele vai entrar na figurinha.');
    });
    S.audio = { ...info, duration: Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : info.duration };
    S.audioStart = 0;
    $('#audioName').textContent = info.name;
    $('#audioName').title = info.name;
    syncAudioRange();
    setAudioMode('replace');
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy(false);
  }
}

// ------------------------------------------------------------------ exportar

async function exportSticker() {
  if (!S.video) return;
  const formats = [];
  if ($('#fmtMp4').checked) formats.push('mp4');
  if ($('#fmtWebp').checked) formats.push('webp');
  if (!formats.length) return toast('Marque pelo menos um formato.', true);
  if (S.audioMode === 'replace' && !S.audio) return toast('Escolha o arquivo de áudio primeiro.', true);

  pause();
  busy(true);
  try {
    const d = await api('/api/export', {
      videoId: S.video.id,
      start: S.start,
      duration: S.dur,
      mode: S.mode,
      crop: cropFractions(),
      bg: S.bg,
      transparent: S.transparent,
      audio: { mode: S.audioMode, id: S.audio && S.audio.id, start: S.audioStart, volume: S.vol },
      formats,
      name: $('#name').value,
    });
    showResults(d.outputs);
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy(false);
  }
}

function showResults(outputs) {
  S.lastOutputs = outputs;
  const box = $('#results');
  box.innerHTML = '';
  for (const o of outputs) {
    const el = document.createElement('div');
    el.className = 'result';
    const src = `${o.url}?v=${Date.now()}`;
    const media = o.format === 'webp'
      ? `<img src="${src}" alt="Figurinha WebP">`
      : `<video src="${src}" autoplay loop muted playsinline></video>${o.audio ? '<span class="sound-dot" title="Tem áudio">🔊</span>' : ''}`;
    let badge = '';
    if (o.format === 'webp') badge = o.fits ? '<span class="badge">cabe no WhatsApp</span>' : '<span class="badge warn">acima de 500 KB</span>';
    else badge = o.audio ? '<span class="badge">com áudio</span>' : '<span class="badge warn">sem áudio</span>';
    el.innerHTML = `
      <div class="thumb checker">${media}</div>
      <div class="meta"><b>${o.format === 'mp4' ? 'MP4 com áudio' : 'WebP animada'}</b>${badge}</div>
      <div class="muted small">${o.file} · ${kb(o.size)} · ${o.note}</div>
      <div class="acts">
        <button class="btn" data-act="copiar">Copiar arquivo</button>
        <button class="btn ghost" data-act="revelar">Mostrar na pasta</button>
        <a class="btn ghost" href="${o.url}?baixar=1" download="${o.file}">Baixar</a>
      </div>`;
    if (o.format === 'mp4') {
      const v = el.querySelector('video');
      el.querySelector('.thumb').addEventListener('click', () => {
        v.muted = !v.muted;
        if (!v.muted) { v.currentTime = 0; v.play(); }
      });
      el.querySelector('.thumb').title = 'Clique pra ouvir';
    }
    el.querySelectorAll('[data-act]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/acao/${b.dataset.act}`, { file: o.file });
          if (b.dataset.act === 'copiar') toast('Arquivo copiado. Cole (Ctrl+V) na conversa do WhatsApp.');
        } catch (e) {
          toast(e.message, true);
        }
      });
    });
    box.appendChild(el);
  }
  $('#howMp4').hidden = !outputs.some((o) => o.format === 'mp4');
  $('#howWebp').hidden = !outputs.some((o) => o.format === 'webp');
  $('#modal').hidden = false;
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
$('#btnPasta').addEventListener('click', () => api('/api/acao/abrir-pasta').catch((e) => toast(e.message, true)));
$('#btnPasta2').addEventListener('click', () => api('/api/acao/abrir-pasta').catch((e) => toast(e.message, true)));
$('#btnPlay').addEventListener('click', () => (video.paused ? play() : pause()));
$('#btnExport').addEventListener('click', exportSticker);
$('#btnFechar').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

$('#durChips').addEventListener('click', (e) => {
  const d = Number(e.target.dataset && e.target.dataset.d);
  if (d) setRange(S.start, d);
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
  if (e.code === 'Space' && S.video && !$('#editor').hidden) {
    e.preventDefault();
    video.paused ? play() : pause();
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
  if (f.type.startsWith('audio/') && S.video) openAudio(f);
  else openVideo(f);
});

let resizeTimer;
window.addEventListener('resize', () => {
  layout();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(buildThumbs, 200);
});
video.addEventListener('pause', () => $('#btnPlay').classList.remove('playing'));

requestAnimationFrame(tick);
