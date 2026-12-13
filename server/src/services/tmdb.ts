import { MONETIZATION } from '@aether/shared';
import type {
  DiscoverFilter,
  Episode,
  FindKind,
  FindResults,
  Genre,
  ListName,
  MediaType,
  Provider,
  SeasonDetail,
  Settings,
  TitleDetail,
  TitleList,
  TitleSummary,
  UserList,
} from '@aether/shared';
import { HttpError, UpstreamError, requestJson } from '../lib/http.js';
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
interface RawPerson {
  id: number;
  name: string;
  character?: string;
  job?: string;
  profile_path?: string | null;
  order?: number;
}
interface RawEpisodeRef {
  season_number: number;
  episode_number: number;
  name?: string;
  air_date?: string | null;
}
interface RawDetail extends RawTitle {
  tagline?: string;
  genres?: { id?: number; name: string }[];
  runtime?: number | null;
  episode_run_time?: number[];
  status?: string;
  imdb_id?: string | null;
  external_ids?: { imdb_id?: string | null };
  seasons?: { season_number: number; name: string; episode_count: number; air_date: string | null; poster_path: string | null }[];
  original_title?: string;
  original_name?: string;
  original_language?: string;
  origin_country?: string[];
  spoken_languages?: { english_name?: string; name?: string }[];
  production_countries?: { name: string }[];
  production_companies?: { name: string }[];
  networks?: { name: string }[];
  created_by?: { id: number; name: string }[];
  homepage?: string;
  budget?: number;
  revenue?: number;
  belongs_to_collection?: { name: string } | null;
  number_of_seasons?: number;
  number_of_episodes?: number;
  last_air_date?: string | null;
  next_episode_to_air?: RawEpisodeRef | null;
  in_production?: boolean;
  type?: string;
  credits?: { cast?: RawPerson[]; crew?: RawPerson[] };
  videos?: { results?: { key: string; name: string; site: string; type: string; official?: boolean }[] };
  keywords?: { keywords?: { name: string }[]; results?: { name: string }[] };
  release_dates?: { results?: { iso_3166_1: string; release_dates: { certification?: string }[] }[] };
  content_ratings?: { results?: { iso_3166_1: string; rating?: string }[] };
  recommendations?: { results?: RawTitle[] };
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

const SERIES_STATUS = { returning: '0', ended: '3', canceled: '4' } as const;

const LISTS: Record<ListName, { path: string; type: MediaType }> = {
  'trending-movies': { path: '/trending/movie/week', type: 'movie' },
  'trending-tv': { path: '/trending/tv/week', type: 'tv' },
  'popular-movies': { path: '/movie/popular', type: 'movie' },
  'popular-tv': { path: '/tv/popular', type: 'tv' },
  'top-rated-movies': { path: '/movie/top_rated', type: 'movie' },
  'top-rated-tv': { path: '/tv/top_rated', type: 'tv' },
  'now-playing': { path: '/movie/now_playing', type: 'movie' },
  upcoming: { path: '/movie/upcoming', type: 'movie' },
  'airing-today': { path: '/tv/airing_today', type: 'tv' },
  'on-the-air': { path: '/tv/on_the_air', type: 'tv' },
};

const year = (date?: string | null): string | null => (date && /^\d{4}/.test(date) ? date.slice(0, 4) : null);
const rating = (r: RawTitle): number | null =>
  r.vote_average && (r.vote_count ?? 1) > 0 ? Math.round(r.vote_average * 10) / 10 : null;

const uniqueById = <T extends { id: number }>(xs: T[]): T[] => [...new Map(xs.map((x) => [x.id, x])).values()];

/** An age rating, preferring the US one, then the UK, India and whatever TMDB lists first. */
function certification(type: MediaType, r: RawDetail): string | null {
  const order = ['US', 'GB', 'IN'];
  if (type === 'tv') {
    const list = (r.content_ratings?.results ?? []).filter((x) => x.rating);
    const pick = order.map((c) => list.find((x) => x.iso_3166_1 === c)).find(Boolean) ?? list[0];
    return pick?.rating ?? null;
  }
  const list = (r.release_dates?.results ?? []).map((x) => ({ c: x.iso_3166_1, cert: x.release_dates.find((d) => d.certification)?.certification })).filter((x) => x.cert);
  const pick = order.map((c) => list.find((x) => x.c === c)).find(Boolean) ?? list[0];
  return pick?.cert ?? null;
}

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
    const { path, type } = LISTS[name];
    const data = await this.get<RawPage>(path, { page });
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

