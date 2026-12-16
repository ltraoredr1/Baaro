import { randomInt } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getAdminClient, requireUser, rateLimitAsync, applyCors } from "./_shared.js";

const REFERRER_REWARD = 25; // pts pour le parrain
const REFERRED_REWARD = 15; // pts pour le filleul
const CODE_PREFIX = "BAARO";

function jsonError(res, status, message) {
  return res.status(status).json({ error: message });
}

function isAnonymous(user) {
  return user?.is_anonymous === true;
}

/** Génère un code court unique (ex: BAARO-A7K2M9) */
function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let part = "";
  for (let i = 0; i < 6; i++) {
    part += chars[randomInt(0, chars.length)];
  }
  return `${CODE_PREFIX}-${part}`;
}

async function ensureReferralCode(admin, userId) {
  const { data: profile } = await admin
    .from("profiles")
    .select("referral_code")
    .eq("id", userId)
    .maybeSingle();

  if (profile?.referral_code) {
    return profile.referral_code;
  }

  // Essaye jusqu'à 5 fois en cas de collision
  for (let i = 0; i < 5; i++) {
    const code = generateCode();
    const { data, error } = await admin
      .from("profiles")
      .update({ referral_code: code })
      .eq("id", userId)
      .is("referral_code", null)
      .select("referral_code")
      .maybeSingle();

    if (!error && data?.referral_code) return data.referral_code;

    // Si déjà un code (race), on relit
    const { data: again } = await admin
      .from("profiles")
      .select("referral_code")
      .eq("id", userId)
      .maybeSingle();
    if (again?.referral_code) return again.referral_code;
  }

  throw new Error("Impossible de générer un code de parrainage");
}

/** GET mon code + stats */
async function handleGetMyCode(admin, user, res) {
  if (isAnonymous(user)) {
    return res.status(200).json({
      ok: true,
      isAnonymous: true,
      code: null,
      link: null,
      stats: { count: 0, totalPts: 0 },
      message: "Créez un compte pour obtenir un code de parrainage",
    });
  }

  const code = await ensureReferralCode(admin, user.id);
  const base =
    process.env.PUBLIC_APP_URL ||
    process.env.VITE_API_BASE_URL ||
    "https://baaro.app";
  const link = `${base.replace(/\/$/, "")}/?ref=${code}`;

  const { data: rewards } = await admin
    .from("referral_rewards")
    .select("pts_referrer")
    .eq("referrer_id", user.id);

  const count = (rewards || []).length;
  const totalPts = (rewards || []).reduce(
    (s, r) => s + Number(r.pts_referrer || 0),
    0
  );

  return res.status(200).json({
    ok: true,
    isAnonymous: false,
    code,
    link,
    stats: { count, totalPts },
  });
}

/**
 * Appliquer un code de parrainage (appelé une fois par le filleul).
 * Body: { code: "BAARO-XXXXXX" }
 */
async function handleApply(admin, user, body, res) {
  if (isAnonymous(user)) {
    return jsonError(res, 403, "Créez un compte pour utiliser un code de parrainage");
  }

  const code = String(body.code || "")
    .trim()
    .toUpperCase();
  if (!code || code.length < 6) {
    return jsonError(res, 400, "Code de parrainage invalide");
  }

  // Déjà parrainé ?
  const { data: me } = await admin
    .from("profiles")
    .select("referred_by, referral_code")
    .eq("id", user.id)
    .maybeSingle();

  if (me?.referred_by) {
    return jsonError(res, 409, "Vous avez déjà utilisé un code de parrainage");
  }

  // Trouver le parrain
  const { data: referrer } = await admin
    .from("profiles")
    .select("id, referral_code")
    .eq("referral_code", code)
    .maybeSingle();

  if (!referrer) {
    return jsonError(res, 404, "Code de parrainage introuvable");
  }

  if (referrer.id === user.id) {
    return jsonError(res, 400, "Vous ne pouvez pas utiliser votre propre code");
  }

  try {
    const { data, error } = await admin.rpc("apply_referral_reward", {
      p_referrer_id: referrer.id,
      p_referred_id: user.id,
      p_code: code,
      p_referrer_pts: REFERRER_REWARD,
      p_referred_pts: REFERRED_REWARD,
    });
    if (error) throw error;
    return res.status(200).json({ ok: true, reward: data?.reward || null });
  } catch (e) {
    const msg = String(e.message || e);
    if (msg.includes("REFERRAL_ALREADY_APPLIED")) return jsonError(res, 409, "Vous avez déjà utilisé un code de parrainage");
    if (msg.includes("INVALID_REFERRAL_CODE")) return jsonError(res, 404, "Code de parrainage introuvable");
    console.error("referral apply:", e);
    return jsonError(res, 500, "Erreur application parrainage");
  }
}


function getUserClient(req) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const authorization = req.headers.authorization || "";
  if (!url || !anonKey || !authorization.startsWith("Bearer ")) return null;
  return createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** GET /api/referral?code=XXX ou rewrite /api/invite/:code → rejoindre un groupe */
