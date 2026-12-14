import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJourney, DEFAULT_BATCH_PROFILE, orderJourney, taskStage, type Batch, type BatchItem, type Transfer } from '@aether/shared';

const task = (over: Partial<Transfer> = {}): Transfer => ({
  id: 't1',
  name: 'file.mkv',
  status: 'running',
  protocol: 'http',
  progress: 0.5,
  downloaded: 1,
  total: 2,
  speed: 1,
  etaSeconds: 60,
  path: '/x',
  createdAt: '2026-01-01T00:00:00Z',
  media: null,
  scan: null,
  ...over,
});
const item = (over: Partial<BatchItem> = {}): BatchItem => ({ season: 1, episode: 1, title: 'E', state: 'queued', attempts: 0, nextAt: null, taskId: null, chosen: null, note: '', suggestGb: null, ...over });
const batch = (items: BatchItem[], over: Partial<Batch> = {}): Batch => ({
  id: 'b-1',
  kind: 'tv',
  tmdbId: 10,
  title: 'Orbit Station',
  year: '2024',
  createdAt: '2026-01-02T00:00:00Z',
  status: 'running',
  profile: DEFAULT_BATCH_PROFILE,
  items,
  ...over,
});
const media = (over: object = {}) => ({ type: 'tv' as const, tmdbId: 10, title: 'Orbit Station', year: '2024', season: 1, episode: 1, ...over });

test('a task says where its file is', () => {
  assert.equal(taskStage(task({ status: 'running' })).stage, 'dl');
  assert.equal(taskStage(task({ status: 'pause' })).note, 'Paused');
  assert.equal(taskStage(task({ status: 'wait' })).stage, 'dl');
  assert.equal(taskStage(task({ status: 'error' })).stage, 'need');
  assert.equal(taskStage(task({ status: 'done', scan: 'pending' })).stage, 'land', 'finished, Silo has not scanned it');
  assert.equal(taskStage(task({ status: 'done', scan: 'queued' })).stage, 'silo');
  assert.equal(taskStage(task({ status: 'done', scan: 'failed' })).stage, 'need');
  assert.equal(taskStage(task({ status: 'done', scan: 'skipped' })).stage, 'silo', 'no Silo to wait for: the journey ends');
});

test('a batch is one title with each episode at its own stage', () => {
  const b = batch([
    item({ episode: 1, state: 'done', taskId: 'a' }),
    item({ episode: 2, state: 'downloading', taskId: 'b' }),
    item({ episode: 3, state: 'searching' }),
    item({ episode: 4, state: 'waiting', attempts: 1, note: 'No provider found a stream yet' }),
    item({ episode: 5, state: 'skipped' }),
  ]);
  const tasks = [task({ id: 'a', status: 'done', scan: 'queued' }), task({ id: 'b', status: 'running', etaSeconds: 300 })];
  const [t, ...rest] = buildJourney(tasks, [b]);
  assert.equal(rest.length, 0, 'the tasks belong to the batch, so they are not titles of their own');
  assert.deepEqual(t!.counts, { find: 2, dl: 1, land: 0, silo: 1, need: 0 });
  assert.equal(t!.items.length, 4, 'a skipped episode is not part of the journey');
  assert.equal(t!.lead, 'dl');
  assert.equal(t!.etaSeconds, 300);
  assert.deepEqual(t!.batchIds, ['b-1']);
});

test('a finished episode follows what Silo did with it', () => {
  const b = batch([item({ episode: 1, state: 'done', taskId: 'a' }), item({ episode: 2, state: 'done', taskId: 'gone' })]);
  const [t] = buildJourney([task({ id: 'a', status: 'done', scan: 'pending' })], [b]);
  assert.deepEqual(t!.items.map((i) => i.stage), ['land', 'silo'], 'a task Gopeed forgot counts as finished');
});

test('an episode asks for help after a few tries, or at once when only the size limit is in the way', () => {
  const b = batch([
    item({ episode: 1, state: 'waiting', attempts: 2 }),
    item({ episode: 2, state: 'waiting', attempts: 3 }),
    item({ episode: 3, state: 'waiting', attempts: 1, suggestGb: 6.2, note: 'over 4 GB' }),
    item({ episode: 4, state: 'failed', note: 'Gave up' }),
  ]);
  const [t] = buildJourney([], [b]);
  assert.deepEqual(t!.items.map((i) => i.stage), ['find', 'need', 'need', 'need']);
  assert.equal(t!.lead, 'need');
  assert.equal(t!.items[2]!.suggestGb, 6.2);
});

test('tasks sent by hand group by title, and a film is one item with no episode', () => {
  const tasks = [
    task({ id: 'a', media: media({ episode: 1 }), status: 'done', scan: 'queued' }),
    task({ id: 'b', media: media({ episode: 2 }), status: 'running' }),
    task({ id: 'c', media: { type: 'movie', tmdbId: 603, title: 'The Matrix', year: '1999' }, status: 'running' }),
    task({ id: 'd', name: 'random.iso', status: 'done', scan: 'skipped' }),
  ];
  const titles = buildJourney(tasks, []);
  const show = titles.find((t) => t.kind === 'tv')!;
  assert.deepEqual(show.looseTaskIds, ['a', 'b']);
  assert.deepEqual(show.counts, { find: 0, dl: 1, land: 0, silo: 1, need: 0 });
  const film = titles.find((t) => t.kind === 'movie')!;
  assert.deepEqual([film.items[0]!.season, film.items[0]!.episode], [null, null]);
  const file = titles.find((t) => t.kind === 'file')!;
  assert.equal(file.title, 'random.iso');
  assert.equal(titles.length, 3);
});

test('a film and a series with the same TMDB number stay apart', () => {
  const film = batch([item({ season: 0, episode: 0, state: 'queued' })], { id: 'b-2', kind: 'movie', tmdbId: 10, title: 'Ten' });
  const show = batch([item({ state: 'queued' })]);
  assert.equal(buildJourney([], [film, show]).length, 2);
});

test('batches that have nothing left to show are not titles, and the order puts what needs you first', () => {
  const empty = batch([item({ state: 'skipped' })], { id: 'b-3', tmdbId: 99 });
  assert.deepEqual(buildJourney([], [empty]), []);
  const quiet = batch([item({ state: 'done' })], { id: 'b-4', tmdbId: 1, title: 'Quiet', createdAt: '2026-03-01T00:00:00Z' });
  const stuck = batch([item({ state: 'failed' })], { id: 'b-5', tmdbId: 2, title: 'Stuck', createdAt: '2026-01-01T00:00:00Z' });
  const moving = batch([item({ state: 'downloading' })], { id: 'b-6', tmdbId: 3, title: 'Moving', createdAt: '2026-02-01T00:00:00Z' });
  assert.deepEqual(orderJourney(buildJourney([], [quiet, stuck, moving])).map((t) => t.title), ['Stuck', 'Moving', 'Quiet']);
});
