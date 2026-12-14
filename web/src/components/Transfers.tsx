import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDownToLine, X } from 'lucide-react';
import { buildJourney, orderJourney, type Transfer } from '@aether/shared';
import { ApiRequestError, batchesQuery, send, transfersQuery } from '../lib/api';
import { toast } from '../lib/toast';
import { isTyping, setTransfersOpen, useTransfersOpen } from '../lib/ui';
import { JourneyList } from './Journey';

const isActive = (t: Transfer) => t.status !== 'done';

/** Header button: active count and an aggregate progress ring. `t` toggles the drawer. */
export function TransfersButton() {
  const open = useTransfersOpen();
  const { data } = useQuery(transfersQuery(open));
  useScanWatcher(data?.tasks);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 't' && !isTyping(e)) {
        e.preventDefault();
        setTransfersOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const active = data?.tasks.filter(isActive) ?? [];
  const total = active.reduce((n, t) => n + (t.total ?? 0), 0);
  const got = active.reduce((n, t) => n + (t.total ? t.downloaded : 0), 0);
  const pct = total ? got / total : 0;
  const C = 2 * Math.PI * 15;

  return (
    <button
      type="button"
      onClick={() => setTransfersOpen((o) => !o)}
      aria-expanded={open}
      aria-controls="transfers-drawer"
      className="relative flex h-9 items-center gap-2 rounded-[10px] bg-surface px-2.5 font-medium hairline hover:border-white/16 sm:pr-3"
    >
      {active.length > 0 ? (
        // Overall progress of the active downloads.
        <svg width="18" height="18" viewBox="0 0 36 36" aria-hidden="true" className="-rotate-90">
          <circle cx="18" cy="18" r="15" fill="none" stroke="rgb(255 255 255 / 0.12)" strokeWidth="4" />
          <circle cx="18" cy="18" r="15" fill="none" stroke="var(--color-accent)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${C * pct} ${C}`} />
        </svg>
      ) : (
        <ArrowDownToLine size={16} aria-hidden="true" className="text-silver" />
      )}
      {/* The label stays readable to screen readers when phones hide it. */}
      <span className="sr-only sm:not-sr-only">Transfers</span>
      {active.length > 0 && (
        <span className="rounded-md bg-silver px-1.5 font-mono text-xs leading-5 text-canvas">{active.length}</span>
      )}
    </button>
  );
}

/** When Silo accepts a scan, everything showing "In Silo" refreshes from the same cache. */
function useScanWatcher(tasks: Transfer[] | undefined) {
  const qc = useQueryClient();
  const prev = useRef(new Map<string, Transfer['scan']>());
  useEffect(() => {
    if (!tasks) return;
    let landed = false;
    for (const t of tasks) {
      const before = prev.current.get(t.id);
      if (t.scan === 'queued' && before !== undefined && before !== 'queued') landed = true;
      prev.current.set(t.id, t.scan);
    }
    if (!landed) return;
    void qc.invalidateQueries({ queryKey: ['silo'] });
    // Silo indexes asynchronously after accepting the scan: look again shortly.
    const id = setTimeout(() => void qc.invalidateQueries({ queryKey: ['silo'] }), 20_000);
    return () => clearTimeout(id);
  }, [tasks, qc]);
}

export function TransfersDrawer() {
  const open = useTransfersOpen();
  const panel = useRef<HTMLDivElement>(null);
  const { data, error, isPending } = useQuery({ ...transfersQuery(open), enabled: open });
  const batches = useQuery({ ...batchesQuery(open), enabled: open });

  useEffect(() => {
    if (!open) return;
    const last = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTransfersOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      last?.focus?.();
    };
  }, [open]);

  const tasks = data?.tasks ?? [];
  const titles = useMemo(() => orderJourney(buildJourney(tasks, batches.data ?? [])), [tasks, batches.data]);
  if (!open) return null;
  const failed = tasks.filter((t) => t.status === 'error');

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 animate-fade-in bg-black/50 backdrop-blur-[2px]" onClick={() => setTransfersOpen(false)} aria-hidden="true" />
      <div
        id="transfers-drawer"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Transfers"
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] animate-fade-in flex-col rounded-t-2xl bg-surface shadow-2xl shadow-black/60 outline-none hairline sm:inset-y-0 sm:right-0 sm:left-auto sm:max-h-none sm:w-[440px] sm:rounded-none sm:border-y-0 sm:border-r-0"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/15 sm:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          <h2 className="text-lg font-semibold tracking-tight">Transfers</h2>
          <button type="button" onClick={() => setTransfersOpen(false)} aria-label="Close transfers" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
            <X size={18} />
          </button>
        </div>
        {failed.length > 0 && <ClearFailed tasks={failed} />}
        <div className="mt-3 flex-1 overflow-y-auto px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {error ? (
            <DrawerNote>{error instanceof ApiRequestError ? error.message : 'Could not load transfers'}</DrawerNote>
          ) : data && !data.configured ? (
            <DrawerNote>
              Gopeed is not connected.{' '}
              <Link to="/settings" onClick={() => setTransfersOpen(false)} className="font-medium text-accent-soft hover:text-white">
                Add it in Settings →
              </Link>
            </DrawerNote>
          ) : isPending || batches.isPending ? (
            <DrawerNote>Loading…</DrawerNote>
          ) : titles.length === 0 ? (
            <DrawerNote>Nothing here yet. Open a title and choose Download, and its journey to Silo shows up here.</DrawerNote>
          ) : (
            <JourneyList titles={titles} tasks={tasks} batches={batches.data ?? []} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Deletes every failed download in one go: Gopeed tasks, partial files and Aether's records. */
function ClearFailed({ tasks }: { tasks: Transfer[] }) {
  const qc = useQueryClient();
  const [state, setState] = useState<'idle' | 'confirm' | 'busy'>('idle');
  useEffect(() => {
    if (state !== 'confirm') return;
    const id = setTimeout(() => setState('idle'), 6_000);
    return () => clearTimeout(id);
  }, [state]);

  async function clear() {
    setState('busy');
    const results = await Promise.allSettled(tasks.map((t) => send('POST', `/transfers/${encodeURIComponent(t.id)}/remove`)));
    await qc.invalidateQueries({ queryKey: ['transfers'] });
    const failures = results.filter((r) => r.status === 'rejected').length;
    if (failures > 0) toast({ tone: 'error', title: `Could not delete ${failures} of ${tasks.length} failed downloads` });
    setState('idle');
  }

  return (
    <div className="mx-5 mt-3 flex items-center justify-between gap-3 rounded-[10px] bg-amber/8 px-3 py-2 text-[13px]">
      <span className="min-w-0 text-amber">
        {tasks.length} failed {tasks.length === 1 ? 'download' : 'downloads'}
      </span>
      {state === 'idle' ? (
        <button type="button" onClick={() => setState('confirm')} className="shrink-0 rounded-lg px-2 py-1 font-medium text-amber hover:bg-amber/10">
          Clear failed
        </button>
      ) : (
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            autoFocus
            disabled={state === 'busy'}
            onClick={() => void clear()}
            className="rounded-lg bg-amber/15 px-2.5 py-1 font-medium text-amber disabled:opacity-60"
          >
            {state === 'busy' ? 'Deleting…' : 'Delete all and their files'}
          </button>
          {state === 'confirm' && (
            <button type="button" onClick={() => setState('idle')} aria-label="Keep them" title="Keep them" className="grid size-7 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
              <X size={14} />
            </button>
          )}
        </span>
      )}
    </div>
  );
}

function DrawerNote({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-10 text-center text-[13px] text-muted">{children}</p>;
}
