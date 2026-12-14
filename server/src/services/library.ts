/**
 * The library cleaner: reads the media folders from disk and deletes what you pick.
 *
 * Listing never trusts Aether's own records, so files that came from anywhere (Silo, Sonarr,
 * a copy over the network) show up too. Deleting is the one place Aether removes finished
 * files, so it is strict:
 *  - only paths strictly inside the movies or series folder from Settings, never the folder itself;
 *  - symlinks are never followed, and a path that resolves outside the folder is refused;
 *  - a file Gopeed is still writing is refused;
 *  - empty title folders are tidied away only when nothing but artwork, subtitles and
 *    metadata is left in them.
 */
import { constants } from 'node:fs';
import { access, lstat, readdir, realpath, rm, statfs } from 'node:fs/promises';
import { basename, extname, join, posix, sep } from 'node:path';
import {
  VIDEO_EXTENSIONS,
  type Library,
  type LibraryDeleteBody,
  type LibraryDeleteResult,
  type LibraryFile,
  type LibraryImpact,
  type LibraryImpactBody,
  type LibraryRemoval,
  type LibraryKind,
  type LibraryRoot,
  type LibraryTitle,
  type Settings,
} from '@aether/shared';
import { HttpError } from '../lib/http.js';
import { readJson, writeJsonAtomic } from '../lib/json-file.js';
import type { SiloService } from './silo.js';
import type { TmdbClient } from './tmdb.js';
import { within, type TransferService } from './transfers.js';

const VIDEO = new Set<string>(VIDEO_EXTENSIONS);
/** What may be left in a folder that is cleared away once its last video is deleted. */
const SIDECAR = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'nfo', 'xml', 'json', 'txt', 'srt', 'ass', 'ssa', 'sub', 'idx', 'vtt', 'sup', 'torrent', 'db', 'tbn', 'md5', 'sfv', 'url', 'log']);
/** Folders other tools keep beside media, which are never titles. */
const SKIPPED = new Set(['lost+found', '@eaDir', '#recycle', '$RECYCLE.BIN', 'System Volume Information', '.Trash', '.Trashes', 'trickplay']);
const MAX_DEPTH = 8;
const MAX_ENTRIES_PER_TITLE = 20_000;
const WALK_CONCURRENCY = 6;
const ENRICH_CONCURRENCY = 3;
/** A title TMDB could not match is looked up again after this long. */
const MISS_RETRY_MS = 7 * 24 * 3_600_000;

interface Meta {
  tmdbId: number | null;
  anime: boolean;
  poster: string | null;
  checkedAt: number;
}

interface Walked {
  files: { rel: string; sizeBytes: number; mtimeMs: number }[];
  truncated: boolean;
}

const ext = (name: string) => extname(name).slice(1).toLowerCase();
const isVideo = (name: string) => VIDEO.has(ext(name));

/** "Heat (1995) {tmdb-949}" → name, year, tmdb id. Also accepts a file name. */
export function parseFolderName(raw: string): { name: string; year: string | null; tmdbId: number | null } {
  let s = isVideo(raw) ? raw.slice(0, raw.length - extname(raw).length) : raw;
  let tmdbId: number | null = null;
  const tag = /\s*[{[]tmdb(?:id)?[-=](\d+)[}\]]\s*$/i.exec(s);
  if (tag) {
    tmdbId = Number(tag[1]);
    s = s.slice(0, tag.index);
  }
  let year: string | null = null;
  const y = /\s*\((\d{4})\)\s*$/.exec(s);
  if (y) {
    year = y[1] ?? null;
    s = s.slice(0, y.index);
  }
  return { name: s.trim() || raw, year, tmdbId };
}

/** Season and episode from a file path, when it says. */
export function episodeOf(rel: string): { season: number | null; episode: number | null } {
  const parts = rel.split('/');
  const file = parts[parts.length - 1] ?? '';
  let m = /S(\d{1,3})[ ._-]?E(\d{1,4})/i.exec(file) ?? /\b(\d{1,2})x(\d{2,3})\b/i.exec(file);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  let season: number | null = null;
  for (const dir of parts.slice(0, -1)) {
    const s = /^(?:season|series|s)[ ._-]?(\d{1,3})$/i.exec(dir);
    if (s) season = Number(s[1]);
  }
  m = /(?:^|[ ._-])(?:ep?|episode)[ ._-]?(\d{1,4})(?![\dp])/i.exec(file) ?? / - (\d{1,4})(?![\dp])/.exec(file);
  return { season, episode: m ? Number(m[1]) : null };
}

