import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Check, Download, SlidersHorizontal } from 'lucide-react';
import { AddToList } from '../components/AddToList';
import { Chip } from '../components/Chip';
import { EpisodeList, EpisodeListSkeleton } from '../components/EpisodeList';
import { Notice } from '../components/Notice';
import { StreamPanel } from '../components/StreamPanel';
import { TitleDetails } from '../components/TitleDetails';
import { TitleHero, TitleHeroSkeleton } from '../components/TitleHero';
import type { TitleDetail } from '@aether/shared';
import { seasonQuery, siloSeriesQuery, titleQuery, transfersQuery } from '../lib/api';
import { episodeCode, upcoming } from '../lib/format';
import { useSeriesDownload } from '../lib/series-download';

interface TvSearch {
  season?: number;
  episode?: number;
}

const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n < 10_000 ? n : undefined;
};

export const Route = createFileRoute('/tv/$id')({
  validateSearch: (s: Record<string, unknown>): TvSearch => ({ season: int(s.season), episode: int(s.episode) }),
  loader: ({ context: { queryClient }, params }) => queryClient.ensureQueryData(titleQuery('tv', Number(params.id))),
  pendingComponent: TitleHeroSkeleton,
  errorComponent: ({ error }) => (
    <main className="mx-auto max-w-[1360px] px-4 py-10 sm:px-10">
      <Notice error={error} />
    </main>
  ),
  component: SeriesPage,
});

function SeriesPage() {
  const id = Number(Route.useParams().id);
  const { data: detail } = useQuery(titleQuery('tv', id));
  return detail ? <SeriesView detail={detail} /> : <TitleHeroSkeleton />;
}

