import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { libraryKey } from '@aether/shared';
import { Notice } from '../components/Notice';
import { PosterCard, PosterSkeleton } from '../components/Poster';
import { searchQuery, siloLookupQuery } from '../lib/api';

export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>): { q: string } => ({
    q: typeof search.q === 'string' ? search.q.slice(0, 200) : '',
  }),
  component: SearchPage,
});

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-7 sm:grid-cols-[repeat(auto-fill,minmax(156px,1fr))]';

function SearchPage() {
  const { q } = Route.useSearch();
  const term = q.trim();
  const { data, isPending, isError, error, isPlaceholderData } = useQuery(searchQuery(term));
  const results = data?.results ?? [];
  const silo = useQuery(siloLookupQuery(results.map((t) => ({ tmdbId: t.id, type: t.type }))));

  return (
    <main className="mx-auto flex max-w-[1360px] flex-col gap-6 px-4 pt-6 pb-20 sm:px-10 sm:pt-8">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">
          {term ? (
            <>
              <span className="text-muted">Results for </span>“{term}”
            </>
          ) : (
            'Search'
          )}
        </h1>
        {data && term && <span className="shrink-0 font-mono text-xs text-muted">{results.length} titles</span>}
      </div>

      {!term ? (
        <p className="text-dim">Type a movie or series name. Press <kbd className="rounded border border-white/12 px-1.5 font-mono text-xs">/</kbd> from anywhere.</p>
      ) : isError ? (
        <Notice error={error} />
      ) : isPending ? (
        <div className={GRID}>
          {Array.from({ length: 12 }, (_, i) => (
            <PosterSkeleton key={i} />
          ))}
        </div>
      ) : results.length === 0 ? (
        <p className="text-dim">No movies or series match “{term}”.</p>
      ) : (
        <div className={`${GRID} transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}>
          {results.map((t, i) => (
            <PosterCard key={`${t.type}-${t.id}`} title={t} inSilo={silo.data?.items[libraryKey(t.type, t.id)]} eager={i < 12} />
          ))}
        </div>
      )}
    </main>
  );
}
