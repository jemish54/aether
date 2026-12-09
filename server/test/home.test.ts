import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { COUNTRIES, DEFAULT_HOME_RAILS, HomeRailSchema, LANGUAGES, PRESET_CATEGORIES, ROW_PRESETS, emptyFilter, parseTmdbListId } from '@aether/shared';
import Value from 'typebox/value';
import { fakeUpstream, makeApp } from './helpers.js';

const KEY = 'tmdb_v3_key_0123456789';

async function fakeTmdb() {
  const queries: Record<string, Record<string, string>> = {};
  const up = await fakeUpstream((f) => {
    f.addHook('onRequest', async (req) => {
      const u = new URL(req.url, 'http://x');
      queries[u.pathname] = Object.fromEntries(u.searchParams);
    });
    f.get('/discover/movie', async () => ({
      page: 1,
      total_pages: 3,
      results: [{ id: 27205, title: 'Inception', release_date: '2010-07-15', vote_average: 8.4, vote_count: 30000, poster_path: '/i.jpg' }],
    }));
    f.get('/discover/tv', async () => ({ page: 1, total_pages: 1, results: [] }));
    f.get('/watch/providers/movie', async () => ({
      results: [
        { provider_id: 119, provider_name: 'Prime Video', logo_path: '/p.jpg', display_priorities: { IN: 2, US: 1 } },
        { provider_id: 8, provider_name: 'Netflix', logo_path: '/n.jpg', display_priorities: { IN: 1 } },
        { provider_id: 99, provider_name: 'Obscure', logo_path: null },
      ],
    }));
    f.get('/genre/movie/list', async () => ({ genres: [{ id: 28, name: 'Action' }, { id: 878, name: 'Science Fiction' }] }));
    f.get('/search/company', async () => ({ results: [{ id: 420, name: 'Marvel Studios' }] }));
    f.get('/search/person', async () => ({ results: [{ id: 6193, name: 'Leonardo DiCaprio', known_for_department: 'Acting' }] }));
    f.get('/movie/top_rated', async () => ({ page: 1, total_pages: 1, results: [{ id: 278, title: 'The Shawshank Redemption', release_date: '1994-09-23' }] }));
    f.get('/tv/on_the_air', async () => ({ page: 1, total_pages: 1, results: [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20' }] }));
    f.get('/list/8500', async () => ({
      name: 'Mind benders',
      items: [
        { id: 603, media_type: 'movie', title: 'The Matrix', release_date: '1999-03-30', poster_path: '/m.jpg', vote_average: 8.2, vote_count: 9 },
        { id: 1396, media_type: 'tv', name: 'Breaking Bad', first_air_date: '2008-01-20' },
        { id: 9, media_type: 'person', name: 'Someone' },
      ],
    }));
    f.get('/list/404', async (_req, reply) => reply.status(404).send({ status_message: 'nope' }));
    f.get('/movie/603', async () => ({ id: 603, title: 'The Matrix', release_date: '1999-03-30', overview: 'Neo.', poster_path: '/m.jpg', vote_average: 8.2, vote_count: 9 }));
    f.get('/tv/1399', async () => ({ id: 1399, name: 'Game of Thrones', first_air_date: '2011-04-17', poster_path: '/g.jpg', seasons: [] }));
  });
  return { ...up, queries };
}

test('a fresh install shows the four default rows', async (ctx) => {
  const t = await makeApp();
  ctx.after(() => t.close());
  const res = await t.app.inject({ url: '/api/home' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().rails, DEFAULT_HOME_RAILS);
});

test('the layout round-trips, persists across a restart, and resets', async (ctx) => {
  const t = await makeApp();
  const rails = [
    { id: 'mine', title: 'Weekend', hidden: false, source: { kind: 'custom', items: [] } },
    { id: 'scifi', title: 'Sci-fi', hidden: true, source: { kind: 'discover', ...emptyFilter('movie'), genres: [878], sort: 'top-rated', minRating: 7, companies: [{ id: 420, name: 'Marvel Studios' }] } },
    { id: 'ghibli', title: 'Ghibli', hidden: false, source: { kind: 'search', query: 'ghibli' } },
    { id: 'theirs', title: 'Mind benders', hidden: false, source: { kind: 'tmdb-list', listId: 8500 } },
    { id: 'trending-tv', title: 'Series', hidden: false, source: { kind: 'builtin', list: 'trending-tv' } },
  ];
  let res = await t.app.inject({ method: 'PUT', url: '/api/home', payload: { rails } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().rails, rails);
  await t.app.close();

  const again = await makeApp({}, t.dataDir);
  ctx.after(async () => {
    await again.close();
    await t.close();
  });
  res = await again.app.inject({ url: '/api/home' });
  assert.deepEqual(res.json().rails, rails, 'rows survive a restart');

  res = await again.app.inject({ method: 'DELETE', url: '/api/home' });
  assert.deepEqual(res.json().rails, DEFAULT_HOME_RAILS);
});

test('an unset rating floor stays null instead of turning into 0', async (ctx) => {
  const t = await makeApp();
  ctx.after(() => t.close());
  const rails = [{ id: 'a', title: 'A', hidden: false, source: { kind: 'discover', ...emptyFilter('movie') } }];
  const res = await t.app.inject({ method: 'PUT', url: '/api/home', payload: { rails } });
  assert.deepEqual(res.json().rails, rails);
  assert.equal((await t.app.inject({ url: '/api/home' })).json().rails[0].source.minRating, null);
});

test('invalid layouts are rejected', async (ctx) => {
  const t = await makeApp();
  ctx.after(() => t.close());
  const row = (id: string, source: unknown) => ({ id, title: 'x', hidden: false, source });
  const put = (rails: unknown[]) => t.app.inject({ method: 'PUT', url: '/api/home', payload: { rails } });

  const custom = { kind: 'custom', items: [] };
  assert.equal((await put([row('a', custom), row('a', custom)])).statusCode, 400, 'duplicate ids');
  assert.equal((await put([row('Bad Id', custom)])).statusCode, 400, 'id pattern');
  assert.equal((await put([row('a', { kind: 'tmdb-list', listId: 0 })])).statusCode, 400, 'list id range');
  assert.equal((await put([row('a', { kind: 'discover', ...emptyFilter('movie'), genres: [1, 2, 3, 4] })])).statusCode, 400, 'at most 3 genres');
  assert.equal((await put([row('a', { kind: 'discover', ...emptyFilter('movie'), language: 'Japanese' })])).statusCode, 400, 'language is a 2-letter code');
  assert.equal((await put([row('a', { kind: 'search', query: '' })])).statusCode, 400, 'empty search');
  assert.equal((await put([row('a', { kind: 'script', code: 'x' })])).statusCode, 400, 'unknown source kind');
  assert.equal((await put([{ ...row('a', custom), title: '' }])).statusCode, 400, 'empty title');
});

test('a hand-made list keeps a TMDB snapshot, ignores repeats, and removes titles', async (ctx) => {
  const tmdb = await fakeTmdb();
  const t = await makeApp({ TMDB_API_KEY: KEY, TMDB_API_BASE: tmdb.url });
  ctx.after(() => Promise.all([t.close(), tmdb.close()]));

  let res = await t.app.inject({ method: 'POST', url: '/api/home/lists', payload: { title: ' Friday night ' } });
  const { id, layout } = res.json();
  assert.match(id, /^list-[0-9a-f]{8}$/);
  assert.equal(layout.rails.at(-1).title, 'Friday night');

  const add = (type: string, tmdbId: number) =>
    t.app.inject({ method: 'POST', url: `/api/home/lists/${id}/items`, payload: { type, tmdbId } });
  await add('movie', 603);
  res = await add('movie', 603);
  await add('tv', 1399);
  const items = res.json().rails.find((r: { id: string }) => r.id === id).source.items;
  assert.deepEqual(items, [
    { id: 603, type: 'movie', title: 'The Matrix', year: '1999', poster: '/m.jpg', rating: 8.2 },
  ], 'a repeat adds nothing');

  res = await t.app.inject({ url: '/api/home' });
  const stored = res.json().rails.find((r: { id: string }) => r.id === id).source.items;
  assert.deepEqual(stored.map((i: { type: string; id: number }) => `${i.type}:${i.id}`), ['movie:603', 'tv:1399']);

  res = await t.app.inject({ method: 'DELETE', url: `/api/home/lists/${id}/items/movie/603` });
  assert.deepEqual(res.json().rails.find((r: { id: string }) => r.id === id).source.items.map((i: { id: number }) => i.id), [1399]);

  // Titles can only go into a hand-made list.
  res = await t.app.inject({ method: 'POST', url: '/api/home/lists/trending-tv/items', payload: { type: 'movie', tmdbId: 603 } });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, 'LIST_NOT_FOUND');
});

test('discover passes region, availability, length and exclusion filters to TMDB', async (ctx) => {
  const tmdb = await fakeTmdb();
  const t = await makeApp({ TMDB_API_KEY: KEY, TMDB_API_BASE: tmdb.url });
  ctx.after(() => Promise.all([t.close(), tmdb.close()]));
  const q = () => tmdb.queries['/discover/movie']!;

  let res = await t.app.inject({ url: '/api/tmdb/discover?type=movie&originCountry=IN&excludeGenres=27,53&runtimeMin=90&runtimeMax=150' });
  assert.equal(res.statusCode, 200);
  assert.equal(q().with_origin_country, 'IN');
  assert.equal(q().without_genres, '27,53');
  assert.equal(q()['with_runtime.gte'], '90');
  assert.equal(q()['with_runtime.lte'], '150');
  assert.equal(q().watch_region, undefined, 'no availability unless asked');
  assert.equal(q().region, undefined);

  await t.app.inject({ url: '/api/tmdb/discover?type=movie&availableIn=IN&providers=8,119&kinds=flatrate,free' });
  assert.equal(q().watch_region, 'IN');
  assert.equal(q().with_watch_providers, '8|119', 'any of the services');
  assert.equal(q().with_watch_monetization_types, 'flatrate|free');

  await t.app.inject({ url: '/api/tmdb/discover?type=movie&availableIn=IN' });
  assert.equal(q().with_watch_providers, undefined);
  assert.equal(q().with_watch_monetization_types, 'flatrate|free|ads|rent|buy', 'a region alone means any way to watch, or TMDB ignores it');

  await t.app.inject({ url: '/api/tmdb/discover?type=movie&releasedIn=IN&sort=newest&yearFrom=2024' });
  assert.equal(q().region, 'IN');
  assert.equal(q().with_release_type, '2|3');
  assert.equal(q()['release_date.gte'], '2024-01-01', 'years follow the cinema release in that country');
  assert.equal(q().sort_by, 'primary_release_date.desc');

  await t.app.inject({ url: '/api/tmdb/discover?type=tv&releasedIn=IN&status=returning&originCountry=GB' });
  const tv = tmdb.queries['/discover/tv']!;
  assert.equal(tv.with_status, '0');
  assert.equal(tv.with_origin_country, 'GB');
  assert.equal(tv.region, undefined, 'cinema releases are for movies only');
  assert.equal(tv.with_release_type, undefined);

  for (const bad of ['originCountry=india', 'originCountry=in', 'availableIn=IN&kinds=bogus', 'runtimeMin=0', 'status=paused', 'providers=1,2,3,4,5,6']) {
    assert.equal((await t.app.inject({ url: `/api/tmdb/discover?type=movie&${bad}` })).statusCode, 400, bad);
  }

  res = await t.app.inject({ url: '/api/tmdb/providers/movie?region=IN' });
  assert.deepEqual(res.json().providers.map((p: { name: string }) => p.name), ['Netflix', 'Prime Video', 'Obscure'], 'biggest in that country first');
  assert.equal(tmdb.queries['/watch/providers/movie']!.watch_region, 'IN');
  assert.equal((await t.app.inject({ url: '/api/tmdb/providers/movie?region=india' })).statusCode, 400);
});

test('rows saved before the region filters still load, and new ones round-trip', async (ctx) => {
  const t = await makeApp();
  ctx.after(() => t.close());
  const old = { id: 'old', title: 'Old', hidden: false, source: { kind: 'discover', ...emptyFilter('movie'), genres: [28] } };
  const where = { kind: 'discover', ...emptyFilter('movie'), availableIn: { country: 'IN', providers: [{ id: 8, name: 'Netflix' }], kinds: ['flatrate'] }, excludeGenres: [27], runtimeMax: 89, runtimeMin: null };
  const fresh = { id: 'in', title: 'India', hidden: false, source: where };
  const res = await t.app.inject({ method: 'PUT', url: '/api/home', payload: { rails: [old, fresh] } });
  assert.equal(res.statusCode, 200, res.body);
  const back = (await t.app.inject({ url: '/api/home' })).json();
  assert.deepEqual(back.rails[1].source.availableIn, where.availableIn);
  assert.equal(back.rails[1].source.runtimeMin, null, 'a null stays null');
  assert.equal(back.rails[1].source.runtimeMax, 89);
  assert.equal((await t.app.inject({ method: 'PUT', url: '/api/home', payload: { rails: [{ ...fresh, source: { ...where, availableIn: { ...where.availableIn, country: 'India' } } }] } })).statusCode, 400);
});

test('discover passes the filters to TMDB', async (ctx) => {
  const tmdb = await fakeTmdb();
  const t = await makeApp({ TMDB_API_KEY: KEY, TMDB_API_BASE: tmdb.url });
  ctx.after(() => Promise.all([t.close(), tmdb.close()]));

  let res = await t.app.inject({ url: '/api/tmdb/discover?type=movie&genres=28,878&sort=top-rated&yearFrom=2010&yearTo=2010&minRating=7&language=en&companies=420,3&keywords=9715&people=6193' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().results[0], { id: 27205, type: 'movie', title: 'Inception', year: '2010', overview: '', poster: '/i.jpg', backdrop: null, rating: 8.4 });
  const q = tmdb.queries['/discover/movie']!;
  assert.equal(q.with_genres, '28,878');
  assert.equal(q.sort_by, 'vote_average.desc');
  assert.equal(q['primary_release_date.gte'], '2010-01-01');
  assert.equal(q['primary_release_date.lte'], '2010-12-31');
  assert.equal(q.with_original_language, 'en');
  assert.equal(q.with_companies, '420|3', 'any studio');
  assert.equal(q.with_keywords, '9715');
  assert.equal(q.with_people, '6193');
  assert.equal(q['vote_average.gte'], '7');
  assert.equal(q['vote_count.gte'], '300', 'top rated needs a vote floor');

  await t.app.inject({ url: '/api/tmdb/discover?type=tv&sort=newest&yearFrom=2020&people=1' });
  const tv = tmdb.queries['/discover/tv']!;
  assert.equal(tv.sort_by, 'first_air_date.desc');
  assert.equal(tv['first_air_date.gte'], '2020-01-01');
  assert.match(tv['first_air_date.lte']!, /^\d{4}-\d{2}-\d{2}$/, 'unreleased series are left out');
  assert.equal(tv.with_people, undefined, 'TMDB has no people filter for series');

  await t.app.inject({ url: '/api/tmdb/discover?type=movie&sort=newest&yearTo=1999' });
  assert.equal(tmdb.queries['/discover/movie']!['primary_release_date.lte'], '1999-12-31', 'an earlier end year wins over today');

  assert.equal((await t.app.inject({ url: '/api/tmdb/discover?type=movie&genres=28,abc' })).statusCode, 400);
  assert.equal((await t.app.inject({ url: '/api/tmdb/discover?type=movie&genres=1,2,3,4' })).statusCode, 400);

  res = await t.app.inject({ url: '/api/tmdb/genres/movie' });
  assert.deepEqual(res.json().genres.map((g: { name: string }) => g.name), ['Action', 'Science Fiction']);
});

test('a TMDB list keeps movies and series, drops people, and reports a missing list', async (ctx) => {
  const tmdb = await fakeTmdb();
  const t = await makeApp({ TMDB_API_KEY: KEY, TMDB_API_BASE: tmdb.url });
  ctx.after(() => Promise.all([t.close(), tmdb.close()]));

  let res = await t.app.inject({ url: '/api/tmdb/user-lists/8500' });
  const list = res.json();
  assert.equal(list.name, 'Mind benders');
  assert.deepEqual(list.results.map((r: { type: string; id: number }) => `${r.type}:${r.id}`), ['movie:603', 'tv:1396']);

  res = await t.app.inject({ url: '/api/tmdb/user-lists/404' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, 'LIST_NOT_FOUND');
});

test('a damaged home.json falls back to the default rows', async (ctx) => {
  const t = await makeApp();
  await t.app.close();
  await writeFile(join(t.dataDir, 'home.json'), '{"rails":[{"id":"x"}]}');
  const again = await makeApp({}, t.dataDir);
  ctx.after(async () => {
    await again.close();
    await t.close();
  });
  assert.deepEqual((await again.app.inject({ url: '/api/home' })).json().rails, DEFAULT_HOME_RAILS);
});

test('parseTmdbListId reads ids and list URLs', () => {
  assert.equal(parseTmdbListId('8500'), 8500);
  assert.equal(parseTmdbListId(' https://www.themoviedb.org/list/8500-mind-benders?language=en '), 8500);
  assert.equal(parseTmdbListId('https://www.themoviedb.org/list/8500'), 8500);
  assert.equal(parseTmdbListId('https://example.com/list/8500'), null);
  assert.equal(parseTmdbListId('0'), null);
  assert.equal(parseTmdbListId('abc'), null);
});

test('studio and person lookups, and the extra TMDB lists', async (ctx) => {
  const tmdb = await fakeTmdb();
  const t = await makeApp({ TMDB_API_KEY: KEY, TMDB_API_BASE: tmdb.url });
  ctx.after(() => Promise.all([t.close(), tmdb.close()]));

  let res = await t.app.inject({ url: '/api/tmdb/find/company?q=marvel' });
  assert.deepEqual(res.json().results, [{ id: 420, name: 'Marvel Studios', hint: null }]);
  res = await t.app.inject({ url: '/api/tmdb/find/person?q=leo' });
  assert.deepEqual(res.json().results, [{ id: 6193, name: 'Leonardo DiCaprio', hint: 'Acting' }]);
  assert.equal((await t.app.inject({ url: '/api/tmdb/find/person?q=l' })).statusCode, 400, 'too short to search');
  assert.equal((await t.app.inject({ url: '/api/tmdb/find/studio?q=marvel' })).statusCode, 400, 'unknown kind');

  res = await t.app.inject({ url: '/api/tmdb/lists/top-rated-movies' });
  assert.equal(res.json().results[0].type, 'movie');
  res = await t.app.inject({ url: '/api/tmdb/lists/on-the-air' });
  assert.equal(res.json().results[0].type, 'tv', 'series lists map to the tv type');
});

test('every row preset is valid, uniquely named, and filed under a real category', () => {
  const ids = new Set<string>();
  const categories = new Set<string>(PRESET_CATEGORIES.map((c) => c.id));
  const languages = new Set(LANGUAGES.map((l) => l.code));
  const countries = new Set(COUNTRIES.map((c) => c.code));
  assert.ok(ROW_PRESETS.length >= 60, 'a generous catalogue');
  for (const preset of ROW_PRESETS) {
    assert.ok(!ids.has(preset.id), `duplicate preset id ${preset.id}`);
    ids.add(preset.id);
    assert.ok(categories.has(preset.category), `${preset.id}: unknown category`);
    assert.ok(preset.blurb.length > 0 && preset.title.length <= 80);
    const rail = { id: preset.id, title: preset.title, hidden: false, source: preset.source };
    assert.ok(Value.Check(HomeRailSchema, rail), `${preset.id} is not a valid row`);
    if (preset.source.kind === 'discover' && preset.source.language) assert.ok(languages.has(preset.source.language), `${preset.id}: language not offered in the editor`);
    if (preset.source.kind === 'discover') {
      for (const code of [preset.source.originCountry, preset.source.releasedIn, preset.source.availableIn?.country]) {
        if (code) assert.ok(countries.has(code), `${preset.id}: country ${code} not offered in the editor`);
      }
      if (preset.source.releasedIn || preset.source.status) assert.equal(preset.source.type, preset.source.releasedIn ? 'movie' : 'tv', `${preset.id}: filter does not apply to this type`);
    }
  }
  // The default layout is made of presets, so a fresh install shows them as already added.
  for (const rail of DEFAULT_HOME_RAILS) assert.deepEqual(ROW_PRESETS.find((p) => p.id === rail.id)?.source, rail.source);
});
