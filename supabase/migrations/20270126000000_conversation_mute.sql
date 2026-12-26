-- Sourdine par conversation (même table que les épingles et archives). Réexécutable.
alter table public.conversation_prefs
  add column if not exists muted boolean not null default false;
notify pgrst, 'reload schema';
