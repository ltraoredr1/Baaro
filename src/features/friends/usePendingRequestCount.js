import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { useRelationChange, useRelationRealtime } from "./relationEvents.js";

export function usePendingRequestCount(userId) {
  const [count, setCount] = useState(0);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!userId) return setCount(0);
    const { count: total, error } = await supabase
      .from("follows")
      .select("follower_id", { count: "exact", head: true })
      .eq("followed_id", userId)
      .eq("is_friend", true)
      .eq("status", "pending");
    if (requestId === requestRef.current && !error) setCount(total || 0);
  }, [userId]);

  useEffect(() => { load(); }, [load]);
  useRelationChange(load);
  useRelationRealtime(userId);

  return count;
}
