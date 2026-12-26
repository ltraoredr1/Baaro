
import { userError } from "./userError.js";
import { Capacitor } from "@capacitor/core";
import { NearbyChat } from "../../native-plugins/nearby/src/index.ts";

const SERVICE_NAME = "com.baaro.app.nearby";
const MESSAGE_PROTOCOL_VERSION = 1;
const MAX_MESSAGE_BYTES = 32 * 1024;

let isInitialized = false;
let isStarting = false;
let isStopping = false;

const connectedEndpoints = new Set();
const sendQueues = new Map();

function getPlugin() {
  return NearbyChat;
}

function getPluginName() {
  return "NearbyChat";
}

function isNativePluginRegistered() {
  try {
    return Capacitor.isPluginAvailable(getPluginName());
  } catch {
    return false;
  }
}

function getErrorMessage(error) {
  if (error instanceof Error) return userError(error);
  if (typeof error === "string") return error;
  return "Une erreur inattendue est survenue avec Nearby.";
}

function normalizePermission(value) {
  if (typeof value === "string") {
    const normalized = value.toLowerCase();

    if (
      [
        "granted",
        "denied",
        "prompt",
        "prompt-with-rationale",
        "limited",
      ].includes(normalized)
    ) {
      return normalized;
    }

    return "unknown";
  }

  if (typeof value === "boolean") {
    return value ? "granted" : "denied";
  }

  if (value && typeof value === "object") {
    if (typeof value.granted === "boolean") {
      return value.granted ? "granted" : "denied";
    }

    if (typeof value.state === "string") {
      return normalizePermission(value.state);
    }
  }

  return "unknown";
}

function combinePermissions(...values) {
  if (values.every((value) => value === "granted")) return "granted";
  if (values.includes("unknown")) return "unknown";
  return "denied";
}

function requiredPermissionAliasesForSdk(sdkVersion) {
  if (!Number.isInteger(sdkVersion) || sdkVersion < 24) return [];

  const aliases = [];
  if (sdkVersion >= 31) aliases.push("bluetooth");
  if (sdkVersion >= 33) {
    aliases.push("nearbyWifi");
  } else if (sdkVersion >= 29) {
    aliases.push("locationFine");
  } else {
    aliases.push("locationCoarse");
  }
  return aliases;
}

async function getRequiredPermissionAliases(plugin, sdkVersion) {
  if (typeof plugin?.getRequiredPermissionAliases === "function") {
    try {
      const result = await plugin.getRequiredPermissionAliases();
      const permissions = result?.permissions;
      const allowed = new Set([
        "bluetooth",
        "nearbyWifi",
        "locationCoarse",
        "locationFine",
      ]);
      if (
        Array.isArray(permissions) &&
        permissions.length > 0 &&
        permissions.every((permission) => allowed.has(permission))
      ) {
        return [...new Set(permissions)];
      }
    } catch (error) {
      console.warn("Alias de permissions Nearby indisponibles :", error);
    }
  }

  return requiredPermissionAliasesForSdk(sdkVersion);
}

function normalizePermissions(status, sdkVersion, requiredAliases = []) {
  const permissionStatus = status && typeof status === "object" ? status : {};
  const bluetooth = normalizePermission(permissionStatus.bluetooth);
  const nearbyWifi = normalizePermission(permissionStatus.nearbyWifi);
  const locationCoarse = normalizePermission(permissionStatus.locationCoarse);
  const locationFine = normalizePermission(permissionStatus.locationFine);
  const byAlias = {
    bluetooth,
    nearbyWifi,
    locationCoarse,
    locationFine,
  };
  const nearby =
    sdkVersion == null
      ? "unknown"
      : combinePermissions(...requiredAliases.map((alias) => byAlias[alias]));
  const location =
    sdkVersion == null
      ? "unknown"
      : sdkVersion >= 33
        ? "granted"
        : sdkVersion >= 29
          ? locationFine
          : locationCoarse;

  return {
    nearby,
    bluetooth,
    nearbyWifi,
    location,
    locationCoarse,
    locationFine,
    requiredAliases,
    sdkVersion,
    raw: status,
  };
}

function requirePlugin() {
  const plugin = getPlugin();

  if (!plugin || !isNativePluginRegistered()) {
    throw new Error(
      "Plugin Nearby indisponible. Vérifie son enregistrement Android, puis exécute npx cap sync android et reconstruis l’application."
    );
  }

  return plugin;
}

