import EventTicket from "../../features/economy/EventTicket.jsx";
import EventRsvpControls from "./EventRsvpControls.jsx";
import { userError } from "../../lib/userError.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarDays, CheckCircle2, Circle, Loader2, Plus, Pencil, Save, X } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { uploadSpaceFile, discardSpaceFile } from "../../lib/spaceFiles.js";
import SpaceFileAttachment from "./SpaceFileAttachment.jsx";

const emptyEvent = { title: "", description: "", location: "", startsAt: "", price: "", url: "" };
const emptyTask = { title: "", description: "", dueAt: "", assignedTo: "", priority: "normal" };
const STATUS_LABELS = { open: "À faire", in_progress: "En cours", done: "Terminée" };
const PRIORITIES = [
  { id: "low", label: "Basse" },
  { id: "normal", label: "Normale" },
  { id: "high", label: "Haute" },
  { id: "urgent", label: "Urgente" },
];

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

function sortTasks(list) {
  return [...list].sort((a, b) => {
    const doneDiff = Number(a.status === "done") - Number(b.status === "done");
    if (doneDiff) return doneDiff;
    const priorityDiff = (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
    if (priorityDiff) return priorityDiff;
    const dueA = a.due_at ? new Date(a.due_at).getTime() : Infinity;
    const dueB = b.due_at ? new Date(b.due_at).getTime() : Infinity;
    return dueA - dueB;
  });
}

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

function toLocalDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function memberLabel(member, profilesById) {
  const profile = profilesById.get(member?.user_id);
  return profile?.display_name || profile?.handle || `Membre ${String(member?.user_id || "").slice(0, 8)}`;
}

const NO_MEMBERS = [];
const NO_CHANNELS = [];

export default function SpaceBoard({ groupId, userId, tool, canManageEvents, canManageTasks, members = NO_MEMBERS, channels = NO_CHANNELS, initialFocusId = null, C, onBack }) {
  const [items, setItems] = useState([]);
  const [profilesById, setProfilesById] = useState(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [taskBusyId, setTaskBusyId] = useState(null);
  const [error, setError] = useState("");
  const [eventForm, setEventForm] = useState(emptyEvent);
  const [taskForm, setTaskForm] = useState(emptyTask);
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [taskEditForm, setTaskEditForm] = useState(emptyTask);
  const [taskFilter, setTaskFilter] = useState("all");
  const [checkDrafts, setCheckDrafts] = useState({});
  const [openCommentsId, setOpenCommentsId] = useState(null);
  const [comments, setComments] = useState([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [commentsCursor, setCommentsCursor] = useState(null);
  const commentsRequestRef = useRef(0);
  const openCommentsRef = useRef(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const commentBusyRef = useRef(false);
  const [taskFile, setTaskFile] = useState(null);
  const [taskEditFile, setTaskEditFile] = useState(null);
  const [taskEditRemoveFile, setTaskEditRemoveFile] = useState(false);
  const [editingEventId, setEditingEventId] = useState(null);
  const [eventEditForm, setEventEditForm] = useState(emptyEvent);
  const loadRequestRef = useRef(0);
  const submitLockRef = useRef(false);
  const membersRef = useRef(members);
  membersRef.current = members;
  // Clé stable : évite de recharger en boucle quand le parent recrée le tableau à chaque rendu.
  const membersKey = (members || []).map((member) => member?.user_id).filter(Boolean).sort().join(",");

  const reload = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++loadRequestRef.current;
    if (!groupId) {
      setItems([]);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    setError("");
    try {
      const query = tool === "events"
        ? supabase.from("community_events").select("id,title,description,location,starts_at,status,organizer_id,ticket_price_minor,capacity").eq("group_id", groupId).in("status", ["published", "finished"]).order("starts_at", { ascending: true })
        : supabase.from("community_space_tasks").select("id,title,description,due_at,status,created_by,created_at,assigned_to,priority,checklist,completed_at,file_id,file:community_space_files(id,file_name,byte_size),comments:community_space_task_comments(count)").eq("group_id", groupId).order("created_at", { ascending: false });

      const { data, error: loadError } = await query;
      if (requestId !== loadRequestRef.current) return;
      if (loadError) throw loadError;
      setItems(data || []);

      if (tool !== "events") {
        const userIds = [...new Set((membersRef.current || []).map((member) => member.user_id).filter(Boolean))];
        if (userIds.length) {
          const { data: profiles, error: profileError } = await supabase
            .from("profiles")
            .select("id,display_name,handle")
            .in("id", userIds);
          if (profileError) throw profileError;
          if (requestId === loadRequestRef.current) {
            setProfilesById(new Map((profiles || []).map((profile) => [profile.id, profile])));
          }
        } else {
          setProfilesById(new Map());
        }
      }
    } catch (loadError) {
      if (requestId === loadRequestRef.current) setError(userError(loadError, "Chargement impossible"));
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [groupId, tool, membersKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void reload();
    return () => { loadRequestRef.current += 1; };
  }, [reload]);

  useEffect(() => {
    if (!initialFocusId || loading) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`space-board-item-${initialFocusId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [initialFocusId, loading, items]);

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
          if (cleanupError) throw new Error("L’événement a été créé, mais le lien d’accès n’a pas été enregistré. Contacte un responsable.");
          throw linkError;
        }
      }
      setEventForm(emptyEvent);
      await reload({ silent: true });
    } catch (saveError) {
      setError(userError(saveError, "Création impossible"));
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  const uploadTaskFile = async (file) => {
    const channel = (channels || []).find((item) => item.type !== "voice") || (channels || [])[0];
    if (!channel?.id) throw new Error("Aucun canal disponible pour stocker le fichier.");
    return uploadSpaceFile({ groupId, channelId: channel.id, file });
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
    let uploaded = null;
    try {
      if (taskFile) uploaded = await uploadTaskFile(taskFile);
      const { error: saveError } = await supabase.from("community_space_tasks").insert({
        group_id: groupId,
        created_by: userId,
        file_id: uploaded?.id || null,
        title: taskForm.title.trim().slice(0, 120),
        description: taskForm.description.trim().slice(0, 1000) || null,
        due_at: dueAt ? dueAt.toISOString() : null,
        assigned_to: taskForm.assignedTo || null,
        priority: taskForm.priority,
      });
      if (saveError) throw saveError;
      setTaskForm(emptyTask);
      setTaskFile(null);
      await reload({ silent: true });
    } catch (saveError) {
      if (uploaded?.id) await discardSpaceFile(uploaded.id).catch(() => {});
      setError(userError(saveError, "Création impossible"));
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  const startEditTask = (task) => {
    setEditingTaskId(task.id);
    setTaskEditForm({
      title: task.title || "",
      description: task.description || "",
      dueAt: toLocalDateTime(task.due_at),
      assignedTo: task.assigned_to || "",
      priority: task.priority || "normal",
    });
    setTaskEditFile(null);
    setTaskEditRemoveFile(false);
    setError("");
  };

  const saveTaskEdit = async (task) => {
    if (taskBusyId) return;
    const dueAt = taskEditForm.dueAt ? new Date(taskEditForm.dueAt) : null;
    if (!taskEditForm.title.trim() || (dueAt && Number.isNaN(dueAt.getTime()))) {
      setError("Vérifie le titre et l’échéance de la tâche.");
      return;
    }
    setTaskBusyId(task.id);
    setError("");
    let uploaded = null;
    try {
      if (taskEditFile) uploaded = await uploadTaskFile(taskEditFile);
      const { data, error: updateError } = await supabase.from("community_space_tasks").update({
        ...(uploaded ? { file_id: uploaded.id } : taskEditRemoveFile ? { file_id: null } : {}),
        title: taskEditForm.title.trim().slice(0, 120),
        description: taskEditForm.description.trim().slice(0, 1000) || null,
        due_at: dueAt ? dueAt.toISOString() : null,
        assigned_to: taskEditForm.assignedTo || null,
        priority: taskEditForm.priority,
      }).eq("id", task.id).eq("group_id", groupId).select("id");
      if (updateError) throw updateError;
      if (!data?.length) throw new Error("Modification refusée. Vérifie tes droits dans l’espace.");
      setEditingTaskId(null);
      await reload({ silent: true });
    } catch (updateError) {
      if (uploaded?.id) await discardSpaceFile(uploaded.id).catch(() => {});
      setError(userError(updateError, "Modification impossible"));
    } finally {
      setTaskBusyId(null);
    }
  };

  const saveChecklist = async (task, checklist) => {
    if (!task?.id || taskBusyId === task.id) return;
    const previous = task.checklist || [];
    setItems((current) => current.map((item) => item.id === task.id ? { ...item, checklist } : item));
    setError("");
    try {
      const { data, error: updateError } = await supabase.from("community_space_tasks")
        .update({ checklist }).eq("id", task.id).eq("group_id", groupId).select("id");
      if (updateError) throw updateError;
      if (!data?.length) throw new Error("Modification refusée. Vérifie tes droits dans l’espace.");
    } catch (updateError) {
      setItems((current) => current.map((item) => item.id === task.id ? { ...item, checklist: previous } : item));
      setError(userError(updateError, "Modification impossible"));
    }
  };

  const toggleCheck = (task, checkId) => saveChecklist(
    task,
    (task.checklist || []).map((entry) => entry.id === checkId ? { ...entry, done: !entry.done } : entry),
  );

  const removeCheck = (task, checkId) => saveChecklist(task, (task.checklist || []).filter((entry) => entry.id !== checkId));

  const addCheck = (task) => {
    const text = String(checkDrafts[task.id] || "").trim().slice(0, 120);
    if (!text) return;
    if ((task.checklist || []).length >= 20) {
      setError("20 sous-tâches maximum par tâche.");
      return;
    }
    const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setCheckDrafts((current) => ({ ...current, [task.id]: "" }));
    void saveChecklist(task, [...(task.checklist || []), { id, text, done: false }]);
  };

  const bumpCommentCount = (taskId, delta) => setItems((current) => current.map((item) => {
    if (item.id !== taskId) return item;
    const count = Math.max(0, (item.comments?.[0]?.count || 0) + delta);
    return { ...item, comments: [{ count }] };
  }));

  useEffect(() => {
    if (!openCommentsId) return undefined;
    let cancelled = false;
    const refreshCount = async () => {
      const { count, error: countError } = await supabase
        .from("community_space_task_comments")
        .select("id", { count: "exact", head: true })
        .eq("task_id", openCommentsId);
      if (cancelled || countError || count == null) return;
      setItems((current) => current.map((item) => item.id === openCommentsId
        ? { ...item, comments: [{ count }] }
        : item));
    };
    void refreshCount();
    const channel = supabase
      .channel(`task-comments:${openCommentsId}:${Date.now()}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "community_space_task_comments",
        filter: `task_id=eq.${openCommentsId}`,
      }, ({ new: row }) => {
        if (cancelled || !row?.id) return;
        setComments((current) => current.some((entry) => entry.id === row.id) ? current : [...current, row]);
        void refreshCount();
      })
      // Les suppressions ne sont pas filtrables côté serveur.
      .on("postgres_changes", {
        event: "DELETE",
        schema: "public",
        table: "community_space_task_comments",
      }, ({ old }) => {
        if (cancelled || !old?.id) return;
        setComments((current) => current.filter((entry) => entry.id !== old.id));
        void refreshCount();
      })
      .subscribe();
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [openCommentsId]);

  const toggleComments = async (task) => {
    if (openCommentsId === task.id) {
      commentsRequestRef.current += 1;
      openCommentsRef.current = null;
      setOpenCommentsId(null);
      setCommentsLoading(false);
      return;
    }
    const requestId = ++commentsRequestRef.current;
    openCommentsRef.current = task.id;
    setOpenCommentsId(task.id);
    setComments([]);
    setCommentsHasMore(false);
    setCommentsCursor(null);
    setCommentDraft("");
    setCommentsLoading(true);
    try {
      const { data, error: loadError } = await supabase
        .from("community_space_task_comments")
        .select("id,author_id,body,created_at")
        .eq("task_id", task.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(0, 99);
      if (loadError) throw loadError;
      if (commentsRequestRef.current !== requestId) return;
      const rows = data || [];
      const oldestRow = rows.at(-1) || null;
      setComments(rows.reverse());
      setCommentsHasMore(rows.length === 100);
      setCommentsCursor(oldestRow);
    } catch (loadError) {
      if (commentsRequestRef.current === requestId) setError(userError(loadError, "Commentaires indisponibles"));
    } finally {
      if (commentsRequestRef.current === requestId) setCommentsLoading(false);
    }
  };

  const loadOlderComments = async (task) => {
    if (commentsLoading || !commentsHasMore || !commentsCursor || openCommentsRef.current !== task.id) return;
    const requestId = ++commentsRequestRef.current;
    const cursor = commentsCursor;
    setCommentsLoading(true);
    try {
      const { data, error: loadError } = await supabase
        .from("community_space_task_comments")
        .select("id,author_id,body,created_at")
        .eq("task_id", task.id)
        .or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(0, 99);
      if (loadError) throw loadError;
      if (commentsRequestRef.current !== requestId || openCommentsRef.current !== task.id) return;
      const rows = data || [];
      const oldestRow = rows.at(-1) || null;
      const olderRows = rows.reverse();
      setComments((current) => {
        const existing = new Set(current.map((entry) => entry.id));
        return [...olderRows.filter((entry) => !existing.has(entry.id)), ...current];
      });
      if (oldestRow) setCommentsCursor(oldestRow);
      setCommentsHasMore(rows.length === 100);
    } catch (loadError) {
      if (commentsRequestRef.current === requestId) setError(userError(loadError, "Commentaires indisponibles"));
    } finally {
      if (commentsRequestRef.current === requestId) setCommentsLoading(false);
    }
  };

  const sendComment = async (task) => {
    const body = commentDraft.trim().slice(0, 500);
    if (!body || commentBusyRef.current || !userId) return;
    commentBusyRef.current = true;
    setCommentBusy(true);
    setError("");
    try {
      const { data, error: sendError } = await supabase
        .from("community_space_task_comments")
        .insert({ task_id: task.id, group_id: groupId, author_id: userId, body })
        .select("id,author_id,body,created_at")
        .single();
      if (sendError) throw sendError;
      if (openCommentsRef.current === task.id) {
        setComments((current) => current.some((entry) => entry.id === data.id) ? current : [...current, data]);
        setCommentDraft((current) => (current.trim().slice(0, 500) === body ? "" : current));
      }
      bumpCommentCount(task.id, 1);
    } catch (sendError) {
      setError(userError(sendError, "Envoi impossible"));
    } finally {
      commentBusyRef.current = false;
      setCommentBusy(false);
    }
  };

  const deleteComment = async (task, comment) => {
    if (commentBusyRef.current) return;
    commentBusyRef.current = true;
    setCommentBusy(true);
    try {
      const { data, error: deleteError } = await supabase
        .from("community_space_task_comments").delete().eq("id", comment.id).select("id");
      if (deleteError) throw deleteError;
      if (!data?.length) throw new Error("Suppression refusée.");
      if (openCommentsRef.current === task.id) {
        setComments((current) => current.filter((entry) => entry.id !== comment.id));
      }
      bumpCommentCount(task.id, -1);
    } catch (deleteError) {
      setError(userError(deleteError, "Suppression impossible"));
    } finally {
      commentBusyRef.current = false;
      setCommentBusy(false);
    }
  };

  const advanceTask = async (task) => {
    if (taskBusyId || !task?.id) return;
    const nextStatus = task.status === "open" ? "in_progress" : task.status === "in_progress" ? "done" : "open";
    setTaskBusyId(task.id);
    setError("");
    try {
      const { data, error: updateError } = await supabase.from("community_space_tasks").update({ status: nextStatus })
        .eq("id", task.id).eq("group_id", groupId).select("id");
      if (updateError) throw updateError;
      if (!data?.length) throw new Error("Mise à jour refusée : vérifie que tu es toujours membre de l’espace.");
      setItems((current) => current.map((item) => item.id === task.id ? { ...item, status: nextStatus, completed_at: nextStatus === "done" ? new Date().toISOString() : null } : item));
    } catch (updateError) {
      setError(userError(updateError, "Mise à jour impossible"));
    } finally {
      setTaskBusyId(null);
    }
  };

  const startEditEvent = (item) => {
    setEditingEventId(item.id);
    setEventEditForm({
      ...emptyEvent,
      title: item.title || "",
      description: item.description || "",
      location: item.location || "",
      startsAt: toLocalDateTime(item.starts_at),
    });
    setError("");
  };

  const saveEventEdit = async (item) => {
    if (taskBusyId) return;
    const startsAt = new Date(eventEditForm.startsAt);
    const paid = Number(item.ticket_price_minor) > 0;
    const dateChanged = startsAt.getTime() !== new Date(item.starts_at).getTime();
    if (!eventEditForm.title.trim() || Number.isNaN(startsAt.getTime())) {
      setError("Vérifie le titre et la date de l’événement.");
      return;
    }
    if (dateChanged && startsAt.getTime() <= Date.now()) {
      setError("Choisis une date future pour l’événement.");
      return;
    }
    if (dateChanged && paid) {
      setError("La date d’un événement avec billets payants ne peut pas être modifiée.");
      return;
    }
    setTaskBusyId(item.id);
    setError("");
    try {
      const { data, error: updateError } = await supabase.from("community_events").update({
        title: eventEditForm.title.trim().slice(0, 120),
        description: eventEditForm.description.trim().slice(0, 1000) || null,
        location: eventEditForm.location.trim().slice(0, 200) || null,
        starts_at: startsAt.toISOString(),
      }).eq("id", item.id).eq("group_id", groupId).select("id");
      if (updateError) throw updateError;
      if (!data?.length) throw new Error("Modification refusée : vérifie tes droits dans l’espace.");
      setEditingEventId(null);
      await reload({ silent: true });
    } catch (updateError) {
      setError(userError(updateError, "Modification impossible"));
    } finally {
      setTaskBusyId(null);
    }
  };

  const cancelEvent = async (item) => {
    if (taskBusyId || !item?.id) return;
    if (Number(item.ticket_price_minor) > 0) {
      setError("Un événement avec billets payants ne peut pas être annulé ici : contacte le support pour les remboursements.");
      return;
    }
    if (!window.confirm("Annuler cet événement ? Il disparaîtra de l’espace.")) return;
    setTaskBusyId(item.id);
    setError("");
    try {
      const { data, error: cancelError } = await supabase.from("community_events")
        .update({ status: "cancelled" })
        .eq("id", item.id).eq("group_id", groupId).select("id");
      if (cancelError) throw cancelError;
      if (!data?.length) throw new Error("Annulation refusée : vérifie tes droits dans l’espace.");
      setItems((current) => current.filter((entry) => entry.id !== item.id));
    } catch (cancelError) {
      setError(userError(cancelError, "Annulation impossible"));
    } finally {
      setTaskBusyId(null);
    }
  };

  const removeTask = async (task) => {
    if (taskBusyId || !task?.id) return;
    setTaskBusyId(task.id);
    setError("");
    try {
      const { data, error: deleteError } = await supabase.from("community_space_tasks").delete()
        .eq("id", task.id).eq("group_id", groupId).select("id");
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
  const myOpenTasks = items.filter((item) => item.assigned_to === userId && item.status !== "done").length;
  const overdueTasks = items.filter((item) => item.due_at && item.status !== "done" && new Date(item.due_at).getTime() < Date.now()).length;
  const now = Date.now();
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
  const weekAhead = now + 7 * 24 * 60 * 60 * 1000;
  const recap = {
    created: items.filter((item) => new Date(item.created_at).getTime() >= weekAgo).length,
    dueSoon: items.filter((item) => item.status !== "done" && item.due_at && new Date(item.due_at).getTime() >= now && new Date(item.due_at).getTime() <= weekAhead).length,
  };
  const taskFilters = [
    { id: "all", label: "Toutes", count: items.length },
    { id: "mine", label: "Les miennes", count: myOpenTasks },
    { id: "open", label: "À faire", count: items.filter((item) => item.status === "open").length },
    { id: "in_progress", label: "En cours", count: items.filter((item) => item.status === "in_progress").length },
    { id: "done", label: "Terminées", count: completedTasks },
  ];
  const eventsSorted = isEvents
    ? [
        ...items.filter((item) => new Date(item.starts_at).getTime() >= now),
        ...items.filter((item) => new Date(item.starts_at).getTime() < now).reverse(),
      ]
    : items;
  const visibleItems = isEvents
    ? eventsSorted
    : sortTasks(items.filter((item) => (
      taskFilter === "all"
      || (taskFilter === "mine" ? item.assigned_to === userId && item.status !== "done" : item.status === taskFilter)
    )));

  const filePicker = (file, setFile, current = null, removed = false, setRemoved = null) => (
    <div className="sm:col-span-2 text-xs" style={{ color: C.muted }}>
      {current && !removed && !file && (
        <p className="mb-1">Fichier actuel : {current.file_name}{setRemoved && <button type="button" onClick={() => setRemoved(true)} className="ml-2 underline text-red-400">Retirer</button>}</p>
      )}
      <label className="flex items-center gap-2">
        <span className="underline" style={{ color: C.teal }}>{file ? "Changer le fichier" : "Joindre un fichier"}</span>
        <input type="file" className="sr-only" onChange={(event) => { setFile(event.target.files?.[0] || null); if (setRemoved) setRemoved(false); event.target.value = ""; }} />
        {file && <span className="truncate">{file.name} <button type="button" onClick={(event) => { event.preventDefault(); setFile(null); }} className="ml-1 underline text-red-400">Ôter</button></span>}
      </label>
    </div>
  );

  const taskFields = (form, setForm, canAssign = true) => (
    <div className="grid gap-2 sm:grid-cols-2">
      <input required maxLength={120} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder="Titre de la tâche" className={inputClass} style={fieldStyle} />
      <input type="datetime-local" value={form.dueAt} onChange={(event) => setForm((current) => ({ ...current, dueAt: event.target.value }))} className={inputClass} style={fieldStyle} aria-label="Échéance" />
      <select value={form.priority} onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value }))} className={inputClass} style={fieldStyle} aria-label="Priorité">
        {PRIORITIES.map((priority) => <option key={priority.id} value={priority.id}>{`Priorité ${priority.label.toLowerCase()}`}</option>)}
      </select>
      <select value={form.assignedTo} onChange={(event) => setForm((current) => ({ ...current, assignedTo: event.target.value }))} disabled={!canAssign} className={inputClass} style={fieldStyle} aria-label="Attribuer la tâche">
        <option value="">Non attribuée</option>
        {(members || []).map((member) => <option key={member.user_id} value={member.user_id}>{memberLabel(member, profilesById)}</option>)}
      </select>
      <textarea maxLength={1000} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Détail (facultatif)" rows={2} className={`${inputClass} sm:col-span-2`} style={fieldStyle} />
    </div>
  );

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
              <input required maxLength={120} value={eventForm.title} onChange={(event) => setEventForm({ ...eventForm, title: event.target.value })} placeholder="Nom de l’événement" className={inputClass} style={fieldStyle} />
              <textarea maxLength={1000} value={eventForm.description} onChange={(event) => setEventForm({ ...eventForm, description: event.target.value })} placeholder="Description (facultatif)" rows={2} className={inputClass} style={fieldStyle} />
              <input required type="datetime-local" value={eventForm.startsAt} onChange={(event) => setEventForm({ ...eventForm, startsAt: event.target.value })} className={inputClass} style={fieldStyle} />
              <input maxLength={200} value={eventForm.location} onChange={(event) => setEventForm({ ...eventForm, location: event.target.value })} placeholder="Lieu (facultatif)" className={inputClass} style={fieldStyle} />
              <input type="url" maxLength={500} value={eventForm.url} onChange={(event) => setEventForm({ ...eventForm, url: event.target.value })} placeholder="Lien HTTPS du direct (facultatif)" className={inputClass} style={fieldStyle} />
              <input type="number" inputMode="numeric" min={0} max={50000} step={1} value={eventForm.price} onChange={(event) => setEventForm({ ...eventForm, price: event.target.value })} placeholder="Prix du billet en FCFA (vide = gratuit)" className={inputClass} style={fieldStyle} />
              <button type="submit" disabled={saving} className="w-full flex justify-center items-center gap-2 py-2 rounded-xl text-sm font-bold disabled:opacity-50" style={{ background: C.gold, color: "#000" }}><Plus size={16} />{saving ? "Enregistrement…" : "Publier l’événement"}</button>
            </form>
          ) : <p className="text-xs p-3 rounded-xl" style={{ color: C.muted, background: C.surface2 }}>La création d’événements est réservée aux responsables de l’espace.</p>
        ) : (
          <form onSubmit={submitTask} className="p-3 rounded-xl border space-y-2" style={{ borderColor: C.border, background: C.surface2 }}>
            <h3 className="text-xs font-bold" style={{ color: C.gold }}>Ajouter une tâche</h3>
            {taskFields(taskForm, setTaskForm)}
            {filePicker(taskFile, setTaskFile)}
            <button type="submit" disabled={saving} className="w-full flex justify-center items-center gap-2 py-2 rounded-xl text-sm font-bold disabled:opacity-50" style={{ background: C.teal, color: "#00110e" }}><Plus size={16} />{saving ? "Enregistrement…" : "Ajouter la tâche"}</button>
          </form>
        )}

        {!isEvents && !loading && items.length > 0 && (
          <div className="rounded-xl border p-3 space-y-3" style={{ borderColor: C.border, background: C.surface2 }}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span style={{ color: C.muted }}>Avancement des tâches</span>
              <strong style={{ color: C.teal }}>{completedTasks}/{items.length} terminées · {progress}%{overdueTasks ? ` · ${overdueTasks} en retard` : ""}</strong>
            </div>
            <div role="progressbar" aria-label="Progression des tâches" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-2 overflow-hidden rounded-full" style={{ background: C.surface }}>
              <div className="h-full rounded-full transition-[width]" style={{ width: `${progress}%`, background: C.teal }} />
            </div>
            <p className="text-[11px]" style={{ color: C.muted }}>Cette semaine : {recap.created} créée{recap.created > 1 ? "s" : ""} · {recap.dueSoon} à rendre dans 7 jours · {overdueTasks} en retard</p>
            <div role="group" aria-label="Filtrer les tâches" className="flex gap-1.5 overflow-x-auto">
              {taskFilters.map((filter) => {
                const active = taskFilter === filter.id;
                return <button key={filter.id} type="button" aria-pressed={active} onClick={() => setTaskFilter(filter.id)} className="shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold" style={{ background: active ? C.teal : C.surface, color: active ? "#00110e" : C.muted }}>{filter.label} · {filter.count}</button>;
              })}
            </div>
          </div>
        )}

        {loading ? <div className="flex justify-center py-6"><Loader2 className="animate-spin" size={22} style={{ color: C.gold }} /></div> : items.length === 0 ? (
          <p className="text-center text-sm py-6" style={{ color: C.muted }}>{isEvents ? "Aucun événement pour le moment." : "Aucune tâche pour le moment."}</p>
        ) : visibleItems.length === 0 ? (
          <div className="text-center text-sm py-6" style={{ color: C.muted }}><p>Aucune tâche dans ce filtre.</p><button type="button" onClick={() => setTaskFilter("all")} className="mt-2 underline font-bold" style={{ color: C.teal }}>Afficher toutes les tâches</button></div>
        ) : visibleItems.map((item) => {
          const assigned = (members || []).find((member) => member.user_id === item.assigned_to);
          const canEdit = item.created_by === userId || item.assigned_to === userId || canManageTasks;
          const canReassign = item.created_by === userId || canManageTasks;
          const priority = PRIORITIES.find((entry) => entry.id === item.priority) || PRIORITIES[1];
          const overdue = item.due_at && new Date(item.due_at).getTime() < Date.now() && item.status !== "done";
          const focused = initialFocusId === item.id;
          const pastEvent = isEvents && new Date(item.starts_at).getTime() < now;
          return (
            <article id={`space-board-item-${item.id}`} key={item.id} className="p-3 rounded-xl border scroll-mt-3" style={{ borderColor: focused ? C.gold : C.border, background: C.surface2, opacity: pastEvent ? 0.75 : 1, boxShadow: focused ? `0 0 0 1px ${C.gold}` : undefined }}>
              <div className="flex items-start gap-2">
                {!isEvents && <button type="button" onClick={() => advanceTask(item)} disabled={Boolean(taskBusyId)} className="mt-0.5 disabled:opacity-50" aria-label={`Changer l’état : ${STATUS_LABELS[item.status] || item.status}`} title="Changer l’état"><Circle size={17} style={{ color: item.status === "done" ? C.teal : C.gold, fill: item.status === "done" ? C.teal : "transparent" }} /></button>}
                <div className="min-w-0 flex-1">
                  {isEvents && editingEventId === item.id ? (
                    <div className="space-y-2">
                      <input required maxLength={120} value={eventEditForm.title} onChange={(event) => setEventEditForm((current) => ({ ...current, title: event.target.value }))} className={inputClass} style={fieldStyle} aria-label="Nom de l’événement" />
                      <textarea maxLength={1000} rows={2} value={eventEditForm.description} onChange={(event) => setEventEditForm((current) => ({ ...current, description: event.target.value }))} className={inputClass} style={fieldStyle} aria-label="Description" />
                      <input type="datetime-local" disabled={Number(item.ticket_price_minor) > 0} value={eventEditForm.startsAt} onChange={(event) => setEventEditForm((current) => ({ ...current, startsAt: event.target.value }))} className={inputClass} style={fieldStyle} aria-label="Date de début" />
                      <input maxLength={200} value={eventEditForm.location} onChange={(event) => setEventEditForm((current) => ({ ...current, location: event.target.value }))} className={inputClass} style={fieldStyle} placeholder="Lieu" aria-label="Lieu" />
                      <div className="flex gap-2">
                        <button type="button" onClick={() => saveEventEdit(item)} disabled={taskBusyId === item.id} className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50" style={{ background: C.gold, color: "#000" }}><Save size={14} />Enregistrer</button>
                        <button type="button" onClick={() => setEditingEventId(null)} className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs" style={{ color: C.muted }}><X size={14} />Annuler</button>
                      </div>
                    </div>
                  ) : isEvents ? (
                    <>
                      <h3 className="text-sm font-bold break-words">{item.title}</h3>
                      {item.description && <p className="text-xs mt-1 whitespace-pre-wrap break-words" style={{ color: C.muted }}>{item.description}</p>}
                      <p className="text-[11px] mt-2" style={{ color: C.muted }}>{pastEvent ? "Terminé · " : ""}{formatDate(item.starts_at)}{item.location ? ` · ${item.location}` : ""}</p>
                      {canManageEvents && !pastEvent && (
                        <div className="mt-2 flex gap-3">
                          <button type="button" onClick={() => startEditEvent(item)} disabled={Boolean(taskBusyId)} className="text-[11px] underline disabled:opacity-50" style={{ color: C.teal }}>Modifier</button>
                          <button type="button" onClick={() => cancelEvent(item)} disabled={Boolean(taskBusyId)} className="text-[11px] underline text-red-400 disabled:opacity-50">Annuler l’événement</button>
                        </div>
                      )}
                      <EventTicket event={item} userId={userId} C={C} />
                      <EventRsvpControls event={item} C={C} />
                    </>
                  ) : editingTaskId === item.id ? (
                    <div className="space-y-2">
                      {taskFields(taskEditForm, setTaskEditForm, canReassign)}
                      {filePicker(taskEditFile, setTaskEditFile, item.file, taskEditRemoveFile, setTaskEditRemoveFile)}
                      <div className="flex gap-2">
                        <button type="button" onClick={() => saveTaskEdit(item)} disabled={taskBusyId === item.id} className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50" style={{ background: C.teal, color: "#00110e" }}><Save size={14} />Enregistrer</button>
                        <button type="button" onClick={() => setEditingTaskId(null)} className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs" style={{ color: C.muted }}><X size={14} />Annuler</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <h3 className={`text-sm font-bold break-words ${item.status === "done" ? "line-through opacity-70" : ""}`}>{item.title}</h3>
                      {item.description && <p className="text-xs mt-1 whitespace-pre-wrap break-words" style={{ color: C.muted }}>{item.description}</p>}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded-full px-2 py-1 font-semibold" style={{ background: priority.id === "urgent" ? "rgba(239,68,68,.16)" : C.surface, color: priority.id === "urgent" ? "#ef4444" : priority.id === "high" ? C.gold : C.muted }}>Priorité {priority.label.toLowerCase()}</span>
                        <span style={{ color: C.muted }}>{STATUS_LABELS[item.status] || "À faire"}{item.status === "done" && item.completed_at ? ` le ${new Date(item.completed_at).toLocaleDateString()}` : ""}</span>
                        {item.due_at && <span style={{ color: overdue ? "#ef4444" : C.muted }}>{overdue ? "En retard · " : "Échéance · "}{formatDate(item.due_at)}</span>}
                      </div>
                      {((item.checklist || []).length > 0 || canEdit) && (
                        <div className="mt-2 space-y-1">
                          {(item.checklist || []).length > 0 && (
                            <p className="text-[11px] font-semibold" style={{ color: C.muted }}>Sous-tâches · {(item.checklist || []).filter((entry) => entry.done).length}/{(item.checklist || []).length}</p>
                          )}
                          {(item.checklist || []).map((entry) => (
                            <div key={entry.id} className="flex items-center gap-2 text-xs">
                              <input type="checkbox" checked={Boolean(entry.done)} disabled={!canEdit} onChange={() => toggleCheck(item, entry.id)} aria-label={entry.text} />
                              <span className={`min-w-0 flex-1 break-words ${entry.done ? "line-through opacity-60" : ""}`}>{entry.text}</span>
                              {canEdit && <button type="button" onClick={() => removeCheck(item, entry.id)} aria-label={`Supprimer la sous-tâche ${entry.text}`} className="text-red-400"><X size={12} /></button>}
                            </div>
                          ))}
                          {canEdit && (
                            <input
                              value={checkDrafts[item.id] || ""}
                              maxLength={120}
                              onChange={(event) => setCheckDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCheck(item); } }}
                              placeholder="Ajouter une sous-tâche (Entrée)"
                              aria-label="Ajouter une sous-tâche"
                              className="w-full rounded-lg border px-2 py-1 text-xs outline-none"
                              style={fieldStyle}
                            />
                          )}
                        </div>
                      )}
                      <button type="button" onClick={() => toggleComments(item)} aria-expanded={openCommentsId === item.id} className="mt-2 text-[11px] underline" style={{ color: C.teal }}>
                        Commentaires ({item.comments?.[0]?.count || 0})
                      </button>
                      {openCommentsId === item.id && (
                        <div className="mt-2 space-y-2 rounded-lg border p-2" style={{ borderColor: C.border, background: C.surface }}>
                          {commentsHasMore && <button type="button" onClick={() => void loadOlderComments(item)} disabled={commentsLoading} className="w-full text-[11px] underline disabled:opacity-50" style={{ color: C.teal }}>Voir les commentaires précédents</button>}
                          {commentsLoading && comments.length === 0 ? <Loader2 className="animate-spin" size={16} style={{ color: C.gold }} /> : comments.length === 0 ? (
                            <p className="text-[11px]" style={{ color: C.muted }}>Aucun commentaire.</p>
                          ) : comments.map((comment) => (
                            <div key={comment.id} className="text-xs">
                              <p className="flex items-center gap-2 text-[11px]" style={{ color: C.muted }}>
                                <strong style={{ color: C.gold }}>{memberLabel({ user_id: comment.author_id }, profilesById)}</strong>
                                <span>{formatDate(comment.created_at)}</span>
                                {(comment.author_id === userId || canManageTasks) && <button type="button" onClick={() => { if (window.confirm("Supprimer ce commentaire ?")) void deleteComment(item, comment); }} disabled={commentBusy} aria-label="Supprimer le commentaire" className="ml-auto text-red-400"><X size={12} /></button>}
                              </p>
                              <p className="whitespace-pre-wrap break-words">{comment.body}</p>
                            </div>
                          ))}
                          <div className="flex gap-2">
                            <input value={commentDraft} maxLength={500} onChange={(event) => setCommentDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void sendComment(item); } }} placeholder="Écrire un commentaire…" aria-label="Écrire un commentaire" className="min-w-0 flex-1 rounded-lg border px-2 py-1 text-xs outline-none" style={fieldStyle} />
                            <button type="button" onClick={() => sendComment(item)} disabled={commentBusy || !commentDraft.trim()} className="rounded-lg px-3 py-1 text-xs font-bold disabled:opacity-50" style={{ background: C.teal, color: "#00110e" }}>Envoyer</button>
                          </div>
                        </div>
                      )}
                      {item.file_id && item.file && <SpaceFileAttachment fileId={item.file_id} label={item.file.file_name} C={C} />}
                      <p className="mt-1 text-[11px]" style={{ color: C.muted }}>Attribuée à : {assigned ? memberLabel(assigned, profilesById) : "Personne"}</p>
                    </>
                  )}
                </div>
                {!isEvents && editingTaskId !== item.id && (
                  <div className="flex shrink-0 flex-col gap-2">
                    {canEdit && <button type="button" onClick={() => startEditTask(item)} className="text-[11px] underline" style={{ color: C.teal }}><Pencil size={13} className="inline mr-1" />Modifier</button>}
                    {(item.created_by === userId || canManageTasks) && <button type="button" onClick={() => removeTask(item)} disabled={Boolean(taskBusyId)} className="text-[11px] underline text-red-400 disabled:opacity-50">Supprimer</button>}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
