/**
 * src/features/messaging/lib/chatCalls.js - V5 - Envoie callee_id + conversation_id pour fix RLS
 * V5.2 : utilise API_BASE de config.js (fix Capacitor Android).
 * V5.1 : lecture de la réponse API corrigée (le corps n'était lu qu'une fois, d'où des erreurs « body already read »
 * qui masquaient le vrai message quand le serveur renvoyait du texte/HTML au lieu de JSON).
 */
import DailyIframe from "@daily-co/daily-js";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { supabase } from "../../../supabaseClient.js";
import { API_BASE } from "../../../config.js";
import { useWebNetworkForDaily } from "./dailyDirectNetwork.js";

useWebNetworkForDaily();

let callObject = null;
let startingLock = null;
const BaaroCallAudio = registerPlugin("BaaroCallAudio");
const BaaroCall = registerPlugin("BaaroCall");
const hasNativeCall = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("BaaroCall");

let hangupListening = false;
function listenNativeHangup() {
  if (hangupListening || !hasNativeCall()) return;
  hangupListening = true;
  // Quitter la salle déclenche « left-meeting » : l'écran d'appel se ferme comme d'habitude.
  Promise.resolve(BaaroCall.addListener("hangup", () => {
    Promise.resolve(callObject?.leave()).catch(() => {});
  })).catch(() => { hangupListening = false; });
}

// Appels déjà refusés ou terminés ici : un push tardif ne doit pas les rouvrir.
const handledCalls = new Set();
export function markCallHandled(id) { if (id) handledCalls.add(String(id)); }
export function isCallHandled(id) { return handledCalls.has(String(id)); }

export async function consumeNativeCallAction(callId) {
  if (!hasNativeCall()) return null;
  try { return (await BaaroCall.consumeAction({ callId: String(callId) }))?.action || null; } catch { return null; }
}

/** Nom du correspondant et chrono dans la notification Android (ignoré par un ancien APK). */
export function updateOngoingCall({ name, connected = false }) {
  if (!hasNativeCall()) return;
  Promise.resolve(BaaroCall.updateOngoing({ name: String(name || ""), connected })).catch(() => {});
}

/** Appel téléphonique classique pendant un appel BAARO. Renvoie la fonction de désabonnement. */
export function onPhoneInterruption(handler) {
  if (!hasNativeCall()) return () => {};
  const handle = Promise.resolve(BaaroCallAudio.addListener("interruption", (e) => handler(!!e?.active)));
  return () => { handle.then((h) => h?.remove?.()).catch(() => {}); };
}

export async function requestCallPermissions(video = false) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return true;
  let result;
  try {
    result = await BaaroCallAudio.requestCallPermissions({ video: !!video });
  } catch (error) {
    // Refus explicite : on s'arrête. Plugin natif absent ou en erreur : le WebView
    // demandera lui-même le micro/la caméra au démarrage de l'appel.
    if (/refus|manquante/i.test(String(error?.message || ""))) throw error;
    console.warn("[calls] Plugin d'autorisations indisponible :", error?.message || error);
    return true;
  }
  if (!result?.microphone || (video && !result?.camera)) throw new Error("Autorisation micro/caméra Android manquante.");
  return true;
}

export async function setNativeSpeakerphone(enabled) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return false;
  await BaaroCallAudio.setSpeakerphone({ enabled: !!enabled });
  return true;
}

/** Appel vidéo : haut-parleur, sauf si un casque est branché. Renvoie l'état réel. */
export async function defaultVideoSpeaker() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return false;
  const result = await BaaroCallAudio.setSpeakerphone({ enabled: true, auto: true });
  return !!result?.speakerphone;
}

export async function resetNativeCallAudio() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
  try { await BaaroCallAudio.resetAudioRoute(); } catch (error) { console.warn("[calls] Réinitialisation audio Android :", error?.message || error); }
}

async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function callApi(body) {
  const endpoint = `${String(API_BASE || "").replace(/\/$/, "")}/api/live`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Le serveur d'appel ne répond pas. Vérifie ta connexion.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  // On lit le corps UNE seule fois (texte), puis on tente de l'interpréter comme JSON
  const raw = await res.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { error: raw ? raw.slice(0, 200) : "" };
  }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

