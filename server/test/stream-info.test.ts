import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { pickBest, type Stream, type StreamEvents } from '@aether/shared';
import { parseLanguages } from '../src/plugins/languages.js';
import { LinkChecker, checkLink } from '../src/plugins/link-check.js';
import { normalizeStream } from '../src/plugins/normalize.js';

/* ---------- Languages ---------- */

test('reads audio languages from release names, as providers write them', () => {
  assert.deepEqual(
    parseLanguages(
      '4KHDHub - HubCloud 10Gbps 2160p',
      'The Matrix (1999) REMASTERED 2160p 10bit HDR BluRay HEVC x265 [Hindi NF DDP 5.1 640kbps + English TrueHD Atmos 7.1] ESub-(CtrlHD-4kHdHub).mkv\n42.16 GB',
    ),
    ['Hindi', 'English'],
  );
  assert.deepEqual(
    parseLanguages('Game of Thrones (2011) S01E01 2160p UHD BluRay REMUX [Hindi-Tamil-Telugu-Kannada DDP 2.0 + English TrueHD 7.1]'),
    ['Hindi', 'Tamil', 'Telugu', 'Kannada', 'English'],
  );
  assert.deepEqual(parseLanguages('MovieBlast', 'MovieBlast - 720P (English)'), ['English']);
  assert.deepEqual(parseLanguages('Open-Matte 1080p HEVC [Hindi NF DDP 5.1 + Engl AAC 7.1]'), ['Hindi', 'English']);
});

test("ignores the movie's own name and subtitle tracks", () => {
  assert.deepEqual(parseLanguages('The English Patient (1996) 1080p BluRay x264'), []);
  assert.deepEqual(parseLanguages('The Italian Job 2003 1080p [Hindi + English]'), ['Hindi', 'English']);
  assert.deepEqual(parseLanguages('Movie 2020 1080p WEB-DL English Subs'), []);
});

test('falls back to multi or dual audio when no language is named', () => {
  assert.deepEqual(parseLanguages('Movie 2023 1080p WEB-DL Multi Audio x264'), ['Multi audio']);
  assert.deepEqual(parseLanguages('Movie 2023 720p Dual Audio'), ['Dual audio']);
  assert.deepEqual(parseLanguages('Vidlink - 1080p', 'The Matrix (1999)'), []);
});

test('normalized streams carry languages, and a provider language field as a fallback', () => {
  const a = normalizeStream({ url: 'https://x.test/a.mkv', title: 'Film (2020) 1080p [Tamil + Telugu]' }, 'r:p', 'P');
  assert.deepEqual(a?.languages, ['Tamil', 'Telugu']);
  assert.equal(a?.linkKind, null);
  const b = normalizeStream({ url: 'https://x.test/b.mkv', title: 'Film', language: 'spanish' }, 'r:p', 'P');
  assert.deepEqual(b?.languages, ['Spanish']);
});

/* ---------- Link checks ---------- */

const SIZE = 45_270_000_000;
let hits: Record<string, number> = {};

function startServer(): Promise<{ server: Server; base: string }> {
  hits = {};
  const server = createServer((req, res) => {
    const path = req.url ?? '/';
    hits[path] = (hits[path] ?? 0) + 1;
    if (path.startsWith('/file')) {
      // A real file host: honours the range and reports the total size.
      assert.equal(req.headers.range, 'bytes=0-0');
      assert.match(req.headers['user-agent'] ?? '', /Chrome\//, "Gopeed's User-Agent, as the download will send");
      res.writeHead(206, { 'content-type': 'video/x-matroska', 'content-range': `bytes 0-0/${SIZE}`, 'content-length': '1' });
      return res.end('x');
    }
    if (path.startsWith('/noranges')) {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '1234567' });
      return res.end();
    }
    if (path.startsWith('/page')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
      return res.end('<html>landing page</html>');
    }
    if (path.startsWith('/playlist')) {
      res.writeHead(206, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#');
    }
    if (path.startsWith('/limited')) {
      res.writeHead(429);
      return res.end();
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })),
  );
}

