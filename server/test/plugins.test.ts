import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StreamEvents } from '@aether/shared';
import { normalizeStream } from '../src/plugins/normalize.js';
import { scriptUrl } from '../src/plugins/registry.js';
import { fakeUpstream, makeApp } from './helpers.js';

const FAST = `
const cheerio = require('cheerio-without-node-native');
async function getStreams(tmdbId, mediaType, season, episode) {
  const html = await (await fetch(SCRAPER_SETTINGS.base + '/page')).text();
  const $ = cheerio.load(html);
  const label = $('h1').text();
  const sig = CryptoJS.MD5('x').toString().slice(0, 6);
  return [
    { name: 'Fast ' + label, title: 'Show.S0' + season + 'E0' + episode + '.2160p.WEB-DL.HDR.H.265\\n6.4 GB', url: 'https://cdn.example/a.mkv?sig=' + sig,
      headers: { Referer: 'https://site.example/', 'User-Agent': 'UA', Range: 'bytes=0-' } },
    { name: 'Fast', title: 'Show 1080p', url: 'https://cdn.example/b.m3u8', quality: '1080p' },
    { name: 'Fast', title: 'dup', url: 'https://cdn.example/b.m3u8' },
    { name: 'Torrent', title: 'Show 720p 1.2 GB', infoHash: '0123456789abcdef0123456789abcdef01234567', seeders: 12 },
    { name: 'no url', title: 'skip me' },
    { name: 'Probe', title: 'process is ' + typeof process + ', require(fs) ' + (function () { try { require('fs'); return 'loaded'; } catch (e) { return 'blocked'; } })(), url: 'https://cdn.example/probe.mp4' },
  ];
}
module.exports = { getStreams };
`;
const HANG = `
setInterval(function () {}, 50);
module.exports = { getStreams: function () { return new Promise(function () {}); } };
`;
const BOOM = `module.exports = { getStreams: async function () { throw new Error('site changed'); } };`;
const LOOP = `while (true) {}\nmodule.exports = { getStreams: function () { return []; } };`;
const BROKEN = `module.exports = { getStreams: function ( { };`;
const MOVIE_ONLY = `module.exports = { getStreams: async function () { return []; } };`;

const scripts: Record<string, string> = { fast: FAST, hang: HANG, boom: BOOM, loop: LOOP, broken: BROKEN, movieonly: MOVIE_ONLY };

async function startRepo() {
  const hits: Record<string, number> = {};
  const repo = await fakeUpstream((f) => {
    f.get('/repo/manifest.json', async () => ({
      name: 'Test Repo',
      version: '1.0.0',
      scrapers: [
        ...Object.keys(scripts).map((id) => ({
          id,
          name: id[0]!.toUpperCase() + id.slice(1),
          version: '1.0.0',
          filename: `providers/${id}.js`,
          supportedTypes: id === 'movieonly' ? ['movie'] : ['movie', 'tv'],
          enabled: true,
        })),
        { name: 'missing id, ignored' },
      ],
    }));
    f.get('/repo/providers/:id', async (req, reply) => {
      const id = (req.params as { id: string }).id.replace(/\.js$/, '');
      hits[id] = (hits[id] ?? 0) + 1;
      return reply.type('application/javascript').send(scripts[id]);
    });
    f.get('/page', async (_req, reply) => reply.type('text/html').send('<h1>Orbit</h1>'));
  });
  return { ...repo, hits, manifest: `${repo.url}/repo/manifest.json` };
}

async function collect(url: string) {
  const res = await fetch(url);
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const text = await res.text();
  return text
    .split('\n\n')
    .filter((b) => b.startsWith('event: '))
    .map((block) => {
      const [ev, data] = block.split('\n') as [string, string];
      return { event: ev.slice(7) as keyof StreamEvents, data: JSON.parse(data.slice(6)) };
    });
}

test('script URLs follow the Nuvio rule', () => {
  assert.equal(scriptUrl('https://x.dev/r/manifest.json?v=2', 'providers/a.js'), 'https://x.dev/r/providers/a.js');
  assert.equal(scriptUrl('https://x.dev/r/manifest.json', '/p/a.js'), 'https://x.dev/r/p/a.js');
  assert.equal(scriptUrl('https://x.dev/r/manifest.json', 'https://cdn.dev/a.js'), 'https://cdn.dev/a.js');
});

test('refresh syncs a repo, caches scripts and reports broken ones', async (ctx) => {
  const repo = await startRepo();
  const t = await makeApp({ NUVIO_MANIFEST_URLS: repo.manifest });
  ctx.after(async () => {
    await t.close();
    await repo.close();
  });

  const res = await t.app.inject({ method: 'POST', url: '/api/plugins/refresh' });
  assert.equal(res.statusCode, 200);
  const r = res.json();
  assert.equal(r.repos[0].ok, true);
  assert.equal(r.providers.total, 6, 'entry without an id is ignored');
  assert.equal(r.providers.ready, 5);
  assert.deepEqual(r.providers.failed.map((f: { name: string }) => f.name), ['Broken']);
  assert.match(r.providers.failed[0].error, /syntax error/);

  // A normal sync re-downloads nothing when versions are unchanged.
  const before = repo.hits.fast;
  await t.ctx.plugins.sync();
  assert.equal(repo.hits.fast, before);

  const health = (await t.app.inject({ method: 'GET', url: '/api/health' })).json();
  assert.deepEqual(health.providers, { total: 6, enabled: 5 });
});

