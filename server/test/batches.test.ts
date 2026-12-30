import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_BATCH_PROFILE, DEFAULT_MOVIE_PROFILE, explainRejections, rankStreams, retryDelayMs, type BatchProfile, type DownloadBody, type Stream } from '@aether/shared';
import { BatchService, type BatchDeps } from '../src/services/batches.js';
import { SeriesProvidersStore } from '../src/config/series-providers.js';
import { runStreams } from '../src/plugins/runner.js';
import type { PluginRegistry, RunnableProvider } from '../src/plugins/registry.js';
import { makeApp } from './helpers.js';

const GB = 1024 ** 3;
let n = 0;
const stream = (over: Partial<Stream> = {}): Stream => ({
  id: `s${n++}`,
  providerKey: 'p',
  provider: 'Prov',
  name: 'Prov',
  title: 'Show.S01E01.1080p.WEB-DL',
  url: `https://cdn.example/${n}.mkv`,
  resolution: '1080p',
  protocol: 'http',
  sizeBytes: 1.5 * GB,
  size: '1.5 GB',
  seeders: null,
  headers: {},
  codec: null,
  hdr: null,
  source: null,
  languages: [],
  linkKind: 'file',
  pageUrl: null,
  fileIdx: null,
  alsoFrom: [],
  ...over,
});
const profile = (over: Partial<BatchProfile> = {}): BatchProfile => ({ ...DEFAULT_BATCH_PROFILE, ...over });
const urls = (r: { picks: Stream[] }) => r.picks.map((s) => s.url);

test('a size limit keeps oversized streams out, and unknown sizes in unless asked', () => {
  const small = stream({ sizeBytes: 1 * GB });
  const big = stream({ sizeBytes: 9 * GB });
  const unknown = stream({ sizeBytes: null, size: null });
  const r = rankStreams([big, small, unknown], profile({ maxSizeGb: 3 }));
  assert.deepEqual(urls(r), [small.url, unknown.url].sort((a, b) => urls({ picks: [small, unknown] }).indexOf(a) - urls({ picks: [small, unknown] }).indexOf(b)));
  assert.equal(r.rejected.tooBig, 1);
  assert.deepEqual(urls(rankStreams([big, small, unknown], profile({ maxSizeGb: 3, skipUnknownSize: true }))), [small.url]);
  assert.deepEqual(urls(rankStreams([small, big], profile({ minSizeGb: 2, maxSizeGb: null }))), [big.url], 'a floor too');
});

test('resolution range, source types and seeders', () => {
  const uhd = stream({ resolution: '4K', sizeBytes: 2 * GB });
  const hd = stream({ resolution: '1080p' });
  const sd = stream({ resolution: '480p' });
  const cam = stream({ resolution: 'CAM' });
  assert.deepEqual(urls(rankStreams([sd, hd, uhd, cam], profile())), [uhd.url, hd.url, sd.url], 'best picture first, never a CAM');
  assert.deepEqual(urls(rankStreams([sd, hd, uhd], profile({ maxResolution: '1080p' }))), [hd.url, sd.url]);
  assert.deepEqual(urls(rankStreams([sd, hd, uhd], profile({ minResolution: '1080p' }))), [uhd.url, hd.url]);
  const seeded = stream({ protocol: 'torrent', seeders: 50, url: 'magnet:?xt=urn:btih:a' });
  const dead = stream({ protocol: 'torrent', seeders: 0, url: 'magnet:?xt=urn:btih:b' });
  const quiet = stream({ protocol: 'torrent', seeders: null, url: 'magnet:?xt=urn:btih:c' });
  assert.deepEqual(urls(rankStreams([dead, seeded, quiet], profile({ minSeeders: 3 }))).sort(), [seeded.url, quiet.url].sort(), 'a torrent that does not say is kept');
  assert.deepEqual(urls(rankStreams([seeded, hd], profile({ protocols: ['http'] }))), [hd.url]);
});

