import { Type, type Static, type TSchema } from 'typebox';
import { MediaTypeSchema } from './plugins.js';

const Nullable = <T extends TSchema>(t: T) => Type.Union([t, Type.Null()]);

/** What is being downloaded: drives the Silo path. */
export const DownloadMediaSchema = Type.Object({
  type: MediaTypeSchema,
  tmdbId: Type.Integer({ minimum: 1 }),
  title: Type.String({ minLength: 1, maxLength: 500 }),
  year: Nullable(Type.String({ pattern: '^[0-9]{4}$' })),
  season: Type.Optional(Type.Integer({ minimum: 0, maximum: 500 })),
  episode: Type.Optional(Type.Integer({ minimum: 0, maximum: 5000 })),
});
export type DownloadMedia = Static<typeof DownloadMediaSchema>;

/** The chosen stream: the subset of `Stream` the handoff needs. */
export const DownloadStreamSchema = Type.Object({
  url: Type.String({ pattern: '^(https?://|magnet:\\?)', maxLength: 16_384 }),
  protocol: Type.Union([Type.Literal('http'), Type.Literal('hls'), Type.Literal('torrent'), Type.Literal('dash')]),
  headers: Type.Optional(Type.Record(Type.String(), Type.String())),
  title: Type.Optional(Type.String({ maxLength: 2000 })),
  name: Type.Optional(Type.String({ maxLength: 500 })),
  /** For a torrent: the one file inside it to download. */
  fileIdx: Type.Optional(Nullable(Type.Integer({ minimum: 0, maximum: 100_000 }))),
  /** What the inspector found at the link, so a send can skip checking a known file again. */
  linkKind: Type.Optional(Nullable(Type.Union([Type.Literal('file'), Type.Literal('playlist'), Type.Literal('page'), Type.Literal('unreachable')]))),
  /** The landing page a file link was resolved from (see Stream.pageUrl). */
  pageUrl: Type.Optional(Nullable(Type.String({ pattern: '^https?://', maxLength: 16_384 }))),
});
export type DownloadStream = Static<typeof DownloadStreamSchema>;

export const DownloadBodySchema = Type.Object({ media: DownloadMediaSchema, stream: DownloadStreamSchema });
export type DownloadBody = Static<typeof DownloadBodySchema>;

export const DownloadPreviewSchema = Type.Object({
  directory: Type.String(),
  filename: Type.String(),
  path: Type.String(),
  ext: Type.String(),
  /** Torrents keep their own file names inside `directory`. */
  keepsOwnName: Type.Boolean(),
});
export type DownloadPreview = Static<typeof DownloadPreviewSchema>;

export const DownloadCreatedSchema = Type.Object({ taskId: Type.String(), path: Type.String() });
export type DownloadCreated = Static<typeof DownloadCreatedSchema>;

export const TransferStatusSchema = Type.Union([
  Type.Literal('ready'),
  Type.Literal('running'),
  Type.Literal('pause'),
  Type.Literal('wait'),
  Type.Literal('error'),
  Type.Literal('done'),
]);
export type TransferStatus = Static<typeof TransferStatusSchema>;

/** pending: waiting out the debounce; queued: Silo accepted it; skipped: Silo not configured. */
export const ScanStateSchema = Type.Union([
  Type.Literal('pending'),
  Type.Literal('queued'),
  Type.Literal('failed'),
  Type.Literal('skipped'),
]);
export type ScanState = Static<typeof ScanStateSchema>;

export const TransferSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  status: TransferStatusSchema,
  protocol: Type.String(),
  /** 0..1, or null while the size is unknown (HLS before the playlist resolves). */
  progress: Nullable(Type.Number()),
  downloaded: Type.Number(),
  total: Nullable(Type.Number()),
  /** Bytes per second. */
  speed: Type.Number(),
  etaSeconds: Nullable(Type.Integer()),
  path: Type.String(),
  createdAt: Type.String(),
  /** Set for tasks Aether created. */
  media: Nullable(DownloadMediaSchema),
  scan: Nullable(ScanStateSchema),
});
export type Transfer = Static<typeof TransferSchema>;

export const TransfersSchema = Type.Object({
  configured: Type.Boolean(),
  tasks: Type.Array(TransferSchema),
});
export type Transfers = Static<typeof TransfersSchema>;

export const TransferActionSchema = Type.Union([Type.Literal('pause'), Type.Literal('resume'), Type.Literal('remove')]);
export type TransferAction = Static<typeof TransferActionSchema>;
