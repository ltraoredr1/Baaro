alter table public.stories
  add column if not exists audio_artist text,
  add column if not exists audio_license text,
  add column if not exists audio_source_url text;

alter table public.story_highlight_items
  add column if not exists audio_artist text,
  add column if not exists audio_license text,
  add column if not exists audio_source_url text;
