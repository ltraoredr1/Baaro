-- Épingles et archives des conversations, synchronisées entre les appareils.
-- Réexécutable.
begin;

create table if not exists public.conversation_prefs (
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  pinned boolean not null default false,
  archived_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, conversation_id)
);

alter table public.conversation_prefs enable row level security;

drop policy if exists conversation_prefs_own on public.conversation_prefs;
create policy conversation_prefs_own on public.conversation_prefs
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.conversations c
       where c.id = conversation_id and auth.uid() in (c.user1_id, c.user2_id)
    )
  );

revoke all on public.conversation_prefs from anon;
grant select, insert, update, delete on public.conversation_prefs to authenticated;

notify pgrst, 'reload schema';
commit;
