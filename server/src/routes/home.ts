import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  HomeLayoutSchema,
  ListItemBodySchema,
  MediaTypeSchema,
  NewListBodySchema,
  type CustomItem,
} from '@aether/shared';
import type { AppContext } from '../context.js';

const ListId = Type.String({ pattern: '^[a-z0-9-]{1,40}$' });
const TmdbId = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });

export const homeRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  const { home } = ctx;

  app.get('/home', { schema: { response: { 200: HomeLayoutSchema } } }, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return home.get();
  });

  app.put('/home', { schema: { body: HomeLayoutSchema, response: { 200: HomeLayoutSchema } } }, async (req) => home.set(req.body));

  app.delete('/home', { schema: { response: { 200: HomeLayoutSchema } } }, async () => home.reset());

  app.post(
    '/home/lists',
    { schema: { body: NewListBodySchema, response: { 200: Type.Object({ id: Type.String(), layout: HomeLayoutSchema }) } } },
    async (req) => home.addCustom(req.body.title),
  );

  app.post(
    '/home/lists/:id/items',
    { schema: { params: Type.Object({ id: ListId }), body: ListItemBodySchema, response: { 200: HomeLayoutSchema } } },
    async (req) => {
      const { type, tmdbId } = req.body;
      // TMDB supplies the snapshot, so what a list keeps never depends on what the browser sent.
      const d = await ctx.tmdb.detail(type, tmdbId);
      const item: CustomItem = { id: d.id, type: d.type, title: d.title, year: d.year, poster: d.poster, rating: d.rating };
      return home.addItem(req.params.id, item);
    },
  );

  app.delete(
    '/home/lists/:id/items/:type/:tmdbId',
    {
      schema: {
        params: Type.Object({ id: ListId, type: MediaTypeSchema, tmdbId: TmdbId }),
        response: { 200: HomeLayoutSchema },
      },
    },
    async (req) => home.removeItem(req.params.id, req.params.type, req.params.tmdbId),
  );
};
