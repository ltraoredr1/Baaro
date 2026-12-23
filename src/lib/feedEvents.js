import { supabase } from "../supabaseClient.js";
import { getSetting } from "./appSettings.js";
import { withOfflineQueueLock } from "./offlineQueueLock.js";
import { decryptString, encryptString } from "./messageOutbox.js";
import { isTransientOfflineError } from "./offlineErrorPolicy.js";

const ALLOWED = new Set(["impression", "open", "watch", "complete", "like", "comment", "share", "save", "hide"]);
const QUEUE_PREFIX = "baaro_offline_feed_events_v2:";
const MAX_QUEUE = 200;
const MAX_ATTEMPTS = 5;
const activeFlushes = new Map();
let retryTimer = null;

function syncEnabled() {
  try { return getSetting("offline_sync") !== false; } catch { return true; }
}
function key(userId) { return `${QUEUE_PREFIX}${userId}`; }
async function loadQueue(userId) {
  if (!userId || typeof localStorage === "undefined") return [];
  const storageKey = key(userId);
  const stored = localStorage.getItem(storageKey);
  if (!stored) return [];
  let raw = stored;
  if (stored.startsWith("v1.")) {
    raw = await decryptString(stored, storageKey);
    if (raw == null) throw new Error("File d’événements chiffrée illisible; elle est conservée sans rejeu.");
  }
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Format de file d’événements invalide; données conservées.");
  if (!stored.startsWith("v1.")) await saveQueue(userId, parsed);
  return parsed;
}
async function saveQueue(userId, queue) {
  if (!userId || typeof localStorage === "undefined") throw new Error("Stockage offline indisponible.");
  if (queue.length > MAX_QUEUE) throw new Error("File des événements offline pleine.");
  const storageKey = key(userId);
  const raw = JSON.stringify(queue);
  const encrypted = await encryptString(raw, storageKey);
  if (!encrypted) throw new Error("Chiffrement indisponible; événement non conservé.");
  try {
    localStorage.setItem(storageKey, encrypted);
    if (localStorage.getItem(storageKey) !== encrypted) throw new Error("La vérification du stockage a échoué.");
  } catch (error) {
    throw new Error(`Événement non conservé : ${error?.message || "stockage indisponible"}`);
  }
}
async function currentUserId() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data?.session?.user?.id || null;
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function createEventId() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
async function insertFeedEvent(userId, item, eventId) {
  const duration = Number(item?.p_duration_seconds);
  const row = {
    id: eventId,
    post_id: item.p_post_id,
    user_id: userId,
    event_type: item.p_event_type,
    duration_seconds: Number.isFinite(duration) ? Math.max(0, Math.min(Math.trunc(duration), 86400)) : 0,
  };
  let { error } = await supabase.from("feed_events").upsert(row, {
    onConflict: "id",
    ignoreDuplicates: true,
  });
  if (error && (error.code === "42703" || /duration_seconds.*(column|schema cache)|column.*duration_seconds/i.test(error.message || ""))) {
    // Continue à enregistrer le reste de l’événement sur une base non migrée.
    ({ error } = await supabase.from("feed_events").upsert(
      Object.fromEntries(Object.entries(row).filter(([column]) => column !== "duration_seconds")),
      { onConflict: "id", ignoreDuplicates: true }
    ));
  }
  if (error) throw error;
}
function schedule(delay) {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { retryTimer = null; void flushOfflineEvents(); }, delay);
}
async function enqueue(userId, payload) {
  if (!syncEnabled()) throw new Error("La synchronisation hors ligne est désactivée.");
  if (!userId) throw new Error("Connectez-vous pour conserver cet événement.");
  await withOfflineQueueLock(`offline-feed-events:${userId}`, async () => {
    let queue = await loadQueue(userId);
    // Les événements abandonnés ne doivent pas bloquer la file.
    if (queue.length >= MAX_QUEUE) queue = queue.filter((item) => item?.status !== "dead");
    if (queue.length >= MAX_QUEUE) throw new Error("File des événements offline pleine : synchronisez-la avant de continuer.");
    const eventId = UUID_RE.test(payload.event_id || "") ? payload.event_id : createEventId();
    queue.push({
      ...payload,
      id: eventId,
      event_id: eventId,
      user_id: userId,
      enqueued_at: Date.now(),
      attempts: 0,
      next_attempt_at: 0,
    });
    await saveQueue(userId, queue);
  });
}

