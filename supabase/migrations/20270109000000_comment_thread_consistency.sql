-- Une réponse de commentaire doit rester dans le même fil de publication.
begin;

create or replace function public.guard_comment_parent_post()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.parent_comment_id is not null and not exists (
    select 1
    from public.comments parent
    where parent.id = new.parent_comment_id
      and parent.post_id = new.post_id
  ) then
    raise exception 'Le commentaire parent doit appartenir à la même publication.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists comments_parent_same_post on public.comments;
create trigger comments_parent_same_post
  before insert or update of parent_comment_id, post_id on public.comments
  for each row execute function public.guard_comment_parent_post();

revoke all on function public.guard_comment_parent_post() from public, anon, authenticated;

commit;
