-- Nouveau thème par défaut « aurore » pour les nouveaux comptes.
-- Les comptes existants gardent le thème qu'ils ont déjà.
ALTER TABLE public.user_settings ALTER COLUMN theme SET DEFAULT 'aurore';
