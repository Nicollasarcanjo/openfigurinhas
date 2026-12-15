# OpenFigurinhas

Crie **figurinhas com áudio pro WhatsApp** a partir de qualquer vídeo: escolha o trecho, enquadre em 512×512 e exporte pronto pra mandar.

![Tela do OpenFigurinhas](docs/tela.png)

## O que faz

- **Corta o vídeo**: arraste a seleção na linha do tempo ou use os atalhos de 1 s a 5 s (o WhatsApp guarda até 5 s de áudio em figurinha feita de vídeo).
- **Enquadra**: quadrado arrastável com zoom (rodinha do mouse), ou o vídeo inteiro com fundo transparente ou colorido.
- **Áudio**: mantém o som original, troca por outro arquivo (música, meme, sua voz) escolhendo de onde começa, ou tira o som. Volume até 200%, com fade curtinho pra não estalar.
- **Exporta**:
  - **MP4 512×512 com áudio**: vira figurinha com som no editor do WhatsApp.
  - **WebP animada ≤ 500 KB**: figurinha animada sem som, direto no WhatsApp Web/Desktop. O app reduz qualidade e fps sozinho até caber no limite.
- **Manda pro WhatsApp**: botão que copia o arquivo (Windows) pra colar com Ctrl+V, atalhos pro WhatsApp Web/Desktop e "mostrar na pasta".
- Aceita MP4, MOV, WEBM, MKV e GIF. Se o navegador não tocar o formato (ex.: HEVC do iPhone), o app gera uma prévia sozinho.
- Tudo roda **localmente** com ffmpeg: nenhum vídeo sai do seu computador.

## Como usar

Precisa do [Node.js](https://nodejs.org) 18 ou mais novo.

**Windows:** dê dois cliques em `iniciar.bat`. Na primeira vez ele instala o ffmpeg (uma vez só) e abre o navegador.

**macOS / Linux:**

```bash
./iniciar.sh
```

Ou manualmente:

```bash
npm install
npm start
```

Abre em `http://localhost:3737`. As figurinhas ficam na pasta `exportadas/`.

## Mandando pro WhatsApp

**Com som (MP4)**

1. Clique em **Copiar arquivo** e cole (Ctrl+V) na conversa com você mesmo no WhatsApp, ou arraste o MP4.
2. No celular, salve o vídeo na galeria.
3. Em qualquer conversa: figurinhas → **Criar** → escolha o vídeo.
4. No editor, toque no ícone de som e mantenha o **áudio original**. Envie e favorite.

> A figurinha com som do WhatsApp (lançada em novembro de 2026) é montada pelo editor do próprio app, por isso o último passo é lá. O OpenFigurinhas entrega o vídeo já cortado, quadrado e com o áudio no ponto.

**Sem som (WebP)**

Arraste o `.webp` pra qualquer conversa no WhatsApp Web ou Desktop. Ele vai direto como figurinha animada.

## Estrutura

```
server.js        servidor local (Node puro) + chamadas ao ffmpeg
public/          interface (HTML, CSS e JS sem framework)
iniciar.bat      atalho pro Windows
iniciar.sh       atalho pro macOS/Linux
exportadas/      figurinhas geradas (criada ao rodar)
```

Variáveis opcionais: `PORT` (padrão 3737) e `FFMPEG_PATH` (usar outro ffmpeg). `npm run dev` inicia sem abrir o navegador.

## Licença

MIT
