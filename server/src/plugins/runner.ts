import type { Stream, StreamEvents, StreamQuery } from '@aether/shared';
import { LinkChecker } from './link-check.js';
import { dedupeKey, normalizeResults } from './normalize.js';
import type { NuvioRunnable, PluginRegistry, RunnableProvider } from './registry.js';
import { ProviderTimeoutError, errorMessage, runProvider, type ProviderLogger } from './sandbox.js';
import { addonBase, fetchStremioStreams, stremioId } from './stremio.js';

export type Emit = <K extends keyof StreamEvents>(event: K, data: StreamEvents[K]) => void;

/**
 * Streams kept per provider and resolution. Torrent addons answer with hundreds of results
 * (Torrentio: ~500 for a popular film); their own ranking puts the best first, so the top of
 * each resolution is kept and the list stays usable on a phone.
 */
const MAX_PER_RESOLUTION = 25;

/**
 * Providers running at once (PROVIDER_CONCURRENCY). Every scraper gets its own sandbox and
 * its own requests. The default setup (~30 providers) runs all at once; with hundreds enabled
 * (NuvioHub's 15 repos hold 255) the rest queue, which keeps the event loop responsive: 64 at
 * a time timed out less than all at once. Each provider's timeout starts when it starts.
 */
export const MAX_CONCURRENT_PROVIDERS = 64;

/** How long checks of direct links may run on after the last provider answers. */
const CHECK_GRACE_MS = 6_000;

export interface RunOptions {
  timeoutMs: number;
  signal: AbortSignal;
  log: ProviderLogger;
  emit: Emit;
  /** The title's IMDb id, looked up only when a Stremio addon needs it. */
  imdbId?: () => Promise<string | null>;
  /** Providers running at once (tests lower it). */
  concurrency?: number;
  /** Limit this run to these providers (names, ids or keys, matched case-insensitively). */
  providers?: readonly string[];
}

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

/**
 * Runs every enabled provider for the query at once, whatever its source (Nuvio scrapers in the
 * sandbox, Stremio addons over HTTP), and emits each outcome as it lands.
 *
 * Streams are deduplicated across sources: the same torrent or the same link from a later
 * provider is credited to the stream already shown (`stream:also`) instead of repeated.
 * Direct links are checked meanwhile for their exact size and whether they are really files.
 */