const stream = (id: string, url: string, extra: Partial<Stream> = {}): Stream => ({
  id,
  providerKey: 'r:p',
  provider: 'P',
  name: 'P',
  title: id,
  url,
  resolution: '1080p',
  protocol: 'http',
  sizeBytes: null,
  size: null,
  seeders: null,
  headers: {},
  codec: null,
  hdr: null,
  source: null,
  languages: [],
  linkKind: null,
  pageUrl: null,
  fileIdx: null,
  alsoFrom: [],
  ...extra,
});

test('checkLink tells files, pages, playlists and dead links apart, with exact sizes', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const sig = () => AbortSignal.timeout(2_000);
  const check = async (path: string) => {
    const { kind, sizeBytes, status } = await checkLink(`${base}${path}`, {}, sig());
    return { kind, sizeBytes, status };
  };
  assert.deepEqual(await check('/file.mkv'), { kind: 'file', sizeBytes: SIZE, status: 206 });
  assert.deepEqual(await check('/noranges.mp4'), { kind: 'file', sizeBytes: 1234567, status: 200 });
  assert.deepEqual(await check('/page'), { kind: 'page', sizeBytes: null, status: 200 });
  assert.deepEqual(await check('/playlist.m3u8'), { kind: 'playlist', sizeBytes: null, status: 206 });
  assert.deepEqual(await check('/gone.mkv'), { kind: 'unreachable', sizeBytes: null, status: 404 });
  assert.deepEqual(await check('/limited.mkv'), { kind: null, sizeBytes: null, status: 429 });
  assert.equal((await checkLink('http://127.0.0.1:1/x.mkv', {}, sig())).kind, 'unreachable');
});

test('LinkChecker emits sizes and page warnings, and backs off a rate-limited host', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const events: StreamEvents['stream:check'][] = [];
  const checker = new LinkChecker({ signal: AbortSignal.timeout(5_000), emit: (d) => events.push(d) });
  checker.add([
    stream('file', `${base}/file.mkv`),
    stream('page', `${base}/page`, { sizeBytes: 5_000, size: '4.9 KB' }),
    stream('hls', `${base}/playlist.m3u8`, { protocol: 'hls' }), // not a direct link: skipped
  ]);
  await checker.settle(3_000);
  const byId = Object.fromEntries(events.map((e) => [e.id, e]));
  assert.deepEqual(byId.file, { id: 'file', linkKind: 'file', sizeBytes: SIZE, size: '42.2 GB' });
  // A page keeps the provider's size, but is marked.
  assert.deepEqual(byId.page, { id: 'page', linkKind: 'page', sizeBytes: 5_000, size: '4.9 KB' });
  assert.equal(byId.hls, undefined);
  assert.equal(hits['/playlist.m3u8'], undefined);
});

test('LinkChecker leaves a host alone after its first 429', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const checker = new LinkChecker({ signal: AbortSignal.timeout(5_000), emit: () => {}, perHost: 2 });
  checker.add([1, 2, 3].map((n) => stream(`l${n}`, `${base}/limited/${n}.mkv`)));
  checker.add([1, 2, 3, 4].map((n) => stream(`f${n}`, `${base}/file/${n}.mkv`)));
  await checker.settle(3_000);
  // Same host for both groups (127.0.0.1:port): one 429 stops everything on it.
  assert.equal(Object.keys(hits).length, 1);
  assert.equal(hits['/limited/1.mkv'], 1);
});

test('Best match skips links found to be pages or dead, but keeps unchecked ones', () => {
  const page = stream('page', 'https://a.test/4k', { resolution: '4K', linkKind: 'page' });
  const dead = stream('dead', 'https://b.test/4k', { resolution: '4K', linkKind: 'unreachable' });
  const unchecked = stream('unchecked', 'https://c.test/720', { resolution: '720p' });
  const file = stream('file', 'https://d.test/1080', { resolution: '1080p', linkKind: 'file' });
  assert.equal(pickBest([page, dead, unchecked, file])?.id, 'file');
  assert.equal(pickBest([page, dead, unchecked])?.id, 'unchecked');
  assert.equal(pickBest([page, dead]), null);
});
