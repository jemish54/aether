import { useEffect, useState } from 'react';
import type { MediaType, Stream, StreamEvents } from '@aether/shared';
import { pickBest } from '@aether/shared';

export interface StreamTarget {
  type: MediaType;
  tmdbId: number;
  season?: number;
  episode?: number;
  /** Restrict search to these providers (names, matched case-insensitively). */
  providers?: string[];
}

export type ProviderState = { key: string; name: string; state: 'pending' | 'ok' | 'error' | 'timeout'; count: number; ms?: number; error?: string };

export interface StreamRun {
  status: 'idle' | 'running' | 'done' | 'failed';
  providers: ProviderState[];
  streams: Stream[];
  timeoutMs: number;
  startedAt: number;
  done?: StreamEvents['done'];
  error?: string;
}

const EMPTY: StreamRun = { status: 'idle', providers: [], streams: [], timeoutMs: 0, startedAt: 0 };

const providersKey = (list?: readonly string[]) =>
  list?.length ? [...new Set(list.map((p) => p.trim().toLowerCase()).filter(Boolean))].sort().join(',') : '';

export const targetKey = (t: StreamTarget) => `${t.type}:${t.tmdbId}:${t.season ?? ''}:${t.episode ?? ''}:${providersKey(t.providers)}`;
export const targetReady = (t: StreamTarget) => t.type === 'movie' || (t.season !== undefined && t.episode !== undefined);

function streamsUrl(t: StreamTarget): string {
  const q = new URLSearchParams({ tmdbId: String(t.tmdbId), type: t.type });
  if (t.type === 'tv') {
    q.set('season', String(t.season));
    q.set('episode', String(t.episode));
  }
  for (const p of t.providers ?? []) {
    if (p.trim()) q.append('provider', p.trim());
  }
  return `/api/streams?${q}`;
}

/** Completed runs, so flipping back to an episode is instant. Small on purpose. */
const finished = new Map<string, StreamRun>();
const MAX_FINISHED = 24;
const FRESH_MS = 15 * 60_000;

function remember(key: string, run: StreamRun) {
  finished.delete(key);
  finished.set(key, run);
  while (finished.size > MAX_FINISHED) finished.delete(finished.keys().next().value as string);
}

/**
 * Runs every provider for `target` over SSE and folds events into one immutable state.
 * `onUpdate` fires per event; the returned function aborts the run.
 */
export function runStreams(target: StreamTarget, onUpdate: (run: StreamRun) => void): () => void {
  let run: StreamRun = { ...EMPTY, status: 'running', startedAt: Date.now() };
  const seen = new Set<string>();
  const es = new EventSource(streamsUrl(target));
  const push = (next: StreamRun) => {
    run = next;
    onUpdate(run);
  };
  const settle = (patch: Partial<ProviderState> & { key: string }) =>
    run.providers.map((p) => (p.key === patch.key ? { ...p, ...patch } : p));

  es.addEventListener('start', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['start'];
    push({ ...run, timeoutMs: d.timeoutMs, providers: d.providers.map((p) => ({ ...p, state: 'pending', count: 0 })) });
  });
  es.addEventListener('provider:result', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['provider:result'];
    const fresh = d.streams.filter((s) => !seen.has(s.url) && seen.add(s.url));
    push({
      ...run,
      providers: settle({ key: d.key, state: 'ok', count: d.streams.length, ms: d.ms }),
      streams: fresh.length ? [...run.streams, ...fresh] : run.streams,
    });
  });
  es.addEventListener('stream:check', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['stream:check'];
    push({
      ...run,
      streams: run.streams.map((s) =>
        s.id === d.id
          ? {
              ...s,
              linkKind: d.linkKind ?? s.linkKind,
              sizeBytes: d.sizeBytes,
              size: d.size,
              // A web page resolved to its file: the file link replaces the page.
              url: d.url ?? s.url,
              pageUrl: d.pageUrl ?? s.pageUrl,
              languages: d.languages ?? s.languages,
            }
          : s,
      ),
    });
  });
  // The same stream from another provider: credit it instead of listing it twice.
  es.addEventListener('stream:also', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['stream:also'];
    push({
      ...run,
      streams: run.streams.map((s) =>
        s.id === d.id && !s.alsoFrom.includes(d.provider)
          ? { ...s, alsoFrom: [...s.alsoFrom, d.provider], fileIdx: s.fileIdx ?? d.fileIdx ?? null }
          : s,
      ),
    });
  });
  es.addEventListener('provider:error', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['provider:error'];
    push({ ...run, providers: settle({ key: d.key, state: 'error', ms: d.ms, error: d.error }) });
  });
  es.addEventListener('provider:timeout', (e) => {
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['provider:timeout'];
    push({ ...run, providers: settle({ key: d.key, state: 'timeout', ms: d.ms }) });
  });
  es.addEventListener('done', (e) => {
    es.close();
    const d = JSON.parse((e as MessageEvent).data) as StreamEvents['done'];
    push({ ...run, status: 'done', done: d });
    remember(targetKey(target), run);
  });
  // Network drop or a 4xx before the stream started. EventSource would retry forever: stop instead.
  es.onerror = () => {
    if (run.status !== 'running') return;
    es.close();
    push({ ...run, status: 'failed', error: 'Lost the connection to the Aether server' });
  };
  return () => es.close();
}

/** Live stream list for one title or episode. `nonce` forces a fresh run. */
export function useStreams(target: StreamTarget, nonce = 0): StreamRun {
  const key = targetKey(target);
  const [state, setState] = useState<{ key: string; run: StreamRun }>({ key: '', run: EMPTY });

  useEffect(() => {
    if (!targetReady(target)) return;
    const cached = nonce === 0 ? finished.get(key) : undefined;
    if (cached && Date.now() - cached.startedAt < FRESH_MS) {
      setState({ key, run: cached });
      return;
    }
    setState({ key, run: { ...EMPTY, status: 'running', startedAt: Date.now() } });
    return runStreams(target, (run) => setState({ key, run }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the target
  }, [key, nonce]);

  return state.key === key ? state.run : targetReady(target) ? { ...EMPTY, status: 'running' } : EMPTY;
}

/** Resolves with the best sendable stream once every provider has answered (used by Queue Full Season). */
export function collectBest(target: StreamTarget, signal: AbortSignal): Promise<Stream | null> {
  return new Promise((resolve, reject) => {
    const stop = runStreams(target, (run) => {
      if (run.status === 'done') resolve(pickBest(run.streams));
      if (run.status === 'failed') reject(new Error(run.error));
    });
    signal.addEventListener('abort', () => {
      stop();
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}
