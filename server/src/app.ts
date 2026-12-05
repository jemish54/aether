import { resolve } from 'node:path';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { ApiError } from '@aether/shared';
import type { Env } from './env.js';
import { healthRoutes } from './routes/health.js';

export type App = FastifyInstance;

function errorBody(code: string, message: string): ApiError {
  return { error: { code, message } };
}

export async function buildApp(env: Env, opts: { logger?: boolean } = {}): Promise<App> {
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
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err.validation) {
      return reply.status(400).send(errorBody('BAD_REQUEST', err.message));
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'request failed');
    return reply
      .status(status)
      .send(errorBody(err.code ?? 'INTERNAL', status >= 500 ? 'Internal server error' : err.message));
  });

  await app.register(healthRoutes, { prefix: '/api', version: env.version });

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
    if (!isApi && env.webDir && req.method === 'GET') {
      // SPA fallback: client-side routes resolve to index.html.
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    return reply.status(404).send(errorBody('NOT_FOUND', `Route ${req.method} ${req.url} not found`));
  });

  return app;
}
