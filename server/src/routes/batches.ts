import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { BatchActionSchema, BatchDefaultsSchema, BatchSchema, BatchSizeLimitBodySchema, BatchesSchema, NewBatchBodySchema } from '@aether/shared';
import type { AppContext } from '../context.js';

const BatchId = Type.String({ pattern: '^b-[a-z0-9-]{1,40}$' });
const Id = Type.Object({ id: BatchId });

export const batchRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  const { batches } = ctx;

  app.get('/batches', { schema: { response: { 200: BatchesSchema } } }, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return { batches: batches.list() };
  });

  app.post('/batches', { schema: { body: NewBatchBodySchema, response: { 201: BatchSchema } } }, async (req, reply) =>
    reply.status(201).send(await batches.create(req.body)),
  );

  app.get('/batches/defaults', { schema: { response: { 200: BatchDefaultsSchema } } }, async () => ({ profile: batches.getDefaults('tv'), movie: batches.getDefaults('movie') }));

  app.put('/batches/defaults', { schema: { body: BatchDefaultsSchema, response: { 200: BatchDefaultsSchema } } }, async (req) => {
    await batches.setDefaults(req.body.profile, 'tv');
    if (req.body.movie) await batches.setDefaults(req.body.movie, 'movie');
    return { profile: batches.getDefaults('tv'), movie: batches.getDefaults('movie') };
  });

  app.post(
    '/batches/:id/size-limit',
    { schema: { params: Id, body: BatchSizeLimitBodySchema, response: { 200: BatchSchema } } },
    async (req) => batches.raiseSizeLimit(req.params.id, req.body.gb),
  );

  app.post(
    '/batches/:id/:action',
    { schema: { params: Type.Object({ id: BatchId, action: BatchActionSchema }), response: { 200: BatchSchema } } },
    async (req) => batches.action(req.params.id, req.params.action),
  );

  app.post(
    '/batches/:id/items/:season/:episode/retry',
    {
      schema: {
        params: Type.Object({ id: BatchId, season: Type.Integer({ minimum: 0, maximum: 500 }), episode: Type.Integer({ minimum: 0, maximum: 5000 }) }),
        response: { 200: BatchSchema },
      },
    },
    async (req) => batches.retryItem(req.params.id, req.params.season, req.params.episode),
  );

  app.delete('/batches/:id', { schema: { params: Id, response: { 200: Type.Object({ ok: Type.Literal(true) }) } } }, async (req) => {
    await batches.remove(req.params.id);
    return { ok: true as const };
  });
};
