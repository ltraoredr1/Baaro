import { useEffect, useState } from "react";
import { supabase } from "../../../supabaseClient.js";
import { getPlaylistVideos } from "../../../lib/videoEngagement.js";

// Parties d'une série, avec un petit cache mémoire (60 s) pour ne pas
// relancer deux requêtes à chaque défilement du fil.
const TTL_MS = 60_000;
const cache = new Map(); // playlistId -> { title, parts, at }

export function clearSeriesCache(playlistId) {
  if (playlistId) cache.delete(playlistId);
  else cache.clear();
}

export function useSeriesParts(playlistId) {
  const [data, setData] = useState(() =>
    playlistId ? cache.get(playlistId) || null : null,
  );

  useEffect(() => {
    if (!playlistId) {
      setData(null);
      return undefined;
    }

    const cached = cache.get(playlistId);
    setData(cached || null);

    if (cached && Date.now() - cached.at < TTL_MS) return undefined;

    let cancelled = false;

    (async () => {
      try {
        const [parts, playlist] = await Promise.all([
          getPlaylistVideos(playlistId),
          supabase
            .from("video_playlists")
            .select("title")
            .eq("id", playlistId)
            .maybeSingle(),
        ]);

        const value = {
          title: playlist?.data?.title || "Série",
          parts,
          at: Date.now(),
        };

        cache.set(playlistId, value);
        if (!cancelled) setData(value);
      } catch (error) {
        console.warn("[series]", error?.message || error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [playlistId]);

  return data;
}
