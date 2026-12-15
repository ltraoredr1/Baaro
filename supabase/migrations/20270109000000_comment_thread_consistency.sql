-- Une réponse de commentaire doit rester dans le même fil de publication.
begin;

alter table public.comments
  add column if not exists parent_comment_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.comments'::regclass
      and conname = 'comments_parent_comment_id_fkey'
  ) then
    alter table public.comments
      add constraint comments_parent_comment_id_fkey
      foreign key (parent_comment_id) references public.comments(id)
      on delete set null;
  end if;
end;
$$;

create index if not exists comments_parent_comment_id_idx
  on public.comments (parent_comment_id);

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
