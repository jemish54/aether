import { resolve } from 'node:path';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { ApiError } from '@aether/shared';
import type { AppContext } from './context.js';
import { HttpError, UpstreamError } from './lib/http.js';
import { catalogRoutes } from './routes/catalog.js';
import { batchRoutes } from './routes/batches.js';
import { downloadRoutes } from './routes/downloads.js';
import { healthRoutes } from './routes/health.js';
import { libraryRoutes } from './routes/library.js';
import { homeRoutes } from './routes/home.js';
import { pluginRoutes } from './routes/plugins.js';
import { settingsRoutes } from './routes/settings.js';

export type App = FastifyInstance;

function errorBody(code: string, message: string): ApiError {
  return { error: { code, message } };
}

export async function buildApp(ctx: AppContext, opts: { logger?: boolean } = {}): Promise<App> {
  const { env } = ctx;
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: env.logLevel,
            redact: ['req.headers.authorization', 'req.headers["x-api-token"]', 'req.headers["x-emby-token"]'],
          },
    // Per-request logs are noise for a single-user app; errors are still logged.
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: true,
    // Reject unknown keys instead of silently dropping them, so a typo never "saves" nothing.
    ajv: { customOptions: { removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err.validation) {
      return reply.status(400).send(errorBody('BAD_REQUEST', err.message));
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send(errorBody(err.code, err.message));
    }
    if ((err as unknown) instanceof UpstreamError) {
      // Upstream messages are built from safeUrl(): no credentials, no query strings.
      const up = err as unknown as UpstreamError;
      req.log.warn({ service: up.service, status: up.status }, up.message);
      return reply.status(502).send(errorBody('UPSTREAM_ERROR', up.message));
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'request failed');
    return reply
      .status(status)
      .send(errorBody(err.code ?? 'INTERNAL', status >= 500 ? 'Internal server error' : err.message));
  });

  await app.register(healthRoutes, { prefix: '/api', version: env.version, providerCounts: () => ctx.plugins.counts() });
  await app.register(settingsRoutes, { prefix: '/api', ctx });
  await app.register(pluginRoutes, { prefix: '/api', ctx });
  await app.register(catalogRoutes, { prefix: '/api', ctx });
  await app.register(homeRoutes, { prefix: '/api', ctx });
  await app.register(downloadRoutes, { prefix: '/api', ctx });
  await app.register(batchRoutes, { prefix: '/api', ctx });
  await app.register(libraryRoutes, { prefix: '/api', ctx });

  ctx.transfers.log = app.log;
  ctx.silo.log = app.log;
  ctx.library.log = app.log;
  app.addHook('onReady', async () => {
    ctx.transfers.start();
    ctx.batches.start();
  });
  app.addHook('onClose', async () => {
    ctx.transfers.stop();
    await ctx.batches.close();
  });

  if (env.webDir) {
    await app.register(fastifyStatic, {
      root: env.webDir,
      wildcard: false,
      setHeaders(reply, path) {
        // Vite emits content-hashed files under /assets; everything else must revalidate.
        reply.header(
          'cache-control',
          path.startsWith(resolve(env.webDir as string, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/');
    // Only page routes fall back to the SPA. A missing file (an old hashed chunk after an
    // upgrade) must 404, never come back as HTML with a 200.
    const path = req.url.split('?')[0] ?? '';
    const isFile = path.startsWith('/assets/') || /\.[a-z0-9]{1,12}$/i.test(path);
    if (!isApi && !isFile && env.webDir && req.method === 'GET') {
      // SPA fallback: client-side routes resolve to index.html.
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    return reply.status(404).send(errorBody('NOT_FOUND', `Route ${req.method} ${req.url} not found`));
  });

  return app;
}
