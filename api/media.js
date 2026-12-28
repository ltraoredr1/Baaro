import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { applyCors, getAdminClient, requireUser, rateLimitAsync } from "./_shared.js";
import {
  detectMediaContentType,
  detectStoryMediaType,
  isCompatibleMediaMime,
  isCompatibleStoryMime,
} from "./_lib/story-media-signature.js";
import { PRIVATE_PREFIX, isPrivateStoryKey, signableKey } from "./_lib/story-private-media.js";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

const MAX_BYTES = 500 * 1024 * 1024;
const MAX_STORY_BYTES = 500 * 1024 * 1024;
const MAX_PROFILE_BYTES = 5 * 1024 * 1024;
const maxBytesForFolder = (folder) =>
  folder === "stories" ? MAX_STORY_BYTES :
  folder === "profiles" ? MAX_PROFILE_BYTES :
  MAX_BYTES;
// Les dossiers utilisés par les uploads média doivent être explicitement autorisés.
const FOLDERS = new Set([
  "profiles",
  "posts",
  "videos",
  "stories",
  "comments",
  "chat",
  "shop",
  "misc",
]);

export function getR2() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME || "baaro-media";
  if (!accountId || !accessKeyId || !secretAccessKey) throw new Error("R2 non configuré");
  return {
    bucket,
    publicBase: String(process.env.R2_PUBLIC_BASE_URL || "").replace(/\/+$/, ""),
    client: new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
      // Évite des URLs signées refusées par R2 avec les SDK récents
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    }),
  };
}

/** Bucket du fichier : les stories réservées utilisent le bucket privé (celui des Espaces). */
function getStorage(objectKey) {
  const r2 = getR2();
  if (!isPrivateStoryKey(objectKey)) {
    return { ...r2, urlFor: (key) => (r2.publicBase ? `${r2.publicBase}/${key}` : null) };
  }
  const bucket = process.env.R2_SPACE_FILES_BUCKET_NAME;
  if (!bucket || bucket === r2.bucket) throw new Error("R2_SPACE_FILES_BUCKET_NAME manquant");
  return { ...r2, bucket, publicBase: PRIVATE_PREFIX, urlFor: (key) => `${PRIVATE_PREFIX}${key}` };
}

const SIGNED_TTL = 6 * 3600;

/**
 * Liens temporaires pour les médias privés. L'autorisation vient de la RLS :
 * la lecture se fait avec le jeton du membre, pas avec la clé serveur.
 */
async function signStoryMedia(req, body) {
  const ids = [...new Set(Array.isArray(body.story_ids) ? body.story_ids.map(String) : [])]
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
    .slice(0, 100);
  if (!ids.length) return {};
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error("Clé publique Supabase manquante");
  const asUser = createClient(url, anon, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: String(req.headers.authorization || "") } },
  });
  const { data, error } = await asUser.from("stories").select("author_id, media_url, audio_url").in("id", ids);
  if (error) throw error;
  const urls = {};
  for (const row of data || []) {
    for (const ref of [row.media_url, row.audio_url]) {
      const key = signableKey(ref, row.author_id);
      if (!key) continue;
      const r2 = getStorage(key);
      urls[ref] = await getSignedUrl(r2.client, new GetObjectCommand({ Bucket: r2.bucket, Key: key }), { expiresIn: SIGNED_TTL });
    }
  }
  return urls;
}

function safeExt(value) {
  const ext = String(value || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  return ext.slice(0, 10) || "bin";
}

const MIME_BY_FOLDER = {
  profiles: new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]),
  posts: new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm", "video/quicktime", "video/x-m4v", "video/x-matroska", "video/3gpp", "video/x-msvideo", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/aac"]),
  videos: new Set(["video/mp4", "video/webm", "video/quicktime", "video/x-m4v", "video/x-matroska", "video/3gpp", "video/x-msvideo", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/aac"]),
  stories: new Set([
    "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif",
    "video/mp4", "video/webm", "video/quicktime", "application/octet-stream",
    "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav",
    "audio/ogg", "audio/webm", "audio/aac",
  ]),
  comments: new Set(["audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/aac"]),
  chat: new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm", "video/quicktime", "video/x-m4v", "video/x-matroska", "video/3gpp", "video/x-msvideo", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/aac"]),
  shop: new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]),
  misc: new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm", "video/quicktime", "video/x-m4v", "video/x-matroska", "video/3gpp", "video/x-msvideo", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/aac"]),
};

