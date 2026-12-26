// Une ligne de choix exclusifs : options = [[valeur, libellé], …].
export default function ChipRow({ label, options, value, onChange, disabled = false }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2 overflow-x-auto pb-1">
      <span className="shrink-0 text-[11px] font-bold text-white/50">{label}</span>
      {options.map(([key, text]) => (
        <button
          key={String(key)}
          type="button"
          disabled={disabled}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`shrink-0 rounded-full border px-3 py-2 text-xs font-bold disabled:opacity-40 ${
            value === key ? "border-yellow-400 text-yellow-300" : "border-white/15 text-white/70"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
