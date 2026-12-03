import { randomInt } from "node:crypto";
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


/** GET /api/referral?code=XXX ou rewrite /api/invite/:code → rejoindre un groupe */
async function handleGroupInvite(admin, user, code, res) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized || normalized.length < 4 || normalized.length > 32) {
    return jsonError(res, 400, "Code d'invitation invalide");
  }

  const { data: invite, error: invErr } = await admin
    .from("group_invites")
    .select("id, group_id, code, max_uses, uses, expires_at")
    .eq("code", normalized)
    .maybeSingle();

  if (invErr) console.error("[referral/invite] group_invites", invErr);

  if (invite?.group_id) {
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      return jsonError(res, 410, "Code expiré");
    }
    if (invite.max_uses > 0 && Number(invite.uses || 0) >= Number(invite.max_uses)) {
      return jsonError(res, 410, "Code déjà utilisé au maximum");
    }

    const { data: group } = await admin
      .from("groups")
      .select("id, name")
      .eq("id", invite.group_id)
      .maybeSingle();

    const { error: e1 } = await admin.from("group_members").upsert(
      { group_id: invite.group_id, user_id: user.id, role: "member" },
      { onConflict: "group_id,user_id" }
    );
    if (e1) {
      await admin.from("group_members").upsert(
        { group_id: invite.group_id, id: user.id, role: "member" },
        { onConflict: "group_id,id" }
      );
    }

    await admin
      .from("group_invites")
      .update({ uses: Number(invite.uses || 0) + 1 })
      .eq("id", invite.id);

    return res.status(200).json({
      ok: true,
      group_id: invite.group_id,
      group_name: group?.name || "le groupe",
    });
  }

  const { data: room } = await admin
    .from("debate_rooms")
    .select("id, title, invite_code, status")
    .ilike("invite_code", normalized)
    .in("status", ["active", "paused"])
    .maybeSingle();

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

/** Page /p-<id> : l'application avec un aperçu (WhatsApp, Facebook...). */
async function renderSharePreview(req, res) {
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

  let title = "Publication sur BAARO";
  let description = "Découvre cette publication sur BAARO.";
  let image = `${site}/icon-512.png`;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (/^[0-9a-f-]{36}$/i.test(id) && supabaseUrl && anonKey) {
    try {
      // Clé anonyme : seules les publications publiques sont lisibles.
      const response = await fetch(
        `${supabaseUrl}/rest/v1/posts?id=eq.${id}&select=*,profiles:author_id(display_name,is_private)`,
        { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }, signal: AbortSignal.timeout(4000) }
      );
      const post = response.ok ? (await response.json())[0] : null;
      if (post && post.profiles?.is_private !== true && (post.audience || "public") === "public") {
        const author = post.is_shadow ? "Ombre" : post.profiles?.display_name || "Un membre";
        title = `${author} sur BAARO`;
        const text = String(post.text || "").replace(/\s+/g, " ").trim();
        if (text) description = text.slice(0, 180);
        const media = Array.isArray(post.media_urls) && post.media_urls.length
          ? post.media_urls
          : [{ url: post.media_url, type: post.media_type }];
        const picture = media.find((m) =>
          /^https:\/\//i.test(m?.url || "") &&
          (/image|photo/i.test(m.type || "") || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(m.url))
        );
        if (picture) image = picture.url;
      }
    } catch (e) {
      console.warn("[share] aperçu", e?.message || e);
    }
  }

  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const tags = [
    ["property", "og:type", "article"],
    ["property", "og:site_name", "BAARO"],
    ["property", "og:title", title],
    ["property", "og:description", description],
    ["property", "og:image", image],
    ["property", "og:url", `${site}/p-${id}`],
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
  const inviteCode =
    (req.query && (req.query.code || req.query.invite)) ||
    (req.body && (req.body.code || req.body.invite_code));
  if (req.method === "GET" && inviteCode) {
    try {
      return await handleGroupInvite(admin, user, inviteCode, res);
    } catch (e) {
      console.error("Erreur invite groupe :", e);
      return jsonError(res, 500, "Erreur serveur");
    }
  }

  if (req.method === "POST") {
    const body = req.body || {};
    try {
      if (body.action === "group-invite") {
        return await handleGroupInvite(admin, user, body.code || body.invite_code, res);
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
