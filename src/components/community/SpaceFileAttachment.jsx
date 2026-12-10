import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { getSpaceFileDownloadUrl } from "../../lib/spaceFiles.js";

function prettySize(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export default function SpaceFileAttachment({ fileId, label, C }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const download = async () => {
    if (!fileId || loading) return;
    setLoading(true);
    setError("");
    try {
      const url = await getSpaceFileDownloadUrl(fileId);
      window.location.assign(url);
    } catch (downloadError) {
      setError(downloadError?.message || "Téléchargement indisponible.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={download}
      disabled={loading}
      className="mt-2 flex max-w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs disabled:opacity-60"
      style={{ borderColor: C?.border || "rgba(255,255,255,.2)", background: "rgba(0,0,0,.12)" }}
      aria-label="Télécharger le fichier partagé"
    >
      {loading ? <Loader2 className="animate-spin shrink-0" size={15} /> : <Download className="shrink-0" size={15} />}
      <span className="min-w-0 truncate">{loading ? "Préparation…" : label || "Télécharger le fichier privé"}</span>
      {error && <span className="sr-only" role="status">{error}</span>}
    </button>
  );
}