function requireEndpointId(endpointId) {
  if (typeof endpointId !== "string" || !endpointId.trim()) {
    throw new Error("Identifiant de connexion Nearby invalide.");
  }

  return endpointId.trim();
}

function createMessageId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function enqueueSend(queueKey, operation) {
  const previous = sendQueues.get(queueKey) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  sendQueues.set(queueKey, current);
  return current.finally(() => {
    if (sendQueues.get(queueKey) === current) sendQueues.delete(queueKey);
  });
}

function assertAndroid() {
  if (
    !Capacitor.isNativePlatform() ||
    Capacitor.getPlatform() !== "android"
  ) {
    throw new Error(
      "Le mode Nearby est disponible uniquement dans l’application Android native."
    );
  }
}

function assertPermissionsGranted(permissions) {
  const sdkVersion = permissions?.sdkVersion;
  if (!Number.isInteger(sdkVersion) || sdkVersion < 24) {
    throw new Error("Impossible de déterminer la version Android pour Nearby.");
  }

  const labels = {
    bluetooth: "Bluetooth : appareils à proximité",
    nearbyWifi: "Wi-Fi : appareils à proximité",
    locationCoarse: "localisation approximative",
    locationFine: "localisation précise",
  };
  const missing = (
    permissions.requiredAliases || requiredPermissionAliasesForSdk(sdkVersion)
  )
    .filter((alias) => permissions[alias] !== "granted")
    .map((alias) => labels[alias] || alias);

  if (missing.length > 0) {
    throw new Error(
      `Permissions Android Nearby manquantes (${missing.join(", ")}). Autorise-les dans les paramètres de BAARO puis réessaie.`
    );
  }
}

export function isNearbyAvailable() {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === "android" &&
      isNativePluginRegistered()
    );
  } catch {
    return false;
  }
}

export function getNearbyDebug() {
  let isNative = false;
  let platform = "unknown";

  try {
    isNative = Capacitor.isNativePlatform();
    platform = Capacitor.getPlatform();
  } catch {
    // Diagnostic disponible même si Capacitor ne répond pas.
  }

  return {
    isNative,
    isPluginAvailable: isNativePluginRegistered(),
    platform,
    hasPlugin: isNativePluginRegistered(),
    isInitialized,
    isStarting,
    isStopping,
    connectedCount: connectedEndpoints.size,
    pluginName: getPluginName(),
  };
}

export async function checkNearbyPermissions() {
  const plugin = getPlugin();

  if (!plugin || typeof plugin.checkPermissions !== "function") {
    return normalizePermissions(null, null);
  }

  try {
    const sdkVersion = await getAndroidSdkVersion(plugin);
    const requiredAliases = await getRequiredPermissionAliases(plugin, sdkVersion);
    const status = await plugin.checkPermissions();
    return normalizePermissions(status, sdkVersion, requiredAliases);
  } catch (error) {
    console.warn(
      "Vérification des permissions Nearby impossible:",
      error
    );

    return normalizePermissions(null, null);
  }
}

async function getAndroidSdkVersion(plugin = getPlugin()) {
  if (typeof plugin?.getAndroidSdkVersion !== "function") return null;

  try {
    const result = await plugin.getAndroidSdkVersion();
    const version = Number(result?.sdkVersion);
    return Number.isInteger(version) && version > 0 ? version : null;
  } catch (error) {
    console.warn("Version Android indisponible pour Nearby:", error);
    return null;
  }
}

export async function requestNearbyPermissions() {
  const plugin = getPlugin();

  if (!plugin) {
    return normalizePermissions(null, null);
  }

  if (typeof plugin.requestPermissions !== "function") {
    return checkNearbyPermissions();
  }

  try {
    const sdkVersion = await getAndroidSdkVersion(plugin);
    if (sdkVersion === null) {
      throw new Error("Impossible de déterminer la version Android.");
    }

    const permissions = await getRequiredPermissionAliases(plugin, sdkVersion);

    await plugin.requestPermissions({ permissions });
  } catch (error) {
    console.warn(
      "Demande de permissions Nearby impossible:",
      error
    );
    throw new Error(getErrorMessage(error));
  }

  return checkNearbyPermissions();
}

