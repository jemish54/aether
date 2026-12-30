import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  normalizeProviders,
  PluginsStateSchema,
  RefreshResultSchema,
  SeriesProvidersSchema,
  StreamQuerySchema,
  type StreamEvents,
} from '@aether/shared';
import { normalizeManifestUrl } from '../config/store.js';
import type { AppContext } from '../context.js';
import { runStreams } from '../plugins/runner.js';

const KeyParams = Type.Object({ key: Type.String({ minLength: 3, maxLength: 4096 }) });
const SeriesIdParams = Type.Object({ tmdbId: Type.Integer({ minimum: 1, maximum: 10_000_000_000 }) });
const StreamRouteQuerySchema = Type.Intersect([
  StreamQuerySchema,
  Type.Object({
    provider: Type.Optional(
      Type.Union([
        Type.String({ minLength: 1, maxLength: 120 }),
        Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 50 }),
      ]),
    ),
  }),
]);

function notFound(key: string) {
  return Object.assign(new Error(`Provider ${key} not found`), { statusCode: 404, code: 'PROVIDER_NOT_FOUND' });
}

export const pluginRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  const { plugins, config, tmdb } = ctx;

  app.get('/plugins', { schema: { response: { 200: PluginsStateSchema } } }, async () => plugins.state());

  app.post(
    '/plugins/refresh',
    { schema: { response: { 200: RefreshResultSchema } } },
    async () => plugins.sync({ force: true }),
  );

  app.post(
    '/plugins/repos',
    {
      schema: {
        // stremio:// is how addon pages hand out install links.
        body: Type.Object({ url: Type.String({ pattern: '^(https?|stremio)://[^\\s]+$', maxLength: 2048 }) }),
        response: { 200: PluginsStateSchema },
      },
    },
    async (req) => {
      const url = normalizeManifestUrl(req.body.url);
      const added = !config.settings.manifestUrls.includes(url);
      if (added) await config.updateSettings({ manifestUrls: [...config.settings.manifestUrls, url] });
      await plugins.sync({ only: url });
      // A Nuvio repo can hold dozens of scrapers, often for one language: an added one starts
      // switched off, to be turned on whole or one by one. A Stremio addon is one provider: on.
      if (added && plugins.state().repos.find((r) => r.url === url)?.kind === 'nuvio') await plugins.setRepoEnabled(url, false);
      return plugins.state();
    },
  );

  app.delete(
    '/plugins/repos',
    {
      schema: {
        querystring: Type.Object({ url: Type.String({ minLength: 1, maxLength: 2048 }) }),
        response: { 200: PluginsStateSchema },
      },
    },
    async (req) => {
      const url = normalizeManifestUrl(req.query.url);
      await config.updateSettings({ manifestUrls: config.settings.manifestUrls.filter((u) => u !== url) });
      await plugins.prune();
      return plugins.state();
    },
  );

  app.patch(
    '/plugins/repos',
    {
      schema: {
        body: Type.Object({ url: Type.String({ minLength: 1, maxLength: 2048 }), enabled: Type.Boolean() }),
        response: { 200: PluginsStateSchema },
      },
    },
    async (req) => {
      const url = normalizeManifestUrl(req.body.url);
      if (!(await plugins.setRepoEnabled(url, req.body.enabled))) {
        throw Object.assign(new Error('That source has no providers'), { statusCode: 404, code: 'SOURCE_NOT_FOUND' });
      }
      return plugins.state();
    },
  );

  app.patch(
    '/plugins/:key',
    { schema: { params: KeyParams, body: Type.Object({ enabled: Type.Boolean() }), response: { 200: PluginsStateSchema } } },
    async (req) => {
      if (!(await plugins.setEnabled(req.params.key, req.body.enabled))) throw notFound(req.params.key);
      return plugins.state();
    },
  );

  app.put(
    '/plugins/:key/settings',
    {
      schema: {
        params: KeyParams,
        body: Type.Object({ settings: Type.Record(Type.String(), Type.Unknown()) }),
        response: { 200: PluginsStateSchema },
      },
    },
    async (req) => {
      if (!(await plugins.setProviderSettings(req.params.key, req.body.settings))) throw notFound(req.params.key);
      return plugins.state();
    },
  );

  app.get('/series/:tmdbId/providers', { schema: { params: SeriesIdParams, response: { 200: SeriesProvidersSchema } } }, async (req) => ({
    providers: ctx.seriesProviders.get(req.params.tmdbId),
  }));

  app.put(
    '/series/:tmdbId/providers',
    { schema: { params: SeriesIdParams, body: SeriesProvidersSchema, response: { 200: SeriesProvidersSchema } } },
    async (req) => ({ providers: await ctx.seriesProviders.set(req.params.tmdbId, req.body.providers) }),
  );

  /** Server-sent events: each provider's streams arrive as soon as it answers. */
  app.get('/streams', { schema: { querystring: StreamRouteQuerySchema } }, async (req, reply) => {
    const q = req.query;
    const providers = normalizeProviders(
      q.provider === undefined ? undefined : Array.isArray(q.provider) ? q.provider : [q.provider],
    );
    if (q.type === 'tv' && (q.season === undefined || q.episode === undefined)) {
      throw Object.assign(new Error('season and episode are required for tv'), { statusCode: 400, code: 'BAD_REQUEST' });
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const abort = new AbortController();
    // The response closes when the client disconnects (or after we end it).
    const onClose = () => abort.abort();
    res.on('close', onClose);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);

    const emit = <K extends keyof StreamEvents>(event: K, data: StreamEvents[K]) => {
      if (!res.writableEnded && !abort.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const done = await runStreams(plugins, q, {
        timeoutMs: config.settings.providerTimeoutMs,
        signal: abort.signal,
        emit,
        concurrency: ctx.providerConcurrency,
        providers,
        imdbId: async () => (await tmdb.detail(q.type, Number(q.tmdbId))).imdbId,
        log: {
          debug: (m) => req.log.debug(m),
          warn: (m) => req.log.warn(m),
        },
      });
      emit('done', done);
    } catch (err) {
      req.log.error({ err }, 'stream run failed');
      if (!res.writableEnded) res.write(`event: error\ndata: ${JSON.stringify({ message: 'Provider run failed' })}\n\n`);
    } finally {
      clearInterval(heartbeat);
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });
};
