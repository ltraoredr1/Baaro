-- A share may be counted only when its authenticated actor can view the video.
begin;

drop policy if exists video_shares_insert_own on public.video_shares;

create policy video_shares_insert_own
  on public.video_shares
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.videos v
      where v.id = video_shares.video_id
        and public.can_view_video(v.visibility, v.author_id)
        and not public.is_blocked(auth.uid(), v.author_id)
    )
  );

commit;
