# OpenFigurinhas

Crie **figurinhas pro WhatsApp de graça** a partir de fotos, vídeos e GIFs, com ou sem som. Escolha o trecho, enquadre em 512×512 e baixe pronto pra mandar. As figurinhas públicas ficam numa **biblioteca** que qualquer um pode baixar.

Não tem backend: o site é estático (Cloudflare Pages), as figurinhas são feitas **no navegador** com [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) e a biblioteca pública fica no **Supabase** (banco + arquivos). Tudo no plano grátis, sem cartão.

![Tela do OpenFigurinhas](docs/tela.png)

## O que faz

- **Biblioteca (página principal)**: vitrine com as figurinhas **mais baixadas** e **todas as figurinhas**, busca por nome/autor, contador de downloads e página própria pra cada figurinha (`#/f/<id>`), com botão de denunciar.
- **Pública ou privada**: ao criar você dá **nome** e **autor** e escolhe. Pública é enviada pro Supabase e aparece na biblioteca. Privada **nunca sai do navegador**: é gerada no seu computador e baixada direto.
- **Fotos, vídeos e GIFs**: foto vira figurinha estática (WebP ≤ 100 KB) e, se você colocar um áudio, também um MP4 com som. Vídeo e GIF viram figurinha animada.
- **Corta o vídeo**: arraste a seleção na linha do tempo ou use os atalhos de 1 s a 5 s (o WhatsApp guarda até 5 s de áudio em figurinha feita de vídeo).
- **Enquadra**: quadrado arrastável com zoom (rodinha do mouse), ou a imagem inteira com fundo transparente ou colorido.
- **Áudio**: mantém o som original, troca por outro arquivo (música, meme, sua voz) escolhendo de onde começa, ou tira o som. Volume até 200%, com fade curtinho pra não estalar.
- **Exporta**:
  - **MP4 512×512 com áudio**: vira figurinha com som no editor do WhatsApp.
  - **WebP ≤ 500 KB (animada) ou ≤ 100 KB (estática)**: direto no WhatsApp Web/Desktop. O app reduz qualidade e fps sozinho até caber.
- Aceita JPG, PNG, WEBP, MP4, MOV, WEBM, MKV e GIF. Se o navegador não tocar o formato (ex.: HEVC do iPhone, GIF), o motor gera uma prévia sozinho.
- **Áreas de anúncio**: espaços prontos na vitrine, no editor e na página da figurinha.

O motor (ffmpeg.wasm, ~30 MB) é baixado do CDN unpkg na primeira vez que a pessoa abre a tela de criar e depois fica no cache do navegador. Não gasta a sua hospedagem nem o Supabase.

**Economia de tráfego:** ao publicar, o motor também gera uma **miniatura de 160 px** (WebP estática de poucos KB, `<id>-mini.webp`). A vitrine só carrega as miniaturas; a figurinha completa só é baixada na página dela ou no download. Os arquivos sobem com cache de 1 ano, então quem volta ao site não baixa de novo.

## Rodar localmente

