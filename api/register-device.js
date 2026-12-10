/**
 * Enregistrement appareil ↔ compte.
 * Schéma: device_accounts(device_id, id) où id = auth.users.id
 * Pas de colonne user_id (identité unique = id).
 */
import { getAdminClient, requireUser, applyCors, rateLimitAsync } from "./_shared.js";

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

    return res.status(200).json({
      ok: true,
      allowed: true,
      accountCount,
      maxAccounts: MAX_ACCOUNTS_PER_DEVICE,
      message: null,
    });
  } catch (e) {
    console.error("[register-device]", e);
    return res.status(500).json({ error: e.message || "Erreur serveur" });
  }
}
