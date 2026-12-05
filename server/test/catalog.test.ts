import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeUpstream, makeApp } from './helpers.js';

const KEY = 'tmdb_v3_key_0123456789';

async function fakeTmdb() {
  const hits: Record<string, number> = {};
  const up = await fakeUpstream((f) => {
    f.addHook('onRequest', async (req, reply) => {
      const path = req.url.split('?')[0] as string;
      hits[path] = (hits[path] ?? 0) + 1;
      if (new URL(req.url, 'http://x').searchParams.get('api_key') !== KEY) {
        return reply.status(401).send({ status_message: 'Invalid API key' });
      }
    });
    f.get('/trending/movie/week', async () => ({
      page: 1,
      total_pages: 900,
      results: [
        { id: 603, title: 'The Matrix', release_date: '1999-03-30', overview: 'Neo.', poster_path: '/p.jpg', backdrop_path: null, vote_average: 8.217, vote_count: 10 },
      ],
    }));
    f.get('/search/multi', async () => ({
      page: 1,
      total_pages: 1,
      results: [
        { id: 1399, media_type: 'tv', name: 'Game of Thrones', first_air_date: '2011-04-17', vote_average: 0 },
        { id: 7, media_type: 'person', name: 'Someone' },
        { id: 603, media_type: 'movie', title: 'The Matrix', release_date: '' },
      ],
    }));
    f.get('/tv/1399', async () => ({
      id: 1399,
      name: 'Game of Thrones',
      first_air_date: '2011-04-17',
      genres: [{ name: 'Drama' }],
      episode_run_time: [60],
      status: 'Ended',
      external_ids: { imdb_id: 'tt0944947' },
      seasons: [
        { season_number: 0, name: 'Specials', episode_count: 0, air_date: null, poster_path: null },
        { season_number: 1, name: 'Season 1', episode_count: 10, air_date: '2011-04-17', poster_path: '/s1.jpg' },
      ],
    }));
    f.get('/tv/1399/season/1', async () => ({
      season_number: 1,
      name: 'Season 1',
      episodes: [{ season_number: 1, episode_number: 1, name: 'Winter Is Coming', air_date: '2011-04-17', runtime: 62, still_path: null, vote_average: 7.9 }],
    }));
    f.get('/movie/500', async (_req, reply) => reply.status(500).send({}));
  });
  return { ...up, hits };
}

test('TMDB lists, search, detail and season map to the small shapes', async (ctx) => {
  const tmdb = await fakeTmdb();
  const t = await makeApp({ TMDB_API_KEY: KEY, TMDB_API_BASE: tmdb.url });
  ctx.after(() => Promise.all([t.close(), tmdb.close()]));

  let res = await t.app.inject({ url: '/api/tmdb/lists/trending-movies' });
  assert.equal(res.statusCode, 200);
  const list = res.json();
  assert.equal(list.totalPages, 500, 'TMDB caps paging at 500');
  assert.deepEqual(list.results[0], {
    id: 603, type: 'movie', title: 'The Matrix', year: '1999', overview: 'Neo.', poster: '/p.jpg', backdrop: null, rating: 8.2,
  });
  await t.app.inject({ url: '/api/tmdb/lists/trending-movies' });
  assert.equal(tmdb.hits['/trending/movie/week'], 1, 'second call served from cache');

  res = await t.app.inject({ url: '/api/tmdb/search?q=matrix' });
  const search = res.json();
  assert.deepEqual(search.results.map((r: { type: string; id: number }) => `${r.type}:${r.id}`), ['tv:1399', 'movie:603']);
  assert.equal(search.results[1].year, null);

  res = await t.app.inject({ url: '/api/tmdb/tv/1399' });
  const detail = res.json();
  assert.equal(detail.imdbId, 'tt0944947');
  assert.equal(detail.runtime, 60);
  assert.deepEqual(detail.seasons.map((s: { number: number }) => s.number), [1], 'empty seasons dropped');

  res = await t.app.inject({ url: '/api/tmdb/tv/1399/season/1' });
  assert.equal(res.json().episodes[0].title, 'Winter Is Coming');

  res = await t.app.inject({ url: '/api/tmdb/movie/500' });
  assert.equal(res.statusCode, 502);
  assert.equal(res.json().error.code, 'UPSTREAM_ERROR');
  assert.ok(!res.body.includes(KEY), 'api key never echoed');

  res = await t.app.inject({ url: '/api/tmdb/lists/nope' });
  assert.equal(res.statusCode, 400);
});

