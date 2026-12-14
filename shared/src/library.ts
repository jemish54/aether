import { Type, type Static, type TSchema } from 'typebox';

const Nullable = <T extends TSchema>(t: T) => Type.Union([t, Type.Null()]);

/** The two media folders from Settings; anime lives in whichever one holds it. */
export const LibraryRootSchema = Type.Union([Type.Literal('movies'), Type.Literal('series')]);
export type LibraryRoot = Static<typeof LibraryRootSchema>;

export const LibraryKindSchema = Type.Union([Type.Literal('movie'), Type.Literal('series'), Type.Literal('anime')]);
export type LibraryKind = Static<typeof LibraryKindSchema>;

export const LibraryFileSchema = Type.Object({
  /** Relative to the root, with `/` separators. */
  path: Type.String(),
  name: Type.String(),
  sizeBytes: Type.Number(),
  modified: Type.String(),
  season: Nullable(Type.Integer()),
  episode: Nullable(Type.Integer()),
});
export type LibraryFile = Static<typeof LibraryFileSchema>;

export const LibraryTitleSchema = Type.Object({
  /** Stable for a folder: `movies:Heat (1995)`. */
  id: Type.String(),
  root: LibraryRootSchema,
  /** The title's folder (or a loose file) relative to the root. */
  path: Type.String(),
  name: Type.String(),
  year: Nullable(Type.String()),
  tmdbId: Nullable(Type.Integer()),
  kind: LibraryKindSchema,
  poster: Nullable(Type.String()),
  /** Everything under the folder, not only the video files. */
  sizeBytes: Type.Number(),
  fileCount: Type.Integer(),
  /** The newest change under the folder. */
  modified: Type.String(),
  /** The video files, for picking single episodes. */
  files: Type.Array(LibraryFileSchema),
  /** True when Aether has a download record for it. */
  viaAether: Type.Boolean(),
});
export type LibraryTitle = Static<typeof LibraryTitleSchema>;

export const LibraryRootInfoSchema = Type.Object({
  path: Type.String(),
  /** False when the folder is not visible to Aether (not mounted, or a wrong path in Settings). */
  readable: Type.Boolean(),
  /** False when Aether cannot change it, so deleting would fail. */
  writable: Type.Boolean(),
});

export const LibrarySchema = Type.Object({
  roots: Type.Object({ movies: LibraryRootInfoSchema, series: LibraryRootInfoSchema }),
  titles: Type.Array(LibraryTitleSchema),
  totalBytes: Type.Number(),
  disk: Nullable(Type.Object({ freeBytes: Type.Number(), totalBytes: Type.Number() })),
  scannedAt: Type.String(),
  /** True while TMDB lookups (posters, anime) are still running: ask again shortly. */
  enriching: Type.Boolean(),
});
export type Library = Static<typeof LibrarySchema>;

export const LibraryDeleteBodySchema = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        { root: LibraryRootSchema, path: Type.String({ minLength: 1, maxLength: 1024 }) },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 500 },
    ),
    /** Also drop Gopeed's finished-download records for the deleted files. */
    forgetDownloads: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type LibraryDeleteBody = Static<typeof LibraryDeleteBodySchema>;

export const LibraryDeletedItemSchema = Type.Object({
  root: LibraryRootSchema,
  path: Type.String(),
  ok: Type.Boolean(),
  freedBytes: Type.Number(),
  /** Why it was kept, when `ok` is false. */
  error: Nullable(Type.String()),
});

/**
 * What a delete took out of one title, in the terms Silo and the batch engine use: which show or
 * film, and whether it went whole, by season, or episode by episode.
 */
export const LibraryRemovalSchema = Type.Object(
  {
    type: Type.Union([Type.Literal('movie'), Type.Literal('tv')]),
    /** From the folder's `{tmdb-…}` tag or TMDB. Null-first so the serializer keeps null. */
    tmdbId: Type.Union([Type.Null(), Type.Integer()]),
    name: Type.String({ maxLength: 300 }),
    year: Type.Union([Type.Null(), Type.String({ maxLength: 8 })]),
    /** The whole title folder is gone. */
    whole: Type.Boolean(),
    /** Whole season folders that went. */
    seasons: Type.Array(Type.Integer(), { maxItems: 500 }),
    /** Single episodes that went (those inside a removed season are listed too). */
    episodes: Type.Array(Type.Object({ season: Type.Integer(), episode: Type.Integer() }, { additionalProperties: false }), { maxItems: 5000 }),
  },
  { additionalProperties: false },
);
export type LibraryRemoval = Static<typeof LibraryRemovalSchema>;

export const LibraryDeleteResultSchema = Type.Object({
  results: Type.Array(LibraryDeletedItemSchema),
  /** What left each title, so Silo can be checked for it. */
  removed: Type.Array(LibraryRemovalSchema),
  /** Episodes in download batches that were stopped or marked deleted. */
  batchEpisodes: Type.Integer(),
  freedBytes: Type.Number(),
  /** Empty title folders removed after their last video went. */
  removedFolders: Type.Array(Type.String()),
  /** Gopeed download records dropped. */
  forgottenDownloads: Type.Integer(),
  scan: Type.Union([Type.Literal('queued'), Type.Literal('failed'), Type.Literal('skipped')]),
});
export type LibraryDeleteResult = Static<typeof LibraryDeleteResultSchema>;

export const VIDEO_EXTENSIONS = ['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'ts', 'm2ts', 'webm', 'mpg', 'mpeg', 'flv', 'iso'] as const;

export const LibraryImpactBodySchema = Type.Object(
  {
    items: Type.Array(Type.Object({ root: LibraryRootSchema, path: Type.String({ minLength: 1, maxLength: 1024 }) }, { additionalProperties: false }), { minItems: 1, maxItems: 500 }),
  },
  { additionalProperties: false },
);
export type LibraryImpactBody = Static<typeof LibraryImpactBodySchema>;

/** What deleting would do beyond the disk: download batches that still want these episodes. */
export const LibraryImpactSchema = Type.Object({
  batches: Type.Array(Type.Object({ id: Type.String(), title: Type.String(), pending: Type.Integer() })),
  pendingEpisodes: Type.Integer(),
});
export type LibraryImpact = Static<typeof LibraryImpactSchema>;

export const SiloCheckBodySchema = Type.Object({ items: Type.Array(LibraryRemovalSchema, { minItems: 1, maxItems: 500 }) }, { additionalProperties: false });
export type SiloCheckBody = Static<typeof SiloCheckBodySchema>;

/** Whether Silo still lists what was deleted. `unknown` when it cannot be told (no TMDB id, no Silo API). */
export const SiloCheckSchema = Type.Object({
  configured: Type.Boolean(),
  items: Type.Array(Type.Object({ name: Type.String(), state: Type.Union([Type.Literal('gone'), Type.Literal('listed'), Type.Literal('unknown')]) })),
});
export type SiloCheck = Static<typeof SiloCheckSchema>;
