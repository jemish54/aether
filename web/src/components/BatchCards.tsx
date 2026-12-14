import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { isSettled, type Batch, type BatchItem, type BatchItemState } from '@aether/shared';
import { batchesQuery } from '../lib/api';
import { describeProfile, useBatchActions } from '../lib/batch';
import { episodeCode } from '../lib/format';
import { Chip } from './Chip';
import { FullText } from './FullText';

const CELL: Record<BatchItemState, string> = {
  queued: 'bg-white/15',
  searching: 'animate-pulse bg-accent/60',
  sending: 'animate-pulse bg-accent/60',
  downloading: 'bg-accent',
  waiting: 'bg-amber',
  done: 'bg-mint',
  skipped: 'bg-white/8',
  failed: 'bg-rose',
};

const WORD: Record<BatchItemState, string> = {
  queued: 'In line',
  searching: 'Searching',
  sending: 'Sending',
  downloading: 'Downloading',
  waiting: 'Waiting to retry',
  done: 'Done',
  skipped: 'Skipped',
  failed: 'Gave up',
};

export const liveBatches = (b: Batch[] | undefined) => (b ?? []).filter((x) => x.status === 'running' || x.status === 'paused');

export function BatchList({ open }: { open: boolean }) {
  const { data, isPending, isError } = useQuery({ ...batchesQuery(open), enabled: open });
  if (isPending) return <p className="px-3 py-8 text-center text-[13px] text-muted">Loading…</p>;
  if (isError) return <p className="px-3 py-8 text-center text-[13px] text-amber">Could not load batches.</p>;
  if (data.length === 0) {
    return <p className="px-3 py-8 text-center text-[13px] text-muted">No batches yet. Open a series or a film and choose Download.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {data.map((b) => (
        <BatchCard key={b.id} batch={b} />
      ))}
    </ul>
  );
}

