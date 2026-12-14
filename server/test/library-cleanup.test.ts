import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_BATCH_PROFILE } from '@aether/shared';
import { fakeUpstream, makeApp, type TestApp } from './helpers.js';

const KEY = 'sa_admin_key_abcdef123456';

async function put(path: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, Buffer.alloc(1024));
}

interface Silo {
  url: string;
  /** What Silo's Jellyfin API lists right now: series id → tmdb id, with its episodes. */
  series: Map<string, { tmdb: string; episodes: [number, number][] }>;
  movies: Map<string, string>;
  scans: unknown[];
  close(): Promise<void>;
}

/** A Silo whose library the test edits, to stand in for "the scan did (or did not) drop the entries". */
async function fakeSilo(): Promise<Silo> {
  const series: Silo['series'] = new Map();
  const movies: Silo['movies'] = new Map();
  const scans: unknown[] = [];
  const up = await fakeUpstream((f) => {
    f.addHook('onRequest', async (req, reply) => {
      if (req.headers['x-emby-token'] !== KEY && req.headers.authorization !== `Bearer ${KEY}`) return reply.status(401).send({});
    });
    f.get('/Items', async (req) => {
      const q = req.query as Record<string, string>;
      if (q.ParentId) {
        const s = series.get(q.ParentId);
        return { Items: (s?.episodes ?? []).map(([season, episode], n) => ({ Id: `e${n}`, ParentIndexNumber: season, IndexNumber: episode })) };
      }
      const items = [
        ...[...movies].map(([id, tmdb]) => ({ Id: id, Type: 'Movie', ProviderIds: { Tmdb: tmdb } })),
        ...[...series].map(([id, s]) => ({ Id: id, Type: 'Series', ProviderIds: { Tmdb: s.tmdb } })),
      ];
      return { TotalRecordCount: items.length, Items: items };
    });
    f.post('/api/v2/scan', async (req, reply) => {
      scans.push(req.body);
      return reply.status(202).send({ queued: true });
    });
    f.get('/api/v2/libraries', async () => ({ libraries: [{ id: 'lib-tv' }] }));
  });
  return { ...up, series, movies, scans };
}

async function setup(withSilo = false) {
  const base = await mkdtemp(join(tmpdir(), 'aether-cleanup-'));
  const media = join(base, 'media');
  await mkdir(join(media, 'movies'), { recursive: true });
  await mkdir(join(media, 'series'), { recursive: true });
  const silo = withSilo ? await fakeSilo() : null;
  const t: TestApp = await makeApp({
    MOVIES_ROOT: join(media, 'movies'),
    SERIES_ROOT: join(media, 'series'),
    ...(silo ? { SILO_URL: silo.url, SILO_JELLYFIN_URL: silo.url, SILO_API_KEY: KEY } : {}),
  });
  const batch = async (tmdbId: number, title: string, year: string | null, eps: number[], season = 1) => {
    const b = await t.ctx.batches.create({
      tmdbId,
      title,
      year,
      items: eps.map((episode) => ({ season, episode, title: `Episode ${episode}` })),
      profile: DEFAULT_BATCH_PROFILE,
    });
    await t.ctx.batches.idle();
    return b;
  };
  const del = (items: { root: 'movies' | 'series'; path: string }[]) => t.app.inject({ method: 'POST', url: '/api/library/delete', payload: { items, forgetDownloads: false } });
  return {
    t,
    media,
    silo,
    batch,
    del,
    done: async () => {
      await t.ctx.batches.close();
      await t.close();
      await silo?.close();
      await rm(base, { recursive: true, force: true });
    },
  };
}

const item = (b: { items: { season: number; episode: number; state: string; note: string }[] }, season: number, episode: number) =>
  b.items.find((i) => i.season === season && i.episode === episode);

test('deleting a whole series takes its batch with it and stops what was still being fetched', async (ctx) => {
  const s = await setup();
  ctx.after(s.done);
  await put(join(s.media, 'series/Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E01.mkv'));
  const b = await s.batch(100, 'Orbit Station', '2024', [1, 2, 3]);
  assert.equal(s.t.ctx.batches.list().length, 1);

  const impact = (await s.t.app.inject({ method: 'POST', url: '/api/library/impact', payload: { items: [{ root: 'series', path: 'Orbit Station (2024) {tmdb-100}' }] } })).json();
  assert.equal(impact.pendingEpisodes, 3, 'nothing has downloaded, so all three are still wanted');
  assert.deepEqual(impact.batches, [{ id: b.id, title: 'Orbit Station', pending: 3 }]);

  const res = (await s.del([{ root: 'series', path: 'Orbit Station (2024) {tmdb-100}' }])).json();
  assert.equal(res.results[0].ok, true);
  assert.equal(res.batchEpisodes, 3);
  assert.deepEqual(res.removed, [{ type: 'tv', tmdbId: 100, name: 'Orbit Station', year: '2024', whole: true, seasons: [], episodes: [{ season: 1, episode: 1 }] }]);
  assert.deepEqual(s.t.ctx.batches.list(), [], 'the batch is gone, and cannot bring the files back');
});

