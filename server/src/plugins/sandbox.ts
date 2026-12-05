/**
 * Runs Nuvio provider scripts the way the Nuvio app does (see docs/PLAN.md §5):
 * CommonJS wrapper, `getStreams(tmdbId, mediaType, season, episode)`, the same globals
 * and require() aliases, plus a few Node built-ins some providers expect.
 *
 * node:vm is NOT a security boundary. Providers come only from manifests the owner adds.
 * What this does guarantee: each run gets a fresh context, string code generation is off,
 * and a run that ends (or times out) aborts its network requests and clears its timers.
 */
import vm from 'node:vm';
import nodeCrypto from 'node:crypto';
import nodeUrl from 'node:url';
import * as cheerio from 'cheerio';
import CryptoJS from 'crypto-js';
import axios, { type AxiosRequestConfig, type AxiosStatic } from 'axios';

export interface ProviderLogger {
  debug(msg: string): void;
  warn(msg: string): void;
}

/**
 * Synchronous budget for loading a script and for the synchronous part of getStreams.
 * A sync loop blocks the whole event loop, so this stays far below the async timeout.
 */
export const SYNC_BUDGET_MS = 500;

/**
 * Largest response a provider may read. Scrapers read pages and JSON; one that reads a video
 * file or a runaway page into memory would otherwise take the whole server past its heap
 * limit (seen with NuvioHub's 250 providers in a 384 MB container).
 */
export const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;

class ResponseTooLargeError extends Error {
  constructor(url: string) {
    super(`response from ${hostOf(url)} is larger than ${MAX_PROVIDER_RESPONSE_BYTES / 1048576} MB`);
    this.name = 'ResponseTooLargeError';
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'a server';
  }
}

/** A Response whose body errors once it passes the size cap. Keeps url and redirected. */
function capped(res: Response, onTooLarge: () => void): Response {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_PROVIDER_RESPONSE_BYTES) {
    void res.body?.cancel().catch(() => {});
    onTooLarge();
    throw new ResponseTooLargeError(res.url);
  }
  if (!res.body) return res;
  let seen = 0;
  const body = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        seen += chunk.byteLength;
        if (seen > MAX_PROVIDER_RESPONSE_BYTES) {
          onTooLarge();
          ctrl.error(new ResponseTooLargeError(res.url));
        } else {
          ctrl.enqueue(chunk);
        }
      },
    }),
  );
  const out = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  // Scrapers read the final URL after redirects; a new Response would report ''.
  Object.defineProperties(out, { url: { value: res.url }, redirected: { value: res.redirected } });
  return out;
}

/** Message of an error from any realm (sandbox errors are not host `Error` instances). */
export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
}

export class ProviderTimeoutError extends Error {
  constructor(readonly ms: number) {
    super(`timed out after ${ms} ms`);
    this.name = 'ProviderTimeoutError';
  }
}

/** Compiles a provider script once; the result runs in any number of fresh contexts. */
export function compileProvider(code: string, filename: string): vm.Script {
  // Same shape as Nuvio's wrapper: `module`/`exports` in scope, the body inside a function.
  const wrapped = `(function (module, exports, require) {\n${code}\n}).call(globalThis, module, module.exports, require);`;
  return new vm.Script(wrapped, { filename, lineOffset: -1 });
}

/** Calls the provider's entry point inside the context, so its synchronous part is under the vm timeout. */
const CALL_ENTRY = new vm.Script(
  `(function () {
    var f = (module.exports && module.exports.getStreams) || globalThis.getStreams;
    if (typeof f !== 'function') throw new Error('getStreams not found on module.exports or globalThis');
    return f.apply(undefined, __aetherArgs);
  })()`,
  { filename: 'aether:entry' },
);

function axiosFor(signal: AbortSignal): AxiosStatic {
  const make = (cfg: AxiosRequestConfig = {}) =>
    axios.create({
      timeout: 30_000,
      ...cfg,
      signal,
      maxContentLength: MAX_PROVIDER_RESPONSE_BYTES,
      maxBodyLength: MAX_PROVIDER_RESPONSE_BYTES,
    });
  const instance = make() as unknown as AxiosStatic;
  return Object.assign(instance, {
    create: make,
    isAxiosError: axios.isAxiosError,
    isCancel: axios.isCancel,
    all: axios.all,
    spread: axios.spread,
    CancelToken: axios.CancelToken,
    AxiosError: axios.AxiosError,
    AxiosHeaders: axios.AxiosHeaders,
  });
}

interface RunArgs {
  tmdbId: string;
  mediaType: 'movie' | 'tv';
  season?: number | undefined;
  episode?: number | undefined;
}

interface RunOptions {
  providerId: string;
  settings: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
  log: ProviderLogger;
}

