BEGIN;

-- Un nouvel essai après perte de réponse réutilise la même clé client.
-- L'index unique transforme les doubles INSERT en conflit récupérable côté client.
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS posts_author_client_request_unique
  ON public.posts (author_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
