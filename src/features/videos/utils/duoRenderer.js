import { EXPORT_TYPES } from "./videoRenderer.js";
import { createRecorderWithFallback, getSupportedRecorderTypes } from "./mediaRecorderFallback.js";

// Un élément vidéo ne peut être branché qu'une fois : on garde le branchement
// pour pouvoir réessayer après un échec.
let sharedAudio = null;
const sources = new WeakMap();

export async function startDuoRecording({
  sourceVideo,
  cameraVideo,
  cameraStream,
  sourceMuted = false,
  onRecorded,
  onError,
}) {
  let recorder;
  let audioContext;
  let raf = 0;
  let cancelled = false;
  let finished = false;

  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;

  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.captureStream) {
    throw new Error("Le montage Duo n'est pas disponible sur cet appareil.");
  }

  if (!sourceVideo || !sourceVideo.src || !cameraStream?.getVideoTracks().length) {
    throw new Error("La vidéo source ou la caméra est indisponible.");
  }

  const drawCover = (video, x, y, width, height, mirror = false) => {
    // La caméra peut arriver en vidéo brute ou en canvas déjà filtré.
    const vw = video.videoWidth || video.width;
    const vh = video.videoHeight || video.height;
    if (!vw || !vh) return;

    const scale = Math.max(width / vw, height / vh);
    const sw = width / scale;
    const sh = height / scale;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;

    ctx.save();
    if (mirror) {
      ctx.translate(x + width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, sx, sy, sw, sh, 0, y, width, height);
    } else {
      ctx.drawImage(video, sx, sy, sw, sh, x, y, width, height);
    }
    ctx.restore();
  };

  const draw = () => {
    if (cancelled || finished) return;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 1080, 1920);

    drawCover(sourceVideo, 0, 0, 540, 1920);
    drawCover(cameraVideo, 540, 0, 540, 1920, false);

    ctx.fillStyle = "#fff";
    ctx.fillRect(537, 0, 6, 1920);

    raf = requestAnimationFrame(draw);
  };

  let canvasStream;
  let outputStream;
  let audioSource;
  let microphoneSource;
  let sourceGain;
  let microphoneGain;
  let destination;

  let onSourceEnd = null;
  let onHidden = null;

  const cleanup = async () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    sourceVideo.pause();
    if (onSourceEnd) sourceVideo.removeEventListener("ended", onSourceEnd);
    if (onHidden) document.removeEventListener("visibilitychange", onHidden);
    try {
      audioSource?.disconnect();
      microphoneSource?.disconnect();
      sourceGain?.disconnect();
      microphoneGain?.disconnect();
      destination?.disconnect?.();
    } catch {}
    canvasStream?.getTracks().forEach((track) => track.stop());
    outputStream?.getTracks().forEach((track) => track.stop());
  };

  try {
    if (sourceVideo.readyState < 2) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("La vidéo source ne se charge pas.")),
          15000,
        );
        sourceVideo.addEventListener("loadeddata", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        sourceVideo.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("Impossible de charger la vidéo source."));
        }, { once: true });
      });
    }

    if (!sourceVideo.videoWidth || !(cameraVideo.videoWidth || cameraVideo.width)) {
      throw new Error("La caméra ou la vidéo source n'est pas prête.");
    }

    draw();
    // Laisse le premier dessin être effectué avant le contrôle CORS.
    await new Promise((resolve) => requestAnimationFrame(resolve));

    // Détecte les restrictions CORS avant de lancer l'enregistrement.
    try {
      ctx.getImageData(10, 10, 1, 1);
    } catch {
      throw new Error(
        "La vidéo source bloque le montage Duo. Les autorisations CORS du stockage vidéo doivent être activées.",
      );
    }

    canvasStream = canvas.captureStream(30);
    outputStream = new MediaStream(canvasStream.getVideoTracks());

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error("Le mélange audio n'est pas pris en charge.");
    }

    if (!sharedAudio || sharedAudio.state === "closed") sharedAudio = new AudioContextClass();
    audioContext = sharedAudio;
    await audioContext.resume();

    const audioTracks = cameraStream.getAudioTracks();
    if (!audioTracks.length) {
      throw new Error("Le microphone n'est pas disponible.");
    }

    audioSource = sources.get(sourceVideo);
    if (!audioSource) {
      audioSource = audioContext.createMediaElementSource(sourceVideo);
      sources.set(sourceVideo, audioSource);
    }
    microphoneSource = audioContext.createMediaStreamSource(
      new MediaStream(audioTracks),
    );
    destination = audioContext.createMediaStreamDestination();

    sourceGain = audioContext.createGain();
    microphoneGain = audioContext.createGain();
    sourceGain.gain.value = sourceMuted ? 0 : 0.8;
    microphoneGain.gain.value = 1;

    audioSource.connect(sourceGain);
    microphoneSource.connect(microphoneGain);
    sourceGain.connect(destination);
    // On entend la source en filmant, pour réagir en rythme.
    sourceGain.connect(audioContext.destination);
    microphoneGain.connect(destination);

    destination.stream.getAudioTracks().forEach((track) => {
      outputStream.addTrack(track);
    });

    sourceVideo.muted = false;
    sourceVideo.loop = false;
    sourceVideo.currentTime = 0;
    await sourceVideo.play();

    const types = getSupportedRecorderTypes(window.MediaRecorder, EXPORT_TYPES);
    // MP4 d'abord ; si aucun type n'est annoncé, laisser le navigateur choisir.
    const recorderOptions = { videoBitsPerSecond: 3500000 };
    const picked = types.length
      ? createRecorderWithFallback(
          outputStream,
          window.MediaRecorder,
          types,
          recorderOptions,
        )
      : {
          recorder: new window.MediaRecorder(outputStream, recorderOptions),
          mimeType: "",
        };
    recorder = picked.recorder;
    const mimeType = picked.mimeType;

    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };

    recorder.onerror = () => {
      if (!cancelled) onError?.("Erreur pendant l'enregistrement Duo.");
    };

    recorder.onstop = async () => {
      finished = true;
      if (!cancelled) {
        const type = (recorder.mimeType || mimeType || "video/webm").split(";")[0];
        const blob = new Blob(chunks, { type });

        if (blob.size) {
          const ext = type.includes("mp4") ? "mp4" : "webm";
          const file = new File([blob], `baaro-duo-${Date.now()}.${ext}`, {
            type,
            lastModified: Date.now(),
          });
          file._duo = true;
          onRecorded?.(file);
        } else {
          onError?.("Aucun fichier Duo n'a été créé.");
        }
      }
      await cleanup();
    };

    recorder.start(1000);

    // Fin de la source, ou appli mise de côté : on garde ce qui est filmé.
    const stopNow = () => {
      if (recorder.state === "recording") recorder.stop();
    };
    onSourceEnd = stopNow;
    onHidden = () => {
      if (document.hidden) stopNow();
    };
    sourceVideo.addEventListener("ended", onSourceEnd);
    document.addEventListener("visibilitychange", onHidden);

    return {
      stop() {
        if (recorder?.state === "recording") recorder.stop();
      },
      cancel() {
        cancelled = true;
        if (recorder?.state === "recording") recorder.stop();
        else cleanup();
      },
    };
  } catch (error) {
    cancelled = true;
    await cleanup();
    throw error;
  }
}
