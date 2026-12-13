-- Commentaires vocaux sous les vidéos (rejouable)
begin;

alter table public.video_comments add column if not exists audio_url text;
alter table public.video_comments add column if not exists audio_seconds integer;

alter table public.video_comments drop constraint if exists video_comments_audio_check;
alter table public.video_comments add constraint video_comments_audio_check check (
  (audio_url is null and audio_seconds is null)
  or (audio_url like 'https://%' and audio_seconds between 1 and 120)
);

commit;
