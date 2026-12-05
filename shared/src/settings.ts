import { Type, type Static } from 'typebox';

/** Empty string, or an http(s) URL. */
const UrlOrEmpty = Type.String({ pattern: '^$|^https?://[^\\s]+$', maxLength: 2048 });
const Secret = Type.String({ maxLength: 4096 });
const MediaRoot = Type.String({ pattern: '^/[^\\x00]*$', minLength: 1, maxLength: 1024 });

export const SettingsSchema = Type.Object({
  tmdbApiKey: Secret,
  gopeedUrl: UrlOrEmpty,
  gopeedToken: Secret,
  /** Silo native API (port 8080 in the container): scans. */
  siloUrl: UrlOrEmpty,
  /** Silo Jellyfin-compatible API (port 8096). Empty = derived from siloUrl. */
  siloJellyfinUrl: UrlOrEmpty,
  siloApiKey: Secret,
  moviesRoot: MediaRoot,
  seriesRoot: MediaRoot,
  /** Append `{tmdb-ID}` to title folders so Silo matches exactly. */
  tagTmdbFolders: Type.Boolean(),
  providerTimeoutMs: Type.Integer({ minimum: 2_000, maximum: 120_000 }),
  manifestUrls: Type.Array(Type.String({ pattern: '^https?://[^\\s]+$', maxLength: 2048 }), { maxItems: 50 }),
  /** False until the first-run setup finishes (or is skipped); the UI shows onboarding until then. */
  setupComplete: Type.Boolean(),
});
export type Settings = Static<typeof SettingsSchema>;

export const SECRET_KEYS = ['tmdbApiKey', 'gopeedToken', 'siloApiKey'] as const satisfies readonly (keyof Settings)[];
export type SecretKey = (typeof SECRET_KEYS)[number];

/** Character that prefixes a masked secret. A value starting with it is never stored. */
export const MASK_CHAR = '•';

export const SettingsPatchSchema = Type.Partial(SettingsSchema, { additionalProperties: false });
export type SettingsPatch = Static<typeof SettingsPatchSchema>;

export const ServiceNameSchema = Type.Union([Type.Literal('tmdb'), Type.Literal('gopeed'), Type.Literal('silo')]);
export type ServiceName = Static<typeof ServiceNameSchema>;

export const ConnectionCheckSchema = Type.Object({
  name: Type.String(),
  ok: Type.Boolean(),
  detail: Type.String(),
});

export const ConnectionTestSchema = Type.Object({
  service: ServiceNameSchema,
  ok: Type.Boolean(),
  latencyMs: Type.Integer(),
  checks: Type.Array(ConnectionCheckSchema),
});
export type ConnectionTest = Static<typeof ConnectionTestSchema>;

export const DEFAULT_MANIFEST_URL =
  'https://raw.githubusercontent.com/yoruix/nuvio-providers/refs/heads/main/manifest.json';