/** Everything under `dir`, without following symlinks. */
async function walk(dir: string, rel: string, depth = 0, acc: Walked = { files: [], truncated: false }): Promise<Walked> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (acc.files.length >= MAX_ENTRIES_PER_TITLE) {
      acc.truncated = true;
      break;
    }
    if (e.name.startsWith('.') && e.isDirectory()) continue;
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (depth < MAX_DEPTH && !SKIPPED.has(e.name)) await walk(join(dir, e.name), at, depth + 1, acc);
    } else if (e.isFile()) {
      const st = await lstat(join(dir, e.name)).catch(() => null);
      if (st) acc.files.push({ rel: at, sizeBytes: st.size, mtimeMs: st.mtimeMs });
    }
  }
  return acc;
}

/** Runs `fn` over `items`, `limit` at a time. */
async function pool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++] as T);
    }),
  );
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A removal plus where it happened, until the parts of one title are merged. */
interface Part extends LibraryRemoval {
  root: LibraryRoot;
  folder: string;
}

/** What else in Aether cares when library files go: the download batches that want those episodes. */
export interface LibraryHooks {
  /** Files went. Stops what is still queued for them. Returns how many episodes were touched. */
  removed(removals: readonly LibraryRemoval[]): Promise<number>;
  /** What `removed` would touch, without doing it. */
  impact(removals: readonly LibraryRemoval[]): LibraryImpact;
}

export class LibraryService {
  log: { warn(obj: object, msg: string): void } = { warn() {} };
  /** Set by the app once the batch engine exists. */
  hooks: LibraryHooks | null = null;

  private meta: Record<string, Meta> = {};
  private enriching = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly looking = new Set<string>();

  private constructor(
    private readonly metaFile: string,
    private readonly settings: () => Readonly<Settings>,
    private readonly tmdb: TmdbClient,
    private readonly transfers: TransferService,
    private readonly silo: SiloService,
  ) {}

  static async open(
    dataDir: string,
    settings: () => Readonly<Settings>,
    tmdb: TmdbClient,
    transfers: TransferService,
    silo: SiloService,
  ): Promise<LibraryService> {
    const svc = new LibraryService(join(dataDir, 'library-meta.json'), settings, tmdb, transfers, silo);
    const stored = await readJson<Record<string, Meta>>(svc.metaFile, {});
    if (stored && typeof stored === 'object') svc.meta = stored;
    return svc;
  }

  private rootPath(root: LibraryRoot): string {
    const s = this.settings();
    return root === 'movies' ? s.moviesRoot : s.seriesRoot;
  }

  private async probe(path: string): Promise<{ path: string; readable: boolean; writable: boolean }> {
    const readable = await access(path, constants.R_OK | constants.X_OK).then(() => true, () => false);
    const writable = readable && (await access(path, constants.W_OK).then(() => true, () => false));
    return { path, readable, writable };
  }

  // ─── listing ─────────────────────────────────────────────────────────────

  async scan(): Promise<Library> {
    const roots = {
      movies: await this.probe(this.rootPath('movies')),
      series: await this.probe(this.rootPath('series')),
    };
    const titles: LibraryTitle[] = [];
    for (const root of ['movies', 'series'] as const) {
      if (roots[root].readable) titles.push(...(await this.scanRoot(root, roots[root].path)));
    }
    await this.markDownloaded(titles);
    this.enrich(titles);
    titles.sort((a, b) => b.sizeBytes - a.sizeBytes);

    let disk: Library['disk'] = null;
    const probe = roots.movies.readable ? roots.movies.path : roots.series.readable ? roots.series.path : null;
    if (probe) {
      const fs = await statfs(probe).catch(() => null);
      if (fs) disk = { freeBytes: Number(fs.bavail) * Number(fs.bsize), totalBytes: Number(fs.blocks) * Number(fs.bsize) };
    }
    return {
      roots,
      titles,
      totalBytes: titles.reduce((n, t) => n + t.sizeBytes, 0),
      disk,
      scannedAt: new Date().toISOString(),
      enriching: this.enriching > 0,
    };
  }

  private async scanRoot(root: LibraryRoot, dir: string): Promise<LibraryTitle[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: LibraryTitle[] = [];
    const candidates = entries.filter(
      (e) => !e.name.startsWith('.') && !SKIPPED.has(e.name) && (e.isDirectory() || (e.isFile() && isVideo(e.name))),
    );
    await pool(candidates, WALK_CONCURRENCY, async (e) => {
      const walked = e.isDirectory() ? await walk(join(dir, e.name), e.name) : await single(dir, e.name);
      out.push(this.toTitle(root, e.name, walked));
    });
    return out;
  }

