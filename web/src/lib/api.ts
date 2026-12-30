import type {
  ApiError,
  Batch,
  BatchProfile,
  Episode,
  DiscoverFilter,
  FindKind,
  FindResults,
  Genre,
  Provider,
  Health,
  HomeLayout,
  Library,
  RailSource,
  ListName,
  MediaType,
  PluginsState,
  SeasonDetail,
  Settings,
  SiloLookup,
  SiloSeries,
  TitleDetail,
  TitleList,
  Transfers,
  UserList,
} from '@aether/shared';
import { DEFAULT_MOVIE_PROFILE, libraryKey } from '@aether/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Fetches JSON from the Aether API and unwraps the `{ error }` envelope. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers: { accept: 'application/json', ...init?.headers } });
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Aether server is unreachable');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, body?.error.code ?? 'HTTP_ERROR', body?.error.message ?? res.statusText);
  }
  return (await res.json()) as T;
}

export function send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return api<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
}

/** Retry only what can recover by itself: network blips and upstream 5xx. Config errors (503) never. */
export function shouldRetry(count: number, err: unknown): boolean {
  if (count >= 2) return false;
  return err instanceof ApiRequestError && (err.status === 0 || err.status === 502);
}

export const isNotConfigured = (err: unknown, code: string) => err instanceof ApiRequestError && err.code === code;

export const healthQuery = queryOptions({
  queryKey: ['health'],
  queryFn: () => api<Health>('/health'),
  refetchInterval: 30_000,
});

const TEN_MIN = 10 * 60_000;

export const listQuery = (name: ListName) =>
  queryOptions({
    queryKey: ['tmdb', 'list', name],
    queryFn: () => api<TitleList>(`/tmdb/lists/${name}`),
    staleTime: TEN_MIN,
  });

export const homeQuery = queryOptions({
  queryKey: ['home'],
  queryFn: () => api<HomeLayout>('/home'),
  staleTime: 60_000,
});

const discoverParams = (f: DiscoverFilter): string => {
  const q = new URLSearchParams({ type: f.type, sort: f.sort });
  const ids = (key: string, tags: readonly { id: number }[]) => tags.length && q.set(key, tags.map((t) => t.id).join(','));
  ids('genres', f.genres.map((id) => ({ id })));
  ids('companies', f.companies);
  ids('keywords', f.keywords);
  if (f.type === 'movie') ids('people', f.people);
  if (f.yearFrom !== null) q.set('yearFrom', String(f.yearFrom));
  if (f.yearTo !== null) q.set('yearTo', String(f.yearTo));
  if (f.minRating !== null) q.set('minRating', String(f.minRating));
  if (f.language !== null) q.set('language', f.language);
  if (f.excludeGenres?.length) q.set('excludeGenres', f.excludeGenres.join(','));
  if (f.originCountry) q.set('originCountry', f.originCountry);
  if (f.availableIn) {
    q.set('availableIn', f.availableIn.country);
    ids('providers', f.availableIn.providers);
    if (f.availableIn.kinds.length) q.set('kinds', f.availableIn.kinds.join(','));
  }
  if (f.type === 'movie' && f.releasedIn) q.set('releasedIn', f.releasedIn);
  if (f.runtimeMin) q.set('runtimeMin', String(f.runtimeMin));
  if (f.runtimeMax) q.set('runtimeMax', String(f.runtimeMax));
  if (f.type === 'tv' && f.status) q.set('status', f.status);
  return q.toString();
};

export const discoverQuery = (f: DiscoverFilter) =>
  queryOptions({
    queryKey: ['tmdb', 'discover', discoverParams(f)],
    queryFn: () => api<TitleList>(`/tmdb/discover?${discoverParams(f)}`),
    staleTime: TEN_MIN,
  });

export const userListQuery = (id: number | null) =>
  queryOptions({
    queryKey: ['tmdb', 'user-list', id],
    queryFn: () => api<UserList>(`/tmdb/user-lists/${id}`),
    enabled: id !== null,
    staleTime: TEN_MIN,
    retry: false,
  });

/** The streaming services in a country, the biggest first. */
export const providersQuery = (type: MediaType, region: string | null) =>
  queryOptions({
    queryKey: ['tmdb', 'providers', type, region],
    queryFn: async () => (await api<{ providers: Provider[] }>(`/tmdb/providers/${type}?region=${region}`)).providers,
    enabled: region !== null,
    staleTime: 60 * 60_000,
  });

export const genresQuery = (type: MediaType) =>
  queryOptions({
    queryKey: ['tmdb', 'genres', type],
    queryFn: async () => (await api<{ genres: Genre[] }>(`/tmdb/genres/${type}`)).genres,
    staleTime: 60 * 60_000,
  });

/** The titles behind a row. A hand-made list carries its own and never asks TMDB. */
export const railQuery = (source: RailSource) =>
  queryOptions({
    queryKey: ['tmdb', 'rail', source.kind === 'custom' ? 'custom' : source],
    queryFn: (): Promise<TitleList> => {
      switch (source.kind) {
        case 'builtin':
          return api<TitleList>(`/tmdb/lists/${source.list}`);
        case 'discover':
          return api<TitleList>(`/tmdb/discover?${discoverParams(source)}`);
        case 'search':
          return api<TitleList>(`/tmdb/search?q=${encodeURIComponent(source.query)}`);
        case 'tmdb-list':
          return api<UserList>(`/tmdb/user-lists/${source.listId}`);
        case 'custom':
          return Promise.resolve({ page: 1, totalPages: 1, results: [] });
      }
    },
    enabled: source.kind !== 'custom',
    staleTime: TEN_MIN,
    retry: false,
  });

