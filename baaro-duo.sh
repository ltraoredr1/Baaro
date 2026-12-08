#!/usr/bin/env bash
# BAARO : Duo respecté (accord de l'auteur, badge, lien vers l'original), puis push sur main
set -e
DIR="${1:-$HOME/Baaro}"
cd "$DIR"
git diff --quiet && git diff --cached --quiet || { echo "Modifications locales non enregistrées. Lance : git stash"; exit 1; }
git checkout main
git pull --ff-only origin main
git apply --index --3way <<'BAARO_PATCH'
diff --git a/src/features/videos/components/UploadModal.jsx b/src/features/videos/components/UploadModal.jsx
index 665a5a0..c15733f 100644
--- a/src/features/videos/components/UploadModal.jsx
+++ b/src/features/videos/components/UploadModal.jsx
@@ -247,6 +247,18 @@ export default function UploadModal({
             </div>
           )}
 
+          {selectedFile && (
+            <label className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-sm font-semibold text-white">
+              <span>Autoriser les duos et les stitchs</span>
+              <input
+                type="checkbox"
+                checked={creator.allowDuet !== false}
+                onChange={(event) => creator.setAllowDuet?.(event.target.checked)}
+                className="h-5 w-5 accent-[#D9AE52]"
+              />
+            </label>
+          )}
+
           {!selectedFile ? (
             <CreatorPanel creator={creator} camera={camera} filter={filter} />
           ) : (
diff --git a/src/features/videos/components/VideoCard.jsx b/src/features/videos/components/VideoCard.jsx
index 151509f..810b108 100644
--- a/src/features/videos/components/VideoCard.jsx
+++ b/src/features/videos/components/VideoCard.jsx
@@ -24,6 +24,7 @@ import { COLORS } from "../../../theme.js";
 import { supabase } from "../../../supabaseClient.js";
 import { VideoTranslateControls } from "../../../components/VideoTranslateControls.jsx";
 import { TipButton } from "../../../components/TipButton.jsx";
+import CollabBadge from "./CollabBadge.jsx";
 import VideoPollWidget from "./VideoPollWidget.jsx";
 import VideoProductWidget from "./VideoProductWidget.jsx";
 import { baaroLogo } from "../constants.js";
@@ -102,6 +103,12 @@ export default function VideoCard({
   const [captionOpen, setCaptionOpen] = useState(false);
   const [shareMenuOpen, setShareMenuOpen] = useState(false);
   const [moreOpen, setMoreOpen] = useState(false);
+  // Ouvre la vidéo d'origine d'un duo / stitch (même mécanisme que les liens partagés).
+  const openCollabSource = () => {
+    const search = `?video=${encodeURIComponent(video.source_video_id)}`;
+    try { window.history.replaceState(window.history.state, "", `/${search}`); } catch {}
+    window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search } }));
+  };
   // Le menu se ferme dès que la vidéo n'est plus à l'écran.
   useEffect(() => { if (!isActive) setMoreOpen(false); }, [isActive]);
   const [showHeartAnim, setShowHeartAnim] = useState(false);
@@ -526,6 +533,10 @@ export default function VideoCard({
         </div>
       )}
 
