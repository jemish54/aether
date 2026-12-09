import { Type, type Static, type TSchema } from 'typebox';
import { ListNameSchema, TitleListSchema } from './catalog.js';
import { MediaTypeSchema } from './plugins.js';

const Nullable = <T extends TSchema>(t: T) => Type.Union([t, Type.Null()]);
const Strict = { additionalProperties: false } as const;

/** What a hand-made list keeps of a title: enough to draw its poster card without asking TMDB. */
export const CustomItemSchema = Type.Object(
  {
    id: Type.Integer({ minimum: 1 }),
    type: MediaTypeSchema,
    title: Type.String({ maxLength: 300 }),
    year: Nullable(Type.String({ maxLength: 4 })),
    poster: Nullable(Type.String({ maxLength: 200 })),
    rating: Nullable(Type.Number()),
  },
  Strict,
);
export type CustomItem = Static<typeof CustomItemSchema>;

export const DiscoverSortSchema = Type.Union([Type.Literal('popular'), Type.Literal('top-rated'), Type.Literal('newest')]);
export type DiscoverSort = Static<typeof DiscoverSortSchema>;

/** A studio, keyword or person picked by name; the name is kept so the editor can show it. */
export const TagSchema = Type.Object({ id: Type.Integer({ minimum: 1 }), name: Type.String({ maxLength: 120 }) }, Strict);
export type Tag = Static<typeof TagSchema>;

export const MAX_TAGS = 3;
export const MAX_PROVIDERS = 5;
const Tags = Type.Array(TagSchema, { maxItems: MAX_TAGS });
const Year = Nullable(Type.Integer({ minimum: 1888, maximum: 2100 }));

/** An ISO 3166-1 country code such as `IN`. */
export const CountrySchema = Type.String({ pattern: '^[A-Z]{2}$' });

/** How a streaming service offers a title. */
export const MONETIZATION = ['flatrate', 'free', 'ads', 'rent', 'buy'] as const;
export const MonetizationSchema = Type.Union([
  Type.Literal('flatrate'),
  Type.Literal('free'),
  Type.Literal('ads'),
  Type.Literal('rent'),
  Type.Literal('buy'),
]);
export type Monetization = Static<typeof MonetizationSchema>;

/** Titles you can watch in one country, optionally only on some services and only in some ways. */
export const AvailabilitySchema = Type.Object(
  {
    country: CountrySchema,
    /** Any one of these services; none means any service at all. */
    providers: Type.Array(TagSchema, { maxItems: MAX_PROVIDERS }),
    /** Any one of these ways to watch; none means any way. */
    kinds: Type.Array(MonetizationSchema, { maxItems: MONETIZATION.length }),
  },
  Strict,
);
export type Availability = Static<typeof AvailabilitySchema>;

/** Where a series is in its run. */
export const SeriesStatusSchema = Type.Union([Type.Literal('returning'), Type.Literal('ended'), Type.Literal('canceled')]);
export type SeriesStatus = Static<typeof SeriesStatusSchema>;

// Null first, for the same serializer reason as `minRating`.
const Minutes = Type.Union([Type.Null(), Type.Integer({ minimum: 1, maximum: 600 })]);

export const DiscoverFilterSchema = Type.Object(
  {
    type: MediaTypeSchema,
    /** TMDB genre ids; a title must match all of them. */
    genres: Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 3 }),
    sort: DiscoverSortSchema,
    /** Release (movies) or first-air (series) years, both ends inclusive. */
    yearFrom: Year,
    yearTo: Year,
    // Null first: the response serializer turns a null into 0 when the number comes first.
    minRating: Type.Union([Type.Null(), Type.Number({ minimum: 0, maximum: 10 })]),
    /** Original language, an ISO 639-1 code such as `ja`. */
    language: Nullable(Type.String({ pattern: '^[a-z]{2}$' })),
    /** Any one of these studios. */
    companies: Tags,
    /** Any one of these keywords. */
    keywords: Tags,
    /** Movies only: all of these people (cast or crew). */
    people: Tags,
    // Everything below arrived later, so layouts saved before it have none of it.
    /** Made in this country. */
    originCountry: Type.Optional(Nullable(CountrySchema)),
    /** Streamable (or rentable) in a country, optionally on certain services. */
    availableIn: Type.Optional(Nullable(AvailabilitySchema)),
    /** Movies only: released in cinemas in this country. */
    releasedIn: Type.Optional(Nullable(CountrySchema)),
    /** A movie's length, or a series' episode length, in minutes. */
    runtimeMin: Type.Optional(Minutes),
    runtimeMax: Type.Optional(Minutes),
    /** Titles with any of these genres are left out. */
    excludeGenres: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 3 })),
    /** Series only. */
    status: Type.Optional(Nullable(SeriesStatusSchema)),
  },
  Strict,
);
export type DiscoverFilter = Static<typeof DiscoverFilterSchema>;

