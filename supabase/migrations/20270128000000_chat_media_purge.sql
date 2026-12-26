-- Fichiers des messages supprimés : mis en attente, puis effacés par le serveur. Réexécutable.
begin;

create table if not exists public.media_deletion_queue (
  id bigint generated always as identity primary key,
  sender_id uuid not null,
  media_url text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);
-- Réservée au serveur : aucune règle d'accès pour les utilisateurs.
alter table public.media_deletion_queue enable row level security;
revoke all on public.media_deletion_queue from anon, authenticated;
grant select, update, delete on public.media_deletion_queue to service_role;

create index if not exists idx_messages_media_url
  on public.messages (media_url) where media_url is not null;

create or replace function public.queue_message_media() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into media_deletion_queue (sender_id, media_url) values (old.sender_id, old.media_url);
  return old;
end $$;
revoke all on function public.queue_message_media() from public, anon, authenticated;

drop trigger if exists messages_queue_media on public.messages;
create trigger messages_queue_media
  after delete on public.messages
  for each row when (old.media_url is not null)
  execute function public.queue_message_media();

notify pgrst, 'reload schema';
commit;
