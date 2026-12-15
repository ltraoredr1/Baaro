-- Module commentaires : colonnes manquantes, écriture réservée à l'API, temps réel (rejouable).
begin;

-- Le fil lit et écrit updated_at : la colonne n'existait dans aucune migration.
alter table public.comments add column if not exists updated_at timestamptz;
alter table public.comments
  add column if not exists parent_comment_id uuid references public.comments(id) on delete set null;

-- Création et modification passent par l'API (modération, blocages, notifications).
drop policy if exists "comments_insert" on public.comments;
drop policy if exists "comments_own_update" on public.comments;
revoke insert, update on table public.comments from anon, authenticated;
revoke insert, update on table public.video_comments from anon, authenticated;

alter table public.comments drop constraint if exists comments_text_length;
alter table public.comments add constraint comments_text_length
  check (char_length(btrim(text)) between 1 and 2000) not valid;

create index if not exists comments_post_created_idx
  on public.comments (post_id, created_at desc);
create index if not exists video_comments_video_created_idx
  on public.video_comments (video_id, created_at desc);
create index if not exists video_comments_parent_idx
  on public.video_comments (parent_comment_id);

-- Une réponse vidéo reste dans le fil de la même vidéo.
create or replace function public.guard_video_comment_parent()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.parent_comment_id is not null and not exists (
    select 1 from public.video_comments parent
    where parent.id = new.parent_comment_id
      and parent.video_id = new.video_id
  ) then
    raise exception 'Le commentaire parent doit appartenir à la même vidéo.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_video_comment_parent() from public, anon, authenticated;

drop trigger if exists video_comments_parent_same_video on public.video_comments;
create trigger video_comments_parent_same_video
  before insert or update of parent_comment_id, video_id on public.video_comments
  for each row execute function public.guard_video_comment_parent();

-- Temps réel.
do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;
  foreach t in array array['comments', 'video_comments', 'community_space_task_comments'] loop
    if to_regclass('public.' || t) is not null and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

commit;
