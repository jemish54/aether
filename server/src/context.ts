import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { Settings } from '@aether/shared';
import { ConfigStore, defaultsFromEnv } from './config/store.js';
import type { Env } from './env.js';

export interface AppEvents {
  'settings:changed': [Settings];
}

/** Long-lived services shared by every route. Built once per process (or per test). */
export interface AppContext {
  env: Env;
  config: ConfigStore;
  events: EventEmitter<AppEvents>;
}

export async function createContext(env: Env, envVars: Record<string, string | undefined> = process.env): Promise<AppContext> {
  const config = await ConfigStore.open(join(env.dataDir, 'config.json'), defaultsFromEnv(envVars));
  return { env, config, events: new EventEmitter<AppEvents>() };
}
