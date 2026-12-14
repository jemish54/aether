/**
 * Silo integration.
 * - "In Silo" lookups read the Jellyfin-compatible API, which has no TMDB equality filter,
 *   so a small index of TMDB ids is built from /Items and cached (the Jellyseerr pattern).
 * - Scans use the native API: a path scan, falling back to scanning every library.
 */
import type { LibraryRemoval, MediaType, ScanResult, Settings, SiloCheck, SiloLookup, SiloSeries } from '@aether/shared';
import { libraryKey } from '@aether/shared';
import { requestJson, UpstreamError } from '../lib/http.js';
import { TtlCache } from '../lib/lru.js';
import { siloJellyfinBase, siloJellyfinHeaders, siloNativeHeaders, withQuery } from './upstreams.js';

interface JfItem {
  Id: string;
  Type?: string;
  ProviderIds?: Record<string, string | undefined>;
  ParentIndexNumber?: number | null;
  IndexNumber?: number | null;
  IndexNumberEnd?: number | null;
}
interface JfPage {
  Items?: JfItem[];
  TotalRecordCount?: number;
}

/** `movie:603` → Silo item id. */
type LibraryIndex = Map<string, string>;

const PAGE = 1000;
const MAX_PAGES = 50;

function tmdbIdOf(item: JfItem): string | undefined {
  const ids = item.ProviderIds ?? {};
  // Jellyfin spells it "Tmdb"; be lenient with casing.
  for (const [k, v] of Object.entries(ids)) if (k.toLowerCase() === 'tmdb' && v) return v;
  return undefined;
}

export class SiloService {
  private readonly index = new TtlCache<LibraryIndex>(1, 5 * 60_000);
  private readonly episodes = new TtlCache<Record<string, number[]>>(100, 2 * 60_000);

  /** Set by the app to its logger. */
  log: { warn(obj: object, msg: string): void } = { warn() {} };

  constructor(private readonly settings: () => Readonly<Settings>) {}

  /** Jellyfin API reachable for lookups. */
  get lookupConfigured(): boolean {
    return Boolean(siloJellyfinBase(this.settings()));
  }

  get scanConfigured(): boolean {
    return Boolean(this.settings().siloUrl);
  }

  invalidate(): void {
    this.index.clear();
    this.episodes.clear();
  }

  private async jf<T>(path: string, query: Record<string, string | number | boolean> = {}): Promise<T> {
    const s = this.settings();
    const url = withQuery(`${siloJellyfinBase(s)}${path}`, query);
    const { data } = await requestJson<T>('Silo', url, { headers: siloJellyfinHeaders(s), timeoutMs: 10_000 });
    return data;
  }

  private loadIndex(): Promise<LibraryIndex> {
    return this.index.getOrLoad('index', async () => {
      const map: LibraryIndex = new Map();
      for (let page = 0; page < MAX_PAGES; page++) {
        const data = await this.jf<JfPage>('/Items', {
          Recursive: true,
          IncludeItemTypes: 'Movie,Series',
          Fields: 'ProviderIds',
          EnableImages: false,
          EnableUserData: false,
          StartIndex: page * PAGE,
          Limit: PAGE,
        });
        const items = data?.Items ?? [];
        for (const item of items) {
          const id = tmdbIdOf(item);
          if (!id) continue;
          const type: MediaType | null = item.Type === 'Movie' ? 'movie' : item.Type === 'Series' ? 'tv' : null;
          if (type) map.set(libraryKey(type, id), item.Id);
        }
        const total = data?.TotalRecordCount ?? 0;
        if (items.length < PAGE || (page + 1) * PAGE >= total) break;
        if (page === MAX_PAGES - 1) {
          this.log.warn(
            { indexed: MAX_PAGES * PAGE, total },
            'Silo library is larger than the In Silo index holds; titles past the limit show no badge',
          );
        }
      }
      return map;
    });
  }

  async lookup(items: { tmdbId: number; type: MediaType }[]): Promise<SiloLookup> {
    if (!this.lookupConfigured) return { configured: false, items: {} };
    const index = await this.loadIndex();
    const result: Record<string, boolean> = {};
    for (const { tmdbId, type } of items) {
      const key = libraryKey(type, tmdbId);
      result[key] = index.has(key);
    }
    return { configured: true, items: result };
  }

