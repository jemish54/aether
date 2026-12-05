import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { ConnectionTestSchema, ServiceNameSchema, SettingsPatchSchema, SettingsSchema } from '@aether/shared';
import { maskSettings } from '../config/store.js';
import type { AppContext } from '../context.js';
import { testConnection } from '../services/connection-tests.js';

export const settingsRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  app.get('/settings', { schema: { response: { 200: SettingsSchema } } }, async () =>
    maskSettings(ctx.config.settings),
  );

  app.put(
    '/settings',
    { schema: { body: SettingsPatchSchema, response: { 200: SettingsSchema } } },
    async (req) => {
      const saved = await ctx.config.updateSettings(req.body);
      ctx.events.emit('settings:changed', saved);
      return maskSettings(saved);
    },
  );

  app.post(
    '/settings/test/:service',
    {
      schema: {
        params: Type.Object({ service: ServiceNameSchema }),
        response: { 200: ConnectionTestSchema },
      },
    },
    async (req) => testConnection(req.params.service, ctx.config.settings, { tmdbBase: ctx.tmdb.baseUrl }),
  );
};