test('SSE streams fast results first, then errors and timeouts', async (ctx) => {
  const repo = await startRepo();
  const t = await makeApp({ NUVIO_MANIFEST_URLS: repo.manifest, PROVIDER_TIMEOUT_MS: '2000' });
  ctx.after(async () => {
    await t.close();
    await repo.close();
  });
  await t.ctx.plugins.sync();
  const fastKey = t.ctx.plugins.state().providers.find((p) => p.id === 'fast')!.key;
  await t.ctx.plugins.setProviderSettings(fastKey, { base: repo.url });
  const base = await t.app.listen({ host: '127.0.0.1', port: 0 });

  const started = performance.now();
  const events = await collect(`${base}/api/streams?tmdbId=1399&type=tv&season=2&episode=4`);
  const elapsed = performance.now() - started;

  assert.equal(events[0]!.event, 'start');
  assert.deepEqual(
    (events[0]!.data as StreamEvents['start']).providers.map((p) => p.name).sort(),
    ['Boom', 'Fast', 'Hang', 'Loop'],
    'tv-only filter drops the movie-only provider; broken never runs',
  );
  assert.equal(events.at(-1)!.event, 'done');

  const result = events.find((e) => e.event === 'provider:result')!.data as StreamEvents['provider:result'];
  assert.equal(result.name, 'Fast');
  const [uhd, hls, magnet, probe] = result.streams;
  assert.equal(result.streams.length, 4, 'duplicate and URL-less items dropped');
  assert.equal(uhd!.resolution, '4K');
  assert.equal(uhd!.protocol, 'http');
  assert.equal(uhd!.size, '6.4 GB');
  assert.equal(uhd!.name, 'Fast Orbit', 'cheerio and fetch work inside the sandbox');
  assert.deepEqual(uhd!.headers, { Referer: 'https://site.example/', 'User-Agent': 'UA' }, 'Range is dropped');
  assert.equal(hls!.protocol, 'hls');
  assert.equal(hls!.resolution, '1080p');
  assert.equal(magnet!.protocol, 'torrent');
  assert.match(magnet!.url, /^magnet:\?xt=urn:btih:0123/);
  assert.equal(magnet!.seeders, 12);
  assert.equal(probe!.title, 'process is undefined, require(fs) blocked');

  const byEvent = (e: string) => events.filter((x) => x.event === e).map((x) => (x.data as { name: string }).name).sort();
  assert.deepEqual(byEvent('provider:error'), ['Boom']);
  assert.equal((events.find((e) => e.event === 'provider:error')!.data as { error: string }).error, 'site changed');
  assert.deepEqual(byEvent('provider:timeout'), ['Hang', 'Loop']);
  const done = events.at(-1)!.data as StreamEvents['done'];
  assert.deepEqual([done.answered, done.failed, done.timedOut, done.total], [1, 1, 2, 4]);
  assert.ok(elapsed < 4_000, `run finished in ${Math.round(elapsed)} ms`);

  // Disabled providers do not run.
  await t.app.inject({ method: 'PATCH', url: `/api/plugins/${encodeURIComponent(fastKey)}`, payload: { enabled: false } });
  const again = await collect(`${base}/api/streams?tmdbId=1399&type=movie`);
  assert.ok(!(again[0]!.data as StreamEvents['start']).providers.some((p) => p.name === 'Fast'));

  const bad = await fetch(`${base}/api/streams?tmdbId=1399&type=tv`);
  assert.equal(bad.status, 400);
});

test('repos can be added and removed', async (ctx) => {
  const repo = await startRepo();
  const t = await makeApp({ NUVIO_MANIFEST_URLS: '' });
  ctx.after(async () => {
    await t.close();
    await repo.close();
  });
  let res = await t.app.inject({ method: 'POST', url: '/api/plugins/repos', payload: { url: `${repo.url}/repo` } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().repos[0].url, repo.manifest, 'manifest.json appended');
  assert.equal(res.json().repos[0].name, 'Test Repo');
  assert.equal(res.json().providers.length, 6);

  res = await t.app.inject({ method: 'DELETE', url: `/api/plugins/repos?url=${encodeURIComponent(repo.manifest)}` });
  assert.deepEqual(res.json().repos, []);
  assert.deepEqual(res.json().providers, []);
});

test('normalizeStream handles Nuvio result shapes', () => {
  const s = normalizeStream(
    { url: { url: 'https://x/y.mkv' }, name: 'P', title: 'Film.2024.HDCAM.x264 [700 MB]', behaviorHints: { proxyHeaders: { request: { Referer: 'r' } } } },
    'k',
    'P',
  );
  assert.equal(s?.url, 'https://x/y.mkv');
  assert.equal(s?.resolution, 'CAM');
  assert.equal(s?.sizeBytes, 700 * 1024 ** 2);
  assert.deepEqual(s?.headers, { Referer: 'r' });
  assert.equal(normalizeStream({ url: 'javascript:alert(1)' }, 'k', 'P'), null);
  assert.equal(normalizeStream({ url: 'https://x/m.mpd', title: '4K' }, 'k', 'P')?.protocol, 'dash');
});
