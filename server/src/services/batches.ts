/**
 * Batch downloads for a series or a single film. A batch is a list of episodes (a film is one item) plus a profile (quality, size,
 * languages, sources). The server works through it on its own, so closing the browser changes
 * nothing, and it keeps going until every episode has a working download:
 *
 *   queued → searching → sending → downloading → done
 *               │                       │
 *               └─ nothing usable ──▶ waiting (tries again later, longer each time)
 *                                       └─ the download errors: the link is remembered as bad
 *                                          and the next best link is tried
 *
 * State lives in data/batches.json, so a restart carries on where it stopped.
 */
import { join } from 'node:path';
import {
  DEFAULT_BATCH_PROFILE,
  DEFAULT_MOVIE_PROFILE,
  explainRejections,
  isSettled,
  rankStreams,
  retryDelayMs,
  suggestSizeGb,
  type Batch,
  type BatchAction,
  type BatchItem,
  type BatchProfile,
  type DownloadBody,
  type DownloadCreated,
  type NewBatchBody,
  type BatchKind,
  type LibraryImpact,
  type LibraryRemoval,
  type Stream,
  type StreamQuery,
} from '@aether/shared';
import { HttpError } from '../lib/http.js';
import { readJson, writeJsonAtomic } from '../lib/json-file.js';
import type { GopeedTask } from './gopeed.js';

/** Episodes searched for at once, across every batch. */
const SEARCHES_AT_ONCE = 2;
/** Downloads one batch keeps in flight, so a season does not flood the disk and the hosts. */
const ACTIVE_PER_BATCH = 3;
/** Links tried one after another in a single pass before the episode waits. */
const LINKS_PER_PASS = 5;
const KEEP_FINISHED_MS = 14 * 24 * 60 * 60_000;
const MAX_BATCHES = 50;
const TICK_MS = 5_000;

interface StoredItem extends BatchItem {
  /** Links that failed or were refused. Never sent to the browser: they can carry tokens. */
  tried: string[];
  chosenUrl: string | null;
  chosenProvider: string | null;
}
interface StoredBatch extends Omit<Batch, 'items'> {
  items: StoredItem[];
  /** The provider of the first episode that finished: later episodes prefer it. */
  anchor: string | null;
}

export interface BatchDeps {
  gopeed: { configured: boolean; list(ids?: readonly string[]): Promise<GopeedTask[]> };
  transfers: {
    create(body: DownloadBody): Promise<DownloadCreated>;
    action(id: string, action: 'remove'): Promise<void>;
  };
  /** Runs every provider (or only `providers` when specified) for one episode and returns what they found. */
  search(query: StreamQuery, signal: AbortSignal, providers?: readonly string[]): Promise<Stream[]>;
  log?: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
  now?: () => number;
}