test('deleting some episodes marks them in the batch and leaves the rest alone', async (ctx) => {
  const s = await setup();
  ctx.after(s.done);
  const dir = join(s.media, 'series/Orbit Station (2024) {tmdb-100}/Season 01');
  for (const e of [1, 2, 3]) await put(join(dir, `Orbit Station - S01E0${e}.mkv`));
  await s.batch(100, 'Orbit Station', '2024', [1, 2, 3, 4]);

  const res = (
    await s.del([
      { root: 'series', path: 'Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E02.mkv' },
      { root: 'series', path: 'Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E03.mkv' },
    ])
  ).json();
  assert.deepEqual(res.removed[0].episodes, [{ season: 1, episode: 2 }, { season: 1, episode: 3 }]);
  assert.equal(res.removed[0].whole, false, 'episode 1 is still there');
  const [b] = s.t.ctx.batches.list();
  assert.ok(b, 'the batch stays');
  assert.equal(item(b, 1, 2)?.state, 'skipped');
  assert.equal(item(b, 1, 2)?.note, 'Deleted from the library');
  assert.equal(item(b, 1, 3)?.state, 'skipped');
  assert.notEqual(item(b, 1, 1)?.state, 'skipped');
  assert.notEqual(item(b, 1, 4)?.state, 'skipped', 'an episode with no file is not touched by a delete of other files');
});

test('deleting a season folder also stops that season’s episodes that have no file yet', async (ctx) => {
  const s = await setup();
  ctx.after(s.done);
  await put(join(s.media, 'series/Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E01.mkv'));
  await put(join(s.media, 'series/Orbit Station (2024) {tmdb-100}/Season 02/Orbit Station - S02E01.mkv'));
  const b = await s.batch(100, 'Orbit Station', '2024', [1, 2]);
  // Season 2 episodes in the same batch.
  await s.t.ctx.batches.create({ tmdbId: 100, title: 'Orbit Station', year: '2024', items: [{ season: 2, episode: 1, title: 'x' }], profile: DEFAULT_BATCH_PROFILE });
  await s.t.ctx.batches.idle();

  const res = (await s.del([{ root: 'series', path: 'Orbit Station (2024) {tmdb-100}/Season 01' }])).json();
  assert.deepEqual(res.removed[0].seasons, [1]);
  assert.equal(res.batchEpisodes, 2, 'season 1 episode 2 had no file, but its season was deleted');
  assert.equal(s.t.ctx.batches.list().some((x) => x.id === b.id), false, 'every episode of that batch was in the deleted season');
  const second = s.t.ctx.batches.list()[0];
  assert.ok(second);
  assert.notEqual(item(second, 2, 1)?.state, 'skipped', 'season 2 is untouched');
});

test('a folder without a TMDB tag still finds its batch by name and year, and not by name alone', async (ctx) => {
  const s = await setup();
  ctx.after(s.done);
  await put(join(s.media, 'series/Orbit Station (2024)/Season 01/Orbit.Station.S01E01.mkv'));
  await put(join(s.media, 'series/Orbit Station (1999)/Season 01/Orbit.Station.S01E01.mkv'));
  await s.batch(100, 'Orbit Station', '2024', [1]);
  const other = await s.batch(555, 'Orbit Station', '1999', [1]);

  const res = (await s.del([{ root: 'series', path: 'Orbit Station (2024)' }])).json();
  assert.equal(res.removed[0].tmdbId, null, 'nothing tells the id');
  assert.equal(res.batchEpisodes, 1);
  assert.deepEqual(s.t.ctx.batches.list().map((b) => b.id), [other.id], 'the 1999 show’s batch is not touched');
});

test('movies never touch series batches', async (ctx) => {
  const s = await setup();
  ctx.after(s.done);
  await put(join(s.media, 'movies/Orbit Station (2024) {tmdb-100}/Orbit Station (2024).mkv'));
  await s.batch(100, 'Orbit Station', '2024', [1]);
  const res = (await s.del([{ root: 'movies', path: 'Orbit Station (2024) {tmdb-100}' }])).json();
  assert.equal(res.batchEpisodes, 0, 'a film with the same TMDB number as a series is a different thing');
  assert.equal(s.t.ctx.batches.list().length, 1);
});

