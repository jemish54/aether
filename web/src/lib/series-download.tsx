import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { normalizeProviders, type BatchProfile, type TitleDetail } from '@aether/shared';
import { BatchDialog } from '../components/BatchDialog';
import { ApiRequestError, allEpisodesQuery, batchDefaultsQuery, batchesQuery, send, seriesProvidersQuery, siloSeriesQuery, transfersQuery } from './api';
import { defaultScope, describeProfile, planBatch, useBatchActions } from './batch';
import { toast } from './toast';
import { openTransfers } from './ui';

/**
 * Everything the series page needs to start a batch: one click with the saved rules, or the
 * dialog to change them first. Episodes of every season are fetched only when asked for.
 */
export function useSeriesDownload(detail: TitleDetail) {
  const qc = useQueryClient();
  const id = detail.id;
  const silo = useQuery(siloSeriesQuery(id));
  const transfers = useQuery(transfersQuery(false));
  const batches = useQuery(batchesQuery(false));
  const defaults = useQuery(batchDefaultsQuery);
  const pinnedQuery = useQuery(seriesProvidersQuery(id));
  const seriesProviders = pinnedQuery.data ?? [];
  const { create } = useBatchActions();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ seasons: number[]; episodes: Awaited<ReturnType<typeof loadEpisodes>> } | null>(null);

  const saveProviders = useMutation({
    mutationFn: (providers: string[]) => send<{ providers: string[] }>('PUT', `/series/${id}/providers`, { providers: normalizeProviders(providers) }),
    onSuccess: (res) => {
      qc.setQueryData(['series-providers', id], res.providers);
    },
    onError: (err) => {
      toast({ tone: 'error', title: 'Could not save providers', detail: err instanceof ApiRequestError ? err.message : 'Could not reach the Aether server' });
    },
  });

  const setSeriesProviders = useCallback(
    async (providers: string[]) => {
      await saveProviders.mutateAsync(providers);
    },
    [saveProviders],
  );

  const effectiveDefaults: BatchProfile | undefined = useMemo(() => {
    if (!defaults.data) return undefined;
    return seriesProviders.length > 0 ? { ...defaults.data, providers: seriesProviders } : defaults.data;
  }, [defaults.data, seriesProviders]);

  const have = useCallback((s: number, e: number) => (silo.data?.seasons[String(s)] ?? []).includes(e), [silo.data]);
  // Episodes already with Gopeed, or in a batch that has not finished them.
  const pendingSet = useMemo(() => {
    const set = new Set<string>();
    for (const t of transfers.data?.tasks ?? []) {
      if (t.media?.tmdbId === id && t.media.season !== undefined && t.media.episode !== undefined && t.status !== 'error') set.add(`${t.media.season}:${t.media.episode}`);
    }
    for (const b of batches.data ?? []) {
      if (b.tmdbId !== id || (b.status !== 'running' && b.status !== 'paused')) continue;
      for (const i of b.items) if (i.state !== 'done' && i.state !== 'skipped' && i.state !== 'failed') set.add(`${i.season}:${i.episode}`);
    }
    return set;
  }, [transfers.data, batches.data, id]);
  const pending = useCallback((s: number, e: number) => pendingSet.has(`${s}:${e}`), [pendingSet]);

  async function loadEpisodes() {
    return qc.fetchQuery(allEpisodesQuery(id));
  }

  const realSeasons = detail.seasons.filter((s) => s.number > 0).map((s) => s.number);

  /** One click with the saved rules (or the dialog, with `customize`). */
  async function start(seasons: number[], customize: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const [episodes, baseProfile, pinned] = await Promise.all([
        loadEpisodes(),
        qc.fetchQuery(batchDefaultsQuery),
        qc.fetchQuery(seriesProvidersQuery(id)),
      ]);
      const profile: BatchProfile = pinned.length > 0 ? { ...baseProfile, providers: pinned } : baseProfile;
      const plan = planBatch(episodes, defaultScope(seasons), have, pending);
      if (customize || plan.tooMany) {
        setDialog({ seasons, episodes });
        return;
      }
      if (plan.items.length === 0) {
        toast({ tone: 'info', title: 'Nothing to download', detail: 'Everything here is already in Silo, coming, or not aired yet.' });
        return;
      }
      const batch = await create.mutateAsync({ tmdbId: id, title: detail.title, year: detail.year, items: plan.items, profile });
      toast({
        tone: 'ok',
        title: `Downloading ${batch.items.filter((i) => i.state !== 'skipped').length} episodes`,
        detail: `Following: ${describeProfile(profile)}`,
        action: { label: 'Transfers', run: () => openTransfers() },
      });
    } catch {
      toast({ tone: 'error', title: 'Could not plan the download', detail: 'TMDB or the Aether server did not answer.' });
    } finally {
      setBusy(false);
    }
  }

  const dialogEl = dialog && effectiveDefaults ? (
    <BatchDialog
      title={detail.title}
      year={detail.year}
      tmdbId={id}
      seasons={detail.seasons}
      episodes={dialog.episodes}
      defaults={effectiveDefaults}
      anime={detail.anime}
      have={have}
      pending={pending}
      initialSeasons={dialog.seasons}
      onSaveSeriesProviders={setSeriesProviders}
      onClose={() => setDialog(null)}
    />
  ) : null;

  return {
    start,
    busy,
    dialog: dialogEl,
    realSeasons,
    rules: effectiveDefaults ? describeProfile(effectiveDefaults) : '',
    pending,
    seriesProviders,
    setSeriesProviders: (providers: string[]) => void setSeriesProviders(providers),
  };
}
