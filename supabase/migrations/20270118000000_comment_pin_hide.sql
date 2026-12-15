-- Commentaires : épinglage et masquage automatique après signalements (rejouable).
begin;

alter table public.comments add column if not exists is_pinned boolean not null default false;
alter table public.comments add column if not exists hidden_at timestamptz;
alter table public.video_comments add column if not exists is_pinned boolean not null default false;
alter table public.video_comments add column if not exists hidden_at timestamptz;

-- Un seul commentaire épinglé par publication ou vidéo.
create unique index if not exists comments_one_pinned_idx
  on public.comments (post_id) where is_pinned;
create unique index if not exists video_comments_one_pinned_idx
  on public.video_comments (video_id) where is_pinned;

-- 3 membres différents signalent un commentaire : il est masqué en attendant la modération.
create or replace function public.auto_hide_reported_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.comment_id is not null then
    if (select count(distinct r.reporter_id) from public.comment_reports r
         where r.comment_id = new.comment_id and r.resolved_at is null) >= 3 then
      update public.comments set hidden_at = coalesce(hidden_at, now()) where id = new.comment_id;
    end if;
  elsif new.video_comment_id is not null then
    if (select count(distinct r.reporter_id) from public.comment_reports r
         where r.video_comment_id = new.video_comment_id and r.resolved_at is null) >= 3 then
      update public.video_comments set hidden_at = coalesce(hidden_at, now()) where id = new.video_comment_id;
    end if;
  end if;
  return null;
end;
$$;

revoke all on function public.auto_hide_reported_comment() from public, anon, authenticated;

drop trigger if exists comment_reports_auto_hide on public.comment_reports;
create trigger comment_reports_auto_hide after insert on public.comment_reports
  for each row execute function public.auto_hide_reported_comment();

commit;
