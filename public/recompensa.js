/*
 * Anúncio em vídeo antes de salvar a figurinha (anúncio "premiado" / rewarded do Google).
 *
 * O Google mostra o vídeo em tela cheia; a pessoa pode fechar depois de alguns segundos,
 * mas a figurinha só sai se ela assistir até o Google liberar a recompensa.
 * Usa o Google Ad Manager (GPT). Configure a unidade em anuncios.js → video.unidade.
 *
 * Recompensa.exibir() → 'visto' | 'fechado' | 'indisponivel'
 *   visto        → assistiu: pode salvar
 *   fechado      → fechou antes da hora: não salva
 *   indisponivel → sem unidade configurada, sem anúncio no estoque ou bloqueador: salva assim mesmo
 */
(() => {
  const cfg = () => (window.ANUNCIOS && window.ANUNCIOS.video) || {};
  let gptPromise = null;

  function loadGpt() {
    if (!gptPromise) {
      gptPromise = new Promise((resolve, reject) => {
        window.googletag = window.googletag || { cmd: [] };
        const s = document.createElement('script');
        s.async = true;
        s.src = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';
        s.onload = () => resolve(window.googletag);
        s.onerror = () => { gptPromise = null; reject(new Error('gpt bloqueado')); };
        document.head.appendChild(s);
      });
    }
    return gptPromise;
  }

  async function exibir() {
    const unidade = cfg().unidade;
    if (!unidade) return 'indisponivel';
    let googletag;
    try { googletag = await loadGpt(); } catch (_) { return 'indisponivel'; }

    return new Promise((resolve) => {
      let slot = null;
      let granted = false;
      let shown = false;
      let done = false;
      const listeners = [];
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        googletag.cmd.push(() => {
          for (const [ev, fn] of listeners) googletag.pubads().removeEventListener(ev, fn);
          if (slot) googletag.destroySlots([slot]);
        });
        resolve(result);
      };
      // sem anúncio pronto em alguns segundos → segue sem anúncio
      const timer = setTimeout(() => { if (!shown) finish('indisponivel'); }, cfg().esperaMs || 8000);

      googletag.cmd.push(() => {
        slot = googletag.defineOutOfPageSlot(unidade, googletag.enums.OutOfPageFormat.REWARDED);
        if (!slot) return finish('indisponivel'); // página/aparelho sem suporte
        slot.addService(googletag.pubads());
        const on = (ev, fn) => {
          const wrapped = (e) => { if (e.slot === slot) fn(e); };
          listeners.push([ev, wrapped]);
          googletag.pubads().addEventListener(ev, wrapped);
        };
        on('rewardedSlotReady', (e) => { shown = true; clearTimeout(timer); e.makeRewardedVisible(); });
        on('rewardedSlotGranted', () => { granted = true; });
        on('rewardedSlotClosed', () => finish(granted ? 'visto' : 'fechado'));
        on('slotRenderEnded', (e) => { if (e.isEmpty) finish('indisponivel'); });
        googletag.enableServices();
        googletag.display(slot);
      });
    });
  }

  window.Recompensa = { exibir };
})();
