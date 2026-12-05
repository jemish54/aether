/**
 * Stremio addons as a provider source. An addon is a manifest plus an HTTP API: streams come
 * from `GET <base>/stream/<movie|series>/<id>.json`, where the id is an IMDb id
 * (`tt0133093`, `tt0944947:1:1` for an episode) or, for addons that say so, a TMDB one
 * (`tmdb:603`). Nothing from an addon runs inside Aether.
 *
 * Configured addon URLs often carry secrets in their path (a debrid API key in Torrentio's
 * config segment, for one), so messages name only the host.
 */
import type { MediaType, StreamQuery } from '@aether/shared';

export interface StremioAddon {
  id: string;
  name: string;
  version: string;
  description: string;
  logo: string;
  /** Media types it has streams for, in Aether's terms. */
  types: MediaType[];
  /** Id prefixes its streams accept; empty means IMDb ids. */
  idPrefixes: string[];
}

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

type Json = Record<string, unknown>;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const toMediaType = (t: string): MediaType | null => (t === 'movie' ? 'movie' : t === 'series' ? 'tv' : null);

/** True for a Stremio addon manifest (as opposed to a Nuvio repository). */
export function isStremioManifest(m: unknown): m is Json {
  if (!m || typeof m !== 'object') return false;
  const o = m as Json;
  return typeof o.id === 'string' && typeof o.name === 'string' && Array.isArray(o.resources) && Array.isArray(o.types);
}

/**
 * Reads what an addon offers. Throws when it has no streams (a catalog- or subtitles-only
 * addon), so the source shows why it finds nothing.
 */
export function parseStremioManifest(m: Json): StremioAddon {
  let types: string[] | null = null;
  let idPrefixes: string[] | null = null;
  let streams = false;
  for (const r of m.resources as unknown[]) {
    if (r === 'stream') streams = true;
    else if (r && typeof r === 'object' && (r as Json).name === 'stream') {
      streams = true;
      if (Array.isArray((r as Json).types)) types = strings((r as Json).types);
      if (Array.isArray((r as Json).idPrefixes)) idPrefixes = strings((r as Json).idPrefixes);
    }
  }
  if (!streams) throw new Error('this Stremio addon has no streams (catalogs or subtitles only)');
  const mediaTypes = [...new Set((types ?? strings(m.types)).map(toMediaType).filter((t): t is MediaType => t !== null))];
  if (mediaTypes.length === 0) throw new Error('this Stremio addon has no movie or series streams');
  return {
    id: String(m.id).slice(0, 128),
    name: String(m.name).slice(0, 200),
    version: typeof m.version === 'string' ? m.version : '',
    description: typeof m.description === 'string' ? m.description.slice(0, 1000) : '',
    logo: typeof m.logo === 'string' ? m.logo : '',
    types: mediaTypes,
    idPrefixes: idPrefixes ?? strings(m.idPrefixes),
  };
}

/** The addon's API root: the manifest URL without `/manifest.json` and its query. */
export function addonBase(manifestUrl: string): string {
  return manifestUrl.split('?')[0]!.replace(/\/manifest\.json$/i, '');
}

/** Which id to ask an addon for: IMDb unless it only takes TMDB ids. null when it has none. */
export function stremioId(addon: StremioAddon, q: StreamQuery, imdbId: string | null): string | null {
  const takes = (p: string) => addon.idPrefixes.some((x) => p.startsWith(x) || x.startsWith(p));
  const ep = q.type === 'tv' ? `:${q.season}:${q.episode}` : '';
  const imdbOk = addon.idPrefixes.length === 0 || takes('tt');
  if (imdbId && imdbOk) return `${imdbId}${ep}`;
  if (takes('tmdb:')) return `tmdb:${q.tmdbId}${ep}`;
  return null;
}

/** Fetches an addon's streams for one id. Errors name the host only. */
export async function fetchStremioStreams(
  manifestUrl: string,
  type: MediaType,
  id: string,
  signal: AbortSignal,
): Promise<unknown[]> {
  const base = addonBase(manifestUrl);
  const host = new URL(base).host;
  const res = await fetch(`${base}/stream/${type === 'tv' ? 'series' : 'movie'}/${id}.json`, {
    signal,
    redirect: 'follow',
    headers: { accept: 'application/json' },
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    // An addon with nothing for this id may answer 404.
    if (res.status === 404) return [];
    throw new Error(`${host} answered HTTP ${res.status}`);
  }
  const text = await res.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error(`${host} sent more than 5 MB`);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${host} did not answer with JSON`);
  }
  const list = (body as { streams?: unknown } | null)?.streams;
  return Array.isArray(list) ? list : [];
}

/** Hides a configured addon's path (it can hold API keys) when showing its URL. */
export function redactAddonUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const shown = parts.map((p, i) => (i === parts.length - 1 && /\.json$/i.test(p) ? p : p.length > 24 || /[=|%,]/.test(p) ? '…' : p));
    return `${u.protocol}//${u.host}/${shown.join('/')}`;
  } catch {
    return '[invalid url]';
  }
}
