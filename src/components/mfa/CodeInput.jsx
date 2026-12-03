export function CodeInput({ value, onChange }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      inputMode="numeric"
      autoComplete="one-time-code"
      dir="ltr"
      placeholder="••••••"
      aria-label="Code"
      className="w-full min-h-14 rounded-2xl border border-slate-600 bg-slate-950 text-white text-center text-3xl tracking-[0.4em]"
    />
  );
}