function BatchCard({ batch }: { batch: Batch }) {
  const [open, setOpen] = useState(false);
  const { act, retryItem, remove } = useBatchActions();
  const counted = batch.items.filter((i) => i.state !== 'skipped');
  const done = counted.filter((i) => i.state === 'done').length;
  const waiting = batch.items.filter((i) => i.state === 'waiting' || i.state === 'failed');
  const pct = counted.length ? done / counted.length : 0;
  const finished = batch.status === 'done' || batch.status === 'cancelled';
  const seasons = [...new Set(batch.items.map((i) => i.season))];
  const movie = batch.kind === 'movie';
  const only = batch.items[0];
  const { raiseSize } = useBatchActions();

  return (
    <li className="flex flex-col gap-3 rounded-xl bg-raised p-3.5 hairline">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {batch.title}
            {batch.year && <span className="text-muted"> ({batch.year})</span>}
          </p>
          <p className="font-mono text-xs text-muted">
            {movie && only
              ? `Film · ${WORD[only.state]}${only.chosen ? ` · ${only.chosen.resolution}${only.chosen.size ? ` · ${only.chosen.size}` : ''}` : ''}`
              : `${done} of ${counted.length} done${waiting.length > 0 ? ` · ${waiting.length} waiting` : ''}`}
          </p>
        </div>
        <Chip variant={batch.status === 'running' ? 'accent' : batch.status === 'done' ? 'mint' : 'muted'}>
          {batch.status === 'running' ? 'Running' : batch.status === 'paused' ? 'Paused' : batch.status === 'done' ? 'Finished' : 'Cancelled'}
        </Chip>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-white/8" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${batch.title} progress`}>
        <div className="h-full rounded-full bg-mint transition-[width] duration-500" style={{ width: `${pct * 100}%` }} />
      </div>

      {/* One cell per episode, in order, a row per season. */}
      <div className={movie ? 'hidden' : 'flex flex-col gap-1.5'}>
        {seasons.map((s) => (
          <div key={s} className="flex items-center gap-2">
            <span className="w-8 shrink-0 font-mono text-[10px] text-muted">{s === 0 ? 'SP' : `S${String(s).padStart(2, '0')}`}</span>
            <div className="flex flex-1 flex-wrap gap-[3px]">
              {batch.items
                .filter((i) => i.season === s)
                .map((i) => (
                  <span key={i.episode} title={`${episodeCode(i.season, i.episode)} · ${WORD[i.state]}${i.note ? ` · ${i.note}` : ''}`} className={`h-3 w-3 rounded-[3px] ${CELL[i.state]}`} />
                ))}
            </div>
          </div>
        ))}
      </div>

      <p className="text-xs text-muted">Following: {describeProfile(batch.profile)}</p>

      {waiting.length > 0 && (
        <ul className="flex flex-col gap-1.5 rounded-lg bg-amber/6 p-2.5">
          {waiting.slice(0, open ? waiting.length : 3).map((i) => (
            <Problem
              key={`${i.season}-${i.episode}`}
              label={movie ? 'Film' : episodeCode(i.season, i.episode)}
              item={i}
              onRetry={() => retryItem.mutate({ id: batch.id, season: i.season, episode: i.episode })}
              onRaise={i.suggestGb !== null ? () => raiseSize.mutate({ id: batch.id, gb: i.suggestGb as number }) : undefined}
            />
          ))}
          {waiting.length > 3 && (
            <li>
              <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center gap-1 text-xs font-medium text-amber hover:text-white">
                <ChevronDown size={13} className={open ? 'rotate-180' : ''} aria-hidden="true" />
                {open ? 'Show fewer' : `Show all ${waiting.length}`}
              </button>
            </li>
          )}
        </ul>
      )}

      <div className="flex flex-wrap gap-1.5">
        {batch.status === 'running' && (
          <Btn icon={<Pause size={13} />} onClick={() => act.mutate({ id: batch.id, action: 'pause' })}>Pause</Btn>
        )}
        {batch.status === 'paused' && (
          <Btn icon={<Play size={13} />} onClick={() => act.mutate({ id: batch.id, action: 'resume' })}>Resume</Btn>
        )}
        {waiting.length > 0 && !finished && (
          <Btn icon={<RotateCcw size={13} />} onClick={() => act.mutate({ id: batch.id, action: 'retry' })}>Retry now</Btn>
        )}
        {batch.status === 'done' && waiting.length > 0 && (
          <Btn icon={<RotateCcw size={13} />} onClick={() => act.mutate({ id: batch.id, action: 'retry' })}>Try the rest again</Btn>
        )}
        {!finished && <Btn icon={<X size={13} />} onClick={() => act.mutate({ id: batch.id, action: 'cancel' })}>Cancel</Btn>}
        {finished && <Btn icon={<Trash2 size={13} />} onClick={() => remove.mutate(batch.id)}>Remove</Btn>}
      </div>
    </li>
  );
}

function Problem({ item, label, onRetry, onRaise }: { item: BatchItem; label: string; onRetry: () => void; onRaise?: () => void }) {
  return (
    <li className="flex items-start justify-between gap-2 text-xs">
      <div className="min-w-0">
        <span className="font-mono text-amber">{label}</span>{' '}
        <span className="text-dim">
          <FullText text={item.note || WORD[item.state]} label="reason" />
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onRaise && item.suggestGb !== null && (
          <button type="button" onClick={onRaise} className="rounded-md px-1.5 py-0.5 font-medium text-ink hairline hover:bg-white/8">
            Allow up to {item.suggestGb} GB
          </button>
        )}
        {isSettled(item.state) || item.state === 'waiting' ? (
          <button type="button" onClick={onRetry} className="rounded-md px-1.5 py-0.5 font-medium text-amber hover:bg-amber/10">
            Retry
          </button>
        ) : null}
      </div>
    </li>
  );
}

function Btn({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-silver hairline hover:text-white">
      {icon}
      {children}
    </button>
  );
}
