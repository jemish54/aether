import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { Settings, Stream, StreamQuery } from '@aether/shared';
import { HomeStore } from './config/home.js';
import { SeriesProvidersStore } from './config/series-providers.js';
import { ConfigStore, defaultsFromEnv } from './config/store.js';
import type { Env } from './env.js';
import { MAX_CONCURRENT_PROVIDERS, runStreams } from './plugins/runner.js';
import { PluginRegistry } from './plugins/registry.js';
import { BatchService } from './services/batches.js';
import { GopeedClient } from './services/gopeed.js';
import { LibraryService } from './services/library.js';
import { SiloService } from './services/silo.js';
import { TransferService } from './services/transfers.js';
import { TmdbClient } from './services/tmdb.js';
import { TMDB_API } from './services/upstreams.js';

export interface AppEvents {
  'settings:changed': [Settings];
}

/** Long-lived services shared by every route. Built once per process (or per test). */
export interface AppContext {
  env: Env;
  config: ConfigStore;
  home: HomeStore;
  seriesProviders: SeriesProvidersStore;
  plugins: PluginRegistry;
  tmdb: TmdbClient;
  silo: SiloService;
  gopeed: GopeedClient;
  transfers: TransferService;
  batches: BatchService;
  library: LibraryService;
  events: EventEmitter<AppEvents>;
  /** Providers a search runs at once (PROVIDER_CONCURRENCY). */
  providerConcurrency: number;
}

export async function createContext(env: Env, envVars: Record<string, string | undefined> = process.env): Promise<AppContext> {
  const config = await ConfigStore.open(join(env.dataDir, 'config.json'), defaultsFromEnv(envVars));
  const home = await HomeStore.open(join(env.dataDir, 'home.json'));
  const seriesProviders = await SeriesProvidersStore.open(join(env.dataDir, 'series-providers.json'));
  const plugins = await PluginRegistry.open(env.dataDir, config);
  const settings = () => config.settings;
  const tmdb = new TmdbClient(settings, envVars.TMDB_API_BASE?.replace(/\/+$/, '') || TMDB_API);
  const silo = new SiloService(settings);
  const gopeed = new GopeedClient(settings);
  const transfers = await TransferService.open(env.dataDir, gopeed, silo, settings);
  const events = new EventEmitter<AppEvents>();
  events.on('settings:changed', () => {
    // A new key or URL makes cached answers wrong; they are cheap to refetch.
    tmdb.clearCache();
    silo.invalidate();
  });
  const concurrency = Number.parseInt(envVars.PROVIDER_CONCURRENCY ?? '', 10);
  const providerConcurrency = Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 512 ? concurrency : MAX_CONCURRENT_PROVIDERS;
  // A batch asks the providers the way the stream panel does, and keeps what they find.
  const search = async (query: StreamQuery, signal: AbortSignal, providers?: readonly string[]): Promise<Stream[]> => {
    const found = new Map<string, Stream>();
    await runStreams(plugins, query, {
      timeoutMs: config.settings.providerTimeoutMs,
      signal,
      concurrency: providerConcurrency,
      providers,
      imdbId: async () => (await tmdb.detail(query.type, Number(query.tmdbId))).imdbId,
      log: { debug() {}, warn() {} },
      emit: (event, data) => {
        if (event === 'provider:result') {
          for (const s of (data as { streams: Stream[] }).streams) found.set(s.id, s);
        } else if (event === 'stream:check') {
          const d = data as { id: string; linkKind: Stream['linkKind']; sizeBytes: number | null; size: string | null; url?: string; pageUrl?: string; languages?: string[] };
          const s = found.get(d.id);
          if (s) {
            s.linkKind = d.linkKind ?? s.linkKind;
            s.sizeBytes = d.sizeBytes;
            s.size = d.size;
            s.url = d.url ?? s.url;
            s.pageUrl = d.pageUrl ?? s.pageUrl;
            s.languages = d.languages ?? s.languages;
          }
        }
      },
    });
    return [...found.values()];
  };
  const batches = await BatchService.open(env.dataDir, { gopeed, transfers, search });
  const library = await LibraryService.open(env.dataDir, settings, tmdb, transfers, silo);
  library.hooks = { removed: (r) => batches.libraryRemoved(r), impact: (r) => batches.libraryImpact(r) };
  return { env, config, home, seriesProviders, plugins, tmdb, silo, gopeed, transfers, batches, library, events, providerConcurrency };
}
