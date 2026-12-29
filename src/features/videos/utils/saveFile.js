import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";

const CHUNK_BYTES = 1024 * 1024;

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// Par morceaux : une vidéo entière en mémoire ferait planter les petits téléphones.
async function writeNative(blob, path, directory) {
  for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
    const data = await toBase64(blob.slice(offset, offset + CHUNK_BYTES));
    if (offset === 0) {
      await Filesystem.writeFile({ path, data, directory, recursive: true });
    } else {
      await Filesystem.appendFile({ path, data, directory });
    }
  }
}

/** Prépare un fichier natif temporaire recevant les fragments de MediaRecorder. */
export async function createNativeVideoWriter(fileBaseName) {
  if (!Capacitor.isNativePlatform()) return null;

  const safeBaseName = String(fileBaseName || "video")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 100) || "video";
  const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const partialPath = `BAARO/.${safeBaseName}-${nonce}.part`;
  const probePath = `BAARO/.${safeBaseName}-${nonce}.probe`;
  let lastError = null;

  for (const directory of [Directory.Documents, Directory.External]) {
    try {
      try {
        await Filesystem.mkdir({ path: "BAARO", directory, recursive: true });
      } catch (mkdirError) {
        // mkdir peut signaler que le dossier existe déjà.
        try {
          await Filesystem.stat({ path: "BAARO", directory });
        } catch {
          throw mkdirError;
        }
      }
      // Vérifie le chemin d’écriture binaire avant le début de l’enregistrement.
      await Filesystem.writeFile({ path: probePath, data: "AA==", directory, recursive: true });
      await Filesystem.appendFile({ path: probePath, data: "AA==", directory });
      await Filesystem.deleteFile({ path: probePath, directory });

      let bytesWritten = 0;
      let finished = false;
      return {
        async write(blob) {
          if (finished) throw new Error("Le fichier de téléchargement est déjà fermé.");
          if (!blob?.size) return;
          for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
            const part = blob.slice(offset, offset + CHUNK_BYTES);
            const data = await toBase64(part);
            if (bytesWritten === 0) {
              await Filesystem.writeFile({ path: partialPath, data, directory, recursive: true });
            } else {
              await Filesystem.appendFile({ path: partialPath, data, directory });
            }
            bytesWritten += part.size;
          }
        },
        async finish(extension) {
          if (finished) throw new Error("Le fichier de téléchargement est déjà fermé.");
          if (!bytesWritten) throw new Error("Aucun contenu vidéo n'a été enregistré.");
          const safeExtension = String(extension || "webm").replace(/[^a-zA-Z0-9]/g, "") || "webm";
          const finalPath = `BAARO/${safeBaseName}.${safeExtension}`;
          await Filesystem.rename({ from: partialPath, to: finalPath, directory });
          finished = true;
          return directory === Directory.Documents
            ? "Enregistrée dans Documents/BAARO"
            : "Enregistrée dans Android/data/com.baaro.app/files/BAARO";
        },
        async abort() {
          if (finished) return;
          finished = true;
          await Filesystem.deleteFile({ path: partialPath, directory }).catch(() => {});
        },
      };
    } catch (error) {
      lastError = error;
      await Filesystem.deleteFile({ path: partialPath, directory }).catch(() => {});
      await Filesystem.deleteFile({ path: probePath, directory }).catch(() => {});
    }
  }

  throw new Error("Impossible de préparer le stockage pour la vidéo.", { cause: lastError });
}

/** Enregistre le fichier et renvoie le message à afficher. */
export async function saveFile(blob, fileName) {
  if (Capacitor.isNativePlatform()) {
    const path = `BAARO/${fileName}`;
    try {
      await writeNative(blob, path, Directory.Documents);
      return "Enregistrée dans Documents/BAARO";
    } catch (error) {
      // Anciens Android sans accès à Documents : dossier propre à l'application.
      console.warn("[video-download] Documents inaccessible :", error);
      await writeNative(blob, path, Directory.External);
      return "Enregistrée dans Android/data/com.baaro.app/files/BAARO";
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return "Fichier téléchargé";
}