test('deleting a film stops its film batch and leaves a series with the same TMDB number alone', async (ctx) => {
  const s = await setup();
  ctx.after(s.done);
  await put(join(s.media, 'movies/The Matrix (1999) {tmdb-603}/The Matrix (1999).mkv'));
  await s.batch(603, 'Some Show', '2020', [1]);
  const film = await s.t.ctx.batches.create({ kind: 'movie', tmdbId: 603, title: 'The Matrix', year: '1999', items: [{ season: 0, episode: 0, title: 'The Matrix' }], profile: DEFAULT_BATCH_PROFILE });
  await s.t.ctx.batches.idle();

  const impact = (await s.t.app.inject({ method: 'POST', url: '/api/library/impact', payload: { items: [{ root: 'movies', path: 'The Matrix (1999) {tmdb-603}' }] } })).json();
  assert.deepEqual(impact.batches, [{ id: film.id, title: 'The Matrix', pending: 1 }]);
  const res = (await s.del([{ root: 'movies', path: 'The Matrix (1999) {tmdb-603}' }])).json();
  assert.equal(res.batchEpisodes, 1);
  assert.deepEqual(s.t.ctx.batches.list().map((b) => b.kind), ['tv']);
});

test('Silo check: still listed, then gone once its scan has run, read fresh every time', async (ctx) => {
  const s = await setup(true);
  ctx.after(s.done);
  const silo = s.silo!;
  silo.series.set('series-1', { tmdb: '100', episodes: [[1, 1], [1, 2], [1, 3]] });
  silo.movies.set('movie-1', '603');
  await put(join(s.media, 'series/Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E01.mkv'));
  await put(join(s.media, 'series/Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E02.mkv'));
  await put(join(s.media, 'movies/The Matrix (1999) {tmdb-603}/The Matrix (1999).mkv'));

  const res = (
    await s.del([
      { root: 'series', path: 'Orbit Station (2024) {tmdb-100}/Season 01/Orbit Station - S01E02.mkv' },
      { root: 'movies', path: 'The Matrix (1999) {tmdb-603}' },
    ])
  ).json();
  assert.equal(res.scan, 'queued');
  assert.equal(silo.scans.length, 2, 'one path scan per title folder');

  const check = async () => (await s.t.app.inject({ method: 'POST', url: '/api/library/silo-check', payload: { items: res.removed } })).json();
  // Silo has not caught up: the episode and the film are both still listed.
  let c = await check();
  assert.equal(c.configured, true);
  assert.deepEqual(c.items.map((i: { state: string }) => i.state).sort(), ['listed', 'listed']);

  // The scan drops the film and the episode. A second check must see that, not a cached answer.
  silo.movies.clear();
  silo.series.get('series-1')!.episodes = [[1, 1], [1, 3]];
  c = await check();
  assert.deepEqual(c.items.map((i: { state: string }) => i.state), ['gone', 'gone']);
});

test('Silo check cannot tell for a title with no id, and says so', async (ctx) => {
  const s = await setup(true);
  ctx.after(s.done);
  await put(join(s.media, 'movies/Home Movie (2010)/Home Movie (2010).mkv'));
  const res = (await s.del([{ root: 'movies', path: 'Home Movie (2010)' }])).json();
  const c = (await s.t.app.inject({ method: 'POST', url: '/api/library/silo-check', payload: { items: res.removed } })).json();
  assert.deepEqual(c.items, [{ name: 'Home Movie', state: 'unknown' }]);
});

test('Silo check without a Silo says it is not configured', async (ctx) => {
  const s = await setup(false);
  ctx.after(s.done);
  await put(join(s.media, 'movies/Heat (1995) {tmdb-949}/Heat (1995).mkv'));
  const res = (await s.del([{ root: 'movies', path: 'Heat (1995) {tmdb-949}' }])).json();
  const c = (await s.t.app.inject({ method: 'POST', url: '/api/library/silo-check', payload: { items: res.removed } })).json();
  assert.equal(c.configured, false);
});

test('a full Silo rescan can be asked for when a path scan left entries behind', async (ctx) => {
  const s = await setup(true);
  ctx.after(s.done);
  const res = (await s.t.app.inject({ method: 'POST', url: '/api/library/silo-rescan' })).json();
  assert.equal(res.ok, true);
  assert.equal(s.silo!.scans.length, 1);
});