async function performFlush(expectedUserId) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { flushed: 0, remaining: 0, offline: true };
  if (!syncEnabled()) return { flushed: 0, remaining: 0, disabled: true };
  const userId = await currentUserId();
  if (!userId) return { flushed: 0, remaining: 0, signedOut: true };
  if (expectedUserId && userId !== expectedUserId) {
    return { flushed: 0, remaining: (await loadQueue(expectedUserId)).length, userChanged: true };
  }
  let queue = await loadQueue(userId);
  if (!queue.length) return { flushed: 0, remaining: 0, dead: 0 };
  let migrated = false;
  queue = queue.map((item) => {
    if (!item || typeof item !== "object" || UUID_RE.test(item.event_id || "")) return item;
    migrated = true;
    return { ...item, event_id: createEventId() };
  });
  // Persist the idempotency key before the network request, including for v2 entries.
  if (migrated) await saveQueue(userId, queue);
  const remaining = [];
  let flushed = 0;
  let dead = 0;
  let nextDelay = Infinity;
  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index];
    const liveUserId = await currentUserId().catch(() => null);
    if (liveUserId !== userId) {
      remaining.push(...queue.slice(index));
      break;
    }
    if (!item || item.user_id !== userId || !ALLOWED.has(item.p_event_type) || !item.p_post_id) {
      remaining.push({ ...item, status: "dead", last_error: "invalid_or_mismatched_owner" });
      dead += 1;
      continue;
    }
    if (item.status === "dead" || (item.attempts || 0) >= MAX_ATTEMPTS) {
      remaining.push({ ...item, status: "dead" });
      dead += 1;
      continue;
    }
    const wait = Math.max(0, Number(item.next_attempt_at || 0) - Date.now());
    if (wait) { remaining.push(item); nextDelay = Math.min(nextDelay, wait); continue; }
    const eventId = UUID_RE.test(item.event_id || "") ? item.event_id : createEventId();
    const queuedItem = { ...item, event_id: eventId };
    try {
      // Le même id de ligne rend les tentatives répétées idempotentes.
      // RLS refuse l’écriture si la session n’est plus celle du propriétaire.
      await insertFeedEvent(userId, queuedItem, eventId);
      flushed += 1;
    } catch (error) {
      const ownerAfterError = await currentUserId().catch(() => null);
      if (ownerAfterError !== userId) {
        remaining.push(queuedItem, ...queue.slice(index + 1));
        break;
      }
      const attempts = (item.attempts || 0) + 1;
      if (attempts >= MAX_ATTEMPTS || !isTransientOfflineError(error)) {
        remaining.push({ ...queuedItem, attempts, status: "dead", last_error: String(error?.message || "sync_failed").slice(0, 180) });
        dead += 1;
      } else {
        const baseDelay = Math.min(300_000, 1_000 * (2 ** (attempts - 1)));
        const delay = Math.round(baseDelay * (0.85 + Math.random() * 0.3));
        remaining.push({ ...queuedItem, attempts, next_attempt_at: Date.now() + delay, last_error: String(error?.message || "network_error").slice(0, 180) });
        nextDelay = Math.min(nextDelay, delay);
      }
    }
  }
  await saveQueue(userId, remaining);
  if (Number.isFinite(nextDelay)) schedule(nextDelay);
  return { flushed, remaining: remaining.length, dead };
}

export async function flushOfflineEvents() {
  const userId = await currentUserId();
  if (!userId) return { flushed: 0, remaining: 0, signedOut: true };
  if (activeFlushes.has(userId)) return activeFlushes.get(userId);
  const pending = withOfflineQueueLock(`offline-feed-events:${userId}`, () => performFlush(userId))
    .finally(() => { if (activeFlushes.get(userId) === pending) activeFlushes.delete(userId); });
  activeFlushes.set(userId, pending);
  return pending;
}

export async function recordFeedEvent(postId, eventType, durationSeconds = 0) {
  if (!postId || !ALLOWED.has(eventType)) return { data: null, error: new Error("Événement feed invalide.") };
  const payload = {
    p_post_id: postId,
    p_event_type: eventType,
    p_duration_seconds: Math.max(0, Math.min(Math.trunc(Number(durationSeconds) || 0), 86400)),
    event_id: createEventId(),
  };
  let userId;
  try { userId = await currentUserId(); }
  catch (error) { return { data: null, error }; }
  if (!userId) return { data: null, error: new Error("Aucun compte actif pour associer cet événement.") };
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    try { await enqueue(userId, payload); return { data: { offline: true }, error: null }; }
    catch (error) { return { data: null, error }; }
  }
  try {
    await insertFeedEvent(userId, payload, payload.event_id);
    return { data: { id: payload.event_id }, error: null };
  } catch (error) {
    if (syncEnabled() && isTransientOfflineError(error)) {
      try { await enqueue(userId, payload); return { data: { offline: true, queued: true }, error: null }; }
      catch (storageError) { return { data: null, error: storageError }; }
    }
    return { data: null, error };
  }
}

export async function getOfflineEventQueueSize(userId) {
  if (!userId) return 0;
  return (await loadQueue(userId)).filter((item) => item?.status !== "dead").length;
}
export async function getOfflineEventDeadLetterCount(userId) {
  if (!userId) return 0;
  return (await loadQueue(userId)).filter((item) => item?.status === "dead").length;
}
export async function getOfflineEventDeadLetters(userId) {
  if (!userId) return [];
  return (await loadQueue(userId)).filter((item) => item?.status === "dead");
}
export async function retryOfflineEventDeadLetters(userId) {
  if (!userId) return 0;
  return withOfflineQueueLock(`offline-feed-events:${userId}`, async () => {
    const queue = await loadQueue(userId);
    let retried = 0;
    const next = queue.map((item) => {
      if (item?.status !== "dead") return item;
      retried += 1;
      return { ...item, status: "pending", attempts: 0, next_attempt_at: 0, last_error: null };
    });
    await saveQueue(userId, next);
    return retried;
  });
}
export async function clearOfflineEventDeadLetters(userId) {
  if (!userId) return 0;
  return withOfflineQueueLock(`offline-feed-events:${userId}`, async () => {
    const queue = await loadQueue(userId);
    const remaining = queue.filter((item) => item?.status !== "dead");
    await saveQueue(userId, remaining);
    return queue.length - remaining.length;
  });
}
export function clearOfflineEventQueue(userId) {
  if (!userId || typeof localStorage === "undefined") return;
  try { localStorage.removeItem(key(userId)); } catch {}
}


// Reprise automatique des événements lorsque la connexion revient.
if (typeof window !== "undefined") {
  const resumeEvents = () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void flushOfflineEvents().catch(() => {});
  };
  window.addEventListener("online", () => window.setTimeout(resumeEvents, 1500));
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resumeEvents();
  });
}
