import { Type, type Static, type TSchema } from 'typebox';
import { MediaTypeSchema, type MediaType } from './plugins.js';

const Nullable = <T extends TSchema>(t: T) => Type.Union([t, Type.Null()]);

export const TitleSummarySchema = Type.Object({
  id: Type.Integer(),
  type: MediaTypeSchema,
  title: Type.String(),
  year: Nullable(Type.String()),
  overview: Type.String(),
  /** TMDB image paths; the UI picks the size. */
  poster: Nullable(Type.String()),
  backdrop: Nullable(Type.String()),
  rating: Nullable(Type.Number()),
});
export type TitleSummary = Static<typeof TitleSummarySchema>;

export const TitleListSchema = Type.Object({
  page: Type.Integer(),
  totalPages: Type.Integer(),
  results: Type.Array(TitleSummarySchema),
});
export type TitleList = Static<typeof TitleListSchema>;

export const SeasonSummarySchema = Type.Object({
  number: Type.Integer(),
  name: Type.String(),
  episodeCount: Type.Integer(),
  airDate: Nullable(Type.String()),
  poster: Nullable(Type.String()),
});
export type SeasonSummary = Static<typeof SeasonSummarySchema>;

export const CastSchema = Type.Object({
  id: Type.Integer(),
  name: Type.String(),
  character: Type.String(),
  photo: Nullable(Type.String()),
});
export type Cast = Static<typeof CastSchema>;

/** A key crew member: a director, writer or creator. */
export const CrewSchema = Type.Object({ id: Type.Integer(), name: Type.String(), job: Type.String() });
export type Crew = Static<typeof CrewSchema>;

export const EpisodeRefSchema = Type.Object({
  season: Type.Integer(),
  number: Type.Integer(),
  name: Type.String(),
  airDate: Nullable(Type.String()),
});
export type EpisodeRef = Static<typeof EpisodeRefSchema>;

export const TitleDetailSchema = Type.Object({
  ...TitleSummarySchema.properties,
  tagline: Type.String(),
  genres: Type.Array(Type.String()),
  runtime: Nullable(Type.Integer()),
  status: Type.String(),
  imdbId: Nullable(Type.String()),
  seasons: Type.Array(SeasonSummarySchema),
  originalTitle: Type.String(),
  /** ISO 639-1, e.g. `ja`. */
  originalLanguage: Nullable(Type.String()),
  /** Spoken languages, by English name. */
  languages: Type.Array(Type.String()),
  /** Production countries, by name. */
  countries: Type.Array(Type.String()),
  /** An age rating such as `PG-13` or `TV-MA`, preferring the US one. */
  certification: Nullable(Type.String()),
  voteCount: Type.Integer(),
  homepage: Nullable(Type.String()),
  /** Full release (movies) or first-air (series) date. */
  releaseDate: Nullable(Type.String()),
  /** Production companies and, for series, networks. */
  studios: Type.Array(Type.String()),
  networks: Type.Array(Type.String()),
  /** Directors for movies; creators for series. */
  makers: Type.Array(CrewSchema),
  writers: Type.Array(CrewSchema),
  cast: Type.Array(CastSchema),
  keywords: Type.Array(Type.String()),
  /** A YouTube trailer key, when TMDB lists one. */
  trailer: Nullable(Type.Object({ key: Type.String(), name: Type.String() })),
  recommendations: Type.Array(TitleSummarySchema),
  /** Animation from Japan: the badge that turns on anime-aware features. */
  anime: Type.Boolean(),
  /** Movies. Null when TMDB has no figure. */
  budget: Nullable(Type.Integer()),
  revenue: Nullable(Type.Integer()),
  collection: Nullable(Type.String()),
  /** Series. */
  seasonCount: Nullable(Type.Integer()),
  episodeCount: Nullable(Type.Integer()),
  lastAirDate: Nullable(Type.String()),
  nextEpisode: Nullable(EpisodeRefSchema),
  seriesType: Nullable(Type.String()),
  inProduction: Nullable(Type.Boolean()),
});
export type TitleDetail = Static<typeof TitleDetailSchema>;

export const EpisodeSchema = Type.Object({
  season: Type.Integer(),
  number: Type.Integer(),
  title: Type.String(),
  overview: Type.String(),
  airDate: Nullable(Type.String()),
  runtime: Nullable(Type.Integer()),
  still: Nullable(Type.String()),
  rating: Nullable(Type.Number()),
});
export type Episode = Static<typeof EpisodeSchema>;

export const SeasonDetailSchema = Type.Object({
  number: Type.Integer(),
  name: Type.String(),
  overview: Type.String(),
  episodes: Type.Array(EpisodeSchema),
});
export type SeasonDetail = Static<typeof SeasonDetailSchema>;

export const ListNameSchema = Type.Union([
  Type.Literal('trending-movies'),
  Type.Literal('trending-tv'),
  Type.Literal('popular-movies'),
  Type.Literal('popular-tv'),
  Type.Literal('top-rated-movies'),
  Type.Literal('top-rated-tv'),
  Type.Literal('now-playing'),
  Type.Literal('upcoming'),
  Type.Literal('airing-today'),
  Type.Literal('on-the-air'),
]);
export type ListName = Static<typeof ListNameSchema>;

export const SiloLookupBodySchema = Type.Object({
  items: Type.Array(Type.Object({ tmdbId: Type.Integer({ minimum: 1 }), type: MediaTypeSchema }), { maxItems: 200 }),
});

export const SiloLookupSchema = Type.Object({
  configured: Type.Boolean(),
  /** `movie:603`, `tv:1399` → in the library. */
  items: Type.Record(Type.String(), Type.Boolean()),
});
export type SiloLookup = Static<typeof SiloLookupSchema>;

export const SiloSeriesSchema = Type.Object({
  configured: Type.Boolean(),
  inLibrary: Type.Boolean(),
  /** Season number → episode numbers present in Silo. */
  seasons: Type.Record(Type.String(), Type.Array(Type.Integer())),
});
export type SiloSeries = Static<typeof SiloSeriesSchema>;

export const ScanResultSchema = Type.Object({
  ok: Type.Boolean(),
  mode: Type.Union([Type.Literal('path'), Type.Literal('library'), Type.Literal('none')]),
  detail: Type.String(),
});
export type ScanResult = Static<typeof ScanResultSchema>;

export const libraryKey = (type: MediaType, tmdbId: number | string): string => `${type}:${tmdbId}`;

/** TMDB image URL for a path and width (`w92`, `w342`, `w780`, `w1280`, `original`). */
export function tmdbImage(path: string | null, size: string): string | null {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}
