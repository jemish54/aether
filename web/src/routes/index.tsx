import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowRight, Check, Star } from 'lucide-react';
import type { ListName, TitleSummary } from '@aether/shared';
import { libraryKey } from '@aether/shared';
import { Chip } from '../components/Chip';
import { Notice } from '../components/Notice';
import { OrbitArt } from '../components/Orbit';
import { Rail } from '../components/Rail';
import { listQuery, siloLookupQuery } from '../lib/api';
import { img } from '../lib/format';

const RAILS: { name: ListName; title: string }[] = [
  { name: 'trending-movies', title: 'Trending Movies' },
  { name: 'trending-tv', title: 'Trending Series' },
  { name: 'popular-movies', title: 'Popular Movies' },
  { name: 'popular-tv', title: 'Popular Series' },
];

export const Route = createFileRoute('/')({
  // Warm the first two rails; the rest load as they render.
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(listQuery('trending-tv'));
    void queryClient.prefetchQuery(listQuery('trending-movies'));
  },
  component: Discover,
});

function Discover() {
  const series = useQuery(listQuery('trending-tv'));
  const featured = series.data?.results.find((t) => t.backdrop && t.overview);

  return (
    <main className="mx-auto flex max-w-[1360px] flex-col gap-10 px-4 pt-6 pb-20 sm:gap-12 sm:px-10 sm:pt-8">
      {series.isError ? (
        <Notice error={series.error} title={undefined}>
          <p className="max-w-prose text-dim">Discovery uses TMDB for posters, search and episode lists.</p>
        </Notice>
      ) : (
        <>
          <Hero title={featured} pending={series.isPending} />
          {RAILS.map((r, i) => (
            <Rail key={r.name} name={r.name} title={r.title} eager={i === 0} />
          ))}
        </>
      )}
    </main>
  );
}

function Hero({ title, pending }: { title: TitleSummary | undefined; pending: boolean }) {
  const silo = useQuery(siloLookupQuery(title ? [{ tmdbId: title.id, type: title.type }] : []));
  const backdrop = img(title?.backdrop ?? null, 'w1280');
  const inSilo = title ? silo.data?.items[libraryKey(title.type, title.id)] : false;

  return (
    <section className="relative flex min-h-[360px] items-end overflow-hidden rounded-[20px] bg-surface hairline sm:min-h-[420px]">
      {backdrop ? (
        <>
          <img src={backdrop} alt="" aria-hidden="true" className="absolute inset-0 size-full object-cover opacity-55" />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-surface via-surface/80 to-transparent" />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-surface/90 to-transparent" />
        </>
      ) : (
        <OrbitArt />
      )}
      <div className="relative flex max-w-[560px] flex-col gap-4 p-6 sm:p-12">
        {title ? (
          <>
            <span className="font-mono text-xs tracking-[0.08em] text-accent uppercase">Trending this week · Series</span>
            <h1 className="text-4xl leading-[1.02] font-semibold tracking-[-0.03em] text-balance sm:text-[56px]">{title.title}</h1>
            <div className="flex flex-wrap gap-2">
              {title.year && <Chip>{title.year}</Chip>}
              {title.rating ? (
                <Chip>
                  <Star size={10} className="fill-current" aria-hidden="true" />
                  {title.rating.toFixed(1)}
                </Chip>
              ) : null}
              {inSilo && (
                <Chip variant="mint">
                  <Check size={11} strokeWidth={3} aria-hidden="true" />
                  In Silo
                </Chip>
              )}
            </div>
            <p className="line-clamp-3 text-[15px] leading-relaxed text-dim">{title.overview}</p>
            <div className="mt-2 flex flex-wrap gap-2.5">
              <Link
                to="/tv/$id"
                params={{ id: String(title.id) }}
                viewTransition
                className="flex h-11 items-center gap-2 rounded-[10px] bg-ink px-[18px] font-semibold text-canvas hover:bg-white"
              >
                Find streams <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </>
        ) : pending ? (
          <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
            <div className="h-3 w-48 animate-pulse rounded bg-raised" />
            <div className="h-12 w-80 max-w-full animate-pulse rounded-lg bg-raised" />
            <div className="h-16 w-full animate-pulse rounded bg-raised" />
          </div>
        ) : (
          <>
            <span className="font-mono text-xs tracking-[0.08em] text-accent uppercase">Aether</span>
            <h1 className="text-4xl leading-[1.02] font-semibold tracking-[-0.03em] sm:text-[56px]">Find it. Pick it. It lands in Silo.</h1>
          </>
        )}
      </div>
    </section>
  );
}