test('broken links are never picked', () => {
  const page = stream({ linkKind: 'page' });
  const dead = stream({ linkKind: 'unreachable' });
  const dash = stream({ protocol: 'dash' });
  const ok = stream();
  const r = rankStreams([page, dead, dash, ok], profile());
  assert.deepEqual(urls(r), [ok.url]);
  assert.equal(r.rejected.broken, 3);
});

test('languages: preferred ones rank first, "only" drops streams without the audio asked for', () => {
  const jp = stream({ languages: ['Japanese'], sizeBytes: 1 * GB });
  const en = stream({ languages: ['English'], sizeBytes: 2 * GB });
  const none = stream({ languages: [], sizeBytes: 3 * GB });
  assert.equal(rankStreams([en, jp, none], profile({ languages: ['Japanese'] })).picks[0], jp);
  const strict = rankStreams([en, jp, none], profile({ languages: ['Japanese'], onlyLanguages: true }));
  assert.deepEqual(urls(strict), [jp.url], 'a stream that names no language cannot be shown to have the audio');
  assert.equal(strict.rejected.language, 1);
  assert.equal(strict.rejected.unlabeled, 1);
  const multi = stream({ languages: ['Multi audio'], sizeBytes: 1 * GB });
  const dual = stream({ languages: ['Dual audio'], sizeBytes: 1 * GB });
  const strict2 = rankStreams([multi, dual], profile({ languages: ['Hindi'], onlyLanguages: true }));
  assert.deepEqual(urls(strict2), [multi.url], 'multi audio may carry it; dual audio does not say which');
  assert.match(explainRejections(rankStreams([en, none], profile({ languages: ['Hindi'], onlyLanguages: true })), profile({ languages: ['Hindi'], onlyLanguages: true })), /1 in other languages, 1 that do not name/);
});

test('prefer and avoid terms, size preference, consistency and tried links', () => {
  const a = stream({ title: 'Show S01E01 [SubsPlease] 1080p', provider: 'A', sizeBytes: 1.2 * GB });
  const b = stream({ title: 'Show S01E01 [Other] 1080p', provider: 'B', sizeBytes: 0.9 * GB });
  const hard = stream({ title: 'Show S01E01 HARDSUB 1080p', provider: 'B', sizeBytes: 0.5 * GB });
  assert.equal(rankStreams([b, a], profile({ preferTerms: ['subsplease'] })).picks[0], a, 'case does not matter');
  assert.deepEqual(urls(rankStreams([hard, b], profile({ avoidTerms: ['hardsub'] }))), [b.url]);
  assert.equal(rankStreams([a, b], profile({ prefer: 'size' })).picks[0], b, 'smallest file within the limits');
  assert.equal(rankStreams([a, b], profile(), { anchorProvider: 'B' }).picks[0], b, 'same source as the first episode');
  assert.equal(rankStreams([a, b], profile({ consistent: false }), { anchorProvider: 'B' }).picks[0], a);
  assert.deepEqual(urls(rankStreams([a, b], profile(), { tried: new Set([a.url]) })), [b.url]);
});

test('retry waits grow from the base to six times it', () => {
  const mins = [1, 2, 3, 4, 5, 6, 9].map((k) => retryDelayMs(k, 5) / 60_000);
  assert.deepEqual(mins, [5, 10, 20, 30, 30, 30, 30]);
});

// ── the engine ────────────────────────────────────────────────────────────

interface Rig {
  svc: BatchService;
  dir: string;
  clock: { t: number };
  created: DownloadBody[];
  removed: string[];
  tasks: Map<string, string>;
  searches: { season: number; episode: number }[];
  results: Map<string, Stream[]>;
  close(): Promise<void>;
}

