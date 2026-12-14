import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodeOf, parseFolderName } from '../src/services/library.js';
import { makeApp, type TestApp } from './helpers.js';

const MB = 1024 * 1024;

async function put(path: string, bytes = MB): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, Buffer.alloc(bytes));
}

/** An app whose movies and series folders are real temporary directories. */
async function setup(): Promise<{ t: TestApp; media: string; outside: string; done(): Promise<void> }> {
  const base = await mkdtemp(join(tmpdir(), 'aether-library-'));
  const media = join(base, 'media');
  const outside = join(base, 'outside');
  await mkdir(join(media, 'movies'), { recursive: true });
  await mkdir(join(media, 'series'), { recursive: true });
  await mkdir(outside);
  const t = await makeApp({ MOVIES_ROOT: join(media, 'movies'), SERIES_ROOT: join(media, 'series') });
  return { t, media, outside, done: async () => (await t.close(), await rm(base, { recursive: true, force: true })) };
}

const post = (t: TestApp, items: { root: 'movies' | 'series'; path: string }[], forgetDownloads = false) =>
  t.app.inject({ method: 'POST', url: '/api/library/delete', payload: { items, forgetDownloads } });

test('folder and file names give title, year, TMDB id and episode', () => {
  assert.deepEqual(parseFolderName('Heat (1995) {tmdb-949}'), { name: 'Heat', year: '1995', tmdbId: 949 });
  assert.deepEqual(parseFolderName('Heat (1995)'), { name: 'Heat', year: '1995', tmdbId: null });
  assert.deepEqual(parseFolderName('Some Show'), { name: 'Some Show', year: null, tmdbId: null });
  assert.deepEqual(parseFolderName('Loose.Movie (2001).mkv'), { name: 'Loose.Movie', year: '2001', tmdbId: null });
  assert.deepEqual(episodeOf('Show/Season 02/Show - S02E05.mkv'), { season: 2, episode: 5 });
  assert.deepEqual(episodeOf('Show/Season 03/Episode 07.mkv'), { season: 3, episode: 7 });
  assert.deepEqual(episodeOf('Anime/Anime - 012.mkv'), { season: null, episode: 12 });
  assert.deepEqual(episodeOf('Movie (2020)/Movie (2020) 1080p.mkv'), { season: null, episode: null });
});

test('GET /library lists what is on disk, whoever put it there', async (t) => {
  const s = await setup();
  t.after(s.done);
  await put(join(s.media, 'movies/Heat (1995)/Heat (1995).mkv'), 3 * MB);
  await put(join(s.media, 'movies/Heat (1995)/poster.jpg'), MB);
  await put(join(s.media, 'movies/Loose Film (2001).mp4'), 2 * MB);
  await put(join(s.media, 'series/Show (2020)/Season 01/Show - S01E01.mkv'));
  await put(join(s.media, 'series/Show (2020)/Season 01/Show - S01E02.mkv'));
  await put(join(s.media, 'series/.hidden/x.mkv'));
  await symlink(s.outside, join(s.media, 'series/Linked'));

  const lib = (await s.t.app.inject('/api/library')).json();
  assert.equal(lib.roots.movies.readable, true);
  assert.equal(lib.roots.movies.writable, true);
  const byName = Object.fromEntries(lib.titles.map((x: { name: string }) => [x.name, x]));
  assert.deepEqual(Object.keys(byName).sort(), ['Heat', 'Loose Film', 'Show']);
  assert.equal(byName.Heat.sizeBytes, 4 * MB, 'the size counts every file, not only the video');
  assert.equal(byName.Heat.files.length, 1, 'only video files are listed for picking');
  assert.equal(byName.Heat.kind, 'movie');
  assert.equal(byName['Loose Film'].files[0].path, 'Loose Film (2001).mp4');
  assert.equal(byName.Show.kind, 'series');
  assert.deepEqual(
    byName.Show.files.map((f: { path: string; season: number; episode: number }) => [f.path, f.season, f.episode]),
    [
      ['Show (2020)/Season 01/Show - S01E01.mkv', 1, 1],
      ['Show (2020)/Season 01/Show - S01E02.mkv', 1, 2],
    ],
  );
  assert.equal(lib.totalBytes, 8 * MB, "hidden folders and links are not counted");
});

test('a missing media folder is reported, not an error', async (t) => {
  const s = await setup();
  t.after(s.done);
  await rm(join(s.media, 'series'), { recursive: true });
  const lib = (await s.t.app.inject('/api/library')).json();
  assert.equal(lib.roots.series.readable, false);
  assert.equal(lib.roots.movies.readable, true);
});

test('deleting one episode keeps the rest; the last video clears a folder that holds only extras', async (t) => {
  const s = await setup();
  t.after(s.done);
  const season = join(s.media, 'series/Show (2020)/Season 01');
  await put(join(season, 'Show - S01E01.mkv'));
  await put(join(season, 'Show - S01E02.mkv'));
  await put(join(season, 'Show - S01E02.en.srt'), 10);
  await put(join(s.media, 'series/Show (2020)/poster.jpg'));

  let res = await post(s.t, [{ root: 'series', path: 'Show (2020)/Season 01/Show - S01E01.mkv' }]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().results[0].ok, true);
  assert.equal(res.json().freedBytes, MB);
  assert.equal(existsSync(join(season, 'Show - S01E01.mkv')), false);
  assert.equal(existsSync(join(season, 'Show - S01E02.mkv')), true);

  res = await post(s.t, [{ root: 'series', path: 'Show (2020)/Season 01/Show - S01E02.mkv' }]);
  assert.deepEqual(res.json().removedFolders, ['series:Show (2020)/Season 01', 'series:Show (2020)']);
  assert.equal(existsSync(join(s.media, 'series/Show (2020)')), false, 'only a poster and a subtitle were left');
  assert.equal(existsSync(join(s.media, 'series')), true, 'the root itself is never removed');
});

