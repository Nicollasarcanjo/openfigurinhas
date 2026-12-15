'use strict';

/* OpenFigurinhas — biblioteca (vitrine), rotas e anúncios */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nfmt = (n) => Number(n || 0).toLocaleString('pt-BR');
const KIND = { foto: '🖼️ foto', video: '🎬 vídeo', gif: '✨ gif' };
const PAGE = 24;
const AD_EVERY = 12;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const L = { order: 'recentes', q: '', page: 1, loaded: [], byId: new Map(), current: null };

// ------------------------------------------------------------------ rotas

function currentRoute() {
  const h = location.hash || '#/';
  if (h.startsWith('#/criar')) return { page: 'criar' };
  const m = new RegExp(`^#/f/(${UUID})`, 'i').exec(h);
  return { page: 'biblioteca', sticker: m ? m[1].toLowerCase() : null };
}

function applyRoute() {
  const r = currentRoute();
  const criar = r.page === 'criar';
  $('#pgBiblioteca').hidden = criar;
  $('#pgCriar').hidden = !criar;
  $('#btnCriarTopo').hidden = criar;
  $('#btnNovo').hidden = !criar || !S.video;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === r.page));
  if (criar) {
    prefetchMotor();
    requestAnimationFrame(() => { layout(); if (S.video) buildThumbs(); });
  } else {
    pause();
    closeModal();
    if (r.sticker) openSticker(r.sticker);
    else closeSticker(false);
  }
  window.scrollTo({ top: 0 });
}

window.addEventListener('hashchange', applyRoute);

// ------------------------------------------------------------------ cards

function cardHtml(s) {
  const audio = s.hasAudio ? '<span class="sound-dot" title="Tem som">🔊</span>' : '';
  const dl = s.hasAudio && s.mp4Download ? s.mp4Download : s.webpDownload;
  return `
    <article class="sticker" data-id="${s.id}">
      <a class="sticker-thumb checker" href="#/f/${s.id}" title="${esc(s.name)}">
        <img src="${esc(s.thumb)}" alt="${esc(s.name)}" loading="lazy" width="160" height="160">${audio}
      </a>
      <div class="sticker-info">
        <b class="ellipsis" title="${esc(s.name)}">${esc(s.name)}</b>
        <span class="muted small ellipsis">por ${esc(s.author)}</span>
      </div>
      <div class="sticker-foot">
        <span class="dl" title="downloads">⬇ <span data-dl="${s.id}">${nfmt(s.downloads)}</span></span>
        <a class="btn small" href="${esc(dl)}" data-baixar="${s.id}">Baixar</a>
      </div>
    </article>`;
}

function emptyHtml(msg) {
  return `<div class="empty">
    <div class="empty-art">😶‍🌫️</div>
    <b>${msg}</b>
    <span class="muted">Crie a primeira e ela aparece aqui pra todo mundo baixar.</span>
    <a class="btn primary" href="#/criar">Criar figurinha</a>
  </div>`;
}

const offlineHtml = `<div class="empty">
  <div class="empty-art">🛠️</div>
  <b>A biblioteca pública ainda não foi configurada.</b>
  <span class="muted">Dá pra criar figurinhas privadas normalmente. Pra ligar a biblioteca, preencha o <code>config.js</code> com os dados do Supabase.</span>
  <a class="btn primary" href="#/criar">Criar figurinha</a>
</div>`;

function remember(items) {
  for (const s of items) L.byId.set(s.id, s);
}

// ------------------------------------------------------------------ carregar

async function loadTop() {
  const box = $('#gridTop');
  if (!Nuvem.configured) {
    box.innerHTML = offlineHtml;
    box.classList.add('is-empty');
    renderStats(null);
    renderHeroArt([]);
    return;
  }
  try {
    const [d, st] = await Promise.all([Nuvem.list({ order: 'baixadas', limit: 8 }), Nuvem.stats().catch(() => null)]);
    remember(d.items);
    box.innerHTML = d.items.length ? d.items.map(cardHtml).join('') : emptyHtml('Ainda não tem figurinha pública.');
    box.classList.toggle('is-empty', !d.items.length);
    renderStats(st || { stickers: d.total, downloads: d.items.reduce((n, s) => n + s.downloads, 0) });
    renderHeroArt(d.items);
  } catch (e) {
    box.innerHTML = `<div class="empty"><b>Não consegui carregar a biblioteca.</b><span class="muted">${esc(e.message)}</span></div>`;
    box.classList.add('is-empty');
  }
}

