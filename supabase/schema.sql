-- OpenFigurinhas — banco da biblioteca pública (Supabase).
-- Rode tudo de uma vez no painel: SQL Editor → New query → cole → Run.
-- Pode rodar de novo sem problema (é idempotente).

-- ============================================================ figurinhas

create table if not exists public.figurinhas (
  id          uuid primary key,
  nome        text not null check (char_length(btrim(nome)) between 1 and 40),
  autor       text not null default 'Anônimo' check (char_length(btrim(autor)) between 1 and 40),
  tipo        text not null check (tipo in ('foto', 'video', 'gif')),
  tem_audio   boolean not null default false,
  duracao     numeric(4, 2) check (duracao is null or duracao between 0 and 10),
  webp_path   text not null,
  mp4_path    text,
  downloads   integer not null default 0 check (downloads >= 0),
  oculta      boolean not null default false, -- moderação: marque true no painel pra esconder
  criada_em   timestamptz not null default now(),
  -- os arquivos sempre se chamam <id>.webp / <id>.mp4: ninguém aponta pra arquivo de outra figurinha
  constraint webp_do_proprio_id check (webp_path = id::text || '.webp'),
  constraint mp4_do_proprio_id check (mp4_path is null or mp4_path = id::text || '.mp4')
);

create index if not exists figurinhas_recentes on public.figurinhas (criada_em desc) where not oculta;
create index if not exists figurinhas_baixadas on public.figurinhas (downloads desc, criada_em desc) where not oculta;

alter table public.figurinhas enable row level security;

drop policy if exists "ler figurinhas visiveis" on public.figurinhas;
create policy "ler figurinhas visiveis" on public.figurinhas
  for select to anon, authenticated
  using (not oculta);

-- publicar: só figurinha nova, zerada e visível (sem update nem delete pra ninguém)
drop policy if exists "publicar figurinha" on public.figurinhas;
create policy "publicar figurinha" on public.figurinhas
  for insert to anon, authenticated
  with check (downloads = 0 and oculta = false and criada_em > now() - interval '5 minutes');

-- o Supabase dá permissões amplas por padrão; RLS não cobre TRUNCATE, então tira tudo que não é usado
revoke update, delete, truncate, references, trigger on public.figurinhas from anon, authenticated;

-- ============================================================ downloads e estatísticas

-- conta um download (a única forma de mexer no contador)
create or replace function public.registrar_download(fig uuid)
returns integer
language sql
security definer
set search_path = public
as $$
  update public.figurinhas
     set downloads = downloads + 1
   where id = fig and not oculta
  returning downloads;
$$;

create or replace function public.estatisticas()
returns table (figurinhas bigint, downloads bigint)
language sql
stable
security definer
set search_path = public
as $$
  select count(*), coalesce(sum(downloads), 0)
    from public.figurinhas
   where not oculta;
$$;

revoke all on function public.registrar_download(uuid) from public;
revoke all on function public.estatisticas() from public;
grant execute on function public.registrar_download(uuid) to anon, authenticated;
grant execute on function public.estatisticas() to anon, authenticated;

-- ============================================================ denúncias

create table if not exists public.denuncias (
  id            bigint generated always as identity primary key,
  figurinha_id  uuid not null references public.figurinhas (id) on delete cascade,
  motivo        text check (char_length(motivo) <= 300),
  criada_em     timestamptz not null default now()
);

alter table public.denuncias enable row level security;

drop policy if exists "denunciar" on public.denuncias;
create policy "denunciar" on public.denuncias
  for insert to anon, authenticated
  with check (true);
-- ninguém de fora lê as denúncias: só você, no painel (Table Editor → denuncias)
revoke select, update, delete, truncate, references, trigger on public.denuncias from anon, authenticated;

-- ============================================================ arquivos (Storage)

-- bucket público pra leitura; só aceita WebP/MP4 de até 3 MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('figurinhas', 'figurinhas', true, 3145728, array['image/webp', 'video/mp4'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- enviar: só arquivo novo, com nome <uuid>.webp, <uuid>.mp4 ou <uuid>-mini.webp (miniatura da vitrine).
-- Sem sobrescrever nem apagar.
drop policy if exists "enviar figurinha" on storage.objects;
create policy "enviar figurinha" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'figurinhas'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.webp|\.mp4|-mini\.webp)$'
  );

-- ============================================================ moderação (pelo painel)
-- Esconder:  update public.figurinhas set oculta = true where id = '...';
-- Ver denúncias: select d.*, f.nome, f.autor from public.denuncias d join public.figurinhas f on f.id = d.figurinha_id order by d.criada_em desc;
