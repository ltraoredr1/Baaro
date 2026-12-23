import { signStoryMedia } from '../../../lib/externalMedia.js';

// Le même lien est réutilisé tant qu'il est valable : sinon la vidéo repartirait à zéro.
const cache = new Map(); // référence -> { url, until }
const isPrivate = (value) => typeof value === 'string' && value.startsWith('private:');
const fresh = (ref) => cache.get(ref)?.until > Date.now();

/** Remplace les références privées par des liens temporaires. Ne bloque jamais le fil. */
export async function resolveStoryMedia(stories) {
  const missing = stories
    .filter((s) => [s.media_url, s.audio_url].some((ref) => isPrivate(ref) && !fresh(ref)))
    .map((s) => s.id);
  try {
    for (let i = 0; i < missing.length; i += 100) {
      const { urls, expiresIn } = await signStoryMedia(missing.slice(i, i + 100));
      // Renouvelé une heure avant l'expiration.
      const until = Date.now() + Math.max(0, expiresIn - 3600) * 1000;
      for (const [ref, url] of Object.entries(urls)) cache.set(ref, { url, until });
    }
  } catch (error) {
    console.warn('[Stories] médias privés :', error?.message || error);
  }
  const swap = (ref) => (isPrivate(ref) ? cache.get(ref)?.url || ref : ref);
  return stories.map((s) => ({ ...s, media_url: swap(s.media_url), audio_url: swap(s.audio_url) }));
}
