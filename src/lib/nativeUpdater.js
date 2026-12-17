import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { markForceReloadAfterUpdate, clearNativeWebCaches } from "./nativeAssetRefresh.js";

const REPOSITORY = "ltraoredr1/Baaro";
const RELEASE_API =
  "https://api.github.com/repos/" + REPOSITORY + "/releases/latest";

const BaaroUpdater = registerPlugin("BaaroUpdater");

const PENDING_UPDATE_KEY = "baaro.pending.native.update.v1";
let resumeListenerPromise = null;
let progressListenerHandle = null;

function readPendingUpdate() {
  try {
    const value = localStorage.getItem(PENDING_UPDATE_KEY);
    if (!value) return null;
    const parsed = JSON.parse(value);
    if (
      typeof parsed.version !== "string" ||
      !/^\d+\.\d+\.\d+$/.test(parsed.version)
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}

function savePendingUpdate(version) {
  try {
    localStorage.setItem(
      PENDING_UPDATE_KEY,
      JSON.stringify({ version, createdAt: Date.now() })
    );
  } catch {
    throw new Error("Impossible de mémoriser la mise à jour en attente.");
  }
}

function clearPendingUpdate() {
  try {
    localStorage.removeItem(PENDING_UPDATE_KEY);
  } catch {
    console.warn("[BAARO Updater] Nettoyage du statut en attente impossible.");
  }
}

function emitUpdateResult(detail) {
  try {
    window.dispatchEvent(
      new CustomEvent("baaro:native-update-result", { detail })
    );
  } catch (error) {
    console.warn("[BAARO Updater] Événement de résultat indisponible.", error);
  }
}

function emitProgress(detail) {
  try {
    window.dispatchEvent(
      new CustomEvent("baaro:native-update-progress", { detail })
    );
  } catch {
    // ignore
  }
}

async function verifyPendingNativeInstall() {
  const pending = readPendingUpdate();
  if (!pending) return null;

  if (
    !Number.isFinite(pending.createdAt) ||
    Date.now() - pending.createdAt > 24 * 60 * 60 * 1000
  ) {
    clearPendingUpdate();
    emitUpdateResult({
      status: "expired",
      version: pending.version
    });
    return { updated: false, reason: "pending-expired" };
  }

  try {
    const installed = await App.getInfo();
    const cmp = safeCompareVersions(installed.version, pending.version);

    if (cmp >= 0) {
      clearPendingUpdate();

      const result = {
        status: "installed",
        version: installed.version,
        expectedVersion: pending.version
      };

      emitUpdateResult(result);
      console.info("[BAARO Updater] Installation confirmée :", installed.version);
      markForceReloadAfterUpdate();
      void clearNativeWebCaches();

      return {
        updated: true,
        version: installed.version,
        reason: "installation-confirmed"
      };
    }

    const result = {
      status: "cancelled",
      installedVersion: installed.version,
      expectedVersion: pending.version
    };

    emitUpdateResult(result);
    console.warn("[BAARO Updater] Installation annulée ou non confirmée :", result);
    // L’APK actuellement chargé est connu : la demande précédente a échoué ou
    // été annulée. La retirer permet un nouveau contrôle / une nouvelle tentative.
    clearPendingUpdate();
    return null;
  } catch (error) {
    console.warn("[BAARO Updater] Vérification après installation impossible.", error);
    return null;
  }
}

async function ensureNativeResumeListener() {
  if (!resumeListenerPromise) {
    resumeListenerPromise = App.addListener(
      "appStateChange",
      ({ isActive }) => {
        if (isActive) {
          void verifyPendingNativeInstall();
        }
      }
    ).catch((error) => {
      resumeListenerPromise = null;
      console.warn("[BAARO Updater] Listener de reprise indisponible.", error);
    });
  }

  await resumeListenerPromise;
}

async function ensureProgressListener() {
  if (progressListenerHandle) return;
  try {
    progressListenerHandle = await BaaroUpdater.addListener(
      "downloadProgress",
      (event) => {
        emitProgress(event || {});
      }
    );
  } catch (error) {
    console.warn("[BAARO Updater] Listener de progression indisponible.", error);
  }
}

function compareVersions(a, b) {
  const parse = (v) => {
    if (typeof v !== "string" || !/^\d+\.\d+\.\d+$/.test(v)) {
      throw new Error("Version invalide.");
    }
    return v.split(".").map(Number);
  };

  const left = parse(a);
  const right = parse(b);

  for (let i = 0; i < 3; i++) {
    if (left[i] > right[i]) return 1;
    if (left[i] < right[i]) return -1;
  }
  return 0;
}

/** Ne throw jamais : retourne 0 si versions illisibles. */
function safeCompareVersions(a, b) {
  try {
    return compareVersions(a, b);
  } catch {
    return 0;
  }
}

// Lien de téléchargement direct : contrairement à l'API GitHub, il n'a pas de quota
// par adresse IP (le quota de 60 requêtes/heure est vite atteint derrière un
// réseau mobile partagé par de nombreux abonnés).
const LATEST_MANIFEST_URL =
  "https://github.com/" + REPOSITORY + "/releases/latest/download/manifest.json";

/** Vérifie la forme du manifeste et l'adresse de l'APK (tagName : contrôle en plus si connu). */
function validateManifest(manifest, tagName) {
  if (
    !manifest ||
    typeof manifest.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    manifest.version.split(".").some((part) => !Number.isSafeInteger(Number(part))) ||
    typeof manifest.apkUrl !== "string" ||
    !/^[a-f0-9]{64}$/i.test(manifest.sha256 || "") ||
    manifest.appId !== "com.baaro.app" ||
    (tagName && tagName !== "v" + manifest.version)
  ) {
    throw new Error("Manifeste de mise à jour invalide.");
  }

  const apkUrl = new URL(manifest.apkUrl);
  const expectedPath =
    "/" + REPOSITORY + "/releases/download/v" +
    manifest.version + "/baaro-v" + manifest.version + ".apk";

  if (
    apkUrl.protocol !== "https:" ||
    apkUrl.hostname !== "github.com" ||
    (apkUrl.port && apkUrl.port !== "443") ||
    apkUrl.username ||
    apkUrl.password ||
    apkUrl.search ||
    apkUrl.hash ||
    apkUrl.pathname !== expectedPath
  ) {
    throw new Error("Adresse APK non autorisée.");
  }

  return manifest;
}

async function fetchWithTimeout(url, options = {}, ms = 10000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

async function getLatestManifest() {
  try {
    const direct = await fetchWithTimeout(LATEST_MANIFEST_URL, { cache: "no-store" }, 8000);
    if (direct.ok) return validateManifest(await direct.json());
    // Un 404 du lien direct peut signifier que l’asset du manifeste manque,
    // pas qu’il n’existe aucune Release. L’API vérifie ce cas avant de conclure.
    if (direct.status !== 404) {
      console.warn("[BAARO Updater] Manifeste direct HTTP " + direct.status + ", essai via l'API.");
    }
  } catch (error) {
    console.warn("[BAARO Updater] Manifeste direct indisponible, essai via l'API.", error);
  }

  const response = await fetchWithTimeout(
    RELEASE_API,
    { cache: "no-store", headers: { Accept: "application/vnd.github+json" } },
    10000
  );

  if (response.status === 404) return null;
  if (response.status === 403) throw new Error("Limite GitHub API atteinte. Réessayez plus tard.");
  if (!response.ok) throw new Error("Impossible de consulter la Release BAARO.");

  const release = await response.json();
  if (release.draft || release.prerelease) return null;

  const asset = release.assets?.find((item) => item.name === "manifest.json");
  if (!asset?.browser_download_url) throw new Error("Manifeste officiel absent de la Release.");

  const manifestResponse = await fetchWithTimeout(asset.browser_download_url, { cache: "no-store" }, 10000);
  if (!manifestResponse.ok) throw new Error("Téléchargement du manifeste impossible.");

  return validateManifest(await manifestResponse.json(), release.tag_name);
}

const SKIPPED_VERSION_KEY = "baaro.update.skipped.version.v1";

function readSkippedVersion() {
  try {
    return localStorage.getItem(SKIPPED_VERSION_KEY) || null;
  } catch {
    return null;
  }
}

function writeSkippedVersion(version) {
  try {
    if (version) localStorage.setItem(SKIPPED_VERSION_KEY, version);
    else localStorage.removeItem(SKIPPED_VERSION_KEY);
  } catch {
    // ignore
  }
}

/**
 * @param {{ prompt?: boolean, confirmText?: string, force?: boolean, softPrompt?: boolean }} options
 *   prompt=false : check silencieux (sauf softPrompt / mandatory)
 *   softPrompt=true : une seule demande polie par version (refus possible)
 *   force=true : ignore le refus (ou manifest.mandatory)
 *   confirmText : texte i18n
 */
export async function cancelNativeDownload() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
  try {
    await BaaroUpdater.cancelDownload();
  } catch (e) {
    console.warn("[BAARO Updater] Annulation impossible.", e);
  }
}

export async function checkUpdateNative(options = {}) {
  const prompt = options.prompt !== false;
  const forceOpt = options.force === true;
  const softPrompt = options.softPrompt === true;
  const confirmText = typeof options.confirmText === "string"
    ? options.confirmText
    : null;

  if (!Capacitor.isNativePlatform()) {
    return { updated: false, platform: "web" };
  }

  if (Capacitor.getPlatform() !== "android") {
    return { updated: false, platform: Capacitor.getPlatform() };
  }

  try {
    await ensureNativeResumeListener();
    await ensureProgressListener();

    const pendingResult = await verifyPendingNativeInstall();
    if (pendingResult) return pendingResult;

    const installed = await App.getInfo();
    const manifest = await getLatestManifest();

    if (!manifest) return { updated: false, reason: "no-release" };

    if (safeCompareVersions(manifest.version, installed.version) <= 0) {
      writeSkippedVersion(null);
      return { updated: false, reason: "already-current" };
    }

    const mandatory = manifest.mandatory === true;
    if (options.checkOnly === true) {
      return {
        updated: false,
        available: true,
        version: manifest.version,
        mandatory,
      };
    }
    // Un contrôle silencieux (prompt: false) n'installe jamais rien sans action de l'utilisateur.
    const force = forceOpt || (mandatory && prompt);
    const skipped = readSkippedVersion() === manifest.version;

    // Silencieux : pas d'UI, sauf si softPrompt et pas encore refusé pour cette version.
    if (!prompt && !force) {
      if (!softPrompt || skipped) {
        return {
          updated: false,
          available: true,
          version: manifest.version,
          mandatory,
          skipped: !!skipped
        };
      }
      // softPrompt continue ci-dessous (demande polie).
    }

    if (force) {
      try {
        window.alert(
          confirmText ||
            ("Mise à jour obligatoire BAARO " +
              manifest.version +
              ". L'installation va démarrer.")
        );
      } catch {
        // ignore
      }
    } else {
      const message =
        confirmText ||
        ("Une nouvelle version de BAARO est disponible : " +
          manifest.version +
          ". Voulez-vous la télécharger et l'installer ?");

      const accepted = window.confirm(message);
      if (!accepted) {
        writeSkippedVersion(manifest.version);
        return {
          updated: false,
          available: true,
          version: manifest.version,
          mandatory: false,
          skipped: true
        };
      }
      writeSkippedVersion(null);
    }

    const permission = await BaaroUpdater.canInstallPackages();

    if (!permission?.allowed) {
      await BaaroUpdater.openInstallPermissionSettings();
      return {
        updated: false,
        permissionRequired: true,
        version: manifest.version,
        mandatory: force
      };
    }

    const download = await BaaroUpdater.downloadApk({
      version: manifest.version,
      sha256: manifest.sha256
    });

    if (!download?.path) {
      throw new Error("Le téléchargement natif n’a pas fourni de fichier APK.");
    }

    savePendingUpdate(manifest.version);

    try {
      await BaaroUpdater.installApk({
        path: download.path,
        sha256: manifest.sha256
      });
    } catch (installError) {
      clearPendingUpdate();
      throw installError;
    }

    markForceReloadAfterUpdate();

    return {
      updated: false,
      installerLaunched: true,
      version: manifest.version,
      verificationPending: true,
      mandatory: force
    };

  } catch (error) {
    console.error("[BAARO Updater Maison]", error);

    return {
      updated: false,
      error: error?.message || "Erreur updater inconnue"
    };
  }
}
