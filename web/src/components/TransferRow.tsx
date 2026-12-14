import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Pause, Play, Trash2, X } from 'lucide-react';
import type { Transfer, TransferAction } from '@aether/shared';
import { send } from '../lib/api';
import { bytes, duration, episodeCode } from '../lib/format';
import { toast } from '../lib/toast';
import { Chip } from './Chip';
import { FullText } from './FullText';

export function statusChip(t: Transfer) {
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

export function TransferRow({ t }: { t: Transfer }) {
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
