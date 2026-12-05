import { Type, type Static } from 'typebox';

export const MediaTypeSchema = Type.Union([Type.Literal('movie'), Type.Literal('tv')]);
export type MediaType = Static<typeof MediaTypeSchema>;

/**
 * Where providers come from. A source is a manifest URL: a Nuvio repository (JS scrapers run in
 * a sandbox) or a Stremio addon (streams fetched over its HTTP API). Aether tells them apart from
 * the manifest itself.
 */
export const SourceKindSchema = Type.Union([Type.Literal('nuvio'), Type.Literal('stremio')]);
export type SourceKind = Static<typeof SourceKindSchema>;

export const ProviderInfoSchema = Type.Object({
  /** `<manifest url lowercased>:<id>`, the same key the Nuvio app uses. */
  key: Type.String(),
  kind: SourceKindSchema,
  id: Type.String(),
  name: Type.String(),
  version: Type.String(),
  description: Type.String(),
  logo: Type.String(),
  repoUrl: Type.String(),
  supportedTypes: Type.Array(Type.String()),
  formats: Type.Array(Type.String()),
  enabled: Type.Boolean(),
  hasSettings: Type.Boolean(),
  settings: Type.Record(Type.String(), Type.Unknown()),
  /** Script downloaded and compiled cleanly. */
  ready: Type.Boolean(),
  error: Type.Optional(Type.String()),
  /**
   * Set when another repo's copy of this scraper runs instead (same id): the key of that copy.
   * Skipped copies take no part in searches.
   */
  duplicateOf: Type.Optional(Type.String()),
});
export type ProviderInfo = Static<typeof ProviderInfoSchema>;

export const RepoInfoSchema = Type.Object({
  url: Type.String(),
  /** null until the manifest has been fetched once. */
  kind: Type.Union([SourceKindSchema, Type.Null()]),
  name: Type.String(),
  version: Type.String(),
  providerCount: Type.Integer(),
  fetchedAt: Type.Union([Type.String(), Type.Null()]),
  error: Type.Optional(Type.String()),
});
export type RepoInfo = Static<typeof RepoInfoSchema>;

export const PluginsStateSchema = Type.Object({
  repos: Type.Array(RepoInfoSchema),
  providers: Type.Array(ProviderInfoSchema),
  syncing: Type.Boolean(),
});
export type PluginsState = Static<typeof PluginsStateSchema>;

export const RefreshResultSchema = Type.Object({
  durationMs: Type.Integer(),
  repos: Type.Array(
    Type.Object({ url: Type.String(), ok: Type.Boolean(), providers: Type.Integer(), error: Type.Optional(Type.String()) }),
  ),
  providers: Type.Object({
    total: Type.Integer(),
    ready: Type.Integer(),
    enabled: Type.Integer(),
    failed: Type.Array(Type.Object({ key: Type.String(), name: Type.String(), error: Type.String() })),
  }),
});
export type RefreshResult = Static<typeof RefreshResultSchema>;

export const Resolutions = ['4K', '1080p', '720p', '480p', 'CAM', 'Unknown'] as const;
export type Resolution = (typeof Resolutions)[number];
export type Protocol = 'http' | 'hls' | 'torrent' | 'dash';

/**
 * What the server found at a direct link: a downloadable file, an HLS playlist, a web page
 * (Gopeed would save the HTML), or nothing usable (an error status). null: not checked.
 */
export type LinkKind = 'file' | 'playlist' | 'page' | 'unreachable';

