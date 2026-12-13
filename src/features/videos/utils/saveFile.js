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
