-- Commentaires vidéo : visibilité, modération et droits de l'auteur (rejouable)
begin;

-- On ne lit que les commentaires d'une vidéo qu'on a le droit de voir.
drop policy if exists "video_comments_read" on public.video_comments;
create policy "video_comments_read" on public.video_comments for select
  using (exists (select 1 from public.videos v where v.id = video_comments.video_id));

-- L'écriture passe uniquement par l'API (modération, blocages, notification).
drop policy if exists "video_comments_insert_own" on public.video_comments;

-- L'auteur d'une vidéo peut retirer les commentaires reçus.
drop policy if exists "video_comments_delete_video_owner" on public.video_comments;
create policy "video_comments_delete_video_owner" on public.video_comments for delete to authenticated
  using (exists (
    select 1 from public.videos v
    where v.id = video_comments.video_id and v.author_id = (select auth.uid())
  ));

commit;
