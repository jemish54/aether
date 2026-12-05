import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeUpstream, makeApp } from './helpers.js';

const TOKEN = 'gp_token_abcdef123456';

interface FakeTask {
  id: string;
  status: string;
  name: string;
  meta: { req: { url: string; extra?: unknown }; opts: Record<string, unknown>; res: { size: number } | null };
  progress: { downloaded: number; speed: number };
  createdAt: string;
}

async function fakeGopeed() {
  const tasks = new Map<string, FakeTask>();
  const deleted: { id: string; force: string }[] = [];
  const listCalls: string[] = [];
  let n = 0;
  const up = await fakeUpstream((f) => {
    f.addHook('onRequest', async (req, reply) => {
      if (req.headers['x-api-token'] !== TOKEN) return reply.status(401).send({ code: 1, msg: 'unauthorized' });
    });
    f.post('/api/v1/tasks', async (req) => {
      const body = req.body as { req: FakeTask['meta']['req']; opts: Record<string, unknown> };
      const id = `task${++n}`;
      tasks.set(id, {
        id,
        status: 'running',
        name: String(body.opts.name ?? 'torrent'),
        meta: { req: body.req, opts: body.opts, res: { size: 1000 } },
        progress: { downloaded: 250, speed: 50 },
        createdAt: new Date(Date.now() + n).toISOString(),
      });
      return { code: 0, msg: '', data: id };
    });
    f.get('/api/v1/tasks', async (req) => {
      const raw = req.raw.url ?? '';
      listCalls.push(raw);
      const ids = new URL(raw, 'http://x').searchParams.getAll('id');
      const all = [...tasks.values()];
      return { code: 0, msg: '', data: ids.length ? all.filter((t) => ids.includes(t.id)) : all };
    });
    f.put('/api/v1/tasks/:id/pause', async (req) => {
      const t = tasks.get((req.params as { id: string }).id);
      if (!t) return { code: 1001, msg: 'task not found', data: null };
      t.status = 'pause';
      return { code: 0, msg: '', data: null };
    });
    f.put('/api/v1/tasks/:id/continue', async (req) => {
      const t = tasks.get((req.params as { id: string }).id);
      if (t) t.status = 'running';
      return { code: 0, msg: '', data: null };
    });
    f.delete('/api/v1/tasks/:id', async (req) => {
      const id = (req.params as { id: string }).id;
      deleted.push({ id, force: String((req.query as { force?: string }).force) });
      tasks.delete(id);
      return { code: 0, msg: '', data: null };
    });
  });
  return { ...up, tasks, deleted, listCalls };
}

async function fakeSiloScan() {
  const scans: unknown[] = [];
  const up = await fakeUpstream((f) => {
    f.post('/api/v2/scan', async (req, reply) => {
      scans.push(req.body);
      return reply.status(202).send({});
    });
  });
  return { ...up, scans };
}

const episode = (n: number) => ({
  media: { type: 'tv', tmdbId: 95396, title: 'Severance', year: '2022', season: 1, episode: n },
  stream: { url: `https://cdn.example/s1e${n}.mkv`, protocol: 'http', headers: { Referer: 'https://site.example/' } },
});

test('preview builds the Silo path; DASH and incomplete episodes are refused', async (ctx) => {
  const t = await makeApp({});
  ctx.after(() => t.close());

  let res = await t.app.inject({
    method: 'POST',
    url: '/api/downloads/preview',
    payload: { media: { type: 'movie', tmdbId: 603, title: 'The Matrix', year: '1999' }, stream: { url: 'https://x/v.m3u8', protocol: 'hls' } },
  });
  assert.deepEqual(res.json(), {
    directory: '/mnt/media/movies/The Matrix (1999)',
    filename: 'The Matrix (1999).mp4',
    path: '/mnt/media/movies/The Matrix (1999)/The Matrix (1999).mp4',
    ext: 'mp4',
    keepsOwnName: false,
  });

  res = await t.app.inject({
    method: 'POST',
    url: '/api/downloads/preview',
    payload: { media: { type: 'movie', tmdbId: 603, title: 'The Matrix', year: '1999' }, stream: { url: 'magnet:?xt=urn:btih:abc', protocol: 'torrent' } },
  });
  assert.equal(res.json().path, '/mnt/media/movies/The Matrix (1999)');
  assert.equal(res.json().keepsOwnName, true);

  res = await t.app.inject({
    method: 'POST',
    url: '/api/downloads/preview',
    payload: { media: { type: 'movie', tmdbId: 603, title: 'X', year: null }, stream: { url: 'https://x/a.mpd', protocol: 'dash' } },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'NOT_SENDABLE');

  res = await t.app.inject({
    method: 'POST',
    url: '/api/downloads/preview',
    payload: { media: { type: 'tv', tmdbId: 1, title: 'X', year: null, season: 1 }, stream: { url: 'https://x/a.mkv', protocol: 'http' } },
  });
  assert.equal(res.statusCode, 400);

  res = await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(1) });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, 'GOPEED_NOT_CONFIGURED');
});

