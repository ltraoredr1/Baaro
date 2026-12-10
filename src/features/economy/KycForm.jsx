import React, { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { userError } from "../../lib/userError.js";

const LABELS = {
  submitted: "Dossier envoyé, en cours de vérification.",
  verified: "Identité vérifiée.",
  rejected: "Dossier refusé. Vous pouvez le renvoyer.",
  suspended: "Retraits suspendus. Contactez BAARO.",
};
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const input = "w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white";

export default function KycForm({ onChange }) {
  const [status, setStatus] = useState(null);
  const [name, setName] = useState("");
  const [country, setCountry] = useState("ML");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return null;
      return supabase.from("creator_payout_profiles").select("kyc_status").eq("user_id", user.id).maybeSingle();
    }).then((r) => { if (!cancelled) setStatus(r?.data?.kyc_status || "pending"); });
    return () => { cancelled = true; };
  }, []);

  if (!status) return null;
  const locked = ["submitted", "verified", "suspended"].includes(status);

  const submit = async () => {
    if (name.trim().length < 3) return setMessage("Indiquez votre nom complet.");
    if (!files.length || files.length > 3) return setMessage("Joignez 1 à 3 fichiers.");
    if (files.some((f) => !TYPES[f.type] || f.size > 5 * 1024 * 1024)) return setMessage("Photos ou PDF uniquement, 5 Mo maximum.");
    if (!/^[A-Z]{2}$/.test(country)) return setMessage("Pays : code à 2 lettres (ML, SN, CI…).");
    setBusy(true);
    setMessage("");
    const paths = [];
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Reconnectez-vous.");
      for (const [index, file] of files.entries()) {
        const path = `${user.id}/${Date.now()}-${index}.${TYPES[file.type]}`;
        const { error } = await supabase.storage.from("kyc-documents").upload(path, file, { contentType: file.type });
        if (error) throw error;
        paths.push(path);
      }
      const { error } = await supabase.rpc("submit_payout_kyc", { p_legal_name: name, p_country: country, p_paths: paths });
      if (error) throw error;
      setStatus("submitted");
      onChange?.();
    } catch (e) {
      // Ne pas laisser de pièces d'identité orphelines dans le stockage.
      if (paths.length) await supabase.storage.from("kyc-documents").remove(paths).catch(() => {});
      setMessage(userError(e, "Envoi impossible. Réessayez."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4 space-y-2">
      <h2 className="font-bold text-white">Vérification d’identité</h2>
      {LABELS[status] && <p className="text-xs text-white/60">{LABELS[status]}</p>}
      {!locked && (
        <>
          <p className="text-xs text-white/60">Nécessaire avant tout retrait. Pièce d’identité (recto, verso) et, si possible, une photo de vous.</p>
          <input className={input} placeholder="Nom complet (comme sur la pièce)" value={name} onChange={(e) => setName(e.target.value)} />
          <input className={input} placeholder="Pays (ML, SN, CI…)" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />
          <input className={input} type="file" multiple accept={Object.keys(TYPES).join(",")} onChange={(e) => setFiles([...e.target.files])} />
          <button type="button" onClick={submit} disabled={busy} className="w-full rounded-xl bg-emerald-400 px-3 py-2 text-sm font-bold text-black disabled:opacity-50">
            {busy ? "Envoi…" : "Envoyer mon dossier"}
          </button>
        </>
      )}
      {message && <p className="text-xs text-red-300">{message}</p>}
    </div>
  );
}
