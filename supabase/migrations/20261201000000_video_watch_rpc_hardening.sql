-- La surcharge à 8 paramètres écrit directement les événements de visionnage
-- sans validation des durées, de la visibilité vidéo ni de l'idempotence.
-- Le client BAARO utilise la surcharge sécurisée (uuid, real) à la place.
REVOKE ALL ON FUNCTION public.record_video_watch(
  uuid, integer, integer, boolean, boolean, boolean, boolean, text
) FROM PUBLIC, anon, authenticated;
