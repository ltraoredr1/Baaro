import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "node:crypto";
import { applyCors, getAdminClient, rateLimitAsync, requireUser } from "../_shared.js";

const MAX_BYTES = 25 * 1024 * 1024;
const SIGNED_SECONDS = 5 * 60;
const DAILY_UPLOADS_PER_USER = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID_RE.test(String(value || ""));
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isMissingObject(error) {
  return error?.name === "NotFound"
    || error?.name === "NoSuchKey"
    || error?.$metadata?.httpStatusCode === 404;
}

function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
const ALLOWED_TYPES = new Set([
  "application/pdf",
  "application/zip",
  "application/x-zip-compressed",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
  "audio/aac",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

function privateStorage() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_SPACE_FILES_BUCKET_NAME;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    const error = new Error("Stockage privé des fichiers d’espace non configuré");
    error.status = 503;
    throw error;
  }
  return {
    bucket,
    client: new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    }),
  };
}

function cleanName(value) {
  const name = String(value || "fichier")
    .normalize("NFC")
    .replace(/[\\/\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 255);
  return name || "fichier";
}

function cleanMime(value) {
  return String(value || "application/octet-stream")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

function buildKey(groupId, userId, fileName) {
  const ext = fileName.includes(".")
    ? fileName.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10)
    : "bin";
  return `space-files/${groupId}/${userId}/${crypto.randomUUID()}.${ext || "bin"}`;
}

async function assertMembership(admin, userId, groupId, channelId) {
  if (!isUuid(groupId) || !isUuid(channelId)) throw httpError(400, "Espace ou canal invalide");
  const { data: channel, error: channelError } = await admin
    .from("channels")
    .select("id,group_id")
    .eq("id", channelId)
    .maybeSingle();
  if (channelError) throw channelError;
  if (!channel || channel.group_id !== groupId) {
    const error = new Error("Canal d’espace invalide");
    error.status = 404;
    throw error;
  }

  const { data: group, error: groupError } = await admin
    .from("groups")
    .select("id,owner_id")
    .eq("id", groupId)
    .maybeSingle();
  if (groupError) throw groupError;
  if (!group) {
    const error = new Error("Espace introuvable");
    error.status = 404;
    throw error;
  }
  if (group.owner_id === userId) return;

  const { data: member, error: memberError } = await admin
    .from("group_members")
    .select("user_id")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (memberError) throw memberError;
  if (!member) {
    const error = new Error("Accès réservé aux membres de l’espace");
    error.status = 403;
    throw error;
  }
}

function errorResponse(res, error) {
  const status = Number(error?.status) || 500;
  if (status >= 500) console.error("[space-files]", error?.message || error);
  return res.status(status).json({
    ok: false,
    error: status >= 500 ? "Service de fichiers temporairement indisponible" : error.message,
  });
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Méthode non autorisée" });
  }

  const limiter = await rateLimitAsync(req, { key: "space-files", max: 40, windowMs: 60_000 });
  if (!limiter.ok) {
    Object.entries(limiter.headers || {}).forEach(([key, value]) => res.setHeader(key, value));
    return res.status(limiter.status).json(limiter.body);
  }

  let admin;
  let user;
  try {
    admin = getAdminClient();
    user = await requireUser(req, admin);
  } catch (error) {
    return errorResponse(res, error);
  }

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body
    : {};

  try {
    const storage = privateStorage();
    const action = String(body.action || "");

    if (action === "prepare") {
      const groupId = String(body.groupId || "");
      const channelId = String(body.channelId || "");
      const fileName = cleanName(body.fileName);
      const mimeType = cleanMime(body.mimeType);
      const byteSize = Number(body.byteSize);
      if (!isUuid(groupId) || !isUuid(channelId) || !Number.isInteger(byteSize) || byteSize < 1 || byteSize > MAX_BYTES) {
        return res.status(400).json({ ok: false, error: "Fichier trop volumineux ou informations invalides" });
      }
      if (!ALLOWED_TYPES.has(mimeType)) {
        return res.status(415).json({ ok: false, error: "Format de fichier non pris en charge" });
      }
      await assertMembership(admin, user.id, groupId, channelId);
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { count: recentCount, error: quotaError } = await admin
        .from("community_space_files")
        .select("id", { count: "exact", head: true })
        .eq("uploaded_by", user.id)
        .gte("created_at", since);
      if (quotaError) throw quotaError;
      if ((recentCount || 0) >= DAILY_UPLOADS_PER_USER) {
        return res.status(429).json({ ok: false, error: "Limite quotidienne de fichiers atteinte. Réessaie demain." });
      }
      const objectKey = buildKey(groupId, user.id, fileName);
      const uploadUrl = await getSignedUrl(
        storage.client,
        new PutObjectCommand({
          Bucket: storage.bucket,
          Key: objectKey,
          ContentType: mimeType,
          ContentLength: byteSize,
        }),
        { expiresIn: 15 * 60, signableHeaders: new Set(["content-length"]) }
      );
      return res.status(200).json({ ok: true, uploadUrl, objectKey, maxBytes: MAX_BYTES });
    }

    if (action === "finalize") {
      const groupId = String(body.groupId || "");
      const channelId = String(body.channelId || "");
      const objectKey = String(body.objectKey || "");
      const fileName = cleanName(body.fileName);
      const mimeType = cleanMime(body.mimeType);
      const byteSize = Number(body.byteSize);
      await assertMembership(admin, user.id, groupId, channelId);
      const keyPrefix = `space-files/${groupId}/${user.id}/`;
      if (!objectKey.startsWith(keyPrefix) || objectKey.length > 300 || objectKey.includes("..") || !Number.isInteger(byteSize) || byteSize < 1 || byteSize > MAX_BYTES || !ALLOWED_TYPES.has(mimeType)) {
        return res.status(400).json({ ok: false, error: "Informations de fichier invalides" });
      }

      let head;
      try {
        head = await storage.client.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: objectKey }));
      } catch (headError) {
        if (isMissingObject(headError)) {
          return res.status(400).json({ ok: false, error: "Fichier introuvable : le transfert n’a pas abouti" });
        }
        throw headError;
      }
      const actualSize = Number(head.ContentLength || 0);
      const actualType = cleanMime(head.ContentType);
      if (actualSize !== byteSize || actualSize > MAX_BYTES || actualType !== mimeType) {
        await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: objectKey })).catch(() => {});
        return res.status(400).json({ ok: false, error: "Le fichier reçu ne correspond pas aux informations annoncées" });
      }

      const { data, error } = await admin
        .from("community_space_files")
        .insert({
          group_id: groupId,
          channel_id: channelId,
          uploaded_by: user.id,
          object_key: objectKey,
          file_name: fileName,
          mime_type: mimeType,
          byte_size: actualSize,
        })
        .select("id,group_id,channel_id,file_name,mime_type,byte_size,created_at")
        .single();
      if (error) {
        if (error.code === "23505") return res.status(409).json({ ok: false, error: "Fichier déjà enregistré" });
        throw error;
      }
      return res.status(201).json({ ok: true, file: data });
    }

    if (action === "download") {
      const fileId = String(body.fileId || "");
      if (!isUuid(fileId)) return res.status(400).json({ ok: false, error: "Fichier manquant" });
      const { data: file, error } = await admin
        .from("community_space_files")
        .select("id,group_id,channel_id,uploaded_by,object_key,file_name,mime_type")
        .eq("id", fileId)
        .maybeSingle();
      if (error) throw error;
      if (!file) return res.status(404).json({ ok: false, error: "Fichier introuvable" });
      await assertMembership(admin, user.id, file.group_id, file.channel_id);
      const disposition = contentDisposition(file.file_name);
      const downloadUrl = await getSignedUrl(
        storage.client,
        new GetObjectCommand({
          Bucket: storage.bucket,
          Key: file.object_key,
          ResponseContentType: file.mime_type,
          ResponseContentDisposition: disposition,
          ResponseCacheControl: "private, no-store",
        }),
        { expiresIn: SIGNED_SECONDS }
      );
      return res.status(200).json({ ok: true, downloadUrl, expiresIn: SIGNED_SECONDS });
    }

    if (action === "discard") {
      const fileId = String(body.fileId || "");
      const objectKey = String(body.objectKey || "");
      if (fileId) {
        if (!isUuid(fileId)) return res.status(400).json({ ok: false, error: "Fichier invalide" });
        const { data: file, error } = await admin
          .from("community_space_files")
          .select("id,group_id,channel_id,uploaded_by,object_key")
          .eq("id", fileId)
          .maybeSingle();
        if (error) throw error;
        if (!file || file.uploaded_by !== user.id) return res.status(404).json({ ok: false, error: "Fichier introuvable" });
        const { data: referenced, error: referenceError } = await admin
          .from("channel_messages")
          .select("id")
          .eq("file_id", file.id)
          .limit(1);
        if (referenceError) throw referenceError;
        if (referenced?.length) return res.status(409).json({ ok: false, error: "Ce fichier est déjà partagé" });
        const { data: taskRefs, error: taskRefError } = await admin
          .from("community_space_tasks")
          .select("id")
          .eq("file_id", file.id)
          .limit(1);
        if (taskRefError) throw taskRefError;
        if (taskRefs?.length) return res.status(409).json({ ok: false, error: "Ce fichier est joint à une tâche" });
        await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: file.object_key }));
        const { error: deleteError } = await admin.from("community_space_files").delete().eq("id", file.id);
        if (deleteError) throw deleteError;
        return res.status(200).json({ ok: true });
      }
      if (!isUuid(body.groupId)) return res.status(400).json({ ok: false, error: "Fichier temporaire invalide" });
      const expectedPrefix = `space-files/${String(body.groupId)}/${user.id}/`;
      if (!objectKey.startsWith(expectedPrefix) || objectKey.includes("..")) return res.status(400).json({ ok: false, error: "Fichier temporaire invalide" });
      const { data: existing, error } = await admin
        .from("community_space_files")
        .select("id")
        .eq("object_key", objectKey)
        .maybeSingle();
      if (error) throw error;
      if (existing) return res.status(409).json({ ok: false, error: "Fichier déjà enregistré" });
      await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: objectKey }));
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Action inconnue" });
  } catch (error) {
    return errorResponse(res, error);
  }
}
