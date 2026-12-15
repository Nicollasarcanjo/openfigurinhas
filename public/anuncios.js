/*
 * Áreas de anúncio do OpenFigurinhas.
 *
 * Cada espaço da página tem um nome (data-slot). Cole o código do anúncio
 * (ex.: o bloco <ins class="adsbygoogle"> do Google AdSense) no espaço que quiser.
 * Espaço vazio mostra uma moldura "Anuncie aqui".
 *
 * O script principal do AdSense (ca-pub-4585061416951305) já está direto no <head> do index.html,
 * porque a verificação do Google lê o HTML cru. `cabecalho` fica pra outros provedores.
 * Scripts dentro do código são executados normalmente.
 *
 * Bloco do AdSense pra um espaço (crie a unidade em AdSense → Anúncios → Por unidade de anúncio):
 *   '<ins class="adsbygoogle" style="display:block" data-ad-client="ca-pub-4585061416951305"
 *     data-ad-slot="NUMERO_DA_UNIDADE" data-ad-format="auto" data-full-width-responsive="true"></ins>
 *    <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>'
 *
 * Espaços:
 *   topo     → banner largo logo abaixo das vantagens (728×90 / responsivo)
 *   lista    → card no meio da grade "Todas as figurinhas" (a cada 12 figurinhas)
 *   rodape   → banner largo no fim da página principal
 *   editor   → banner baixo embaixo da linha do tempo, na tela de criar
 *   lateral  → retângulo na lateral da tela de criar (300×250)
 *   detalhe  → retângulo pequeno na janela de uma figurinha
 */
window.ANUNCIOS = {
  cabecalho: '',
  espacos: {
    topo: '',
    lista: '',
    rodape: '',
    editor: '',
    lateral: '',
    detalhe: '',
  },
  // Vídeo obrigatório antes de salvar cada figurinha (anúncio premiado do Google Ad Manager).
  // unidade: caminho da unidade "Rewarded" criada no Ad Manager, ex.: '/1234567/openfigurinhas_premiado'.
  // Vazio = sem vídeo. Sem anúncio disponível (ou com bloqueador) a figurinha sai assim mesmo.
  video: {
    unidade: '',
  },

  // contato mostrado na moldura dos espaços vazios
  contato: '',
};
