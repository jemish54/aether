import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  CountrySchema,
  DiscoverSortSchema,
  EpisodeSchema,
  FindKindSchema,
  FindResultsSchema,
  GenresSchema,
  ListNameSchema,
  MediaTypeSchema,
  type Monetization,
  ProvidersSchema,
  ScanResultSchema,
  SeasonDetailSchema,
  SeriesStatusSchema,
  SiloLookupBodySchema,
  SiloLookupSchema,
  SiloSeriesSchema,
  TitleDetailSchema,
  TitleListSchema,
  UserListSchema,
} from '@aether/shared';
import type { AppContext } from '../context.js';
import { HttpError } from '../lib/http.js';
import { isUnderMediaRoot } from '../services/naming.js';

const Id = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });
const Page = Type.Optional(Type.Integer({ minimum: 1, maximum: 500, default: 1 }));

/** Browser-side caching for TMDB data: short, since the server cache does the heavy lifting. */
const CACHE = 'private, max-age=300';

/** One to three comma-separated TMDB ids. */
const IDS = '^\\d{1,9}(,\\d{1,9}){0,2}$';
/** Up to five, for streaming services. */
const IDS5 = '^\\d{1,9}(,\\d{1,9}){0,4}$';
const ids = (list?: string): number[] => (list ? list.split(',').map(Number) : []);

