import {
  getAdminClient,
  requireUser,
  applyCors,
  getBearerToken,
  getSessionIdFromToken,
} from "./_shared.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;

  if (req.method !== "GET" && req.method !== "DELETE") {
    return res.status(405).json({ error: "Méthode non autorisée" });
  }

  let admin;
  try {
    admin = getAdminClient();
  } catch {
    return res.status(503).json({ error: "Service de sécurité indisponible" });
  }

  let user;
  try {
    user = await requireUser(req, admin);
  } catch (error) {
    return res.status(error.status || 401).json({
      error: error.message || "Authentification impossible",
      code: error.code || null,
    });
  }

  const currentSessionId = getSessionIdFromToken(getBearerToken(req));
  if (!currentSessionId) {
    return res.status(401).json({ error: "Session invalide" });
  }

  if (req.method === "GET") {
    const now = new Date().toISOString();
    const { error: heartbeatError } = await admin
      .from("baaro_device_sessions")
      .update({ last_seen: now })
      .eq("session_id", currentSessionId)
      .eq("user_id", user.id)
      .is("revoked_at", null);

    if (heartbeatError) {
      return res.status(503).json({ error: "Actualisation des sessions impossible" });
    }

    const { data, error } = await admin
      .from("baaro_device_sessions")
      .select("session_id,device_label,platform,user_agent,first_seen,last_seen,revoked_at")
      .eq("user_id", user.id)
      .order("last_seen", { ascending: false })
      .limit(30);

    if (error) {
      return res.status(503).json({ error: "Liste des appareils indisponible" });
    }

    return res.status(200).json({
      ok: true,
      currentSessionId,
      sessions: data || [],
    });
  }

  const targetId = String(req.body?.sessionId || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) {
    return res.status(400).json({ error: "Identifiant de session invalide" });
  }

  const { data, error } = await admin
    .from("baaro_device_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("session_id", targetId)
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .select("session_id")
    .maybeSingle();

  if (error) {
    return res.status(503).json({ error: "Révocation impossible" });
  }

  if (!data) {
    const { data: existing, error: readError } = await admin
      .from("baaro_device_sessions")
      .select("session_id")
      .eq("session_id", targetId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (readError || !existing) {
      return res.status(404).json({ error: "Session introuvable" });
    }
  }

  return res.status(200).json({
    ok: true,
    revoked: true,
    current: targetId === currentSessionId,
  });
}