export async function runStreams(registry: PluginRegistry, query: StreamQuery, opts: RunOptions): Promise<StreamEvents['done']> {
  const started = performance.now();
  const allProviders = await registry.runnable(query.type);
  const wanted = new Set((opts.providers ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean));
  const providers =
    wanted.size === 0
      ? allProviders
      : allProviders.filter(
          (p) =>
            wanted.has(p.name.toLowerCase()) ||
            wanted.has(p.id.toLowerCase()) ||
            wanted.has(p.key.toLowerCase()) ||
            (p.kind === 'nuvio' &&
              p.fallbacks.some((fk) => wanted.has(fk.toLowerCase()) || wanted.has((fk.split(':').pop() ?? '').toLowerCase()))),
        );
  opts.emit('start', { providers: providers.map((p) => ({ key: p.key, name: p.name })), timeoutMs: opts.timeoutMs });

  const checker = new LinkChecker({ signal: opts.signal, emit: (d) => opts.emit('stream:check', d) });
  const shown = new Map<string, Stream>();
  let imdb: Promise<string | null> | undefined;
  const imdbId = () => (imdb ??= (opts.imdbId?.() ?? Promise.resolve(null)).catch(() => null));
  let total = 0;
  let answered = 0;
  let failed = 0;
  let timedOut = 0;

  const runNuvio = async (p: NuvioRunnable): Promise<Stream[]> => {
    const raw = await runProvider(
      p.script,
      { tmdbId: query.tmdbId, mediaType: query.type, season: query.season, episode: query.episode },
      { providerId: p.id, settings: p.settings, timeoutMs: opts.timeoutMs, signal: opts.signal, log: opts.log },
    );
    return normalizeResults(raw, p.key, p.name);
  };

  /**
   * Runs a scraper and, when it finds nothing (no streams, an error or a timeout), the other
   * repos' copies of it in turn, each with its own timeout. The first copy to find streams
   * answers, and is tried first from the next search on.
   */
  const runCopies = async (p: NuvioRunnable): Promise<Stream[]> => {
    let answered = false;
    let failure: unknown = null;
    for (let i = 0; i <= p.fallbacks.length && !opts.signal.aborted; i++) {
      const copy = i === 0 ? p : await registry.copy(p.fallbacks[i - 1]!);
      if (!copy) continue;
      try {
        const found = await runNuvio(copy);
        if (found.length > 0) {
          registry.noteFound(copy.key);
          if (copy !== p) opts.log.debug(`[${p.id}] found nothing; the copy ${copy.key} answered instead`);
          return found;
        }
        answered = true;
      } catch (err) {
        failure ??= err;
      }
    }
    // An answer with no streams is the outcome to show; otherwise the first failure.
    if (answered || failure === null) return [];
    throw failure;
  };

  const fetchOne = async (p: RunnableProvider): Promise<Stream[]> => {
    if (p.kind === 'nuvio') return runCopies(p);
    const id = stremioId(p.addon, query, await imdbId());
    if (!id) throw new Error('needs an IMDb id, and TMDB has none for this title');
    let list: unknown[];
    try {
      list = await fetchStremioStreams(p.manifestUrl, query.type, id, AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs)]));
    } catch (err) {
      if ((err as { name?: string }).name === 'TimeoutError') throw new ProviderTimeoutError(opts.timeoutMs);
      throw err;
    }
    return normalizeResults(list, p.key, p.name);
  };

  const runOne = async (p: RunnableProvider) => {
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    try {
      const found = limitPerResolution(await fetchOne(p));
      if (opts.signal.aborted) return;
      const streams: Stream[] = [];
      for (const s of found) {
        const key = dedupeKey(s);
        const first = shown.get(key);
        if (!first) {
          shown.set(key, s);
          streams.push(s);
        } else if (first.provider !== p.name && !first.alsoFrom.includes(p.name)) {
          first.alsoFrom.push(p.name);
          // A season pack from one source, the episode's file index from another: keep both.
          const fileIdx = first.fileIdx === null && s.fileIdx !== null ? s.fileIdx : undefined;
          if (fileIdx !== undefined) first.fileIdx = fileIdx;
          opts.emit('stream:also', { id: first.id, provider: p.name, ...(fileIdx !== undefined ? { fileIdx } : {}) });
        }
      }
      total += streams.length;
      answered++;
      opts.emit('provider:result', { key: p.key, name: p.name, ms: ms(), streams });
      // An addon's own links are often resolve endpoints (a debrid add, say): only a real
      // download may open them, never a check.
      const own = p.kind === 'stremio' ? hostOf(addonBase(p.manifestUrl)) : null;
      checker.add(own ? streams.filter((s) => hostOf(s.url) !== own) : streams);
    } catch (err) {
      if (opts.signal.aborted) return;
      if (err instanceof ProviderTimeoutError) {
        timedOut++;
        opts.emit('provider:timeout', { key: p.key, name: p.name, ms: ms() });
      } else {
        failed++;
        const message = errorMessage(err);
        opts.emit('provider:error', { key: p.key, name: p.name, ms: ms(), error: message.slice(0, 300) });
      }
    }
  };

  // A fixed pool works through the queue; a closed search starts nothing new.
  let next = 0;
  const worker = async () => {
    while (next < providers.length && !opts.signal.aborted) await runOne(providers[next++] as RunnableProvider);
  };
  const size = Math.max(1, Math.min(opts.concurrency ?? MAX_CONCURRENT_PROVIDERS, providers.length));
  await Promise.all(Array.from({ length: size }, worker));
  await checker.settle(CHECK_GRACE_MS);

  return { total, durationMs: Math.round(performance.now() - started), answered, failed, timedOut };
}

function limitPerResolution(streams: Stream[]): Stream[] {
  const counts = new Map<string, number>();
  return streams.filter((s) => {
    const n = counts.get(s.resolution) ?? 0;
    counts.set(s.resolution, n + 1);
    return n < MAX_PER_RESOLUTION;
  });
}
