import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ListName } from '@aether/shared';
import { libraryKey } from '@aether/shared';
import { listQuery, siloLookupQuery } from '../lib/api';
import { PosterCard, PosterSkeleton } from './Poster';

const CARD = 'w-[132px] shrink-0 sm:w-[156px]';

export function Rail({ name, title, eager }: { name: ListName; title: string; eager?: boolean }) {
  const { data, isPending, isError } = useQuery(listQuery(name));
  const items = data?.results ?? [];
  const silo = useQuery(siloLookupQuery(items.map((t) => ({ tmdbId: t.id, type: t.type }))));
  const scroller = useRef<HTMLDivElement>(null);

  if (isError) return null; // The page shows one notice for all rails.

  const scroll = (dir: 1 | -1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  return (
    <section className="group/rail flex flex-col gap-4" aria-labelledby={`rail-${name}`}>
      <div className="flex items-center justify-between gap-4">
        <h2 id={`rail-${name}`} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        <div className="hidden gap-1 sm:flex">
          {([-1, 1] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => scroll(dir)}
              aria-label={dir < 0 ? `Scroll ${title} left` : `Scroll ${title} right`}
              className="grid size-8 place-items-center rounded-lg text-muted opacity-0 transition hairline hover:text-ink group-hover/rail:opacity-100 focus-visible:opacity-100"
            >
              {dir < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </button>
          ))}
        </div>
      </div>
      <div
        ref={scroller}
        className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-10 sm:scroll-px-10 sm:px-10 [&::-webkit-scrollbar]:hidden"
      >
        {isPending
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
    </section>
  );
}
