import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowRight, Check, SlidersHorizontal, Star } from 'lucide-react';
import type { TitleSummary } from '@aether/shared';
import { libraryKey } from '@aether/shared';
import { Chip } from '../components/Chip';
import { CustomizePanel } from '../components/customize/CustomizePanel';
import { Notice } from '../components/Notice';
import { OrbitArt } from '../components/Orbit';
import { Rail } from '../components/Rail';
import { homeQuery, listQuery, railQuery, siloLookupQuery } from '../lib/api';
import { img } from '../lib/format';
import { useHomeEditor } from '../lib/home';

export const Route = createFileRoute('/')({
  // Warm the hero and the first two rows; the rest load as they render.
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(listQuery('trending-tv'));
    void queryClient
      .ensureQueryData(homeQuery)
      .then((home) => {
        for (const r of home.rails.filter((r) => !r.hidden).slice(0, 2)) void queryClient.prefetchQuery(railQuery(r.source));
      })
      .catch(() => {});
  },
  component: Discover,
});

function Discover() {
  const series = useQuery(listQuery('trending-tv'));
  const editor = useHomeEditor();
  const [customizing, setCustomizing] = useState(false);
  const featured = series.data?.results.find((t) => t.backdrop && t.overview);
  const shown = editor.rails?.filter((r) => !r.hidden) ?? [];

  return (
    // While the panel is open on a wide screen, the page makes room for it instead of hiding behind it.
    <div className={`transition-[padding] duration-300 ease-out ${customizing ? 'lg:pr-[468px]' : ''}`}>
      <main className="mx-auto flex max-w-[1360px] flex-col gap-10 px-4 pt-6 pb-20 sm:gap-12 sm:px-10 sm:pt-8">
        {series.isError ? (
          <Notice error={series.error} title={undefined}>
            <p className="max-w-prose text-dim">Discovery uses TMDB for posters, search and episode lists.</p>
          </Notice>
        ) : (
          <>
            <Hero title={featured} pending={series.isPending} />

            <div className="-mb-4 flex justify-end sm:-mb-6">
              <button
                type="button"
                onClick={() => setCustomizing((c) => !c)}
                aria-expanded={customizing}
                disabled={editor.rails === null}
                className="flex h-9 items-center gap-2 rounded-[10px] bg-surface px-3 text-[13px] font-medium text-silver hairline hover:border-white/16 hover:text-white disabled:opacity-40 aria-expanded:border-accent/50 aria-expanded:text-accent-soft"
              >
                <SlidersHorizontal size={15} aria-hidden="true" /> Customize
              </button>
            </div>

            {editor.rails === null ? (
              <RailSkeletons />
            ) : shown.length === 0 ? (
              <div className="flex flex-col items-start gap-3 rounded-2xl bg-surface p-6 hairline sm:p-8">
                <p className="text-base font-medium">{editor.rails.length === 0 ? 'Your home page is empty' : 'Every row is hidden'}</p>
                <p className="max-w-prose text-dim">
                  {editor.rails.length === 0 ? 'Add a few rows, or reset to the starting set.' : 'Open Customize to show them again.'}
                </p>
                <button type="button" onClick={() => setCustomizing(true)} className="mt-1 h-10 rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white">
                  Customize
                </button>
              </div>
            ) : (
              shown.map((r, i) => <Rail key={r.id} rail={r} eager={i === 0} />)
            )}
          </>
        )}
      </main>
      {customizing && <CustomizePanel editor={editor} onClose={() => setCustomizing(false)} />}
    </div>
  );
}

function RailSkeletons() {
  return (
    <div className="flex flex-col gap-10" aria-busy="true" aria-label="Loading your home page">
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-4">
          <div className="h-5 w-40 animate-pulse rounded bg-surface" />
          <div className="flex gap-4 overflow-hidden">
            {Array.from({ length: 8 }, (_, j) => (
              <div key={j} className="aspect-[2/3] w-[132px] shrink-0 animate-pulse rounded-xl bg-surface hairline sm:w-[156px]" />
            ))}
          </div>
        </div>
      ))}
    </div>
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
