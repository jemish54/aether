import type { StreamEvents, StreamQuery } from '@aether/shared';
import { normalizeResults } from './normalize.js';
import type { PluginRegistry } from './registry.js';
import { ProviderTimeoutError, errorMessage, runProvider, type ProviderLogger } from './sandbox.js';

export type Emit = <K extends keyof StreamEvents>(event: K, data: StreamEvents[K]) => void;

/**
 * Runs every enabled provider for the query at once, as the Nuvio app does, and emits
 * each outcome as it lands. Streams already seen from a faster provider are not repeated.
 */
export async function runStreams(
  registry: PluginRegistry,
  query: StreamQuery,
  opts: { timeoutMs: number; signal: AbortSignal; log: ProviderLogger; emit: Emit },
): Promise<StreamEvents['done']> {
  const started = performance.now();
  const providers = await registry.runnable(query.type);
  opts.emit('start', { providers: providers.map((p) => ({ key: p.key, name: p.name })), timeoutMs: opts.timeoutMs });

  const seen = new Set<string>();
  let total = 0;
  let answered = 0;
  let failed = 0;
  let timedOut = 0;

  await Promise.all(
    providers.map(async (p) => {
      const t0 = performance.now();
      const ms = () => Math.round(performance.now() - t0);
      try {
        const raw = await runProvider(
          p.script,
          { tmdbId: query.tmdbId, mediaType: query.type, season: query.season, episode: query.episode },
          { providerId: p.id, settings: p.settings, timeoutMs: opts.timeoutMs, signal: opts.signal, log: opts.log },
        );
        if (opts.signal.aborted) return;
        const streams = normalizeResults(raw, p.key, p.name).filter((s) => !seen.has(s.url));
        for (const s of streams) seen.add(s.url);
        total += streams.length;
        answered++;
        opts.emit('provider:result', { key: p.key, name: p.name, ms: ms(), streams });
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
    }),
  );

  return { total, durationMs: Math.round(performance.now() - started), answered, failed, timedOut };
}
