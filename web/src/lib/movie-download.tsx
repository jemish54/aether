import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isSettled, type TitleDetail } from '@aether/shared';
import { BatchDialog } from '../components/BatchDialog';
import { batchesQuery, movieDefaultsQuery, transfersQuery } from './api';
import { describeProfile, useBatchActions } from './batch';
import { toast } from './toast';
import { openTransfers } from './ui';

/**
 * Everything the film page needs to start a download: one click with the saved rules, or the
 * dialog to change them first. The server keeps trying until a working link turns up.
 */
export function useMovieDownload(detail: TitleDetail, inSilo: boolean) {
  const qc = useQueryClient();
  const id = detail.id;
  const defaults = useQuery(movieDefaultsQuery);
  const batches = useQuery(batchesQuery(false));
  const transfers = useQuery(transfersQuery(false));
  const { create } = useBatchActions();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(false);

  /** A batch for this film that has not finished, or a transfer Gopeed is still working on. */
  const live = useMemo(() => {
    const batch = batches.data?.find((b) => b.kind === 'movie' && b.tmdbId === id && (b.status === 'running' || b.status === 'paused') && b.items.some((i) => !isSettled(i.state)));
    const task = transfers.data?.tasks.some((t) => t.media?.type === 'movie' && t.media.tmdbId === id && t.status !== 'error' && t.status !== 'done');
    return Boolean(batch) || Boolean(task);
  }, [batches.data, transfers.data, id]);

  const items = [{ season: 0, episode: 0, title: detail.title.slice(0, 300) }];

  /** One click with the saved rules (or the dialog, with `customize`). */
  async function start(customize: boolean, anyway = false) {
    if (busy) return;
    if (customize) {
      setDialog(true);
      return;
    }
    if (live) {
      openTransfers('batches');
      return;
    }
    if (inSilo && !anyway) {
      toast({ tone: 'info', title: `${detail.title} is already in Silo`, action: { label: 'Download anyway', run: () => void start(false, true) } });
      return;
    }
    setBusy(true);
    try {
      const profile = await qc.fetchQuery(movieDefaultsQuery);
      await create.mutateAsync({ kind: 'movie', tmdbId: id, title: detail.title, year: detail.year, items, profile });
      toast({ tone: 'ok', title: `Downloading ${detail.title}`, detail: `Following: ${describeProfile(profile)}`, action: { label: 'Batches', run: () => openTransfers('batches') } });
    } catch {
      /* the mutation already toasted the reason */
    } finally {
      setBusy(false);
    }
  }

  const dialogEl =
    dialog && defaults.data ? <BatchDialog movie title={detail.title} year={detail.year} tmdbId={id} defaults={defaults.data} anime={false} onClose={() => setDialog(false)} /> : null;

  return { start, busy, live, dialog: dialogEl, rules: defaults.data ? describeProfile(defaults.data) : '' };
}