  private toTitle(root: LibraryRoot, folder: string, walked: Walked): LibraryTitle {
    const parsed = parseFolderName(folder);
    const files: LibraryFile[] = walked.files
      .filter((f) => isVideo(f.rel))
      .map((f) => ({
        path: f.rel,
        name: basename(f.rel),
        sizeBytes: f.sizeBytes,
        modified: new Date(f.mtimeMs).toISOString(),
        ...episodeOf(f.rel),
      }))
      .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0) || a.name.localeCompare(b.name));
    const id = `${root}:${folder}`;
    const m = this.meta[id];
    const known = m && (m.tmdbId !== null || Date.now() - m.checkedAt < MISS_RETRY_MS) ? m : null;
    const newest = walked.files.reduce((n, f) => Math.max(n, f.mtimeMs), 0);
    return {
      id,
      root,
      path: folder,
      name: parsed.name,
      year: parsed.year,
      tmdbId: parsed.tmdbId ?? known?.tmdbId ?? null,
      kind: this.kindOf(root, known),
      poster: known?.poster ?? null,
      sizeBytes: walked.files.reduce((n, f) => n + f.sizeBytes, 0),
      fileCount: walked.files.length,
      modified: new Date(newest || Date.now()).toISOString(),
      files,
      viaAether: false,
    };
  }

  private kindOf(root: LibraryRoot, m: Meta | null | undefined): LibraryKind {
    if (m?.anime) return 'anime';
    return root === 'movies' ? 'movie' : 'series';
  }

  /** Marks the titles Aether has downloaded into, from Gopeed's history and its own records. */
  private async markDownloaded(titles: LibraryTitle[]): Promise<void> {
    const roots = [this.rootPath('movies'), this.rootPath('series')];
    const { active, finished } = await this.transfers.downloadsUnder(roots).catch(() => ({ active: [], finished: [] }));
    const tracked = this.transfers.trackedFolders();
    const places = [...active, ...finished].flatMap((t) => [t.meta?.opts?.path, t.meta?.opts?.name ? posix.join(t.meta.opts.path ?? '', t.meta.opts.name) : undefined]);
    for (const t of titles) {
      const logical = posix.join(this.rootPath(t.root), t.path);
      t.viaAether = tracked.some((f) => within(logical, f)) || places.some((p) => p !== undefined && within(logical, p));
    }
  }

  // ─── TMDB: posters and anime ─────────────────────────────────────────────

  /** Looks up titles TMDB has not been asked about yet, in the background. */
  private enrich(titles: readonly LibraryTitle[]): void {
    if (!this.settings().tmdbApiKey) return;
    const todo = titles.filter((t) => {
      const m = this.meta[t.id];
      const fresh = m && (m.tmdbId !== null || Date.now() - m.checkedAt < MISS_RETRY_MS);
      return !fresh && !this.looking.has(t.id);
    });
    if (todo.length === 0) return;
    for (const t of todo) this.looking.add(t.id);
    this.enriching++;
    void pool(todo, ENRICH_CONCURRENCY, async (t) => {
      try {
        const found = await this.lookup(t);
        if (found) this.meta[t.id] = { ...found, checkedAt: Date.now() };
      } catch (err) {
        // A TMDB hiccup: leave it unasked, so the next scan tries again.
        this.log.warn({ err }, 'library: TMDB lookup failed');
      } finally {
        this.looking.delete(t.id);
      }
    })
      .then(() => writeJsonAtomic(this.metaFile, this.meta))
      .catch((err: unknown) => this.log.warn({ err }, 'library: could not save library-meta.json'))
      .finally(() => {
        this.enriching--;
      });
  }

  private async lookup(t: LibraryTitle): Promise<Omit<Meta, 'checkedAt'> | null> {
    const type = t.root === 'movies' ? 'movie' : 'tv';
    let id = t.tmdbId;
    if (id === null) {
      const found = await this.tmdb.search(t.year ? `${t.name} ${t.year}` : t.name);
      const same = found.results.filter((r) => r.type === type);
      const wanted = norm(t.name);
      const pick =
        same.find((r) => norm(r.title) === wanted && (!t.year || r.year === t.year)) ??
        same.find((r) => norm(r.title) === wanted) ??
        (t.year ? same.find((r) => r.year === t.year) : undefined);
      if (!pick) return { tmdbId: null, anime: false, poster: null };
      id = pick.id;
    }
    const d = await this.tmdb.detail(type, id);
    return { tmdbId: id, anime: d.anime, poster: d.poster };
  }

  // ─── deleting ────────────────────────────────────────────────────────────

  /** One delete at a time: two requests must not race over the same folders. */
  delete(body: LibraryDeleteBody): Promise<LibraryDeleteResult> {
    const run = this.queue.then(() => this.deleteNow(body));
    this.queue = run.catch(() => {});
    return run;
  }

  private async deleteNow(body: LibraryDeleteBody): Promise<LibraryDeleteResult> {
    const results: LibraryDeleteResult['results'] = [];
    const removedFolders: string[] = [];
    const done: { root: LibraryRoot; segments: string[]; logical: string }[] = [];
    const parts: Part[] = [];
    const realRoots = new Map<LibraryRoot, string>();

    for (const { root, path } of body.items) {
      const fail = (error: string) => results.push({ root, path, ok: false, freedBytes: 0, error });
      const segments = path.split('/');
      if (segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('\0'))) {
        fail('That path is not valid');
        continue;
      }
      const rootPath = this.rootPath(root);
      let realRoot = realRoots.get(root);
      if (!realRoot) {
        realRoot = await realpath(rootPath).catch(() => undefined);
        if (!realRoot) {
          fail(`The ${root} folder (${rootPath}) is not visible to Aether`);
          continue;
        }
        if (realRoot === sep) throw new HttpError(400, 'BAD_ROOT', `The ${root} folder resolves to "/", so nothing will be deleted from it`);
        realRoots.set(root, realRoot);
      }
      const target = join(realRoot, ...segments);
      const st = await lstat(target).catch(() => null);
      if (!st) {
        fail('Already gone');
        continue;
      }
      if (st.isSymbolicLink()) {
        fail('A link, not a file: it is left alone');
        continue;
      }
      // Whatever the path passes through must stay inside the folder once links are resolved.
      const real = await realpath(target).catch(() => null);
      if (!real || real === realRoot || !real.startsWith(realRoot + sep)) {
        fail('That path leads outside the media folder');
        continue;
      }
      const logical = posix.join(rootPath, ...segments);
      const busy = (await this.transfers.downloadsUnder([logical])).active;
      if (busy.length > 0) {
        fail('Still downloading: cancel or finish the download first');
        continue;
      }
      const walked = await walk(target, '');
      const freedBytes = walked.files.reduce((n, f) => n + f.sizeBytes, st.isFile() ? st.size : 0);
      const part = this.partOf(root, segments, st.isFile(), walked);
      try {
        await rm(target, { recursive: true, force: false });
      } catch (err) {
        fail(deleteError(err, rootPath));
        continue;
      }
      results.push({ root, path, ok: true, freedBytes, error: null });
      done.push({ root, segments, logical });
      parts.push(part);
      removedFolders.push(...(await this.tidy(realRoot, segments, root)));
    }

    const logicalPaths = done.map((d) => d.logical);
    let forgottenDownloads = 0;
    if (body.forgetDownloads && logicalPaths.length > 0) {
      const { finished } = await this.transfers.downloadsUnder(logicalPaths);
      forgottenDownloads = await this.transfers.forgetFinished(finished);
    }
    const removed = mergeParts(parts, removedFolders);
    let batchEpisodes = 0;
    if (removed.length > 0) {
      // Downloads that still want these files must not bring them back.
      batchEpisodes = await this.hooks?.removed(removed).catch((err: unknown) => (this.log.warn({ err }, 'library: could not update batches'), 0)) ?? 0;
    }
    return {
      results,
      removed,
      batchEpisodes,
      freedBytes: results.reduce((n, r) => n + r.freedBytes, 0),
      removedFolders,
      forgottenDownloads,
      scan: await this.rescan(done),
    };
  }

  /** How a path under a media folder maps to a title, a season and episodes. */
  private partOf(root: LibraryRoot, segments: readonly string[], isFile: boolean, walked: Walked): Part {
    const folder = segments[0] as string;
    const parsed = parseFolderName(folder);
    const files = isFile ? [segments.join('/')] : walked.files.map((f) => [...segments, f.rel].join('/'));
    const episodes: Part['episodes'] = [];
    if (root === 'series') {
      for (const rel of files) {
        if (!isVideo(rel)) continue;
        const e = episodeOf(rel);
        if (e.season !== null && e.episode !== null) episodes.push({ season: e.season, episode: e.episode });
      }
    }
    const seasonDir = root === 'series' && segments.length === 2 && !isFile ? /^(?:season|series|s)[ ._-]?(\d{1,3})$/i.exec(segments[1] as string) : null;
    return {
      root,
      folder,
      type: root === 'movies' ? 'movie' : 'tv',
      tmdbId: parsed.tmdbId ?? this.meta[`${root}:${folder}`]?.tmdbId ?? null,
      name: parsed.name,
      year: parsed.year,
      whole: segments.length === 1,
      seasons: seasonDir ? [Number(seasonDir[1])] : [],
      episodes,
    };
  }

  /** What deleting these would also stop (batches still fetching them), without deleting anything. */
  async impact(body: LibraryImpactBody): Promise<LibraryImpact> {
    const parts: Part[] = [];
    for (const { root, path } of body.items) {
      const segments = path.split('/');
      if (segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('\0'))) continue;
      const realRoot = await realpath(this.rootPath(root)).catch(() => undefined);
      if (!realRoot) continue;
      const target = join(realRoot, ...segments);
      const st = await lstat(target).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;
      parts.push(this.partOf(root, segments, st.isFile(), await walk(target, '')));
    }
    // A title whose every picked file is gone leaves its folder too, but the picks here are what counts.
    return this.hooks?.impact(mergeParts(parts, [])) ?? { batches: [], pendingEpisodes: 0 };
  }

  /** Clears a parent folder left holding only artwork and subtitles; stops at the first one that holds more. */
  private async tidy(realRoot: string, segments: readonly string[], root: LibraryRoot): Promise<string[]> {
    const removed: string[] = [];
    for (let depth = segments.length - 1; depth >= 1; depth--) {
      const dir = join(realRoot, ...segments.slice(0, depth));
      const left = await walk(dir, '');
      if (left.truncated || left.files.some((f) => !SIDECAR.has(ext(f.rel)))) break;
      try {
        await rm(dir, { recursive: true, force: false });
      } catch {
        break;
      }
      removed.push(`${root}:${segments.slice(0, depth).join('/')}`);
    }
    return removed;
  }

  /** Tells Silo what changed, one title folder at a time, or the whole library when there are many. */
  private async rescan(done: readonly { root: LibraryRoot; segments: string[]; logical: string }[]): Promise<LibraryDeleteResult['scan']> {
    if (done.length === 0 || !this.settings().siloUrl) return 'skipped';
    const folders = [...new Set(done.map((d) => posix.join(this.rootPath(d.root), d.segments[0] ?? '')))];
    const scans = folders.length <= 3 ? folders : [undefined];
    const outcomes = await Promise.all(scans.map((f) => this.silo.scan(f)));
    // "In Silo" answers are cached for minutes: forget them now and again once Silo has had time to scan.
    this.silo.invalidate();
    setTimeout(() => this.silo.invalidate(), 15_000).unref();
    return outcomes.every((o) => o.ok) ? 'queued' : 'failed';
  }
}

