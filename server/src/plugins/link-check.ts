import type { LinkKind, Stream, StreamEvents } from '@aether/shared';
import { parseLanguages } from './languages.js';
import { formatSize } from './normalize.js';
import { resolvePage, type ResolvedFile } from './resolve-page.js';

/** Gopeed's DefaultUserAgent (pkg/base http_config.go). */
export const GOPEED_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36';

/** Pages larger than this are not read: landing pages are small, and the rest is not needed. */
const MAX_PAGE_BYTES = 512 * 1024;

export interface LinkCheck {
  kind: LinkKind | null;
  sizeBytes: number | null;
  /** HTTP status, or null when no response arrived. */
  status: number | null;
  /** The file name from Content-Disposition, when the server sent one. */
  filename?: string | null;
  /** Lower-case media type without parameters, e.g. "video/x-matroska". */
  type?: string;
  /** Where the request ended up after redirects. */
  finalUrl?: string;
  /** The page's HTML (capped), only when asked for and the link is a page. */
  html?: string;
}

/**
 * Reads one direct link with a 1-byte range request, the way a download starts: the total
 * size comes from Content-Range (or Content-Length when the server ignores ranges), and the
 * content type tells a file from a web page. A file's body is never read; a page's is read
 * only with `readPage`, up to 512 KB.
 */
export async function checkLink(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  opts: { readPage?: boolean } = {},
): Promise<LinkCheck> {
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
    const base = { status: res.status, finalUrl: res.url || url };
    if (res.status === 429) return { ...base, kind: null, sizeBytes: null };
    if (!res.ok) return { ...base, kind: 'unreachable', sizeBytes: null };
    const type = (res.headers.get('content-type') ?? '').toLowerCase().split(';')[0]?.trim() ?? '';
    if (type.includes('mpegurl')) return { ...base, type, kind: 'playlist', sizeBytes: null };
    if (type === 'text/html' || type === 'application/xhtml+xml') {
      return { ...base, type, kind: 'page', sizeBytes: null, html: opts.readPage ? await readCapped(res) : undefined };
    }
    const total =
      res.status === 206
        ? Number(res.headers.get('content-range')?.match(/\/(\d+)\s*$/)?.[1])
        : Number(res.headers.get('content-length'));
    return {
      ...base,
      type,
      kind: 'file',
      sizeBytes: Number.isFinite(total) && total > 1 ? total : null,
      filename: dispositionName(res.headers.get('content-disposition')),
    };
  } catch {
    // The body failed mid-read (abort or a dropped connection): the link is unknown.
    return { kind: null, sizeBytes: null, status: res.status };
  } finally {
    await res.body?.cancel().catch(() => {});
  }
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_PAGE_BYTES));
}

/** `attachment; filename*=UTF-8''A%20B.mkv` or `filename="A B.mkv"`. */
export function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const star = header.match(/filename\*\s*=\s*(?:[\w-]+'[^']*')?([^;]+)/i)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through to the plain name */
    }
  }
  const plain = header.match(/filename\s*=\s*("([^"]*)"|[^;]+)/i);
  return (plain?.[2] ?? plain?.[1])?.trim() || null;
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
  /** Web pages looked behind per run, and the time each may take. */
  maxResolves?: number;
  resolveTimeoutMs?: number;
  check?: typeof checkLink;
  resolve?: (url: string, headers: Record<string, string>, signal: AbortSignal) => Promise<ResolvedFile | null>;
}

/**
 * Checks the direct links of a stream run as providers answer. Hosts are checked one link at a
 * time, and a host that answers 429 or 403 is left alone for the rest of the run, so checking
 * never gets the real download rate-limited. A link that turns out to be a web page is looked
 * behind for the file it leads to (see resolvePage).
 */
export class LinkChecker {
  private readonly hosts = new Map<string, HostQueue>();
  private readonly active = new Set<Promise<void>>();
  private readonly stop = new AbortController();
  private readonly signal: AbortSignal;
  private total = 0;
  private resolves = 0;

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
    const {
      maxChecks = 40,
      perHost = 6,
      timeoutMs = 5_000,
      maxResolves = 12,
      resolveTimeoutMs = 10_000,
      check = checkLink,
      resolve = resolvePage,
    } = this.opts;
    h.running = true;
    const run = (async () => {
      while (h.queue.length && !h.stopped && !this.signal.aborted && this.total < maxChecks && h.checked < perHost) {
        const s = h.queue.shift() as Stream;
        h.checked++;
        this.total++;
        const r = await check(s.url, s.headers, AbortSignal.any([this.signal, AbortSignal.timeout(timeoutMs)]));
        if (this.signal.aborted) break;
        if (r.status === 429 || r.status === 403) h.stopped = true;
        if (r.kind === 'page' && this.resolves < maxResolves) {
          // Looking behind a page takes a few requests: do it beside the host's queue.
          this.resolves++;
          this.track(
            (async () => {
              const file = await resolve(s.url, s.headers, AbortSignal.any([this.signal, AbortSignal.timeout(resolveTimeoutMs)]));
              if (this.signal.aborted) return;
              if (!file) {
                this.opts.emit({ id: s.id, linkKind: 'page', sizeBytes: s.sizeBytes, size: s.size });
                return;
              }
              const sizeBytes = file.sizeBytes ?? s.sizeBytes;
              this.opts.emit({
                id: s.id,
                linkKind: 'file',
                sizeBytes,
                size: formatSize(sizeBytes),
                url: file.url,
                pageUrl: s.url,
                ...languagesFrom(s, file.filename),
              });
            })(),
          );
          continue;
        }
        if (r.kind === null && r.sizeBytes === null) continue;
        const sizeBytes = r.sizeBytes ?? s.sizeBytes;
        this.opts.emit({ id: s.id, linkKind: r.kind, sizeBytes, size: formatSize(sizeBytes), ...languagesFrom(s, r.filename) });
      }
      h.running = false;
    })();
    this.track(run);
  }

  private track(p: Promise<void>): void {
    const safe = p.catch(() => {});
    this.active.add(safe);
    void safe.finally(() => this.active.delete(safe));
  }
}

/** The file name a server reports often names the audio tracks the release info left out. */
function languagesFrom(s: Stream, filename: string | null | undefined): { languages?: string[] } {
  if (!filename) return {};
  const generic = s.languages.length === 0 || (s.languages.length === 1 && /audio$/.test(s.languages[0] ?? ''));
  if (!generic) return {};
  const found = parseLanguages(filename);
  return found.length > 0 && found.join() !== s.languages.join() ? { languages: found } : {};
}
