import { Capacitor, WebView } from "@capacitor/core";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { App } from "@capacitor/app";

// Origine déjà utilisée par BAARO pour ses API.
const ORIGIN = new URL(import.meta.env.VITE_API_BASE_URL || "https://baaro-xi.vercel.app").origin;
const MANIFEST = ORIGIN + "/baaro-ota-manifest.json";
const PENDING = "baaro.ota.pending.v1";
const CONFIRMED = "baaro.ota.confirmed.v1";
const BLOCKED = "baaro.ota.blocked.v1";
const DIR = "baaro-ota";
const NATIVE_VERSION = "baaro.ota.native.version.v1";
let running = false;
let renderFailed = false;
window.addEventListener("baaro:ota-render-error", () => { renderFailed = true; });

function read(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); }
  catch { return null; }
}
function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function pathOf(value) {
  if (!value) return "public";
  return value.startsWith("file:") ? decodeURIComponent(new URL(value).pathname) : value;
}
function validPath(path) {
  return typeof path === "string" && /^\/[^?#]*\/files\/baaro-ota\/[a-f0-9]{64}$/.test(path);
}
function safeFile(path) {
  return typeof path === "string" && path.length <= 300 &&
    !path.startsWith("/") && !path.includes("\\") &&
    !path.split("/").some(p => !p || p === "." || p === "..") &&
    !/[\x00-\x1f\x7f]/.test(path);
}
function urlFor(path) {
  return ORIGIN + "/" + path.split("/").map(encodeURIComponent).join("/");
}
async function hash(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
function base64(bytes) {
  const a = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < a.length; i += 8192) {
    s += String.fromCharCode(...a.subarray(i, i + 8192));
  }
  return btoa(s);
}
async function fetchBytes(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const r = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!r.ok) throw new Error("OTA HTTP " + r.status);
    return await r.arrayBuffer();
  } finally { clearTimeout(timer); }
}
async function switchTo(path) {
  if (path === "public") return WebView.setServerAssetPath({ path: "public" });
  if (!validPath(path)) throw new Error("Chemin OTA invalide");
  return WebView.setServerBasePath({ path });
}
async function currentPath() {
  const result = await WebView.getServerBasePath();
  const p = pathOf(result.path);
  return validPath(p) ? p : "public";
}
function markBlocked(version) {
  if (version) write(BLOCKED, version);
}
async function rollback(pending) {
  markBlocked(pending.version);
  localStorage.removeItem(PENDING);
  if (read(CONFIRMED)?.path === pending.path) localStorage.removeItem(CONFIRMED);
  await switchTo(pending.previous || "public");
}
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function download(manifest, id) {
  const dir = DIR + "/" + id;
  let total = 0;
  const names = new Set();
  if (!Array.isArray(manifest.files) || manifest.files.length > 20000) throw new Error("Liste OTA invalide");
  for (const file of manifest.files) {
    if (!safeFile(file.path) || names.has(file.path) ||
        !Number.isSafeInteger(file.size) || file.size < 0 ||
        file.size > 64 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(file.sha256)) {
      throw new Error("Fichier OTA invalide");
    }
    names.add(file.path);
    total += file.size;
    if (total > 512 * 1024 * 1024) throw new Error("Bundle OTA trop volumineux");
  }
  if (!names.has("index.html") || !names.has("ota-version.json")) throw new Error("Bundle OTA incomplet");
  // Télécharger les fichiers dans un nouveau répertoire ; ne jamais modifier le bundle actif.
  for (const file of manifest.files) {
    const bytes = await fetchBytes(urlFor(file.path));
    if (bytes.byteLength !== file.size || await hash(bytes) !== file.sha256) {
      throw new Error("Intégrité OTA incorrecte : " + file.path);
    }
    await Filesystem.writeFile({
      directory: Directory.Data, path: dir + "/" + file.path,
      data: base64(bytes), recursive: true
    });
  }
  const uri = await Filesystem.getUri({ directory: Directory.Data, path: dir });
  const path = pathOf(uri.uri);
  if (!validPath(path)) throw new Error("Répertoire OTA invalide");
  return path;
}

export async function startNativeOTA() {
  if (running || Capacitor.getPlatform() !== "android") return;
  running = true;
  const info = await App.getInfo();
  const nativeVersion = info.version + ":" + info.build;
  if (read(NATIVE_VERSION) !== nativeVersion) {
    localStorage.removeItem(PENDING);
    localStorage.removeItem(CONFIRMED);
    localStorage.removeItem(BLOCKED);
    write(NATIVE_VERSION, nativeVersion);
  }
  const current = await currentPath();
  const pending = read(PENDING);
  // Une tentative qui n'a pas confirmé son démarrage est abandonnée.
  if (pending && pending.path !== current) {
    markBlocked(pending.version);
    localStorage.removeItem(PENDING);
    if (read(CONFIRMED)?.path === pending.path) localStorage.removeItem(CONFIRMED);
  }
  if (pending && pending.path === current) {
    try {
      await wait(15000);
      const marker = await fetch("/ota-version.json", { cache: "no-store" }).then(r => r.json());
      if (renderFailed || marker.version !== pending.version || !document.getElementById("root")?.childElementCount) {
        await rollback(pending);
        return;
      }
      write(CONFIRMED, { path: pending.path, version: pending.version });
      localStorage.removeItem(PENDING);
    } catch (error) {
      console.warn("[BAARO OTA] Validation impossible", error);
      await rollback(pending);
      return;
    }
  }
  // Le bundle embarqué est toujours le point de départ au prochain lancement.
  // Restaurer d'abord la dernière version confirmée, sans persister le chemin natif.
  const confirmed = read(CONFIRMED);
  if (current === "public" && validPath(confirmed?.path) && confirmed.version !== read(BLOCKED)) {
    try {
      await Filesystem.stat({ path: DIR + "/" + confirmed.path.split("/").pop() + "/index.html", directory: Directory.Data });
      write(PENDING, { ...confirmed, previous: "public" });
      await switchTo(confirmed.path);
      return;
    } catch {
      localStorage.removeItem(PENDING);
      localStorage.removeItem(CONFIRMED);
    }
  }
  if (!navigator.onLine) return;
  const manifestBytes = await fetchBytes(MANIFEST + "?t=" + Date.now());
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  if (typeof manifest.version !== "string" || !/^[a-zA-Z0-9._-]{1,128}$/.test(manifest.version)) throw new Error("Version OTA invalide");
  const id = await hash(manifestBytes);
  if (manifest.version === read(BLOCKED) || manifest.version === confirmed?.version) return;
  const path = await download(manifest, id);
  write(PENDING, { path, version: manifest.version, previous: current });
  await switchTo(path);
}