async function ensureInitialized() {
  if (isInitialized) return;

  // Vérifie seulement que le plugin natif est bien enregistré.
  requirePlugin();

  // Le plugin Kotlin n'a pas de méthode initialize() : rien à appeler.
  isInitialized = true;
}

export async function startNearby(displayName = "BAARO User") {
  if (isStarting) {
    throw new Error("Le démarrage de Nearby est déjà en cours.");
  }

  if (isStopping) {
    throw new Error("Arrête Nearby avant de le redémarrer.");
  }

  assertAndroid();

  if (!isNearbyAvailable()) {
    throw new Error(
      "Plugin Nearby indisponible. Vérifie son enregistrement Android et reconstruis l’APK."
    );
  }

  if (typeof displayName !== "string" || !displayName.trim()) {
    throw new Error("Le nom de l’appareil est invalide.");
  }

  isStarting = true;

  try {
    const sdkVersion = await getAndroidSdkVersion();
    if (sdkVersion === null) {
      throw new Error("Impossible de déterminer la version Android pour Nearby.");
    }

    let permissions = {
      ...(await checkNearbyPermissions()),
      sdkVersion,
    };

    const missingRequiredPermission = (permissions.requiredAliases || []).some(
      (alias) => permissions[alias] !== "granted"
    );

    if (missingRequiredPermission) {
      permissions = {
        ...(await requestNearbyPermissions()),
        sdkVersion,
      };
    }

    assertPermissionsGranted(permissions);
    await ensureInitialized();

    const plugin = requirePlugin();
    const name = displayName.trim();

    if (typeof plugin.start === "function") {
      await plugin.start({ displayName: name });
      return;
    }

    if (typeof plugin.startAdvertising === "function") {
      await plugin.startAdvertising({ name });

      if (typeof plugin.startDiscovery === "function") {
        try {
          await plugin.startDiscovery();
        } catch (error) {
          try {
            if (typeof plugin.stopAdvertising === "function") {
              await plugin.stopAdvertising();
            }
          } catch (stopError) {
            console.warn(
              "Impossible d'arrêter la diffusion après l'échec de la découverte:",
              stopError
            );
          }

          throw error;
        }
      }

      return;
    }

    throw new Error(
      "Le plugin Nearby ne fournit aucune méthode de démarrage reconnue."
    );
  } catch (error) {
    isInitialized = false;
    throw new Error(getErrorMessage(error));
  } finally {
    isStarting = false;
  }
}

export async function stopNearby() {
  if (isStopping) return;

  if (isStarting) {
    throw new Error(
      "Le démarrage de Nearby est en cours. Réessaie après sa fin."
    );
  }

  isStopping = true;

  try {
    const plugin = getPlugin();

    if (!plugin) {
      connectedEndpoints.clear();
      isInitialized = false;
      return;
    }

    if (typeof plugin.stop === "function") {
      await plugin.stop();
    } else {
      const methods = [
        ["stopAdvertising", plugin.stopAdvertising],
        ["stopDiscovery", plugin.stopDiscovery],
      ];

      let foundMethod = false;
      let firstError = null;

      for (const [name, method] of methods) {
        if (typeof method !== "function") continue;

        foundMethod = true;

        try {
          await method.call(plugin);
        } catch (error) {
          if (!firstError) {
            firstError = new Error(
              `${name}: ${getErrorMessage(error)}`
            );
          }
        }
      }

      if (firstError) throw firstError;

      if (!foundMethod) {
        throw new Error(
          "Le plugin Nearby ne fournit aucune méthode d'arrêt reconnue."
        );
      }
    }
  } catch (error) {
    throw new Error(getErrorMessage(error));
  } finally {
    connectedEndpoints.clear();
    sendQueues.clear();
    isInitialized = false;
    isStopping = false;
  }
}

export async function requestNearbyConnection(endpointId) {
  endpointId = requireEndpointId(endpointId);
  const plugin = requirePlugin();

  if (typeof plugin.requestConnection !== "function") {
    throw new Error("Le plugin Nearby ne permet pas de demander une connexion.");
  }

  await plugin.requestConnection({ endpointId });
}

