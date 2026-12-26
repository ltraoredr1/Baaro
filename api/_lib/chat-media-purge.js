// Efface du stockage les fichiers des messages supprimés (file media_deletion_queue).

const MAX_ATTEMPTS = 5;
// Un fichier encore utilisé ailleurs n'est jamais effacé.
const REFERENCES = [
  ["messages", "media_url"],
  ["posts", "media_url"],
  ["videos", "video_url"],
  ["stories", "media_url"],
];

/**
 * L'adresse vient du téléphone : on n'efface que dans le dossier chat de l'expéditeur,
 * sinon un message piégé pourrait faire effacer le fichier d'un autre membre.
 */
export function chatObjectKey(url, senderId, publicBase) {
  if (!publicBase || !senderId || !String(url).startsWith(`${publicBase}/`)) return null;
  const key = String(url).slice(publicBase.length + 1);
  if (!key.startsWith(`chat/${senderId}/`) || key.includes("..") || /[?#%\\]/.test(key)) return null;
  return key;
}

export async function purgeChatMedia(admin, storage, limit = 50) {
  const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
  const { client, bucket, publicBase } = storage;
  if (!publicBase) throw new Error("R2_PUBLIC_BASE_URL manquante");

  const { data: rows, error } = await admin
    .from("media_deletion_queue")
    .select("id, sender_id, media_url, attempts")
    .lt("attempts", MAX_ATTEMPTS)
    .order("id", { ascending: true })
    .limit(limit);
  if (error) throw error;

  let deleted = 0;
  for (const row of rows || []) {
    try {
      const key = chatObjectKey(row.media_url, row.sender_id, publicBase);
      if (key) {
        let used = false;
        for (const [table, column] of REFERENCES) {
          const { data, error: refError } = await admin.from(table).select("id").eq(column, row.media_url).limit(1);
          if (refError) throw refError;
          if (data?.length) {
            used = true;
            break;
          }
        }
        if (!used) {
          await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
          const { error: assetError } = await admin.from("media_assets").delete()
            .eq("bucket", bucket).eq("object_key", key).eq("owner_id", row.sender_id);
          if (assetError) throw assetError;
          deleted += 1;
        }
      }
      const { error: doneError } = await admin.from("media_deletion_queue").delete().eq("id", row.id);
      if (doneError) throw doneError;
    } catch (e) {
      console.warn("[chat-media-purge]", row.id, e?.message || e);
      await admin.from("media_deletion_queue").update({ attempts: row.attempts + 1 }).eq("id", row.id);
    }
  }
  return { processed: rows?.length || 0, deleted };
}
