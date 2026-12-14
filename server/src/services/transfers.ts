/**
 * Download handoff and the transfer watcher.
 * - Builds the Silo path and creates the Gopeed task.
 * - Remembers which tasks Aether created (data/tasks.json) so the drawer can show the title.
 * - Polls only those tasks, in one batched request, and only while some are unfinished.
 * - When a task completes, scans its title folder in Silo, debounced per folder so a
 *   season finishing together triggers one scan.
 */
import { join, posix } from 'node:path';
import type {
  DownloadBody,
  DownloadStream,
  DownloadCreated,
  DownloadMedia,
  DownloadPreview,
  ScanState,
  Settings,
  Transfer,
  TransferAction,
  Transfers,
} from '@aether/shared';
import { HttpError } from '../lib/http.js';
import { readJson, writeJsonAtomic } from '../lib/json-file.js';
import { checkLink } from '../plugins/link-check.js';
import { resolvePage } from '../plugins/resolve-page.js';
import type { GopeedClient, GopeedTask } from './gopeed.js';
import { buildTarget, inferExt } from './naming.js';
import type { SiloService } from './silo.js';

interface Tracked {
  media: DownloadMedia;
  path: string;
  titleFolder: string;
  createdAt: string;
  /** null until the task completes. */
  scan: ScanState | null;
}

interface Log {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

const KEEP_FINISHED_MS = 30 * 24 * 60 * 60_000;
const MAX_LISTED = 200;
/** Time a send may spend checking its link, and looking behind a web page for the file. */
const SEND_CHECK_MS = 8_000;
const SEND_RESOLVE_MS = 15_000;

/** How a send checks its link; tests swap in fakes. */
export interface LinkTools {
  check: typeof checkLink;
  resolve: typeof resolvePage;
}

const ACTIVE_ORDER: Record<Transfer['status'], number> = { running: 0, wait: 1, ready: 2, pause: 3, error: 4, done: 5 };

/** Where a task put its data: the folder it was given, and the file or folder named inside it. */
export function taskLocations(task: GopeedTask): string[] {
  const dir = task.meta?.opts?.path;
  if (!dir) return [];
  const name = task.meta?.opts?.name || task.meta?.res?.name || task.name;
  return name ? [dir, posix.join(dir, name)] : [dir];
}

/** Is `child` the same as `parent`, or inside it? Compared by whole path segments. */
export function within(parent: string, child: string): boolean {
  const a = posix.normalize(parent).replace(/\/+$/, '');
  const b = posix.normalize(child).replace(/\/+$/, '');
  return b === a || b.startsWith(`${a}/`);
}

export function toTransfer(task: GopeedTask, tracked?: Tracked): Transfer {
  const size = task.meta?.res?.size;
  const total = size && size > 0 ? size : null;
  const downloaded = task.progress?.downloaded ?? 0;
  const speed = task.status === 'running' ? (task.progress?.speed ?? 0) : 0;
  return {
    id: task.id,
    name: task.name || task.meta?.opts?.name || task.meta?.res?.name || task.meta?.req?.url || task.id,
    status: task.status,
    protocol: task.protocol ?? '',
    progress: task.status === 'done' ? 1 : total ? Math.min(1, downloaded / total) : null,
    downloaded,
    total,
    speed,
    etaSeconds: speed > 0 && total ? Math.max(0, Math.ceil((total - downloaded) / speed)) : null,
    path: task.meta?.opts?.path ?? tracked?.path ?? '',
    createdAt: task.createdAt ?? tracked?.createdAt ?? '',
    media: tracked?.media ?? null,
    scan: tracked?.scan ?? null,
  };
}

export class TransferService {
  pollMs = 10_000;
  scanDelayMs = 30_000;
  log: Log = { info() {}, warn() {} };
  links: LinkTools = { check: checkLink, resolve: resolvePage };

  private tracked: Record<string, Tracked> = {};
  private poller: NodeJS.Timeout | null = null;
  private ticking = false;
  private readonly scanTimers = new Map<string, NodeJS.Timeout>();
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: string,
    private readonly gopeed: GopeedClient,
    private readonly silo: SiloService,
    private readonly settings: () => Readonly<Settings>,
  ) {}

  static async open(
    dataDir: string,
    gopeed: GopeedClient,
    silo: SiloService,
    settings: () => Readonly<Settings>,
  ): Promise<TransferService> {
    const svc = new TransferService(join(dataDir, 'tasks.json'), gopeed, silo, settings);
    const stored = await readJson<Record<string, Tracked>>(svc.file, {});
    const cutoff = Date.now() - KEEP_FINISHED_MS;
    for (const [id, t] of Object.entries(stored ?? {})) {
      if (!t || typeof t !== 'object' || !t.titleFolder) continue;
      if (t.scan && t.scan !== 'pending' && Date.parse(t.createdAt) < cutoff) continue;
      svc.tracked[id] = t;
    }
    return svc;
  }

