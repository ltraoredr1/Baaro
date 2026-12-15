-- Commentaires : modification des commentaires vidéo, signalements plus sûrs (rejouable).
begin;

-- Les commentaires vidéo peuvent maintenant être modifiés (« modifié » affiché).
alter table public.video_comments add column if not exists updated_at timestamptz;

alter table public.video_comments drop constraint if exists video_comments_content_length;
alter table public.video_comments add constraint video_comments_content_length
  check (char_length(btrim(content)) between 1 and 2000) not valid;

-- On ne signale pas son propre commentaire.
drop policy if exists "comment_reports_insert_own" on public.comment_reports;
create policy "comment_reports_insert_own" on public.comment_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and (
    exists (select 1 from public.comments c
             where c.id = comment_reports.comment_id and c.author_id <> (select auth.uid()))
    or exists (select 1 from public.video_comments v
                where v.id = comment_reports.video_comment_id and v.author_id <> (select auth.uid()))
  ));

-- Anti-abus : 30 signalements par heure et par membre.
create or replace function public.guard_comment_report_rate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.comment_reports r
       where r.reporter_id = new.reporter_id
         and r.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop de signalements. Réessaie plus tard.' using errcode = '54000';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_comment_report_rate() from public, anon, authenticated;

drop trigger if exists comment_reports_rate on public.comment_reports;
create trigger comment_reports_rate before insert on public.comment_reports
  for each row execute function public.guard_comment_report_rate();

create index if not exists comment_reports_reporter_idx
  on public.comment_reports (reporter_id, created_at desc);

commit;
