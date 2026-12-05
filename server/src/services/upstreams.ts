/** Where and how to reach each upstream service, derived from settings. */
import type { Settings } from '@aether/shared';

export const TMDB_API = 'https://api.themoviedb.org/3';

/** TMDB accepts a v3 API key as `api_key`, or a v4 read-access token (a JWT) as a Bearer token. */
export function tmdbAuth(key: string): { query: Record<string, string>; headers: Record<string, string> } {
  if (key.startsWith('eyJ')) return { query: {}, headers: { authorization: `Bearer ${key}` } };
  return { query: { api_key: key }, headers: {} };
}

export function gopeedHeaders(settings: Settings): Record<string, string> {
  return settings.gopeedToken ? { 'x-api-token': settings.gopeedToken } : {};
}

/** Silo's Jellyfin-compatible API: the explicit URL, else the native host on port 8096. */
export function siloJellyfinBase(settings: Settings): string {
  if (settings.siloJellyfinUrl) return settings.siloJellyfinUrl;
  if (!settings.siloUrl) return '';
  try {
    const u = new URL(settings.siloUrl);
    u.port = '8096';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function siloNativeHeaders(settings: Settings): Record<string, string> {
  return settings.siloApiKey ? { authorization: `Bearer ${settings.siloApiKey}` } : {};
}

export function siloJellyfinHeaders(settings: Settings): Record<string, string> {
  return settings.siloApiKey ? { 'x-emby-token': settings.siloApiKey } : {};
}

export function withQuery(url: string, query: Record<string, string | number | boolean | undefined>): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v));
  return u.toString();
}