Precisa do [Node.js](https://nodejs.org) 18 ou mais novo (só pra servir os arquivos; não tem dependências nem build).

```bash
npm start
```

Abre em `http://localhost:3737`.

Sem configurar o Supabase o site já funciona com figurinhas **privadas**; a biblioteca mostra um aviso.

## Ligar a biblioteca (Supabase)

1. Crie um projeto grátis em [supabase.com](https://supabase.com).
2. No painel: **SQL Editor → New query**, cole o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**. Isso cria a tabela, as regras de segurança, o contador de downloads, as denúncias e o bucket de arquivos.
3. Em **Project Settings → API**, copie a **Project URL** e a chave **anon public** pra `public/config.js`:

   ```js
   window.CONFIG = {
     supabaseUrl: 'https://xxxx.supabase.co',
     supabaseAnonKey: 'eyJ...',
     bucket: 'figurinhas',
   };
   ```

   A chave anon é pública por natureza (vai pro navegador de todo mundo). Quem protege os dados são as regras do `schema.sql`: qualquer um lê e publica, ninguém edita nem apaga. **Nunca** coloque a chave `service_role` no site.

**Moderação:** as denúncias ficam na tabela `denuncias` (só você vê, no painel). Pra tirar uma figurinha do ar: `update figurinhas set oculta = true where id = '...';`

## Publicar no Cloudflare Pages

1. Em [dash.cloudflare.com](https://dash.cloudflare.com): **Workers & Pages → Create → Pages → Connect to Git** e escolha este repositório.
2. Configuração do build:
   - **Framework preset:** None
   - **Build command:** deixe vazio
   - **Build output directory:** `public`
3. **Save and Deploy.** O site fica em `https://<nome>.pages.dev` e cada `git push` publica de novo.

O arquivo `public/_headers` define os cabeçalhos de segurança e o cache longo das bibliotecas em `vendor/`. O plano grátis do Cloudflare Pages permite uso comercial (anúncios) e não cobra pelo tráfego dos arquivos do site. Sem cartão cadastrado, não há cobrança. Confira os termos atuais.

Funciona igual em qualquer hospedagem estática: é só apontar a pasta de saída pra `public`.

## Anúncios

O script do **Google AdSense** (`ca-pub-4585061416951305`) já está no `<head>` do `public/index.html` e o `public/ads.txt` já declara a conta. Depois que o site estiver no ar, volte no AdSense e clique em **Verificar** / **Pedir revisão**.

Os espaços de anúncio estão marcados com `data-slot` no HTML. Quando o AdSense aprovar, crie as unidades de anúncio e cole cada bloco em `public/anuncios.js`:

```js
window.ANUNCIOS = {
  cabecalho: '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-XXXX" crossorigin="anonymous"></script>',
  espacos: {
    topo: '<ins class="adsbygoogle" ...></ins><script>(adsbygoogle = window.adsbygoogle || []).push({});</script>',
    // lista, rodape, editor, lateral, detalhe
  },
};
```

| Espaço | Onde |
| --- | --- |
| `topo` | banner abaixo das vantagens, na vitrine |
| `lista` | card no meio de "Todas as figurinhas" (a cada 12) |
| `rodape` | banner no fim da vitrine |
| `editor` | banner embaixo da linha do tempo |
| `lateral` | retângulo na lateral do editor |
| `detalhe` | retângulo na página de uma figurinha |

Espaço sem código mostra a moldura "Anuncie aqui". O AdSense só exibe anúncio no domínio publicado (não em localhost).

## Mandando pro WhatsApp

**Com som (MP4)**

1. Baixe o MP4 e mande na conversa com você mesmo no WhatsApp.
2. No celular, salve o vídeo na galeria.
3. Em qualquer conversa: figurinhas → **Criar** → escolha o vídeo.
4. No editor, toque no ícone de som e mantenha o **áudio original**. Envie e favorite.

> A figurinha com som do WhatsApp (lançada em novembro de 2026) é montada pelo editor do próprio app, por isso o último passo é lá. O OpenFigurinhas entrega o vídeo já cortado, quadrado e com o áudio no ponto.

**Sem som (WebP)**

Arraste o `.webp` pra qualquer conversa no WhatsApp Web ou Desktop. Ele vai direto como figurinha.

## Estrutura

```
public/index.html      página (vitrine + editor)
public/app.js          editor (cortar, enquadrar, áudio, publicar)
public/motor.js        motor no navegador (ffmpeg.wasm): prévia, MP4 e WebP
public/nuvem.js        biblioteca pública (API REST do Supabase)
public/biblioteca.js   vitrine, rotas (#/, #/criar, #/f/<id>) e anúncios
public/config.js       URL e chave pública do Supabase
public/anuncios.js     códigos dos anúncios
public/_headers        cabeçalhos e cache no Cloudflare Pages
public/vendor/         ffmpeg.wasm (@ffmpeg/ffmpeg e @ffmpeg/util, MIT), versão no nome da pasta
supabase/schema.sql    tabela, regras (RLS), funções e bucket
server.js              servidor só pra desenvolvimento local
```

## Licença

MIT