async function destroyExistingCall() {
  releaseAddedTrack();
  const instances = [];
  const current = callObject;
  callObject = null;

  try {
    const existing = DailyIframe.getCallInstance();
    if (existing) instances.push(existing);
  } catch {}

  if (current && !instances.includes(current)) instances.push(current);

  for (const inst of instances) {
    let timer;
    try {
      await Promise.race([
        Promise.resolve(inst.leave()),
        new Promise((resolve) => {
          timer = setTimeout(resolve, 3500);
        }),
      ]);
    } catch {
      // La destruction doit continuer même si leave() échoue.
    } finally {
      clearTimeout(timer);
      try { inst.destroy(); } catch {}
    }
  }
}

export async function prepareNativeCallAudio() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
    return false;
  }
  try {
    await BaaroCallAudio.prepareCallAudio();
    return true;
  } catch (error) {
    console.warn("[calls] Préparation audio Android :", error?.message || error);
    return false;
  }
}

export async function createCallRoom({ userName, mode = "video", callee_id, conversation_id }) {
  const inviteCode = `call-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const result = await callApi({
    action: "create-room",
    mode,
    inviteCode,
    userName: userName || "BAARO",
    callee_id,
    conversation_id
  });

  if (result?.notification_retryable && result?.daily_room_name) {
    try {
      await callApi({
        action: "notify_call",
        daily_room_name: result.daily_room_name,
        caller_name: userName || "BAARO",
      });
    } catch (error) {
      console.warn("[calls] Nouvelle tentative de notification échouée :", error?.message || error);
    }
  }

  return result;
}

export async function getCallToken({ roomName, userName, isOwner = true }) {
  return callApi({ action: "token", liveId: roomName, roomName, userName: userName || "BAARO", isOwner });
}

function roomNameFromUrl(url) {
  try {
    const u = String(url || "");
    const path = u.includes("://") ? new URL(u).pathname : u;
    return path.replace(/^\/+/, "").split("/")[0].split("?")[0] || "";
  } catch {
    return String(url || "").split("/").pop()?.split("?")[0] || "";
  }
}

function isMissingMeetingError(e) {
  const msg = String(e?.errorMsg || e?.error?.msg || e?.message || e || "");
  return /no-room|does not exist|introuvable|not found|n'existe pas|meeting.*exist|room.*missing/i.test(msg);
}

async function resolveJoinCredentials(roomUrl, token, explicitRoomName) {
  let joinUrl = roomUrl;
  let joinToken = token;
  const roomName = String(explicitRoomName || roomNameFromUrl(roomUrl)).trim();
  if (!roomName) return { joinUrl, joinToken, roomName: "" };
  try {
    const refreshed = await getCallToken({ roomName, userName: "BAARO", isOwner: true });
    if (!refreshed?.token || !refreshed?.url) {
      throw new Error("Salle d'appel non confirmée");
    }
    joinToken = refreshed.token;
    joinUrl = refreshed.url;
  } catch (e) {
    console.warn("[calls] refresh token:", e?.message || e);
    throw e;
  }
  return { joinUrl, joinToken, roomName };
}

async function joinOnce(joinUrl, joinToken, video) {
  await destroyExistingCall();
  const instance = DailyIframe.createCallObject({
    audioSource: true,
    videoSource: !!video,
    subscribeToTracksAutomatically: true,
    dailyConfig: { avoidEval: true },
  });
  callObject = instance;
  try { instance.setSubscribeToTracksAutomatically(true); } catch {}
  let timer;
  try {
    const joining = instance.join({ url: joinUrl, token: joinToken });
    joining.then(() => {
      if (callObject !== instance) {
        Promise.resolve(instance.leave()).catch(() => {}).finally(() => {
          try { instance.destroy(); } catch {}
        });
      }
    }, () => {});
    await Promise.race([
      joining,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Connexion trop lente. Vérifie ton réseau et réessaie.")), 25000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (callObject !== instance) throw new Error("L’appel a été fermé pendant la connexion.");
    await instance.setLocalAudio(true);
    if (video) await instance.setLocalVideo(true);
    if (!Capacitor.isNativePlatform()) {
      Promise.resolve(instance.updateInputSettings({ audio: { processor: { type: "noise-cancellation" } } })).catch(() => {});
    }
    return instance;
  } catch (e) {
    if (callObject === instance) await destroyExistingCall();
    else {
      try { await instance.leave(); } catch {}
      try { instance.destroy(); } catch {}
    }
    throw e;
  }
}

async function startCallInternal({ roomUrl, roomName: explicitRoomName, token, video = false, direct = false }) {
  await requestCallPermissions(video);
  await prepareNativeCallAudio();

  // 1re tentative : on utilise le token déjà obtenu (un aller-retour API en moins).
  // Le rafraîchissement n'a lieu qu'aux tentatives suivantes (salle absente).
  let joinUrl = roomUrl;
  let joinToken = token;
  let roomName = String(explicitRoomName || roomNameFromUrl(roomUrl)).trim();
  if (!joinUrl || !joinToken) throw new Error("URL ou token d'appel manquant");

  // Sur natif, la salle Daily n'est parfois pas encore visible → petit délai + retries
  const maxAttempts = Capacitor.isNativePlatform() ? 5 : 1;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (Capacitor.isNativePlatform() && attempt > 1) {
        await new Promise((r) => setTimeout(r, Math.min(800 * attempt, 3200)));
        const again = await resolveJoinCredentials(joinUrl || roomUrl, joinToken || token, roomName);
        joinUrl = again.joinUrl;
        joinToken = again.joinToken;
        roomName = again.roomName || roomName;
      }
      const instance = await joinOnce(joinUrl, joinToken, video);
      if (hasNativeCall()) {
        listenNativeHangup();
        try { await BaaroCall.startOngoing({ video: !!video, direct: !!direct }); } catch (error) {
          console.warn("[calls] Service d'appel :", error?.message || error);
        }
      }
      return instance;
    } catch (e) {
      lastError = e;
      if (!isMissingMeetingError(e) || attempt === maxAttempts) break;
      console.warn("[calls] salle absente, retry", attempt, roomName);
    }
  }
  throw lastError || new Error("Connexion à l'appel impossible");
}

export async function startCall(opts) {
  if (startingLock) return startingLock;
  startingLock = startCallInternal(opts);
  try { return await startingLock; }
  catch (error) { await resetNativeCallAudio(); throw error; }
  finally { startingLock = null; }
}

export async function joinCall({ roomUrl, roomName, token, video = false, direct = false }) { return startCall({ roomUrl, roomName, token, video, direct }); }
// Caméra ajoutée en cours d'appel vocal : la piste nous appartient, à nous de l'arrêter.
let addedTrack = null;
let addedFacing = "user";
function releaseAddedTrack() { addedTrack?.stop(); addedTrack = null; }

/** Passe un appel vocal en vidéo. */
export async function addCamera(facing = "user") {
  const instance = callObject;
  if (!instance) return false;
  await requestCallPermissions(true);
  releaseAddedTrack(); // Android n'ouvre pas deux caméras à la fois
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 } },
  });
  const track = stream.getVideoTracks()[0];
  try {
    if (callObject !== instance) throw new Error("Appel terminé.");
    await instance.setInputDevicesAsync({ videoSource: track });
    await instance.setLocalVideo(true);
  } catch (error) {
    track.stop();
    throw error;
  }
  addedTrack = track;
  addedFacing = facing;
  if (hasNativeCall()) {
    // Le service d'appel doit aussi garder la caméra en arrière-plan.
    try { await BaaroCall.startOngoing({ video: true, direct: true }); } catch (error) {
      console.warn("[calls] Service vidéo :", error?.message || error);
    }
  }
  return true;
}

export async function removeCamera() {
  if (callObject) {
    await callObject.setLocalVideo(false);
    await callObject.setInputDevicesAsync({ videoSource: false });
  }
  releaseAddedTrack();
  if (hasNativeCall()) {
    try { await BaaroCall.startOngoing({ video: false, direct: true }); } catch (error) {
      console.warn("[calls] Service vocal :", error?.message || error);
    }
  }
}

/** Caméra avant <-> arrière. */
export async function switchCamera() {
  if (!callObject) return false;
  if (addedTrack) return addCamera(addedFacing === "user" ? "environment" : "user");
  await callObject.cycleCamera();
  return true;
}

/** Réseau faible : envoyer une image plus légère. */
export async function setLowBandwidth(low) {
  try { await callObject?.updateSendSettings({ video: { maxQuality: low ? "low" : "high" } }); }
  catch (error) { console.warn("[calls] Qualité vidéo :", error?.message || error); }
}
export function enableMic(enabled) { if (!callObject) return Promise.resolve(); return callObject.setLocalAudio(!!enabled); }
export function enableCamera(enabled) { if (!callObject) return Promise.resolve(); return callObject.setLocalVideo(!!enabled); }
export function subscribeCallEvents(handlers = {}) {
  // Capturer l'instance au moment de l'abonnement : callObject est global et
  // peut déjà désigner un nouvel appel lorsque l'ancien composant se démonte.
  const instance = callObject;
  if (!instance) return () => {};
  const { onParticipantJoined, onParticipantLeft, onTrackStarted, onTrackStopped, onError, onLeft, onParticipantUpdated, onNetwork, onQuality } = handlers;
  const events = [
    ["participant-joined", onParticipantJoined],
    ["participant-left", onParticipantLeft],
    ["track-started", onTrackStarted],
    ["track-stopped", onTrackStopped],
    ["error", onError],
    ["left-meeting", onLeft],
    ["participant-updated", onParticipantUpdated],
    ["network-connection", onNetwork],
    ["network-quality-change", onQuality],
  ];
  for (const [name, handler] of events) {
    if (typeof handler === "function") instance.on(name, handler);
  }
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    for (const [name, handler] of events) {
      if (typeof handler !== "function") continue;
      try { instance.off?.(name, handler); } catch {}
    }
  };
}
export async function leaveCall() {
  if (hasNativeCall()) { try { await BaaroCall.stopOngoing(); } catch {} }
  await destroyExistingCall();
  await resetNativeCallAudio();
}
export function getCallObject() { return callObject; }
/** Un salon vocal ou un débat est ouvert : décrocher le fera quitter. */
export function hasActiveRoom() {
  try { return !!(callObject || DailyIframe.getCallInstance()); } catch { return !!callObject; }
}
export function getParticipants() { return callObject?.participants() || {}; }
export function canSelectAudioOutput() { return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype; }
export async function listAudioOutputs() {
  try { if (!navigator.mediaDevices?.enumerateDevices) return []; const devices = await navigator.mediaDevices.enumerateDevices(); return devices.filter((d) => d.kind === "audiooutput"); } catch { return []; }
}
export async function notifyCalleeOfIncomingCall({ callee_id, caller_id, call_id, call_type, daily_room_name, caller_name }) {
  try { return await callApi({ action: "notify_call", callee_id, caller_id, call_id, call_type: call_type === "video" ? "video" : "voice", daily_room_name: daily_room_name || "", caller_name: caller_name || "" }); }
  catch (e) { return { ok: false, error: e?.message }; }
}
export async function cancelCallNotification(daily_room_name) {
  if (!daily_room_name) return;
  try { await callApi({ action: "cancel_call", daily_room_name }); } catch {}
}
export async function createCallRecord({ conversation_id, caller_id, callee_id, type, dailyRoomName, caller_name }) {
  // Maintenant l'insert est fait côté serveur dans /api/live, on garde juste le notify
  return { id: dailyRoomName, daily_room_name: dailyRoomName };
}
export async function getCallStatus(call_id) {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(call_id));
  try {
    const { data } = await supabase.from("calls").select("status").eq(isUuid ? "id" : "daily_room_name", call_id).maybeSingle();
    return data?.status || null;
  } catch { return null; }
}
export async function updateCallStatus(call_id, updates) {
  if (!call_id) return null;
  // createCallRecord renvoie le NOM DE SALLE comme id (le serveur n'expose pas l'id de la ligne `calls`) :
  // comparer une colonne uuid à « call-xxxx » provoquait une erreur. Si ce n'est pas un uuid, on cible daily_room_name.
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(call_id));
  // Un statut final ne doit jamais être écrasé (ex. décrocher un appel déjà annulé).
  // La base refuse « ongoing » -> « cancelled » : un appel déjà décroché se termine en « ended ».
  const write = async (values, from) => {
    const { data, error } = await supabase
      .from("calls")
      .update(values)
      .eq(isUuid ? "id" : "daily_room_name", call_id)
      .in("status", from)
      .select()
      .maybeSingle();
    if (error) throw error;
    return data;
  };
  const data = await write(updates, updates?.status === "ended" ? ["ringing", "ongoing"] : ["ringing"]);
  if (!data && updates?.status === "cancelled") return write({ ...updates, status: "ended" }, ["ongoing"]);
  return data; // null : l'appel avait déjà changé d'état
}
