import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ListPlus, LoaderCircle, X } from 'lucide-react';
import { sendToGopeed } from '../lib/downloads';
import { episodeCode } from '../lib/format';
import { collectBest } from '../lib/streams';
import { toast } from '../lib/toast';
import { setTransfersOpen } from '../lib/ui';

const CONCURRENCY = 2;

/**
 * Finds the best stream for every aired episode not yet in Silo and sends each to Gopeed.
 * Two-step: the first click shows the count, the second confirms.
 */
export function QueueSeason(props: { tmdbId: number; title: string; year: string | null; season: number; episodes: number[] }) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'running'>('idle');
  const [done, setDone] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const count = props.episodes.length;

  // Leaving the page or switching season cancels a run.
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    abort.current?.abort();
    setPhase('idle');
  }, [props.tmdbId, props.season]);

  async function run() {
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase('running');
    setDone(0);
    const queue = [...props.episodes];
    const missing: string[] = [];
    let sent = 0;
    const worker = async () => {
      for (let ep = queue.shift(); ep !== undefined && !ctrl.signal.aborted; ep = queue.shift()) {
        try {
          const best = await collectBest({ type: 'tv', tmdbId: props.tmdbId, season: props.season, episode: ep }, ctrl.signal);
          const media = { type: 'tv' as const, tmdbId: props.tmdbId, title: props.title, year: props.year, season: props.season, episode: ep };
          if (best && (await sendToGopeed(qc, media, best, { quiet: true }))) sent++;
          else missing.push(episodeCode(props.season, ep));
        } catch {
          if (ctrl.signal.aborted) return;
          missing.push(episodeCode(props.season, ep));
        }
        setDone((n) => n + 1);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, count) }, worker));
    if (abort.current === ctrl) abort.current = null;
    setPhase('idle');
    if (ctrl.signal.aborted) {
      if (sent) toast({ tone: 'info', title: `Stopped after ${sent} ${sent === 1 ? 'episode' : 'episodes'}` });
      return;
    }
    toast({
      tone: sent ? 'ok' : 'error',
      title: `Queued ${sent} of ${count} episodes`,
      detail: missing.length ? `No stream for ${missing.join(', ')}` : 'Silo rescans as each one finishes',
      action: sent ? { label: 'Transfers', run: () => setTransfersOpen(true) } : undefined,
    });
  }

  const base = 'flex h-[38px] shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium transition-colors';
  if (count === 0) {
    return (
      <span className={`${base} text-muted hairline`} title="Every aired episode is in Silo or already sent">
        Nothing to queue
      </span>
    );
  }
  if (phase === 'running') {
    return (
      <button type="button" onClick={() => abort.current?.abort()} className={`${base} text-ink hairline hover:bg-white/6`} aria-live="polite">
        <LoaderCircle size={14} className="animate-spin text-accent" />
        {done}/{count}
        <X size={14} className="text-muted" aria-label="Cancel" />
      </button>
    );
  }
  if (phase === 'confirm') {
    return (
      <button type="button" autoFocus onBlur={() => setPhase('idle')} onClick={() => void run()} className={`${base} bg-ink text-canvas hover:bg-white`}>
        Queue {count} {count === 1 ? 'episode' : 'episodes'}?
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setPhase('confirm')}
      title={`Find and send the best stream for ${count} missing ${count === 1 ? 'episode' : 'episodes'}`}
      className={`${base} text-ink hairline hover:bg-white/6`}
    >
      <ListPlus size={15} /> <span className="hidden sm:inline">Queue season</span>
    </button>
  );
}