async function loadAll(reset = true) {
  const box = $('#gridAll');
  if (!Nuvem.configured) {
    box.innerHTML = '';
    box.classList.add('is-empty');
    $('#btnMais').hidden = true;
    $('#todas').hidden = true;
    document.querySelectorAll('[data-scroll="todas"]').forEach((b) => (b.hidden = true));
    return;
  }
  if (reset) { L.page = 1; L.loaded = []; }
  try {
    const d = await Nuvem.list({ order: L.order, q: L.q, page: L.page, limit: PAGE });
    remember(d.items);
    L.loaded = L.loaded.concat(d.items);
    if (!L.loaded.length) {
      box.innerHTML = L.q ? `<div class="empty"><b>Nada encontrado pra “${esc(L.q)}”.</b><span class="muted">Tente outro nome ou crie essa figurinha você mesmo.</span><a class="btn primary" href="#/criar">Criar figurinha</a></div>` : emptyHtml('A biblioteca está vazia.');
      box.classList.add('is-empty');
    } else {
      box.classList.remove('is-empty');
      let html = '';
      L.loaded.forEach((s, i) => {
        html += cardHtml(s);
        if ((i + 1) % AD_EVERY === 0) html += '<div class="ad ad-card" data-slot="lista"></div>';
      });
      box.innerHTML = html;
    }
    $('#countAll').textContent = d.total ? `(${nfmt(d.total)})` : '';
    $('#btnMais').hidden = !d.hasMore;
    renderAds();
  } catch (e) {
    toast(e.message, true);
  }
}

function loadLibrary() {
  loadTop();
  loadAll(true);
}

function renderStats(st) {
  $('#heroStats').innerHTML = st && st.stickers
    ? `<span><b>${nfmt(st.stickers)}</b> figurinhas públicas</span><span><b>${nfmt(st.downloads)}</b> downloads</span>`
    : '<span>Seja o primeiro a publicar uma figurinha 🚀</span>';
}

function renderHeroArt(items) {
  const emojis = ['😂', '🔥', '🥹', '😎', '👀', '🫶', '😱', '💀', '🤡'];
  const tiles = [];
  for (let i = 0; i < 9; i++) {
    const s = items[i];
    tiles.push(s
      ? `<a class="tile checker" href="#/f/${s.id}" style="--r:${(i % 3 - 1) * 4}deg" aria-label="Figurinha ${esc(s.name)}"><img src="${esc(s.thumb)}" alt="" width="160" height="160" decoding="async"></a>`
      : `<span class="tile emoji" style="--r:${(i % 3 - 1) * 4}deg" aria-hidden="true">${emojis[i]}</span>`);
  }
  $('#heroArt').innerHTML = tiles.join('');
}

// ------------------------------------------------------------------ detalhe

async function openSticker(id) {
  if (!Nuvem.configured) { location.hash = '#/'; return; }
  let s = L.byId.get(id);
  try {
    s = await Nuvem.get(id);
    L.byId.set(id, s);
  } catch (e) {
    if (!s) { toast(e.message, true); location.hash = '#/'; return; }
  }
  L.current = s;
  $('#stName').textContent = s.name;
  $('#stMeta').textContent = `por ${s.author} · ${new Date(s.createdAt).toLocaleDateString('pt-BR')}`;
  $('#stMedia').innerHTML = s.mp4
    ? `<video src="${esc(s.mp4)}" autoplay loop playsinline ${s.hasAudio ? 'controls' : 'muted'}></video>`
    : `<img src="${esc(s.webp)}" alt="${esc(s.name)}">`;
  $('#stStats').innerHTML = `
    <span class="badge">${KIND[s.kind] || esc(s.kind)}</span>
    ${s.hasAudio ? '<span class="badge">🔊 com som</span>' : '<span class="badge muted-badge">sem som</span>'}
    ${s.duration ? `<span class="badge muted-badge">${String(s.duration).replace('.', ',')} s</span>` : ''}
    <span class="dl big">⬇ <span data-dl="${s.id}">${nfmt(s.downloads)}</span> downloads</span>`;
  const acts = [];
  acts.push(`<button class="btn primary whats block" type="button" data-whats="${s.id}">Enviar pro WhatsApp</button>`);
  if (s.mp4) acts.push(`<a class="btn primary block" href="${esc(s.mp4Download)}" data-baixar="${s.id}">Baixar MP4 ${s.hasAudio ? 'com som' : ''}</a>`);
  if (s.webp) acts.push(`<a class="btn ${s.mp4 ? '' : 'primary'} block" href="${esc(s.webpDownload)}" data-baixar="${s.id}">Baixar WebP ${s.kind === 'foto' ? 'estática' : 'animada'}</a>`);
  $('#stActs').innerHTML = acts.join('');
  $('#modalSticker').hidden = false;
  renderAds();
}