export async function sendNearbyMessage(text, endpointId = null) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Le message Nearby ne peut pas être vide.");
  }

  const payload = text.trim();
  if (new TextEncoder().encode(payload).byteLength > MAX_MESSAGE_BYTES) {
    throw new Error("Message trop long : limite de 32 Ko pour Nearby.");
  }

  if (endpointId !== null && endpointId !== undefined) {
    endpointId = requireEndpointId(endpointId);
  }

  const queueKey = endpointId || "broadcast";
  const messageId = createMessageId();

  return enqueueSend(queueKey, async () => {
    const plugin = requirePlugin();
    if (typeof plugin.send === "function") {
      await plugin.send({
        text: payload,
        messageId,
        protocolVersion: MESSAGE_PROTOCOL_VERSION,
        ...(endpointId ? { endpointId } : {}),
      });

      return { messageId };
    }

    if (typeof plugin.sendMessage === "function") {
      const data = JSON.stringify({
        v: MESSAGE_PROTOCOL_VERSION,
        id: messageId,
        type: "message",
        text: payload,
        ts: Date.now(),
      });

      if (endpointId) {
        if (!connectedEndpoints.has(endpointId)) {
          throw new Error("Cet appareil n'est pas connecté.");
        }

        await plugin.sendMessage({ endpointId, data });
        return { messageId };
      }

      const endpoints = [...connectedEndpoints];
      if (endpoints.length === 0) {
        throw new Error("Aucun appareil Nearby n'est connecté.");
      }

      for (const id of endpoints) {
        await plugin.sendMessage({ endpointId: id, data });
      }
      return { messageId };
    }

    throw new Error(
      "Le plugin Nearby ne fournit aucune méthode d'envoi reconnue."
    );
  });
}

const NEARBY_FILE_KINDS = ["image", "video", "document"];

/** Ouvre le sélecteur Android. Retourne null si l'utilisateur annule. */
export async function pickNearbyFile(kind) {
  if (!NEARBY_FILE_KINDS.includes(kind)) {
    throw new Error("Type de fichier non pris en charge.");
  }
  const plugin = requirePlugin();
  if (typeof plugin.pickFile !== "function") {
    throw new Error("Le plugin Nearby ne permet pas de choisir un fichier. Reconstruis l’application.");
  }

  const result = await plugin.pickFile({ kind });
  if (!result || result.cancelled) return null;

  const size = Number(result.size);
  if (!result.uri || !Number.isFinite(size) || size <= 0) {
    throw new Error("Fichier illisible.");
  }

  return {
    uri: result.uri,
    name: result.name || "fichier",
    mimeType: result.mimeType || "application/octet-stream",
    size,
  };
}

/** Comme pickNearbyFile, mais permet d'en choisir plusieurs (4 au maximum). */
export async function pickNearbyFiles(kind) {
  if (!NEARBY_FILE_KINDS.includes(kind)) {
    throw new Error("Type de fichier non pris en charge.");
  }
  const plugin = requirePlugin();
  if (typeof plugin.pickFile !== "function") {
    throw new Error("Le plugin Nearby ne permet pas de choisir un fichier. Reconstruis l’application.");
  }

  const result = await plugin.pickFile({ kind, multiple: true });
  if (!result || result.cancelled) return [];

  const list = Array.isArray(result.files) ? result.files : [result];
  const files = list
    .filter((file) => file?.uri && Number(file.size) > 0)
    .map((file) => ({
      uri: file.uri,
      name: file.name || "fichier",
      mimeType: file.mimeType || "application/octet-stream",
      size: Number(file.size),
    }));
  if (!files.length) throw new Error("Fichier illisible.");
  return files;
}

/** Envoie un fichier choisi avec pickNearbyFile à un appareil connecté. */
export async function sendNearbyFile(file, endpointId = null) {
  if (!file || typeof file.uri !== "string" || !file.uri) {
    throw new Error("Aucun fichier à envoyer.");
  }
  if (endpointId !== null && endpointId !== undefined) {
    endpointId = requireEndpointId(endpointId);
  }

  return enqueueSend(`file:${endpointId || "default"}`, async () => {
    const plugin = requirePlugin();
    if (typeof plugin.sendFile !== "function") {
      throw new Error("Le plugin Nearby ne permet pas d’envoyer un fichier. Reconstruis l’application.");
    }
    const result = await plugin.sendFile({
      uri: file.uri,
      ...(endpointId ? { endpointId } : {}),
    });
    return {
      payloadId: String(result.payloadId),
      endpointId: result.endpointId ?? endpointId,
      fileName: result.fileName ?? file.name,
      mimeType: result.mimeType ?? file.mimeType,
      size: Number(result.size) || file.size,
    };
  });
}

