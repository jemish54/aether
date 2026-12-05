/**
 * Looks behind a web page a provider returned instead of a file, for the file it leads to.
 *
 * Generic, no per-site scrapers. It follows what a page hands over without running scripts:
 * - redirects, and a target URL carried in a query parameter (`dl.php?link=https://…`,
 *   plain or base64);
 * - a meta refresh, and `location = "…"` / `location.replace("…")` / `window.open("…")`;
 * - video file URLs anywhere in the page, `<video>`/`<source>` sources, and links whose
 *   text or attributes say download.
 *
 * Nothing counts until a 1-byte range request proves it is a video file. It never solves
 * captchas, waits out timers, or submits forms: pages that need those stay pages.
 */
import { isIP } from 'node:net';
import { checkLink, type LinkCheck } from './link-check.js';

export interface ResolvedFile {
  url: string;
  sizeBytes: number | null;
  filename: string | null;
}

export interface ResolveOptions {
  /** Requests per page, in total. */
  maxFetches?: number;
  /** Pages followed from the first one. */
  maxDepth?: number;
  /** Follow links to private and loopback addresses (tests only). */
  allowPrivate?: boolean;
  check?: typeof checkLink;
}

interface Candidate {
  url: string;
  depth: number;
}

const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|webm|wmv|flv|ts)$/i;
const ASSET_EXT = /\.(css|js|mjs|json|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|xml|txt)$/i;
const DOWNLOAD_WORD = /\bdownload|\bdl\b|direct|instant|\bserver\b|mirror|\bget file/i;

export async function resolvePage(
  pageUrl: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  opts: ResolveOptions = {},
): Promise<ResolvedFile | null> {
  const { maxFetches = 8, maxDepth = 2, allowPrivate = false, check = checkLink } = opts;
  const queue: Candidate[] = [{ url: pageUrl, depth: 0 }];
  const seen = new Set<string>();
  let fetches = 0;

  const enqueue = (urls: Iterable<string>, depth: number, front: boolean) => {
    const fresh = [...urls]
      .filter((u) => !seen.has(u) && (allowPrivate || !isPrivateUrl(u)))
      .map((url) => ({ url, depth }));
    if (front) queue.unshift(...fresh);
    else queue.push(...fresh);
  };

  const unwrapped = new Set<string>();
  while (queue.length > 0 && fetches < maxFetches && !signal.aborted) {
    const c = queue.shift() as Candidate;
    if (seen.has(c.url)) continue;
    // A wrapper that names its target is checked through the target first, then itself.
    if (!unwrapped.has(c.url)) {
      unwrapped.add(c.url);
      const before = queue.length;
      enqueue(carriedUrls(c.url), c.depth, true);
      if (queue.length > before) {
        queue.splice(queue.length - before, 0, c);
        continue;
      }
    }
    seen.add(c.url);
    fetches++;
    const r = await check(c.url, headers, signal, { readPage: c.depth < maxDepth });
    if (r.kind === 'file' && c.url !== pageUrl && isVideo(r, c.url)) {
      return { url: c.url, sizeBytes: r.sizeBytes, filename: r.filename ?? null };
    }
    if (r.kind !== 'page') continue;
    const at = r.finalUrl ?? c.url;
    // A redirect can land on a wrapper that names the file.
    enqueue(at !== c.url ? carriedUrls(at) : [], c.depth + 1, true);
    if (r.html && c.depth < maxDepth) {
      const { strong, weak } = pageLinks(r.html, at);
      enqueue(weak, c.depth + 1, false);
      enqueue(strong, c.depth + 1, true);
    }
  }
  return null;
}

function isVideo(r: LinkCheck, url: string): boolean {
  const type = r.type ?? '';
  if (type.startsWith('video/')) return true;
  if (/^(text|image)\/|json|javascript|xml/.test(type)) return false;
  let path = '';
  try {
    path = decodeURIComponent(new URL(r.finalUrl ?? url).pathname);
  } catch {
    /* keep empty */
  }
  if (VIDEO_EXT.test(r.filename ?? '') || VIDEO_EXT.test(path)) return true;
  // An unnamed binary download: only a big one can be the film.
  return /octet-stream|binary|download|matroska/.test(type) && (r.sizeBytes ?? 0) > 50_000_000;
}

