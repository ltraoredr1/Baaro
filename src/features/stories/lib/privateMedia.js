import { supabase } from '../../../supabaseClient.js';
import { signStoryMedia } from '../../../lib/externalMedia.js';

// Chaque lien signé est isolé par UUID du compte connecté.
const cache = new Map(); // userId:référence -> { url, until }
const isPrivate = (value) => typeof value === 'string' && value.startsWith('private:');
const cacheKey = (userId, ref) => `${userId}:${ref}`;
const fresh = (userId, ref) => cache.get(cacheKey(userId, ref))?.until > Date.now();

/** Remplace les références privées par des liens temporaires. Ne bloque jamais le fil. */
export async function resolveStoryMedia(stories) {
  if (!Array.isArray(stories) || !stories.length) return stories || [];

  let userId = null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    userId = session?.user?.id || null;
  } catch (error) {
    console.warn('[Stories] session média indisponible :', error?.message || error);
  }

  if (!userId) return stories;

  const missing = stories
    .filter((s) => [s.media_url, s.audio_url].some((ref) => isPrivate(ref) && !fresh(userId, ref)))
    .map((s) => s.id);

  try {
    for (let i = 0; i < missing.length; i += 100) {
      const { urls, expiresIn } = await signStoryMedia(missing.slice(i, i + 100), userId);
      const until = Date.now() + Math.max(0, expiresIn - 3600) * 1000;
      for (const [ref, url] of Object.entries(urls)) {
        if (url) cache.set(cacheKey(userId, ref), { url, until });
      }
    }
  } catch (error) {
    console.warn('[Stories] médias privés :', error?.message || error);
  }

  // Ne jamais restituer un lien signé si le compte a changé pendant le chargement.
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user?.id !== userId) return stories;
  } catch {
    return stories;
  }

  const swap = (ref) => (
    isPrivate(ref) ? cache.get(cacheKey(userId, ref))?.url || ref : ref
  );

  return stories.map((s) => ({
    ...s,
    media_url: swap(s.media_url),
    audio_url: swap(s.audio_url),
  }));
}
