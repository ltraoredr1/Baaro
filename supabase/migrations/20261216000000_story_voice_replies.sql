-- Réponses vocales aux Stories : métadonnées du média stocké sur R2.
begin;
alter table public.story_replies
  add column if not exists audio_url text,
  add column if not exists audio_seconds integer;
alter table public.story_replies
  drop constraint if exists story_replies_audio_check;
alter table public.story_replies
  add constraint story_replies_audio_check check (
    (audio_url is null and audio_seconds is null)
    or (audio_url like 'https://%' and audio_seconds between 1 and 120)
  );
commit;
