import { useEffect } from "react";

const EVENT = "baaro:relation";

export const emitRelationChange = () => window.dispatchEvent(new Event(EVENT));

export function useRelationChange(callback) {
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") callback();
    };
    window.addEventListener(EVENT, callback);
    window.addEventListener("online", callback);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(EVENT, callback);
      window.removeEventListener("online", callback);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [callback]);
}
