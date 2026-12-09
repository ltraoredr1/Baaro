import { pickRecorderMime } from "./videoRenderer.js";

export async function startDuoRecording({
  sourceVideo,
  cameraVideo,
  cameraStream,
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
    const vw = video.videoWidth;
    const vh = video.videoHeight;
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
  let destination;

  const cleanup = async () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    sourceVideo.pause();
    try {
      audioSource?.disconnect();
      microphoneSource?.disconnect();
      destination?.disconnect?.();
    } catch {}
    canvasStream?.getTracks().forEach((track) => track.stop());
    outputStream?.getTracks().forEach((track) => track.stop());
    if (audioContext && audioContext.state !== "closed") {
      await audioContext.close().catch(() => {});
    }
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

    if (!sourceVideo.videoWidth || !cameraVideo.videoWidth) {
      throw new Error("La caméra ou la vidéo source n'est pas prête.");
    }

    draw();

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

    audioContext = new AudioContextClass();
    await audioContext.resume();

    const audioTracks = cameraStream.getAudioTracks();
    if (!audioTracks.length) {
      throw new Error("Le microphone n'est pas disponible.");
    }

    audioSource = audioContext.createMediaElementSource(sourceVideo);
    microphoneSource = audioContext.createMediaStreamSource(
      new MediaStream(audioTracks),
    );
    destination = audioContext.createMediaStreamDestination();

    const sourceGain = audioContext.createGain();
    const microphoneGain = audioContext.createGain();
    sourceGain.gain.value = 0.8;
    microphoneGain.gain.value = 1;

    audioSource.connect(sourceGain);
    microphoneSource.connect(microphoneGain);
    sourceGain.connect(destination);
    microphoneGain.connect(destination);

    destination.stream.getAudioTracks().forEach((track) => {
      outputStream.addTrack(track);
    });

    sourceVideo.muted = false;
    sourceVideo.loop = true;
    sourceVideo.currentTime = 0;
    await sourceVideo.play();

    const mimeType = pickRecorderMime();
    recorder = new MediaRecorder(
      outputStream,
      mimeType ? { mimeType, videoBitsPerSecond: 3500000 } : undefined,
    );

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
          onRecorded?.(
            new File([blob], `baaro-duo-${Date.now()}.${ext}`, {
              type,
              lastModified: Date.now(),
            }),
          );
        } else {
          onError?.("Aucun fichier Duo n'a été créé.");
        }
      }
      await cleanup();
    };

    recorder.start(1000);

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
