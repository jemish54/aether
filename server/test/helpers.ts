import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildApp, type App } from '../src/app.js';
import { createContext, type AppContext } from '../src/context.js';
import type { Env } from '../src/env.js';

export interface TestApp {
  app: App;
  ctx: AppContext;
  dataDir: string;
  close(): Promise<void>;
}

/** A fresh app on a temporary data dir. Env vars seed the defaults, as in production. */
export async function makeApp(
  envVars: Record<string, string | undefined> = {},
  dataDir?: string,
  webDir: string | null = null,
): Promise<TestApp> {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'aether-test-')));
  const env: Env = { host: '127.0.0.1', port: 0, dataDir: dir, webDir, logLevel: 'silent', version: 'test' };
  const ctx = await createContext(env, envVars);
  // Sends never reach the network in tests: links are "unknown" unless a test says otherwise.
  ctx.transfers.links = { check: async () => ({ kind: null, sizeBytes: null, status: null }), resolve: async () => null };
  const app = await buildApp(ctx, { logger: false });
  return {
    app,
    ctx,
    dataDir: dir,
    async close() {
      await app.close();
      if (!dataDir) await rm(dir, { recursive: true, force: true });
    },
  };
}

/** Starts a throwaway HTTP server that stands in for an upstream service. */
export async function fakeUpstream(setup: (f: FastifyInstance) => void): Promise<{ url: string; close(): Promise<void> }> {
  const f = Fastify({ logger: false });
  setup(f);
  const url = await f.listen({ host: '127.0.0.1', port: 0 });
  return { url, close: () => f.close() };
}
