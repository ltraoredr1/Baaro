-- Autorisation de téléchargement définie par le créateur pour chaque vidéo.
-- Les anciennes publications restent protégées par défaut.
ALTER TABLE public.videos
ADD COLUMN IF NOT EXISTS allow_download boolean NOT NULL DEFAULT false;
