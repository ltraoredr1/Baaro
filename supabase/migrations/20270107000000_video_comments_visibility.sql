-- Les commentaires suivent exactement la visibilité de leur vidéo parente.
begin;

drop policy if exists "video_comments_read" on public.video_comments;
create policy "video_comments_read" on public.video_comments for select
  using (exists (
    select 1
    from public.videos v
    where v.id = video_comments.video_id
      and public.can_view_video(v.visibility, v.author_id)
  ));

commit;
