/**
 * BAARO ChatCallModal — écran d'appel type téléphone (v3)
 *
 * Corrections par rapport à la version précédente :
 * - Les callbacks parent (onClose, onAccepted, onRejected) passent par des refs :
 *   avant, un parent qui recréait ces fonctions à chaque rendu relançait l'effet
 *   « appel sortant » et rejoignait la salle Daily plusieurs fois.
 * - mountedRef est remis à true au montage (React StrictMode le laissait à false
 *   pour les appels entrants → plus aucune mise à jour d'état).
 * - L'anneau de l'avatar utilisait `ringColor` (propriété CSS inexistante) :
 *   remplacé par un box-shadow.
 * - L'alerte d'erreur ne s'affiche plus si le composant est déjà démonté.
 * - Timeout de sécurité : un appel sans réponse est clôturé en « missed ».
 *
 * Nouveautés :
 * - Vibration réelle pendant la sonnerie entrante (si supportée)
 * - Sans réponse après 45 s (sortant et entrant) → statut « missed »
 * - Écran maintenu allumé pendant l'appel (Wake Lock)
 * - Indicateur de micro coupé de l'interlocuteur n'est pas ajouté (dépend de lib/chatCalls)
 * - Prévisualisation caméra locale pendant la sonnerie d'un appel vidéo sortant
 */
import { userError } from "../../../lib/userError.js";
import { useEffect, useRef, useState, useCallback } from "react";
import {
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Mic,
  MicOff,
  X,
  Volume2,
  VolumeX,
  SwitchCamera,
  ChevronDown,
} from "lucide-react";
import { COLORS as THEME_COLORS } from "../../../theme.js";
import {
  startCall,
  joinCall,
  leaveCall,
  enableMic,
  enableCamera,
  subscribeCallEvents,
  getParticipants,
  updateCallStatus,
  getCallStatus,
  hasActiveRoom,
  updateOngoingCall,
  onPhoneInterruption,
  listAudioOutputs,
  canSelectAudioOutput,
  setNativeSpeakerphone,
  cancelCallNotification,
  consumeNativeCallAction,
  defaultVideoSpeaker,
  switchCamera,
  addCamera,
  removeCamera,
  setLowBandwidth,
  markCallHandled,
} from "../lib/chatCalls.js";
import { supabase } from "../../../supabaseClient.js";
import {
  startIncomingRingtone,
  startOutgoingRingback,
  stopRingtone,
} from "../../../lib/callRingtone.js";

const baaroLogo = "/brand/baaro-logo.png";

const NO_ANSWER_TIMEOUT_MS = 45000;
const ALONE_TIMEOUT_MS = 15000;
const REJOIN_TIMEOUT_MS = 12000;
const END_SCREEN_MS = 20000;
const QUICK_REPLIES = ["Je te rappelle.", "Je ne peux pas parler.", "Envoie-moi un message."];
const FINAL_STATUSES = ["rejected", "missed", "ended", "cancelled"];
const isAndroidApp = () => window.Capacitor?.getPlatform?.() === "android";

/** Piste réellement diffusée (une caméra coupée garde sa piste : image figée). */
const liveTrack = (t) =>
  t && (t.state === "playable" || t.state === "loading") ? t.persistentTrack || t.track : null;

const FALLBACK = {
  surface: "#12141F",
  surface2: "rgba(255,255,255,0.08)",
  border: "rgba(255,255,255,0.1)",
  borderGold: "rgba(217,174,82,0.2)",
  ivory: "#F5F3EF",
  muted: "rgba(245,243,239,0.55)",
  gold: "#D9AE52",
  bg: "#0B1220",
  teal: "#2DBFA6",
};

/** Sortie audio choisie par l'utilisateur (null = sortie par défaut du téléphone) */
let outputSinkId = null;

/** Associe un flux à un élément média seulement si les pistes ont changé */
function setStream(el, tracks) {
  if (!el || !tracks.length) return;
  const ids = tracks.map((t) => t.id).join(",");
  if (el.dataset.trackIds === ids) return;
  el.dataset.trackIds = ids;
  el.srcObject = new MediaStream(tracks);
  if (outputSinkId && !el.muted && typeof el.setSinkId === "function") {
    el.setSinkId(outputSinkId).catch(() => {});
  }
  const p = el.play();
  if (p && p.catch) p.catch(() => {});
}

