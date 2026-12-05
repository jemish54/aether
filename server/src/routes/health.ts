import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { HealthSchema } from '@aether/shared';

const startedAt = process.hrtime.bigint();

export const healthRoutes: FastifyPluginAsyncTypebox<{ version: string; providerCounts: () => { total: number; enabled: number } }> = async (
  app,
  opts,
) => {
  app.get('/health', { schema: { response: { 200: HealthSchema } } }, async () => ({
    status: 'ok' as const,
    version: opts.version,
    uptime: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e9),
    providers: opts.providerCounts(),
  }));
};
