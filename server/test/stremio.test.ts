import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Stream, StreamEvents } from '@aether/shared';
import { dedupeKey, normalizeStream } from '../src/plugins/normalize.js';
import { isStremioManifest, parseStremioManifest, redactAddonUrl, stremioId } from '../src/plugins/stremio.js';
import { fakeUpstream, makeApp } from './helpers.js';

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

const addonManifest = {
  id: 'org.test.torrents',
  version: '2.1.0',
  name: 'Test Torrents',
  description: 'Torrents and debrid links',
  resources: ['catalog', { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] }],
  types: ['movie', 'series', 'anime'],
  catalogs: [],
};

/* ---------- Manifest and ids ---------- */

test('tells a Stremio addon from a Nuvio repo, and reads what it streams', () => {
  assert.equal(isStremioManifest(addonManifest), true);
  assert.equal(isStremioManifest({ name: 'Repo', version: '1', scrapers: [] }), false);
  assert.deepEqual(parseStremioManifest(addonManifest), {
    id: 'org.test.torrents',
    name: 'Test Torrents',
    version: '2.1.0',
    description: 'Torrents and debrid links',
    logo: '',
    types: ['movie', 'tv'],
    idPrefixes: ['tt'],
  });
  assert.throws(() => parseStremioManifest({ ...addonManifest, resources: ['catalog', 'subtitles'] }), /no streams/);
  assert.throws(() => parseStremioManifest({ ...addonManifest, resources: ['stream'], types: ['channel'] }), /no movie or series/);
});

test('asks for IMDb ids, or TMDB ids when that is all an addon takes', () => {
  const imdb = parseStremioManifest(addonManifest);
  const tmdbOnly = { ...imdb, idPrefixes: ['tmdb:'] };
  const movie = { tmdbId: '603', type: 'movie' as const };
  const episode = { tmdbId: '1399', type: 'tv' as const, season: 2, episode: 4 };
  assert.equal(stremioId(imdb, movie, 'tt0133093'), 'tt0133093');
  assert.equal(stremioId(imdb, episode, 'tt0944947'), 'tt0944947:2:4');
  assert.equal(stremioId(tmdbOnly, episode, 'tt0944947'), 'tmdb:1399:2:4');
  assert.equal(stremioId({ ...imdb, idPrefixes: [] }, movie, 'tt0133093'), 'tt0133093', 'no prefixes: IMDb');
  assert.equal(stremioId(imdb, movie, null), null);
  assert.equal(stremioId({ ...imdb, idPrefixes: ['tt', 'tmdb'] }, movie, null), 'tmdb:603');
});

test('addon URLs are shown without the keys a configured addon carries in its path', () => {
  assert.equal(
    redactAddonUrl('https://torrentio.strem.fun/providers=yts|realdebrid=ABCDEF123456/manifest.json'),
    'https://torrentio.strem.fun/…/manifest.json',
  );
  assert.equal(redactAddonUrl('https://raw.githubusercontent.com/u/r/refs/heads/main/manifest.json'), 'https://raw.githubusercontent.com/u/r/refs/heads/main/manifest.json');
});

/* ---------- Stream objects ---------- */

test('reads Stremio stream objects: torrents with a file index, and links with hints', () => {
  const torrent = normalizeStream(
    {
      name: 'Torrentio\n4k HDR',
      title: 'Game.of.Thrones.S02.2160p.UHD.BluRay.x265-GROUP/Game.of.Thrones.S02E04.mkv\n👤 52 💾 4.2 GB ⚙️ ThePirateBay',
      infoHash: HASH.toUpperCase(),
      fileIdx: 3,
      sources: ['tracker:udp://tracker.example:1337/announce', 'dht:' + HASH],
      behaviorHints: { bingeGroup: 'x', filename: 'Game.of.Thrones.S02E04.2160p.mkv' },
    },
    'k',
    'Torrentio',
  ) as Stream;
  assert.equal(torrent.protocol, 'torrent');
  assert.equal(torrent.fileIdx, 3);
  assert.equal(torrent.seeders, 52);
  assert.equal(torrent.resolution, '4K');
  assert.equal(torrent.size, '4.2 GB');
  assert.equal(
    torrent.url,
    `magnet:?xt=urn:btih:${HASH}&dn=Game.of.Thrones.S02E04.2160p.mkv&tr=${encodeURIComponent('udp://tracker.example:1337/announce')}`,
  );

  const link = normalizeStream(
    {
      name: 'Addon 1080p',
      description: 'Movie (2020)',
      url: 'https://cdn.example/f.mkv',
      behaviorHints: {
        filename: 'Movie.2020.1080p.WEB-DL.[Hindi + English].mkv',
        videoSize: 2_147_483_648,
        proxyHeaders: { request: { Referer: 'https://site.example/' } },
      },
    },
    'k',
    'Addon',
  ) as Stream;
  assert.equal(link.sizeBytes, 2_147_483_648);
  assert.deepEqual(link.headers, { Referer: 'https://site.example/' });
  assert.deepEqual(link.languages, ['Hindi', 'English']);
  assert.equal(link.resolution, '1080p');
  assert.equal(link.fileIdx, null);

  // Not downloadable: a YouTube id or a link out to a website.
  assert.equal(normalizeStream({ name: 'Trailer', ytId: 'abc' }, 'k', 'A'), null);
  assert.equal(normalizeStream({ name: 'Watch on site', externalUrl: 'https://netflix.example/title/1' }, 'k', 'A'), null);
});

