import { useEffect, useId, useRef } from 'react';
import { LoaderCircle, Trash2, X } from 'lucide-react';
import type { LibraryDeleteResult } from '@aether/shared';
import { bytes } from '../lib/format';
import { Switch } from './Switch';

export interface Picked {
  key: string;
  root: 'movies' | 'series';
  path: string;
  label: string;
  sizeBytes: number;
}

/** The last step before anything leaves the disk: names what goes, and says it cannot be undone. */
export function CleanerDelete({
  picks,
  forget,
  setForget,
  pending,
  result,
  onConfirm,
  onClose,
}: {
  picks: Picked[];
  forget: boolean;
  setForget: (v: boolean) => void;
  pending: boolean;
  /** Set once a delete has run and some items were kept. */
  result: LibraryDeleteResult | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const last = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !pending && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      last?.focus?.();
    };
  }, [onClose, pending]);

  const total = picks.reduce((n, p) => n + p.sizeBytes, 0);
  const kept = result?.results.filter((r) => !r.ok) ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-[2px]" onClick={pending ? undefined : onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-h`}
        aria-describedby={`${id}-d`}
        tabIndex={-1}
        className="relative flex max-h-[92dvh] w-full max-w-[520px] animate-fade-in flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl shadow-black/60 outline-none hairline sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0">
            <h2 id={`${id}-h`} className="text-lg font-semibold tracking-tight">
              {result ? 'Some items were kept' : `Delete ${picks.length} ${picks.length === 1 ? 'item' : 'items'} from disk?`}
            </h2>
            <p id={`${id}-d`} className="mt-1 text-sm text-dim">
              {result
                ? 'These could not be deleted. The rest are gone.'
                : `This removes the files for good and frees ${bytes(total)}. It cannot be undone.`}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={pending} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink disabled:opacity-40">
            <X size={18} />
          </button>
        </div>

        <ul className="min-h-0 flex-1 divide-y divide-hairline overflow-y-auto border-y border-hairline text-sm">
          {result
            ? kept.map((r) => (
                <li key={`${r.root}:${r.path}`} className="px-5 py-2.5">
                  <p className="truncate font-medium">{r.path}</p>
                  <p className="text-xs text-amber">{r.error}</p>
                </li>
              ))
            : picks.slice(0, 40).map((p) => (
                <li key={p.key} className="flex items-baseline justify-between gap-3 px-5 py-2.5">
                  <span className="min-w-0 truncate">{p.label}</span>
                  <span className="shrink-0 font-mono text-xs text-muted">{bytes(p.sizeBytes)}</span>
                </li>
              ))}
          {!result && picks.length > 40 && <li className="px-5 py-2.5 text-xs text-muted">and {picks.length - 40} more</li>}
        </ul>

        {!result && (
          <div className="flex flex-col gap-3 px-5 py-4">
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>
                Also clear Gopeed’s finished-download records
                <span className="block text-xs text-muted">Keeps its list tidy. Anything still downloading is never touched.</span>
              </span>
              <Switch checked={forget} onChange={setForget} label="Clear download records" disabled={pending} />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} disabled={pending} className="h-10 rounded-[10px] px-4 text-sm font-medium text-silver hairline hover:text-white disabled:opacity-40">
                Keep them
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={pending}
                className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-rose px-4 text-sm font-semibold text-canvas hover:brightness-110 disabled:opacity-60"
              >
                {pending ? <LoaderCircle size={16} className="animate-spin" /> : <Trash2 size={16} />}
                {pending ? 'Deleting…' : `Delete ${bytes(total)}`}
              </button>
            </div>
          </div>
        )}
        {result && (
          <div className="flex justify-end px-5 py-4">
            <button type="button" onClick={onClose} className="h-10 rounded-[10px] bg-ink px-4 text-sm font-semibold text-canvas hover:bg-white">
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
