import type { LinkKind, Stream, StreamEvents } from '@aether/shared';
import { formatSize } from './normalize.js';

/** Gopeed's DefaultUserAgent (pkg/base http_config.go). */
const GOPEED_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36';

export interface LinkCheck {
  kind: LinkKind | null;
  sizeBytes: number | null;
  /** HTTP status, or null when no response arrived. */
  status: number | null;
}

/**
 * Reads one direct link with a 1-byte range request, the way a download starts: the total
 * size comes from Content-Range (or Content-Length when the server ignores ranges), and the
 * content type tells a file from a web page. The body is never read.
 */
export async function checkLink(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<LinkCheck> {
  // Look like the download will: Gopeed sends its own User-Agent unless the provider set one.
  const sent: Record<string, string> = { ...headers, range: 'bytes=0-0' };
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) sent['user-agent'] = GOPEED_USER_AGENT;
  let res: Response;
  try {
    res = await fetch(url, { headers: sent, redirect: 'follow', signal });
  } catch (err) {
    // A slow host is not a dead one: a timeout leaves the link unknown.
    const name = (err as { name?: string }).name;
    return { kind: name === 'TimeoutError' || name === 'AbortError' ? null : 'unreachable', sizeBytes: null, status: null };
  }
  try {
    if (res.status === 429) return { kind: null, sizeBytes: null, status: 429 };
    if (!res.ok) return { kind: 'unreachable', sizeBytes: null, status: res.status };
    const type = (res.headers.get('content-type') ?? '').toLowerCase();
    if (type.includes('mpegurl')) return { kind: 'playlist', sizeBytes: null, status: res.status };
    if (type.includes('text/html') || type.includes('application/xhtml')) return { kind: 'page', sizeBytes: null, status: res.status };
    const total =
      res.status === 206
        ? Number(res.headers.get('content-range')?.match(/\/(\d+)\s*$/)?.[1])
        : Number(res.headers.get('content-length'));
    return { kind: 'file', sizeBytes: Number.isFinite(total) && total > 1 ? total : null, status: res.status };
  } finally {
    await res.body?.cancel().catch(() => {});
  }
}

interface HostQueue {
  queue: Stream[];
  running: boolean;
  checked: number;
  stopped: boolean;
}

export interface LinkCheckerOptions {
  signal: AbortSignal;
  emit: (data: StreamEvents['stream:check']) => void;
  /** Checks per run, across all hosts. */
  maxChecks?: number;
  /** Checks per host per run. */
  perHost?: number;
  timeoutMs?: number;
  check?: typeof checkLink;
}

/**
 * Checks the direct links of a stream run as providers answer. Hosts are checked one link at a
 * time, and a host that answers 429 or 403 is left alone for the rest of the run, so checking
 * never gets the real download rate-limited.
 */
export class LinkChecker {
  private readonly hosts = new Map<string, HostQueue>();
  private readonly active = new Set<Promise<void>>();
  private readonly stop = new AbortController();
  private readonly signal: AbortSignal;
  private total = 0;

  constructor(private readonly opts: LinkCheckerOptions) {
    this.signal = AbortSignal.any([opts.signal, this.stop.signal]);
  }

  add(streams: readonly Stream[]): void {
    for (const s of streams) {
      if (s.protocol !== 'http') continue;
      let host: string;
      try {
        host = new URL(s.url).host;
      } catch {
        continue;
      }
      let h = this.hosts.get(host);
      if (!h) {
        h = { queue: [], running: false, checked: 0, stopped: false };
        this.hosts.set(host, h);
      }
      h.queue.push(s);
      if (!h.running) this.pump(h);
    }
  }

  /** Waits for checks in flight for at most `ms`, then cancels the rest. */
  async settle(ms: number): Promise<void> {
    const deadline = Date.now() + ms;
    while (this.active.size > 0 && !this.signal.aborted) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all(this.active),
        new Promise<void>((resolve) => (timer = setTimeout(resolve, left))),
      ]);
      clearTimeout(timer);
    }
    this.stop.abort();
  }

  private pump(h: HostQueue): void {
    const { maxChecks = 40, perHost = 6, timeoutMs = 5_000, check = checkLink } = this.opts;
    h.running = true;
    const run = (async () => {
      while (h.queue.length && !h.stopped && !this.signal.aborted && this.total < maxChecks && h.checked < perHost) {
        const s = h.queue.shift() as Stream;
        h.checked++;
        this.total++;
        const r = await check(s.url, s.headers, AbortSignal.any([this.signal, AbortSignal.timeout(timeoutMs)]));
        if (this.signal.aborted) break;
        if (r.status === 429 || r.status === 403) h.stopped = true;
        if (r.kind === null && r.sizeBytes === null) continue;
        const sizeBytes = r.sizeBytes ?? s.sizeBytes;
        this.opts.emit({ id: s.id, linkKind: r.kind, sizeBytes, size: formatSize(sizeBytes) });
      }
      h.running = false;
    })();
    this.active.add(run);
    void run.finally(() => this.active.delete(run));
  }
}
