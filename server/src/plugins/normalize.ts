import { createHash } from 'node:crypto';
import { parse as parseTitle } from 'parse-torrent-title';
import type { Protocol, Resolution, Stream } from '@aether/shared';
import { parseLanguages } from './languages.js';

const UNITS: Record<string, number> = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*(TB|GB|MB|KB)\b/i;
const CAM_SOURCES = new Set(['cam', 'hdcam', 'telesync', 'telecine', 'hdts', 'ts', 'tc', 'screener', 'scr']);

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function parseSize(text: string | null): number | null {
  const m = text?.match(SIZE_RE);
  if (!m?.[1] || !m[2]) return null;
  const n = Number.parseFloat(m[1].replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * (UNITS[m[2].toUpperCase()] ?? 1)) : null;
}

export function formatSize(bytes: number | null): string | null {
  if (bytes === null || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function toResolution(raw: string | undefined | null): Resolution | null {
  if (!raw) return null;
  const r = raw.toLowerCase();
  if (/2160|4k|uhd/.test(r)) return '4K';
  if (/1080|1440|fhd/.test(r)) return '1080p';
  if (/720|hd\b/.test(r)) return '720p';
  if (/480|576|360|sd\b/.test(r)) return '480p';
  return null;
}

function detectProtocol(url: string, hints: string): Protocol {
  const u = url.toLowerCase();
  if (u.startsWith('magnet:') || /\.torrent(\?|$)/.test(u)) return 'torrent';
  if (/\.m3u8(\?|#|$)/.test(u) || /\bm3u8\b|\bhls\b/.test(hints)) return 'hls';
  if (/\.mpd(\?|#|$)/.test(u)) return 'dash';
  return 'http';
}

/** Header values must be strings; `Range` is per-request and never forwarded (as in Nuvio). */
function cleanHeaders(...sources: unknown[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (typeof v === 'string' && k.toLowerCase() !== 'range' && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k)) out[k] = v;
    }
  }
  return out;
}

/** Languages named in the release info, else a provider's own `language` field. */
function languagesOf(item: Record<string, unknown>, name: string, title: string): string[] {
  const parsed = parseLanguages(name, title);
  if (parsed.length) return parsed;
  const own = str(item.language);
  return own && own.length <= 24 ? [own.charAt(0).toUpperCase() + own.slice(1)] : [];
}

/** Turns one raw provider item into a Stream, or null when it has no usable URL. */
export function normalizeStream(raw: unknown, providerKey: string, provider: string): Stream | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;

  const name = str(item.name) ?? provider;
  const title = str(item.title) ?? name;
  const infoHash = str(item.infoHash);
  let url = str(item.url) ?? str((item.url as Record<string, unknown> | undefined)?.url);
  if (!url && infoHash && /^[a-f0-9]{40}$|^[a-z2-7]{32}$/i.test(infoHash)) {
    url = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}`;
  }
  if (!url || !/^(https?:|magnet:)/i.test(url)) return null;

  const quality = str(item.quality);
  const text = [quality, name, title].filter(Boolean).join(' ');
  const parsed = parseTitle(`${title} ${quality ?? ''}`);
  const source = parsed.source?.toLowerCase() ?? null;

  let resolution: Resolution =
    toResolution(quality) ?? toResolution(parsed.resolution) ?? toResolution(text.match(/\b(\d{3,4}p|4k|uhd)\b/i)?.[0]) ?? 'Unknown';
  if ((source && CAM_SOURCES.has(source)) || /\b(hd)?cam(rip)?\b/i.test(text)) resolution = 'CAM';

  const sizeBytes =
    (typeof item.size === 'number' && item.size > 0 ? item.size : null) ??
    parseSize(str(item.size)) ??
    parseSize(title) ??
    parseSize(name);

  const seeders =
    typeof item.seeders === 'number' ? item.seeders : Number.parseInt(String(item.seeders ?? ''), 10) || null;

  const hints = cleanHeaders(
    item.headers,
    (item.behaviorHints as { proxyHeaders?: { request?: unknown } } | undefined)?.proxyHeaders?.request,
  );

  return {
    id: createHash('sha1').update(`${providerKey}\n${url}`).digest('hex').slice(0, 16),
    providerKey,
    provider,
    name,
    title,
    url,
    resolution,
    protocol: detectProtocol(url, `${str(item.type) ?? ''} ${text}`.toLowerCase()),
    sizeBytes,
    size: formatSize(sizeBytes),
    seeders: Number.isFinite(seeders) ? seeders : null,
    headers: hints,
    codec: parsed.codec ?? null,
    hdr: parsed.color ?? null,
    source,
    languages: languagesOf(item, name, title),
    linkKind: null,
    pageUrl: null,
  };
}

export function normalizeResults(raw: unknown, providerKey: string, provider: string): Stream[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { streams?: unknown }).streams) ? (raw as { streams: unknown[] }).streams : [];
  const seen = new Set<string>();
  const out: Stream[] = [];
  for (const item of list) {
    const s = normalizeStream(item, providerKey, provider);
    if (s && !seen.has(s.url)) {
      seen.add(s.url);
      out.push(s);
    }
  }
  return out;
}