function isAllowedMedia(folder, contentType, ext) {
  const mime = String(contentType || "").split(";")[0].trim().toLowerCase();
  return Boolean(MIME_BY_FOLDER[folder]?.has(mime)) && !["html", "htm", "xhtml", "svg", "svgz"].includes(safeExt(ext));
}

/** Retire le vocal d'un commentaire supprimé, sauf s'il sert encore ailleurs. */
async function removeCommentAudio(admin, authorId, url) {
  if (!url) return false;
  try {
    const r2 = getR2();
    const prefix = `${r2.publicBase}/`;
    const objectKey = r2.publicBase && url.startsWith(prefix)
      ? url.slice(prefix.length).split(/[?#]/, 1)[0]
      : "";
    const keyMatch = objectKey.match(/^comments\/([0-9a-f-]{36})\/[a-z0-9_-]+\.[a-z0-9]{1,10}$/i);
    if (!keyMatch || keyMatch[1].toLowerCase() !== String(authorId).toLowerCase()) return false;
    const checks = await Promise.all([
      admin.from("posts").select("id").eq("media_url", url).limit(1),
      admin.from("posts").select("id").contains("media_urls", [{ url }]).limit(1),
      admin.from("videos").select("id").eq("video_url", url).limit(1),
      admin.from("video_comments").select("id").eq("audio_url", url).limit(1),
      admin.from("comments").select("id").like("text", `[vocal] ${url}%`).limit(1),
      admin.from("stories").select("id").eq("media_url", url).limit(1),
      admin.from("story_highlight_items").select("id").eq("media_url", url).limit(1),
    ]);
    const failedCheck = checks.find(({ error }) => error);
    if (failedCheck) throw failedCheck.error;
    if (checks.some(({ data }) => data?.length)) return false;
    await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
    await admin.from("media_assets").delete()
      .eq("bucket", r2.bucket).eq("object_key", objectKey).eq("owner_id", authorId);
    return true;
  } catch (cleanupError) {
    // La suppression du commentaire reste acquise; un échec média ne doit pas la masquer.
    console.warn("[media:comment audio cleanup]", cleanupError);
    return false;
  }
}

/** Décision d'un administrateur sur un commentaire signalé. */
async function moderateComment(admin, user, body) {
  const { kind, decision } = body;
  const commentId = String(body.comment_id || "");
  if (!["post", "video"].includes(kind) || !["delete", "dismiss"].includes(decision) || !/^[0-9a-f-]{36}$/i.test(commentId)) {
    return { status: 400, body: { ok: false, error: "Demande invalide" } };
  }
  const { data: profile, error: profileError } = await admin
    .from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw profileError;
  if (profile?.is_admin !== true) {
    return { status: 403, body: { ok: false, error: "Accès réservé aux administrateurs" } };
  }

  const table = kind === "post" ? "comments" : "video_comments";
  const { data: comment, error: readError } = await admin
    .from(table)
    .select(kind === "post" ? "id, author_id, text" : "id, author_id, content, audio_url")
    .eq("id", commentId)
    .maybeSingle();
  if (readError) throw readError;
  if (!comment) return { status: 404, body: { ok: false, error: "Commentaire déjà supprimé" } };

  const content = kind === "post" ? comment.text : [comment.content, comment.audio_url].filter(Boolean).join("\n");
  const { error: logError } = await admin.from("comment_moderation_log").insert({
    moderator_id: user.id,
    kind,
    comment_id: comment.id,
    author_id: comment.author_id,
    content,
    action: decision,
  });
  if (logError) throw logError;

  if (decision === "dismiss") {
    const { error } = await admin
      .from("comment_reports")
      .update({ resolved_at: new Date().toISOString() })
      .eq(kind === "post" ? "comment_id" : "video_comment_id", comment.id)
      .is("resolved_at", null);
    if (error) throw error;
    // Le commentaire masqué automatiquement redevient visible.
    const { error: showError } = await admin.from(table).update({ hidden_at: null }).eq("id", comment.id);
    if (showError) console.warn("[media:moderate_comment unhide]", showError.message || showError);
    return { status: 200, body: { ok: true } };
  }

  const { error: deleteError } = await admin.from(table).delete().eq("id", comment.id);
  if (deleteError) throw deleteError;
  // Le journal garde le texte et l’adresse du vocal ; le fichier est retiré du stockage.
  const audioUrl = kind === "post" ? /^\[vocal\]\s+(\S+)/.exec(comment.text || "")?.[1] : comment.audio_url;
  await removeCommentAudio(admin, comment.author_id, audioUrl);
  return { status: 200, body: { ok: true } };
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Méthode non autorisée" });

  const signing = req.body?.action === "sign_story_media";
  const limiter = await rateLimitAsync(req, { key: signing ? "media-sign" : "media", max: signing ? 120 : 30, windowMs: 60_000 });
  if (!limiter.ok) {
    Object.entries(limiter.headers || {}).forEach(([k, v]) => res.setHeader(k, v));
    return res.status(limiter.status).json(limiter.body);
  }

  let admin;
  try { admin = getAdminClient(); } catch { return res.status(500).json({ ok: false, error: "Configuration serveur indisponible" }); }

  let user;
  try { user = await requireUser(req, admin); }
  catch (e) { return res.status(e.status || 401).json({ ok: false, error: e.message || "Non authentifié" }); }

  const body = req.body || {};

  if (signing) {
    try {
      return res.status(200).json({ ok: true, urls: await signStoryMedia(req, body), expiresIn: SIGNED_TTL });
    } catch (e) {
      console.error("[media:sign_story_media]", e);
      return res.status(500).json({ ok: false, error: "Média indisponible" });
    }
  }

  if (body.action === "moderate_comment") {
    try {
      const result = await moderateComment(admin, user, body);
      return res.status(result.status).json(result.body);
    } catch (e) {
      console.error("[media:moderate_comment]", e);
      return res.status(500).json({ ok: false, error: "Modération impossible pour le moment" });
    }
  }

  // Suppression autorisée à l'auteur du commentaire ou au propriétaire de la vidéo.
  // Le serveur supprime aussi le vocal R2, même si son propriétaire est un autre membre.
  if (body.action === "delete_video_comment") {
    const commentId = String(body.comment_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(commentId)) {
      return res.status(400).json({ ok: false, error: "Commentaire invalide" });
    }
    try {
      const { data: comment, error: commentError } = await admin
        .from("video_comments")
        .select("id,author_id,video_id,audio_url")
        .eq("id", commentId)
        .maybeSingle();
      if (commentError) throw commentError;
      if (!comment) return res.status(404).json({ ok: false, error: "Commentaire introuvable" });

      const { data: video, error: videoError } = await admin
        .from("videos")
        .select("id,author_id")
        .eq("id", comment.video_id)
        .maybeSingle();
      if (videoError) throw videoError;
      if (comment.author_id !== user.id && video?.author_id !== user.id) {
        return res.status(403).json({ ok: false, error: "Suppression refusée" });
      }

      const { data: deleted, error: deleteError } = await admin
        .from("video_comments")
        .delete()
        .eq("id", comment.id)
        .select("id");
      if (deleteError) throw deleteError;
      if (!deleted?.length) return res.status(409).json({ ok: false, error: "Commentaire déjà supprimé" });

      const audioRemoved = await removeCommentAudio(admin, comment.author_id, comment.audio_url);
      return res.status(200).json({ ok: true, audio_removed: audioRemoved });
    } catch (e) {
      console.error("[media:delete_video_comment]", e);
      return res.status(500).json({ ok: false, error: "Suppression du commentaire impossible" });
    }
  }

  // Commentaire de publication : l'auteur du commentaire ou celui de la publication peut le retirer.
  // Le serveur supprime aussi le vocal R2, que le client ne peut pas faire.
  if (body.action === "delete_post_comment") {
    const commentId = String(body.comment_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(commentId)) {
      return res.status(400).json({ ok: false, error: "Commentaire invalide" });
    }
    try {
      const { data: comment, error: commentError } = await admin
        .from("comments")
        .select("id,author_id,post_id,text")
        .eq("id", commentId)
        .maybeSingle();
      if (commentError) throw commentError;
      if (!comment) return res.status(404).json({ ok: false, error: "Commentaire introuvable" });

      const { data: post, error: postError } = await admin
        .from("posts")
        .select("id,author_id")
        .eq("id", comment.post_id)
        .maybeSingle();
      if (postError) throw postError;
      if (comment.author_id !== user.id && post?.author_id !== user.id) {
        return res.status(403).json({ ok: false, error: "Suppression refusée" });
      }

      const { data: deleted, error: deleteError } = await admin
        .from("comments")
        .delete()
        .eq("id", comment.id)
        .select("id");
      if (deleteError) throw deleteError;
      if (!deleted?.length) return res.status(409).json({ ok: false, error: "Commentaire déjà supprimé" });

      const audioUrl = /^\[vocal\]\s+(\S+)/.exec(comment.text || "")?.[1];
      const audioRemoved = await removeCommentAudio(admin, comment.author_id, audioUrl);
      return res.status(200).json({ ok: true, audio_removed: audioRemoved });
    } catch (e) {
      console.error("[media:delete_post_comment]", e);
      return res.status(500).json({ ok: false, error: "Suppression du commentaire impossible" });
    }
  }

  // Traitement Python mutualisé dans cet endpoint pour respecter la limite Vercel.
  if (["text.analyze", "text.normalize", "text.correct", "text.rewrite", "text.translate", "text.moderate"].includes(body.task)) {
    const { BAARO_PYTHON_URL, BAARO_PYTHON_SECRET } = process.env;

    // requireUser() a déjà validé la session avec le client admin.
    // Les variables Supabase publiques ne sont donc pas un prérequis du
    // relais Python.
    if (!BAARO_PYTHON_URL || !BAARO_PYTHON_SECRET) {
      return res.status(503).json({ ok: false, error: "Python service unavailable" });
    }

    const input = body.input && typeof body.input === "object" && !Array.isArray(body.input)
      ? body.input : {};

    if (Object.keys(input).some((key) => !["text", "language"].includes(key))) {
      return res.status(400).json({ ok: false, error: "Invalid input fields" });
    }
    if (input.language !== undefined &&
        (typeof input.language !== "string" || !input.language.trim() || input.language.length > 40)) {
      return res.status(400).json({ ok: false, error: "Invalid language" });
    }

    const aiLimiter = await rateLimitAsync(req, {
      key: `python-${body.task}-${user.id}`,
      max: ["text.analyze", "text.normalize"].includes(body.task) ? 60 : 12,
      windowMs: 60_000,
    });
    if (!aiLimiter.ok) {
      Object.entries(aiLimiter.headers || {}).forEach(([k, v]) => res.setHeader(k, v));
      return res.status(aiLimiter.status).json(aiLimiter.body);
    }

    const payload = JSON.stringify({ task: body.task, input });

    if (Buffer.byteLength(payload) > 25000) {
      return res.status(413).json({ ok: false, error: "Payload too large" });
    }

    if (typeof input.text !== "string" || input.text.length > 20000) {
      return res.status(400).json({ ok: false, error: "Invalid text" });
    }

    try {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = crypto
        .createHmac("sha256", BAARO_PYTHON_SECRET)
        .update(timestamp + "." + payload)
        .digest("hex");

      const response = await fetch(
        BAARO_PYTHON_URL.replace(/\/+$/, "") + "/v1/process",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-BAARO-Timestamp": timestamp,
            "X-BAARO-Signature": signature,
          },
          body: payload,
          signal: AbortSignal.timeout(20000),
        }
      );

      const result = await response.json().catch(() => ({
        ok: false,
        error: "Invalid Python service response",
      }));
      return res.status(response.status).json(result);
    } catch (e) {
      console.error("[media:python]", e);
      return res.status(502).json({ ok: false, error: "Python processing failed" });
    }
  }

  if (!["prepare", "finalize", "discard"].includes(body.action)) {
    return res.status(400).json({ ok: false, error: "Action invalide" });
  }

  // Nettoyage compensatoire : le fichier est sur R2 mais la publication n'a pas été créée.
  if (body.action === "discard") {
    const objectKey = String(body.path || "").replace(/^\/+/, "");
    const folder = objectKey.split("/")[0];
    if (!FOLDERS.has(folder) || objectKey.includes("..") || !objectKey.startsWith(`${folder}/${user.id}/`)) {
      return res.status(400).json({ ok: false, error: "Chemin média invalide" });
    }
    try {
      const r2 = getStorage(objectKey);
      const publicUrl = r2.urlFor(objectKey);

      // Garde-fou : on ne supprime jamais un fichier déjà référencé par une
      // vidéo, une story ou un highlight (réponse réseau ambiguë après une
      // insertion réussie).
      if (publicUrl) {
        const checks = await Promise.all([
          admin.from("posts").select("id").eq("media_url", publicUrl).limit(1),
          admin.from("posts").select("id").contains("media_urls", [{ url: publicUrl }]).limit(1),
          admin.from("videos").select("id").eq("video_url", publicUrl).limit(1),
          // La couverture d'une vidéo publiée ne doit pas être supprimée non plus.
          admin.from("videos").select("id").eq("thumbnail_url", publicUrl).limit(1),
          // Colonne ajoutée par la migration des vocaux ; seuls ses dossiers sont concernés.
          ...(folder === "comments"
            ? [admin.from("video_comments").select("id").eq("audio_url", publicUrl).limit(1)]
            : []),
          admin.from("stories").select("id").eq("media_url", publicUrl).limit(1),
          admin.from("story_highlight_items").select("id").eq("media_url", publicUrl).limit(1),
          ...(folder === "stories"
            ? ["stories", "story_highlight_items", "story_replies"].map((table) =>
                admin.from(table).select("id").eq("audio_url", publicUrl).limit(1))
            : []),
        ]);
        const failedCheck = checks.find(({ error }) => error);
        if (failedCheck) throw failedCheck.error;
        if (checks.some(({ data }) => data?.length)) {
          return res.status(200).json({ ok: true, discarded: false, reason: "referenced" });
        }
      }

      await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
      await admin.from("media_assets").delete()
        .eq("bucket", r2.bucket).eq("object_key", objectKey).eq("owner_id", user.id);
      return res.status(200).json({ ok: true, discarded: true });
    } catch (e) {
      console.error("[media:discard]", e);
      return res.status(500).json({ ok: false, error: "Nettoyage média impossible" });
    }
  }

  if (body.action === "finalize") {
    const objectKey = String(body.path || "").replace(/^\/+/, "");
    const publicUrl = String(body.publicUrl || "");
    const folder = String(body.folder || objectKey.split("/")[0] || "misc");
    const size = Number(body.size);
    const mime = String(body.contentType || "application/octet-stream").slice(0, 150);
    let storageMime = mime;
    const fileName = String(body.fileName || "upload").slice(0, 255);
    if (!FOLDERS.has(folder) || !objectKey.startsWith(`${folder}/${user.id}/`) || !Number.isSafeInteger(size) || size <= 0 || size > maxBytesForFolder(folder)) {
      return res.status(400).json({ ok: false, error: "Métadonnées média invalides" });
    }
    if (!isAllowedMedia(folder, mime, objectKey.split(".").pop())) {
      return res.status(415).json({ ok: false, error: "Format de média non autorisé pour ce dossier." });
    }
    let r2;
    try {
      r2 = getStorage(objectKey);
      if (!r2.publicBase) throw new Error("R2_PUBLIC_BASE_URL manquante");
      const expectedUrl = r2.urlFor(objectKey);
      if (publicUrl !== expectedUrl) return res.status(400).json({ ok: false, error: "URL média invalide" });

      // La taille réelle R2 est autoritaire : ne pas se fier au poids déclaré par le client.
      let realSize = size;
      let head;
      try {
        head = await r2.client.send(new HeadObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
      } catch {
        return res.status(404).json({ ok: false, error: "Fichier introuvable : envoi non terminé." });
      }
      if (String(head.ContentType || "").trim().toLowerCase() !== mime.trim().toLowerCase()) {
        await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
        return res.status(415).json({ ok: false, error: "Le type du fichier ne correspond pas aux informations envoyées." });
      }
      if (Number.isSafeInteger(Number(head.ContentLength)) && Number(head.ContentLength) > 0) {
        realSize = Number(head.ContentLength);
      }
      if (realSize > maxBytesForFolder(folder)) {
        await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
        return res.status(413).json({ ok: false, error: "Fichier trop volumineux pour ce type de média." });
      }
      {
        const prefixResult = await r2.client.send(new GetObjectCommand({
          Bucket: r2.bucket,
          Key: objectKey,
          Range: "bytes=0-4095",
        }));
        const prefix = prefixResult.Body
          ? Buffer.from(await prefixResult.Body.transformToByteArray())
          : Buffer.alloc(0);
        const storyVisual = folder === "stories" && !mime.trim().toLowerCase().startsWith("audio/");
        const detectedType = storyVisual
          ? detectStoryMediaType(prefix)
          : detectMediaContentType(prefix);
        const compatible = storyVisual
          ? isCompatibleStoryMime(detectedType, mime)
          : isCompatibleMediaMime(detectedType, mime);
        if (!compatible) {
          await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
          return res.status(415).json({ ok: false, error: "Le contenu du fichier ne correspond pas à un format média pris en charge." });
        }
        if (mime.toLowerCase() === "application/octet-stream") storageMime = detectedType;
      }

      const row = {
        owner_id: user.id, provider: "cloudflare-r2", bucket: r2.bucket, folder, object_key: objectKey,
        public_url: expectedUrl, mime_type: storageMime, byte_size: realSize, original_name: fileName,
        status: "ready", updated_at: new Date().toISOString(),
      };
      const ASSET_COLUMNS = "id,owner_id,provider,bucket,folder,object_key,public_url,mime_type,byte_size,original_name,status,created_at,updated_at";
      // insert (et non upsert) : ne dépend d'aucun index unique (bucket, object_key).
      // Si finalize est rejoué et qu'une contrainte unique existe (23505), on relit la ligne.
      let { data, error } = await admin.from("media_assets").insert(row).select(ASSET_COLUMNS).single();
      if (error && error.code === "23505") {
        const existing = await admin.from("media_assets").select(ASSET_COLUMNS)
          .eq("bucket", r2.bucket).eq("object_key", objectKey).eq("owner_id", user.id).maybeSingle();
        if (existing.error || !existing.data) throw error;
        data = existing.data;
        error = null;
      }
      if (error) throw error;
      return res.status(200).json({ ok: true, asset: data });
    } catch (e) {
      // Si l’enregistrement échoue avant toute référence, supprimer l’objet
      // immédiatement pour éviter un orphelin R2. En cas de réponse ambiguë,
      // la présence de media_assets fait foi.
      try {
        if (r2 && objectKey) {
          const { data: refs, error: refError } = await admin
            .from("media_assets").select("id")
            .eq("bucket", r2.bucket).eq("object_key", objectKey).limit(1);
          if (!refError && !refs?.length) {
            await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey }));
          }
        }
      } catch (cleanupError) {
        console.warn("[media:finalize cleanup]", cleanupError);
      }
      console.error("[media:finalize]", e);
      return res.status(500).json({ ok: false, error: "Impossible d'enregistrer les métadonnées média", code: e?.code || null });
    }
  }

  const folder = String(body.folder || "misc");
  const size = Number(body.size);
  if (!FOLDERS.has(folder) || !Number.isSafeInteger(size) || size <= 0 || size > maxBytesForFolder(folder)) {
    return res.status(400).json({ ok: false, error: "Paramètres média invalides" });
  }

  if (!isAllowedMedia(folder, body.contentType, body.extension)) {
    return res.status(415).json({ ok: false, error: "Format de média non autorisé pour ce dossier." });
  }

  try {
    const contentType = String(body.contentType || "application/octet-stream").trim().slice(0, 150);
    const ext = safeExt(body.extension);
    const prefix = body.private === true && folder === "stories" ? "private-" : "";
    const key = `${folder}/${user.id}/${prefix}${crypto.randomUUID()}.${ext}`;
    const r2 = getStorage(key);
    if (!r2.publicBase) throw new Error("R2_PUBLIC_BASE_URL manquante");
    const command = new PutObjectCommand({
      Bucket: r2.bucket,
      Key: key,
      ContentType: contentType,
      // Taille signée : R2 refuse un fichier plus gros ou plus petit que déclaré.
      ContentLength: size,
      Metadata: { "baaro-user-id": user.id },
    });
    // Lien valable plus longtemps pour les gros fichiers (connexion lente = envoi long).
    const expiresIn = size > 50 * 1024 * 1024 ? 3600 : 900;
    const uploadUrl = await getSignedUrl(r2.client, command, {
      expiresIn,
      signableHeaders: new Set(["content-length"]),
    });
    return res.status(200).json({
      ok: true,
      uploadUrl,
      path: key,
      publicUrl: r2.urlFor(key),
    });
  } catch (e) {
    console.error("[media]", e);
    const missingPrivate = String(e?.message || "").startsWith("R2_SPACE_FILES_BUCKET_NAME");
    return res.status(500).json({ ok: false, error: missingPrivate ? "Stockage privé non configuré : publie en « Tout le monde »." : "Service média indisponible" });
  }
}