export const catalogRoutes: FastifyPluginAsyncTypebox<{ ctx: AppContext }> = async (app, { ctx }) => {
  app.get(
    '/tmdb/lists/:list',
    {
      schema: {
        params: Type.Object({ list: ListNameSchema }),
        querystring: Type.Object({ page: Page }),
        response: { 200: TitleListSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.list(req.params.list, req.query.page);
    },
  );

  app.get(
    '/tmdb/discover',
    {
      schema: {
        querystring: Type.Object({
          type: MediaTypeSchema,
          // Up to three comma-separated genre ids.
          genres: Type.Optional(Type.String({ pattern: IDS })),
          sort: Type.Optional(DiscoverSortSchema),
          yearFrom: Type.Optional(Type.Integer({ minimum: 1888, maximum: 2100 })),
          yearTo: Type.Optional(Type.Integer({ minimum: 1888, maximum: 2100 })),
          minRating: Type.Optional(Type.Number({ minimum: 0, maximum: 10 })),
          language: Type.Optional(Type.String({ pattern: '^[a-z]{2}$' })),
          companies: Type.Optional(Type.String({ pattern: IDS })),
          keywords: Type.Optional(Type.String({ pattern: IDS })),
          people: Type.Optional(Type.String({ pattern: IDS })),
          excludeGenres: Type.Optional(Type.String({ pattern: IDS })),
          originCountry: Type.Optional(CountrySchema),
          // Streamable in this country, on any of `providers` (ids), in any of `kinds`.
          availableIn: Type.Optional(CountrySchema),
          providers: Type.Optional(Type.String({ pattern: IDS5 })),
          kinds: Type.Optional(Type.String({ pattern: '^(flatrate|free|ads|rent|buy)(,(flatrate|free|ads|rent|buy)){0,4}$' })),
          releasedIn: Type.Optional(CountrySchema),
          runtimeMin: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
          runtimeMax: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
          status: Type.Optional(SeriesStatusSchema),
          page: Page,
        }),
        response: { 200: TitleListSchema },
      },
    },
    async (req, reply) => {
      const q = req.query;
      reply.header('cache-control', CACHE);
      return ctx.tmdb.discover(
        {
          type: q.type,
          genres: ids(q.genres),
          sort: q.sort ?? 'popular',
          yearFrom: q.yearFrom ?? null,
          yearTo: q.yearTo ?? null,
          minRating: q.minRating ?? null,
          language: q.language ?? null,
          // Only ids matter for fetching; names are for the editor.
          companies: ids(q.companies).map((id) => ({ id, name: '' })),
          keywords: ids(q.keywords).map((id) => ({ id, name: '' })),
          people: ids(q.people).map((id) => ({ id, name: '' })),
          excludeGenres: ids(q.excludeGenres),
          originCountry: q.originCountry ?? null,
          availableIn: q.availableIn
            ? { country: q.availableIn, providers: ids(q.providers).map((id) => ({ id, name: '' })), kinds: (q.kinds?.split(',') ?? []) as Monetization[] }
            : null,
          releasedIn: q.releasedIn ?? null,
          runtimeMin: q.runtimeMin ?? null,
          runtimeMax: q.runtimeMax ?? null,
          status: q.status ?? null,
        },
        q.page,
      );
    },
  );

  app.get(
    '/tmdb/find/:kind',
    {
      schema: {
        params: Type.Object({ kind: FindKindSchema }),
        querystring: Type.Object({ q: Type.String({ minLength: 2, maxLength: 80 }) }),
        response: { 200: FindResultsSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return { results: await ctx.tmdb.find(req.params.kind, req.query.q.trim()) };
    },
  );

  app.get(
    '/tmdb/user-lists/:id',
    { schema: { params: Type.Object({ id: Id }), response: { 200: UserListSchema } } },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.userList(req.params.id);
    },
  );

  app.get(
    '/tmdb/tv/:id/episodes',
    { schema: { params: Type.Object({ id: Id }), response: { 200: Type.Object({ episodes: Type.Array(EpisodeSchema) }) } } },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return { episodes: await ctx.tmdb.allEpisodes(req.params.id) };
    },
  );

  app.get(
    '/tmdb/providers/:type',
    {
      schema: {
        params: Type.Object({ type: MediaTypeSchema }),
        querystring: Type.Object({ region: CountrySchema }),
        response: { 200: ProvidersSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', 'private, max-age=3600');
      return { providers: await ctx.tmdb.providers(req.params.type, req.query.region) };
    },
  );

  app.get(
    '/tmdb/genres/:type',
    { schema: { params: Type.Object({ type: MediaTypeSchema }), response: { 200: GenresSchema } } },
    async (req, reply) => {
      reply.header('cache-control', 'private, max-age=3600');
      return { genres: await ctx.tmdb.genres(req.params.type) };
    },
  );

  app.get(
    '/tmdb/search',
    {
      schema: {
        querystring: Type.Object({ q: Type.String({ minLength: 1, maxLength: 200 }), page: Page }),
        response: { 200: TitleListSchema },
      },
    },
    async (req) => ctx.tmdb.search(req.query.q.trim(), req.query.page),
  );

  app.get(
    '/tmdb/:type/:id',
    {
      schema: {
        params: Type.Object({ type: MediaTypeSchema, id: Id }),
        response: { 200: TitleDetailSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.detail(req.params.type, req.params.id);
    },
  );

  app.get(
    '/tmdb/tv/:id/season/:season',
    {
      schema: {
        params: Type.Object({ id: Id, season: Type.Integer({ minimum: 0, maximum: 500 }) }),
        response: { 200: SeasonDetailSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', CACHE);
      return ctx.tmdb.season(req.params.id, req.params.season);
    },
  );

  app.post(
    '/silo/lookup',
    { schema: { body: SiloLookupBodySchema, response: { 200: SiloLookupSchema } } },
    async (req) => ctx.silo.lookup(req.body.items),
  );

  app.get(
    '/silo/series/:tmdbId',
    { schema: { params: Type.Object({ tmdbId: Id }), response: { 200: SiloSeriesSchema } } },
    async (req) => ctx.silo.series(req.params.tmdbId),
  );

  app.post(
    '/silo/scan',
    {
      schema: {
        body: Type.Optional(Type.Object({ path: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })) })),
        response: { 200: ScanResultSchema },
      },
    },
    async (req) => {
      const path = req.body?.path;
      // Only folders Aether itself writes to: never an arbitrary path on the Silo host.
      if (path && !isUnderMediaRoot(path, ctx.config.settings)) {
        throw new HttpError(400, 'BAD_PATH', 'Path must be inside the movies or series root');
      }
      return ctx.silo.scan(path);
    },
  );
};
