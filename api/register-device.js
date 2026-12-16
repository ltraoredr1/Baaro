/**
 * Enregistrement appareil ↔ compte.
 * Schéma: device_accounts(device_id, id) où id = auth.users.id
 * Pas de colonne user_id (identité unique = id).
 */
import {
  getAdminClient, requireUser, applyCors, rateLimitAsync,
  getBearerToken, getSessionIdFromToken,
} from "./_shared.js";

const MAX_ACCOUNTS_PER_DEVICE = 3;

export default async function handler(req, res) {
  if (applyCors(req, res)) return;

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Méthode non autorisée" });
  }

  const limit = await rateLimitAsync(req, {
    key: "register-device",
    max: 10,
    windowMs: 60_000,
  });

  if (!limit.ok) {
    Object.entries(limit.headers || {}).forEach(([key, value]) => {
      res.setHeader(key, value);
    });
    return res.status(limit.status).json(limit.body);
  }

  let admin;
  try {
    admin = getAdminClient();
  } catch (error) {
    console.error("Erreur client Supabase :", error);
    return res.status(500).json({ error: "Configuration serveur indisponible" });
  }

  let user;
  try {
    user = await requireUser(req, admin);
  } catch (error) {
    return res.status(error.status || 401).json({
      error: error.message || "Utilisateur non authentifié",
    });
  }

  const { deviceId } = req.body || {};
  if (
    typeof deviceId !== "string" ||
    deviceId.trim().length === 0 ||
    deviceId.length > 200
  ) {
    return res.status(400).json({ error: "deviceId invalide" });
  }

  const normalizedDeviceId = deviceId.trim();

  try {
    const { data: quota, error: quotaError } = await admin.rpc(
      "register_device_account_limited",
      { p_user_id: user.id, p_device_id: normalizedDeviceId }
    );
    if (quotaError) {
      console.error("Erreur quota appareil :", quotaError);
      return res.status(500).json({ error: "Impossible de vérifier la limite" });
    }

    const accountCount = Number(quota?.account_count || 0);
    if (!quota?.allowed) {
      return res.status(403).json({
        ok: false,
        allowed: false,
        accountCount,
        maxAccounts: MAX_ACCOUNTS_PER_DEVICE,
        error: `Limite atteinte : max ${MAX_ACCOUNTS_PER_DEVICE} comptes par appareil`,
      });
    }

    const sessionId = getSessionIdFromToken(getBearerToken(req));
    if (!sessionId) {
      return res.status(401).json({ ok: false, error: "Session invalide" });
    }

    const userAgent = String(req.headers["user-agent"] || "").slice(0, 300);
    const platform = /android/i.test(userAgent) ? "Android"
      : /iphone|ipad|ios/i.test(userAgent) ? "iOS"
      : /windows/i.test(userAgent) ? "Windows"
      : /macintosh|mac os/i.test(userAgent) ? "macOS"
      : /linux/i.test(userAgent) ? "Linux"
      : "Autre";

    const now = new Date().toISOString();
    const { data: previous, error: lookupError } = await admin
      .from("baaro_device_sessions")
      .select("first_seen")
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (lookupError && !["42P01", "PGRST205"].includes(lookupError.code)) {
      console.error("[register-device] Lecture session impossible:", lookupError);
      return res.status(503).json({ ok: false, error: "Suivi de session indisponible" });
    }

    if (!lookupError) {
      const { error: sessionError } = await admin
        .from("baaro_device_sessions")
        .upsert({
          session_id: sessionId,
          user_id: user.id,
          device_id: normalizedDeviceId,
          device_label: platform,
          platform,
          user_agent: userAgent,
          first_seen: previous?.first_seen || now,
          last_seen: now,
        }, { onConflict: "session_id" });

      if (sessionError) {
        console.error("[register-device] Enregistrement session impossible:", sessionError);
        return res.status(503).json({ ok: false, error: "Enregistrement de session impossible" });
      }
    }

    return res.status(200).json({
      ok: true,
      allowed: true,
      accountCount,
      maxAccounts: MAX_ACCOUNTS_PER_DEVICE,
      sessionTracking: !lookupError,
      message: null,
    });
  } catch (e) {
    console.error("[register-device]", e);
    return res.status(500).json({ error: e.message || "Erreur serveur" });
  }
}
