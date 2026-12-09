import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomItem, DiscoverFilter, Genre, HomeLayout, HomeRail, MediaType, RailSource, TitleSummary } from '@aether/shared';
import { LANGUAGES, countryName } from '@aether/shared';
import { genresQuery, homeQuery, send } from './api';
import { toast } from './toast';
import { flashRail } from './ui';

/** Ids are made in the browser, which may be on plain http (no crypto.randomUUID). */
export const newRailId = (): string => `list-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`;

/** A hand-made list's compact item as a card-ready title. */
export const toSummary = (i: CustomItem): TitleSummary => ({ ...i, overview: '', backdrop: null });

const SORT_LABEL = { popular: 'Popular', 'top-rated': 'Top rated', newest: 'New' } as const;

const years = (f: DiscoverFilter): string =>
  f.yearFrom && f.yearTo ? (f.yearFrom === f.yearTo ? String(f.yearFrom) : `${f.yearFrom}–${f.yearTo}`) : f.yearFrom ? `${f.yearFrom} on` : f.yearTo ? `to ${f.yearTo}` : '';

/** "made in India", "streaming in India", "in Indian cinemas": where a filter looks. Empty when it has no region. */
export function regionText(f: DiscoverFilter): string {
  const made = countryName(f.originCountry);
  if (made) return `made in ${made}`;
  const a = f.availableIn;
  if (a) {
    const where = countryName(a.country) ?? a.country;
    const services = a.providers.map((p) => p.name).filter(Boolean).join(', ');
    return services ? `on ${services} in ${where}` : `streaming in ${where}`;
  }
  const shown = f.type === 'movie' ? countryName(f.releasedIn) : undefined;
  return shown ? `released in ${shown}` : '';
}

export const lengthText = (f: DiscoverFilter): string =>
  f.runtimeMin && f.runtimeMax ? `${f.runtimeMin}–${f.runtimeMax} min` : f.runtimeMin ? `${f.runtimeMin}+ min` : f.runtimeMax ? `up to ${f.runtimeMax} min` : '';

const STATUS_LABEL = { returning: 'still running', ended: 'finished', canceled: 'cancelled' } as const;

/** "Top rated Action & Science Fiction movies from 2010": what a filter row is called until renamed. */
export function suggestTitle(f: DiscoverFilter, genres: Genre[]): string {
  const names = f.genres.map((id) => genres.find((g) => g.id === id)?.name).filter(Boolean);
  const noun = f.type === 'movie' ? 'movies' : 'series';
  const lang = LANGUAGES.find((l) => l.code === f.language)?.name;
  const who = [f.people[0]?.name, f.companies[0]?.name, f.keywords[0]?.name].filter(Boolean)[0];
  const when = years(f);
  const status = f.type === 'tv' && f.status ? STATUS_LABEL[f.status] : '';
  return [SORT_LABEL[f.sort], lang, names.join(' & '), noun, regionText(f), status, who ? `· ${who}` : '', when ? `· ${when}` : ''].filter(Boolean).join(' ');
}

/** Genre names for both kinds of title, loaded once and shared by every caller. */
export function useGenreNames(): (type: MediaType, id: number) => string | undefined {
  const movie = useQuery(genresQuery('movie')).data;
  const tv = useQuery(genresQuery('tv')).data;
  return (type, id) => (type === 'movie' ? movie : tv)?.find((g) => g.id === id)?.name;
}

/** One line saying what a row shows: "Movies · Action, Sci-Fi · 2010s · 7+". */
export function describeSource(source: RailSource, genreName: (type: MediaType, id: number) => string | undefined): string {
  switch (source.kind) {
    case 'builtin':
      return 'TMDB chart';
    case 'search':
      return `Search “${source.query}”`;
    case 'tmdb-list':
      return `TMDB list ${source.listId}`;
    case 'custom':
      return `${source.items.length} ${source.items.length === 1 ? 'title' : 'titles'} · hand-picked`;
    case 'discover': {
      const lang = LANGUAGES.find((l) => l.code === source.language)?.name;
      const parts = [
        source.type === 'movie' ? 'Movies' : 'Series',
        source.genres.map((id) => genreName(source.type, id)).filter(Boolean).join(', '),
        lang,
        regionText(source),
        lengthText(source),
        source.type === 'tv' && source.status ? STATUS_LABEL[source.status] : '',
        (source.excludeGenres ?? []).map((id) => genreName(source.type, id)).filter(Boolean).map((n) => `no ${n}`).join(', '),
        [...source.companies, ...source.keywords, ...source.people].map((t) => t.name).filter(Boolean).join(', '),
        years(source),
        source.minRating ? `${source.minRating}+` : '',
        source.sort === 'top-rated' ? 'top rated' : source.sort === 'newest' ? 'newest' : '',
      ];
      return parts.filter(Boolean).join(' · ');
    }
  }
}

