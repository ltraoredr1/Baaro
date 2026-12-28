import { X } from 'lucide-react';
import { useTranslation } from "react-i18next";

const TONES = {
  error: { background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.3)', color: 'var(--baaro-danger-softer)' },
  ok:    { background: 'rgba(34, 197, 94, 0.1)', borderColor: 'rgba(34, 197, 94, 0.3)', color: '#86efac' },
};

export function ErrorBanner({ message, onClose, tone = 'error' }) {
  const { t: tr } = useTranslation();
  if (!message) return null;
  return (
    <div className="p-3 rounded-xl border" style={TONES[tone]}>
      <div className="flex items-center justify-between">
        <span className="text-sm">{message}</span>
        <button aria-label={tr('ui.fermer')} title={tr('ui.fermer')} onClick={onClose} className="p-1 hover:opacity-70"><X size={14} /></button>
      </div>
    </div>
  );
}
