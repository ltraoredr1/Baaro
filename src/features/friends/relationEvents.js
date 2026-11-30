import { useEffect } from "react";

const EVENT = "baaro:relation";

export const emitRelationChange = () => window.dispatchEvent(new Event(EVENT));

export function useRelationChange(callback) {
  useEffect(() => {
    window.addEventListener(EVENT, callback);
    return () => window.removeEventListener(EVENT, callback);
  }, [callback]);
}