test('the same torrent or link is one stream, whichever provider found it', () => {
  const s = (url: string) => ({ url, protocol: 'http' as const });
  assert.equal(dedupeKey(s(`magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=a`)), dedupeKey(s(`magnet:?xt=urn:btih:${HASH}&dn=b&tr=x`)));
  assert.equal(dedupeKey(s('https://CDN.example/a.mkv?sig=1#t=10')), dedupeKey(s('https://cdn.example/a.mkv?sig=1')));
  assert.notEqual(dedupeKey(s('https://cdn.example/a.mkv?sig=1')), dedupeKey(s('https://cdn.example/a.mkv?sig=2')));
});

/* ---------- A run with both kinds of source ---------- */

const NUVIO = `
module.exports = { getStreams: async function () {
  return [
    { name: 'Nuvio Torrents', title: 'Same torrent 2160p', infoHash: '${HASH}' },
    { name: 'Nuvio Direct', title: 'Own link 1080p', url: 'https://cdn.example/own.mkv' },
  ];
} };
`;

async function startSources() {
  const hits: string[] = [];
  const up = await fakeUpstream((f) => {
    f.addHook('onRequest', async (req) => {
      hits.push(req.url);
    });
    // Nuvio repository
    f.get('/repo/manifest.json', async () => ({
      name: 'Repo',
      version: '1.0.0',
      scrapers: [{ id: 'nuv', name: 'Nuv', version: '1', filename: 'nuv.js', supportedTypes: ['movie', 'tv'] }],
    }));
    f.get('/repo/nuv.js', async (_req, reply) => reply.type('application/javascript').send(NUVIO));
    // Stremio addon, configured with a key in its path
    f.get('/cfg=secret123/manifest.json', async () => addonManifest);
    f.get('/cfg=secret123/stream/:type/:id', async (req) => {
      const { type, id } = req.params as { type: string; id: string };
      if (type !== 'series' || id !== 'tt0944947:2:4.json') return { streams: [] };
      return {
        streams: [
          { name: 'Addon\n4k', title: 'Same torrent\n👤 9', infoHash: HASH.toUpperCase(), fileIdx: 1 },
          { name: 'Addon\n1080p', title: 'Debrid link', url: `http://${req.headers.host}/cfg=secret123/resolve/abc` },
          { name: 'Site', externalUrl: 'https://site.example/watch' },
          // A flood of 720p results: only the addon's top 25 are kept.
          ...Array.from({ length: 40 }, (_, i) => ({ name: 'Addon\n720p', title: `Extra ${i} 720p`, url: `http://${req.headers.host}/cfg=secret123/m/${i}.mkv` })),
        ],
      };
    });
    // Catalogue-only addon: added, but it has nothing to stream
    f.get('/catalog/manifest.json', async () => ({ ...addonManifest, id: 'org.test.catalog', resources: ['catalog'] }));
    // TMDB: the IMDb id for the series
    f.get('/tmdb/tv/1399', async () => ({ id: 1399, name: 'Game of Thrones', external_ids: { imdb_id: 'tt0944947' } }));
  });
  return { ...up, hits };
}

async function collect(url: string) {
  const text = await (await fetch(url)).text();
  return text
    .split('\n\n')
    .filter((b) => b.startsWith('event: '))
    .map((block) => {
      const [ev, data] = block.split('\n') as [string, string];
      return { event: ev.slice(7) as keyof StreamEvents, data: JSON.parse(data.slice(6)) };
    });
}

