/** Thin client for Gopeed's REST API (`/api/v1`). Every response is `{code, msg, data}`; code 0 is success. */
import type { Settings, TransferStatus } from '@aether/shared';
import { HttpError, requestJson, UpstreamError } from '../lib/http.js';
import { gopeedHeaders } from './upstreams.js';

export interface GopeedTask {
  id: string;
  name?: string;
  protocol?: string;
  status: TransferStatus;
  createdAt?: string;
  meta?: {
    req?: { url?: string };
    res?: { name?: string; size?: number } | null;
    opts?: { name?: string; path?: string } | null;
  };
  progress?: { downloaded?: number; speed?: number } | null;
}

export interface CreateTaskInput {
  url: string;
  headers?: Record<string, string>;
  /** File name; omitted for torrents, which keep their own names. */
  name?: string;
  path: string;
  /** Torrent file indexes to download; omitted: all of them. */
  selectFiles?: number[];
}

interface Envelope<T> {
  code: number;
  msg?: string;
  data: T;
}

export class GopeedNotConfiguredError extends HttpError {
  constructor() {
    super(503, 'GOPEED_NOT_CONFIGURED', 'Add the Gopeed URL in Settings to send downloads');
  }
}

export class GopeedClient {
  constructor(private readonly settings: () => Readonly<Settings>) {}

  get configured(): boolean {
    return Boolean(this.settings().gopeedUrl);
  }

  private async call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const s = this.settings();
    if (!s.gopeedUrl) throw new GopeedNotConfiguredError();
    const url = `${s.gopeedUrl}/api/v1${path}`;
    const { data } = await requestJson<Envelope<T>>('Gopeed', url, {
      method,
      headers: gopeedHeaders(s),
      body,
      timeoutMs: 10_000,
    });
    if (!data || typeof data !== 'object' || data.code !== 0) {
      // Gopeed's own message (e.g. "resource not found"); never contains our token.
      throw new UpstreamError('Gopeed', 200, `Gopeed: ${data?.msg || 'request failed'}`);
    }
    return data.data;
  }

  async create(input: CreateTaskInput): Promise<string> {
    const header = input.headers && Object.keys(input.headers).length ? input.headers : undefined;
    return this.call<string>('POST', '/tasks', {
      req: { url: input.url, ...(header ? { extra: { header } } : {}) },
      opts: {
        ...(input.name ? { name: input.name } : {}),
        path: input.path,
        // Gopeed can re-route files into category folders by extension; Silo needs the exact path.
        skipAutoCategorize: true,
        ...(input.selectFiles?.length ? { selectFiles: input.selectFiles } : {}),
      },
    });
  }

  /** All tasks, or just `ids` (one request, repeated `id=` params). */
  async list(ids?: readonly string[]): Promise<GopeedTask[]> {
    if (ids && ids.length === 0) return [];
    const query = ids ? `?${ids.map((id) => `id=${encodeURIComponent(id)}`).join('&')}` : '';
    return (await this.call<GopeedTask[] | null>('GET', `/tasks${query}`)) ?? [];
  }

  pause(id: string): Promise<unknown> {
    return this.call('PUT', `/tasks/${encodeURIComponent(id)}/pause`);
  }

  resume(id: string): Promise<unknown> {
    return this.call('PUT', `/tasks/${encodeURIComponent(id)}/continue`);
  }

  /** `deleteFiles` removes the file from disk too: only ever for unfinished partial files. */
  remove(id: string, deleteFiles: boolean): Promise<unknown> {
    return this.call('DELETE', `/tasks/${encodeURIComponent(id)}?force=${deleteFiles}`);
  }
}