export async function cancelNearbyTransfer(payloadId) {
  if (typeof payloadId !== "string" || !/^-?\d+$/.test(payloadId)) {
    throw new Error("Identifiant de transfert invalide.");
  }
  const plugin = requirePlugin();
  if (typeof plugin.cancelTransfer !== "function") {
    throw new Error("Le plugin Nearby ne permet pas d’annuler un transfert.");
  }
  await plugin.cancelTransfer({ payloadId });
}

export async function openNearbyFile(path, mimeType) {
  if (typeof path !== "string" || !path) {
    throw new Error("Chemin du fichier manquant.");
  }
  const plugin = requirePlugin();
  if (typeof plugin.openFile !== "function") {
    throw new Error("Le plugin Nearby ne permet pas d’ouvrir un fichier.");
  }
  await plugin.openFile({ path, ...(mimeType ? { mimeType } : {}) });
}

// ───────────── Vocal et appels ─────────────

export const NEARBY_MAX_VOICE_MS = 5 * 60 * 1000;

function requireMethod(plugin, name, label) {
  if (typeof plugin[name] !== "function") {
    throw new Error(`Le plugin Nearby ne permet pas : ${label}. Reconstruis l’application.`);
  }
}

/** Demande l'accès au micro (vocal et appels). Retourne true si accordé. */
export async function ensureNearbyMicrophone() {
  const plugin = requirePlugin();
  requireMethod(plugin, "checkPermissions", "vérifier le micro");
  let status = await plugin.checkPermissions();
  if (normalizePermission(status?.microphone) !== "granted") {
    requireMethod(plugin, "requestPermissions", "demander le micro");
    status = await plugin.requestPermissions({ permissions: ["microphone"] });
  }
  return normalizePermission(status?.microphone) === "granted";
}

/** Demande les autorisations Android nécessaires aux appels Daily dans le WebView. */
export async function ensureNativeCallPermissions(video = false) {
  const plugin = requirePlugin();
  requireMethod(plugin, "checkPermissions", "vérifier les autorisations d’appel");
  const aliases = video ? ["microphone", "camera"] : ["microphone"];
  let status = await plugin.checkPermissions();
  const missing = aliases.filter((alias) => normalizePermission(status?.[alias]) !== "granted");
  if (missing.length) {
    requireMethod(plugin, "requestPermissions", "demander les autorisations d’appel");
    status = await plugin.requestPermissions({ permissions: missing });
  }
  const denied = aliases.filter((alias) => normalizePermission(status?.[alias]) !== "granted");
  if (denied.length) {
    const labels = { microphone: "le micro", camera: "la caméra" };
    const names = denied.map((alias) => labels[alias] || alias).join(" et ");
    throw new Error(`Autorise ${names} dans les paramètres de BAARO pour appeler.`);
  }
  return true;
}

export async function startNearbyVoiceRecording() {
  const plugin = requirePlugin();
  requireMethod(plugin, "startVoiceRecording", "enregistrer un vocal");
  if (!(await ensureNearbyMicrophone())) {
    throw new Error("Autorise le micro dans les paramètres de BAARO pour enregistrer un vocal.");
  }
  await plugin.startVoiceRecording();
}

/** Termine l'enregistrement et retourne un fichier prêt pour sendNearbyFile. */
export async function stopNearbyVoiceRecording() {
  const plugin = requirePlugin();
  requireMethod(plugin, "stopVoiceRecording", "enregistrer un vocal");
  const result = await plugin.stopVoiceRecording();
  return {
    uri: result.uri,
    name: result.name,
    mimeType: result.mimeType,
    size: Number(result.size),
    durationMs: Number(result.durationMs) || 0,
    path: result.path ?? null,
  };
}

export async function cancelNearbyVoiceRecording() {
  const plugin = getPlugin();
  if (typeof plugin?.cancelVoiceRecording !== "function") return;
  try {
    await plugin.cancelVoiceRecording();
  } catch (error) {
    console.warn("Annulation du vocal impossible :", error);
  }
}

