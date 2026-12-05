import { Link } from '@tanstack/react-router';
import { Settings2, TriangleAlert } from 'lucide-react';
import { ApiRequestError } from '../lib/api';

/** Empty and error states. A missing setting names itself and links to it. */
export function Notice({ error, title, children }: { error?: unknown; title?: string; children?: React.ReactNode }) {
  const err = error instanceof ApiRequestError ? error : null;
  const needsSetup = !!err && err.code.endsWith('_NOT_CONFIGURED');
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl bg-surface p-6 hairline sm:p-8">
      <span className={`flex items-center gap-2 font-mono text-xs uppercase tracking-[0.08em] ${needsSetup ? 'text-accent' : 'text-amber'}`}>
        {needsSetup ? <Settings2 size={14} /> : <TriangleAlert size={14} />}
        {needsSetup ? 'Setup needed' : err ? `Error · ${err.code}` : 'Notice'}
      </span>
      <p className="text-base font-medium">{title ?? err?.message ?? 'Something went wrong'}</p>
      {children}
      {needsSetup && (
        <Link to="/settings" className="mt-1 inline-flex h-10 items-center rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white">
          Open Settings
        </Link>
      )}
    </div>
  );
}