  /** Begins watching; a no-op until some tracked task is unfinished. */
  start(): void {
    // Scans interrupted by a restart run again.
    for (const t of Object.values(this.tracked)) if (t.scan === 'pending') this.scheduleScan(t.titleFolder);
    this.ensurePolling();
  }

  stop(): void {
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
    for (const timer of this.scanTimers.values()) clearTimeout(timer);
    this.scanTimers.clear();
  }

  preview(body: DownloadBody): DownloadPreview {
    return this.plan(body).preview;
  }

  private plan({ media, stream }: DownloadBody): { preview: DownloadPreview; titleFolder: string } {
    if (stream.protocol === 'dash') {
      throw new HttpError(400, 'NOT_SENDABLE', 'DASH streams cannot be downloaded by Gopeed');
    }
    if (media.type === 'tv' && (media.season === undefined || media.episode === undefined)) {
      throw new HttpError(400, 'BAD_REQUEST', 'An episode download needs a season and an episode');
    }
    const ext = inferExt({ protocol: stream.protocol, url: stream.url, title: stream.title ?? '', name: stream.name ?? '' });
    const target = buildTarget(media, this.settings(), ext);
    const keepsOwnName = stream.protocol === 'torrent';
    return {
      preview: {
        directory: target.directory,
        filename: keepsOwnName ? '' : target.filename,
        path: keepsOwnName ? target.directory : target.path,
        ext,
        keepsOwnName,
      },
      titleFolder: target.titleFolder,
    };
  }

  async create(body: DownloadBody): Promise<DownloadCreated> {
    const { preview: p, titleFolder } = this.plan(body);
    const url = await this.fileUrl(body.stream);
    const taskId = await this.gopeed.create({
      url,
      headers: body.stream.protocol === 'torrent' ? undefined : body.stream.headers,
      name: p.keepsOwnName ? undefined : p.filename,
      path: p.directory,
      // A Stremio torrent names the one file this title is (an episode in a season pack, say).
      selectFiles: body.stream.protocol === 'torrent' && typeof body.stream.fileIdx === 'number' ? [body.stream.fileIdx] : undefined,
    });
    this.tracked[taskId] = {
      media: body.media,
      path: p.path,
      titleFolder,
      createdAt: new Date().toISOString(),
      scan: null,
    };
    await this.save();
    this.ensurePolling();
    return { taskId, path: p.path };
  }

  /**
   * The URL Gopeed should fetch. A link the inspector already found to be a file goes as is.
   * Otherwise it is checked: a web page is looked behind for its file, and a send is refused
   * when none is found, so Gopeed never saves a page as the film. A resolved file link that
   * has since expired is found again from its page.
   */
  private async fileUrl(s: DownloadStream): Promise<string> {
    if (s.protocol !== 'http') return s.url;
    if (s.linkKind === 'file' && !s.pageUrl) return s.url;
    const headers = s.headers ?? {};
    const r = await this.links.check(s.url, headers, AbortSignal.timeout(SEND_CHECK_MS));
    if (r.kind === 'file') return s.url;
    const page = r.kind === 'page' ? s.url : r.kind === 'unreachable' ? s.pageUrl : null;
    if (!page) return s.url;
    const file = await this.links.resolve(page, headers, AbortSignal.timeout(SEND_RESOLVE_MS));
    if (file) {
      this.log.info({ page, file: file.url }, 'resolved a web page to its file');
      return file.url;
    }
    if (r.kind === 'page') {
      throw new HttpError(
        422,
        'LINK_IS_PAGE',
        'This link opens a web page, and Aether could not find the file behind it (the site may need a browser). Pick another stream.',
      );
    }
    return s.url;
  }

  async list(): Promise<Transfers> {
    if (!this.gopeed.configured) return { configured: false, tasks: [] };
    const tasks = await this.gopeed.list();
    // The drawer polls this anyway: catch completions here too, without waiting for the watcher.
    for (const task of tasks) if (task.status === 'done') this.markDone(task.id);
    const transfers = tasks
      .map((task) => toTransfer(task, this.tracked[task.id]))
      .sort((a, b) => ACTIVE_ORDER[a.status] - ACTIVE_ORDER[b.status] || b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_LISTED);
    return { configured: true, tasks: transfers };
  }

