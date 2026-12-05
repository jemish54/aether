import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import type { PluginsState } from '@aether/shared';
import { compareVersions } from '../src/plugins/registry.js';
import { runStreams } from '../src/plugins/runner.js';
import { fakeUpstream, makeApp } from './helpers.js';

/** Scrapers that each make one slow request, so the server can count how many run at once. */
async function startRepos() {
  let inFlight = 0;
  let peak = 0;
  let base = '';
  const script = (tag: string) => `
module.exports = { getStreams: async function () {
  await (await fetch('${base}/slow')).text();
  return [{ name: '${tag}', title: '${tag} 1080p', url: 'https://cdn.example/${tag}.mkv' }];
} };`;
  const manifest = (name: string, scrapers: { id: string; version: string }[]) => ({
    name,
    version: '1.0.0',
    scrapers: scrapers.map((s) => ({ ...s, name: s.id, filename: `${s.id}.js`, supportedTypes: ['movie'] })),
  });
  const up = await fakeUpstream((f) => {
    f.get('/slow', async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await sleep(120);
      inFlight--;
      return 'ok';
    });
    // Repo A: six scrapers. Repo B: a newer copy of A's "uhdmovies", an older copy of "vidlink".
    f.get('/a/manifest.json', async () =>
      manifest('Repo A', [
        { id: 'uhdmovies', version: '1.0.9' },
        { id: 'vidlink', version: '2.0.0' },
        ...['p3', 'p4', 'p5', 'p6'].map((id) => ({ id, version: '1.0.0' })),
      ]),
    );
    f.get('/b/manifest.json', async () =>
      manifest('Repo B', [
        { id: 'UHDMovies', version: '1.0.10' },
        { id: 'vid-link', version: '1.4.0' },
      ]),
    );
    f.get('/:repo/:file', async (req, reply) => {
      const { repo, file } = req.params as { repo: string; file: string };
      return reply.type('application/javascript').send(script(`${repo}-${file.replace(/\.js$/, '')}`));
    });
  });
  base = up.url;
  return { ...up, peak: () => peak, a: `${up.url}/a/manifest.json`, b: `${up.url}/b/manifest.json` };
}

