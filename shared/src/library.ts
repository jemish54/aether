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

export const LibraryDeleteResultSchema = Type.Object({
  results: Type.Array(LibraryDeletedItemSchema),
  freedBytes: Type.Number(),
  /** Empty title folders removed after their last video went. */
  removedFolders: Type.Array(Type.String()),
  /** Gopeed download records dropped. */
  forgottenDownloads: Type.Integer(),
  scan: Type.Union([Type.Literal('queued'), Type.Literal('failed'), Type.Literal('skipped')]),
});
export type LibraryDeleteResult = Static<typeof LibraryDeleteResultSchema>;

export const VIDEO_EXTENSIONS = ['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'ts', 'm2ts', 'webm', 'mpg', 'mpeg', 'flv', 'iso'] as const;