async function rig(dir?: string): Promise<Rig> {
  const d = dir ?? (await mkdtemp(join(tmpdir(), 'aether-batch-')));
  const r = { clock: { t: Date.parse('2026-01-01T00:00:00Z') }, created: [] as DownloadBody[], removed: [] as string[], tasks: new Map<string, string>(), searches: [] as { season: number; episode: number }[], results: new Map<string, Stream[]>() };
  let next = 0;
  const deps: BatchDeps = {
    gopeed: { configured: true, list: async (ids) => (ids ?? [...r.tasks.keys()]).filter((id) => r.tasks.has(id)).map((id) => ({ id, status: r.tasks.get(id) }) as never) },
    transfers: {
      create: async (body) => {
        r.created.push(body);
        const taskId = `t${next++}`;
        r.tasks.set(taskId, 'running');
        return { taskId, path: '/x' };
      },
      action: async (id) => {
        r.removed.push(id);
        r.tasks.delete(id);
      },
    },
    search: async (q) => {
      r.searches.push({ season: q.season as number, episode: q.episode as number });
      return r.results.get(`${q.season}:${q.episode}`) ?? [];
    },
    now: () => r.clock.t,
  };
  const svc = await BatchService.open(d, deps);
  return { svc, dir: d, ...r, close: async () => {
      await svc.close();
      if (!dir) await rm(d, { recursive: true, force: true });
    },
  } as Rig;
}

const body = (items: [number, number][], over: Partial<BatchProfile> = {}) => ({
  tmdbId: 1399,
  title: 'Show',
  year: '2011',
  items: items.map(([season, episode]) => ({ season, episode, title: `Ep ${episode}` })),
  profile: profile(over),
});
const settle = async (r: Rig) => {
  await r.svc.tick();
  await r.svc.idle();
};

test('a batch finds, sends and finishes each episode on its own', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set('1:1', [stream({ url: 'https://a/1.mkv', provider: 'A' })]);
  r.results.set('1:2', [stream({ url: 'https://a/2.mkv', provider: 'A' })]);
  const batch = await r.svc.create(body([[1, 1], [1, 2]]));
  await r.svc.idle();
  await settle(r);
  assert.deepEqual(r.created.map((c) => [c.media.season, c.media.episode, c.stream.url]), [[1, 1, 'https://a/1.mkv'], [1, 2, 'https://a/2.mkv']]);
  assert.deepEqual(r.svc.get(batch.id).items.map((i) => i.state), ['downloading', 'downloading']);
  for (const id of r.tasks.keys()) r.tasks.set(id, 'done');
  await settle(r);
  const done = r.svc.get(batch.id);
  assert.equal(done.status, 'done');
  assert.deepEqual(done.items.map((i) => i.state), ['done', 'done']);
});

test('with no working link it waits, then keeps trying until one turns up', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set('1:1', [stream({ linkKind: 'page' }), stream({ linkKind: 'unreachable' })]);
  const batch = await r.svc.create(body([[1, 1]], { retry: { everyMinutes: 5, maxAttempts: null } }));
  await r.svc.idle();
  await settle(r);
  let item = r.svc.get(batch.id).items[0]!;
  assert.equal(item.state, 'waiting');
  assert.equal(item.attempts, 1);
  assert.match(item.note, /2 broken links/);
  assert.match(item.note, /5 min/);
  assert.equal(r.created.length, 0);

  // Too early: nothing is searched again.
  r.clock.t += 4 * 60_000;
  await settle(r);
  assert.equal(r.searches.length, 1);

  // Still broken after the first wait: it waits twice as long.
  r.clock.t += 2 * 60_000;
  await settle(r);
  assert.equal(r.searches.length, 2);
  item = r.svc.get(batch.id).items[0]!;
  assert.equal(item.attempts, 2);
  assert.match(item.note, /10 min/);

  // A provider finally has a working link.
  r.results.set('1:1', [stream({ url: 'https://good/1.mkv' })]);
  r.clock.t += 11 * 60_000;
  await settle(r);
  assert.equal(r.created.at(-1)?.stream.url, 'https://good/1.mkv');
  assert.equal(r.svc.get(batch.id).items[0]!.state, 'downloading');
});