export async function startNearbyCall(media, endpointId = null) {
  if (media !== "audio" && media !== "video") {
    throw new Error("Type d’appel invalide.");
  }
  if (endpointId !== null && endpointId !== undefined) {
    endpointId = requireEndpointId(endpointId);
  }
  const plugin = requirePlugin();
  requireMethod(plugin, "startCall", "passer un appel");
  await ensureNativeCallPermissions(media === "video");
  const result = await plugin.startCall({ media, ...(endpointId ? { endpointId } : {}) });
  return { callId: String(result.callId) };
}

export async function answerNearbyCall(callId, accept, media = "audio") {
  if (typeof callId !== "string" || !callId) {
    throw new Error("Appel invalide.");
  }
  const plugin = requirePlugin();
  requireMethod(plugin, "answerCall", "répondre à un appel");
  if (accept) await ensureNativeCallPermissions(media === "video");
  await plugin.answerCall({ callId, accept: accept === true });
}

export async function endNearbyCall() {
  const plugin = getPlugin();
  if (typeof plugin?.endCall !== "function") return;
  await plugin.endCall();
}

export async function setNearbyCallMuted(muted) {
  const plugin = requirePlugin();
  requireMethod(plugin, "setCallMuted", "couper le micro");
  await plugin.setCallMuted({ muted: muted === true });
}

export async function setNearbyCallSpeaker(enabled) {
  const plugin = requirePlugin();
  requireMethod(plugin, "setCallSpeaker", "activer le haut-parleur");
  await plugin.setCallSpeaker({ enabled: enabled === true });
}

/** Envoie une image JPEG (base64 sans préfixe) à l'autre appareil pendant un appel vidéo. */
export async function sendNearbyVideoFrame(data) {
  const plugin = requirePlugin();
  requireMethod(plugin, "sendVideoFrame", "envoyer la vidéo");
  await plugin.sendVideoFrame({ data });
}

export async function acceptNearbyConnection(endpointId, authenticationConfirmed = false) {
  endpointId = requireEndpointId(endpointId);
  if (authenticationConfirmed !== true) {
    throw new Error("Confirme que le code Nearby correspond sur les deux appareils.");
  }

  const plugin = requirePlugin();

  if (typeof plugin.accept === "function") {
    await plugin.accept({ endpointId, authenticationConfirmed: true });
  } else if (typeof plugin.acceptConnection === "function") {
    await plugin.acceptConnection({ endpointId, authenticationConfirmed: true });
  } else {
    throw new Error(
      "Le plugin Nearby ne fournit aucune méthode d'acceptation de connexion."
    );
  }

  // DEVICE_CONNECTED confirme l'établissement réel de la connexion.
}

export async function rejectNearbyConnection(endpointId) {
  endpointId = requireEndpointId(endpointId);

  const plugin = requirePlugin();

  if (typeof plugin.reject === "function") {
    await plugin.reject({ endpointId });
  } else if (typeof plugin.rejectConnection === "function") {
    await plugin.rejectConnection({ endpointId });
  } else {
    throw new Error(
      "Le plugin Nearby ne fournit aucune méthode de refus de connexion."
    );
  }

  connectedEndpoints.delete(endpointId);
}

