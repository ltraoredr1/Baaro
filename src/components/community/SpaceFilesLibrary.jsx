import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, FileText, Loader2, Search } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { getSpaceFileDownloadUrl } from "../../lib/spaceFiles.js";
import { userError } from "../../lib/userError.js";

function prettySize(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function kindOf(mime) {
  const type = String(mime || "");
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  return "doc";
}

const KINDS = [
  { id: "all", label: "Tous" },
  { id: "doc", label: "Documents" },
  { id: "image", label: "Images" },
  { id: "audio", label: "Audio" },
  { id: "video", label: "Vidéos" },
];
const PAGE = 50;

export default function SpaceFilesLibrary({ groupId, C, onBack }) {
  const [files, setFiles] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [busyId, setBusyId] = useState(null);
  const requestRef = useRef(0);

  const load = useCallback(async (offset = 0) => {
    const requestId = ++requestRef.current;
    if (!groupId) { setFiles([]); setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const { data, error: loadError } = await supabase
        .from("community_space_files")
        .select("id,file_name,mime_type,byte_size,created_at,uploaded_by")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (requestId !== requestRef.current) return;
      if (loadError) throw loadError;
      const rows = data || [];
      setHasMore(rows.length === PAGE);
      setFiles((current) => (offset ? [...current, ...rows] : rows));
      const ids = [...new Set(rows.map((row) => row.uploaded_by).filter(Boolean))];
      if (ids.length) {
        const { data: people } = await supabase.from("profiles").select("id,display_name,handle").in("id", ids);
        if (requestId === requestRef.current && people) {
          setProfiles((current) => ({ ...current, ...Object.fromEntries(people.map((person) => [person.id, person])) }));
        }
      }
    } catch (loadError) {
      if (requestId === requestRef.current) setError(userError(loadError, "Chargement impossible"));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void load(0);
    return () => { requestRef.current += 1; };
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((file) => (
      (kind === "all" || kindOf(file.mime_type) === kind)
      && (!q || String(file.file_name || "").toLowerCase().includes(q))
    ));
  }, [files, query, kind]);

  const download = async (file) => {
    if (busyId) return;
    setBusyId(file.id);
    setError("");
    try {
      window.location.assign(await getSpaceFileDownloadUrl(file.id));
    } catch (downloadError) {
      setError(downloadError?.message || "Téléchargement indisponible.");
    } finally {
      setBusyId(null);
    }
  };

  const uploader = (id) => profiles[id]?.display_name || (profiles[id]?.handle ? `@${profiles[id].handle}` : "Membre");

  return (
    <section className="flex flex-col min-h-0 flex-1">
      <header className="flex items-center gap-2 p-3 border-b shrink-0" style={{ borderColor: C.border }}>
        <button type="button" className="md:hidden" onClick={onBack} aria-label="Retour aux canaux"><ArrowLeft size={18} /></button>
        <FileText size={18} style={{ color: C.gold }} />
        <h2 className="font-bold text-sm">Fichiers de l’espace</h2>
      </header>
      <div className="p-3 space-y-2 border-b shrink-0" style={{ borderColor: C.border }}>
        <div className="flex items-center gap-2 rounded-xl border px-3 py-2" style={{ borderColor: C.border, background: C.surface2 }}>
          <Search size={15} style={{ color: C.muted }} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={80} placeholder="Rechercher un fichier…" aria-label="Rechercher un fichier" className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ color: C.ivory }} />
        </div>
        <div role="group" aria-label="Filtrer par type" className="flex gap-1.5 overflow-x-auto">
          {KINDS.map((item) => (
            <button key={item.id} type="button" aria-pressed={kind === item.id} onClick={() => setKind(item.id)} className="shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold" style={{ background: kind === item.id ? C.gold : C.surface2, color: kind === item.id ? "#000" : C.muted }}>{item.label}</button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        {visible.map((file) => (
          <div key={file.id} className="flex items-center gap-3 rounded-xl border p-3" style={{ borderColor: C.border, background: C.surface2 }}>
            <FileText size={20} className="shrink-0" style={{ color: C.gold }} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{file.file_name}</p>
              <p className="text-[11px]" style={{ color: C.muted }}>
                {prettySize(file.byte_size)} · {uploader(file.uploaded_by)} · {new Date(file.created_at).toLocaleDateString()}
              </p>
            </div>
            <button type="button" onClick={() => download(file)} disabled={Boolean(busyId)} aria-label={`Télécharger ${file.file_name}`} className="shrink-0 rounded-lg p-2 disabled:opacity-50" style={{ color: C.teal }}>
              {busyId === file.id ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            </button>
          </div>
        ))}
        {loading && <div className="flex justify-center py-6"><Loader2 className="animate-spin" size={22} style={{ color: C.gold }} /></div>}
        {!loading && !error && visible.length === 0 && (
          <p className="text-center text-sm py-6" style={{ color: C.muted }}>{files.length ? "Aucun fichier ne correspond." : "Aucun fichier partagé pour le moment."}</p>
        )}
        {!loading && hasMore && (
          <button type="button" onClick={() => load(files.length)} className="w-full rounded-xl py-2 text-xs font-bold underline" style={{ color: C.teal }}>Charger plus</button>
        )}
      </div>
    </section>
  );
}
