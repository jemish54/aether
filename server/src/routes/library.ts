import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  LibraryDeleteBodySchema,
  LibraryDeleteResultSchema,
  LibraryImpactBodySchema,
  LibraryImpactSchema,
  LibrarySchema,
  ScanResultSchema,
  SiloCheckBodySchema,
  SiloCheckSchema,
} from '@aether/shared';
import type { AppContext } from '../context.js';

export const libraryRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  // Reads the disk every time: the point is to see what is there now, whoever put it there.
  app.get('/library', { schema: { response: { 200: LibrarySchema } } }, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return ctx.library.scan();
  });

  app.post(
    '/library/delete',
    { schema: { body: LibraryDeleteBodySchema, response: { 200: LibraryDeleteResultSchema } } },
    async (req) => ctx.library.delete(req.body),
  );

  // What a delete would also stop, so the confirm step can say so before anything goes.
  app.post(
    '/library/impact',
    { schema: { body: LibraryImpactBodySchema, response: { 200: LibraryImpactSchema } } },
    async (req) => ctx.library.impact(req.body),
  );

  // Does Silo still list what was deleted? Reads Silo afresh each time.
  app.post(
    '/library/silo-check',
    { schema: { body: SiloCheckBodySchema, response: { 200: SiloCheckSchema } } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store');
      return ctx.silo.verifyRemoved(req.body.items);
    },
  );

  // The escalation when a path scan left entries behind: scan every Silo library.
  app.post('/library/silo-rescan', { schema: { response: { 200: ScanResultSchema } } }, async () => {
    const result = await ctx.silo.scan();
    ctx.silo.invalidate();
    return result;
  });
};
