import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { HomeRail } from '@aether/shared';
import { libraryKey } from '@aether/shared';
import { railQuery, siloLookupQuery } from '../lib/api';
import { toSummary } from '../lib/home';
import { useRailPointed } from '../lib/ui';
import { PosterCard, PosterSkeleton } from './Poster';

const CARD = 'w-[132px] shrink-0 sm:w-[156px]';

export function Rail({ rail, eager }: { rail: HomeRail; eager?: boolean }) {
  const { source } = rail;
  const { data, isPending, isError, error } = useQuery(railQuery(source));
  const items = source.kind === 'custom' ? source.items.map(toSummary) : (data?.results ?? []);
  const silo = useQuery(siloLookupQuery(items.map((t) => ({ tmdbId: t.id, type: t.type }))));
  const scroller = useRef<HTMLDivElement>(null);
  const pointed = useRailPointed(rail.id);
  const loading = source.kind !== 'custom' && isPending;

  const scroll = (dir: 1 | -1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  return (
    <section id={`row-${rail.id}`} className="group/rail relative flex scroll-mt-24 flex-col gap-4" aria-labelledby={`rail-${rail.id}`}>
      {/* Lit while the customize panel points at this row, or briefly after it is added or moved. */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-x-3 -inset-y-3 rounded-3xl bg-accent/[0.05] ring-1 ring-accent/45 transition-opacity duration-200 ${pointed ? 'ring-flash opacity-100' : 'opacity-0'}`}
      />
      <div className="relative flex items-center justify-between gap-4">
        <h2 id={`rail-${rail.id}`} className="text-lg font-semibold tracking-tight">
          {rail.title}
        </h2>
        <div className="hidden gap-1 sm:flex">
          {([-1, 1] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => scroll(dir)}
              aria-label={dir < 0 ? `Scroll ${rail.title} left` : `Scroll ${rail.title} right`}
              className="grid size-8 place-items-center rounded-lg text-muted opacity-0 transition hairline hover:text-ink group-hover/rail:opacity-100 focus-visible:opacity-100"
            >
              {dir < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </button>
          ))}
        </div>
      </div>

      {isError ? (
        <p role="alert" className="relative rounded-xl bg-surface px-4 py-3 text-[13px] text-amber hairline">
          Could not load this row. {error instanceof Error ? error.message : ''}
        </p>
      ) : !loading && items.length === 0 ? (
        <p className="relative rounded-xl bg-surface px-4 py-3 text-[13px] text-muted hairline">
          {source.kind === 'custom'
            ? 'Nothing here yet. Open any movie or series and choose Add to list, or fill it from Customize.'
            : 'No titles match this row.'}
        </p>
      ) : (
        <div
          ref={scroller}
          className="relative -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-10 sm:scroll-px-10 sm:px-10 [&::-webkit-scrollbar]:hidden"
        >
          {loading
            ? Array.from({ length: 8 }, (_, i) => (
                <div key={i} className={CARD}>
                  <PosterSkeleton />
                </div>
              ))
            : items.map((t, i) => (
                <div key={`${t.type}-${t.id}`} className={CARD}>
                  <PosterCard title={t} inSilo={silo.data?.items[libraryKey(t.type, t.id)]} eager={eager && i < 6} />
                </div>
              ))}
        </div>
      )}
    </section>
  );
}
