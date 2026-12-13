export function getSupportedRecorderTypes(MediaRecorderCtor, candidates) {
  if (typeof MediaRecorderCtor !== "function" ||
      typeof MediaRecorderCtor.isTypeSupported !== "function") return [];

  return candidates.filter((type) => {
    try {
      return MediaRecorderCtor.isTypeSupported(type);
    } catch {
      return false;
    }
  });
}

export function createRecorderWithFallback(stream, MediaRecorderCtor, candidates, options = {}) {
  let lastError = null;

  for (const mimeType of candidates) {
    try {
      return {
        recorder: new MediaRecorderCtor(stream, { ...options, mimeType }),
        mimeType,
      };
    } catch (error) {
      lastError = error;
    }
  }

  const error = new Error("Aucun format vidéo compatible n'a pu démarrer l'enregistrement.");
  if (lastError) error.cause = lastError;
  throw error;
}