test('a download that errors is replaced by the next best link, never the same one twice', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  const best = stream({ url: 'https://bad/1.mkv', resolution: '4K', sizeBytes: 2 * GB });
  const next = stream({ url: 'https://ok/1.mkv', resolution: '1080p' });
  r.results.set('1:1', [next, best]);
  const batch = await r.svc.create(body([[1, 1]]));
  await r.svc.idle();
  await settle(r);
  assert.equal(r.created[0]?.stream.url, 'https://bad/1.mkv');

  r.tasks.set('t0', 'error');
  await settle(r);
  assert.deepEqual(r.removed, ['t0'], 'the failed task is cleared');
  await settle(r);
  assert.equal(r.created[1]?.stream.url, 'https://ok/1.mkv');
  assert.equal(r.svc.get(batch.id).items[0]!.state, 'downloading');
});

test('a size limit keeps an episode waiting rather than taking a file that is too big', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set('1:1', [stream({ sizeBytes: 12 * GB, size: '12 GB' })]);
  const batch = await r.svc.create(body([[1, 1]], { maxSizeGb: 3 }));
  await r.svc.idle();
  await settle(r);
  const item = r.svc.get(batch.id).items[0]!;
  assert.equal(item.state, 'waiting');
  assert.match(item.note, /1 over 3 GB/);
  assert.equal(r.created.length, 0);
});

test('maxAttempts gives up, and Retry starts the episode afresh', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  const batch = await r.svc.create(body([[1, 1]], { retry: { everyMinutes: 1, maxAttempts: 2 } }));
  await r.svc.idle();
  await settle(r);
  r.clock.t += 5 * 60_000;
  await settle(r);
  let b = r.svc.get(batch.id);
  assert.equal(b.items[0]!.state, 'failed');
  assert.equal(b.status, 'done');
  r.results.set('1:1', [stream({ url: 'https://late/1.mkv' })]);
  b = await r.svc.action(batch.id, 'retry');
  assert.equal(b.status, 'running');
  await r.svc.idle();
  await settle(r);
  assert.equal(r.svc.get(batch.id).items[0]!.state, 'downloading');
});

test('pause stops new work, cancel skips what has not started, duplicates are skipped', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set('1:1', [stream()]);
  const first = await r.svc.create(body([[1, 1]]));
  await r.svc.action(first.id, 'pause');
  await r.svc.idle();
  r.clock.t += 60_000;
  await settle(r);
  assert.equal(r.svc.get(first.id).status, 'paused');
  const twin = await r.svc.create(body([[1, 1], [1, 2]]));
  assert.deepEqual(twin.items.map((i) => i.state), ['skipped', 'queued'], 'an episode already in a live batch is not queued twice');
  const cancelled = await r.svc.action(twin.id, 'cancel');
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.items[1]!.note, 'Cancelled');
});

test('batches survive a restart, and interrupted work starts over', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  const batch = await r.svc.create(body([[1, 1], [1, 2]]));
  await r.svc.idle();
  await settle(r);
  const again = await rig(r.dir);
  ctx.after(() => again.svc.close());
  const back = again.svc.get(batch.id);
  assert.equal(back.items.length, 2);
  assert.ok(back.items.every((i) => i.state !== 'searching' && i.state !== 'sending'));
  assert.equal(JSON.stringify(back).includes('tried'), false, 'tried links never leave the server');
});

