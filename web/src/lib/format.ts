import { tmdbImage } from '@aether/shared';

export const img = tmdbImage;

export function runtime(min: number | null): string | null {
  if (!min) return null;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

export const pad2 = (n: number) => String(n).padStart(2, '0');
export const episodeCode = (s: number, e: number) => `S${pad2(s)}E${pad2(e)}`;

export function bytes(n: number | null | undefined): string {
  if (!n || n <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function duration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ${pad2(seconds % 60)}s`;
  return `${Math.floor(m / 60)}h ${pad2(m % 60)}m`;
}

/** True when the date is in the future (not yet aired). */
export const upcoming = (date: string | null) => !!date && Date.parse(date) > Date.now();

/** Deterministic dark tone for a title without artwork. */
const TONES = ['#1b2033', '#23192b', '#14262a', '#2a2118', '#1a1f2e', '#261a1e', '#18222b', '#202020'];
export const tone = (id: number) => TONES[id % TONES.length] as string;

/** A source URL for display: path segments that look like configuration (keys, options) are hidden. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const shown = parts.map((p, i) => (i === parts.length - 1 && /\.json$/i.test(p) ? p : p.length > 24 || /[=|%,]/.test(p) ? '…' : p));
    return `${u.host}/${shown.join('/')}`;
  } catch {
    return url;
  }
}
