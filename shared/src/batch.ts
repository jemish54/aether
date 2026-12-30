import { Type, type Static, type TSchema } from 'typebox';
import { compareByQuality, isSendable, isTrusted, resolutionRank, type Protocol, type Resolution, type Stream } from './plugins.js';

// Null first for numbers: the response serializer turns a null into 0 when the number comes first.
const NullableNumber = (min: number, max: number) => Type.Union([Type.Null(), Type.Number({ minimum: min, maximum: max })]);
const NullableInt = (min: number, max: number) => Type.Union([Type.Null(), Type.Integer({ minimum: min, maximum: max })]);
const Nullable = <T extends TSchema>(t: T) => Type.Union([Type.Null(), t]);
const Strict = { additionalProperties: false } as const;

/** The resolutions a batch can set as a floor or a ceiling. */
export const BATCH_RESOLUTIONS = ['480p', '720p', '1080p', '4K'] as const;
export type BatchResolution = (typeof BATCH_RESOLUTIONS)[number];
const ResolutionLimit = Nullable(Type.Union([Type.Literal('480p'), Type.Literal('720p'), Type.Literal('1080p'), Type.Literal('4K')]));

export const BATCH_PROTOCOLS = ['http', 'hls', 'torrent'] as const;
const ProtocolSchema = Type.Union([Type.Literal('http'), Type.Literal('hls'), Type.Literal('torrent')]);

const Term = Type.String({ minLength: 1, maxLength: 40 });

/**
 * What a batch accepts. Every episode is chosen by these rules, and an episode with nothing that
 * fits waits and tries again rather than taking something outside them.
 */
export const BatchProfileSchema = Type.Object(
  {
    /** No stream below / above these. null: no limit. */
    minResolution: ResolutionLimit,
    maxResolution: ResolutionLimit,
    /** Within the limits: the best picture (`quality`) or the smallest file (`size`). */
    prefer: Type.Union([Type.Literal('quality'), Type.Literal('size')]),
    /** Gigabytes per episode. null: no limit. */
    minSizeGb: NullableNumber(0, 500),
    maxSizeGb: NullableNumber(0.05, 500),
    /** A stream whose size is not known: take it (false) or skip it (true) when a size limit is set. */
    skipUnknownSize: Type.Boolean(),
    protocols: Type.Array(ProtocolSchema, { minItems: 1, maxItems: 3 }),
    /** Torrents with fewer seeders than this are skipped; a torrent that does not say is kept. */
    minSeeders: Type.Integer({ minimum: 0, maximum: 10_000 }),
    /** Audio languages in order of preference, such as `Japanese`, `English`. Empty: no preference. */
    languages: Type.Array(Type.String({ minLength: 1, maxLength: 30 }), { maxItems: 12 }),
    /** Require one of `languages` in the audio: skip streams that name other languages only, and streams that name none. */
    onlyLanguages: Type.Boolean(),
    /** Words that put a stream first (a release group, a codec) and words that rule one out. */
    preferTerms: Type.Array(Term, { maxItems: 12 }),
    avoidTerms: Type.Array(Term, { maxItems: 12 }),
    /** Restrict to these providers (names, matched case-insensitively). Empty or omitted: any enabled provider. */
    providers: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 50 })),
    /** Keep to the source (provider) of the first episode that worked, so a season looks alike. */
    consistent: Type.Boolean(),
    retry: Type.Object(
      {
        /** The first wait between tries; later waits grow to six times this. */
        everyMinutes: Type.Integer({ minimum: 1, maximum: 720 }),
        /** null: keep trying until a working link is found or the batch is cancelled. */
        maxAttempts: NullableInt(1, 1000),
      },
      Strict,
    ),
  },
  Strict,
);
export type BatchProfile = Static<typeof BatchProfileSchema>;

export const DEFAULT_BATCH_PROFILE: BatchProfile = {
  minResolution: null,
  maxResolution: null,
  prefer: 'quality',
  minSizeGb: null,
  maxSizeGb: 3,
  skipUnknownSize: false,
  protocols: ['http', 'hls', 'torrent'],
  minSeeders: 3,
  languages: [],
  onlyLanguages: false,
  preferTerms: [],
  avoidTerms: [],
  consistent: true,
  retry: { everyMinutes: 5, maxAttempts: null },
};

