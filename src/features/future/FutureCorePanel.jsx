import { useEffect, useState } from "react";
import { getFuturePreferences, setFuturePreference } from "../../lib/futureCore.js";
import { supabase } from "../../supabaseClient.js";
import { ShieldAlert, Languages, WifiOff, Store, Activity, KeyRound, Download, ChevronRight, Video } from "lucide-react";

const MODULES = [
  { key: "ai_agent", title: "AI Editing (Gemini)", desc: "Smart hooks, chapitrage automatique, surbrillance et cadrage intelligent.", icon: Video },
  { key: "translator", title: "Traduction universelle", desc: "Sous-titres, doublage vocal et traduction texte instantanée par Gemini.", icon: Languages },
  { key: "anti_scam", title: "Modération & Anti-arnaque", desc: "Analyse contextuelle des liens, détection d'abus et modération préventive.", icon: ShieldAlert },
  { key: "trust", title: "Trust ID", desc: "Identité et réputation explicables, contestables et vérifiables.", icon: KeyRound },
  { key: "observability", title: "Pilotage & observabilité", desc: "Suivi de l’activité, de la disponibilité et de la santé des modules.", icon: Activity },
  { key: "offline", title: "Offline-first", desc: "File locale chiffrée et synchronisation différée résiliente.", icon: WifiOff },
  { key: "commerce", title: "Commerce & Paiements", desc: "Découverte produits, vendeurs vérifiés, Stripe et suivi des commandes.", icon: Store },
  { key: "creator", title: "Creator Economy & Coach", desc: "Analyse d'audience, conseils de croissance IA, abonnements et pourboires.", icon: Activity },
];

export function FutureCorePanel({ user_id }) {
  const [prefs, setPrefs] = useState({});
  const [busy, setBusy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    setNotice("");
    setPrefs({});

    if (!user_id) {
      setLoading(false);
      return () => { active = false; };
    }

    setLoading(true);

    getFuturePreferences(user_id)
      .then((data) => {
        if (active) setPrefs(data);
      })
      .catch(() => {
        if (active) {
          setNotice("Impossible de charger les préférences des modules.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [user_id]);
  async function toggle(moduleKey) {
    if (!user_id || busy) return;
    setBusy(moduleKey);
    const nextPrefs = { ...prefs, [moduleKey]: !(prefs[moduleKey] ?? true) };
    try {
      const savedPrefs = await setFuturePreference(user_id, moduleKey, nextPrefs[moduleKey]);
      setPrefs(savedPrefs);
      setNotice("");
    } catch {
      setNotice("Impossible d'enregistrer cette préférence pour le moment.");
    } finally {
      setBusy(null);
    }
  }
  async function exportData() {
    if (!user_id) return;
    setBusy("export");
    try {
      const { data, error } = await supabase.rpc("future_export_user_data");
      if (error) throw error;
      const blob = new Blob([JSON.stringify(data || {}, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `baaro-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("Export préparé. Aucun secret ni jeton n'est inclus.");
    } catch {
      setNotice("L'export est temporairement indisponible.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">BAARO Core Intelligence v2.0</h2>
          <p className="text-xs text-white/45">Contrôlez les capacités avancées et modules IA de votre compte.</p>
        </div>
        <button onClick={exportData} disabled={busy !== null || !user_id} className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[.04] px-3 py-2 text-xs font-semibold text-white/75 disabled:opacity-40 transition hover:bg-white/10">
          <Download size={15} /> Exporter mes données
        </button>
      </div>
      {notice && <div role="status" aria-live="polite" className="rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-200">{notice}</div>}
      {loading && <p role="status" className="text-xs text-white/50">Chargement des préférences...</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {MODULES.map(({ key, title, desc, icon: Icon }) => {
          const enabled = prefs[key] ?? true;
          return (
            <button key={key} type="button" aria-pressed={enabled} onClick={() => toggle(key)} disabled={busy !== null || loading || !user_id} className="group text-left rounded-2xl border border-white/10 bg-white/[.025] p-4 transition hover:bg-white/[.055] disabled:opacity-50">
              <div className="flex items-center justify-between">
                <span className="rounded-xl bg-cyan-300/10 p-2 text-cyan-300"><Icon size={18} /></span>
                <span className={`h-2.5 w-2.5 rounded-full ${enabled ? "bg-emerald-400" : "bg-white/20"}`} />
              </div>
              <h3 className="mt-3 font-semibold text-white text-sm">{title}</h3>
              <p className="mt-1 text-xs leading-5 text-white/45">{desc}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-[12px] font-bold text-white/45 group-hover:text-white/70">
                {enabled ? "Activé" : "Désactivé"}<ChevronRight size={13} />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
export default FutureCorePanel;
