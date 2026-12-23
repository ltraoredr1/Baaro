import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { discardUploadedMedia } from "../../lib/externalMedia.js";

/** Valeur d'un champ datetime-local en heure locale. */
export function toLocalInput(date) {
  const value = new Date(date);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Brouillons et publications programmées du compte actif. */
export default function PostQueue({ userId, version, onPublished, showToast }) {
  const [items, setItems] = useState([]);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    if (!userId) return setItems([]);
    const { data, error } = await supabase
      .from("post_queue")
      .select("id,text,media_urls,audience,publish_at,last_error,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (!error) setItems(data || []);
  }, [userId]);

  useEffect(() => { setItems([]); void load(); }, [load, version]);

  const run = async (id, action, failure) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await action();
    } catch {
      showToast(failure, "error");
    } finally {
      setBusyId(null);
      await load();
    }
  };

  const update = async (id, changes) => {
    const { error } = await supabase.from("post_queue").update({ ...changes, last_error: null }).eq("id", id).eq("user_id", userId);
    if (error) throw error;
  };

  const publishNow = (item) => run(item.id, async () => {
    await update(item.id, { publish_at: new Date().toISOString() });
    const { data, error } = await supabase.rpc("publish_my_due_posts");
    if (error) throw error;
    if (data > 0) onPublished();
  }, "Publication impossible pour le moment");

  const remove = (item) => {
    if (!window.confirm("Supprimer cet élément ?")) return;
    void run(item.id, async () => {
      const { data, error } = await supabase.from("post_queue").delete().eq("id", item.id).eq("user_id", userId).select("id");
      if (error) throw error;
      // Médias supprimés seulement si la ligne existait encore (donc non publiée).
      if (data?.length) {
        await Promise.all((item.media_urls || []).filter((m) => m.path).map((m) => discardUploadedMedia(m.path)));
      }
    }, "Suppression impossible");
  };

  if (!items.length) return null;

  return (
    <details className="rounded-xl border p-2 text-xs !border-baaro-border">
      <summary className="cursor-pointer font-bold !text-baaro-ivory">Brouillons et programmées ({items.length})</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-lg border p-2 !border-baaro-border">
            <p className="line-clamp-2 !text-baaro-ivory">{item.text || "Publication média"}</p>
            <p className="text-[11px] !text-baaro-muted">
              {item.publish_at ? `Programmée : ${new Date(item.publish_at).toLocaleString("fr-FR")}` : "Brouillon"}
              {item.media_urls?.length ? ` · ${item.media_urls.length} média(s)` : ""}
              {item.audience === "subscribers" ? " · abonnés payants" : ""}
            </p>
            {item.last_error && <p role="alert" className="text-[11px] text-[var(--baaro-danger)]">La publication a échoué. Reprogrammez-la ou publiez-la maintenant.</p>}
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <input
                type="datetime-local"
                aria-label="Date de publication"
                min={toLocalInput(Date.now())}
                defaultValue={item.publish_at ? toLocalInput(item.publish_at) : ""}
                key={item.publish_at || "draft"}
                onBlur={(event) => {
                  const at = event.target.value ? new Date(event.target.value) : null;
                  if (at && at.getTime() <= Date.now()) return showToast("Choisissez une date à venir", "info");
                  if ((at?.getTime() || 0) === (item.publish_at ? Math.floor(Date.parse(item.publish_at) / 60_000) * 60_000 : 0)) return undefined;
                  return void run(item.id, () => update(item.id, { publish_at: at?.toISOString() || null }), "Programmation impossible");
                }}
                className="rounded border bg-transparent px-1 py-0.5 !border-baaro-border !text-baaro-ivory"
              />
              <button type="button" disabled={Boolean(busyId)} onClick={() => void publishNow(item)} className="font-bold disabled:opacity-50 !text-baaro-gold">Publier</button>
              <button type="button" disabled={Boolean(busyId)} onClick={() => remove(item)} className="disabled:opacity-50 text-[var(--baaro-danger)]">Supprimer</button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