test('Nuvio scrapers and Stremio addons run together, deduplicated, and addon links are never probed', async (ctx) => {
  const up = await startSources();
  const addonUrl = `${up.url}/cfg=secret123/manifest.json`;
  const t = await makeApp({
    NUVIO_MANIFEST_URLS: `${up.url}/repo/manifest.json`,
    TMDB_API_KEY: 'k'.repeat(32),
    TMDB_API_BASE: `${up.url}/tmdb`,
  });
  ctx.after(async () => {
    await t.close();
    await up.close();
  });

  // Added through the same endpoint as a Nuvio repo, from a stremio:// install link.
  let res = await t.app.inject({ method: 'POST', url: '/api/plugins/repos', payload: { url: addonUrl.replace(/^http:/, 'stremio:') } });
  assert.equal(res.statusCode, 200);
  // stremio:// becomes https:// — point the record back at the local http server for the test.
  await t.ctx.config.updateSettings({ manifestUrls: [`${up.url}/repo/manifest.json`, addonUrl, `${up.url}/catalog/manifest.json`] });
  await t.ctx.plugins.sync();
  const state = t.ctx.plugins.state();
  assert.deepEqual(
    state.repos.map((r) => [r.kind, r.error ?? null]),
    [
      ['nuvio', null],
      ['stremio', null],
      [null, 'this Stremio addon has no streams (catalogs or subtitles only)'],
    ],
  );
  const addon = state.providers.find((p) => p.kind === 'stremio');
  assert.deepEqual([addon?.name, addon?.supportedTypes, addon?.enabled], ['Test Torrents', ['movie', 'tv'], true]);

  const base = await t.app.listen({ host: '127.0.0.1', port: 0 });
  up.hits.length = 0;
  const events = await collect(`${base}/api/streams?tmdbId=1399&type=tv&season=2&episode=4`);
  assert.ok(up.hits.includes('/cfg=secret123/stream/series/tt0944947:2:4.json'), 'asked by IMDb id and episode');
  assert.ok(!up.hits.some((h) => h.includes('/resolve/')), "the addon's own links are not checked");

  const results = events.filter((e) => e.event === 'provider:result').map((e) => e.data as StreamEvents['provider:result']);
  const all = results.flatMap((r) => r.streams);
  assert.equal(all.filter((s) => s.protocol === 'torrent').length, 1, 'one torrent, not two');
  assert.equal(all.length, 28, 'torrent, Nuvio link, addon link, 25 of 40 720p; the external link is dropped');
  assert.equal(all.filter((s) => s.resolution === '720p').length, 25);
  const torrent = all.find((s) => s.protocol === 'torrent') as Stream;
  const also = events.filter((e) => e.event === 'stream:also').map((e) => e.data as StreamEvents['stream:also']);
  // Whichever answered first, the torrent ends up naming the episode's file (from the addon).
  assert.deepEqual(
    also,
    [torrent.provider === 'Nuv' ? { id: torrent.id, provider: 'Test Torrents', fileIdx: 1 } : { id: torrent.id, provider: 'Nuv' }],
  );
  if (torrent.provider !== 'Nuv') assert.equal(torrent.fileIdx, 1);
  const done = events.at(-1)!.data as StreamEvents['done'];
  assert.deepEqual([done.answered, done.failed, done.total], [2, 0, 28]);
});

test('a torrent with a file index downloads only that file', async (ctx) => {
  const opts: unknown[] = [];
  const gp = await fakeUpstream((f) => {
    f.post('/api/v1/tasks', async (req) => {
      opts.push((req.body as { opts: unknown }).opts);
      return { code: 0, msg: '', data: 'task1' };
    });
  });
  const t = await makeApp({ GOPEED_URL: gp.url });
  ctx.after(() => Promise.all([t.close(), gp.close()]));
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/downloads',
    payload: {
      media: { type: 'tv', tmdbId: 1399, title: 'Game of Thrones', year: '2011', season: 2, episode: 4 },
      stream: { url: `magnet:?xt=urn:btih:${HASH}`, protocol: 'torrent', fileIdx: 3 },
    },
  });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(opts, [{ path: '/mnt/media/series/Game of Thrones (2011)/Season 02', skipAutoCategorize: true, selectFiles: [3] }]);
});
