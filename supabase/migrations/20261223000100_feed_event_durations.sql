BEGIN;

ALTER TABLE public.feed_events
  ADD COLUMN IF NOT EXISTS duration_seconds integer NOT NULL DEFAULT 0;

ALTER TABLE public.feed_events
  DROP CONSTRAINT IF EXISTS feed_events_duration_seconds_check;

ALTER TABLE public.feed_events
  ADD CONSTRAINT feed_events_duration_seconds_check
  CHECK (duration_seconds BETWEEN 0 AND 86400);

NOTIFY pgrst, 'reload schema';
COMMIT;