test('the API creates, lists, controls and removes batches, and stores the default profile', async (ctx) => {
  const t = await makeApp();
  ctx.after(() => t.close());
  const payload = body([[1, 1], [1, 2]]);
  let res = await t.app.inject({ method: 'POST', url: '/api/batches', payload: { ...payload, saveAsDefault: true } });
  assert.equal(res.statusCode, 201, res.body);
  const id = res.json().id as string;
  assert.equal(res.json().items.length, 2);
  assert.equal(res.json().profile.maxSizeGb, 3);

  res = await t.app.inject({ url: '/api/batches/defaults' });
  assert.equal(res.json().profile.maxSizeGb, 3);
  assert.equal((await t.app.inject({ url: '/api/batches' })).json().batches.length, 1);
  assert.equal((await t.app.inject({ method: 'POST', url: `/api/batches/${id}/pause` })).json().status, 'paused');
  assert.equal((await t.app.inject({ method: 'POST', url: `/api/batches/${id}/explode` })).statusCode, 400);
  assert.equal((await t.app.inject({ method: 'POST', url: '/api/batches', payload: { ...payload, items: [] } })).statusCode, 400, 'a batch needs episodes');
  assert.equal((await t.app.inject({ method: 'POST', url: '/api/batches', payload: { ...payload, profile: { ...payload.profile, protocols: [] } } })).statusCode, 400, 'at least one source type');
  assert.equal((await t.app.inject({ method: 'DELETE', url: `/api/batches/${id}` })).statusCode, 200);
  assert.equal((await t.app.inject({ url: '/api/batches' })).json().batches.length, 0);
});

// ── films ─────────────────────────────────────────────────────────────────

const film = (over: Partial<BatchProfile> = {}, tmdbId = 603) => ({
  kind: 'movie' as const,
  tmdbId,
  title: 'The Matrix',
  year: '1999',
  items: [{ season: 0, episode: 0, title: 'The Matrix' }],
  profile: { ...DEFAULT_MOVIE_PROFILE, ...over },
});
/** The rig keys search results by season:episode, and a film has neither. */
const FILM = 'undefined:undefined';

test('a film is searched and sent as a film, and finishes like an episode', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set(FILM, [stream({ url: 'https://a/matrix.mkv', sizeBytes: 5 * GB, size: '5 GB' })]);
  const b = await r.svc.create(film());
  assert.equal(b.kind, 'movie');
  await r.svc.idle();
  await settle(r);
  assert.deepEqual(r.created.map((c) => c.media), [{ type: 'movie', tmdbId: 603, title: 'The Matrix', year: '1999' }], 'no season or episode');
  assert.deepEqual(r.searches, [{ season: undefined, episode: undefined }]);
  for (const id of r.tasks.keys()) r.tasks.set(id, 'done');
  await settle(r);
  assert.equal(r.svc.get(b.id).status, 'done');
});

test('a film is one download, and does not clash with a series of the same TMDB number', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  await assert.rejects(r.svc.create({ ...film(), items: [{ season: 0, episode: 0, title: 'a' }, { season: 0, episode: 1, title: 'b' }] }), /one download/);
  const show = await r.svc.create({ ...body([[0, 0]]), tmdbId: 603 });
  const movie = await r.svc.create(film());
  assert.notEqual(r.svc.get(show.id).items[0]?.state, 'skipped');
  assert.notEqual(movie.items[0]?.state, 'skipped', 'a series 603 is not film 603');
  const again = await r.svc.create(film());
  assert.equal(again.items[0]?.state, 'skipped', 'but the same film twice is');
});

test('when only the size limit is in the way it says how far to raise it, and raising it lets the film through', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set(FILM, [
    stream({ url: 'https://a/big.mkv', sizeBytes: 15 * GB, size: '15 GB', resolution: '4K' }),
    stream({ url: 'https://a/mid.mkv', sizeBytes: 6.14 * GB, size: '6.1 GB' }),
  ]);
  const b = await r.svc.create(film({ maxSizeGb: 4 }));
  await r.svc.idle();
  await settle(r);
  let item = r.svc.get(b.id).items[0]!;
  assert.equal(item.state, 'waiting');
  assert.equal(item.suggestGb, 6.2, 'the smallest limit that lets something through, rounded up to a tenth');
  assert.equal(r.created.length, 0);

  const after = await r.svc.raiseSizeLimit(b.id, 6.2);
  assert.equal(after.profile.maxSizeGb, 6.2);
  await r.svc.idle();
  await settle(r);
  item = r.svc.get(b.id).items[0]!;
  assert.equal(item.state, 'downloading');
  assert.equal(item.suggestGb, null);
  assert.equal(r.created[0]?.stream.url, 'https://a/mid.mkv', 'the 15 GB one is still over the new limit');
});