export function ChatCallModal({
  mode = "outgoing",
  callType = "voice",
  callRecord,
  roomUrl,
  roomName,
  token,
  otherUser = {},
  onClose,
  onAccepted,
  onRejected,
}) {
  const C = { ...FALLBACK, ...(THEME_COLORS || {}) };
  const [status, setStatus] = useState(mode); // outgoing | incoming | active | ended
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(callType === "video");
  const [duration, setDuration] = useState(0);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [remoteVideo, setRemoteVideo] = useState(false);
  const [remoteMuted, setRemoteMuted] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [mirrored, setMirrored] = useState(true);
  const [compact, setCompact] = useState(false); // fenêtre picture-in-picture
  const [weakNetwork, setWeakNetwork] = useState(false);
  const [swapped, setSwapped] = useState(false); // ma vidéo en grand
  const [minimized, setMinimized] = useState(false); // appel réduit en bulle
  const [endReason, setEndReason] = useState(""); // « Appel refusé » / « Pas de réponse »
  const [inRoom] = useState(() => mode === "incoming" && hasActiveRoom());
  const [held, setHeld] = useState(false); // en pause : appel téléphonique
  const micOnRef = useRef(true);
  const weakRef = useRef(false);
  const camBusyRef = useRef(false);
  const videoSpeakerRef = useRef(false);
  // Ne quitter la salle que si CET écran l'a rejointe : refuser un appel
  // ne doit pas couper un salon vocal ou un débat en cours.
  const joinedRef = useRef(false);
  const aloneTimerRef = useRef(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const timerRef = useRef(null);
  const startedAtRef = useRef(null);
  const mountedRef = useRef(true);
  const unsubscribeRef = useRef(null);
  const endedRef = useRef(false);
  const wakeLockRef = useRef(null);
  const lifecycleRef = useRef(0);

  // Callbacks parent stockés en refs → dépendances d'effets stables
  const onCloseRef = useRef(onClose);
  const onAcceptedRef = useRef(onAccepted);
  const onRejectedRef = useRef(onRejected);
  useEffect(() => {
    onCloseRef.current = onClose;
    onAcceptedRef.current = onAccepted;
    onRejectedRef.current = onRejected;
  });

  useEffect(() => {
    window.__baaroInCall = true;
    window.__baaroCallId = callRecord?.id ? String(callRecord.id) : "";
    return () => { window.__baaroInCall = false; window.__baaroCallId = ""; };
  }, [callRecord?.id]);

  const cleanupMedia = useCallback(() => {
    clearInterval(timerRef.current);
    timerRef.current = null;
    clearTimeout(aloneTimerRef.current);
    const el = document.getElementById("baaro-call-remote-audio");
    if (el) {
      try { el.pause(); } catch {}
      el.srcObject = null;
      el.remove();
    }
    // Ne jamais arrêter directement les pistes détenues par Daily.
    // On détache seulement les lecteurs ; leaveCall() libère la session.
    [localVideoRef, remoteVideoRef].forEach((r) => {
      if (r.current) {
        try { r.current.pause(); } catch {}
        r.current.srcObject = null;
        delete r.current.dataset.trackIds;
      }
    });
    if (unsubscribeRef.current) {
      try {
        unsubscribeRef.current();
      } catch {}
      unsubscribeRef.current = null;
    }
  }, []);

  const stopAllSounds = useCallback(() => {
    stopRingtone();
    try {
      navigator.vibrate?.(0);
    } catch {}
  }, []);

  const attachTracks = useCallback(() => {
    try {
      Object.values(getParticipants() || {}).forEach((participant) => {
        const tracks = participant.tracks || {};
        const videoTrack = liveTrack(tracks.video);

        if (participant.local) {
          if (videoTrack && localVideoRef.current) {
            localVideoRef.current.muted = true;
            setStream(localVideoRef.current, [videoTrack]);
          }
          return;
        }

        setRemoteVideo(!!videoTrack);
        setRemoteMuted(["off", "blocked"].includes(tracks.audio?.state));
        // Image dans <video> (muet), son dans <audio> : un seul lecteur sonore.
        if (videoTrack && remoteVideoRef.current) {
          remoteVideoRef.current.muted = true;
          setStream(remoteVideoRef.current, [videoTrack]);
        }
        const audioTrack = liveTrack(tracks.audio);
        if (!audioTrack) return;
        let audio = document.getElementById("baaro-call-remote-audio");
        if (!audio) {
          audio = document.createElement("audio");
          audio.id = "baaro-call-remote-audio";
          audio.autoplay = true;
          audio.style.display = "none";
          document.body.appendChild(audio);
        }
        setStream(audio, [audioTrack]);
      });
    } catch (error) {
      console.error("Erreur d'attachement des pistes d'appel :", error);
    }
  }, []);

  // Dès qu'il y a de la vidéo : haut-parleur, sauf casque branché (une seule fois).
  const videoSpeaker = useCallback(() => {
    if (videoSpeakerRef.current) return;
    videoSpeakerRef.current = true;
    defaultVideoSpeaker()
      .then((on) => { if (mountedRef.current) setSpeakerOn(on); })
      .catch(() => {});
  }, []);
  const defaultSpeaker = useCallback(() => {
    if (callType === "video") videoSpeaker();
  }, [callType, videoSpeaker]);

  const acceptingRef = useRef(false);

  const endCall = useCallback(
    (finalStatus = "ended") => {
      if (endedRef.current) return;
      const wasIncoming = statusRef.current === "incoming";
      const wasOutgoing = statusRef.current === "outgoing";
      endedRef.current = true;
      markCallHandled(callRecord?.id);

      stopAllSounds();

      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }

      const dur = startedAtRef.current
        ? Math.floor((Date.now() - startedAtRef.current) / 1000)
        : 0;

      // Libérer immédiatement l'interface et les médias.
      cleanupMedia();
      // L'appelant a raccroché ou délai dépassé : la notification Android doit se taire.
      if (wasIncoming && callRecord?.id) consumeNativeCallAction(callRecord.id);

      statusRef.current = "ended";
      if (mountedRef.current) setStatus("ended");

      // Ne pas laisser le réseau bloquer le bouton raccrocher.
      Promise.resolve()
        .then(() => (joinedRef.current ? leaveCall() : null))
        .catch((e) => console.warn("Déconnexion Daily :", e));

      if (wasOutgoing) cancelCallNotification(callRecord?.daily_room_name || callRecord?.id);

      if (callRecord?.id) {
        Promise.resolve()
          .then(() => updateCallStatus(callRecord.id, {
            status: finalStatus,
            ended_at: new Date().toISOString(),
            duration_seconds: dur,
          }))
          .catch((e) => console.warn("Statut de l'appel :", e));
      }

      if (finalStatus === "missed" && wasIncoming) onRejectedRef.current?.();
      const reason = !wasOutgoing ? ""
        : finalStatus === "rejected" ? "Appel refusé"
        : finalStatus === "missed" ? "Pas de réponse" : "";
      if (reason && mountedRef.current && !window.__baaroCallMini) {
        setEndReason(reason);
        window.__baaroInCall = false; // un nouvel appel peut déjà arriver
        setTimeout(() => { if (mountedRef.current) onCloseRef.current?.(); }, END_SCREEN_MS);
        return;
      }
      onCloseRef.current?.();
    },
    [callRecord?.id, cleanupMedia, stopAllSounds]
  );

  // Retire la notification native d'appel entrant.
  const cancelNativeRinging = useCallback(() => {
    if (callRecord?.id) consumeNativeCallAction(callRecord.id);
  }, [callRecord?.id]);

  // ── Sonnerie + vibration selon le mode ────────────────────────────────────
  useEffect(() => {
    let vibrateTimer = null;
    let onVisibility = null;
    if (status === "incoming") {
      // App en arrière-plan sur Android : la notification native sonne déjà.
      const ring = () => {
        clearInterval(vibrateTimer);
        if (isAndroidApp() && document.hidden) {
          stopRingtone();
          return;
        }
        startIncomingRingtone();
        if (navigator.vibrate) {
          const buzz = () => navigator.vibrate([500, 300, 500]);
          buzz();
          vibrateTimer = setInterval(buzz, 2000);
        }
      };
      ring();
      onVisibility = ring;
      document.addEventListener("visibilitychange", onVisibility);
    } else if (status === "outgoing") {
      startOutgoingRingback();
    } else {
      stopRingtone();
    }
    return () => {
      if (onVisibility) document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(vibrateTimer);
      try {
        navigator.vibrate?.(0);
      } catch {}
      stopRingtone();
    };
  }, [status]);

  // ── Sans réponse : clôture automatique ────────────────────────────────────
  useEffect(() => {
    if (status !== "outgoing" && status !== "incoming") return;
    const t = setTimeout(() => {
      endCall("missed");
    }, NO_ANSWER_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [status, callRecord?.id, endCall, stopAllSounds]);

  // ── Écran allumé pendant l'appel ──────────────────────────────────────────
  useEffect(() => {
    if (status === "ended") return;
    let cancelled = false;
    (async () => {
      try {
        if (navigator.wakeLock?.request) {
          const lock = await navigator.wakeLock.request("screen");
          if (cancelled) {
            lock.release().catch(() => {});
          } else {
            wakeLockRef.current = lock;
          }
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [status === "ended"]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Connexion établie (une seule fois, quel que soit le déclencheur) ───────
  const connectedRef = useRef(false);
  const markConnected = useCallback(() => {
    if (connectedRef.current || !mountedRef.current || endedRef.current) return;
    connectedRef.current = true;
    stopAllSounds();
    statusRef.current = "active";
    setStatus("active");
    startedAtRef.current = Date.now();
    defaultSpeaker();
    if (mode === "incoming" && callRecord?.id) {
      updateCallStatus(callRecord.id, {
        status: "ongoing",
        started_at: new Date().toISOString(),
      }).catch(() => {});
    }
    onAcceptedRef.current?.();
  }, [mode, callRecord?.id, stopAllSounds, defaultSpeaker]);

  const callHandlers = () => {
    const hangup = () => endCall(connectedRef.current ? "ended" : "cancelled");
    return {
      onParticipantJoined: () => {
        clearTimeout(aloneTimerRef.current);
        if (mountedRef.current) setReconnecting(false);
        markConnected();
        attachTracks();
      },
      onParticipantUpdated: () => attachTracks(),
      onParticipantLeft: () => {
        clearTimeout(aloneTimerRef.current);
        if (mountedRef.current) setReconnecting(true);
        aloneTimerRef.current = setTimeout(() => endCall("ended"), REJOIN_TIMEOUT_MS);
        // Vrai raccrochage : le statut en base le confirme, on ferme tout de suite.
        [1000, 3500].forEach((delay) => setTimeout(async () => {
          if (endedRef.current || !callRecord?.id) return;
          const status = await getCallStatus(callRecord.id);
          if (FINAL_STATUSES.includes(status)) endCall("ended");
        }, delay));
      },
      onTrackStarted: () => attachTracks(),
      onTrackStopped: () => attachTracks(),
      onNetwork: (e) => { if (mountedRef.current) setReconnecting(e?.event === "interrupted"); },
      onQuality: (e) => {
        const state = e?.networkState || e?.threshold;
        const weak = !!state && !["good", "unknown"].includes(state);
        if (weak === weakRef.current) return;
        weakRef.current = weak;
        setLowBandwidth(weak);
        if (mountedRef.current) setWeakNetwork(weak);
      },
      onError: hangup,
      onLeft: hangup,
    };
  };

  // ── Synchroniser les changements d'état des appels entrants et sortants ──
  useEffect(() => {
    if (!["outgoing", "incoming"].includes(mode) || status !== mode || !callRecord?.id) return;
    const key = String(callRecord.id);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
    const column = isUuid ? "id" : "daily_room_name";
    const onStatus = (s) => {
      if (!mountedRef.current || endedRef.current) return;
      if (FINAL_STATUSES.includes(s)) endCall(s);
      // Décroché sur un autre appareil : fermer sans toucher à l'appel.
      else if (s === "ongoing" && mode === "incoming" && !acceptingRef.current) {
        endedRef.current = true;
        statusRef.current = "ended";
        markCallHandled(callRecord.id);
        stopAllSounds();
        cancelNativeRinging();
        onCloseRef.current?.();
      }
    };
    const channel = supabase
      .channel(`call-status-${key}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "calls", filter: `${column}=eq.${key}` },
        (payload) => onStatus(payload.new?.status)
      )
      .subscribe();
    // Secours si le realtime n'est pas activé sur la table
    const poll = setInterval(async () => {
      if (document.hidden) return;
      try {
        const { data } = await supabase.from("calls").select("status").eq(column, key).maybeSingle();
        if (data?.status) onStatus(data.status);
      } catch {}
    }, 6000);
    return () => {
      clearInterval(poll);
      try { supabase.removeChannel(channel); } catch {}
    };
  }, [mode, status, callRecord?.id, endCall, stopAllSounds, cancelNativeRinging]);

  // ── Appel sortant : rejoindre la room Daily (une seule fois) ──────────────
  useEffect(() => {
    if (mode !== "outgoing" || !roomUrl || !token) return;
    let cancelled = false;
    (async () => {
      try {
        joinedRef.current = true;
        await startCall({ roomUrl, roomName, token, video: callType === "video", direct: true });
        if (cancelled || !mountedRef.current || endedRef.current) {
          await leaveCall().catch(() => {});
          return;
        }
        unsubscribeRef.current = subscribeCallEvents(callHandlers());
        if (Object.values(getParticipants() || {}).some((p) => !p.local)) markConnected();
        setTimeout(attachTracks, 500);
      } catch (e) {
        console.error(e);
        stopAllSounds();
        if (!cancelled && mountedRef.current) {
          alert(userError(e, "Impossible de démarrer l'appel."));
          endCall("cancelled");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, roomUrl, roomName, token, callType, callRecord?.id, attachTracks, endCall, stopAllSounds, markConnected]);

  // L'interlocuteur active sa caméra pendant un appel vocal.
  useEffect(() => {
    if (status === "active" && remoteVideo) videoSpeaker();
  }, [status, remoteVideo, videoSpeaker]);

  // Les éléments <video> viennent d'apparaître : y brancher les pistes.
  useEffect(() => { attachTracks(); }, [camOn, remoteVideo, attachTracks]);

  // Appel actif : rattraper les pistes déjà présentes et surveiller les changements
  useEffect(() => {
    if (status !== "active" && !(status === "outgoing" && callType === "video")) return;
    attachTracks();
    const t = setInterval(attachTracks, 1500);
    return () => clearInterval(t);
  }, [status, callType, attachTracks]);

  // Timer durée
  useEffect(() => {
    if (status !== "active") return;
    timerRef.current = setInterval(() => {
      if (startedAtRef.current) {
        setDuration(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, [status]);

  // Montage / démontage. Le microtask évite que le cleanup simulé par
  // React StrictMode annule un appel lors de son remontage immédiat.
  useEffect(() => {
    mountedRef.current = true;
    const lifecycle = ++lifecycleRef.current;
    return () => {
      mountedRef.current = false;
      const wasEnded = endedRef.current;
      const previousStatus = statusRef.current;
      const finalStatus = previousStatus === "outgoing"
        ? "cancelled"
        : previousStatus === "active"
          ? "ended"
          : previousStatus === "incoming"
            ? "missed"
            : null;
      const callId = callRecord?.id;
      const durationSeconds = startedAtRef.current
        ? Math.floor((Date.now() - startedAtRef.current) / 1000)
        : 0;

      Promise.resolve().then(async () => {
        if (mountedRef.current || lifecycleRef.current !== lifecycle) return;
        stopAllSounds();
        clearInterval(timerRef.current);
        cleanupMedia();
        if (previousStatus === "incoming" && callId) consumeNativeCallAction(callId);
        if (!wasEnded && !endedRef.current && finalStatus && callId) {
          if (finalStatus === "cancelled") cancelCallNotification(callRecord?.daily_room_name || callId);
          endedRef.current = true;
          statusRef.current = "ended";
          Promise.resolve(updateCallStatus(callId, {
            status: finalStatus,
            ended_at: new Date().toISOString(),
            ...(finalStatus === "ended" ? { duration_seconds: durationSeconds } : {}),
          })).catch((e) => console.warn("Statut de l'appel après fermeture :", e));
        }
        if (joinedRef.current) await leaveCall().catch(() => {});
      });
    };
  }, [cleanupMedia, stopAllSounds, callRecord?.id]);

  // ── Appel entrant : décrocher ─────────────────────────────────────────────
  const acceptIncoming = async () => {
    if (!roomUrl || !token || acceptingRef.current || statusRef.current !== "incoming") return;
    acceptingRef.current = true;
    setAccepting(true);
    stopAllSounds();

    try {
      joinedRef.current = true;
      await joinCall({ roomUrl, roomName, token, video: callType === "video", direct: true });
    } catch (e) {
      console.error(e);
      alert(userError(e, "Impossible de répondre à l'appel."));
      endCall("missed");
      acceptingRef.current = false;
      if (mountedRef.current) setAccepting(false);
      return;
    }

    if (!mountedRef.current || endedRef.current) {
      await leaveCall().catch(() => {});
      acceptingRef.current = false;
      return;
    }
    connectedRef.current = true;
    statusRef.current = "active";
    setStatus("active");
    startedAtRef.current = Date.now();
    unsubscribeRef.current = subscribeCallEvents(callHandlers());
    // L'appelant est parti entre-temps : ne pas rester seul dans la salle.
    if (!Object.values(getParticipants() || {}).some((p) => !p.local)) {
      aloneTimerRef.current = setTimeout(() => endCall("ended"), ALONE_TIMEOUT_MS);
    }
    defaultSpeaker();
    setTimeout(attachTracks, 400);

    if (callRecord?.id) {
      updateCallStatus(callRecord.id, {
        status: "ongoing",
        started_at: new Date().toISOString(),
      })
        .then(async (row) => {
          if (row) return;
          const { data } = await supabase.from("calls").select("status").eq("id", callRecord.id).maybeSingle();
          if (FINAL_STATUSES.includes(data?.status)) endCall("ended");
        })
        .catch((e) => console.warn("updateCallStatus :", e));
    }
    onAcceptedRef.current?.();
  };

  const rejectIncoming = () => {
    if (endedRef.current) return;
    endedRef.current = true;
    statusRef.current = "ended";

    markCallHandled(callRecord?.id);
    stopAllSounds();
    cleanupMedia();
    cancelNativeRinging();
    if (joinedRef.current) leaveCall().catch(() => {});

    if (callRecord?.id) {
      updateCallStatus(callRecord.id, {
        status: "rejected",
        ended_at: new Date().toISOString(),
      }).catch((e) => console.warn("Refus de l'appel :", e));
    }

    onRejectedRef.current?.();
    onCloseRef.current?.();
  };

  // Rappeler ou écrire : la messagerie ouvre la discussion et s'en charge.
  const followUp = (action, text) => {
    const userId = otherUser.id || (mode === "incoming" ? callRecord?.caller_id : null);
    onCloseRef.current?.();
    if (!userId) return;
    window.__baaroFollowUp = { userId, person: otherUser, action, text, type: callType, at: Date.now() };
    window.dispatchEvent(new CustomEvent("baaro:open-tab", { detail: { tab: "messages" } }));
    window.dispatchEvent(new Event("baaro:call-followup"));
  };

  const replyAndReject = (text) => {
    if (endedRef.current) return;
    rejectIncoming();
    followUp("message", text);
  };

  // Applique le choix « Accepter / Refuser » fait sur l'écran d'appel Android.
  const nativeActionRef = useRef(null);
  nativeActionRef.current = async () => {
    if (mode !== "incoming" || !callRecord?.id || !roomUrl || !token) return;
    const action = await consumeNativeCallAction(callRecord.id);
    if (!mountedRef.current || endedRef.current || statusRef.current !== "incoming") return;
    if (action === "accept") acceptIncoming();
    else if (action === "reject") rejectIncoming();
  };
  useEffect(() => {
    const run = () => { if (!document.hidden) nativeActionRef.current?.(); };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("baaro:open-call", run); // retour depuis l'écran natif
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("baaro:open-call", run);
    };
  }, [callRecord?.id, roomUrl, token]);

  micOnRef.current = micOn;

  // Notification Android : nom dès la sonnerie, chrono au décrochage.
  useEffect(() => {
    if (status !== "outgoing" && status !== "active") return;
    const connected = status === "active";
    const send = () => updateOngoingCall({ name: otherUser.name, connected });
    send();
    // Le service d'appel démarre un peu après l'écran : on renvoie une fois.
    const t = setTimeout(send, 2500);
    if (connected) { try { navigator.vibrate?.(60); } catch {} }
    return () => clearTimeout(t);
  }, [status, otherUser.name]);

  // Appel téléphonique entrant : couper micro et son, puis reprendre.
  useEffect(() => {
    if (status !== "active") return;
    return onPhoneInterruption((active) => {
      setHeld(active);
      enableMic(active ? false : micOnRef.current)?.catch?.(() => {});
      const audio = document.getElementById("baaro-call-remote-audio");
      if (audio) {
        audio.muted = active;
        if (!active) audio.play()?.catch?.(() => {});
      }
    });
  }, [status]);

  const toggleMic = async () => {
    if (statusRef.current !== "active") return;
    try {
      await enableMic(!micOn);
      setMicOn((v) => !v);
    } catch (e) {
      console.warn("Micro :", e);
    }
  };

  const toggleCam = async () => {
    if (statusRef.current !== "active" || camBusyRef.current) return;
    camBusyRef.current = true;
    try {
      if (callType === "video") {
        await enableCamera(!camOn);
      } else if (camOn) {
        await removeCamera();
      } else {
        if (!(await addCamera())) return;
        setMirrored(true);
        videoSpeaker();
      }
      setCamOn(!camOn);
    } catch (e) {
      console.warn("Caméra :", e);
      if (!camOn) alert(e?.message || "Impossible d'activer la caméra.");
    } finally {
      camBusyRef.current = false;
    }
  };

  const flipCamera = async () => {
    if (statusRef.current !== "active" || !camOn) return;
    try {
      if (await switchCamera()) setMirrored((v) => !v);
    } catch (e) {
      console.warn("Changement de caméra :", e);
    }
  };

  useEffect(() => {
    const onResize = () => setCompact(window.innerWidth < 300);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const mini = minimized && !compact && status !== "incoming" && status !== "ended";
  const small = compact || mini;

  // Bouton Retour Android : réduire l'appel.
  useEffect(() => {
    const minimize = () => { if (statusRef.current !== "incoming") setMinimized(true); };
    window.addEventListener("baaro:call-minimize", minimize);
    return () => window.removeEventListener("baaro:call-minimize", minimize);
  }, []);
  useEffect(() => {
    window.__baaroCallMini = mini;
    return () => { window.__baaroCallMini = false; };
  }, [mini]);

  // Haut-parleur / écouteur : possible seulement si le navigateur expose setSinkId
  const toggleSpeaker = async () => {
    const next = !speakerOn;
    try {
      const nativeHandled = await setNativeSpeakerphone(next);
      if (nativeHandled) { setSpeakerOn(next); return; }
    } catch (error) { alert(error?.message || "Changement de sortie audio impossible."); return; }
    const outputs = canSelectAudioOutput() ? await listAudioOutputs() : [];
    const isEarpiece = (d) => /earpiece|receiver|handset|écouteur|ecouteur/i.test(d.label);
    const isSpeaker = (d) => /speaker|haut-parleur|loud/i.test(d.label);
    const target = next
      ? outputs.find(isSpeaker) || outputs.find((d) => !isEarpiece(d))
      : outputs.find(isEarpiece);

    if (!target) {
      alert(
        "Ce navigateur ne permet pas de changer la sortie audio. " +
          "Utilise les boutons de volume ou un casque."
      );
      return;
    }

    const elements = [
      remoteVideoRef.current,
      document.getElementById("baaro-call-remote-audio"),
    ].filter((el) => el && typeof el.setSinkId === "function");
    try {
      await Promise.all(elements.map((el) => el.setSinkId(target.deviceId)));
      outputSinkId = target.deviceId;
      setSpeakerOn(next);
    } catch (e) {
      alert("Changement de sortie audio impossible.");
    }
  };

  const formatTime = (s) => {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  };

  const statusLabel =
    status === "outgoing"
      ? "Appel en cours…"
      : status === "incoming"
        ? callType === "video"
          ? "Appel vidéo entrant"
          : "Appel vocal entrant"
        : status === "active"
          ? held
            ? "En pause · appel téléphonique"
            : reconnecting
            ? "Reconnexion…"
            : weakNetwork
              ? `${formatTime(duration)} · réseau faible`
              : remoteMuted
              ? `${formatTime(duration)} · micro coupé`
              : formatTime(duration)
          : endReason || "Terminé";

  const isRinging = status === "incoming" || status === "outgoing";
  const hasVideo = callType === "video" || camOn || remoteVideo;
  const videoActive = hasVideo && status === "active";
  const localLarge = swapped && remoteVideo && camOn;
  const fullVideo = "absolute inset-0 w-full h-full object-cover";
  const smallVideo = "absolute bottom-28 right-4 w-28 h-40 rounded-2xl object-cover border-2 z-20 shadow-xl";
  const ringColor = status === "incoming" ? "var(--baaro-success)" : C.gold;

  return (
    <div
      className={
        mini
          ? "fixed right-3 z-[100] w-28 h-40 flex flex-col rounded-2xl overflow-hidden shadow-2xl border"
          : `fixed inset-0 ${endReason ? "z-[99]" : "z-[100]"} flex flex-col`
      }
      style={{
        background:
          "radial-gradient(ellipse at 50% 20%, #1a2338 0%, #0B1220 55%, #070b14 100%)",
        ...(mini ? { top: "calc(env(safe-area-inset-top) + 72px)", borderColor: C.gold } : null),
      }}
    >
      {mini && (
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="absolute inset-0 z-30 flex items-end justify-center pb-1"
          aria-label="Revenir à l'appel"
        >
          {videoActive && remoteVideo && (
            <span className="px-2 rounded-full text-[11px] tabular-nums" style={{ background: "rgba(0,0,0,0.6)", color: C.ivory }}>
              {formatTime(duration)}
            </span>
          )}
        </button>
      )}
      {!small && status !== "incoming" && status !== "ended" && (
        <button
          type="button"
          onClick={() => setMinimized(true)}
          className="absolute left-3 z-30 p-2 rounded-full"
          style={{ top: "calc(env(safe-area-inset-top) + 8px)", color: C.ivory, background: "rgba(0,0,0,0.35)" }}
          aria-label="Réduire l'appel"
        >
          <ChevronDown size={22} />
        </button>
      )}
      {/* Zone principale */}
      <div className={`flex-1 flex flex-col items-center justify-center relative ${small ? "p-1" : "px-6 pt-12 pb-8"}`}>
        {videoActive && (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            onClick={localLarge ? () => setSwapped(false) : undefined}
            className={localLarge ? smallVideo : fullVideo}
            style={{ opacity: remoteVideo && !(localLarge && small) ? 1 : 0, borderColor: C.gold }}
          />
        )}

        {videoActive && remoteVideo && (
          <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/70 pointer-events-none" />
        )}

        <div
          className={`relative z-10 flex flex-col items-center text-center transition-opacity ${
            videoActive && remoteVideo ? "opacity-0 pointer-events-none" : "opacity-100"
          }`}
        >
          {isRinging && !small && (
            <>
              <div
                className="absolute w-40 h-40 rounded-full animate-ping"
                style={{
                  background: "rgba(217,174,82,0.12)",
                  animationDuration: "1.8s",
                }}
              />
              <div
                className="absolute w-52 h-52 rounded-full animate-ping"
                style={{
                  background: "rgba(217,174,82,0.07)",
                  animationDuration: "2.2s",
                  animationDelay: "0.3s",
                }}
              />
            </>
          )}

          {/* Avatar */}
          <div
            className={`relative ${small ? "w-14 h-14" : "w-28 h-28"} rounded-full overflow-hidden shadow-2xl ${
              isRinging ? "animate-pulse" : ""
            }`}
            style={{
              boxShadow: `0 0 0 4px ${ringColor}, 0 20px 40px rgba(0,0,0,0.4)`,
              background: "rgba(255,255,255,0.08)",
            }}
          >
            <img
              src={otherUser.avatar || baaroLogo}
              alt=""
              className="w-full h-full object-cover"
              onError={(e) => {
                if (e.target.src.endsWith(baaroLogo)) return;
                e.target.src = baaroLogo;
              }}
            />
          </div>

          <h2
            className={small ? "hidden" : "mt-6 text-2xl font-bold tracking-tight"}
            style={{ color: C.ivory }}
          >
            {otherUser.name || "Membre"}
          </h2>

          <p
            className={`font-medium ${small ? "mt-2 text-[11px]" : "mt-2 text-sm"} ${isRinging ? "animate-pulse" : ""}`}
            style={{
              color:
                status === "incoming"
                  ? "var(--baaro-success)"
                  : status === "outgoing"
                    ? C.gold
                    : C.muted,
            }}
          >
            {statusLabel}
          </p>

          {status === "outgoing" && !small && (
            <p className="mt-1 text-xs" style={{ color: C.muted }}>
              Sonnerie chez le correspondant…
            </p>
          )}
          {status === "incoming" && (
            <p className="mt-1 text-xs" style={{ color: C.muted }}>
              {callType === "video" ? "Vidéo" : "Vocal"} · BAARO sécurisé
            </p>
          )}
        </div>

        {/* Mini vidéo locale : pendant la sonnerie sortante et en appel actif */}
        {hasVideo && (status === "active" || status === "outgoing") && camOn && !(small && !localLarge) && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            onClick={localLarge ? undefined : () => setSwapped(true)}
            className={localLarge ? fullVideo : smallVideo}
            style={{ borderColor: C.gold, transform: mirrored ? "scaleX(-1)" : "none" }}
          />
        )}
      </div>

      {/* Barre de contrôles */}
      <div
        className={`relative z-20 px-3 pb-10 pt-4 ${small ? "hidden" : ""}`}
        style={{
          paddingBottom: "calc(2.5rem + env(safe-area-inset-bottom))",
          background: videoActive
            ? "linear-gradient(transparent, rgba(0,0,0,0.75))"
            : "transparent",
        }}
      >
        {videoActive && (
          <p
            className="text-center text-sm font-semibold mb-4 tabular-nums"
            style={{ color: C.ivory }}
          >
            {statusLabel}
          </p>
        )}

        {status === "incoming" && (
          <div className="flex flex-col items-center gap-2 mb-6">
            {inRoom && (
              <p className="text-xs text-center" style={{ color: C.gold }}>
                Répondre vous fera quitter le salon en cours.
              </p>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              {QUICK_REPLIES.map((text) => (
                <button
                  key={text}
                  type="button"
                  disabled={accepting}
                  onClick={() => replyAndReject(text)}
                  className="px-3 py-2 rounded-full text-xs border active:scale-95 transition"
                  style={{ borderColor: "rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.08)", color: C.ivory }}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-center gap-3">
          {endReason ? (
            <>
              {[
                ["Fermer", () => onCloseRef.current?.(), "rgba(255,255,255,0.12)"],
                ["Message", () => followUp("message"), "rgba(255,255,255,0.12)"],
                ["Rappeler", () => followUp("call"), "var(--baaro-success)"],
              ].map(([label, onClick, background]) => (
                <button
                  key={label}
                  type="button"
                  onClick={onClick}
                  className="px-5 h-12 rounded-full text-sm font-semibold active:scale-95 transition"
                  style={{ background, color: "#fff" }}
                >
                  {label}
                </button>
              ))}
            </>
          ) : status === "incoming" ? (
            <>
              <button
                type="button"
                onClick={rejectIncoming}
                className="w-16 h-16 rounded-full flex items-center justify-center shadow-lg active:scale-95 transition"
                style={{ background: "var(--baaro-danger)", color: "#fff" }}
                aria-label="Refuser"
              >
                <PhoneOff size={28} />
              </button>
              <button
                type="button"
                onClick={acceptIncoming}
                disabled={accepting}
                className={`w-16 h-16 rounded-full flex items-center justify-center shadow-lg active:scale-95 transition ${accepting ? "opacity-60" : "animate-pulse"}`}
                style={{ background: "var(--baaro-success)", color: "#fff" }}
                aria-label={accepting ? "Connexion à l’appel" : "Décrocher"}
                title={accepting ? "Connexion…" : "Décrocher"}
              >
                {accepting ? (
                  <span className="text-[11px] font-bold leading-tight text-center">Connexion…</span>
                ) : callType === "video" ? <Video size={28} /> : <Phone size={28} />}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={status !== "active" || held}
                onClick={toggleMic}
                className="w-14 h-14 rounded-full flex items-center justify-center border active:scale-95 transition"
                style={{
                  background: micOn ? "rgba(255,255,255,0.12)" : "rgba(239,68,68,0.35)",
                  borderColor: "rgba(255,255,255,0.15)",
                  color: micOn ? C.ivory : "var(--baaro-danger)",
                }}
                aria-label={micOn ? "Couper le micro" : "Activer le micro"}
              >
                {micOn ? <Mic size={22} /> : <MicOff size={22} />}
              </button>

              <button
                type="button"
                disabled={status === "ended"}
                onClick={toggleSpeaker}
                className="w-14 h-14 rounded-full flex items-center justify-center border active:scale-95 transition"
                style={{
                  background: speakerOn ? "rgba(217,174,82,0.25)" : "rgba(255,255,255,0.12)",
                  borderColor: "rgba(255,255,255,0.15)",
                  color: speakerOn ? C.gold : C.ivory,
                }}
                aria-label={speakerOn ? "Passer sur l'écouteur" : "Activer le haut-parleur"}
              >
                {speakerOn ? <Volume2 size={22} /> : <VolumeX size={22} />}
              </button>

              {hasVideo && camOn && (
                <button
                  type="button"
                  disabled={status !== "active"}
                  onClick={flipCamera}
                  className="w-14 h-14 rounded-full flex items-center justify-center border active:scale-95 transition disabled:opacity-40"
                  style={{ background: "rgba(255,255,255,0.12)", borderColor: "rgba(255,255,255,0.15)", color: C.ivory }}
                  aria-label="Changer de caméra"
                >
                  <SwitchCamera size={22} />
                </button>
              )}

                <button
                  type="button"
                  disabled={status !== "active"}
                  onClick={toggleCam}
                  className="w-14 h-14 rounded-full flex items-center justify-center border active:scale-95 transition"
                  style={{
                    background: camOn || callType === "voice" ? "rgba(255,255,255,0.12)" : "rgba(239,68,68,0.35)",
                    borderColor: "rgba(255,255,255,0.15)",
                    color: camOn || callType === "voice" ? C.ivory : "var(--baaro-danger)",
                  }}
                  aria-label={camOn ? "Couper la caméra" : "Activer la caméra"}
                >
                  {camOn ? <Video size={22} /> : <VideoOff size={22} />}
                </button>

              <button
                type="button"
                onClick={() => endCall(status === "outgoing" ? "cancelled" : "ended")}
                className="w-16 h-16 rounded-full flex items-center justify-center shadow-lg active:scale-95 transition"
                style={{ background: "var(--baaro-danger)", color: "#fff" }}
                aria-label="Raccrocher"
              >
                <PhoneOff size={28} />
              </button>
            </>
          )}
        </div>

        {status !== "incoming" && !endReason && (
          <button
            type="button"
            onClick={() => endCall(status === "outgoing" ? "cancelled" : "ended")}
            className="absolute top-0 right-4 p-2 rounded-full opacity-50 hover:opacity-100 transition"
            style={{ color: C.muted }}
            aria-label="Fermer"
          >
            <X size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
