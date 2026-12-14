import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, LoaderCircle, RefreshCw, Trash2, TriangleAlert, X } from 'lucide-react';
import type { LibraryDeleteResult, LibraryImpact, ScanResult, SiloCheck } from '@aether/shared';
import { send } from '../lib/api';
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
  // Before anything goes: which download batches still want these files.
  const impact = useQuery({
    queryKey: ['library', 'impact', picks.map((p) => p.key).sort().join('|')],
    queryFn: () => send<LibraryImpact>('POST', '/library/impact', { items: picks.map((p) => ({ root: p.root, path: p.path })) }),
    enabled: !result,
    staleTime: 0,
    gcTime: 0,
  });
  const wanted = impact.data && impact.data.pendingEpisodes > 0 ? impact.data : null;
  const freed = result ? bytes(result.freedBytes) : '';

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
              {result ? (kept.length > 0 ? 'Some items were kept' : `Deleted · freed ${freed}`) : `Delete ${picks.length} ${picks.length === 1 ? 'item' : 'items'} from disk?`}
            </h2>
            <p id={`${id}-d`} className="mt-1 text-sm text-dim">
              {result
                ? kept.length > 0
                  ? `These could not be deleted. The rest are gone and freed ${freed}.`
                  : 'The files are gone from the disk.'
                : `This removes the files for good and frees ${bytes(total)}. It cannot be undone.`}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={pending} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink disabled:opacity-40">
            <X size={18} />
          </button>
        </div>

        <ul className="min-h-0 flex-1 divide-y divide-hairline overflow-y-auto border-y border-hairline text-sm">
          {result
            ? (kept.length > 0 ? kept : []).map((r) => (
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

        {result && <AfterDelete result={result} />}

        {!result && (
          <div className="flex flex-col gap-3 px-5 py-4">
            {wanted && (
              <p className="flex items-start gap-2 rounded-[10px] bg-amber/10 px-3 py-2.5 text-sm text-amber hairline">
                <TriangleAlert size={16} className="mt-0.5 shrink-0" />
                <span>
                  {wanted.pendingEpisodes} {wanted.pendingEpisodes === 1 ? 'episode is' : 'episodes are'} still being fetched for {wanted.batches.map((b) => b.title).join(', ')}. Deleting stops {wanted.pendingEpisodes === 1 ? 'it' : 'them'}.
                </span>
              </p>
            )}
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

/** What happened beyond the disk: stopped downloads, and whether Silo has dropped the entries. */
function AfterDelete({ result }: { result: LibraryDeleteResult }) {
  return (
    <div className="flex flex-col gap-2 border-b border-hairline px-5 py-3 text-sm empty:hidden">
      {result.batchEpisodes > 0 && (
        <p className="text-muted">
          Stopped {result.batchEpisodes} {result.batchEpisodes === 1 ? 'episode' : 'episodes'} in your download batches, so they are not fetched again.
        </p>
      )}
      <SiloStatus result={result} />
    </div>
  );
}

const WATCH_MS = 45_000;

/** Asks Silo, every few seconds, whether it still lists what was deleted. */
function SiloStatus({ result }: { result: LibraryDeleteResult }) {
  const qc = useQueryClient();
  const [deadline, setDeadline] = useState(() => Date.now() + WATCH_MS);
  const asked = result.scan === 'queued' && result.removed.length > 0;
  const check = useQuery({
    queryKey: ['library', 'silo-check', result.removed.map((r) => `${r.type}:${r.tmdbId ?? r.name}`).join('|'), deadline],
    queryFn: () => send<SiloCheck>('POST', '/library/silo-check', { items: result.removed }),
    enabled: asked,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.items.some((i) => i.state === 'listed') && Date.now() < deadline ? 4000 : false),
  });
  const rescan = useMutation({
    mutationFn: () => send<ScanResult>('POST', '/library/silo-rescan'),
    onSuccess: () => setDeadline(Date.now() + WATCH_MS),
  });

  const items = check.data?.items ?? [];
  const listed = items.filter((i) => i.state === 'listed');
  const unknown = items.filter((i) => i.state === 'unknown');
  const watching = check.data && listed.length > 0 && Date.now() < deadline;
  const settled = Boolean(check.data) && listed.length === 0;

  useEffect(() => {
    if (settled) {
      void qc.invalidateQueries({ queryKey: ['silo'] });
      void qc.invalidateQueries({ queryKey: ['library'], exact: true });
    }
  }, [settled, qc]);

  if (result.scan === 'skipped' || result.removed.length === 0) return null;
  if (result.scan === 'failed') {
    return (
      <Row tone="warn">
        Silo could not be told to rescan, so it still lists what you deleted until its next scan.
        <Retry busy={rescan.isPending} onClick={() => rescan.mutate()} label="Rescan Silo" />
      </Row>
    );
  }
  if (!check.data) {
    return check.isError ? (
      <Row tone="warn">Silo was asked to rescan, but Aether could not check the result.</Row>
    ) : (
      <Row tone="busy">Silo is scanning. Checking that it drops what you deleted…</Row>
    );
  }
  if (!check.data.configured) return <Row tone="plain">Silo was asked to rescan. Aether has no way to check the result (Silo’s Jellyfin address is not set in Settings).</Row>;
  if (watching) {
    return <Row tone="busy">Silo still lists {listed.map((i) => i.name).join(', ')}. Waiting for its scan to finish…</Row>;
  }
  if (listed.length > 0) {
    return (
      <Row tone="warn">
        Silo still lists {listed.map((i) => i.name).join(', ')}. Its scan may still be running, or it keeps entries for files that are gone.
        <Retry busy={rescan.isPending} onClick={() => rescan.mutate()} label="Rescan all of Silo" />
      </Row>
    );
  }
  return (
    <Row tone="ok">
      Silo no longer lists {items.length - unknown.length === 1 ? 'it' : 'them'}.
      {unknown.length > 0 && ` ${unknown.length} could not be checked (${unknown.map((i) => i.name).join(', ')}).`}
    </Row>
  );
}

function Row({ tone, children }: { tone: 'ok' | 'warn' | 'busy' | 'plain'; children: React.ReactNode }) {
  const icon =
    tone === 'ok' ? <CircleCheck size={16} className="mt-0.5 shrink-0 text-mint" /> : tone === 'warn' ? <TriangleAlert size={16} className="mt-0.5 shrink-0 text-amber" /> : tone === 'busy' ? <LoaderCircle size={16} className="mt-0.5 shrink-0 animate-spin text-muted" /> : null;
  return (
    <div className={`flex items-start gap-2 ${tone === 'warn' ? 'text-amber' : 'text-muted'}`}>
      {icon}
      <p className="min-w-0 flex-1">{children}</p>
    </div>
  );
}

function Retry({ busy, onClick, label }: { busy: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} className="ml-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs font-medium text-ink hairline hover:bg-white/6 disabled:opacity-50">
      <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> {label}
    </button>
  );
}
