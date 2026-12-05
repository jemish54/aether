import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

declare const __AETHER_VERSION__: string | undefined;

const here = dirname(fileURLToPath(import.meta.url));

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

/** Finds the built UI: WEB_DIR, then the container layout, then the repo layout. */
function resolveWebDir(): string | null {
  const candidates = [
    process.env.WEB_DIR,
    resolve(here, '../web'), // container: /app/server/index.mjs → /app/web
    resolve(here, '../../web/dist'), // repo: server/dist or server/src → web/dist
  ];
  for (const dir of candidates) {
    if (dir && existsSync(resolve(dir, 'index.html'))) return dir;
  }
  return null;
}

export interface Env {
  host: string;
  port: number;
  dataDir: string;
  webDir: string | null;
  logLevel: string;
  version: string;
}

export function loadEnv(): Env {
  return {
    host: process.env.HOST ?? '0.0.0.0',
    port: intFromEnv('PORT', 3000),
    dataDir: resolve(process.env.DATA_DIR ?? './data'),
    webDir: resolveWebDir(),
    logLevel: process.env.LOG_LEVEL ?? 'info',
    version: typeof __AETHER_VERSION__ === 'string' ? __AETHER_VERSION__ : 'dev',
  };
}
