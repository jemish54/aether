import { Check, CircleAlert } from 'lucide-react';
import type { ConnectionTest } from '@aether/shared';

/** The per-check result list from POST /api/settings/test/:service. */
export function ConnectionChecks({ result }: { result: ConnectionTest }) {
  return (
    <ul className="flex animate-fade-in flex-col gap-1.5 rounded-xl bg-sunken p-3 hairline" aria-live="polite">
      {result.checks.map((c) => (
        <li key={c.name} className="flex items-start gap-2 text-[13px]">
          {c.ok ? (
            <Check size={15} className="mt-0.5 shrink-0 text-mint" strokeWidth={3} aria-label="passed" />
          ) : (
            <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber" aria-label="failed" />
          )}
          <span className="shrink-0 font-medium">{c.name}</span>
          <span className="min-w-0 text-muted">{c.detail}</span>
        </li>
      ))}
      <li className="font-mono text-[11px] text-muted">{result.latencyMs} ms</li>
    </ul>
  );
}