const norm = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The library's delete marks an episode skipped from outside `work`, which TypeScript cannot see. */
const dropped = (i: { state: string; note: string }) => i.state === 'skipped' && i.note === 'Deleted from the library';
const key = (b: { id: string }, i: { season: number; episode: number }) => `${b.id}:${i.season}:${i.episode}`;
const minutes = (ms: number) => (ms >= 90 * 60_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.max(1, Math.round(ms / 60_000))} min`);

export class BatchService {
  private batches: StoredBatch[] = [];
  private defaults: BatchProfile = DEFAULT_BATCH_PROFILE;
  private movieDefaults: BatchProfile = DEFAULT_MOVIE_PROFILE;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private closed = false;
  private readonly busy = new Set<string>();
  private readonly aborts = new Map<string, AbortController>();
  private saving: Promise<void> = Promise.resolve();
  /** What is on disk, so an idle tick writes nothing. */
  private written = '';
  private readonly now: () => number;
  private readonly log: NonNullable<BatchDeps['log']>;

  private constructor(
    private readonly file: string,
    private readonly defaultsFile: string,
    private readonly deps: BatchDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? { info() {}, warn() {} };
  }

  static async open(dataDir: string, deps: BatchDeps): Promise<BatchService> {
    const svc = new BatchService(join(dataDir, 'batches.json'), join(dataDir, 'batch-defaults.json'), deps);
    const stored = await readJson<StoredBatch[]>(svc.file, []);
    const cutoff = svc.now() - KEEP_FINISHED_MS;
    for (const b of Array.isArray(stored) ? stored : []) {
      if (!b || !Array.isArray(b.items) || !b.id) continue;
      if ((b.status === 'done' || b.status === 'cancelled') && Date.parse(b.createdAt) < cutoff) continue;
      // Work that was in progress when the process stopped starts over.
      b.kind ??= 'tv';
      for (const i of b.items) {
        i.tried ??= [];
        i.suggestGb ??= null;
        if (i.state === 'searching' || i.state === 'sending') i.state = 'queued';
      }
      svc.batches.push(b);
    }
    svc.written = JSON.stringify(svc.batches);
    const saved = await readJson<{ profile?: BatchProfile; movie?: BatchProfile } | null>(svc.defaultsFile, null);
    const merge = (base: BatchProfile, p: BatchProfile): BatchProfile => ({ ...base, ...p, retry: { ...base.retry, ...p.retry } });
    if (saved?.profile) svc.defaults = merge(DEFAULT_BATCH_PROFILE, saved.profile);
    if (saved?.movie) svc.movieDefaults = merge(DEFAULT_MOVIE_PROFILE, saved.movie);
    return svc;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const c of this.aborts.values()) c.abort();
    this.aborts.clear();
  }

  /** Stops, lets running work wind down, and waits for the last write to land. */
  async close(): Promise<void> {
    this.stop();
    await this.idle();
    await this.save();
  }

  // ── reading ───────────────────────────────────────────────────────────────

  getDefaults(kind: BatchKind = 'tv'): BatchProfile {
    return kind === 'movie' ? this.movieDefaults : this.defaults;
  }

  async setDefaults(profile: BatchProfile, kind: BatchKind = 'tv'): Promise<void> {
    if (kind === 'movie') this.movieDefaults = profile;
    else this.defaults = profile;
    await writeJsonAtomic(this.defaultsFile, { profile: this.defaults, movie: this.movieDefaults });
  }

  list(): Batch[] {
    return [...this.batches].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicBatch);
  }

  get(id: string): Batch {
    return publicBatch(this.find(id));
  }

  private find(id: string): StoredBatch {
    const b = this.batches.find((x) => x.id === id);
    if (!b) throw new HttpError(404, 'NOT_FOUND', 'Batch not found');
    return b;
  }

  // ── changing ──────────────────────────────────────────────────────────────

  async create(body: NewBatchBody): Promise<Batch> {
    if (this.batches.length >= MAX_BATCHES) {
      throw new HttpError(409, 'TOO_MANY_BATCHES', 'Remove some finished batches first');
    }
    const kind: BatchKind = body.kind ?? 'tv';
    if (kind === 'movie' && body.items.length !== 1) throw new HttpError(400, 'BAD_REQUEST', 'A film is one download');
    const open = new Set(
      this.batches
        .filter((b) => b.kind === kind && b.tmdbId === body.tmdbId && (b.status === 'running' || b.status === 'paused'))
        .flatMap((b) => b.items.filter((i) => !isSettled(i.state)).map((i) => `${i.season}:${i.episode}`)),
    );
    const seen = new Set<string>();
    const items: StoredItem[] = [];
    for (const it of body.items) {
      const k = `${it.season}:${it.episode}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const dup = open.has(k);
      items.push({
        season: it.season,
        episode: it.episode,
        title: it.title,
        state: dup ? 'skipped' : 'queued',
        attempts: 0,
        nextAt: null,
        taskId: null,
        chosen: null,
        note: dup ? 'Already in another batch' : '',
        suggestGb: null,
        tried: [],
        chosenUrl: null,
        chosenProvider: null,
      });
    }
    items.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const batch: StoredBatch = {
      id: `b-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      kind,
      tmdbId: body.tmdbId,
      title: body.title,
      year: body.year,
      createdAt: new Date(this.now()).toISOString(),
      status: items.every((i) => isSettled(i.state)) ? 'done' : 'running',
      profile: body.profile,
      items,
      anchor: null,
    };
    this.batches.push(batch);
    if (body.saveAsDefault) await this.setDefaults(body.profile, kind);
    await this.save();
    void this.tick();
    return publicBatch(batch);
  }

  async action(id: string, action: BatchAction): Promise<Batch> {
    const b = this.find(id);
    if (action === 'pause') {
      if (b.status === 'running') b.status = 'paused';
    } else if (action === 'resume') {
      if (b.status === 'paused') b.status = 'running';
    } else if (action === 'cancel') {
      b.status = 'cancelled';
      this.aborts.get(b.id)?.abort();
      this.aborts.delete(b.id);
      for (const i of b.items) {
        // Downloads already handed to Gopeed keep going; remove them from the transfers list.
        if (i.state === 'downloading') continue;
        if (!isSettled(i.state)) {
          i.state = 'skipped';
          i.note = 'Cancelled';
          i.nextAt = null;
        }
      }
    } else {
      for (const i of b.items) if (i.state === 'waiting' || i.state === 'failed') this.reset(i);
      if (b.status === 'done' || b.status === 'paused') b.status = 'running';
    }
    await this.save();
    void this.tick();
    return publicBatch(b);
  }

  /** Moves a batch's size limit up (or off), and tries again what was waiting only because of it. */
  async raiseSizeLimit(id: string, gb: number): Promise<Batch> {
    const b = this.find(id);
    b.profile = { ...b.profile, maxSizeGb: gb };
    for (const i of b.items) if ((i.state === 'waiting' || i.state === 'failed') && i.suggestGb !== null) this.reset(i);
    if (b.status === 'done' && b.items.some((i) => i.state === 'queued')) b.status = 'running';
    await this.save();
    void this.tick();
    return publicBatch(b);
  }

  /** Puts one episode back in the queue: for a failed or skipped one the user wants again. */
  async retryItem(id: string, season: number, episode: number): Promise<Batch> {
    const b = this.find(id);
    const item = b.items.find((i) => i.season === season && i.episode === episode);
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Episode not in this batch');
    if (item.state === 'downloading' || item.state === 'done') return publicBatch(b);
    this.reset(item);
    if (b.status === 'done' || b.status === 'cancelled') b.status = 'running';
    await this.save();
    void this.tick();
    return publicBatch(b);
  }

  async remove(id: string): Promise<void> {
    const b = this.find(id);
    this.aborts.get(b.id)?.abort();
    this.aborts.delete(b.id);
    this.batches = this.batches.filter((x) => x !== b);
    await this.save();
  }

  // ── the library changed ───────────────────────────────────────────────────

  /** Does a removal from the library concern this batch? By TMDB id; by name and year when the folder has none. */
  private concerns(b: StoredBatch, r: LibraryRemoval): boolean {
    if (r.type !== b.kind) return false;
    if (r.tmdbId !== null) return b.tmdbId === r.tmdbId;
    return norm(b.title) === norm(r.name) && (!b.year || !r.year || b.year === r.year);
  }

  /** The episodes of a batch that a removal took away or made pointless to fetch. */
  private affected(b: StoredBatch, r: LibraryRemoval): StoredItem[] {
    if (r.whole) return b.items;
    return b.items.filter((i) => r.seasons.includes(i.season) || r.episodes.some((e) => e.season === i.season && e.episode === i.episode));
  }

  /** What a delete would stop: episodes still waiting to be fetched, per batch. */
  libraryImpact(removals: readonly LibraryRemoval[]): LibraryImpact {
    const batches: LibraryImpact['batches'] = [];
    for (const b of this.batches) {
      const pending = new Set<StoredItem>();
      for (const r of removals) if (this.concerns(b, r)) for (const i of this.affected(b, r)) if (!isSettled(i.state)) pending.add(i);
      if (pending.size > 0) batches.push({ id: b.id, title: b.title, pending: pending.size });
    }
    return { batches, pendingEpisodes: batches.reduce((n, x) => n + x.pending, 0) };
  }

  /**
   * Files were deleted from the library: stop fetching what is no longer wanted, and say so on
   * the rest. A whole title takes its batch with it; episodes and seasons are marked deleted
   * (and can be asked for again with Retry). Returns how many episodes were touched.
   */
  async libraryRemoved(removals: readonly LibraryRemoval[]): Promise<number> {
    let touched = 0;
    let changed = false;
    for (const b of [...this.batches]) {
      const hit = removals.filter((r) => this.concerns(b, r));
      if (hit.length === 0) continue;
      const whole = hit.some((r) => r.whole);
      const items = new Set(hit.flatMap((r) => this.affected(b, r)));
      for (const i of items) {
        // A download still running was refused by the delete itself; only settled or waiting ones get here.
        if (i.state === 'downloading') continue;
        touched++;
        i.state = 'skipped';
        i.note = 'Deleted from the library';
        i.nextAt = null;
        i.taskId = null;
      }
      changed = true;
      if (whole) {
        this.aborts.get(b.id)?.abort();
        this.aborts.delete(b.id);
        this.batches = this.batches.filter((x) => x !== b);
      } else if (b.items.every((i) => i.state === 'skipped')) {
        // Nothing of this batch is left on disk or wanted.
        this.aborts.get(b.id)?.abort();
        this.aborts.delete(b.id);
        this.batches = this.batches.filter((x) => x !== b);
      } else {
        this.finishBatches();
      }
    }
    if (changed) await this.save();
    return touched;
  }

  private reset(i: StoredItem): void {
    i.state = 'queued';
    i.attempts = 0;
    i.nextAt = null;
    i.note = '';
    i.suggestGb = null;
    i.tried = [];
  }

  // ── working ───────────────────────────────────────────────────────────────

  /** One pass: settle finished downloads, then start whatever is due. Public for tests. */
  async tick(): Promise<void> {
    if (this.ticking || this.closed) return;
    this.ticking = true;
    try {
      await this.reconcile();
      this.dispatch();
      this.finishBatches();
      await this.save();
    } catch (err) {
      this.log.warn({ err }, 'batch pass failed');
    } finally {
      this.ticking = false;
    }
  }

  /** Waits for the work a tick started (tests). */
  async idle(): Promise<void> {
    // A pass that is still saving counts too: a tick asked for meanwhile would return without running.
    while (this.busy.size > 0 || this.ticking) await new Promise((r) => setTimeout(r, 5));
  }

  /** Checks the downloads Gopeed holds for episodes in `downloading`. */
  private async reconcile(): Promise<void> {
    const watching = this.batches.flatMap((b) => b.items.filter((i) => i.state === 'downloading' && i.taskId).map((i) => ({ b, i })));
    if (watching.length === 0 || !this.deps.gopeed.configured) return;
    let tasks: GopeedTask[];
    try {
      tasks = await this.deps.gopeed.list(watching.map((w) => w.i.taskId as string));
    } catch (err) {
      this.log.warn({ err }, 'batches: Gopeed poll failed');
      return;
    }
    const byId = new Map(tasks.map((t) => [t.id, t]));
    for (const { b, i } of watching) {
      const task = byId.get(i.taskId as string);
      if (!task) {
        i.state = 'skipped';
        i.note = 'Removed from Gopeed';
      } else if (task.status === 'done') {
        i.state = 'done';
        i.note = '';
        b.anchor ??= i.chosenProvider;
      } else if (task.status === 'error') {
        // The link looked fine and then failed. Remember it, clear the task, and take the next best.
        if (i.chosenUrl) i.tried.push(i.chosenUrl);
        await this.deps.transfers.action(i.taskId as string, 'remove').catch(() => {});
        i.taskId = null;
        this.fail(b, i, `The download of ${i.chosen?.provider ?? 'that link'} failed, so another link is being tried`, 0);
      }
    }
  }

  private dispatch(): void {
    const now = this.now();
    let searching = [...this.busy].length;
    for (const b of this.batches) {
      if (b.status !== 'running') continue;
      let active = b.items.filter((i) => i.state === 'downloading' || i.state === 'sending' || i.state === 'searching').length;
      for (const i of b.items) {
        if (searching >= SEARCHES_AT_ONCE || active >= ACTIVE_PER_BATCH) break;
        if (this.busy.has(key(b, i))) continue;
        const due = i.state === 'queued' || (i.state === 'waiting' && (!i.nextAt || Date.parse(i.nextAt) <= now));
        if (!due) continue;
        searching++;
        active++;
        void this.work(b, i);
      }
    }
  }

  private finishBatches(): void {
    for (const b of this.batches) if (b.status === 'running' && b.items.every((i) => isSettled(i.state))) b.status = 'done';
  }

  private abortFor(b: StoredBatch): AbortController {
    let c = this.aborts.get(b.id);
    if (!c || c.signal.aborted) {
      c = new AbortController();
      this.aborts.set(b.id, c);
    }
    return c;
  }

  /** Finds streams for one episode and sends the best one that fits the profile. */
  private async work(b: StoredBatch, i: StoredItem): Promise<void> {
    const k = key(b, i);
    this.busy.add(k);
    const signal = this.abortFor(b).signal;
    i.state = 'searching';
    try {
      const streams = await this.deps.search(
        b.kind === 'movie' ? { tmdbId: String(b.tmdbId), type: 'movie' } : { tmdbId: String(b.tmdbId), type: 'tv', season: i.season, episode: i.episode },
        signal,
        b.profile.providers,
      );
      if (signal.aborted || b.status !== 'running' || !this.batches.includes(b)) {
        if (!isSettled(i.state)) i.state = 'queued';
        return;
      }
      const ranked = rankStreams(streams, b.profile, { tried: new Set(i.tried), anchorProvider: b.anchor });
      let lastError = '';
      if (dropped(i)) return;
      for (const stream of ranked.picks.slice(0, LINKS_PER_PASS)) {
        if (signal.aborted || dropped(i)) break;
        i.state = 'sending';
        try {
          const created = await this.deps.transfers.create({
            media:
              b.kind === 'movie'
                ? { type: 'movie', tmdbId: b.tmdbId, title: b.title, year: b.year }
                : { type: 'tv', tmdbId: b.tmdbId, title: b.title, year: b.year, season: i.season, episode: i.episode },
            stream: toDownloadStream(stream),
          });
          if (dropped(i)) {
            // The episode was deleted from the library while this was being sent.
            await this.deps.transfers.action(created.taskId, 'remove').catch(() => {});
            return;
          }
          i.taskId = created.taskId;
          i.chosenUrl = stream.url;
          i.chosenProvider = stream.provider;
          i.chosen = { name: stream.title || stream.name, resolution: stream.resolution, size: stream.size, provider: stream.provider };
          i.state = 'downloading';
          i.nextAt = null;
          i.note = '';
          i.suggestGb = null;
          return;
        } catch (err) {
          i.tried.push(stream.url);
          lastError = err instanceof Error ? err.message : 'send failed';
        }
      }
      this.fail(b, i, ranked.picks.length > 0 ? `${ranked.picks.length} links, none could be sent: ${lastError}` : explainRejections(ranked, b.profile));
      // If only the size limit is in the way, say how far it would have to move.
      i.suggestGb = ranked.picks.length === 0 ? suggestSizeGb(streams, b.profile, { tried: new Set(i.tried), anchorProvider: b.anchor }) : null;
    } catch (err) {
      if (signal.aborted) {
        if (!isSettled(i.state)) i.state = 'queued';
      } else {
        this.fail(b, i, `Search failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    } finally {
      this.busy.delete(k);
      this.finishBatches();
      void this.save();
    }
  }

  /** An attempt came to nothing: wait and try again, or give up when the profile says so. */
  private fail(b: StoredBatch, i: StoredItem, reason: string, delayMs?: number): void {
    if (dropped(i)) return;
    i.attempts++;
    const max = b.profile.retry.maxAttempts;
    if (max !== null && i.attempts >= max) {
      i.state = 'failed';
      i.nextAt = null;
      i.note = `${reason}. Gave up after ${i.attempts} tries.`;
      return;
    }
    const wait = delayMs ?? retryDelayMs(i.attempts, b.profile.retry.everyMinutes);
    i.state = 'waiting';
    i.nextAt = new Date(this.now() + wait).toISOString();
    i.note = wait > 0 ? `${reason}. Trying again in ${minutes(wait)}.` : `${reason}.`;
  }

  private save(): Promise<void> {
    this.saving = this.saving
      .catch(() => {})
      .then(async () => {
        const text = JSON.stringify(this.batches);
        // Nothing changed since the last write (or since the file was read): leave the disk alone.
        if (text === this.written) return;
        await writeJsonAtomic(this.file, this.batches);
        this.written = text;
      })
      .catch((err: unknown) => this.log.warn({ err }, 'could not save batches.json'));
    return this.saving;
  }
}

const publicBatch = (b: StoredBatch): Batch => ({
  id: b.id,
  kind: b.kind,
  tmdbId: b.tmdbId,
  title: b.title,
  year: b.year,
  createdAt: b.createdAt,
  status: b.status,
  profile: b.profile,
  items: b.items.map(({ tried: _t, chosenUrl: _u, chosenProvider: _p, ...i }) => i),
});

function toDownloadStream(s: Stream): DownloadBody['stream'] {
  return {
    url: s.url,
    protocol: s.protocol,
    headers: s.headers,
    title: s.title.slice(0, 2000),
    name: s.name.slice(0, 500),
    linkKind: s.linkKind,
    pageUrl: s.pageUrl,
    fileIdx: s.fileIdx,
  };
}