  /**
   * Does Silo still list what was deleted? Reads Silo afresh (never the cache), since the point is
   * to see whether its scan took the entries away. Titles without a TMDB id cannot be told.
   */
  async verifyRemoved(removals: readonly LibraryRemoval[]): Promise<SiloCheck> {
    const label = (r: LibraryRemoval) =>
      r.whole ? r.name : r.seasons.length > 0 ? `${r.name} · season ${r.seasons.join(', ')}` : `${r.name} · ${r.episodes.length} episode${r.episodes.length === 1 ? '' : 's'}`;
    if (!this.lookupConfigured) return { configured: false, items: removals.map((r) => ({ name: label(r), state: 'unknown' as const })) };
    this.invalidate();
    const index = await this.loadIndex();
    const items: SiloCheck['items'] = [];
    for (const r of removals) {
      const name = label(r);
      if (r.tmdbId === null) {
        items.push({ name, state: 'unknown' });
      } else if (!index.has(libraryKey(r.type, r.tmdbId))) {
        items.push({ name, state: 'gone' });
      } else if (r.whole) {
        items.push({ name, state: 'listed' });
      } else if (r.type === 'movie') {
        // Part of a film's folder: Silo keeps listing the film, and that is right.
        items.push({ name, state: 'unknown' });
      } else {
        const { seasons } = await this.series(r.tmdbId);
        const still = r.seasons.some((n) => (seasons[String(n)]?.length ?? 0) > 0) || r.episodes.some((e) => seasons[String(e.season)]?.includes(e.episode));
        items.push({ name, state: still ? 'listed' : 'gone' });
      }
    }
    return { configured: true, items };
  }

  async series(tmdbId: number): Promise<SiloSeries> {
    if (!this.lookupConfigured) return { configured: false, inLibrary: false, seasons: {} };
    const seriesId = (await this.loadIndex()).get(libraryKey('tv', tmdbId));
    if (!seriesId) return { configured: true, inLibrary: false, seasons: {} };

    const seasons = await this.episodes.getOrLoad(seriesId, async () => {
      const data = await this.jf<JfPage>('/Items', {
        ParentId: seriesId,
        Recursive: true,
        IncludeItemTypes: 'Episode',
        Fields: 'ParentIndexNumber',
        EnableImages: false,
        EnableUserData: false,
        Limit: 5000,
      });
      const bySeason: Record<string, Set<number>> = {};
      for (const ep of data?.Items ?? []) {
        if (ep.ParentIndexNumber == null || ep.IndexNumber == null) continue;
        const set = (bySeason[String(ep.ParentIndexNumber)] ??= new Set());
        // Multi-episode files ("S01E01-E02") cover a range.
        for (let n = ep.IndexNumber; n <= (ep.IndexNumberEnd ?? ep.IndexNumber); n++) set.add(n);
      }
      return Object.fromEntries(Object.entries(bySeason).map(([k, v]) => [k, [...v].sort((a, b) => a - b)]));
    });
    return { configured: true, inLibrary: true, seasons };
  }

  /**
   * Ask Silo to scan `path` (a title folder). If Silo rejects path scans, scan every library.
   * The lookup index is invalidated either way so the next "In Silo" check is fresh.
   */
  async scan(path?: string): Promise<ScanResult> {
    const s = this.settings();
    if (!s.siloUrl) return { ok: false, mode: 'none', detail: 'Silo URL is not set' };
    const headers = siloNativeHeaders(s);
    try {
      if (path) {
        try {
          await requestJson('Silo', `${s.siloUrl}/api/v2/scan`, { method: 'POST', headers, body: { path }, timeoutMs: 10_000 });
          return { ok: true, mode: 'path', detail: `Scan queued for ${path}` };
        } catch (err) {
          // 400/404/422: this Silo build cannot scan by path. Anything else is a real failure.
          if (!(err instanceof UpstreamError) || ![400, 404, 422].includes(err.status ?? 0)) throw err;
        }
      }
      const { data } = await requestJson<unknown>('Silo', `${s.siloUrl}/api/v2/libraries`, { headers, timeoutMs: 10_000 });
      const ids = libraryIds(data);
      if (ids.length === 0) return { ok: false, mode: 'library', detail: 'Silo has no libraries to scan' };
      await Promise.all(
        ids.map((id) =>
          requestJson('Silo', `${s.siloUrl}/api/v2/scan`, { method: 'POST', headers, body: { library_id: id }, timeoutMs: 10_000 }),
        ),
      );
      return { ok: true, mode: 'library', detail: `Scan queued for ${ids.length} ${ids.length === 1 ? 'library' : 'libraries'}` };
    } catch (err) {
      return { ok: false, mode: path ? 'path' : 'library', detail: err instanceof Error ? err.message : String(err) };
    } finally {
      this.invalidate();
    }
  }
}

/** Accepts `[...]`, `{libraries: [...]}`, `{data: [...]}` or `{items: [...]}` with `id` per entry. */
function libraryIds(data: unknown): (string | number)[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as Record<string, unknown>).libraries ?? (data as Record<string, unknown>).data ?? (data as Record<string, unknown>).items)
      : null;
  if (!Array.isArray(list)) return [];
  return list
    .map((l) => (l && typeof l === 'object' ? (l as Record<string, unknown>).id : undefined))
    .filter((id): id is string | number => typeof id === 'string' || typeof id === 'number');
}