test('a folder that still holds something else is not tidied away', async (t) => {
  const s = await setup();
  t.after(s.done);
  await put(join(s.media, 'movies/Heat (1995)/Heat (1995).mkv'));
  await put(join(s.media, 'movies/Heat (1995)/Notes about this.docx'));
  await put(join(s.media, 'series/Show/Season 01/Show - S01E01.mkv'));
  await put(join(s.media, 'series/Show/Season 02/Show - S02E01.mkv'));

  let res = await post(s.t, [{ root: 'movies', path: 'Heat (1995)/Heat (1995).mkv' }]);
  assert.deepEqual(res.json().removedFolders, []);
  assert.equal(existsSync(join(s.media, 'movies/Heat (1995)/Notes about this.docx')), true);

  res = await post(s.t, [{ root: 'series', path: 'Show/Season 01' }]);
  assert.equal(res.json().results[0].ok, true);
  assert.equal(existsSync(join(s.media, 'series/Show/Season 02/Show - S02E01.mkv')), true);
});

test('deleting a whole title folder frees its full size', async (t) => {
  const s = await setup();
  t.after(s.done);
  await put(join(s.media, 'movies/Heat (1995)/Heat (1995).mkv'), 3 * MB);
  await put(join(s.media, 'movies/Heat (1995)/extras/making-of.mkv'), 2 * MB);
  const res = await post(s.t, [{ root: 'movies', path: 'Heat (1995)' }]);
  assert.equal(res.json().results[0].ok, true);
  assert.equal(res.json().freedBytes, 5 * MB);
  assert.equal(existsSync(join(s.media, 'movies/Heat (1995)')), false);
});

test('paths that escape the media folder, or are the folder itself, are refused', async (t) => {
  const s = await setup();
  t.after(s.done);
  await put(join(s.outside, 'precious.mkv'));
  await put(join(s.media, 'movies/Heat (1995)/Heat (1995).mkv'));
  await symlink(s.outside, join(s.media, 'movies/Heat (1995)/linked'));
  await symlink(join(s.outside, 'precious.mkv'), join(s.media, 'movies/Heat (1995)/alias.mkv'));

  for (const path of ['..', '../outside/precious.mkv', 'Heat (1995)/../../outside', '/etc', '', 'a//b', '.', 'Heat (1995)/./x']) {
    const res = await post(s.t, [{ root: 'movies', path }]);
    if (path === '') assert.equal(res.statusCode, 400, 'empty path is a validation error');
    else {
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().results[0].ok, false, `refused: ${JSON.stringify(path)}`);
    }
  }
  // A link is never followed, and neither the link's target nor the link itself is removed.
  for (const path of ['Heat (1995)/linked', 'Heat (1995)/linked/precious.mkv', 'Heat (1995)/alias.mkv']) {
    const res = await post(s.t, [{ root: 'movies', path }]);
    assert.equal(res.json().results[0].ok, false, path);
  }
  assert.equal(existsSync(join(s.outside, 'precious.mkv')), true);
  assert.equal(existsSync(join(s.media, 'movies')), true);
});

test('a title that is still downloading is refused, and finished downloads are forgotten', async (t) => {
  const s = await setup();
  t.after(s.done);
  await put(join(s.media, 'movies/Busy (2020)/Busy (2020).mkv'));
  await put(join(s.media, 'movies/Done (2019)/Done (2019).mkv'));
  const forgotten: string[] = [];
  const task = (id: string, status: 'running' | 'done') => ({ id, status, meta: { opts: { path: 'x', name: 'y' } } });
  s.t.ctx.transfers.downloadsUnder = async (paths) =>
    paths.some((p) => p.endsWith('Busy (2020)/Busy (2020).mkv'))
      ? { active: [task('a', 'running') as never], finished: [] }
      : { active: [], finished: [task('b', 'done') as never] };
  s.t.ctx.transfers.forgetFinished = async (tasks) => (forgotten.push(...tasks.map((x) => x.id)), tasks.length);

  let res = await post(s.t, [{ root: 'movies', path: 'Busy (2020)/Busy (2020).mkv' }], true);
  assert.equal(res.json().results[0].ok, false);
  assert.match(res.json().results[0].error, /Still downloading/);
  assert.equal(existsSync(join(s.media, 'movies/Busy (2020)/Busy (2020).mkv')), true);

  res = await post(s.t, [{ root: 'movies', path: 'Done (2019)' }], true);
  assert.equal(res.json().results[0].ok, true);
  assert.equal(res.json().forgottenDownloads, 1);
  assert.deepEqual(forgotten, ['b']);

  res = await post(s.t, [{ root: 'movies', path: 'Busy (2020)/Busy (2020).mkv' }], false);
  assert.equal(res.json().results[0].ok, false, 'still busy');
});

test('one bad item does not stop the others', async (t) => {
  const s = await setup();
  t.after(s.done);
  await put(join(s.media, 'movies/A (2000)/A (2000).mkv'));
  await put(join(s.media, 'movies/B (2001)/B (2001).mkv'));
  const res = await post(s.t, [
    { root: 'movies', path: 'A (2000)' },
    { root: 'movies', path: 'Nope (1999)' },
    { root: 'movies', path: 'B (2001)' },
  ]);
  assert.deepEqual(res.json().results.map((r: { ok: boolean }) => r.ok), [true, false, true]);
  assert.equal(res.json().results[1].error, 'Already gone');
  assert.equal(res.json().scan, 'skipped', 'no Silo configured');
});
