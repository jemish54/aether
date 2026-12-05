/**
 * Silo naming rules. Silo matches titles from folder names, so the layout must be exact:
 *   movies:   {moviesRoot}/{Title} ({Year})/{Title} ({Year}).{ext}
 *   episodes: {seriesRoot}/{Title} ({Year})/Season {SS}/{Title} - S{SS}E{EE}.{ext}
 * With `tagTmdbFolders`, the title folder also gets ` {tmdb-ID}` for an exact match.
 */
import { posix } from 'node:path';
import type { MediaType, Settings, Stream } from '@aether/shared';

const MAX_SEGMENT = 180;

/** Removes characters that are illegal on common filesystems and tidies the result. */
export function sanitize(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Windows/SMB shares reject trailing dots and spaces.
    .replace(/[. ]+$/, '');
  const capped = [...cleaned].slice(0, MAX_SEGMENT).join('').trim();
  return capped || 'Untitled';
}

/** HLS is remuxed by Gopeed into MP4; otherwise trust the URL or title, defaulting to MKV. */
export function inferExt(stream: Pick<Stream, 'protocol' | 'url' | 'title' | 'name'>): 'mkv' | 'mp4' {
  if (stream.protocol === 'hls') return 'mp4';
  let path = '';
  try {
    path = new URL(stream.url).pathname.toLowerCase();
  } catch {
    /* magnet or odd URL: fall through to the title */
  }
  if (path.endsWith('.mp4') || path.endsWith('.m4v')) return 'mp4';
  if (path.endsWith('.mkv')) return 'mkv';
  const text = `${stream.title} ${stream.name}`.toLowerCase();
  if (/\.mp4\b|\bmp4\b/.test(text) && !/\bmkv\b/.test(text)) return 'mp4';
  return 'mkv';
}

export interface TargetInput {
  type: MediaType;
  title: string;
  year: string | null;
  tmdbId: number;
  season?: number;
  episode?: number;
}

export interface Target {
  directory: string;
  filename: string;
  path: string;
  /** The title folder: what Silo scans after the download completes. */
  titleFolder: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function buildTarget(
  input: TargetInput,
  settings: Pick<Settings, 'moviesRoot' | 'seriesRoot' | 'tagTmdbFolders'>,
  ext: string,
): Target {
  const title = sanitize(input.title);
  const named = input.year ? `${title} (${input.year})` : title;
  const folder = settings.tagTmdbFolders ? `${named} {tmdb-${input.tmdbId}}` : named;

  if (input.type === 'movie') {
    const titleFolder = posix.join(settings.moviesRoot, folder);
    const filename = `${named}.${ext}`;
    return { directory: titleFolder, filename, path: posix.join(titleFolder, filename), titleFolder };
  }

  if (input.season === undefined || input.episode === undefined) {
    throw new Error('An episode target needs a season and an episode number');
  }
  const titleFolder = posix.join(settings.seriesRoot, folder);
  const directory = posix.join(titleFolder, `Season ${pad(input.season)}`);
  const filename = `${title} - S${pad(input.season)}E${pad(input.episode)}.${ext}`;
  return { directory, filename, path: posix.join(directory, filename), titleFolder };
}

/** True when `path` sits inside one of the configured media roots. */
export function isUnderMediaRoot(path: string, settings: Pick<Settings, 'moviesRoot' | 'seriesRoot'>): boolean {
  const norm = posix.normalize(path);
  if (!norm.startsWith('/') || norm.split('/').includes('..')) return false;
  return [settings.moviesRoot, settings.seriesRoot].some((root) => norm === root || norm.startsWith(`${root}/`));
}
