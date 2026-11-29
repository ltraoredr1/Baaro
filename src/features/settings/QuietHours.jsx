import { useEffect, useState } from "react";
import { COLORS } from "../../theme.js";
import { getNotificationPreferences, savePushContext } from "../../lib/notificationPreferences.js";

const TEXTS = {
  fr: { title: "Heures calmes (sans son, sauf appels)", from: "De", to: "à", error: "Non enregistré" },
  en: { title: "Quiet hours (silent, except calls)", from: "From", to: "to", error: "Not saved" },
  ar: { title: "ساعات الهدوء (بدون صوت، باستثناء المكالمات)", from: "من", to: "إلى", error: "لم يتم الحفظ" },
};

const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const toMinutes = (value) => {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
};

export function QuietHours() {
  const [state, setState] = useState({ quiet_enabled: false, quiet_start: 1320, quiet_end: 420 });
  const [failed, setFailed] = useState(false);
  const tx = TEXTS[(document.documentElement.lang || "fr").slice(0, 2)] || TEXTS.fr;

  useEffect(() => {
    let alive = true;
    getNotificationPreferences().then(({ data }) => {
      if (!alive || typeof data?.quiet_enabled !== "boolean") return;
      setState({ quiet_enabled: data.quiet_enabled, quiet_start: data.quiet_start, quiet_end: data.quiet_end });
    });
    return () => { alive = false; };
  }, []);

  const update = async (patch) => {
    const next = { ...state, ...patch };
    setState(next);
    const res = await savePushContext({ ...next, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    setFailed(!res.ok);
  };

  return (
    <div className="space-y-2 text-sm" style={{ color: COLORS.ivory }}>
      <label className="flex items-center justify-between gap-3 cursor-pointer">
        <span>{tx.title}</span>
        <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={state.quiet_enabled}
          onChange={() => update({ quiet_enabled: !state.quiet_enabled })} />
      </label>
      {state.quiet_enabled && (
        <div className="flex items-center gap-2">
          {[["from", "quiet_start"], ["to", "quiet_end"]].map(([label, key]) => (
            <label key={key} className="flex items-center gap-1">
              <span>{tx[label]}</span>
              <input type="time" className="rounded border bg-transparent px-2 py-1" value={toTime(state[key])}
                onChange={(e) => e.target.value && update({ [key]: toMinutes(e.target.value) })} />
            </label>
          ))}
        </div>
      )}
      {failed && <p className="text-xs" style={{ color: COLORS.gold }}>{tx.error}</p>}
    </div>
  );
}