/** Studio, keyword or person suggestions for what was typed. */
export const findQuery = (kind: FindKind, q: string) =>
  queryOptions({
    queryKey: ['tmdb', 'find', kind, q],
    queryFn: async () => (await api<FindResults>(`/tmdb/find/${kind}?q=${encodeURIComponent(q)}`)).results,
    enabled: q.length >= 2,
    staleTime: TEN_MIN,
    placeholderData: keepPreviousData,
    retry: false,
  });

export const searchQuery = (q: string) =>
  queryOptions({
    queryKey: ['tmdb', 'search', q],
    queryFn: () => api<TitleList>(`/tmdb/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });

export const titleQuery = (type: MediaType, id: number) =>
  queryOptions({
    queryKey: ['tmdb', type, id],
    queryFn: () => api<TitleDetail>(`/tmdb/${type}/${id}`),
    staleTime: TEN_MIN,
  });

export const allEpisodesQuery = (id: number) =>
  queryOptions({
    queryKey: ['tmdb', 'tv', id, 'episodes'],
    queryFn: async () => (await api<{ episodes: Episode[] }>(`/tmdb/tv/${id}/episodes`)).episodes,
    staleTime: TEN_MIN,
  });

/** Batches and their episodes. Quick while any is working, slow otherwise. */
export const batchesQuery = (fast = false) =>
  queryOptions({
    queryKey: ['batches'],
    queryFn: async () => (await api<{ batches: Batch[] }>('/batches')).batches,
    refetchInterval: (q) => {
      if (fast) return 3_000;
      const live = q.state.data?.some((b) => b.status === 'running');
      return live ? 5_000 : 30_000;
    },
    refetchIntervalInBackground: false,
    retry: false,
  });

export const batchDefaultsQuery = queryOptions({
  queryKey: ['batches', 'defaults'],
  queryFn: async () => (await api<{ profile: BatchProfile }>('/batches/defaults')).profile,
  staleTime: 60_000,
});

/** The rules a film download starts from. Films have their own: a film is one big file. */
export const movieDefaultsQuery = queryOptions({
  queryKey: ['batches', 'defaults', 'movie'],
  queryFn: async () => (await api<{ profile: BatchProfile; movie?: BatchProfile }>('/batches/defaults')).movie ?? DEFAULT_MOVIE_PROFILE,
  staleTime: 60_000,
});

export const seasonQuery = (id: number, season: number) =>
  queryOptions({
    queryKey: ['tmdb', 'tv', id, 'season', season],
    queryFn: () => api<SeasonDetail>(`/tmdb/tv/${id}/season/${season}`),
    staleTime: TEN_MIN,
  });

/** Everything under ['silo'] is invalidated together when a scan lands. */
export const siloLookupQuery = (items: { tmdbId: number; type: MediaType }[]) =>
  queryOptions({
    queryKey: ['silo', 'lookup', items.map((i) => libraryKey(i.type, i.tmdbId)).join(',')],
    queryFn: () => send<SiloLookup>('POST', '/silo/lookup', { items }),
    enabled: items.length > 0,
    staleTime: 60_000,
    // A Silo outage must not break browsing: badges simply stay hidden.
    retry: false,
  });

export const siloSeriesQuery = (tmdbId: number) =>
  queryOptions({
    queryKey: ['silo', 'series', tmdbId],
    queryFn: () => api<SiloSeries>(`/silo/series/${tmdbId}`),
    staleTime: 60_000,
    retry: false,
  });

export const transfersQuery = (fast: boolean) =>
  queryOptions({
    queryKey: ['transfers'],
    queryFn: () => api<Transfers>('/transfers'),
    // Fast while someone is watching or something is moving; slow otherwise.
    refetchInterval: (q) => {
      if (fast) return 2_000;
      const active = q.state.data?.tasks.some((t) => t.status === 'running' || t.status === 'wait' || t.scan === 'pending');
      return active ? 5_000 : 30_000;
    },
    refetchIntervalInBackground: false,
    retry: false,
  });

export const settingsQuery = queryOptions({
  queryKey: ['settings'],
  queryFn: () => api<Settings>('/settings'),
  staleTime: 5 * 60_000,
});

export const pluginsQuery = queryOptions({
  queryKey: ['plugins'],
  queryFn: () => api<PluginsState>('/plugins'),
});

export const seriesProvidersQuery = (tmdbId: number) =>
  queryOptions({
    queryKey: ['series-providers', tmdbId],
    queryFn: async () => (await api<{ providers: string[] }>(`/series/${tmdbId}/providers`)).providers,
    staleTime: 60_000,
    retry: false,
  });

/** What is on the media disk now. Looks again while TMDB posters are still being fetched. */
export const libraryQuery = queryOptions({
  queryKey: ['library'],
  queryFn: () => api<Library>('/library'),
  refetchInterval: (q) => (q.state.data?.enriching ? 3_000 : false),
  staleTime: 0,
  gcTime: 60_000,
  retry: false,
});
