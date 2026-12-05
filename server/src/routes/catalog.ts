import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  ListNameSchema,
  MediaTypeSchema,
  ScanResultSchema,
  SeasonDetailSchema,
  SiloLookupBodySchema,
  SiloLookupSchema,
  SiloSeriesSchema,
  TitleDetailSchema,
  TitleListSchema,
} from '@aether/shared';
import type { AppContext } from '../context.js';
import { HttpError } from '../lib/http.js';
import { isUnderMediaRoot } from '../services/naming.js';

const Id = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });
const Page = Type.Optional(Type.Integer({ minimum: 1, maximum: 500, default: 1 }));

/** Browser-side caching for TMDB data: short, since the server cache does the heavy lifting. */
const CACHE = 'private, max-age=300';

export const catalogRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  app.get(
    '/tmdb/lists/:list',
    {
      schema: {
        params: Type.Object({ list: ListNameSchema }),
        querystring: Type.Object({ page: Page }),
        response: { 200: TitleListSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.list(req.params.list, req.query.page);
    },
  );

  app.get(
    '/tmdb/search',
    {
      schema: {
        querystring: Type.Object({ q: Type.String({ minLength: 1, maxLength: 200 }), page: Page }),
        response: { 200: TitleListSchema },
      },
    },
    async (req) => ctx.tmdb.search(req.query.q.trim(), req.query.page),
  );

  app.get(
    '/tmdb/:type/:id',
    {
      schema: {
        params: Type.Object({ type: MediaTypeSchema, id: Id }),
        response: { 200: TitleDetailSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.detail(req.params.type, req.params.id);
    },
  );

  app.get(
    '/tmdb/tv/:id/season/:season',
    {
      schema: {
        params: Type.Object({ id: Id, season: Type.Integer({ minimum: 0, maximum: 500 }) }),
        response: { 200: SeasonDetailSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.season(req.params.id, req.params.season);
    },
  );

  app.post(
    '/silo/lookup',
    { schema: { body: SiloLookupBodySchema, response: { 200: SiloLookupSchema } } },
    async (req) => ctx.silo.lookup(req.body.items),
  );

  app.get(
    '/silo/series/:tmdbId',
    { schema: { params: Type.Object({ tmdbId: Id }), response: { 200: SiloSeriesSchema } } },
    async (req) => ctx.silo.series(req.params.tmdbId),
  );

  app.post(
    '/silo/scan',
    {
      schema: {
        body: Type.Optional(Type.Object({ path: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })) })),
        response: { 200: ScanResultSchema },
      },
    },
    async (req) => {
      const path = req.body?.path;
      // Only folders Aether itself writes to: never an arbitrary path on the Silo host.
      if (path && !isUnderMediaRoot(path, ctx.config.settings)) {
        throw new HttpError(400, 'BAD_PATH', 'Path must be inside the movies or series root');
      }
      return ctx.silo.scan(path);
    },
  );
};
