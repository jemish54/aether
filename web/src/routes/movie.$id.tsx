import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { Check, Download, LoaderCircle, SlidersHorizontal } from 'lucide-react';
import { libraryKey } from '@aether/shared';
import { AddToList } from '../components/AddToList';
import { Chip } from '../components/Chip';
import { Notice } from '../components/Notice';
import { StreamPanel } from '../components/StreamPanel';
import { TitleDetails } from '../components/TitleDetails';
import { TitleHero, TitleHeroSkeleton } from '../components/TitleHero';
import { siloLookupQuery, titleQuery } from '../lib/api';
import { useMovieDownload } from '../lib/movie-download';

export const Route = createFileRoute('/movie/$id')({
  loader: ({ context: { queryClient }, params }) => queryClient.ensureQueryData(titleQuery('movie', Number(params.id))),
  pendingComponent: TitleHeroSkeleton,
  errorComponent: ({ error }) => (
    <main className="mx-auto max-w-[1360px] px-4 py-10 sm:px-10">
      <Notice error={error} />
    </main>
  ),
  component: MoviePage,
});

function MoviePage() {
  const id = Number(Route.useParams().id);
  const { data: detail } = useQuery(titleQuery('movie', id));
  const silo = useQuery(siloLookupQuery([{ tmdbId: id, type: 'movie' }]));
  if (!detail) return <TitleHeroSkeleton />;
  const inSilo = silo.data?.items[libraryKey('movie', id)];
  const dl = useMovieDownload(detail, Boolean(inSilo));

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
                onClick={() => void dl.start(false)}
                className="flex h-11 items-center gap-2 rounded-[10px] bg-ink px-4 font-semibold text-canvas transition-colors hover:bg-white disabled:opacity-60"
              >
                {dl.busy || dl.live ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
                {dl.busy ? 'Starting…' : dl.live ? 'On its way' : 'Download movie'}
              </button>
              <button
                type="button"
                disabled={dl.busy}
                onClick={() => void dl.start(true)}
                className="flex h-11 items-center gap-2 rounded-[10px] bg-surface/80 px-3.5 text-silver hairline hover:text-white disabled:opacity-60"
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                Customize
              </button>
              <AddToList type="movie" tmdbId={id} />
            </div>
            {dl.rules && <p className="font-mono text-xs text-muted">One click follows your rules: {dl.rules}</p>}
          </div>
        }
        silo={
          inSilo ? (
            <Chip variant="mint">
              <Check size={11} strokeWidth={3} aria-hidden="true" />
              In Silo
            </Chip>
          ) : null
        }
      />
      {dl.dialog}
      <main className="mx-auto flex max-w-[1360px] px-4 pt-7 pb-24 sm:px-10">
        <StreamPanel
          heading="Streams"
          media={{ type: 'movie', tmdbId: id, title: detail.title, year: detail.year }}
        />
      </main>
      <TitleDetails detail={detail} />
    </>
  );
}