/** Parts of one title (several picks) become one removal; a folder tidied away counts as the whole title. */
function mergeParts(parts: readonly Part[], removedFolders: readonly string[]): LibraryRemoval[] {
  const by = new Map<string, Part>();
  for (const p of parts) {
    const k = `${p.root}:${p.folder}`;
    const have = by.get(k);
    if (!have) {
      by.set(k, { ...p, seasons: [...p.seasons], episodes: [...p.episodes] });
      continue;
    }
    have.whole ||= p.whole;
    have.tmdbId ??= p.tmdbId;
    for (const n of p.seasons) if (!have.seasons.includes(n)) have.seasons.push(n);
    for (const e of p.episodes) if (!have.episodes.some((x) => x.season === e.season && x.episode === e.episode)) have.episodes.push(e);
  }
  return [...by.entries()].map(([k, { root: _root, folder: _folder, ...rest }]) => ({ ...rest, whole: rest.whole || removedFolders.includes(k) }));
}

/** A single loose file at the root, shaped like a walked folder. */
async function single(dir: string, name: string): Promise<Walked> {
  const st = await lstat(join(dir, name)).catch(() => null);
  return { files: st ? [{ rel: name, sizeBytes: st.size, mtimeMs: st.mtimeMs }] : [], truncated: false };
}

function deleteError(err: unknown, rootPath: string): string {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'EACCES' || code === 'EPERM') {
    return `Permission denied. Aether's account cannot delete in ${rootPath}: run it as the user that owns the files (PUID/PGID)`;
  }
  if (code === 'EROFS') return 'The media folder is mounted read-only';
  if (code === 'EBUSY') return 'The file is in use';
  return err instanceof Error ? err.message : 'Could not delete';
}