  /** A saved discover query: genre, year, language, studio, keyword and person filters over all of TMDB. */
  async discover(f: DiscoverFilter, page = 1): Promise<TitleList> {
    const tv = f.type === 'tv';
    // A cinema release in one country has its own dates, so "newest" and the years follow that country's.
    const dateField = tv ? 'first_air_date' : f.releasedIn ? 'release_date' : 'primary_release_date';
    const sortField = tv ? 'first_air_date' : 'primary_release_date';
    const sort = f.sort === 'popular' ? 'popularity.desc' : f.sort === 'top-rated' ? 'vote_average.desc' : `${sortField}.desc`;
    const ids = (tags: { id: number }[], sep: string) => (tags.length ? tags.map((t) => t.id).join(sep) : undefined);
    // "Newest" means out already, not announced; an explicit end year can only make that stricter.
    const today = new Date().toISOString().slice(0, 10);
    const endOfYear = f.yearTo ? `${f.yearTo}-12-31` : undefined;
    const lte = f.sort === 'newest' ? (endOfYear && endOfYear < today ? endOfYear : today) : endOfYear;
    const where = f.availableIn;
    const exclude = f.excludeGenres ?? [];
    const data = await this.get<RawPage>(`/discover/${f.type}`, {
      page,
      include_adult: 'false',
      sort_by: sort,
      with_genres: f.genres.length ? f.genres.join(',') : undefined,
      without_genres: exclude.length ? exclude.join(',') : undefined,
      with_original_language: f.language ?? undefined,
      with_origin_country: f.originCountry ?? undefined,
      with_companies: ids(f.companies, '|'),
      with_keywords: ids(f.keywords, '|'),
      // TMDB has no people filter for series.
      with_people: tv ? undefined : ids(f.people, ','),
      // Theatrical (limited) or theatrical, in that country. Movies only.
      region: !tv ? (f.releasedIn ?? undefined) : undefined,
      with_release_type: !tv && f.releasedIn ? '2|3' : undefined,
      // TMDB ignores the watch region unless a service or a way to watch comes with it, so "any" is spelled out.
      watch_region: where?.country,
      with_watch_providers: where ? ids(where.providers, '|') : undefined,
      with_watch_monetization_types: where ? (where.kinds.length ? where.kinds : MONETIZATION).join('|') : undefined,
      'with_runtime.gte': f.runtimeMin ?? undefined,
      'with_runtime.lte': f.runtimeMax ?? undefined,
      with_status: tv && f.status ? SERIES_STATUS[f.status] : undefined,
      [`${dateField}.gte`]: f.yearFrom ? `${f.yearFrom}-01-01` : undefined,
      [`${dateField}.lte`]: lte,
      'vote_average.gte': f.minRating ?? undefined,
      // Without a vote floor, "top rated" is a page of titles with one 10/10 vote and "newest" is unrated noise.
      'vote_count.gte': f.sort === 'top-rated' ? 300 : f.sort === 'newest' ? 20 : undefined,
    });
    return {
      page: data.page,
      totalPages: Math.min(data.total_pages, 500),
      results: data.results.map((r) => summary(r, f.type)),
    };
  }

  /** Name lookup for the filter editor: studios, keywords and people matching what was typed. */
  async find(kind: FindKind, query: string): Promise<FindResults['results']> {
    const data = await this.get<{ results: { id: number; name: string; known_for_department?: string }[] }>(`/search/${kind}`, {
      query,
      include_adult: 'false',
    });
    return data.results.slice(0, 8).map((r) => ({ id: r.id, name: r.name, hint: r.known_for_department ?? null }));
  }