test('handoff, watcher, one debounced scan per folder, and safe remove', async (ctx) => {
  const gp = await fakeGopeed();
  const silo = await fakeSiloScan();
  const t = await makeApp({ GOPEED_URL: gp.url, GOPEED_TOKEN: TOKEN, SILO_URL: silo.url });
  ctx.after(() => Promise.all([t.close(), gp.close(), silo.close()]));
  t.ctx.transfers.scanDelayMs = 60_000;

  // Two episodes of one season.
  for (const n of [1, 2]) {
    const res = await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(n) });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().path, `/mnt/media/series/Severance (2022)/Season 01/Severance - S01E0${n}.mkv`);
  }
  const sent = gp.tasks.get('task1');
  assert.deepEqual(sent?.meta.req, { url: 'https://cdn.example/s1e1.mkv', extra: { header: { Referer: 'https://site.example/' } } });
  assert.deepEqual(sent?.meta.opts, {
    name: 'Severance - S01E01.mkv',
    path: '/mnt/media/series/Severance (2022)/Season 01',
    skipAutoCategorize: true,
  });

  let res = await t.app.inject({ url: '/api/transfers' });
  const list = res.json();
  assert.equal(list.configured, true);
  assert.equal(list.tasks.length, 2);
  assert.deepEqual(
    { progress: list.tasks[0].progress, eta: list.tasks[0].etaSeconds, title: list.tasks[0].media.title, scan: list.tasks[0].scan },
    { progress: 0.25, eta: 15, title: 'Severance', scan: null },
  );

  // Watcher: one batched request for the tracked ids.
  gp.listCalls.length = 0;
  await t.ctx.transfers.tick();
  assert.deepEqual(gp.listCalls, ['/api/v1/tasks?id=task1&id=task2']);

  for (const id of ['task1', 'task2']) (gp.tasks.get(id) as FakeTask).status = 'done';
  await t.ctx.transfers.tick();
  res = await t.app.inject({ url: '/api/transfers' });
  assert.deepEqual(res.json().tasks.map((x: { scan: string }) => x.scan), ['pending', 'pending']);
  assert.equal(silo.scans.length, 0, 'scan waits out the debounce');

  await t.ctx.transfers.flushScans();
  assert.deepEqual(silo.scans, [{ path: '/mnt/media/series/Severance (2022)' }], 'one scan for the folder');
  res = await t.app.inject({ url: '/api/transfers' });
  assert.deepEqual(res.json().tasks.map((x: { scan: string }) => x.scan), ['queued', 'queued']);

  const stored = JSON.parse(await readFile(join(t.dataDir, 'tasks.json'), 'utf8'));
  assert.equal(stored.task1.scan, 'queued');

  // Nothing unfinished: the watcher makes no more requests.
  gp.listCalls.length = 0;
  await t.ctx.transfers.tick();
  assert.equal(gp.listCalls.length, 0);

  // Remove: a finished file stays on disk; a partial one is deleted.
  await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(3) });
  res = await t.app.inject({ method: 'POST', url: '/api/transfers/task3/pause' });
  assert.deepEqual(res.json(), { ok: true });
  assert.equal(gp.tasks.get('task3')?.status, 'pause');
  await t.app.inject({ method: 'POST', url: '/api/transfers/task3/resume' });
  assert.equal(gp.tasks.get('task3')?.status, 'running');

  await t.app.inject({ method: 'POST', url: '/api/transfers/task1/remove' });
  await t.app.inject({ method: 'POST', url: '/api/transfers/task3/remove' });
  assert.deepEqual(gp.deleted, [{ id: 'task1', force: 'false' }, { id: 'task3', force: 'true' }]);

  res = await t.app.inject({ method: 'POST', url: '/api/transfers/missing/remove' });
  assert.equal(res.statusCode, 404);

  // A failed download: removing deletes the Gopeed task, its partial file and Aether's record.
  await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(4) });
  (gp.tasks.get('task4') as FakeTask).status = 'error';
  res = await t.app.inject({ method: 'POST', url: '/api/transfers/task4/remove' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(gp.deleted.at(-1), { id: 'task4', force: 'true' });
  // Already gone from Gopeed: Aether still forgets it instead of answering 404.
  await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(5) });
  gp.tasks.delete('task5');
  res = await t.app.inject({ method: 'POST', url: '/api/transfers/task5/remove' });
  assert.equal(res.statusCode, 200);
  const kept = JSON.parse(await readFile(join(t.dataDir, 'tasks.json'), 'utf8'));
  assert.ok(!('task4' in kept) && !('task5' in kept));
  res = await t.app.inject({ method: 'POST', url: '/api/transfers/missing/pause' });
  assert.equal(res.statusCode, 502);
  assert.match(res.json().error.message, /task not found/);
  res = await t.app.inject({ method: 'POST', url: '/api/transfers/task2/explode' });
  assert.equal(res.statusCode, 400);
});