/** A film is one big file, so the starting size limit is larger than for an episode. */
export const DEFAULT_MOVIE_PROFILE: BatchProfile = {
  ...DEFAULT_BATCH_PROFILE,
  maxSizeGb: 8,
  // One file: there is no season to keep looking alike.
  consistent: false,
};

export const BATCH_LANGUAGES = [
  'English', 'Japanese', 'Hindi', 'Tamil', 'Telugu', 'Korean', 'Spanish', 'French', 'German', 'Italian',
  'Portuguese', 'Russian', 'Chinese', 'Arabic', 'Turkish', 'Thai',
] as const;

export const BatchItemStateSchema = Type.Union([
  Type.Literal('queued'),
  Type.Literal('searching'),
  Type.Literal('waiting'),
  Type.Literal('sending'),
  Type.Literal('downloading'),
  Type.Literal('done'),
  Type.Literal('skipped'),
  Type.Literal('failed'),
]);
export type BatchItemState = Static<typeof BatchItemStateSchema>;

/** Where an episode will not move again unless the user retries it. */
export const isSettled = (s: BatchItemState): boolean => s === 'done' || s === 'skipped' || s === 'failed';

export const BatchItemSchema = Type.Object({
  season: Type.Integer(),
  episode: Type.Integer(),
  title: Type.String(),
  state: BatchItemStateSchema,
  attempts: Type.Integer(),
  /** When a waiting episode tries again. */
  nextAt: Nullable(Type.String()),
  taskId: Nullable(Type.String()),
  /** The stream that was sent. */
  chosen: Nullable(Type.Object({ name: Type.String(), resolution: Type.String(), size: Nullable(Type.String()), provider: Type.String() })),
  /** Why it waits, was skipped or failed, in plain words. */
  note: Type.String(),
  /** When only the size limit stands in the way: the smallest limit (GB) that would let something through. */
  suggestGb: NullableNumber(0.05, 500),
});
export type BatchItem = Static<typeof BatchItemSchema>;

export const BatchStatusSchema = Type.Union([Type.Literal('running'), Type.Literal('paused'), Type.Literal('done'), Type.Literal('cancelled')]);
export type BatchStatus = Static<typeof BatchStatusSchema>;

export const BatchKindSchema = Type.Union([Type.Literal('tv'), Type.Literal('movie')]);
export type BatchKind = Static<typeof BatchKindSchema>;

export const BatchSchema = Type.Object({
  id: Type.String(),
  /** A series' episodes, or a single film (one item, season 0 episode 0). */
  kind: BatchKindSchema,
  tmdbId: Type.Integer(),
  title: Type.String(),
  year: Nullable(Type.String()),
  createdAt: Type.String(),
  status: BatchStatusSchema,
  profile: BatchProfileSchema,
  items: Type.Array(BatchItemSchema),
});
export type Batch = Static<typeof BatchSchema>;

export const BatchesSchema = Type.Object({ batches: Type.Array(BatchSchema) });

export const MAX_BATCH_ITEMS = 2000;

export const NewBatchBodySchema = Type.Object(
  {
    /** `tv` unless said. A `movie` batch has exactly one item. */
    kind: Type.Optional(BatchKindSchema),
    tmdbId: Type.Integer({ minimum: 1 }),
    title: Type.String({ minLength: 1, maxLength: 500 }),
    year: Nullable(Type.String({ pattern: '^[0-9]{4}$' })),
    items: Type.Array(
      Type.Object(
        { season: Type.Integer({ minimum: 0, maximum: 500 }), episode: Type.Integer({ minimum: 0, maximum: 5000 }), title: Type.String({ maxLength: 300 }) },
        Strict,
      ),
      { minItems: 1, maxItems: MAX_BATCH_ITEMS },
    ),
    profile: BatchProfileSchema,
    /** Remember this profile as the one new batches start from. */
    saveAsDefault: Type.Optional(Type.Boolean()),
  },
  Strict,
);
export type NewBatchBody = Static<typeof NewBatchBodySchema>;

export const BatchActionSchema = Type.Union([
  Type.Literal('pause'),
  Type.Literal('resume'),
  Type.Literal('cancel'),
  /** Try every waiting or failed episode right now. */
  Type.Literal('retry'),
]);
export type BatchAction = Static<typeof BatchActionSchema>;

/** The rules new batches start from: one set for series, one for films. */
export const BatchDefaultsSchema = Type.Object({ profile: BatchProfileSchema, movie: Type.Optional(BatchProfileSchema) });

