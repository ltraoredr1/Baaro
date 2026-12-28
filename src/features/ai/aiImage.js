// Réduit la photo sur l'appareil avant envoi (moins de données, moins de coût).
// La réencoder en JPEG retire aussi les métadonnées, dont la position GPS.
const MAX_SIDE = 1280;
const PDF_MAX_BYTES = 3_000_000;

// Le PDF part tel quel : il n'est ni réduit ni nettoyé.
function preparePdf(file) {
  if (file.size > PDF_MAX_BYTES) throw new Error("PDF trop lourd (3 Mo maximum).");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        mimeType: "application/pdf",
        data: String(reader.result).split(",")[1],
        name: file.name,
      });
    reader.onerror = () => reject(new Error("Impossible de lire ce PDF."));
    reader.readAsDataURL(file);
  });
}

export async function prepareAiImage(file) {
  if (file?.type === "application/pdf") return preparePdf(file);
  if (!file?.type?.startsWith("image/")) throw new Error("Choisis une image ou un PDF.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const preview = canvas.toDataURL("image/jpeg", 0.8);
    return { mimeType: "image/jpeg", data: preview.split(",")[1], preview };
  } catch {
    throw new Error("Impossible de lire cette image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