+      {video.collab_mode && !video.is_repost && (
+        <CollabBadge video={video} onOpenSource={video.source_video_id ? openCollabSource : undefined} />
+      )}
+
       {video.is_repost && (
         <div className="absolute top-28 left-4 z-20 px-3 py-1.5 rounded-full bg-black/20 text-[11px] font-black flex items-center gap-1.5"
           style={{ border: `1px solid ${COLORS.warning}55`, color: COLORS.warning }}>
@@ -776,6 +787,7 @@ export default function VideoCard({
               >
                 {!isImage && (
                   <>
+                    {video.allow_duet !== false && (
                     <button
                       type="button"
                       role="menuitem"
@@ -784,6 +796,8 @@ export default function VideoCard({
                     >
                       <UsersRound size={18} /> Faire un Duo
                     </button>
+                    )}
+                    {video.allow_remix !== false && (
                     <button
                       type="button"
                       role="menuitem"
@@ -792,6 +806,7 @@ export default function VideoCard({
                     >
                       <Scissors size={18} /> Faire un Stitch
                     </button>
+                    )}
                     <button
                       type="button"
                       role="menuitem"
diff --git a/src/features/videos/hooks/useVideoCollab.js b/src/features/videos/hooks/useVideoCollab.js
index f4a4672..35bcb59 100644
--- a/src/features/videos/hooks/useVideoCollab.js
+++ b/src/features/videos/hooks/useVideoCollab.js
@@ -12,6 +12,10 @@ export function useVideoCollab({ onOpenComposer, soundPicker }) {
   const startStitch = useCallback(
     (video) => {
       if (!video?.id) return;
+      if (video.allow_remix === false) {
+        showToast("L’auteur n’autorise pas les stitchs sur cette vidéo.", "info");
+        return;
+      }
       const payload = {
         mode: "stitch",
         sourceVideoId: video.id,
@@ -41,6 +45,10 @@ export function useVideoCollab({ onOpenComposer, soundPicker }) {
   const startDuo = useCallback(
     (video) => {
       if (!video?.id) return;
+      if (video.allow_duet === false) {
+        showToast("L’auteur n’autorise pas les duos sur cette vidéo.", "info");
+        return;
+      }
       const payload = {
         mode: "duo",
         sourceVideoId: video.id,
@@ -59,7 +67,7 @@ export function useVideoCollab({ onOpenComposer, soundPicker }) {
       if (payload.sound && soundPicker?.chooseSound) {
         soundPicker.chooseSound(payload.sound);
       }
-      showToast("Duo : filme à côté de cette vidéo", "info");
+      showToast("Duo : ta vidéo sera publiée avec le lien vers l’original", "info");
       onOpenComposer?.(payload);
     },
     [onOpenComposer, soundPicker, showToast],
diff --git a/src/features/videos/hooks/useVideoCreator.js b/src/features/videos/hooks/useVideoCreator.js
index 99a1483..c3afc74 100644
--- a/src/features/videos/hooks/useVideoCreator.js
+++ b/src/features/videos/hooks/useVideoCreator.js
@@ -73,6 +73,8 @@ export function useVideoCreator({
   const [previewUrl, setPreviewUrl] = useState("");
   const [uploadTitle, setUploadTitle] = useState("");
   const [uploadDescription, setUploadDescription] = useState("");
+  // Autorise les autres à faire un duo / un stitch avec cette vidéo.
+  const [allowDuet, setAllowDuet] = useState(true);
   const [pendingPoll, setPendingPoll] = useState(null); // { question, options }
   const [pendingProductIds, setPendingProductIds] = useState([]); // string[]
   const [createMode, setCreateMode] = useState("video");
@@ -284,6 +286,7 @@ export function useVideoCreator({
     setSeriesMode("none");
     setSeriesTitle("");
     setSeriesId("");
+    setAllowDuet(true);
     setUploadProgress(0);
     onCollabConsumed?.();
   };
@@ -457,8 +460,23 @@ export function useVideoCreator({
         // Étape 2 : création de la publication.
         setPublishStage("creating");
         const collabFields = buildCollabPayload(collab);
+        const isRemixOfOther = Boolean(collab?.sourceVideoId) && (collab.mode === "duo" || collab.mode === "stitch");
 
-        const { data: created, error: dbError } = await insertVideo(
+        // L'auteur d'origine a pu retirer son accord, ou supprimer sa vidéo, depuis le début du duo.
+        if (isRemixOfOther) {
+          const flag = collab.mode === "duo" ? "allow_duet" : "allow_remix";
+          const { data: source, error: sourceError } = await supabase
+            .from("videos")
+            .select(`id, ${flag}`)
+            .eq("id", collab.sourceVideoId)
+            .maybeSingle();
+          if (!sourceError && !source) throw new Error("La vidéo d’origine n’est plus disponible.");
+          if (!sourceError && source[flag] === false) {
+            throw new Error(`L’auteur n’autorise plus les ${collab.mode === "duo" ? "duos" : "stitchs"} sur cette vidéo.`);
+          }
+        }
+
+        const { data: created, error: dbError, degraded } = await insertVideo(
           {
             author_id: user.id,
             video_url: publicUrl,
@@ -473,6 +491,8 @@ export function useVideoCreator({
             duration,
             views: 0,
             likes: 0,
+            allow_duet: allowDuet,
+            allow_remix: allowDuet,
             sound_id: selectedSound?.id ? String(selectedSound.id) : null,
             ...collabFields,
           },
@@ -500,6 +520,28 @@ export function useVideoCreator({
         videoCreated = true;
         successCount += 1;
 
+        // Duo / stitch : le serveur confirme l'accord de l'auteur et enregistre le lien.
+        if (isRemixOfOther) {
+          const { error: remixError } = await supabase.rpc("create_video_remix", {
+            p_video_id: created.id,
+            p_source_video_id: collab.sourceVideoId,
+            p_mode: collab.mode === "duo" ? "duet" : "remix",
+          });
+          if (remixError && /REMIX_NOT_ALLOWED/.test(remixError.message || "")) {
+            await supabase
+              .from("videos")
+              .update({ collab_mode: null, source_video_id: null, content_mode: "original", stitch_start_ms: null, stitch_end_ms: null })
+              .eq("id", created.id);
+            showToast("Publiée comme vidéo normale : l’auteur d’origine n’autorise pas les duos.", "info");
+          } else if (remixError) {
+            console.warn("BAARO duo non enregistré côté serveur:", remixError);
+          } else if (degraded) {
+            showToast("Publiée sans le lien vers la vidéo d’origine.", "info");
+          }
+        } else if (degraded && collab?.mode) {
+          showToast("Publiée sans le lien vers la vidéo d’origine.", "info");
+        }
+
         // Rattachement à la série (non bloquant : la vidéo reste publiée).
         if (seriesPlaylistId) {
           try {
@@ -791,5 +833,7 @@ export function useVideoCreator({
     setSeriesId,
     mySeries,
     collab,
+    allowDuet,
+    setAllowDuet,
   };
 }
diff --git a/src/features/videos/hooks/useVideoFeed.js b/src/features/videos/hooks/useVideoFeed.js
index 44f03ee..4e46627 100644
--- a/src/features/videos/hooks/useVideoFeed.js
+++ b/src/features/videos/hooks/useVideoFeed.js
@@ -12,7 +12,7 @@ const buildVideoSelect = (withSound, withMobile = true) => `
   title,
   description,
   video_url,
-  ${withMobile ? "video_mobile_url, playlist_id," : ""}
+  ${withMobile ? "video_mobile_url, playlist_id, collab_mode, source_video_id, allow_duet, allow_remix," : ""}
   thumbnail_url,
   duration,
   views,
diff --git a/src/features/videos/utils/videosApi.js b/src/features/videos/utils/videosApi.js
index 3712f61..d4b94f7 100644
--- a/src/features/videos/utils/videosApi.js
+++ b/src/features/videos/utils/videosApi.js
@@ -57,6 +57,9 @@ export const insertVideo = async (base, extra = {}) => {
   // Colonnes collab / reply absentes : strip et réessaie
   if (res.error && isMissingColumn(res.error)) {
     const {
+      content_mode,
+      allow_duet,
+      allow_remix,
       collab_mode,
       source_video_id,
       reply_to_comment_id,
@@ -66,6 +69,9 @@ export const insertVideo = async (base, extra = {}) => {
       playlist_id,
       ...safe
     } = base;
+    void content_mode;
+    void allow_duet;
+    void allow_remix;
     void collab_mode;
     void source_video_id;
     void reply_to_comment_id;
diff --git a/src/lib/videoEngagement.js b/src/lib/videoEngagement.js
index 84858a9..3d49c04 100644
--- a/src/lib/videoEngagement.js
+++ b/src/lib/videoEngagement.js
@@ -149,6 +149,7 @@ export async function listMyPlaylists() {
 export function buildCollabPayload(collab) {
   if (!collab?.mode) return {};
   return {
+    content_mode: { duo: "duet", stitch: "remix", reply: "reply" }[collab.mode] || "original",
     collab_mode: collab.mode,
     source_video_id: collab.sourceVideoId || null,
     reply_to_comment_id: collab.replyToCommentId || null,
diff --git a/supabase/migrations/20261208000000_duo_server_check.sql b/supabase/migrations/20261208000000_duo_server_check.sql
new file mode 100644
index 0000000..3a1dc15
--- /dev/null
+++ b/supabase/migrations/20261208000000_duo_server_check.sql
@@ -0,0 +1,30 @@
+-- Duo / stitch : le serveur refuse de lier une vidéo à une vidéo d'origine
+-- dont l'auteur a désactivé les duos (allow_duet) ou les stitchs (allow_remix).
+create or replace function public.enforce_video_collab_rules()
+returns trigger
+language plpgsql
+security definer
+set search_path = public
+as $$
+begin
+  if new.source_video_id is not null and new.collab_mode in ('duo', 'stitch') then
+    if exists (
+      select 1 from public.videos s
+      where s.id = new.source_video_id
+        and s.author_id <> new.author_id
+        and (
+          (new.collab_mode = 'duo' and s.allow_duet = false)
+          or (new.collab_mode = 'stitch' and s.allow_remix = false)
+        )
+    ) then
+      raise exception 'REMIX_NOT_ALLOWED';
+    end if;
+  end if;
+  return new;
+end;
+$$;
+
+drop trigger if exists videos_enforce_collab_rules on public.videos;
+create trigger videos_enforce_collab_rules
+  before insert on public.videos
+  for each row execute function public.enforce_video_collab_rules();
BAARO_PATCH
git commit -m "Duo: accord de l'auteur respecte, badge Duo avec lien vers l'original, verification serveur" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01XttQVjXj4umm5n89RJpsNp"
git push origin main
echo "OK : envoyé sur main"
echo "Dernière étape : exécute supabase/migrations/20261208000000_duo_server_check.sql dans l'éditeur SQL de Supabase."
