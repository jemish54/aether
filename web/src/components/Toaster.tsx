import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { dismiss, useToasts } from '../lib/toast';

export function Toaster() {
  const toasts = useToasts();
  return (
    <div
      role="region"
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:top-auto sm:right-6 sm:bottom-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-end"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className="pointer-events-auto flex w-full max-w-[420px] animate-fade-in items-start gap-3 rounded-xl bg-raised px-4 py-3 shadow-2xl shadow-black/50 hairline"
        >
          <span className="mt-0.5 shrink-0">
            {t.tone === 'ok' ? <CircleCheck size={16} className="text-mint" /> : t.tone === 'error' ? <CircleAlert size={16} className="text-amber" /> : <Info size={16} className="text-accent-soft" />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-medium">{t.title}</span>
            {t.detail && <span className="font-mono text-xs break-all text-muted">{t.detail}</span>}
          </div>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action?.run();
                dismiss(t.id);
              }}
              className="shrink-0 text-[13px] font-medium text-accent-soft hover:text-white"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="shrink-0 text-muted hover:text-ink">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