test('no suggestion when the size limit is not what rules everything out', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  r.results.set(FILM, [stream({ resolution: '480p', sizeBytes: 1 * GB })]);
  const b = await r.svc.create(film({ minResolution: '1080p', maxSizeGb: 4 }));
  await r.svc.idle();
  await settle(r);
  assert.equal(r.svc.get(b.id).items[0]?.suggestGb, null);
});

test('films and series keep their own default rules', async (ctx) => {
  const r = await rig();
  ctx.after(r.close);
  assert.equal(r.svc.getDefaults('tv').maxSizeGb, 3);
  assert.equal(r.svc.getDefaults('movie').maxSizeGb, 8, 'a film is bigger than an episode');
  await r.svc.create({ ...film({ maxSizeGb: 20, languages: ['Hindi'] }), saveAsDefault: true });
  assert.equal(r.svc.getDefaults('movie').maxSizeGb, 20);
  assert.equal(r.svc.getDefaults('tv').maxSizeGb, 3, 'the series default is untouched');
  await r.svc.close();
  const again = await rig(r.dir);
  ctx.after(again.close);
  assert.deepEqual(again.svc.getDefaults('movie').languages, ['Hindi'], 'saved across a restart');
  assert.equal(again.svc.getDefaults('tv').maxSizeGb, 3);
});

test('batches saved before films existed load as series batches', async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), 'aether-batch-old-'));
  ctx.after(() => rm(dir, { recursive: true, force: true }));
  const old = { id: 'b-old', tmdbId: 1, title: 'Old', year: null, createdAt: new Date().toISOString(), status: 'running', profile: DEFAULT_BATCH_PROFILE, anchor: null, items: [{ season: 1, episode: 1, title: 'x', state: 'waiting', attempts: 1, nextAt: null, taskId: null, chosen: null, note: 'later' }] };
  await writeFile(join(dir, 'batches.json'), JSON.stringify([old]));
  const r = await rig(dir);
  ctx.after(r.close);
  const [b] = r.svc.list();
  assert.equal(b?.kind, 'tv');
  assert.equal(b?.items[0]?.suggestGb, null);
});

test('the API serves both default profiles and a size-limit change', async (ctx) => {
  const t = await makeApp();
  ctx.after(async () => (await t.ctx.batches.close(), t.close()));
  const defaults = (await t.app.inject('/api/batches/defaults')).json();
  assert.equal(defaults.profile.maxSizeGb, 3);
  assert.equal(defaults.movie.maxSizeGb, 8);
  const made = await t.app.inject({ method: 'POST', url: '/api/batches', payload: film({ maxSizeGb: 4 }) });
  assert.equal(made.statusCode, 201);
  assert.equal(made.json().kind, 'movie');
  const id = made.json().id as string;
  const raised = await t.app.inject({ method: 'POST', url: `/api/batches/${id}/size-limit`, payload: { gb: 9.5 } });
  assert.equal(raised.json().profile.maxSizeGb, 9.5);
  assert.equal((await t.app.inject({ method: 'POST', url: `/api/batches/${id}/size-limit`, payload: { gb: 0 } })).statusCode, 400);
});

test('provider filter restricts ranking, keeps credited duplicates, and explains rejections', () => {
  const hd = stream({ provider: 'HdHub', url: 'https://cdn.example/hd.mkv' });
  const other = stream({ provider: 'Torrentio', url: 'magnet:?xt=urn:btih:abc', protocol: 'torrent' });
  const shared = stream({ provider: 'Other', alsoFrom: ['HdHub'], url: 'https://cdn.example/shared.mkv' });
  const p = profile({ providers: ['hdhub'] });
  const ranked = rankStreams([other, hd, shared], p);
  assert.deepEqual(urls(ranked), [hd.url, shared.url]);
  assert.equal(ranked.rejected.provider, 1);
  assert.match(explainRejections(rankStreams([other], p), p), /1 from other providers/);
  assert.deepEqual(urls(rankStreams([other, hd], profile({ providers: [] }))), [hd.url, other.url], 'empty list allows every provider');
});

