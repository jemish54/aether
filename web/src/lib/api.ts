import type {
  ApiError,
  Health,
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
} from '@aether/shared';
import { libraryKey } from '@aether/shared';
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
