import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDownToLine, Check, Pause, Play, Trash2, X } from 'lucide-react';
import type { Transfer, TransferAction } from '@aether/shared';
import { ApiRequestError, batchesQuery, send, transfersQuery } from '../lib/api';
import { bytes, duration, episodeCode } from '../lib/format';
import { toast } from '../lib/toast';
import { isTyping, setTransfersOpen, takeWantedTab, useTransfersOpen, type TransfersTab } from '../lib/ui';
import { BatchList, liveBatches } from './BatchCards';
import { Chip } from './Chip';
import { FullText } from './FullText';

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
  const [tab, setTab] = useState<TransfersTab>('active');
  const { data, error, isPending } = useQuery({ ...transfersQuery(open), enabled: open });
  const batches = useQuery({ ...batchesQuery(open), enabled: open });
  const liveCount = liveBatches(batches.data).length;

  useEffect(() => {
    if (!open) return;
    const last = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const wanted = takeWantedTab();
    if (wanted) setTab(wanted);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTransfersOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      last?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const tasks = data?.tasks ?? [];
  const active = tasks.filter(isActive);
  const finished = tasks.filter((t) => !isActive(t));
  const shown = tab === 'done' ? finished : active;
  const failed = active.filter((t) => t.status === 'error');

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
        <div role="tablist" aria-label="Transfer lists" className="mx-5 flex gap-1 rounded-[10px] bg-sunken p-[3px] hairline">
          {(
            [
              ['active', 'Active', active.length],
              ['batches', 'Batches', liveCount],
              ['done', 'Completed', finished.length],
            ] as const
          ).map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-[7px] py-1.5 transition-colors ${
                tab === id ? 'bg-white/8 font-medium text-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {label} <span className="font-mono text-[11px] opacity-70">{n}</span>
            </button>
          ))}
        </div>
        {tab === 'active' && failed.length > 0 && <ClearFailed tasks={failed} />}
        <div className="mt-3 flex-1 overflow-y-auto px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {tab === 'batches' ? (
            <BatchList open={open} />
          ) : error ? (
            <DrawerNote>{error instanceof ApiRequestError ? error.message : 'Could not load transfers'}</DrawerNote>
          ) : data && !data.configured ? (
            <DrawerNote>
              Gopeed is not connected.{' '}
              <Link to="/settings" onClick={() => setTransfersOpen(false)} className="font-medium text-accent-soft hover:text-white">
                Add it in Settings →
              </Link>
            </DrawerNote>
          ) : isPending ? (
            <DrawerNote>Loading…</DrawerNote>
          ) : shown.length === 0 ? (
            <DrawerNote>{tab === 'active' ? 'Nothing downloading. Send a stream and it shows up here.' : 'Finished downloads appear here.'}</DrawerNote>
          ) : (
            <ul className="flex flex-col gap-2">
              {shown.map((t) => (
                <TransferRow key={t.id} t={t} />
              ))}
            </ul>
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

function statusChip(t: Transfer) {
  switch (t.status) {
    case 'running':
      return <Chip variant="muted" className="!text-accent-soft">Downloading</Chip>;
    case 'pause':
      return <Chip variant="muted">Paused</Chip>;
    case 'wait':
    case 'ready':
      return <Chip variant="muted">Queued</Chip>;
    case 'error':
      return <Chip variant="amber">Error</Chip>;
    case 'done':
      if (t.scan === 'pending') return <Chip variant="muted" className="animate-pulse !text-accent-soft">Scanning Silo</Chip>;
      if (t.scan === 'queued')
        return (
          <Chip variant="mint">
            <Check size={11} strokeWidth={3} aria-hidden="true" /> In Silo
          </Chip>
        );
      if (t.scan === 'failed') return <Chip variant="amber">Scan failed</Chip>;
      return <Chip>Done</Chip>;
  }
}

function TransferRow({ t }: { t: Transfer }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const title = t.media
    ? t.media.type === 'tv' && t.media.season !== undefined && t.media.episode !== undefined
      ? `${t.media.title} · ${episodeCode(t.media.season, t.media.episode)}`
      : `${t.media.title}${t.media.year ? ` (${t.media.year})` : ''}`
    : t.name;
  const pct = t.progress === null ? null : Math.round(t.progress * 1000) / 10;

  // An unanswered confirm goes away by itself.
  useEffect(() => {
    if (!confirm || busy) return;
    const id = setTimeout(() => setConfirm(false), 6_000);
    return () => clearTimeout(id);
  }, [confirm, busy]);

  async function act(action: TransferAction) {
    setBusy(true);
    try {
      await send('POST', `/transfers/${encodeURIComponent(t.id)}/${action}`);
      await qc.invalidateQueries({ queryKey: ['transfers'] });
    } catch (err) {
      toast({ tone: 'error', title: `Could not ${action} the transfer`, detail: err instanceof Error ? err.message : undefined });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <li className="flex flex-col gap-2.5 rounded-xl bg-sunken p-3.5 hairline">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <FullText text={title} label="title" className="font-medium" />
          <FullText text={t.media ? t.name : t.path} cut="middle" label={t.media ? 'file name' : 'path'} className="font-mono text-[11px] text-muted" />
        </div>
        {statusChip(t)}
      </div>
      {t.status !== 'done' && (
        <div className="h-1 overflow-hidden rounded-full bg-white/8" role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label="Download progress">
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${t.status === 'error' ? 'bg-amber' : t.status === 'running' ? 'bg-accent' : 'bg-silver/50'} ${pct === null ? 'w-1/3 animate-pulse' : ''}`}
            style={pct === null ? undefined : { width: `${pct}%` }}
          />
        </div>
      )}
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-dim">
          {t.status === 'done'
            ? bytes(t.total ?? t.downloaded)
            : [
                `${bytes(t.downloaded)}${t.total ? ` / ${bytes(t.total)}` : ''}`,
                pct !== null ? `${pct.toFixed(pct < 10 ? 1 : 0)}%` : null,
                t.status === 'running' && t.speed > 0 ? `${bytes(t.speed)}/s` : null,
                t.status === 'running' && t.etaSeconds !== null ? `${duration(t.etaSeconds)} left` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
        </span>
        {(t.status === 'running' || t.status === 'wait' || t.status === 'ready') && (
          <IconButton label="Pause" disabled={busy} onClick={() => void act('pause')}>
            <Pause size={15} />
          </IconButton>
        )}
        {(t.status === 'pause' || t.status === 'error') && (
          <IconButton label={t.status === 'error' ? 'Retry' : 'Resume'} disabled={busy} onClick={() => void act('resume')}>
            <Play size={15} />
          </IconButton>
        )}
        {confirm ? (
          <>
            <button
              type="button"
              autoFocus
              disabled={busy}
              onClick={() => void act('remove')}
              className="h-8 rounded-lg bg-amber/15 px-2.5 text-xs font-medium text-amber disabled:opacity-60"
            >
              {busy ? 'Deleting…' : t.status === 'done' ? 'Remove from list' : 'Delete download'}
            </button>
            <IconButton label="Keep it" disabled={busy} onClick={() => setConfirm(false)}>
              <X size={15} />
            </IconButton>
          </>
        ) : (
          <IconButton label={removeLabel(t)} disabled={busy} onClick={() => setConfirm(true)}>
            <Trash2 size={15} />
          </IconButton>
        )}
      </div>
    </li>
  );
}

function removeLabel(t: Transfer): string {
  if (t.status === 'done') return 'Remove from list (the file stays)';
  return 'Delete the download: removes it from Gopeed and deletes the partial file';
}

function IconButton({ label, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink disabled:opacity-40" {...rest}>
      {children}
    </button>
  );
}
