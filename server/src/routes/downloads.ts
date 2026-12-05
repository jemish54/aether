import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  DownloadBodySchema,
  DownloadCreatedSchema,
  DownloadPreviewSchema,
  TransferActionSchema,
  TransfersSchema,
} from '@aether/shared';
import type { AppContext } from '../context.js';

export const downloadRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  app.post(
    '/downloads/preview',
    { schema: { body: DownloadBodySchema, response: { 200: DownloadPreviewSchema } } },
    async (req) => ctx.transfers.preview(req.body),
  );

  app.post(
    '/downloads',
    { schema: { body: DownloadBodySchema, response: { 201: DownloadCreatedSchema } } },
    async (req, reply) => reply.status(201).send(await ctx.transfers.create(req.body)),
  );

  app.get('/transfers', { schema: { response: { 200: TransfersSchema } } }, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return ctx.transfers.list();
  });

  app.post(
    '/transfers/:id/:action',
    {
      schema: {
        params: Type.Object({ id: Type.String({ pattern: '^[A-Za-z0-9_-]{1,64}$' }), action: TransferActionSchema }),
        response: { 200: Type.Object({ ok: Type.Literal(true) }) },
      },
    },
    async (req) => {
      await ctx.transfers.action(req.params.id, req.params.action);
      return { ok: true as const };
    },
  );
};