/** http(s) URLs a wrapper carries in its query string, plain or base64. */
export function carriedUrls(url: string): string[] {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const value of params.values()) {
    const v = value.trim();
    if (/^https?:\/\//i.test(v)) {
      out.push(v);
    } else if (v.length >= 16 && /^[A-Za-z0-9+/_-]+=*$/.test(v)) {
      const decoded = Buffer.from(v.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').trim();
      if (/^https?:\/\/[^\s]+$/i.test(decoded)) out.push(decoded);
    }
  }
  return out.filter(isHttp);
}

/**
 * Links in a page that may lead to the file. Strong: redirects the page performs and video
 * URLs. Weak: links that say download, followed only if nothing strong works.
 */
export function pageLinks(html: string, base: string): { strong: string[]; weak: string[] } {
  const text = html.replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const strong = new Set<string>();
  const weak = new Set<string>();
  const add = (set: Set<string>, raw: string | undefined) => {
    if (!raw) return;
    let u: string;
    try {
      u = new URL(raw.trim(), base).href;
    } catch {
      return;
    }
    if (!isHttp(u) || u === base) return;
    try {
      if (ASSET_EXT.test(new URL(u).pathname)) return;
    } catch {
      return;
    }
    set.add(u);
  };

  for (const m of text.matchAll(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi)) {
    add(strong, m[0].match(/content\s*=\s*["'][^"']*?url\s*=\s*['"]?([^"'>\s]+)/i)?.[1]);
  }
  for (const m of text.matchAll(/(?:location(?:\.href)?\s*=|location\.(?:replace|assign)\(|window\.open\()\s*["'`]([^"'`]+)["'`]/gi)) {
    add(strong, m[1]);
  }
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>`\\]+?\.(?:mkv|mp4|m4v|avi|webm|mov)(?:\?[^\s"'<>`\\]*)?(?=[\s"'<>`\\]|$)/gi)) {
    add(strong, m[0]);
  }
  for (const m of text.matchAll(/<(?:source|video)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) add(strong, m[1]);
  for (const m of text.matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi)) {
    const attrs = m[1] ?? '';
    const href = attrs.match(/\bhref\s*=\s*["']([^"'#][^"']*)["']/i)?.[1];
    if (!href) continue;
    if (VIDEO_EXT.test(href.split('?')[0] ?? '') || hasCarried(href, base)) add(strong, href);
    else if (DOWNLOAD_WORD.test(attrs) || DOWNLOAD_WORD.test((m[2] ?? '').replace(/<[^>]+>/g, ' '))) add(weak, href);
  }
  for (const u of strong) weak.delete(u);
  return { strong: [...strong].slice(0, 6), weak: [...weak].slice(0, 6) };
}

function hasCarried(href: string, base: string): boolean {
  try {
    return carriedUrls(new URL(href, base).href).length > 0;
  } catch {
    return false;
  }
}

function isHttp(u: string): boolean {
  return /^https?:\/\//i.test(u);
}

/**
 * Links found inside a page must not reach the home network: a page could point the server at
 * a router or another service on the LAN. (Hostnames that resolve to private addresses are not
 * caught here; the request is a 1-byte read whose answer is never shown.)
 */
export function isPrivateUrl(u: string): boolean {
  let host: string;
  try {
    host = new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return true;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const v = isIP(host);
  if (v === 4) {
    const [a = 0, b = 0] = host.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (v === 6) return host === '::1' || host === '::' || /^f[cd]/.test(host) || host.startsWith('fe80') || host.startsWith('::ffff:');
  // A bare name with no dot is a LAN host (e.g. http://gopeed:9999).
  return !host.includes('.');
}