test('a batch passes its selected providers to search and ignores other providers', async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), 'aether-batch-prov-'));
  ctx.after(() => rm(dir, { recursive: true, force: true }));
  const seenProviders: (readonly string[] | undefined)[] = [];
  const svc = await BatchService.open(dir, {
    gopeed: { configured: true, list: async () => [] },
    transfers: { create: async () => ({ taskId: 't1' } as never), action: async () => {} },
    search: async (_q, _sig, providers) => {
      seenProviders.push(providers);
      return [
        stream({ provider: 'Torrentio', url: 'https://cdn.example/wrong.mkv' }),
        stream({ provider: 'HdHub', url: 'https://cdn.example/right.mkv' }),
      ];
    },
  });
  ctx.after(() => svc.close());
  const b = await svc.create({
    tmdbId: 220542,
    title: 'The Apothecary Diaries',
    year: '2023',
    items: [{ season: 1, episode: 4, title: 'The Threat' }],
    profile: profile({ providers: ['HdHub'] }),
  });
  await svc.tick();
  await svc.idle();
  assert.deepEqual(seenProviders, [['HdHub']]);
  assert.equal(svc.get(b.id).items[0]?.chosen?.provider, 'HdHub');
});

test('runStreams only runs the requested providers', async () => {
  const fake = (id: string, name: string, fallbacks: string[] = []): RunnableProvider => ({
    kind: 'stremio',
    key: `https://example.test/${id}/manifest.json:${id}`,
    id,
    name,
    manifestUrl: `https://example.test/${id}/manifest.json`,
    addon: { id, name, types: ['tv'], idPrefixes: ['tt'], hasStreams: true } as never,
    ...(fallbacks.length ? { fallbacks } : {}),
  });
  const registry = {
    runnable: async () => [fake('hdhub', 'HdHub'), fake('torrentio', 'Torrentio')],
    copy: async () => null,
    noteFound: () => {},
  } as unknown as PluginRegistry;
  const started: { key: string; name: string }[] = [];
  await runStreams(registry, { tmdbId: '220542', type: 'tv', season: 1, episode: 4 }, {
    timeoutMs: 1000,
    signal: AbortSignal.abort(),
    log: { debug() {}, warn() {} },
    providers: ['hdhub'],
    emit: (event, data) => {
      if (event === 'start') started.push(...(data as { providers: { key: string; name: string }[] }).providers);
    },
  });
  assert.deepEqual(started.map((p) => p.name), ['HdHub']);
});

test('series provider pins persist, deduplicate, and clear over the API', async (ctx) => {
  const t = await makeApp();
  ctx.after(async () => (await t.ctx.batches.close(), t.close()));
  assert.deepEqual((await t.app.inject('/api/series/220542/providers')).json(), { providers: [] });
  const saved = await t.app.inject({
    method: 'PUT',
    url: '/api/series/220542/providers',
    payload: { providers: ['HdHub', ' hdhub ', '4KHDHub'] },
  });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json(), { providers: ['HdHub', '4KHDHub'] });
  const reopened = await SeriesProvidersStore.open(join(t.ctx.env.dataDir, 'series-providers.json'));
  assert.deepEqual(reopened.get(220542), ['HdHub', '4KHDHub']);
  const cleared = await t.app.inject({
    method: 'PUT',
    url: '/api/series/220542/providers',
    payload: { providers: [] },
  });
  assert.deepEqual(cleared.json(), { providers: [] });
  assert.deepEqual((await t.app.inject('/api/series/220542/providers')).json(), { providers: [] });
});