  async action(id: string, action: TransferAction): Promise<void> {
    if (action === 'pause') {
      await this.gopeed.pause(id);
      return;
    }
    if (action === 'resume') {
      await this.gopeed.resume(id);
      this.ensurePolling();
      return;
    }
    // Removing clears everything Aether and Gopeed hold for the download: the Gopeed task,
    // its partial file, and Aether's record of it.
    const [task] = await this.gopeed.list([id]);
    if (!task && !this.tracked[id]) throw new HttpError(404, 'NOT_FOUND', 'Transfer not found');
    // A finished file is part of the library now: never delete it from here.
    if (task) await this.gopeed.remove(id, task.status !== 'done');
    if (this.tracked[id]) {
      delete this.tracked[id];
      await this.save();
    }
  }

  /**
   * Gopeed's tasks whose files sit under one of `paths`, split into those still moving and
   * those finished. The library cleaner uses it to refuse deleting a file mid-download and to
   * drop the records of what it deleted. An unreachable Gopeed means no tasks, not an error.
   */
  async downloadsUnder(paths: readonly string[]): Promise<{ active: GopeedTask[]; finished: GopeedTask[] }> {
    const out = { active: [] as GopeedTask[], finished: [] as GopeedTask[] };
    if (!this.gopeed.configured || paths.length === 0) return out;
    const tasks = await this.gopeed.list().catch(() => [] as GopeedTask[]);
    for (const task of tasks) {
      if (!taskLocations(task).some((where) => paths.some((p) => within(p, where)))) continue;
      (task.status === 'done' ? out.finished : out.active).push(task);
    }
    return out;
  }

  /** Drops finished tasks (and Aether's record of them) without touching any file. */
  async forgetFinished(tasks: readonly GopeedTask[]): Promise<number> {
    let n = 0;
    for (const task of tasks) {
      if (task.status !== 'done') continue;
      try {
        await this.gopeed.remove(task.id, false);
        n++;
      } catch (err) {
        this.log.warn({ err }, 'could not remove a finished Gopeed task');
      }
      delete this.tracked[task.id];
    }
    await this.save();
    return n;
  }

  /** Title folders Aether has downloaded into, for marking library entries. */
  trackedFolders(): string[] {
    return Object.values(this.tracked).map((t) => t.titleFolder);
  }

  /** One watcher pass. Public so tests can drive it without timers. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    const pending = Object.keys(this.tracked).filter((id) => this.tracked[id]?.scan === null);
    if (pending.length === 0 || !this.gopeed.configured) {
      this.stopPolling();
      return;
    }
    this.ticking = true;
    try {
      const tasks = await this.gopeed.list(pending);
      const seen = new Set(tasks.map((t) => t.id));
      let changed = false;
      for (const id of pending) {
        if (!seen.has(id)) {
          // Removed in Gopeed's own UI.
          delete this.tracked[id];
          changed = true;
        }
      }
      for (const task of tasks) if (task.status === 'done') this.markDone(task.id);
      if (changed) await this.save();
    } catch (err) {
      this.log.warn({ err }, 'transfer watcher: Gopeed poll failed');
    } finally {
      this.ticking = false;
    }
  }

  /** Waits for every debounced scan to run now (tests and shutdown). */
  async flushScans(): Promise<void> {
    const folders = [...this.scanTimers.keys()];
    for (const folder of folders) {
      clearTimeout(this.scanTimers.get(folder));
      this.scanTimers.delete(folder);
    }
    await Promise.all(folders.map((f) => this.runScan(f)));
  }

  private markDone(id: string): void {
    const t = this.tracked[id];
    if (!t || t.scan !== null) return;
    t.scan = 'pending';
    void this.save();
    this.log.info({ id, path: t.path }, 'download complete');
    this.scheduleScan(t.titleFolder);
  }

  private scheduleScan(folder: string): void {
    const existing = this.scanTimers.get(folder);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.scanTimers.delete(folder);
      void this.runScan(folder);
    }, this.scanDelayMs);
    timer.unref();
    this.scanTimers.set(folder, timer);
  }

  private async runScan(folder: string): Promise<void> {
    let state: ScanState;
    if (!this.silo.scanConfigured) {
      state = 'skipped';
    } else {
      const result = await this.silo.scan(folder);
      state = result.ok ? 'queued' : 'failed';
      this.log[result.ok ? 'info' : 'warn']({ folder, mode: result.mode }, `Silo scan: ${result.detail}`);
    }
    for (const t of Object.values(this.tracked)) if (t.titleFolder === folder && t.scan === 'pending') t.scan = state;
    await this.save();
  }

  private ensurePolling(): void {
    if (this.poller) return;
    if (!Object.values(this.tracked).some((t) => t.scan === null)) return;
    this.poller = setInterval(() => void this.tick(), this.pollMs);
    this.poller.unref();
  }

  private stopPolling(): void {
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
  }

  private save(): Promise<void> {
    this.saving = this.saving
      .catch(() => {})
      .then(() => writeJsonAtomic(this.file, this.tracked))
      .catch((err: unknown) => this.log.warn({ err }, 'could not save tasks.json'));
    return this.saving;
  }
}
