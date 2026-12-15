/*
 * Configuração do OpenFigurinhas.
 *
 * Biblioteca pública (Supabase): URL do projeto e a chave pública (publishable / anon).
 * Painel do Supabase → Project Settings → API Keys. Essa chave é pública por natureza:
 * quem protege os dados são as regras de supabase/schema.sql.
 * NUNCA cole aqui a chave secreta (sb_secret_… / service_role) nem a senha do banco.
 *
 * Sem essas duas linhas o site funciona só com figurinhas privadas.
 */
window.CONFIG = {
  supabaseUrl: 'https://euolnwuvgkmaogckkdpb.supabase.co',
  supabaseAnonKey: 'sb_publishable_NydNkmjiobHaaxoo_xVkhw_4ALlrfGg',
  bucket: 'figurinhas',

  // Onde baixar o motor (ffmpeg.wasm, ~30 MB, só na primeira vez). Padrão: CDN unpkg (não gasta a sua hospedagem).
  // ffmpegCoreBase: 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm',
};