test('a provider cannot read a response past the size cap', async (ctx) => {
  const up = await fakeUpstream((f) => {
    f.get('/huge', async (_req, reply) => reply.type('text/plain').send('x'.repeat(17 * 1024 * 1024)));
    f.get('/repo/manifest.json', async () => ({
      name: 'R',
      version: '1',
      scrapers: [{ id: 'greedy', name: 'Greedy', version: '1', filename: 'greedy.js', supportedTypes: ['movie'] }],
    }));
    f.get('/repo/greedy.js', async (req, reply) =>
      reply.type('application/javascript').send(`
module.exports = { getStreams: async function () {
  const res = await fetch('http://${req.headers.host}/huge');
  const text = await res.text();
  return [{ name: 'Greedy', title: 'read ' + text.length, url: 'https://cdn.example/g.mkv' }];
} };`),
    );
  });
  const t = await makeApp({ NUVIO_MANIFEST_URLS: `${up.url}/repo/manifest.json` });
  ctx.after(async () => {
    await t.close();
    await up.close();
  });
  await t.ctx.plugins.sync();
  const errors: string[] = [];
  const warnings: string[] = [];
  await runStreams(t.ctx.plugins, { tmdbId: '603', type: 'movie' }, {
    timeoutMs: 10_000,
    signal: AbortSignal.timeout(20_000),
    log: { debug() {}, warn: (m) => warnings.push(m) },
    emit: (event, data) => {
      if (event === 'provider:error') errors.push((data as { error: string }).error);
    },
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /larger than 16 MB/);
  assert.match(warnings[0] ?? '', /\[greedy\] a response passed 16 MB/);
});

test('version order', () => {
  assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
  assert.ok(compareVersions('v2', '1.9.9') > 0);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('a copy of a scraper from a second repo runs once: before any results, the newest copy, or the first repo on a tie', async (ctx) => {
  const up = await startRepos();
  const t = await makeApp({ NUVIO_MANIFEST_URLS: `${up.a},${up.b}` });
  ctx.after(async () => {
    await t.close();
    await up.close();
  });
  await t.ctx.plugins.sync();
  const keyOf = (repo: string, id: string) => `${repo.toLowerCase()}:${id}`;

  const state = t.ctx.plugins.state();
  const dup = Object.fromEntries(state.providers.filter((p) => p.duplicateOf).map((p) => [p.key, p.duplicateOf]));
  assert.deepEqual(dup, {
    [keyOf(up.a, 'uhdmovies')]: keyOf(up.b, 'UHDMovies'), // 1.0.10 beats 1.0.9
    [keyOf(up.b, 'vid-link')]: keyOf(up.a, 'vidlink'), // 2.0.0 beats 1.4.0
  });
  let run = (await t.ctx.plugins.runnable('movie')).map((p) => p.key);
  assert.equal(run.length, 6, '8 scrapers, 2 of them copies');
  assert.ok(!run.includes(keyOf(up.a, 'uhdmovies')));

  // Turning off the copy that runs hands over to the other one.
  await t.ctx.plugins.setEnabled(keyOf(up.b, 'UHDMovies'), false);
  run = (await t.ctx.plugins.runnable('movie')).map((p) => p.key);
  assert.ok(run.includes(keyOf(up.a, 'uhdmovies')));
  assert.equal(t.ctx.plugins.state().providers.find((p) => p.key === keyOf(up.a, 'uhdmovies'))?.duplicateOf, undefined);
});

test('providers run through a fixed pool, each timed from its own start', async (ctx) => {
  const up = await startRepos();
  const t = await makeApp({ NUVIO_MANIFEST_URLS: up.a });
  ctx.after(async () => {
    await t.close();
    await up.close();
  });
  await t.ctx.plugins.sync();
  const results: string[] = [];
  const done = await runStreams(t.ctx.plugins, { tmdbId: '603', type: 'movie' }, {
    // Six 120 ms providers, two at a time: a shared 300 ms timer would cut the last pair off.
    timeoutMs: 300,
    concurrency: 2,
    signal: AbortSignal.timeout(10_000),
    log: { debug() {}, warn() {} },
    emit: (event, data) => {
      if (event === 'provider:result') results.push((data as { name: string }).name);
    },
  });
  assert.equal(up.peak(), 2, 'never more than two at once');
  assert.deepEqual([done.answered, done.timedOut], [6, 0]);
  assert.equal(results.length, 6);
});

test('an added Nuvio repo starts switched off; one switch turns a whole source on or off', async (ctx) => {
  const up = await startRepos();
  const t = await makeApp({ NUVIO_MANIFEST_URLS: '' });
  ctx.after(async () => {
    await t.close();
    await up.close();
  });
  let res = await t.app.inject({ method: 'POST', url: '/api/plugins/repos', payload: { url: up.a } });
  let state = res.json() as PluginsState;
  assert.equal(state.providers.length, 6);
  assert.ok(state.providers.every((p) => !p.enabled), 'all off after adding');

  res = await t.app.inject({ method: 'PATCH', url: '/api/plugins/repos', payload: { url: up.a, enabled: true } });
  state = res.json() as PluginsState;
  assert.ok(state.providers.every((p) => p.enabled));

  // Adding it again changes nothing that was chosen.
  res = await t.app.inject({ method: 'POST', url: '/api/plugins/repos', payload: { url: up.a } });
  assert.ok((res.json() as PluginsState).providers.every((p) => p.enabled));

  res = await t.app.inject({ method: 'PATCH', url: '/api/plugins/repos', payload: { url: `${up.url}/nope/manifest.json`, enabled: true } });
  assert.equal(res.statusCode, 404);
});

test('when the copy that runs finds nothing, the next copy answers and runs first from then on', async (ctx) => {
  const hits: string[] = [];
  const up = await fakeUpstream((f) => {
    const manifest = (name: string, version: string) => ({
      name,
      version: '1',
      scrapers: [{ id: 'hdhub', name: 'HDHub', version, filename: 'hdhub.js', supportedTypes: ['movie'] }],
    });
    // The newer copy (B) points at a dead mirror and finds nothing; the older one (A) works.
    f.get('/a/manifest.json', async () => manifest('Repo A', '1.0.1'));
    f.get('/b/manifest.json', async () => manifest('Repo B', '1.1.0'));
    f.get('/hit/:repo', async (req) => {
      hits.push((req.params as { repo: string }).repo);
      return 'ok';
    });
    f.get('/:repo/hdhub.js', async (req, reply) => {
      const { repo } = req.params as { repo: string };
      const streams = repo === 'a' ? `[{ name: 'HDHub', title: 'A 1080p', url: 'https://cdn.example/a.mkv' }]` : '[]';
      return reply.type('application/javascript').send(`
module.exports = { getStreams: async function () {
  await (await fetch('http://${req.headers.host}/hit/${repo}')).text();
  return ${streams};
} };`);
    });
  });
  const a = `${up.url}/a/manifest.json`;
  const b = `${up.url}/b/manifest.json`;
  const t = await makeApp({ NUVIO_MANIFEST_URLS: `${a},${b}` });
  ctx.after(async () => {
    await t.close();
    await up.close();
  });
  await t.ctx.plugins.sync();
  const key = (repo: string) => `${repo.toLowerCase()}:hdhub`;
  const duplicateOf = () => Object.fromEntries(t.ctx.plugins.state().providers.map((p) => [p.key, p.duplicateOf ?? null]));
  assert.deepEqual(duplicateOf(), { [key(a)]: key(b), [key(b)]: null }, 'the newer version starts in front');

  const search = async () => {
    const results: { key: string; streams: { title: string }[] }[] = [];
    await runStreams(t.ctx.plugins, { tmdbId: '872906', type: 'movie' }, {
      timeoutMs: 5_000,
      signal: AbortSignal.timeout(10_000),
      log: { debug() {}, warn() {} },
      emit: (event, data) => {
        if (event === 'provider:result') results.push(data as (typeof results)[number]);
      },
    });
    return results;
  };

  let results = await search();
  assert.deepEqual(hits, ['b', 'a']);
  assert.equal(results.length, 1, 'one provider row');
  assert.equal(results[0]!.key, key(b), 'reported in the row the search started with');
  assert.equal(results[0]!.streams.length, 1);
  assert.deepEqual(duplicateOf(), { [key(a)]: null, [key(b)]: key(a) }, 'the copy that delivered moves in front');

  hits.length = 0;
  results = await search();
  assert.deepEqual(hits, ['a'], 'the empty copy is not run again');
  assert.equal(results[0]!.key, key(a));
});