test('tasks removed in Gopeed are forgotten, and a scan without Silo is skipped', async (ctx) => {
  const gp = await fakeGopeed();
  const t = await makeApp({ GOPEED_URL: gp.url, GOPEED_TOKEN: TOKEN });
  ctx.after(() => Promise.all([t.close(), gp.close()]));

  await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(1) });
  await t.app.inject({ method: 'POST', url: '/api/downloads', payload: episode(2) });
  gp.tasks.delete('task1');
  (gp.tasks.get('task2') as FakeTask).status = 'done';
  await t.ctx.transfers.tick();
  await t.ctx.transfers.flushScans();

  const stored = JSON.parse(await readFile(join(t.dataDir, 'tasks.json'), 'utf8'));
  assert.deepEqual(Object.keys(stored), ['task2']);
  assert.equal(stored.task2.scan, 'skipped');
});

test('a send looks behind a web page for its file, and refuses a page it cannot resolve', async (ctx) => {
  const gp = await fakeGopeed();
  const t = await makeApp({ GOPEED_URL: gp.url, GOPEED_TOKEN: TOKEN });
  ctx.after(() => Promise.all([t.close(), gp.close()]));
  const checked: string[] = [];
  const kinds: Record<string, 'file' | 'page' | 'unreachable'> = {
    'https://hub.example/landing': 'page',
    'https://hub.example/captcha': 'page',
    'https://cdn.example/expired.mkv': 'unreachable',
  };
  t.ctx.transfers.links = {
    check: async (url) => {
      checked.push(url);
      return { kind: kinds[url] ?? 'file', sizeBytes: null, status: 200 };
    },
    resolve: async (url) => (url === 'https://hub.example/landing' ? { url: 'https://cdn.example/fresh.mkv', sizeBytes: 1, filename: null } : null),
  };
  const movie = (stream: Record<string, unknown>) => ({
    media: { type: 'movie', tmdbId: 603, title: 'The Matrix', year: '1999' },
    stream: { protocol: 'http', ...stream },
  });

  let res = await t.app.inject({ method: 'POST', url: '/api/downloads', payload: movie({ url: 'https://hub.example/landing' }) });
  assert.equal(res.statusCode, 201);
  assert.equal(gp.tasks.get('task1')?.meta.req.url, 'https://cdn.example/fresh.mkv');

  res = await t.app.inject({ method: 'POST', url: '/api/downloads', payload: movie({ url: 'https://hub.example/captcha' }) });
  assert.equal(res.statusCode, 422);
  assert.equal(res.json().error.code, 'LINK_IS_PAGE');
  assert.equal(gp.tasks.size, 1, 'nothing sent to Gopeed');

  // A resolved file link that has expired is found again from its page.
  res = await t.app.inject({
    method: 'POST',
    url: '/api/downloads',
    payload: movie({ url: 'https://cdn.example/expired.mkv', linkKind: 'file', pageUrl: 'https://hub.example/landing' }),
  });
  assert.equal(res.statusCode, 201);
  assert.equal(gp.tasks.get('task2')?.meta.req.url, 'https://cdn.example/fresh.mkv');

  // A link the inspector already found to be a file is sent without another check.
  checked.length = 0;
  res = await t.app.inject({ method: 'POST', url: '/api/downloads', payload: movie({ url: 'https://cdn.example/ok.mkv', linkKind: 'file' }) });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(checked, []);
});