function SeriesView({ detail }: { detail: TitleDetail }) {
  const id = detail.id;
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const silo = useQuery(siloSeriesQuery(id));
  const dl = useSeriesDownload(detail);

  const seasons = detail.seasons;
  const season =
    search.season ?? (seasons.find((s) => s.number >= 1) ?? seasons[0])?.number ?? undefined;
  const seasonData = useQuery({ ...seasonQuery(id, season ?? 1), enabled: season !== undefined });

  const haveInSeason = useMemo(
    () => new Set(season !== undefined ? (silo.data?.seasons[String(season)] ?? []) : []),
    [silo.data, season],
  );
  const transfers = useQuery(transfersQuery(false));
  // Episodes already handed to Gopeed (and not failed) are never queued twice.
  const inFlight = useMemo(() => {
    const set = new Set(
      (transfers.data?.tasks ?? [])
        .filter((t) => t.media?.tmdbId === id && t.media.season === season && t.status !== 'error' && t.media.episode !== undefined)
        .map((t) => t.media?.episode as number),
    );
    // Episodes a running batch has not finished are on their way too.
    for (const e of seasonData.data?.episodes ?? []) if (season !== undefined && dl.pending(season, e.number)) set.add(e.number);
    return set;
  }, [transfers.data, id, season, seasonData.data, dl]);
  const episodes = seasonData.data?.episodes ?? [];
  // Default pick: the first aired episode not yet in Silo.
  const episode =
    search.episode ??
    (episodes.find((e) => !haveInSeason.has(e.number) && !upcoming(e.airDate)) ?? episodes[0])?.number;
  const current = episodes.find((e) => e.number === episode);
  const missing = useMemo(
    () =>
      episodes.filter((e) => !haveInSeason.has(e.number) && !inFlight.has(e.number) && !upcoming(e.airDate)).map((e) => e.number),
    [episodes, haveInSeason, inFlight],
  );

  const pickEpisode = useCallback(
    (n: number) => void navigate({ search: (prev) => ({ ...prev, season, episode: n }), replace: true, resetScroll: false }),
    [navigate, season],
  );

  const siloCount = Object.values(silo.data?.seasons ?? {}).reduce((n, eps) => n + eps.length, 0);

  return (
    <>
      <title>{`${detail.title} · Aether`}</title>
      <TitleHero
        detail={detail}
        actions={
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={dl.busy}
                onClick={() => void dl.start(dl.realSeasons, false)}
                className="flex h-11 items-center gap-2 rounded-[10px] bg-ink px-4 font-semibold text-canvas transition-colors hover:bg-white disabled:opacity-60"
              >
                <Download size={16} aria-hidden="true" />
                {dl.busy ? 'Planning…' : 'Download series'}
              </button>
              <button
                type="button"
                disabled={dl.busy}
                onClick={() => void dl.start(dl.realSeasons, true)}
                className="flex h-11 items-center gap-2 rounded-[10px] bg-surface/80 px-3.5 text-silver hairline hover:text-white disabled:opacity-60"
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                Customize
              </button>
              <AddToList type="tv" tmdbId={id} />
            </div>
            {dl.rules && <p className="font-mono text-xs text-muted">One click follows your rules: {dl.rules}</p>}
          </div>
        }
        silo={
          siloCount > 0 ? (
            <Chip variant="mint">
              <Check size={11} strokeWidth={3} aria-hidden="true" />
              {siloCount} {siloCount === 1 ? 'episode' : 'episodes'} in Silo
            </Chip>
          ) : null
        }
      />
      {dl.dialog}
      <main className="mx-auto flex max-w-[1360px] flex-wrap items-start gap-6 px-4 pt-7 pb-24 sm:px-10">
        <aside className="flex min-w-0 flex-[1_1_340px] flex-col gap-3 lg:max-w-[420px]">
          <div
            role="tablist"
            aria-label="Seasons"
            className="flex gap-1 overflow-x-auto rounded-[10px] bg-surface p-[3px] hairline [scrollbar-width:none]"
          >
            {seasons.map((s) => {
              const on = s.number === season;
              const full = (silo.data?.seasons[String(s.number)]?.length ?? 0) >= s.episodeCount;
              return (
                <button
                  key={s.number}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() =>
                    void navigate({ search: { season: s.number, episode: undefined }, replace: true, resetScroll: false })
                  }
                  className={`flex shrink-0 items-center gap-1.5 rounded-[7px] px-3 py-1.5 whitespace-nowrap transition-colors ${
                    on ? 'bg-white/8 font-medium text-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  {s.number === 0 ? 'Specials' : `Season ${s.number}`}
                  {full && <span className="size-1.5 rounded-full bg-mint" aria-label="complete in Silo" />}
                </button>
              );
            })}
          </div>
          {season !== undefined && seasonData.data && (
            <div className="flex items-center justify-between gap-3 pl-1">
              <span className="min-w-0 truncate font-mono text-xs text-muted">
                {episodes.length} episodes
                {missing.length > 0 && missing.length < episodes.length ? ` · ${missing.length} to get` : ''}
              </span>
              <span className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  disabled={dl.busy || missing.length === 0}
                  onClick={() => void dl.start([season], false)}
                  className="flex h-8 items-center gap-1.5 rounded-lg bg-surface px-2.5 text-[13px] font-medium text-silver hairline hover:text-white disabled:opacity-40"
                >
                  <Download size={13} aria-hidden="true" />
                  {season === 0 ? 'Get specials' : 'Get season'}
                </button>
                <button
                  type="button"
                  disabled={dl.busy}
                  onClick={() => void dl.start([season], true)}
                  aria-label="Customize this download"
                  className="grid size-8 place-items-center rounded-lg bg-surface text-muted hairline hover:text-white disabled:opacity-40"
                >
                  <SlidersHorizontal size={13} aria-hidden="true" />
                </button>
              </span>
            </div>
          )}
          {seasonData.isError ? (
            <Notice error={seasonData.error} />
          ) : seasonData.isPending ? (
            <EpisodeListSkeleton />
          ) : (
            <EpisodeList episodes={episodes} selected={episode} inSilo={haveInSeason} inFlight={inFlight} onSelect={pickEpisode} />
          )}
        </aside>
        <StreamPanel
          media={
            season !== undefined && episode !== undefined && current
              ? { type: 'tv', tmdbId: id, title: detail.title, year: detail.year, season, episode }
              : null
          }
          heading={current ? `Streams · ${episodeCode(current.season, current.number)} ${current.title}` : 'Streams'}
          selectedProviders={dl.seriesProviders}
          onChangeProviders={dl.setSeriesProviders}
        />
      </main>
      <TitleDetails detail={detail} />
    </>
  );
}
