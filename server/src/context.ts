import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { Settings } from '@aether/shared';
import { HomeStore } from './config/home.js';
import { ConfigStore, defaultsFromEnv } from './config/store.js';
import type { Env } from './env.js';
import { MAX_CONCURRENT_PROVIDERS } from './plugins/runner.js';
import { PluginRegistry } from './plugins/registry.js';
import { GopeedClient } from './services/gopeed.js';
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
  plugins: PluginRegistry;
  tmdb: TmdbClient;
  silo: SiloService;
  gopeed: GopeedClient;
  transfers: TransferService;
  events: EventEmitter<AppEvents>;
  /** Providers a search runs at once (PROVIDER_CONCURRENCY). */
  providerConcurrency: number;
}

export async function createContext(env: Env, envVars: Record<string, string | undefined> = process.env): Promise<AppContext> {
  const config = await ConfigStore.open(join(env.dataDir, 'config.json'), defaultsFromEnv(envVars));
  const home = await HomeStore.open(join(env.dataDir, 'home.json'));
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
  return { env, config, home, plugins, tmdb, silo, gopeed, transfers, events, providerConcurrency };
}