test('TMDB without a key is a clear 503', async (ctx) => {
  const t = await makeApp({ TMDB_API_KEY: '' });
  ctx.after(() => t.close());
  const res = await t.app.inject({ url: '/api/tmdb/lists/popular-tv' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, 'TMDB_NOT_CONFIGURED');
});

const SILO_KEY = 'sa_admin_key_abcdef123456';

async function fakeSilo(opts: { pathScan: boolean }) {
  const scans: unknown[] = [];
  let itemCalls = 0;
  const up = await fakeUpstream((f) => {
    f.addHook('onRequest', async (req, reply) => {
      const ok = req.headers['x-emby-token'] === SILO_KEY || req.headers.authorization === `Bearer ${SILO_KEY}`;
      if (!ok) return reply.status(401).send({});
    });
    f.get('/Items', async (req) => {
      const q = req.query as Record<string, string>;
      if (q.ParentId === 'series-1') {
        return {
          Items: [
            { Id: 'e1', ParentIndexNumber: 1, IndexNumber: 1 },
            { Id: 'e2', ParentIndexNumber: 1, IndexNumber: 2, IndexNumberEnd: 3 },
            { Id: 'e3', ParentIndexNumber: 2, IndexNumber: 5 },
            { Id: 'e4', ParentIndexNumber: null, IndexNumber: 9 },
          ],
        };
      }
      itemCalls++;
      return {
        TotalRecordCount: 3,
        Items: [
          { Id: 'movie-1', Type: 'Movie', ProviderIds: { Tmdb: '603' } },
          { Id: 'series-1', Type: 'Series', ProviderIds: { tmdb: '1399' } },
          { Id: 'movie-2', Type: 'Movie', ProviderIds: {} },
        ],
      };
    });
    f.post('/api/v2/scan', async (req, reply) => {
      const body = req.body as { path?: string };
      if (body.path && !opts.pathScan) return reply.status(422).send({ error: 'path scans unsupported' });
      scans.push(body);
      return reply.status(202).send({ queued: true });
    });
    f.get('/api/v2/libraries', async () => ({ libraries: [{ id: 'lib-movies' }, { id: 'lib-tv' }] }));
  });
  return { ...up, scans, itemCalls: () => itemCalls };
}

test('Silo lookup, series episodes, and index caching', async (ctx) => {
  const silo = await fakeSilo({ pathScan: true });
  const t = await makeApp({ SILO_URL: silo.url, SILO_JELLYFIN_URL: silo.url, SILO_API_KEY: SILO_KEY });
  ctx.after(() => Promise.all([t.close(), silo.close()]));

  let res = await t.app.inject({
    method: 'POST',
    url: '/api/silo/lookup',
    payload: { items: [{ tmdbId: 603, type: 'movie' }, { tmdbId: 1399, type: 'tv' }, { tmdbId: 1399, type: 'movie' }] },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { configured: true, items: { 'movie:603': true, 'tv:1399': true, 'movie:1399': false } });

  res = await t.app.inject({ url: '/api/silo/series/1399' });
  assert.deepEqual(res.json(), { configured: true, inLibrary: true, seasons: { '1': [1, 2, 3], '2': [5] } });
  res = await t.app.inject({ url: '/api/silo/series/42' });
  assert.deepEqual(res.json(), { configured: true, inLibrary: false, seasons: {} });
  assert.equal(silo.itemCalls(), 1, 'index fetched once');

  res = await t.app.inject({ method: 'POST', url: '/api/silo/scan', payload: { path: '/mnt/media/movies/The Matrix (1999)' } });
  assert.deepEqual(res.json(), { ok: true, mode: 'path', detail: 'Scan queued for /mnt/media/movies/The Matrix (1999)' });
  assert.deepEqual(silo.scans, [{ path: '/mnt/media/movies/The Matrix (1999)' }]);

  await t.app.inject({ method: 'POST', url: '/api/silo/lookup', payload: { items: [{ tmdbId: 603, type: 'movie' }] } });
  assert.equal(silo.itemCalls(), 2, 'a scan invalidates the index');

  res = await t.app.inject({ method: 'POST', url: '/api/silo/scan', payload: { path: '/etc' } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'BAD_PATH');
});

test('Silo scan falls back to every library when path scans are rejected', async (ctx) => {
  const silo = await fakeSilo({ pathScan: false });
  const t = await makeApp({ SILO_URL: silo.url, SILO_API_KEY: SILO_KEY });
  ctx.after(() => Promise.all([t.close(), silo.close()]));

  const res = await t.app.inject({ method: 'POST', url: '/api/silo/scan', payload: { path: '/mnt/media/series/Severance (2022)' } });
  assert.deepEqual(res.json(), { ok: true, mode: 'library', detail: 'Scan queued for 2 libraries' });
  assert.deepEqual(silo.scans, [{ library_id: 'lib-movies' }, { library_id: 'lib-tv' }]);
});

test('Silo unconfigured answers without calling out', async (ctx) => {
  const t = await makeApp({});
  ctx.after(() => t.close());
  let res = await t.app.inject({ method: 'POST', url: '/api/silo/lookup', payload: { items: [{ tmdbId: 1, type: 'movie' }] } });
  assert.deepEqual(res.json(), { configured: false, items: {} });
  res = await t.app.inject({ method: 'POST', url: '/api/silo/scan', payload: {} });
  assert.deepEqual(res.json(), { ok: false, mode: 'none', detail: 'Silo URL is not set' });
});