async function handleGroupInvite(admin, userClient, code, res) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized || normalized.length < 4 || normalized.length > 32) {
    return jsonError(res, 400, "Code d'invitation invalide");
  }

  const { data: invite, error: invErr } = await admin
    .from("group_invites")
    .select("id, group_id, code, max_uses, uses, expires_at")
    .eq("code", normalized)
    .maybeSingle();

  if (invErr) throw invErr;

  if (invite?.group_id) {
    if (!userClient) return jsonError(res, 503, "Connexion sécurisée indisponible");
    const { data: joined, error: joinError } = await userClient.rpc("join_community_group", {
      p_group: null,
      p_code: normalized,
    });
    if (joinError) {
      const message = String(joinError.message || joinError);
      if (message.includes("Invitation invalide ou expirée")) return jsonError(res, 410, "Code invalide ou expiré");
      if (message.includes("Accès refusé")) return jsonError(res, 403, "Accès refusé à ce groupe");
      if (message.includes("Non authentifié")) return jsonError(res, 401, "Connexion requise");
      throw joinError;
    }
    if (!joined?.ok || !joined.group_id) throw new Error("Réponse RPC d'invitation invalide");

    const { data: group, error: groupError } = await admin
      .from("groups")
      .select("id, name")
      .eq("id", joined.group_id)
      .maybeSingle();
    if (groupError) throw groupError;

    return res.status(200).json({
      ok: true,
      group_id: joined.group_id,
      group_name: group?.name || "le groupe",
      already_member: Boolean(joined.already_member),
    });
  }

  const { data: room, error: roomError } = await admin
    .from("debate_rooms")
    .select("id, title, invite_code, status")
    .ilike("invite_code", normalized)
    .in("status", ["active", "paused"])
    .maybeSingle();
  if (roomError) throw roomError;

  if (room?.id) {
    return res.status(200).json({
      ok: true,
      group_id: room.id,
      group_name: room.title || "Live BAARO",
      type: "debate",
    });
  }

  return jsonError(res, 404, "Code invalide");
}

const RELEASES = "https://github.com/ltraoredr1/Baaro/releases";

/** Redirige vers l'APK de la dernière version publiée, sinon vers la page des versions. */
async function redirectToAndroidApk(res) {
  let target = `${RELEASES}/latest`;
  try {
    const response = await fetch("https://api.github.com/repos/ltraoredr1/Baaro/releases/latest", {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "baaro-web" },
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const release = await response.json();
      const apk = release.assets?.find((a) => /^baaro-v\d+\.\d+\.\d+\.apk$/.test(a.name));
      if (apk?.browser_download_url?.startsWith(`${RELEASES}/download/`)) target = apk.browser_download_url;
    }
  } catch (error) {
    console.error("[android-download]", error?.message);
  }
  res.writeHead(302, { Location: target });
  return res.end();
}

const SHARE_KINDS = {
  p: { noun: "Publication", ogType: "article", query: (id) => `posts?id=eq.${id}&select=*,profiles:author_id(display_name,is_private,restricted)` },
  v: { noun: "Vidéo", ogType: "video.other", query: (id) => `videos?id=eq.${id}&select=id,title,description,thumbnail_url,visibility,profiles:author_id(display_name,is_private,restricted)` },
  s: { noun: "Story", ogType: "article", query: (id) => `stories?id=eq.${id}&select=id,author_id,caption,media_type,media_url,visibility,publish_at,expires_at` },
};

const isImageUrl = (url, type) =>
  /^https:\/\//i.test(url || "") && (/image|photo/i.test(type || "") || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url));

/** Résumé public d'un contenu partagé (clé anonyme : seul ce que la RLS laisse voir). */
async function loadSharePreview(kind, id, site, supabaseUrl, anonKey) {
  const out = {
    title: `${SHARE_KINDS[kind].noun} sur BAARO`,
    description: "Découvre ce contenu sur BAARO.",
    image: `${site}/icon-512.png`,
  };
  const get = async (path) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      signal: AbortSignal.timeout(4000),
    });
    return response.ok ? (await response.json())[0] || null : null;
  };
  const clean = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
  const row = await get(SHARE_KINDS[kind].query(id));
  if (!row) return out;

  let author = row.profiles;
  if (kind === "s") {
    const now = Date.now();
    const live = (!row.expires_at || Date.parse(row.expires_at) > now) &&
      (!row.publish_at || Date.parse(row.publish_at) <= now);
    if (!live || (row.visibility && row.visibility !== "public")) return out;
    author = await get(`profiles?id=eq.${row.author_id}&select=display_name,is_private,restricted`);
  }
  if (author?.is_private === true || author?.restricted === true) return out;

  if (kind === "p") {
    if ((row.audience || "public") !== "public") return out;
    const media = Array.isArray(row.media_urls) && row.media_urls.length
      ? row.media_urls : [{ url: row.media_url, type: row.media_type }];
    const picture = media.find((m) => isImageUrl(m?.url, m?.type));
    out.title = `${row.is_shadow ? "Ombre" : author?.display_name || "Un membre"} sur BAARO`;
    if (clean(row.text, 180)) out.description = clean(row.text, 180);
    if (picture) out.image = picture.url;
  } else if (kind === "v") {
    if (row.visibility && !["public", "unlisted"].includes(row.visibility)) return out;
    out.title = clean(row.title, 90) || `Vidéo de ${author?.display_name || "un membre"} sur BAARO`;
    if (clean(row.description, 180)) out.description = clean(row.description, 180);
    if (isImageUrl(row.thumbnail_url, "image")) out.image = row.thumbnail_url;
  } else {
    out.title = `Story de ${author?.display_name || "un membre"} sur BAARO`;
    if (clean(row.caption, 180)) out.description = clean(row.caption, 180);
    if (isImageUrl(row.media_url, row.media_type)) out.image = row.media_url;
  }
  return out;
}

