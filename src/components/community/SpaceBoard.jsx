import EventTicket from "../../features/economy/EventTicket.jsx";
import { userError } from "../../lib/userError.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarDays, CheckCircle2, Circle, Loader2, Plus } from "lucide-react";
import { supabase } from "../../supabaseClient.js";

const emptyEvent = { title: "", description: "", location: "", startsAt: "", price: "", url: "" };
const emptyTask = { title: "", description: "", dueAt: "" };
const STATUS_LABELS = { open: "À faire", in_progress: "En cours", done: "Terminée" };

function parseSecureUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date indisponible" : date.toLocaleString();
}

export default function SpaceBoard({ groupId, userId, tool, canManageEvents, canManageTasks, C, onBack }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [taskBusyId, setTaskBusyId] = useState(null);
  const [error, setError] = useState("");
  const [eventForm, setEventForm] = useState(emptyEvent);
  const [taskForm, setTaskForm] = useState(emptyTask);
  const [taskFilter, setTaskFilter] = useState("all");
  const loadRequestRef = useRef(0);
  const submitLockRef = useRef(false);

  const reload = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    if (!groupId) {
      setItems([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const query = tool === "events"
        ? supabase.from("community_events").select("id,title,description,location,starts_at,status,organizer_id,ticket_price_minor").eq("group_id", groupId).in("status", ["published", "finished"]).order("starts_at", { ascending: true })
        : supabase.from("community_space_tasks").select("id,title,description,due_at,status,created_by,created_at").eq("group_id", groupId).order("created_at", { ascending: false });

      const { data, error: loadError } = await query;
      if (requestId !== loadRequestRef.current) return;
      if (loadError) throw loadError;
      setItems(data || []);
    } catch (loadError) {
      if (requestId === loadRequestRef.current) {
        setError(userError(loadError, "Chargement impossible"));
      }
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [groupId, tool]);

  useEffect(() => {
    void reload();
    return () => { loadRequestRef.current += 1; };
  }, [reload]);

  const submitEvent = async (event) => {
    event.preventDefault();
    if (!eventForm.title.trim() || !eventForm.startsAt || !userId || !canManageEvents || submitLockRef.current) return;

    const startsAt = new Date(eventForm.startsAt);
    if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() <= Date.now()) {
      setError("Choisis une date future valide pour l’événement.");
      return;
    }

    const price = eventForm.price.trim() === "" ? 0 : Number(eventForm.price);
    if (!Number.isFinite(price) || !Number.isInteger(price) || price < 0 || (price > 0 && (price < 500 || price > 50000))) {
      setError("Le billet doit être gratuit ou coûter entre 500 et 50 000 FCFA.");
      return;
    }
    const url = parseSecureUrl(eventForm.url.trim());
    if (eventForm.url.trim() && !url) {
      setError("Le lien doit être une adresse HTTPS valide, sans identifiants intégrés.");
      return;
    }
    if (price > 0 && !url) {
      setError("Ajoute le lien HTTPS donnant accès au direct pour vendre des billets.");
      return;
    }

    submitLockRef.current = true;
    setSaving(true);
    setError("");

    try {
      const { data: created, error: saveError } = await supabase.from("community_events").insert({
        group_id: groupId,
        organizer_id: userId,
        title: eventForm.title.trim().slice(0, 120),
        description: eventForm.description.trim().slice(0, 1000) || null,
        location: eventForm.location.trim().slice(0, 200) || null,
        starts_at: startsAt.toISOString(),
        status: "published",
        ...(price > 0 ? { ticket_price_minor: price * 100 } : {}),
      }).select("id").single();

      if (saveError) throw saveError;
      if (!created?.id) throw new Error("L’événement n’a pas été créé.");

      if (url) {
        const { error: linkError } = await supabase.from("community_event_access").insert({ event_id: created.id, url });
        if (linkError) {
          const { error: cleanupError } = await supabase.from("community_events").delete().eq("id", created.id);
          if (cleanupError) {
            throw new Error("L’événement a été créé, mais le lien d’accès n’a pas été enregistré. Contacte un responsable.");
          }
          throw linkError;
        }
      }

      setEventForm(emptyEvent);
      await reload();
    } catch (saveError) {
      setError(userError(saveError, "Création impossible"));
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  const submitTask = async (event) => {
    event.preventDefault();
    if (!taskForm.title.trim() || !userId || !groupId || saving || submitLockRef.current) return;

    const dueAt = taskForm.dueAt ? new Date(taskForm.dueAt) : null;
    if (dueAt && Number.isNaN(dueAt.getTime())) {
      setError("La date d’échéance est invalide.");
      return;
    }

    submitLockRef.current = true;
    setSaving(true);
    setError("");

    try {
      const { error: saveError } = await supabase.from("community_space_tasks").insert({
        group_id: groupId,
        created_by: userId,
        title: taskForm.title.trim().slice(0, 120),
        description: taskForm.description.trim().slice(0, 1000) || null,
        due_at: dueAt ? dueAt.toISOString() : null,
      });

      if (saveError) throw saveError;
      setTaskForm(emptyTask);
      await reload();
    } catch (saveError) {
      setError(userError(saveError, "Création impossible"));
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  const advanceTask = async (task) => {
    if (taskBusyId || !task?.id) return;

    const nextStatus = task.status === "open" ? "in_progress" : task.status === "in_progress" ? "done" : "open";
    setTaskBusyId(task.id);
    setError("");

    try {
      const { data, error: updateError } = await supabase
        .from("community_space_tasks")
        .update({ status: nextStatus })
        .eq("id", task.id)
        .eq("group_id", groupId)
        .select("id");

      if (updateError) throw updateError;
      if (!data?.length) throw new Error("Mise à jour refusée : vérifie que tu es toujours membre de l’espace.");
      setItems((current) => current.map((item) => item.id === task.id ? { ...item, status: nextStatus } : item));
    } catch (updateError) {
      setError(userError(updateError, "Mise à jour impossible"));
    } finally {
      setTaskBusyId(null);
    }
  };

  const removeTask = async (task) => {
    if (taskBusyId || !task?.id) return;

    setTaskBusyId(task.id);
    setError("");

    try {
      const { data, error: deleteError } = await supabase
        .from("community_space_tasks")
        .delete()
        .eq("id", task.id)
        .eq("group_id", groupId)
        .select("id");

      if (deleteError) throw deleteError;
      if (!data?.length) throw new Error("Suppression refusée : vérifie tes droits dans l’espace.");
      setItems((current) => current.filter((item) => item.id !== task.id));
    } catch (deleteError) {
      setError(userError(deleteError, "Suppression impossible"));
    } finally {
      setTaskBusyId(null);
    }
  };

  const fieldStyle = { background: C.surface, borderColor: C.border, color: C.ivory };
  const inputClass = "w-full px-3 py-2 rounded-xl border text-sm outline-none";
  const isEvents = tool === "events";
  const completedTasks = items.filter((item) => item.status === "done").length;
  const progress = items.length ? Math.round((completedTasks / items.length) * 100) : 0;
  const taskFilters = [
    { id: "all", label: "Toutes", count: items.length },
    { id: "open", label: "À faire", count: items.filter((item) => item.status === "open").length },
    { id: "in_progress", label: "En cours", count: items.filter((item) => item.status === "in_progress").length },
    { id: "done", label: "Terminées", count: completedTasks },
  ];
  const visibleItems = isEvents ? items : items.filter((item) => taskFilter === "all" || item.status === taskFilter);

  return (
    <section className="flex flex-col min-h-0 flex-1">
      <header className="flex items-center gap-2 p-3 border-b shrink-0" style={{ borderColor: C.border }}>
        <button type="button" className="md:hidden" onClick={onBack} aria-label="Retour aux canaux"><ArrowLeft size={18} /></button>
        {isEvents ? <CalendarDays size={18} style={{ color: C.gold }} /> : <CheckCircle2 size={18} style={{ color: C.teal }} />}
        <h2 className="font-bold text-sm">{isEvents ? "Événements de l’espace" : "Tâches de l’espace"}</h2>
      </header>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}

        {isEvents ? (
          canManageEvents ? (
            <form onSubmit={submitEvent} className="p-3 rounded-xl border space-y-2" style={{ borderColor: C.border, background: C.surface2 }}>
              <h3 className="text-xs font-bold" style={{ color: C.gold }}>Créer un événement</h3>
              <input required maxLength={120} value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} placeholder="Nom de l’événement" className={inputClass} style={fieldStyle} />
              <textarea maxLength={1000} value={eventForm.description} onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })} placeholder="Description (facultatif)" rows={2} className={inputClass} style={fieldStyle} />
              <input required type="datetime-local" value={eventForm.startsAt} onChange={(e) => setEventForm({ ...eventForm, startsAt: e.target.value })} className={inputClass} style={fieldStyle} />
              <input maxLength={200} value={eventForm.location} onChange={(e) => setEventForm({ ...eventForm, location: e.target.value })} placeholder="Lieu (facultatif)" className={inputClass} style={fieldStyle} />
              <input type="url" maxLength={500} value={eventForm.url} onChange={(e) => setEventForm({ ...eventForm, url: e.target.value })} placeholder="Lien HTTPS du direct (facultatif)" className={inputClass} style={fieldStyle} />
              <input type="number" inputMode="numeric" min={0} max={50000} step={1} value={eventForm.price} onChange={(e) => setEventForm({ ...eventForm, price: e.target.value })} placeholder="Prix du billet en FCFA (vide = gratuit)" className={inputClass} style={fieldStyle} />
              <button type="submit" disabled={saving} className="w-full flex justify-center items-center gap-2 py-2 rounded-xl text-sm font-bold disabled:opacity-50" style={{ background: C.gold, color: "#000" }}><Plus size={16} />{saving ? "Enregistrement…" : "Publier l’événement"}</button>
            </form>
          ) : <p className="text-xs p-3 rounded-xl" style={{ color: C.muted, background: C.surface2 }}>La création d’événements est réservée aux responsables de l’espace.</p>
        ) : (
          <form onSubmit={submitTask} className="p-3 rounded-xl border space-y-2" style={{ borderColor: C.border, background: C.surface2 }}>
            <h3 className="text-xs font-bold" style={{ color: C.gold }}>Ajouter une tâche</h3>
            <input required maxLength={120} value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} placeholder="À faire…" className={inputClass} style={fieldStyle} />
            <textarea maxLength={1000} value={taskForm.description} onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })} placeholder="Détail (facultatif)" rows={2} className={inputClass} style={fieldStyle} />
            <input type="datetime-local" value={taskForm.dueAt} onChange={(e) => setTaskForm({ ...taskForm, dueAt: e.target.value })} className={inputClass} style={fieldStyle} />
            <button type="submit" disabled={saving} className="w-full flex justify-center items-center gap-2 py-2 rounded-xl text-sm font-bold disabled:opacity-50" style={{ background: C.teal, color: "#00110e" }}><Plus size={16} />{saving ? "Enregistrement…" : "Ajouter la tâche"}</button>
          </form>
        )}

        {!isEvents && !loading && items.length > 0 && (
          <div className="rounded-xl border p-3 space-y-3" style={{ borderColor: C.border, background: C.surface2 }}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span style={{ color: C.muted }}>Avancement des tâches</span>
              <strong style={{ color: C.teal }}>{completedTasks}/{items.length} terminées · {progress}%</strong>
            </div>
            <div role="progressbar" aria-label="Progression des tâches" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}
              className="h-2 overflow-hidden rounded-full" style={{ background: C.surface }}>
              <div className="h-full rounded-full transition-[width]" style={{ width: `${progress}%`, background: C.teal }} />
            </div>
            <div role="group" aria-label="Filtrer les tâches" className="flex gap-1.5 overflow-x-auto">
              {taskFilters.map((filter) => {
                const active = taskFilter === filter.id;
                return (
                  <button key={filter.id} type="button" aria-pressed={active} onClick={() => setTaskFilter(filter.id)}
                    className="shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold"
                    style={{ background: active ? C.teal : C.surface, color: active ? "#00110e" : C.muted }}>
                    {filter.label} · {filter.count}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {loading ? <div className="flex justify-center py-6"><Loader2 className="animate-spin" size={22} style={{ color: C.gold }} /></div> : items.length === 0 ? (
          <p className="text-center text-sm py-6" style={{ color: C.muted }}>{isEvents ? "Aucun événement pour le moment." : "Aucune tâche pour le moment."}</p>
        ) : visibleItems.length === 0 ? (
          <div className="text-center text-sm py-6" style={{ color: C.muted }}>
            <p>Aucune tâche dans ce filtre.</p>
            <button type="button" onClick={() => setTaskFilter("all")} className="mt-2 underline font-bold" style={{ color: C.teal }}>Afficher toutes les tâches</button>
          </div>
        ) : visibleItems.map((item) => (
          <article key={item.id} className="p-3 rounded-xl border" style={{ borderColor: C.border, background: C.surface2 }}>
            <div className="flex items-start gap-2">
              {!isEvents && <button type="button" onClick={() => advanceTask(item)} disabled={Boolean(taskBusyId)} className="mt-0.5 disabled:opacity-50" aria-label={`Changer l’état : ${STATUS_LABELS[item.status] || item.status}`} title="Changer l’état"><Circle size={17} style={{ color: item.status === "done" ? C.teal : C.gold, fill: item.status === "done" ? C.teal : "transparent" }} /></button>}
              <div className="min-w-0 flex-1">
                <h3 className={`text-sm font-bold break-words ${item.status === "done" ? "line-through opacity-70" : ""}`}>{item.title}</h3>
                {item.description && <p className="text-xs mt-1 whitespace-pre-wrap break-words" style={{ color: C.muted }}>{item.description}</p>}
                <p className="text-[11px] mt-2" style={{ color: C.muted }}>
                  {isEvents ? formatDate(item.starts_at) : `${STATUS_LABELS[item.status] || "À faire"}${item.due_at ? ` · échéance ${formatDate(item.due_at)}` : ""}`}
                  {isEvents && item.location ? ` · ${item.location}` : ""}
                </p>
                {isEvents && <EventTicket event={item} userId={userId} C={C} />}
              </div>
              {!isEvents && (item.created_by === userId || canManageTasks) && <button type="button" onClick={() => removeTask(item)} disabled={Boolean(taskBusyId)} className="text-[11px] underline text-red-400 disabled:opacity-50">Supprimer</button>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
