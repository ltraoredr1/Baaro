import { useCallback, useEffect, useRef, useState } from "react";
import { createFilteredCameraStream } from "../utils/filterRender.js";
import { pickRecorderMime } from "../utils/videoRenderer.js";
import { startDuoRecording } from "../utils/duoRenderer.js";

// Créateur caméra : aucun plafond de durée imposé par BAARO.
// onOpen : appelé à l'ouverture (ex. afficher la fenêtre de publication).
// onRecorded(file) : appelé avec le fichier vidéo une fois l'enregistrement terminé.
export function useCamera({ onOpen, onRecorded, filter = null, collab = null } = {}) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState("user");
  const [cameraRecording, setCameraRecording] = useState(false);
  const [cameraSeconds, setCameraSeconds] = useState(0);
  const [cameraError, setCameraError] = useState("");
  const [cameraFiltered, setCameraFiltered] = useState(false);
  const cameraVideoRef = useRef(null);
  const duoVideoRef = useRef(null);
  const duoRecorderRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const cameraChunksRef = useRef([]);
  const cameraTimerRef = useRef(null);
  const filteredRef = useRef(null);
  const cameraRequestRef = useRef(0);
  const suppressRecordingRef = useRef(false);
  const startingRef = useRef(false);

  // Filtre courant, relu à chaque image du rendu pendant l'enregistrement.
  const specRef = useRef(null);
  specRef.current = filter?.spec || null;
  const fxRef = useRef(null);
  fxRef.current = filter?.face?.active ? filter.face.resolved : null;

  // Toujours appeler la dernière version du callback, même depuis recorder.onstop.
  const onRecordedRef = useRef(onRecorded);
  useEffect(() => {
    onRecordedRef.current = onRecorded;
  }, [onRecorded]);

  const stopCameraStream = useCallback(() => {
    cameraRequestRef.current += 1;
    suppressRecordingRef.current = true;
    duoRecorderRef.current?.cancel?.();
    duoRecorderRef.current = null;
    if (cameraTimerRef.current) {
      clearInterval(cameraTimerRef.current);
      cameraTimerRef.current = null;
    }
    if (mediaRecorderRef.current?.state === "recording") {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    mediaRecorderRef.current = null;
    filteredRef.current?.stop();
    filteredRef.current = null;
    setCameraFiltered(false);
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    if (cameraVideoRef.current) cameraVideoRef.current.srcObject = null;
    setCameraRecording(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "La caméra n'est pas disponible dans ce navigateur. Vérifie HTTPS et les permissions.",
      );
      return;
    }

    stopCameraStream();
    const requestId = cameraRequestRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: cameraFacing,
          width: { ideal: 1080 },
          height: { ideal: 1920 },
        },
        audio: true,
      });
      // La permission peut être accordée après fermeture/changement de caméra.
      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStreamRef.current = stream;
      if (cameraVideoRef.current) {
        cameraVideoRef.current.srcObject = stream;
        await cameraVideoRef.current.play().catch(() => {});
      }
      setCameraSeconds(0);
    } catch (error) {
      console.error("BAARO camera:", error);
      setCameraError(
        error?.name === "NotAllowedError"
          ? "Autorise la caméra et le micro dans le navigateur puis réessaie."
          : "Impossible d'ouvrir la caméra. Vérifie les permissions de l'appareil.",
      );
    }
  }, [cameraFacing, stopCameraStream]);

  // L'effet ci-dessous démarre la caméra dès que cameraOpen passe à true.
  const openCamera = () => {
    onOpen?.();
    setCameraOpen(true);
  };

  const closeCamera = () => {
    setCameraOpen(false);
    stopCameraStream();
    setCameraError("");
    setCameraSeconds(0);
  };

  const toggleCameraFacing = async () => {
    if (cameraRecording) return;
    setCameraFacing((value) => (value === "user" ? "environment" : "user"));
  };

  useEffect(() => {
    if (!cameraOpen || cameraRecording) return;
    startCamera();
    return () => stopCameraStream();
  }, [cameraOpen, cameraFacing, startCamera, stopCameraStream]);

  useEffect(() => {
    return () => stopCameraStream();
  }, [stopCameraStream]);

  const startCameraRecording = async () => {
    // Double appui : un seul enregistrement à la fois.
    if (
      startingRef.current ||
      duoRecorderRef.current ||
      mediaRecorderRef.current?.state === "recording"
    ) return;
    if (collab?.mode === "duo") {
      const stream = cameraStreamRef.current;
      const sourceVideo = duoVideoRef.current;

      if (!stream || !sourceVideo) {
        setCameraError("La caméra ou la vidéo source est indisponible.");
        return;
      }

      try {
        startingRef.current = true;
        const requestId = cameraRequestRef.current;
        setCameraError("");
        suppressRecordingRef.current = false;

        // Filtre actif : appliqué à ta moitié seulement, la source reste intacte.
        let cameraImage = cameraVideoRef.current;
        if ((specRef.current || fxRef.current) && cameraImage?.videoWidth) {
          filteredRef.current = createFilteredCameraStream(
            cameraImage,
            stream,
            () => specRef.current,
            () => fxRef.current,
          );
          cameraImage = filteredRef.current.canvas;
          setCameraFiltered(true);
        }

        const controller = await startDuoRecording({
          sourceVideo,
          cameraVideo: cameraImage,
          cameraStream: stream,
          sourceMuted: !!collab.sourceMuted,
          onRecorded: (file) => {
            duoRecorderRef.current = null;
            if (suppressRecordingRef.current) return;
            // Pas de second filtre à la publication : il toucherait aussi la source.
            file._filterBaked = true;
            onRecordedRef.current?.(file);
            setCameraOpen(false);
            setCameraRecording(false);
            setCameraSeconds(0);
            stopCameraStream();
          },
          onError: (message) => setCameraError(message),
        });

        // Caméra fermée pendant la préparation : on jette l'enregistrement.
        if (requestId !== cameraRequestRef.current) {
          controller.cancel();
          return;
        }
        duoRecorderRef.current = controller;
        setCameraRecording(true);
        setCameraSeconds(0);
        cameraTimerRef.current = setInterval(
          () => setCameraSeconds((value) => value + 1),
          1000,
        );
      } catch (error) {
        console.error("BAARO Duo:", error);
        filteredRef.current?.stop();
        filteredRef.current = null;
        setCameraFiltered(false);
        setCameraError(error?.message || "Impossible de démarrer le Duo.");
      } finally {
        startingRef.current = false;
      }
      return;
    }

    const stream = cameraStreamRef.current;
    if (!stream) {
      setCameraError("La caméra n'est pas ouverte.");
      return;
    }
    const mimeType = pickRecorderMime();
    if (!window.MediaRecorder) {
      setCameraError(
        "L'enregistrement vidéo n'est pas supporté par ce navigateur.",
      );
      return;
    }

    cameraChunksRef.current = [];
    suppressRecordingRef.current = false;
    let recorder;
    let recordStream = stream;
    let baked = false;
    try {
      // Filtre actif : on enregistre le rendu filtré (canvas) et non le flux brut.
      if ((specRef.current || fxRef.current) && cameraVideoRef.current) {
        filteredRef.current = createFilteredCameraStream(
          cameraVideoRef.current,
          stream,
          () => specRef.current,
          () => fxRef.current,
        );
        recordStream = filteredRef.current.stream;
        baked = true;
        setCameraFiltered(true);
      }
      recorder = new MediaRecorder(
        recordStream,
        mimeType ? { mimeType } : undefined,
      );
    } catch (error) {
      console.error(error);
      filteredRef.current?.stop();
      filteredRef.current = null;
      setCameraFiltered(false);
      setCameraError("Impossible de démarrer l'enregistrement.");
      return;
    }

    mediaRecorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data?.size) cameraChunksRef.current.push(event.data);
    };
    recorder.onerror = (event) => {
      console.error("BAARO recorder:", event.error);
      if (cameraTimerRef.current) {
        clearInterval(cameraTimerRef.current);
        cameraTimerRef.current = null;
      }
      setCameraError("Une erreur est survenue pendant l'enregistrement.");
      setCameraRecording(false);
    };
    recorder.onstop = () => {
      if (suppressRecordingRef.current) return;
      const type = (recorder.mimeType || mimeType || "video/webm").split(
        ";",
      )[0];
      const blob = new Blob(cameraChunksRef.current, { type });
      if (!blob.size) {
        setCameraError("Aucune vidéo n'a été enregistrée.");
        return;
      }
      const ext = type.includes("mp4") ? "mp4" : "webm";
      const file = new File([blob], `baaro-camera-${Date.now()}.${ext}`, {
        type,
        lastModified: Date.now(),
      });
      // Le filtre est déjà incrusté : l'aperçu ne doit pas le réappliquer.
      if (baked) file._filterBaked = true;
      onRecordedRef.current?.(file);
      setCameraOpen(false);
      setCameraSeconds(0);
      stopCameraStream();
    };

    try {
      recorder.start(1000);
    } catch (error) {
      console.error(error);
      mediaRecorderRef.current = null;
      filteredRef.current?.stop();
      filteredRef.current = null;
      setCameraFiltered(false);
      setCameraError("Impossible de démarrer l'enregistrement.");
      return;
    }
    setCameraRecording(true);
    setCameraSeconds(0);
    cameraTimerRef.current = setInterval(() => {
      setCameraSeconds((value) => value + 1);
    }, 1000);
  };

  const stopCameraRecording = () => {
    if (duoRecorderRef.current) {
      duoRecorderRef.current.stop();
      if (cameraTimerRef.current) {
        clearInterval(cameraTimerRef.current);
        cameraTimerRef.current = null;
      }
      setCameraRecording(false);
      return;
    }

    if (mediaRecorderRef.current?.state === "recording") {
      suppressRecordingRef.current = false;
      mediaRecorderRef.current.stop();
    }
    if (cameraTimerRef.current) {
      clearInterval(cameraTimerRef.current);
      cameraTimerRef.current = null;
    }
    setCameraRecording(false);
  };

  return {
    cameraOpen,
    cameraFacing,
    cameraRecording,
    cameraSeconds,
    cameraError,
    cameraFiltered,
    cameraVideoRef,
    duoVideoRef,
    collab,
    openCamera,
    closeCamera,
    toggleCameraFacing,
    startCamera,
    startCameraRecording,
    stopCameraRecording,
  };
}