/** Pages /p-<id>, /v-<id>, /s-<id> : l'application avec un aperçu (WhatsApp, Facebook...). */
async function renderSharePreview(req, res) {
  const kind = SHARE_KINDS[req.query?.kind] ? req.query.kind : "p";
  const id = String(req.query?.id || "");
  const site = (process.env.PUBLIC_APP_URL || "https://baaro-xi.vercel.app").replace(/\/$/, "");
  let html;
  try {
    const page = await fetch(`${site}/index.html`, { signal: AbortSignal.timeout(5000) });
    if (!page.ok) throw new Error(`index ${page.status}`);
    html = await page.text();
  } catch (e) {
    console.error("[share] index", e?.message || e);
    return res.status(502).send("BAARO est momentanément indisponible. Réessayez.");
  }

  let preview = {
    title: `${SHARE_KINDS[kind].noun} sur BAARO`,
    description: "Découvre ce contenu sur BAARO.",
    image: `${site}/icon-512.png`,
  };
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (/^[0-9a-f-]{36}$/i.test(id) && supabaseUrl && anonKey) {
    try {
      preview = await loadSharePreview(kind, id, site, supabaseUrl, anonKey);
    } catch (e) {
      console.warn("[share] aperçu", e?.message || e);
    }
  }

  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const tags = [
    ["property", "og:type", SHARE_KINDS[kind].ogType],
    ["property", "og:site_name", "BAARO"],
    ["property", "og:title", preview.title],
    ["property", "og:description", preview.description],
    ["property", "og:image", preview.image],
    ["property", "og:url", `${site}/${kind}-${id}`],
    ["name", "twitter:card", "summary_large_image"],
  ].map(([attr, key, value]) => `<meta ${attr}="${key}" content="${esc(value)}" />`).join("\n");

  html = html
    .replace(/<meta\s+(?:property="og:|name="twitter:)[^>]*>/g, "")
    .replace("</head>", () => `${tags}\n</head>`);

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60");
  return res.status(200).send(html);
}

export default async function handler(req, res) {
  if (req.method === "GET" && req.query?.route === "android") return redirectToAndroidApk(res);
  if (req.method !== "POST" && req.query?.route === "share") return renderSharePreview(req, res);
  if (applyCors(req, res)) return;

  if (req.method !== "GET" && req.method !== "POST") {
    return jsonError(res, 405, "Méthode non autorisée");
  }

  const limit = await rateLimitAsync(req, { key: "referral", max: 20, windowMs: 60_000 });
  if (!limit.ok) {
    Object.entries(limit.headers || {}).forEach(([k, v]) => res.setHeader(k, v));
    return res.status(limit.status).json(limit.body);
  }

  let admin;
  try {
    admin = getAdminClient();
  } catch (e) {
    return jsonError(res, 500, e.message);
  }

  let user;
  try {
    user = await requireUser(req, admin);
  } catch (e) {
    return jsonError(res, e.status || 401, e.message);
  }

  // Invite groupe / live : GET ?code= ou POST { action: "group-invite", code }
  const userClient = getUserClient(req);
  const inviteCode =
    (req.query && (req.query.code || req.query.invite)) ||
    (req.body && (req.body.code || req.body.invite_code));
  if (req.method === "GET" && inviteCode) {
    try {
      return await handleGroupInvite(admin, userClient, inviteCode, res);
    } catch (e) {
      console.error("Erreur invite groupe :", e);
      return jsonError(res, 500, "Erreur serveur");
    }
  }

  if (req.method === "POST") {
    const body = req.body || {};
    try {
      if (body.action === "group-invite") {
        return await handleGroupInvite(admin, userClient, body.code || body.invite_code, res);
      }
      if (body.action === "my-code") return await handleGetMyCode(admin, user, res);
      if (body.action === "apply") return await handleApply(admin, user, body, res);
      return jsonError(res, 400, "Action inconnue (my-code | apply | group-invite)");
    } catch (e) {
      console.error("Erreur /api/referral :", e);
      return jsonError(res, 500, "Erreur serveur");
    }
  }

  return jsonError(res, 400, "Précisez code (GET) ou action (POST)");
}