/**
 * Runs one provider and resolves with whatever `getStreams` returned (unvalidated).
 * Rejects with ProviderTimeoutError after `timeoutMs`, or with the provider's own error.
 */
export async function runProvider(script: vm.Script, args: RunArgs, opts: RunOptions): Promise<unknown> {
  const controller = new AbortController();
  const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;
  const timers = new Set<NodeJS.Timeout>();
  const intervals = new Set<NodeJS.Timeout>();

  const tooLarge = () => opts.log.warn(`[${opts.providerId}] a response passed ${MAX_PROVIDER_RESPONSE_BYTES / 1048576} MB and was cut off`);
  const sandboxFetch: typeof fetch = async (input, init) =>
    capped(await fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal }), tooLarge);

  const ax = axiosFor(signal);
  const modules: Record<string, unknown> = {
    cheerio,
    'cheerio-without-node-native': cheerio,
    'react-native-cheerio': cheerio,
    'crypto-js': CryptoJS,
    axios: ax,
    url: nodeUrl,
    crypto: nodeCrypto,
  };
  const requireShim = (name: string): unknown => {
    if (Object.hasOwn(modules, name)) return modules[name];
    throw new Error(`Module '${name}' is not available`);
  };

  const prefix = `[${opts.providerId}]`;
  const fmt = (parts: unknown[]) =>
    parts.map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' && 'message' in p ? errorMessage(p) : safeJson(p))).join(' ');
  const sandboxConsole = {
    log: (...p: unknown[]) => opts.log.debug(`${prefix} ${fmt(p)}`),
    info: (...p: unknown[]) => opts.log.debug(`${prefix} ${fmt(p)}`),
    debug: (...p: unknown[]) => opts.log.debug(`${prefix} ${fmt(p)}`),
    warn: (...p: unknown[]) => opts.log.debug(`${prefix} ${fmt(p)}`),
    error: (...p: unknown[]) => opts.log.debug(`${prefix} ${fmt(p)}`),
  };

  const sandbox: Record<string, unknown> = {
    SCRAPER_ID: opts.providerId,
    SCRAPER_SETTINGS: structuredClone(opts.settings),
    console: sandboxConsole,
    fetch: sandboxFetch,
    Headers,
    Request,
    Response,
    FormData,
    Blob,
    AbortController,
    AbortSignal,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    crypto: globalThis.crypto,
    structuredClone,
    queueMicrotask,
    Buffer,
    WebSocket: globalThis.WebSocket,
    cheerio,
    CryptoJS,
    setTimeout: (fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
      const t = setTimeout(
        (...a: unknown[]) => {
          timers.delete(t);
          fn(...a);
        },
        ms,
        ...rest,
      );
      timers.add(t);
      return t;
    },
    clearTimeout: (t: NodeJS.Timeout) => {
      timers.delete(t);
      clearTimeout(t);
    },
    setInterval: (fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
      const t = setInterval(fn, ms, ...rest);
      intervals.add(t);
      return t;
    },
    clearInterval: (t: NodeJS.Timeout) => {
      intervals.delete(t);
      clearInterval(t);
    },
    require: requireShim,
  };
  sandbox.global = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const context = vm.createContext(sandbox, {
    name: `provider:${opts.providerId}`,
    codeGeneration: { strings: false, wasm: false },
  });

  let timeout: NodeJS.Timeout | undefined;
  try {
    // Load the module, then call getStreams. Both synchronous parts are bounded by the vm watchdog.
    const mod = { exports: {} as Record<string, unknown> };
    sandbox.module = mod;
    sandbox.exports = mod.exports;
    sandbox.__aetherArgs = [args.tmdbId, args.mediaType, args.season, args.episode];
    script.runInContext(context, { timeout: Math.min(SYNC_BUDGET_MS, opts.timeoutMs) });
    const call = Promise.resolve(CALL_ENTRY.runInContext(context, { timeout: Math.min(SYNC_BUDGET_MS, opts.timeoutMs) }));

    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new ProviderTimeoutError(opts.timeoutMs)), opts.timeoutMs);
    });
    const aborted = new Promise<never>((_, reject) => {
      if (opts.signal?.aborted) reject(new Error('aborted'));
      opts.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    return await Promise.race([call, deadline, aborted]);
  } catch (err) {
    // vm reports a synchronous timeout as ERR_SCRIPT_EXECUTION_TIMEOUT.
    if ((err as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new ProviderTimeoutError(opts.timeoutMs);
    throw err;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    for (const t of timers) clearTimeout(t);
    for (const t of intervals) clearInterval(t);
    timers.clear();
    intervals.clear();
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v)?.slice(0, 500) ?? String(v);
  } catch {
    return String(v);
  }
}
