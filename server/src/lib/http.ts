/** Small fetch wrapper for upstream services: timeouts, JSON, and errors that never leak secrets. */

export class UpstreamError extends Error {
  constructor(
    readonly service: string,
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'UpstreamError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Drops the query string and credentials so an api_key never reaches a log or response. */
export function safeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return '[invalid url]';
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return 'timed out';
    if (err.name === 'AbortError') return 'aborted';
    const cause = (err as Error & { cause?: { code?: string } }).cause;
    if (cause?.code) return cause.code;
    return err.message;
  }
  return String(err);
}

export interface JsonResponse<T> {
  status: number;
  data: T;
  /** Length of the response body as text, a cheap proxy for its size in memory. */
  bytes: number;
}

export async function requestJson<T>(
  service: string,
  url: string,
  opts: RequestOptions = {},
): Promise<JsonResponse<T>> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 10_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? 'GET', headers, body, signal });
  } catch (err) {
    throw new UpstreamError(service, null, `${service} unreachable at ${safeUrl(url)} (${describe(err)})`);
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) throw new UpstreamError(service, res.status, `${service} returned non-JSON from ${safeUrl(url)}`);
    }
  }
  if (!res.ok) {
    throw new UpstreamError(service, res.status, `${service} responded ${res.status} for ${safeUrl(url)}`);
  }
  return { status: res.status, data: data as T, bytes: text.length };
}

/** An error whose status, code and message are safe to show the client as-is. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