  /** A public list on themoviedb.org: its name and its movies and series (people and episodes are skipped). */
  async userList(id: number): Promise<UserList> {
    let raw: { name?: string; items?: RawTitle[] };
    try {
      raw = await this.get<{ name?: string; items?: RawTitle[] }>(`/list/${id}`);
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) {
        throw new HttpError(404, 'LIST_NOT_FOUND', `TMDB has no public list ${id}`);
      }
      throw err;
    }
    const results = (raw.items ?? [])
      .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
      .slice(0, 100)
      .map((r) => summary(r, r.media_type as MediaType));
    return { name: raw.name?.trim() || `List ${id}`, page: 1, totalPages: 1, results };
  }

  /** The streaming services TMDB knows in a country, the biggest first. */
  async providers(type: MediaType, region: string): Promise<Provider[]> {
    const data = await this.get<{ results?: { provider_id: number; provider_name: string; logo_path?: string | null; display_priorities?: Record<string, number> }[] }>(
      `/watch/providers/${type}`,
      { watch_region: region },
    );
    return (data.results ?? [])
      .map((r) => ({ id: r.provider_id, name: r.provider_name, logo: r.logo_path ?? null, rank: r.display_priorities?.[region] ?? 999 }))
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
      .slice(0, 40)
      .map(({ rank: _rank, ...p }) => p);
  }

  async genres(type: MediaType): Promise<Genre[]> {
    const data = await this.get<{ genres?: Genre[] }>(`/genre/${type}/list`);
    return (data.genres ?? []).map((g) => ({ id: g.id, name: g.name }));
  }

  async detail(type: MediaType, id: number): Promise<TitleDetail> {
    const append =
      type === 'tv'
        ? 'external_ids,credits,videos,keywords,content_ratings,recommendations'
        : 'external_ids,credits,videos,keywords,release_dates,recommendations';
    const r = await this.get<RawDetail>(`/${type}/${id}`, { append_to_response: append });
    const genres = (r.genres ?? []).map((g) => g.name);
    const names = (xs?: { name: string }[]) => (xs ?? []).map((x) => x.name).filter(Boolean);
    const crew = r.credits?.crew ?? [];
    const person = (c: RawPerson, job: string) => ({ id: c.id, name: c.name, job });
    const jobs = (re: RegExp) =>
      uniqueById(crew.filter((c) => c.job && re.test(c.job)).map((c) => person(c, c.job ?? ''))).slice(0, 6);
    const clip =
      (r.videos?.results ?? [])
        .filter((v) => v.site === 'YouTube' && v.type === 'Trailer')
        .sort((a, b) => Number(b.official ?? false) - Number(a.official ?? false))[0] ?? null;
    const japanese = r.original_language === 'ja' || (r.origin_country ?? []).includes('JP');
    const next = r.next_episode_to_air;
    return {
      ...summary(r, type),
      tagline: r.tagline ?? '',
      genres,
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
      originalTitle: (type === 'movie' ? r.original_title : r.original_name) ?? '',
      originalLanguage: r.original_language || null,
      languages: (r.spoken_languages ?? []).map((l) => l.english_name || l.name || '').filter(Boolean),
      countries: names(r.production_countries),
      certification: certification(type, r),
      voteCount: r.vote_count ?? 0,
      homepage: r.homepage || null,
      releaseDate: (type === 'movie' ? r.release_date : r.first_air_date) || null,
      studios: names(r.production_companies).slice(0, 6),
      networks: names(r.networks).slice(0, 4),
      makers: type === 'tv' ? (r.created_by ?? []).map((c) => person(c as RawPerson, 'Creator')) : jobs(/^Director$/),
      writers: jobs(/^(Screenplay|Writer|Story|Novel|Characters|Original Concept)$/),
      cast: (r.credits?.cast ?? [])
        .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
        .slice(0, 20)
        .map((c) => ({ id: c.id, name: c.name, character: c.character ?? '', photo: c.profile_path ?? null })),
      keywords: names(r.keywords?.keywords ?? r.keywords?.results).slice(0, 14),
      trailer: clip ? { key: clip.key, name: clip.name } : null,
      recommendations: (r.recommendations?.results ?? []).slice(0, 18).map((x) => summary(x, type)),
      anime: genres.includes('Animation') && japanese,
      budget: r.budget ? r.budget : null,
      revenue: r.revenue ? r.revenue : null,
      collection: r.belongs_to_collection?.name ?? null,
      seasonCount: r.number_of_seasons ?? null,
      episodeCount: r.number_of_episodes ?? null,
      lastAirDate: r.last_air_date || null,
      nextEpisode: next ? { season: next.season_number, number: next.episode_number, name: next.name ?? '', airDate: next.air_date ?? null } : null,
      seriesType: type === 'tv' ? (r.type ?? null) : null,
      inProduction: type === 'tv' ? (r.in_production ?? null) : null,
    };
  }

  /** Every episode of every season, for planning a batch. Specials are included; callers choose. */
  async allEpisodes(id: number): Promise<Episode[]> {
    const detail = await this.detail('tv', id);
    const seasons = await Promise.all(detail.seasons.map((s) => this.season(id, s.number)));
    return seasons.flatMap((s) => s.episodes);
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
