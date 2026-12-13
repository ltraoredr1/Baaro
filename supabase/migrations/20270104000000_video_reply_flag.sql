-- Badge « Réponse vidéo » : le client n'a aucun droit UPDATE sur video_comments,
-- c'est donc la base qui le pose à la publication d'une réponse.
create or replace function public.mark_comment_video_reply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.video_comments
     set has_video_reply = true
   where id = new.reply_to_comment_id;
  return new;
end;
$$;

revoke all on function public.mark_comment_video_reply() from public, anon, authenticated;

drop trigger if exists trg_video_reply_flag on public.videos;
create trigger trg_video_reply_flag
  after insert on public.videos
  for each row when (new.reply_to_comment_id is not null)
  execute function public.mark_comment_video_reply();

update public.video_comments c
   set has_video_reply = true
 where exists (select 1 from public.videos v where v.reply_to_comment_id = c.id);
