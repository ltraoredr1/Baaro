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

let callObject = null;
let startingLock = null;
const BaaroCallAudio = registerPlugin("BaaroCallAudio");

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
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify(body),
  });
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
  const instances = [];
  try { const ex = DailyIframe.getCallInstance(); if (ex) instances.push(ex); } catch {}
  if (callObject && !instances.includes(callObject)) instances.push(callObject);
  for (const inst of instances) { try { await inst.leave(); } catch {} try { inst.destroy(); } catch {} }
  callObject = null;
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

async function startCallInternal({ roomUrl, token, video = false }) {
  await requestCallPermissions(video);
  // Daily gère la capture média ; le plugin natif prépare les autorisations Android.
  // Aucun appel de la messagerie ne dépend du plugin Nearby.
  await destroyExistingCall();
  const instance = DailyIframe.createCallObject({
    audioSource: true, videoSource: !!video, subscribeToTracksAutomatically: true, dailyConfig: { avoidEval: true },
  });
  callObject = instance;
  try { instance.setSubscribeToTracksAutomatically(true); } catch {}
  try {
    // Sans délai maximum, une connexion bloquée laissait l'appel sonner sans jamais s'établir.
    let timer;
    const joining = instance.join({ url: roomUrl, token });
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
    // Réduction de bruit : jamais bloquante, et inutile sur l'app native (le traitement peut ne jamais répondre).
    if (!Capacitor.isNativePlatform()) {
      Promise.resolve(instance.updateInputSettings({ audio: { processor: { type: "noise-cancellation" } } })).catch(() => {});
    }
  } catch (e) {
    if (callObject === instance) await destroyExistingCall();
    else {
      try { await instance.leave(); } catch {}
      try { instance.destroy(); } catch {}
    }
    throw e;
  }
  return instance;
}

export async function startCall(opts) {
  if (startingLock) return startingLock;
  startingLock = startCallInternal(opts);
  try { return await startingLock; } finally { startingLock = null; }
}

export async function joinCall({ roomUrl, token, video = false }) { return startCall({ roomUrl, token, video }); }
export function enableMic(enabled) { if (!callObject) return Promise.resolve(); return callObject.setLocalAudio(!!enabled); }
export function enableCamera(enabled) { if (!callObject) return Promise.resolve(); return callObject.setLocalVideo(!!enabled); }
export function subscribeCallEvents(handlers = {}) {
  if (!callObject) return () => {};
  const { onParticipantJoined, onParticipantLeft, onTrackStarted, onTrackStopped, onError, onLeft } = handlers;
  if (onParticipantJoined) callObject.on("participant-joined", onParticipantJoined);
  if (onParticipantLeft) callObject.on("participant-left", onParticipantLeft);
  if (onTrackStarted) callObject.on("track-started", onTrackStarted);
  if (onTrackStopped) callObject.on("track-stopped", onTrackStopped);
  if (onError) callObject.on("error", onError);
  if (onLeft) callObject.on("left-meeting", onLeft);
  return () => {
    try {
      if (onParticipantJoined) callObject?.off?.("participant-joined", onParticipantJoined);
      if (onParticipantLeft) callObject?.off?.("participant-left", onParticipantLeft);
      if (onTrackStarted) callObject?.off?.("track-started", onTrackStarted);
      if (onTrackStopped) callObject?.off?.("track-stopped", onTrackStopped);
      if (onError) callObject?.off?.("error", onError);
      if (onLeft) callObject?.off?.("left-meeting", onLeft);
    } catch {}
  };
}
export async function leaveCall() { await destroyExistingCall(); await resetNativeCallAudio(); }
export function getCallObject() { return callObject; }
export function getParticipants() { return callObject?.participants() || {}; }
export function canSelectAudioOutput() { return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype; }
export async function listAudioOutputs() {
  try { if (!navigator.mediaDevices?.enumerateDevices) return []; const devices = await navigator.mediaDevices.enumerateDevices(); return devices.filter((d) => d.kind === "audiooutput"); } catch { return []; }
}
export async function notifyCalleeOfIncomingCall({ callee_id, caller_id, call_id, call_type, daily_room_name, caller_name }) {
  try { return await callApi({ action: "notify_call", callee_id, caller_id, call_id, call_type: call_type === "video" ? "video" : "voice", daily_room_name: daily_room_name || "", caller_name: caller_name || "" }); }
  catch (e) { return { ok: false, error: e?.message }; }
}
export async function createCallRecord({ conversation_id, caller_id, callee_id, type, dailyRoomName, caller_name }) {
  // Maintenant l'insert est fait côté serveur dans /api/live, on garde juste le notify
  return { id: dailyRoomName, daily_room_name: dailyRoomName };
}
export async function updateCallStatus(call_id, updates) {
  if (!call_id) return null;
  // createCallRecord renvoie le NOM DE SALLE comme id (le serveur n'expose pas l'id de la ligne `calls`) :
  // comparer une colonne uuid à « call-xxxx » provoquait une erreur. Si ce n'est pas un uuid, on cible daily_room_name.
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(call_id));
  const { data, error } = await supabase
    .from("calls")
    .update(updates)
    .eq(isUuid ? "id" : "daily_room_name", call_id)
    .select()
    .single();
  if (error) throw error;
  return data;
}