/** Raise the size limit of a batch, so what it was waiting for can go through. */
export const BatchSizeLimitBodySchema = Type.Object({ gb: Type.Number({ minimum: 0.05, maximum: 500 }) }, Strict);

/** Providers pinned for a single series (names, matched case-insensitively). Empty: any enabled provider. */
export const SeriesProvidersSchema = Type.Object(
  { providers: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 50 }) },
  Strict,
);
export type SeriesProviders = Static<typeof SeriesProvidersSchema>;

/** Deduplicates provider names case-insensitively while keeping the first casing. */
export function normalizeProviders(list?: readonly string[]): string[] {
  if (!list?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const name = raw.trim().slice(0, 120);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 50) break;
  }
  return out;
}

/** Does a stream come from one of `allowed` providers (primary or credited duplicate)? */
export function matchesProviders(s: Pick<Stream, 'provider' | 'alsoFrom'>, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true;
  const wanted = new Set(allowed.map((p) => p.trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) return true;
  return wanted.has(s.provider.toLowerCase()) || s.alsoFrom.some((n) => wanted.has(n.toLowerCase()));
}

// ─── choosing a stream ──────────────────────────────────────────────────────

const GB = 1024 ** 3;

/** Why streams were turned down, for the "nothing fits" message. */
export interface Rejections {
  broken: number;
  provider: number;
  protocol: number;
  resolution: number;
  tooBig: number;
  tooSmall: number;
  unknownSize: number;
  seeders: number;
  language: number;
  /** Turned down because they do not say which audio languages they carry. */
  unlabeled: number;
  avoided: number;
  tried: number;
}
const emptyRejections = (): Rejections => ({ broken: 0, provider: 0, protocol: 0, resolution: 0, tooBig: 0, tooSmall: 0, unknownSize: 0, seeders: 0, language: 0, unlabeled: 0, avoided: 0, tried: 0 });

export interface Ranked {
  /** Best first. */
  picks: Stream[];
  rejected: Rejections;
  /** Streams looked at. */
  considered: number;
}

const text = (s: Stream) => `${s.title} ${s.name}`.toLowerCase();
const hasTerm = (s: Stream, term: string) => text(s).includes(term.toLowerCase());
const BATCH_RANK: Record<Resolution, number> = { '4K': 4, '1080p': 3, '720p': 2, '480p': 1, Unknown: 0, CAM: -1 };
const limitRank = (r: BatchResolution) => BATCH_RANK[r];

/** Does a stream name one of `wanted` among its audio languages? */
const speaks = (s: Stream, wanted: readonly string[]): boolean =>
  s.languages.some((l) => wanted.some((w) => l.toLowerCase() === w.toLowerCase() || l.toLowerCase() === 'multi audio'));

export interface RankContext {
  /** Links already tried for this episode, by URL. */
  tried?: ReadonlySet<string>;
  /** The provider that worked for the first episode, for `consistent`. */
  anchorProvider?: string | null;
}

/**
 * Applies a profile to the streams found for one episode: drops what is outside it, then orders
 * the rest. Nothing outside the profile is ever returned, so an episode with no pick keeps
 * waiting instead of taking a 20 GB file the user ruled out.
 */
export function rankStreams(streams: readonly Stream[], profile: BatchProfile, ctx: RankContext = {}): Ranked {
  const rejected = emptyRejections();
  const min = profile.minResolution ? limitRank(profile.minResolution) : null;
  const max = profile.maxResolution ? limitRank(profile.maxResolution) : null;
  const sized = profile.minSizeGb !== null || profile.maxSizeGb !== null;
  const avoid = profile.avoidTerms.map((t) => t.trim()).filter(Boolean);
  const prefer = profile.preferTerms.map((t) => t.trim()).filter(Boolean);
  const allowedProviders = normalizeProviders(profile.providers);

  const no = (why: keyof Rejections): false => {
    rejected[why]++;
    return false;
  };
  const kept = streams.filter((s) => {
    if (ctx.tried?.has(s.url)) return no('tried');
    if (!isSendable(s) || !isTrusted(s)) return no('broken');
    if (allowedProviders.length > 0 && !matchesProviders(s, allowedProviders)) return no('provider');
    if (!(profile.protocols as readonly Protocol[]).includes(s.protocol)) return no('protocol');
    const rank = BATCH_RANK[s.resolution];
    if (s.resolution === 'CAM' || (min !== null && rank < min) || (max !== null && rank > max)) return no('resolution');
    if (avoid.some((t) => hasTerm(s, t))) return no('avoided');
    if (s.sizeBytes === null) {
      if (sized && profile.skipUnknownSize) return no('unknownSize');
    } else {
      if (profile.maxSizeGb !== null && s.sizeBytes > profile.maxSizeGb * GB) return no('tooBig');
      if (profile.minSizeGb !== null && s.sizeBytes < profile.minSizeGb * GB) return no('tooSmall');
    }
    if (s.protocol === 'torrent' && s.seeders !== null && s.seeders < profile.minSeeders) return no('seeders');
    if (profile.onlyLanguages && profile.languages.length > 0 && !speaks(s, profile.languages)) {
      // A stream that names no language (or only "Dual audio") cannot be shown to have the audio asked for.
      return no(s.languages.length === 0 || s.languages.every((l) => /audio$/i.test(l) && l.toLowerCase() !== 'multi audio') ? 'unlabeled' : 'language');
    }
    return true;
  });

  const langScore = (s: Stream) => {
    if (profile.languages.length === 0) return 0;
    const i = profile.languages.findIndex((w) => speaks(s, [w]));
    return i === -1 ? profile.languages.length : i;
  };
  const termScore = (s: Stream) => prefer.filter((t) => hasTerm(s, t)).length;
  const sameSource = (s: Stream) => (profile.consistent && ctx.anchorProvider ? Number(s.provider !== ctx.anchorProvider) : 0);
  const protocolRank = (s: Stream) => (s.protocol === 'http' ? 0 : s.protocol === 'hls' ? 1 : 2);

  const picks = [...kept].sort((a, b) => {
    const lead = langScore(a) - langScore(b) || termScore(b) - termScore(a) || sameSource(a) - sameSource(b);
    if (lead) return lead;
    if (profile.prefer === 'size') {
      // Smallest file first; a file of unknown size comes after the ones that say.
      return (a.sizeBytes ?? Infinity) - (b.sizeBytes ?? Infinity) || resolutionRank(b.resolution) - resolutionRank(a.resolution) || protocolRank(a) - protocolRank(b);
    }
    return compareByQuality(a, b) || protocolRank(a) - protocolRank(b);
  });
  return { picks, rejected, considered: streams.length };
}

/** "Nothing fits: 6 over 3 GB, 2 broken links" for a waiting episode. */
export function explainRejections(r: Ranked, profile: BatchProfile): string {
  if (r.considered === 0) return 'No provider found a stream yet';
  const parts: string[] = [];
  const add = (n: number, text: string) => n > 0 && parts.push(`${n} ${text}`);
  add(r.rejected.broken, r.rejected.broken === 1 ? 'broken link' : 'broken links');
  add(r.rejected.provider, 'from other providers');
  add(r.rejected.tooBig, `over ${profile.maxSizeGb} GB`);
  add(r.rejected.tooSmall, `under ${profile.minSizeGb} GB`);
  add(r.rejected.resolution, 'outside the quality range');
  add(r.rejected.protocol, 'of a source type you turned off');
  add(r.rejected.seeders, 'with too few seeders');
  add(r.rejected.language, 'in other languages');
  add(r.rejected.unlabeled, 'that do not name their audio language');
  add(r.rejected.unknownSize, 'of unknown size');
  add(r.rejected.avoided, 'with a word you avoid');
  add(r.rejected.tried, 'already tried');
  return `${r.considered} found, none usable${parts.length ? `: ${parts.join(', ')}` : ''}`;
}

/**
 * When nothing passes only because of the size limit: the smallest limit, in GB (rounded up to a
 * tenth), that would let a stream through. null when size is not what is in the way.
 */
export function suggestSizeGb(streams: readonly Stream[], profile: BatchProfile, ctx: RankContext = {}): number | null {
  if (profile.maxSizeGb === null) return null;
  const wider = rankStreams(streams, { ...profile, maxSizeGb: null }, ctx).picks;
  const over = wider.flatMap((s) => (s.sizeBytes !== null && s.sizeBytes > (profile.maxSizeGb as number) * GB ? [s.sizeBytes] : []));
  if (over.length === 0) return null;
  return Math.ceil((Math.min(...over) / GB) * 10) / 10;
}

/** Waits between tries: the base, then 2x, 4x, up to 6x. */
export function retryDelayMs(attempts: number, everyMinutes: number): number {
  const factor = Math.min(6, 2 ** Math.max(0, attempts - 1));
  return Math.round(everyMinutes * factor * 60_000);
}
