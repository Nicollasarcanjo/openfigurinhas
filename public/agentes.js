/*
 * Ferramentas pra agentes de IA no navegador (WebMCP: https://developer.chrome.com/docs/ai/webmcp).
 * Só registra se o navegador tiver navigator.modelContext; nos outros não faz nada.
 */
(() => {
  const mc = navigator.modelContext;
  if (!mc) return;

  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  const site = location.origin;

  const tools = [
    {
      name: 'buscar_figurinhas',
      description: 'Busca figurinhas públicas da biblioteca do OpenFigurinhas por nome ou autor. Devolve nome, autor, downloads e links pra página e pros arquivos.',
      inputSchema: {
        type: 'object',
        properties: {
          busca: { type: 'string', description: 'Texto a procurar no nome ou autor. Vazio lista todas.' },
          ordem: { type: 'string', enum: ['baixadas', 'recentes'], description: 'Ordenação: mais baixadas ou mais recentes.' },
          limite: { type: 'integer', minimum: 1, maximum: 48, description: 'Quantas figurinhas devolver (padrão 12).' },
        },
      },
      async execute({ busca = '', ordem = 'baixadas', limite = 12 } = {}) {
        if (!window.Nuvem || !Nuvem.configured) return text('A biblioteca pública não está disponível agora.');
        const r = await Nuvem.list({ order: ordem, q: busca, page: 1, limit: Math.min(Math.max(limite | 0 || 12, 1), 48) });
        const items = r.items || [];
        if (!items.length) return text('Nenhuma figurinha encontrada.');
        return text(JSON.stringify(items.map((s) => ({
          id: s.id, nome: s.name, autor: s.author, tipo: s.kind, com_som: s.hasAudio, downloads: s.downloads,
          pagina: `${site}/#/f/${s.id}`, webp: s.webp || null, mp4: s.mp4 || null,
        })), null, 1));
      },
    },
    {
      name: 'abrir_figurinha',
      description: 'Abre a página de uma figurinha pública pelo id, com botões de baixar e enviar pro WhatsApp.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Id (uuid) da figurinha, vindo de buscar_figurinhas.' } },
        required: ['id'],
      },
      async execute({ id }) {
        if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return text('Id inválido.');
        location.hash = `#/f/${id.toLowerCase()}`;
        return text(`Abri a figurinha ${id}.`);
      },
    },
    {
      name: 'abrir_editor',
      description: 'Abre o editor pra criar uma figurinha nova. A pessoa escolhe o arquivo (foto, vídeo ou GIF) na tela.',
      inputSchema: { type: 'object', properties: {} },
      async execute() {
        location.hash = '#/criar';
        return text('Abri o editor. Peça pra pessoa escolher ou soltar um arquivo na tela.');
      },
    },
  ];

  try {
    if (typeof mc.registerTool === 'function') tools.forEach((t) => mc.registerTool(t));
    else if (typeof mc.provideContext === 'function') mc.provideContext({ tools });
  } catch (e) {
    console.warn('WebMCP:', e);
  }
})();
