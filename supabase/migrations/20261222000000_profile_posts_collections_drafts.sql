-- BAARO — galerie profil, épingles, collections et brouillons multi-appareils
begin;

alter table public.posts add column if not exists is_pinned boolean not null default false;
create index if not exists posts_author_pinned_created_idx on public.posts (author_id, is_pinned desc, created_at desc);

alter table public.post_bookmarks add column if not exists collection text;
create index if not exists post_bookmarks_user_collection_idx on public.post_bookmarks (user_id, collection, created_at desc);

create table if not exists public.post_drafts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  text text not null default '',
  mood text,
  is_shadow boolean not null default false,
  shadow_village text,
  poll_data jsonb,
  updated_at timestamptz not null default now()
);
alter table public.post_drafts enable row level security;
drop policy if exists post_drafts_owner_select on public.post_drafts;
create policy post_drafts_owner_select on public.post_drafts for select to authenticated using (auth.uid() = user_id);
drop policy if exists post_drafts_owner_insert on public.post_drafts;
create policy post_drafts_owner_insert on public.post_drafts for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists post_drafts_owner_update on public.post_drafts;
create policy post_drafts_owner_update on public.post_drafts for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists post_drafts_owner_delete on public.post_drafts;
create policy post_drafts_owner_delete on public.post_drafts for delete to authenticated using (auth.uid() = user_id);

drop policy if exists post_bookmarks_owner_update on public.post_bookmarks;
create policy post_bookmarks_owner_update on public.post_bookmarks for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
commit;
