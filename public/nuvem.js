'use strict';

/*
 * OpenFigurinhas — biblioteca pública no Supabase (Postgres + Storage), sem backend próprio.
 * Fala direto com a API REST do Supabase usando a chave pública (anon). Quem protege os dados
 * são as regras (RLS) de supabase/schema.sql: qualquer um lê e publica, ninguém edita nem apaga.
 */
(function () {
  const CFG = window.CONFIG || {};
  const URL_BASE = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
  const KEY = CFG.supabaseAnonKey || '';
  const BUCKET = CFG.bucket || 'figurinhas';
  const configured = !!(URL_BASE && KEY);

  const headers = (extra = {}) => ({ apikey: KEY, Authorization: `Bearer ${KEY}`, ...extra });

  async function req(path, opts = {}) {
    if (!configured) throw new Error('Biblioteca não configurada.');
    let r;
    try {
      r = await fetch(`${URL_BASE}${path}`, { ...opts, headers: headers(opts.headers) });
    } catch (_) {
      throw new Error('Sem conexão com a biblioteca.');
    }
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    if (!r.ok) {
      const msg = (data && (data.message || data.error || data.msg)) || `Erro ${r.status}`;
      throw new Error(msg);
    }
    return { data, res: r };
  }

  const publicUrl = (path) => (path ? `${URL_BASE}/storage/v1/object/public/${BUCKET}/${path}` : null);

  function slugName(s, ext) {
    const base = String(s || 'figurinha')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return `${base || 'figurinha'}.${ext}`;
  }

  // linha do banco → formato usado pela interface
  function view(row) {
    const dl = (path, ext) => (path ? `${publicUrl(path)}?download=${encodeURIComponent(slugName(row.nome, ext))}` : null);
    return {
      id: row.id,
      name: row.nome,
      author: row.autor,
      kind: row.tipo,
      hasAudio: row.tem_audio,
      duration: row.duracao == null ? null : Number(row.duracao),
      downloads: row.downloads || 0,
      createdAt: row.criada_em,
      thumb: publicUrl(`${row.id}-mini.webp`), // miniatura 160 px: sempre <id>-mini.webp
      webp: publicUrl(row.webp_path),
      mp4: publicUrl(row.mp4_path),
      webpDownload: dl(row.webp_path, 'webp'),
      mp4Download: dl(row.mp4_path, 'mp4'),
    };
  }

  const COLS = 'id,nome,autor,tipo,tem_audio,duracao,webp_path,mp4_path,downloads,criada_em';

  // remove o que quebraria o filtro do PostgREST
  const cleanQuery = (q) => String(q || '').replace(/[,()*%\\:."']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  async function list({ order = 'recentes', q = '', page = 1, limit = 24 } = {}) {
    const p = new URLSearchParams({ select: COLS });
    p.set('order', order === 'baixadas' ? 'downloads.desc,criada_em.desc' : 'criada_em.desc');
    const term = cleanQuery(q);
    const from = (page - 1) * limit;
    let qs = p.toString();
    if (term) qs += `&or=${encodeURIComponent(`(nome.ilike.*${term}*,autor.ilike.*${term}*)`)}`;
    const { data, res } = await req(`/rest/v1/figurinhas?${qs}`, {
      headers: { Range: `${from}-${from + limit - 1}`, 'Range-Unit': 'items', Prefer: 'count=exact' },
    });
    const m = /\/(\d+)$/.exec(res.headers.get('content-range') || '');
    const total = m ? Number(m[1]) : data.length;
    return { items: data.map(view), total, hasMore: from + data.length < total };
  }

  async function get(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Figurinha não encontrada.');
    const { data } = await req(`/rest/v1/figurinhas?select=${COLS}&id=eq.${id}`);
    if (!data || !data.length) throw new Error('Figurinha não encontrada.');
    return view(data[0]);
  }

  async function stats() {
    const { data } = await req('/rest/v1/rpc/estatisticas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const row = Array.isArray(data) ? data[0] : data;
    return { stickers: Number(row && row.figurinhas) || 0, downloads: Number(row && row.downloads) || 0 };
  }

  async function countDownload(id) {
    const { data } = await req('/rest/v1/rpc/registrar_download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fig: id }),
    });
    return typeof data === 'number' ? data : null;
  }

  async function uploadFile(path, blob) {
    await req(`/storage/v1/object/${BUCKET}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type, 'x-upsert': 'false', 'cache-control': 'max-age=31536000' },
      body: blob,
    });
  }

  // outputs: [{ format: 'webp'|'mp4', blob }], thumb: Blob (miniatura da vitrine)
  async function publish({ name, author, kind, hasAudio, duration, outputs, thumb }) {
    const id = crypto.randomUUID();
    const webp = outputs.find((o) => o.format === 'webp');
    const mp4 = outputs.find((o) => o.format === 'mp4');
    if (!webp || !thumb) throw new Error('A figurinha pública precisa da WebP e da miniatura.');
    // a linha no banco só entra depois de todos os arquivos: a vitrine nunca mostra figurinha quebrada
    await uploadFile(`${id}-mini.webp`, thumb);
    await uploadFile(`${id}.webp`, webp.blob);
    if (mp4) await uploadFile(`${id}.mp4`, mp4.blob);
    const row = {
      id,
      nome: name,
      autor: author,
      tipo: kind,
      tem_audio: !!hasAudio,
      duracao: duration,
      webp_path: `${id}.webp`,
      mp4_path: mp4 ? `${id}.mp4` : null,
    };
    await req('/rest/v1/figurinhas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(row),
    });
    return view({ ...row, downloads: 0, criada_em: new Date().toISOString() });
  }

  async function report(id, reason) {
    await req('/rest/v1/denuncias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ figurinha_id: id, motivo: String(reason || '').slice(0, 300) }),
    });
  }

  window.Nuvem = { configured, list, get, stats, countDownload, publish, report };
})();
