export function createVideoChunkSink({
  writer = null,
  onFailure = () => {},
  maxPendingBytes = 16 * 1024 * 1024,
  maxBufferedBytes = 128 * 1024 * 1024,
} = {}) {
  const chunks = [];
  let queue = Promise.resolve();
  let bufferedBytes = 0;
  let pendingBytes = 0;
  let failure = null;

  const fail = (error) => {
    if (failure) return;
    failure = error instanceof Error ? error : new Error(String(error));
    onFailure(failure);
  };

  const flush = async () => {
    await queue;
    if (failure) throw failure;
  };

  return {
    add(chunk) {
      if (failure || !chunk?.size) return;

      if (!writer) {
        bufferedBytes += chunk.size;
        if (bufferedBytes > maxBufferedBytes) {
          fail(new Error("Vidéo trop volumineuse pour la mémoire de cet appareil. Réessaie depuis l’application Android à jour."));
          return;
        }
        chunks.push(chunk);
        return;
      }

      const size = chunk.size;
      if (pendingBytes + size > maxPendingBytes) {
        fail(new Error("Le stockage ne suit pas le débit de la vidéo. Vérifie l’espace disponible."));
        return;
      }
      pendingBytes += size;
      queue = queue
        .then(async () => {
          if (!failure) await writer.write(chunk);
        })
        .catch(fail)
        .finally(() => {
          pendingBytes = Math.max(0, pendingBytes - size);
        });
    },
    flush,
    async finish(type) {
      await flush();
      if (writer) return { blob: null, streamed: true };
      if (!chunks.length) throw new Error("Aucune vidéo n'a été créée.");
      const blob = new Blob(chunks, { type });
      if (!blob.size) throw new Error("Aucune vidéo n'a été créée.");
      return { blob, streamed: false };
    },
  };
}
