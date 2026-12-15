-- Correctifs transversaux des avis, fils de commentaires et réponses vidéo.
begin;

-- Les visiteurs gardent les champs publics d'un avis boutique, jamais buyer_id.
revoke select on table public.shop_reviews from anon;
grant select (id, shop_id, rating, comment, created_at)
  on table public.shop_reviews to anon;

-- La limite est appliquée aussi aux appels directs à l'API.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.shop_reviews'::regclass
      and conname = 'shop_reviews_comment_max_length'
  ) then
    alter table public.shop_reviews
      add constraint shop_reviews_comment_max_length
      check (comment is null or char_length(comment) <= 2000) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.company_reviews'::regclass
      and conname = 'company_reviews_comment_max_length'
  ) then
    alter table public.company_reviews
      add constraint company_reviews_comment_max_length
      check (comment is null or char_length(comment) <= 2000) not valid;
  end if;
end;
$$;

-- Un parent avec des réponses ne peut pas être déplacé vers une autre publication.
create or replace function public.guard_comment_parent_post()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.post_id is distinct from old.post_id
     and exists (
       select 1 from public.comments child
       where child.parent_comment_id = old.id
     ) then
    raise exception 'Une publication contenant des réponses ne peut pas être déplacée.'
      using errcode = '23514';
  end if;

  if new.parent_comment_id is not null and not exists (
    select 1 from public.comments parent
    where parent.id = new.parent_comment_id
      and parent.post_id = new.post_id
  ) then
    raise exception 'Le commentaire parent doit appartenir à la même publication.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Recalculer les compteurs des deux publications si un commentaire est déplacé.
create or replace function public.baaro_sync_post_comment_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.posts p
       set comments_count = (select count(*)::int from public.comments c where c.post_id = old.post_id)
     where p.id = old.post_id;
    return old;
  elsif tg_op = 'UPDATE' then
    update public.posts p
       set comments_count = (select count(*)::int from public.comments c where c.post_id = old.post_id)
     where p.id = old.post_id;
    if new.post_id is distinct from old.post_id then
      update public.posts p
         set comments_count = (select count(*)::int from public.comments c where c.post_id = new.post_id)
       where p.id = new.post_id;
    end if;
    return new;
  else
    update public.posts p
       set comments_count = (select count(*)::int from public.comments c where c.post_id = new.post_id)
     where p.id = new.post_id;
    return new;
  end if;
end;
$$;

drop trigger if exists trg_baaro_post_comment_count on public.comments;
create trigger trg_baaro_post_comment_count
  after insert or delete or update of post_id on public.comments
  for each row execute function public.baaro_sync_post_comment_count();

-- Recalculer le badge lors de la suppression ou du déplacement d'une vidéo-réponse.
drop trigger if exists trg_video_reply_flag on public.videos;
create or replace function public.sync_comment_video_reply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' and old.reply_to_comment_id is not null then
    update public.video_comments c
       set has_video_reply = exists (
         select 1 from public.videos v
         where v.reply_to_comment_id = old.reply_to_comment_id
       )
     where c.id = old.reply_to_comment_id;
  end if;
  if tg_op <> 'DELETE' and new.reply_to_comment_id is not null then
    update public.video_comments c
       set has_video_reply = exists (
         select 1 from public.videos v
         where v.reply_to_comment_id = new.reply_to_comment_id
       )
     where c.id = new.reply_to_comment_id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists trg_video_reply_consistency on public.videos;
create trigger trg_video_reply_consistency
  after insert or delete or update of reply_to_comment_id on public.videos
  for each row execute function public.sync_comment_video_reply();

update public.video_comments c
   set has_video_reply = exists (
     select 1 from public.videos v where v.reply_to_comment_id = c.id
   )
 where c.has_video_reply is distinct from exists (
   select 1 from public.videos v where v.reply_to_comment_id = c.id
 );

revoke all on function public.guard_comment_parent_post() from public, anon, authenticated;
revoke all on function public.baaro_sync_post_comment_count() from public, anon, authenticated;
revoke all on function public.sync_comment_video_reply() from public, anon, authenticated;

commit;
