import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";

const KEY = "baaroTab";

/**
 * Bouton Retour du navigateur : revient à l'onglet précédent au lieu de
 * quitter BAARO. Sur Android natif, le bouton Retour est géré par MainShell.
 */
export function useTabHistory(activeTab, setActiveTab, isValidTab) {
  const fromPop = useRef(false);
  const ready = useRef(false);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return undefined;
    const onPop = (event) => {
      const tab = event.state?.[KEY];
      if (tab && isValidTab(tab)) {
        fromPop.current = true;
        setActiveTab(tab);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setActiveTab, isValidTab]);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    try {
      if (!ready.current) {
        ready.current = true;
        window.history.replaceState({ ...window.history.state, [KEY]: activeTab }, "");
        return;
      }
      if (fromPop.current) {
        fromPop.current = false;
        return;
      }
      if (window.history.state?.[KEY] === activeTab) return;
      window.history.pushState({ [KEY]: activeTab }, "");
    } catch {}
  }, [activeTab]);
}
