// Identifiant d'appareil persistant - anti-abus
const KEY = "baaro:device_id";
let memoryDeviceId = null;

function isValidId(id) {
  return typeof id === "string"
    && id.length >= 1
    && id.length <= 200
    && !/[\\u0000-\\u001f\\u007f]/.test(id);
}

function generateId() {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      return "dev-" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {}

  return `dev-${Date.now()}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

export function getDeviceId() {
  if (memoryDeviceId) return memoryDeviceId;

  try {
    const stored = localStorage.getItem(KEY);
    if (isValidId(stored)) {
      memoryDeviceId = stored;
      return memoryDeviceId;
    }

    const id = generateId();
    memoryDeviceId = id;

    try {
      localStorage.setItem(KEY, id);
    } catch {}

    return id;
  } catch {
    // Stockage indisponible : conserver le même ID pendant toute la session.
    memoryDeviceId = generateId();
    return memoryDeviceId;
  }
}