/** A filter that matches everything of one type, most popular first. */
export const emptyFilter = (type: DiscoverFilter['type'] = 'movie'): DiscoverFilter => ({
  type,
  genres: [],
  sort: 'popular',
  yearFrom: null,
  yearTo: null,
  minRating: null,
  language: null,
  companies: [],
  keywords: [],
  people: [],
});

export const MAX_CUSTOM_ITEMS = 200;
export const MAX_RAILS = 40;

/** Where a row's titles come from. */
export const RailSourceSchema = Type.Union([
  /** One of Aether's four TMDB rows. */
  Type.Object({ kind: Type.Literal('builtin'), list: ListNameSchema }, Strict),
  /** A saved TMDB discover query: a genre, a year, a rating floor. */
  Type.Object({ kind: Type.Literal('discover'), ...DiscoverFilterSchema.properties }, Strict),
  /** A saved TMDB title search, such as "star wars". */
  Type.Object({ kind: Type.Literal('search'), query: Type.String({ minLength: 1, maxLength: 100 }) }, Strict),
  /** A public list on themoviedb.org. */
  Type.Object({ kind: Type.Literal('tmdb-list'), listId: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }) }, Strict),
  /** A list the user fills by hand. */
  Type.Object({ kind: Type.Literal('custom'), items: Type.Array(CustomItemSchema, { maxItems: MAX_CUSTOM_ITEMS }) }, Strict),
]);
export type RailSource = Static<typeof RailSourceSchema>;

export const HomeRailSchema = Type.Object(
  {
    id: Type.String({ pattern: '^[a-z0-9-]{1,40}$' }),
    title: Type.String({ minLength: 1, maxLength: 80 }),
    hidden: Type.Boolean(),
    source: RailSourceSchema,
  },
  Strict,
);
export type HomeRail = Static<typeof HomeRailSchema>;

export const HomeLayoutSchema = Type.Object({ rails: Type.Array(HomeRailSchema, { maxItems: MAX_RAILS }) }, Strict);
export type HomeLayout = Static<typeof HomeLayoutSchema>;

export const DEFAULT_HOME_RAILS: readonly HomeRail[] = [
  { id: 'trending-movies', title: 'Trending Movies', hidden: false, source: { kind: 'builtin', list: 'trending-movies' } },
  { id: 'trending-tv', title: 'Trending Series', hidden: false, source: { kind: 'builtin', list: 'trending-tv' } },
  { id: 'popular-movies', title: 'Popular Movies', hidden: false, source: { kind: 'builtin', list: 'popular-movies' } },
  { id: 'popular-tv', title: 'Popular Series', hidden: false, source: { kind: 'builtin', list: 'popular-tv' } },
];

export const NewListBodySchema = Type.Object({ title: Type.String({ minLength: 1, maxLength: 80 }) }, Strict);

export const ListItemBodySchema = Type.Object({ type: MediaTypeSchema, tmdbId: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }) }, Strict);

/** A public TMDB list: its name plus its titles. */
export const UserListSchema = Type.Object({ name: Type.String(), ...TitleListSchema.properties });
export type UserList = Static<typeof UserListSchema>;

export const FindKindSchema = Type.Union([Type.Literal('company'), Type.Literal('keyword'), Type.Literal('person')]);
export type FindKind = Static<typeof FindKindSchema>;
export const FindResultsSchema = Type.Object({
  results: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String(), hint: Type.Union([Type.String(), Type.Null()]) })),
});
export type FindResults = Static<typeof FindResultsSchema>;

export const ProviderSchema = Type.Object({ id: Type.Integer(), name: Type.String(), logo: Type.Union([Type.Null(), Type.String()]) });
export const ProvidersSchema = Type.Object({ providers: Type.Array(ProviderSchema) });
export type Provider = Static<typeof ProviderSchema>;

export const GenreSchema = Type.Object({ id: Type.Integer(), name: Type.String() });
export const GenresSchema = Type.Object({ genres: Type.Array(GenreSchema) });
export type Genre = Static<typeof GenreSchema>;

/** Reads a TMDB list id from a bare number or a themoviedb.org list URL; null when it is neither. */
export function parseTmdbListId(input: string): number | null {
  const text = input.trim();
  const m = /^(\d{1,10})$/.exec(text) ?? /themoviedb\.org\/list\/(\d{1,10})(?:[-/?#]|$)/i.exec(text);
  const id = m ? Number(m[1]) : NaN;
  return Number.isInteger(id) && id >= 1 && id <= 2_147_483_647 ? id : null;
}