export const customRails = (rails: readonly HomeRail[]) =>
  rails.filter((r): r is HomeRail & { source: { kind: 'custom'; items: CustomItem[] } } => r.source.kind === 'custom');

export const inList = (rail: HomeRail, type: MediaType, id: number): boolean =>
  rail.source.kind === 'custom' && rail.source.items.some((i) => i.type === type && i.id === id);

/** Saves the whole layout. The page updates at once and rolls back if the server refuses. */
export function useSaveHome() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['home'],
    mutationFn: (layout: HomeLayout) => send<HomeLayout>('PUT', '/home', layout),
    onMutate: async (layout) => {
      await qc.cancelQueries({ queryKey: ['home'] });
      const previous = qc.getQueryData<HomeLayout>(['home']);
      qc.setQueryData(['home'], layout);
      return { previous };
    },
    onError: (err, _layout, ctx) => {
      if (ctx?.previous) qc.setQueryData(['home'], ctx.previous);
      toast({ tone: 'error', title: 'Could not save the home page', detail: err.message });
    },
    // With several saves in flight, only the last one refetches.
    onSettled: () => {
      if (qc.isMutating({ mutationKey: ['home'] }) <= 1) void qc.invalidateQueries({ queryKey: ['home'] });
    },
  });
}

export function useResetHome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => send<HomeLayout>('DELETE', '/home'),
    onSuccess: (layout) => qc.setQueryData(['home'], layout),
    onError: (err) => toast({ tone: 'error', title: 'Could not reset the home page', detail: err.message }),
  });
}

/** Add or remove a title in a hand-made list, or start a new list with it. Each answer is the new layout. */
export function useListItems() {
  const qc = useQueryClient();
  const apply = (layout: HomeLayout) => qc.setQueryData(['home'], layout);
  const fail = (title: string) => (err: Error) => toast({ tone: 'error', title, detail: err.message });
  return {
    add: useMutation({
      mutationFn: (v: { listId: string; type: MediaType; tmdbId: number }) =>
        send<HomeLayout>('POST', `/home/lists/${v.listId}/items`, { type: v.type, tmdbId: v.tmdbId }),
      onSuccess: apply,
      onError: fail('Could not add to the list'),
    }),
    remove: useMutation({
      mutationFn: (v: { listId: string; type: MediaType; tmdbId: number }) =>
        send<HomeLayout>('DELETE', `/home/lists/${v.listId}/items/${v.type}/${v.tmdbId}`),
      onSuccess: apply,
      onError: fail('Could not remove from the list'),
    }),
    create: useMutation({
      mutationFn: async (v: { title: string; first?: { type: MediaType; tmdbId: number } }) => {
        const made = await send<{ id: string; layout: HomeLayout }>('POST', '/home/lists', { title: v.title });
        if (!v.first) return made.layout;
        return send<HomeLayout>('POST', `/home/lists/${made.id}/items`, v.first);
      },
      onSuccess: apply,
      onError: fail('Could not create the list'),
    }),
  };
}

/**
 * Everything the customize panel does to the layout. Each change saves at once; removals and
 * resets can be undone from a toast, which puts the whole previous layout back.
 */
export function useHomeEditor() {
  const home = useQuery(homeQuery);
  const save = useSaveHome();
  const reset = useResetHome();
  const rails = home.data?.rails ?? null;

  const commit = (next: HomeRail[]) => save.mutate({ rails: next });
  const undoTo = (previous: HomeRail[]) => ({ label: 'Undo', run: () => commit(previous) });

  return {
    rails,
    loading: home.isPending,
    update: (id: string, patch: Partial<HomeRail>) => rails && commit(rails.map((r) => (r.id === id ? { ...r, ...patch } : r))),
    reorder: (from: number, to: number) => {
      if (!rails || from === to) return;
      const next = [...rails];
      next.splice(to, 0, next.splice(from, 1)[0]!);
      commit(next);
      flashRail(next[to]!.id);
    },
    add: (rail: HomeRail) => {
      if (!rails || rails.some((r) => r.id === rail.id)) return;
      commit([...rails, rail]);
      flashRail(rail.id);
    },
    remove: (id: string) => {
      const row = rails?.find((r) => r.id === id);
      if (!rails || !row) return;
      commit(rails.filter((r) => r.id !== id));
      toast({ tone: 'info', title: `Removed “${row.title}”`, action: undoTo(rails) });
    },
    reset: () => {
      if (!rails) return;
      reset.mutate(undefined, { onSuccess: () => toast({ tone: 'info', title: 'Home page reset', action: undoTo(rails) }) });
    },
  };
}