function normalizeEvent(event) {
  if (!event || typeof event !== "object") return null;

  const type = event.type;
  const endpointId = event.endpointId ?? event.endpoint?.id ?? null;
  const deviceName =
    event.deviceName ?? event.endpointName ?? event.name ?? null;

  switch (type) {
    case "STARTED":
    case "STOPPED":
      return { type };

    case "DEVICE_FOUND":
    case "DEVICE_CONNECTED":
      return { type, endpointId, deviceName };

    case "DEVICE_LOST":
      return { type, endpointId };

    case "MESSAGE_RECEIVED":
      return {
        type,
        endpointId,
        text: event.text ?? event.data,
        senderName: event.senderName ?? event.endpointName ?? "Proche",
        messageId: event.messageId ?? event.id ?? null,
        protocolVersion: event.protocolVersion ?? event.v ?? 1,
        timestamp: Number.isFinite(Number(event.timestamp))
          ? Number(event.timestamp)
          : Date.now(),
      };

    case "CONNECTION_REQUESTED":
      return {
        type,
        endpointId,
        deviceName,
        authToken: typeof event.authToken === "string" ? event.authToken : null,
      };

    case "ERROR":
      return {
        type,
        endpointId,
        message: event.message || "Erreur du service Nearby.",
      };

    case "TRANSFER_UPDATE":
      return {
        type,
        endpointId,
        payloadId: event.payloadId == null ? null : String(event.payloadId),
        status: event.status,
        bytesTransferred: event.bytesTransferred,
        totalBytes: event.totalBytes,
        direction: event.direction === "outgoing" ? "outgoing" : "incoming",
        fileName: typeof event.fileName === "string" ? event.fileName : null,
        mimeType: typeof event.mimeType === "string" ? event.mimeType : null,
      };

    case "CALL_STATE":
      return {
        type,
        endpointId,
        callId: String(event.callId ?? ""),
        media: event.media === "video" ? "video" : "audio",
        state: event.state,
        incoming: event.incoming === true,
        deviceName: event.deviceName ?? "Appareil",
      };

    case "CALL_ENDED":
      return {
        type,
        endpointId,
        callId: String(event.callId ?? ""),
        reason: event.reason || "remote",
      };

    case "VIDEO_FRAME":
      return {
        type,
        endpointId,
        callId: String(event.callId ?? ""),
        data: typeof event.data === "string" ? event.data : "",
      };

    case "FILE_RECEIVED":
      return {
        type,
        endpointId,
        payloadId: event.payloadId == null ? null : String(event.payloadId),
        senderName: event.senderName ?? "Proche",
        fileName: event.fileName,
        mimeType: event.mimeType,
        size: Number(event.size) || 0,
        path: event.path,
        timestamp: Number.isFinite(Number(event.timestamp))
          ? Number(event.timestamp)
          : Date.now(),
      };

    default:
      return null;
  }
}

export function onNearbyEvent(_eventName, callback) {
  const plugin = getPlugin();

  if (!plugin || typeof plugin.addListener !== "function") {
    return { remove: async () => {} };
  }

  let removed = false;
  const handles = [];
  const pendingRegistrations = [];

  const subscribe = (eventName, handler) => {
    try {
      const registration = Promise.resolve(
        plugin.addListener(eventName, handler)
      )
        .then(async (handle) => {
          if (removed) {
            await handle?.remove?.();
          } else if (handle) {
            handles.push(handle);
          }
        })
        .catch((error) => {
          console.warn(
            `Impossible d'enregistrer l'événement Nearby "${eventName}":`,
            error
          );
        });

      pendingRegistrations.push(registration);
    } catch (error) {
      console.warn(
        `Impossible d'enregistrer l'événement Nearby "${eventName}":`,
        error
      );
    }
  };

  const dispatch = (rawEvent) => {
    const event = normalizeEvent(rawEvent);
    if (!event) return;

    if (event.type === "DEVICE_CONNECTED" && event.endpointId) {
      connectedEndpoints.add(event.endpointId);
    } else if (event.type === "DEVICE_LOST" && event.endpointId) {
      connectedEndpoints.delete(event.endpointId);
    } else if (event.type === "STOPPED") {
      connectedEndpoints.clear();
    }

    try {
      callback(event);
    } catch (error) {
      console.error(
        "Erreur dans le gestionnaire d'événements Nearby:",
        error
      );
    }
  };

  if (getPluginName() === "NearbyChat") {
    subscribe("nearbyEvent", dispatch);
  } else {
    subscribe("onEndpointFound", (data) =>
      dispatch({
        ...data,
        type: "DEVICE_FOUND",
        endpointId: data?.endpointId,
        deviceName: data?.endpointName ?? data?.name,
      })
    );

    subscribe("onConnectionResult", (data) => {
      if (data?.result === "SUCCESS" || data?.status === "SUCCESS") {
        dispatch({ ...data, type: "DEVICE_CONNECTED" });
      } else {
        dispatch({
          type: "ERROR",
          message: data?.message || "La connexion Nearby a échoué.",
        });
      }
    });

    subscribe("onMessageReceived", (data) =>
      dispatch({
        ...data,
        type: "MESSAGE_RECEIVED",
        text: data?.data ?? data?.text,
        senderName: data?.endpointName ?? data?.senderName ?? "Proche",
      })
    );

    subscribe("onConnectionRequested", (data) =>
      dispatch({
        ...data,
        type: "CONNECTION_REQUESTED",
      })
    );
  }

  return {
    async remove() {
      if (removed) return;

      removed = true;
      await Promise.allSettled(pendingRegistrations);

      const registeredHandles = handles.splice(0);

      await Promise.allSettled(
        registeredHandles.map((handle) => handle?.remove?.())
      );
    },
  };
}