/** One normalized stream, whatever shape the provider returned. */
export interface Stream {
  id: string;
  providerKey: string;
  provider: string;
  name: string;
  title: string;
  url: string;
  resolution: Resolution;
  protocol: Protocol;
  sizeBytes: number | null;
  size: string | null;
  seeders: number | null;
  headers: Record<string, string>;
  codec: string | null;
  hdr: string | null;
  source: string | null;
  /** Audio languages named in the release info, e.g. ["Hindi", "English"], or ["Multi audio"]. */
  languages: string[];
  linkKind: LinkKind | null;
  /**
   * The web page this link was found behind, when the provider gave a landing page and the
   * server resolved it to the file. Lets a send look again if the file link has expired.
   */
  pageUrl: string | null;
  /** For a torrent: the file to download inside it (Stremio's fileIdx). null: the whole torrent. */
  fileIdx: number | null;
  /** Other providers that returned this same stream (same torrent, or same link). */
  alsoFrom: string[];
}

export const StreamQuerySchema = Type.Object({
  tmdbId: Type.String({ pattern: '^[0-9]{1,10}$' }),
  type: MediaTypeSchema,
  season: Type.Optional(Type.Integer({ minimum: 0, maximum: 500 })),
  episode: Type.Optional(Type.Integer({ minimum: 0, maximum: 5000 })),
});
export type StreamQuery = Static<typeof StreamQuerySchema>;

/** Server-sent events emitted by GET /api/streams, in order: start, provider:* …, done. */
export interface StreamEvents {
  start: { providers: { key: string; name: string }[]; timeoutMs: number };
  'provider:result': { key: string; name: string; ms: number; streams: Stream[] };
  'provider:error': { key: string; name: string; ms: number; error: string };
  'provider:timeout': { key: string; name: string; ms: number };
  /** A direct link was checked: its exact size, and whether it is really a file. */
  'stream:check': {
    id: string;
    linkKind: LinkKind | null;
    sizeBytes: number | null;
    size: string | null;
    /** Set when a web page was resolved to its file: the file link replaces the stream's URL. */
    url?: string;
    pageUrl?: string;
    /** Audio languages read from the file name the server reported, when the release info had none. */
    languages?: string[];
  };
  /** A later provider returned a stream already shown: credited to it instead of repeated. */
  'stream:also': {
    id: string;
    provider: string;
    /** The later copy names the file inside the torrent, where the first did not. */
    fileIdx?: number;
  };
  done: { total: number; durationMs: number; answered: number; failed: number; timedOut: number };
}

const RESOLUTION_RANK: Record<Resolution, number> = { '4K': 5, '1080p': 4, '720p': 3, '480p': 2, Unknown: 1, CAM: 0 };
const PROTOCOL_RANK: Record<Protocol, number> = { http: 3, hls: 2, torrent: 1, dash: 0 };

export function resolutionRank(r: Resolution): number {
  return RESOLUTION_RANK[r];
}

/** Quality order: resolution first, then the bigger file (higher bitrate). */
export function compareByQuality(a: Stream, b: Stream): number {
  return RESOLUTION_RANK[b.resolution] - RESOLUTION_RANK[a.resolution] || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0);
}

/**
 * "Best match": links found to be web pages or dead go last, then CAM. Otherwise direct HTTP >
 * HLS > torrent, then quality.
 */
export function compareByBest(a: Stream, b: Stream): number {
  const bad = Number(!isTrusted(a)) - Number(!isTrusted(b));
  const cam = Number(a.resolution === 'CAM') - Number(b.resolution === 'CAM');
  return bad || cam || PROTOCOL_RANK[b.protocol] - PROTOCOL_RANK[a.protocol] || compareByQuality(a, b);
}

/** Gopeed downloads these protocols; DASH manifests are shown but cannot be sent. */
export function isSendable(s: Stream): boolean {
  return s.protocol !== 'dash';
}

/** Links that were checked and are not a downloadable file are never picked automatically. */
export function isTrusted(s: Stream): boolean {
  return s.linkKind !== 'page' && s.linkKind !== 'unreachable';
}

export function pickBest(streams: readonly Stream[]): Stream | null {
  return [...streams].filter((s) => isSendable(s) && isTrusted(s)).sort(compareByBest)[0] ?? null;
}
