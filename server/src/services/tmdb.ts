import type {
  Episode,
  ListName,
  MediaType,
  SeasonDetail,
  Settings,
  TitleDetail,
  TitleList,
  TitleSummary,
} from '@aether/shared';
import { HttpError, requestJson } from '../lib/http.js';
import { TtlCache } from '../lib/lru.js';
import { TMDB_API, tmdbAuth, withQuery } from './upstreams.js';

/* Raw TMDB shapes: only the fields Aether reads. */
interface RawTitle {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
  vote_count?: number;
}
interface RawPage {
  page: number;
  total_pages: number;
  results: RawTitle[];
}
interface RawDetail extends RawTitle {
  tagline?: string;
  genres?: { name: string }[];
  runtime?: number | null;
  episode_run_time?: number[];
  status?: string;
  imdb_id?: string | null;
  external_ids?: { imdb_id?: string | null };
  seasons?: { season_number: number; name: string; episode_count: number; air_date: string | null; poster_path: string | null }[];
}
interface RawSeason {
  season_number: number;
  name: string;
  overview?: string;
  episodes?: {
    season_number: number;
    episode_number: number;
    name: string;
    overview?: string;
    air_date: string | null;
    runtime: number | null;
    still_path: string | null;
    vote_average?: number;
  }[];
}

export class TmdbNotConfiguredError extends HttpError {
  constructor() {
    super(503, 'TMDB_NOT_CONFIGURED', 'Add a TMDB API key in Settings to browse and search');
  }
}

const LISTS: Record<ListName, string> = {
  'trending-movies': '/trending/movie/week',
  'trending-tv': '/trending/tv/week',
  'popular-movies': '/movie/popular',
  'popular-tv': '/tv/popular',
};

const year = (date?: string | null): string | null => (date && /^\d{4}/.test(date) ? date.slice(0, 4) : null);
const rating = (r: RawTitle): number | null =>
  r.vote_average && (r.vote_count ?? 1) > 0 ? Math.round(r.vote_average * 10) / 10 : null;

function summary(r: RawTitle, type: MediaType): TitleSummary {
  return {
    id: r.id,
    type,
    title: (type === 'movie' ? r.title : r.name) ?? r.title ?? r.name ?? 'Untitled',
    year: year(type === 'movie' ? r.release_date : r.first_air_date),
    overview: r.overview ?? '',
    poster: r.poster_path ?? null,
    backdrop: r.backdrop_path ?? null,
    rating: rating(r),
  };
}

export class TmdbClient {
  /** 500 entries × a few KB each: well under the memory budget. */
  // At most 500 responses and 16 MB of response text, whichever is reached first. Parsed
  // JSON takes a small multiple of its text size, so this keeps the cache to tens of MB.
  private readonly cache = new TtlCache<{ data: unknown; bytes: number }>(500, 10 * 60_000, {
    maxWeight: 16 * 1024 * 1024,
    weigh: (entry) => entry.bytes,
  });

  constructor(
    private readonly settings: () => Readonly<Settings>,
    readonly baseUrl = TMDB_API,
  ) {}

  private async get<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const key = this.settings().tmdbApiKey;
    if (!key) throw new TmdbNotConfiguredError();
    // The cache key never includes the API key.
    const cacheKey = `${path}?${new URLSearchParams(query as Record<string, string>).toString()}`;
    const entry = await this.cache.getOrLoad(cacheKey, async () => {
      const auth = tmdbAuth(key);
      const url = withQuery(`${this.baseUrl}${path}`, { language: 'en-US', ...query, ...auth.query });
      const { data, bytes } = await requestJson<T>('TMDB', url, { headers: auth.headers, timeoutMs: 8_000 });
      return { data, bytes };
    });
    return entry.data as T;
  }

  clearCache(): void {
    this.cache.clear();
  }

  async list(name: ListName, page = 1): Promise<TitleList> {
    const type: MediaType = name.endsWith('-tv') ? 'tv' : 'movie';
    const data = await this.get<RawPage>(LISTS[name], { page });
    return {
      page: data.page,
      totalPages: Math.min(data.total_pages, 500),
      results: data.results.map((r) => summary(r, type)),
    };
  }

  async search(query: string, page = 1): Promise<TitleList> {
    const data = await this.get<RawPage>('/search/multi', { query, page, include_adult: 'false' });
    return {
      page: data.page,
      totalPages: Math.min(data.total_pages, 500),
      results: data.results
        .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
        .map((r) => summary(r, r.media_type as MediaType)),
    };
  }

  async detail(type: MediaType, id: number): Promise<TitleDetail> {
    const r = await this.get<RawDetail>(`/${type}/${id}`, type === 'tv' ? { append_to_response: 'external_ids' } : {});
    return {
      ...summary(r, type),
      tagline: r.tagline ?? '',
      genres: (r.genres ?? []).map((g) => g.name),
      runtime: r.runtime ?? r.episode_run_time?.[0] ?? null,
      status: r.status ?? '',
      imdbId: r.imdb_id ?? r.external_ids?.imdb_id ?? null,
      seasons: (r.seasons ?? [])
        .filter((s) => s.episode_count > 0)
        .map((s) => ({
          number: s.season_number,
          name: s.name,
          episodeCount: s.episode_count,
          airDate: s.air_date,
          poster: s.poster_path,
        })),
    };
  }

  async season(id: number, number: number): Promise<SeasonDetail> {
    const r = await this.get<RawSeason>(`/tv/${id}/season/${number}`);
    return {
      number: r.season_number,
      name: r.name,
      overview: r.overview ?? '',
      episodes: (r.episodes ?? []).map(
        (e): Episode => ({
          season: e.season_number,
          number: e.episode_number,
          title: e.name,
          overview: e.overview ?? '',
          airDate: e.air_date,
          runtime: e.runtime,
          still: e.still_path,
          rating: e.vote_average ? Math.round(e.vote_average * 10) / 10 : null,
        }),
      ),
    };
  }
}