function closeSticker(updateHash = true) {
  const m = $('#modalSticker');
  if (m.hidden) return;
  m.hidden = true;
  m.querySelectorAll('video').forEach((v) => v.pause());
  $('#stMedia').innerHTML = '';
  if (updateHash && location.hash.startsWith('#/f/')) history.replaceState(null, '', '#/');
}

function showDownloads(id, value) {
  const s = L.byId.get(id);
  if (s && value != null) s.downloads = value;
  else if (s) s.downloads += 1;
  document.querySelectorAll(`[data-dl="${id}"]`).forEach((el) => (el.textContent = nfmt(s ? s.downloads : value)));
}

// ------------------------------------------------------------------ anúncios

function injectHtml(el, html) {
  el.innerHTML = html;
  // scripts colados via innerHTML não rodam: recria cada um
  el.querySelectorAll('script').forEach((old) => {
    const s = document.createElement('script');
    for (const a of old.attributes) s.setAttribute(a.name, a.value);
    s.textContent = old.textContent;
    old.replaceWith(s);
  });
}

function renderAds() {
  const cfg = window.ANUNCIOS || {};
  const slots = cfg.espacos || {};
  document.querySelectorAll('.ad[data-slot]:not([data-ok])').forEach((el) => {
    el.dataset.ok = '1';
    const code = slots[el.dataset.slot];
    if (code) {
      el.classList.add('filled');
      injectHtml(el, code);
    } else {
      el.innerHTML = `<span class="ad-label">Publicidade</span><span class="ad-cta">Anuncie aqui</span>${cfg.contato ? `<span class="muted small">${esc(cfg.contato)}</span>` : ''}`;
    }
  });
}

(function adHead() {
  const cfg = window.ANUNCIOS || {};
  if (!cfg.cabecalho) return;
  const tmp = document.createElement('div');
  injectHtml(tmp, cfg.cabecalho);
  [...tmp.childNodes].forEach((n) => document.head.appendChild(n));
})();

// ------------------------------------------------------------------ eventos

let searchTimer;
$('#busca').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { L.q = e.target.value.trim(); loadAll(true); }, 300);
});

function setOrder(v) {
  L.order = v;
  document.querySelectorAll('#segOrdem button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  loadAll(true);
}
$('#segOrdem').addEventListener('click', (e) => { const v = e.target.dataset && e.target.dataset.v; if (v) setOrder(v); });
$('#btnMais').addEventListener('click', () => { L.page++; loadAll(false); });

document.addEventListener('click', (e) => {
  const scroll = e.target.closest('[data-scroll]');
  if (scroll) {
    if (scroll.dataset.ordem) setOrder(scroll.dataset.ordem);
    const target = document.getElementById(scroll.dataset.scroll);
    if (target && !target.hidden) target.scrollIntoView({ behavior: 'smooth' });
    return;
  }
  const wa = e.target.closest('[data-whats]');
  if (wa) {
    const s = L.byId.get(wa.dataset.whats) || L.current;
    let counted = false;
    openZap(
      { name: s.name, webp: s.webp || null, mp4: s.mp4 || null, hasAudio: !!s.hasAudio, animated: s.kind !== 'foto' },
      () => { if (counted) return; counted = true; Nuvem.countDownload(s.id).then((n) => showDownloads(s.id, n)).catch(() => {}); },
    );
    return;
  }
  const dl = e.target.closest('[data-baixar]');
  if (dl) {
    // o link baixa direto do Storage; aqui só conta o download
    Nuvem.countDownload(dl.dataset.baixar).then((n) => showDownloads(dl.dataset.baixar, n)).catch(() => {});
  }
});

$('#btnFecharSt').addEventListener('click', () => closeSticker());
$('#modalSticker').addEventListener('click', (e) => { if (e.target.id === 'modalSticker') closeSticker(); });
$('#btnShare').addEventListener('click', async () => {
  if (!L.current) return;
  const link = `${location.origin}${location.pathname}#/f/${L.current.id}`;
  try { await navigator.clipboard.writeText(link); toast('Link copiado.'); } catch (_) { toast(link); }
});
$('#btnDenunciar').addEventListener('click', async () => {
  if (!L.current) return;
  const motivo = prompt('Por que essa figurinha deve sair da biblioteca? (ex.: ofensiva, conteúdo adulto, dados pessoais)');
  if (motivo == null) return;
  try {
    await Nuvem.report(L.current.id, motivo);
    toast('Obrigado! Vamos analisar essa figurinha.');
  } catch (e) { toast(e.message, true); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSticker(); });

loadLibrary();
renderAds();
applyRoute();
