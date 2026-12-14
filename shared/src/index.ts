/**
 * Shared API contract between the Aether server and web UI.
 * Each schema is defined once with TypeBox: the server validates with it,
 * and both sides use the inferred TypeScript type.
 */
import { Type, type Static } from 'typebox';

export * from './settings.js';
export * from './plugins.js';
export * from './catalog.js';
export * from './home.js';
export * from './presets.js';
export * from './downloads.js';
export * from './batch.js';
export * from './library.js';
export * from './journey.js';

export const ApiErrorSchema = Type.Object({
  error: Type.Object({
    code: Type.String(),
    message: Type.String(),
  }),
});
export type ApiError = Static<typeof ApiErrorSchema>;

export const HealthSchema = Type.Object({
  status: Type.Literal('ok'),
  version: Type.String(),
  uptime: Type.Number({ description: 'Seconds since the server started' }),
  providers: Type.Object({
    total: Type.Integer({ minimum: 0 }),
    enabled: Type.Integer({ minimum: 0 }),
  }),
});
export type Health = Static<typeof HealthSchema>;
