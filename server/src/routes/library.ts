import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { LibraryDeleteBodySchema, LibraryDeleteResultSchema, LibrarySchema } from '@aether/shared';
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
};
