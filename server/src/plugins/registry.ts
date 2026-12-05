import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type vm from 'node:vm';
import Value from 'typebox/value';
import { Type, type Static } from 'typebox';
import type { MediaType, PluginsState, ProviderInfo, RefreshResult, RepoInfo, SourceKind } from '@aether/shared';
import type { ConfigStore } from '../config/store.js';
import { compileProvider } from './sandbox.js';
import { isStremioManifest, parseStremioManifest, redactAddonUrl, type StremioAddon } from './stremio.js';

/** Manifest format shared with the Nuvio app (PluginManifestParser.kt). */
const ScraperEntrySchema = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._-]+$' }),
  name: Type.String({ minLength: 1 }),
  filename: Type.String({ minLength: 1 }),
  version: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  logo: Type.Optional(Type.String()),
  supportedTypes: Type.Optional(Type.Array(Type.String())),
  formats: Type.Optional(Type.Union([Type.Array(Type.String()), Type.Null()])),
  enabled: Type.Optional(Type.Boolean()),
  hasSettings: Type.Optional(Type.Boolean()),
});
type ScraperEntry = Static<typeof ScraperEntrySchema>;

const ManifestSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  version: Type.String(),
  scrapers: Type.Array(Type.Unknown(), { minItems: 1 }),
});

interface RepoRecord {
  url: string;
  /** Absent in indexes written before Stremio support: those are Nuvio repos. */
  kind?: SourceKind;
  /** A Stremio addon's manifest, read once per sync. */
  addon?: StremioAddon;
  name: string;
  version: string;
  fetchedAt: string | null;
  error?: string;
  scrapers: ScraperEntry[];
  /** Version of each script on disk, by scraper id. */
  scriptVersions: Record<string, string>;
  scriptErrors: Record<string, string>;
}

interface IndexFile {
  version: 1;
  repos: Record<string, RepoRecord>;
}

interface RunnableBase {
  key: string;
  id: string;
  name: string;
}

/** A Nuvio scraper: a compiled script run in the sandbox. */
export interface NuvioRunnable extends RunnableBase {
  kind: 'nuvio';
  settings: Record<string, unknown>;
  script: vm.Script;
  /** Other repos' copies of this scraper, best first: tried in turn when this one finds nothing. */
  fallbacks: string[];
}

/** A Stremio addon: streams fetched from its HTTP API. */
export interface StremioRunnable extends RunnableBase {
  kind: 'stremio';
  manifestUrl: string;
  addon: StremioAddon;
}

export type RunnableProvider = NuvioRunnable | StremioRunnable;

const MAX_SCRIPT_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT = 15_000;
const DOWNLOAD_CONCURRENCY = 6;

/**
 * Repos often carry copies of the same scraper (NuvioHub's 15 repos: 31 copies among 260).
 * Copies share an id, compared without case or punctuation.
 */
const sameScraper = (id: string): string => id.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Version order for "1.2.10" > "1.2.9"; non-numeric parts are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = a.match(/\d+/g)?.map(Number) ?? [];
  const pb = b.match(/\d+/g)?.map(Number) ?? [];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export const providerKey = (repoUrl: string, id: string): string => `${repoUrl.toLowerCase()}:${id}`;
const repoHash = (repoUrl: string): string => createHash('sha1').update(repoUrl.toLowerCase()).digest('hex').slice(0, 12);

/** Nuvio rule: base = manifest URL minus query and `/manifest.json`; absolute filenames win. */
export function scriptUrl(manifestUrl: string, filename: string): string {
  if (/^https?:\/\//i.test(filename)) return filename;
  const base = manifestUrl.split('?')[0]!.replace(/\/[^/]*\.json$/i, '');
  return `${base}/${filename.replace(/^\/+/, '')}`;
}

async function fetchText(url: string, maxBytes: number): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), redirect: 'follow' });
  // Addon URLs can hold API keys in their path: messages show a redacted form.
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${redactAddonUrl(url)}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new Error(`${redactAddonUrl(url)} is larger than ${maxBytes} bytes`);
  const text = await res.text();
  if (text.length > maxBytes) throw new Error(`${redactAddonUrl(url)} is larger than ${maxBytes} bytes`);
  return text;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Owns provider repositories: manifests, cached scripts on disk, and compiled scripts in memory.
 * Scripts are compiled lazily, on a provider's first run, and kept for reuse.
 */
export class PluginRegistry {
  private index: IndexFile = { version: 1, repos: {} };
  private compiled = new Map<string, vm.Script>();
  /** When each provider last found streams (kept in memory: a restart relearns it in one search). */
  private lastFound = new Map<string, number>();
  private syncing: Promise<RefreshResult> | null = null;

  private constructor(
    private readonly dir: string,
    private readonly config: ConfigStore,
  ) {}

  static async open(dataDir: string, config: ConfigStore): Promise<PluginRegistry> {
    const reg = new PluginRegistry(join(dataDir, 'providers'), config);
    try {
      const raw = JSON.parse(await readFile(join(reg.dir, 'index.json'), 'utf8')) as IndexFile;
      if (raw?.version === 1 && raw.repos && typeof raw.repos === 'object') reg.index = raw;
    } catch {
      // First run, or a damaged index: the next sync rebuilds it.
    }
    return reg;
  }

  get isSyncing(): boolean {
    return this.syncing !== null;
  }

  /** True when no configured repo has ever been fetched. */
  get needsInitialSync(): boolean {
    return this.config.settings.manifestUrls.some((u) => !this.index.repos[u]?.fetchedAt);
  }

  private scriptPath(repoUrl: string, id: string): string {
    return join(this.dir, repoHash(repoUrl), `${id}.js`);
  }

  private isEnabled(repoUrl: string, s: { id: string; enabled?: boolean }): boolean {
    return this.config.providers[providerKey(repoUrl, s.id)]?.enabled ?? s.enabled ?? true;
  }

  private activeRepos(): RepoRecord[] {
    return this.config.settings.manifestUrls.map((u) => this.index.repos[u]).filter((r): r is RepoRecord => !!r);
  }

  /**
   * Copies of one scraper among the enabled, ready ones, in the order they are tried: the copy
   * that most recently found streams, then the highest version, then the repo listed first.
   * Version numbers from different authors say little (NuvioHub's newest HDHub4U copy finds
   * nothing while an older one works), so a copy that delivers moves to the front. Stremio
   * addons are never merged: the same addon twice is two configurations (two debrid accounts,
   * say). Only groups with more than one copy are returned.
   */
  private copies(type?: MediaType): string[][] {
    const groups = new Map<string, { key: string; version: string; order: number }[]>();
    let order = 0;
    for (const r of this.activeRepos()) {
      for (const sc of r.scrapers) {
        if (!this.isEnabled(r.url, sc) || r.scriptErrors[sc.id] || r.scriptVersions[sc.id] === undefined) continue;
        if (type && sc.supportedTypes && !sc.supportedTypes.includes(type)) continue;
        const id = sameScraper(sc.id);
        const group = groups.get(id) ?? [];
        group.push({ key: providerKey(r.url, sc.id), version: sc.version ?? '', order: order++ });
        groups.set(id, group);
      }
    }
    const found = (key: string) => this.lastFound.get(key) ?? 0;
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .map((g) =>
        g
          .sort((a, b) => found(b.key) - found(a.key) || compareVersions(b.version, a.version) || a.order - b.order)
          .map((c) => c.key),
      );
  }

  /** Each copy that does not run first, mapped to the key of the copy that does. */
  private duplicates(type?: MediaType): Map<string, string> {
    const skipped = new Map<string, string>();
    for (const [first, ...rest] of this.copies(type)) for (const key of rest) skipped.set(key, first!);
    return skipped;
  }

  /** Records that a provider found streams, so its copy is tried first from now on. */
  noteFound(key: string): void {
    this.lastFound.set(key, Date.now());
  }

  state(): PluginsState {
    const repos: RepoInfo[] = this.config.settings.manifestUrls.map((url) => {
      const r = this.index.repos[url];
      return {
        url,
        kind: r?.fetchedAt ? (r.kind ?? 'nuvio') : null,
        name: r?.name ?? '',
        version: r?.version ?? '',
        providerCount: r?.addon ? 1 : (r?.scrapers.length ?? 0),
        fetchedAt: r?.fetchedAt ?? null,
        ...(r?.error ? { error: r.error } : {}),
      };
    });
    const duplicates = this.duplicates();
    const providers: ProviderInfo[] = this.activeRepos().flatMap((r): ProviderInfo[] =>
      r.addon
        ? [this.addonInfo(r, r.addon)]
        : r.scrapers.map((s) => {
        const key = providerKey(r.url, s.id);
        const error = r.scriptErrors[s.id];
        return {
          key,
          kind: 'nuvio' as const,
          id: s.id,
          name: s.name,
          version: s.version ?? '',
          description: s.description ?? '',
          logo: s.logo ?? '',
          repoUrl: r.url,
          supportedTypes: s.supportedTypes ?? ['movie', 'tv'],
          formats: s.formats ?? [],
          enabled: this.isEnabled(r.url, s),
          hasSettings: s.hasSettings ?? false,
          settings: this.config.providers[key]?.settings ?? {},
          ready: !error && r.scriptVersions[s.id] !== undefined,
          ...(error ? { error } : {}),
          ...(duplicates.has(key) ? { duplicateOf: duplicates.get(key) } : {}),
        };
      }),
    );
    return { repos, providers, syncing: this.isSyncing };
  }

  private addonInfo(r: RepoRecord, a: StremioAddon): ProviderInfo {
    const key = providerKey(r.url, a.id);
    return {
      key,
      kind: 'stremio',
      id: a.id,
      name: a.name,
      version: a.version,
      description: a.description,
      logo: a.logo,
      repoUrl: r.url,
      supportedTypes: a.types,
      formats: [],
      enabled: this.isEnabled(r.url, a),
      // Stremio addons are configured through their own URL, not in Aether.
      hasSettings: false,
      settings: {},
      // A failed manifest refresh keeps the last good one: the addon's API may still answer.
      ready: true,
      ...(r.error ? { error: r.error } : {}),
    };
  }

  counts(): { total: number; enabled: number } {
    const providers = this.state().providers;
    return { total: providers.length, enabled: providers.filter((p) => p.enabled && p.ready).length };
  }

  /** Fetches every configured manifest and downloads changed scripts (all of them when `force`). */
  sync(opts: { force?: boolean; only?: string } = {}): Promise<RefreshResult> {
    if (this.syncing) return this.syncing;
    this.syncing = this.doSync(opts).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async doSync({ force = false, only }: { force?: boolean; only?: string }): Promise<RefreshResult> {
    const started = performance.now();
    const urls = this.config.settings.manifestUrls.filter((u) => !only || u === only);
    const repoResults: RefreshResult['repos'] = [];

    for (const url of urls) {
      const prev = this.index.repos[url];
      try {
        const manifest = JSON.parse(await fetchText(url, 1024 * 1024)) as unknown;
        if (isStremioManifest(manifest)) {
          const addon = parseStremioManifest(manifest);
          this.index.repos[url] = {
            url,
            kind: 'stremio',
            addon,
            name: addon.name,
            version: addon.version,
            fetchedAt: new Date().toISOString(),
            scrapers: [],
            scriptVersions: {},
            scriptErrors: {},
          };
          repoResults.push({ url, ok: true, providers: 1 });
          continue;
        }
        if (!Value.Check(ManifestSchema, manifest)) {
          throw new Error('not a Nuvio repository or a Stremio addon manifest');
        }
        const scrapers = manifest.scrapers.filter((s): s is ScraperEntry => Value.Check(ScraperEntrySchema, s));
        const record: RepoRecord = {
          url,
          kind: 'nuvio',
          name: manifest.name,
          version: manifest.version,
          fetchedAt: new Date().toISOString(),
          scrapers,
          scriptVersions: { ...prev?.scriptVersions },
          scriptErrors: {},
        };
        await this.downloadScripts(record, force);
        // Forget scripts for scrapers the manifest no longer lists.
        for (const id of Object.keys(record.scriptVersions)) {
          if (!scrapers.some((s) => s.id === id)) delete record.scriptVersions[id];
        }
        this.index.repos[url] = record;
        repoResults.push({ url, ok: true, providers: scrapers.length });
      } catch (err) {
        const error = err instanceof SyntaxError ? 'manifest is not valid JSON' : (err as Error).message;
        this.index.repos[url] = {
          ...(prev ?? { url, name: '', version: '', scrapers: [], scriptVersions: {}, scriptErrors: {} }),
          fetchedAt: prev?.fetchedAt ?? null,
          error,
        };
        repoResults.push({ url, ok: false, providers: prev?.scrapers.length ?? 0, error });
      }
    }

    await this.prune();

    const state = this.state();
    return {
      durationMs: Math.round(performance.now() - started),
      repos: repoResults,
      providers: {
        total: state.providers.length,
        ready: state.providers.filter((p) => p.ready).length,
        enabled: state.providers.filter((p) => p.enabled && p.ready).length,
        failed: state.providers.filter((p) => p.error).map((p) => ({ key: p.key, name: p.name, error: p.error ?? '' })),
      },
    };
  }

  private async downloadScripts(record: RepoRecord, force: boolean): Promise<void> {
    await mkdir(join(this.dir, repoHash(record.url)), { recursive: true });
    await mapLimit(record.scrapers, DOWNLOAD_CONCURRENCY, async (s) => {
      const version = s.version ?? '';
      const path = this.scriptPath(record.url, s.id);
      const key = providerKey(record.url, s.id);
      const upToDate = !force && record.scriptVersions[s.id] === version && (await readFile(path, 'utf8').then(() => true, () => false));
      if (upToDate) return;
      try {
        const code = await fetchText(scriptUrl(record.url, s.filename), MAX_SCRIPT_BYTES);
        compileProvider(code, `${s.id}.js`); // reject syntax errors before caching
        const tmp = `${path}.tmp`;
        await writeFile(tmp, code);
        await rename(tmp, path);
        record.scriptVersions[s.id] = version;
        this.compiled.delete(key);
      } catch (err) {
        record.scriptErrors[s.id] = err instanceof SyntaxError ? `syntax error: ${err.message}` : (err as Error).message;
      }
    });
  }

  /** Removes repos that are no longer configured, with their cached scripts. */
  async prune(): Promise<void> {
    for (const url of Object.keys(this.index.repos)) {
      if (!this.config.settings.manifestUrls.includes(url)) await this.forgetRepo(url);
    }
    await this.saveIndex();
  }

  private async forgetRepo(url: string): Promise<void> {
    delete this.index.repos[url];
    for (const key of this.compiled.keys()) if (key.startsWith(`${url.toLowerCase()}:`)) this.compiled.delete(key);
    await rm(join(this.dir, repoHash(url)), { recursive: true, force: true });
  }

  private async saveIndex(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = join(this.dir, 'index.json.tmp');
    await writeFile(tmp, JSON.stringify(this.index));
    await rename(tmp, join(this.dir, 'index.json'));
  }

  async setEnabled(key: string, enabled: boolean): Promise<boolean> {
    if (!this.state().providers.some((p) => p.key === key)) return false;
    await this.config.updateProviders((p) => {
      p[key] = { ...p[key], enabled };
    });
    return true;
  }

  /** Turns every provider of one source on or off. False when the source has none. */
  async setRepoEnabled(url: string, enabled: boolean): Promise<boolean> {
    const keys = this.state().providers.filter((p) => p.repoUrl === url).map((p) => p.key);
    if (keys.length === 0) return false;
    await this.config.updateProviders((p) => {
      for (const key of keys) p[key] = { ...p[key], enabled };
    });
    return true;
  }

  async setProviderSettings(key: string, settings: Record<string, unknown>): Promise<boolean> {
    const provider = this.state().providers.find((p) => p.key === key);
    if (!provider) return false;
    await this.config.updateProviders((p) => {
      p[key] = { enabled: p[key]?.enabled ?? provider.enabled, settings };
    });
    return true;
  }

  /** Enabled, ready providers for a media type, compiled on first use. */
  async runnable(type: MediaType): Promise<RunnableProvider[]> {
    const out: RunnableProvider[] = [];
    const fallbacks = new Map<string, string[]>();
    const skipped = new Set<string>();
    for (const [first, ...rest] of this.copies(type)) {
      fallbacks.set(first!, rest);
      for (const key of rest) skipped.add(key);
    }
    for (const r of this.activeRepos()) {
      if (r.addon) {
        const a = r.addon;
        if (this.isEnabled(r.url, a) && a.types.includes(type)) {
          out.push({ kind: 'stremio', key: providerKey(r.url, a.id), id: a.id, name: a.name, manifestUrl: r.url, addon: a });
        }
        continue;
      }
      for (const s of r.scrapers) {
        if (!this.isEnabled(r.url, s) || r.scriptErrors[s.id] || r.scriptVersions[s.id] === undefined) continue;
        if (s.supportedTypes && !s.supportedTypes.includes(type)) continue;
        const key = providerKey(r.url, s.id);
        // Another repo's copy of this scraper runs first; this one is compiled only if needed.
        if (skipped.has(key)) continue;
        const p = await this.compile(r, s, fallbacks.get(key) ?? []);
        if (p) out.push(p);
      }
    }
    return out;
  }

  /** A skipped copy, compiled when the copy before it found nothing. null once it is gone. */
  async copy(key: string): Promise<NuvioRunnable | null> {
    for (const r of this.activeRepos()) {
      const s = r.scrapers.find((x) => providerKey(r.url, x.id) === key);
      if (s && this.isEnabled(r.url, s) && !r.scriptErrors[s.id] && r.scriptVersions[s.id] !== undefined) {
        return this.compile(r, s, []);
      }
    }
    return null;
  }

  private async compile(r: RepoRecord, s: RepoRecord['scrapers'][number], fallbacks: string[]): Promise<NuvioRunnable | null> {
    const key = providerKey(r.url, s.id);
    let script = this.compiled.get(key);
    if (!script) {
      try {
        script = compileProvider(await readFile(this.scriptPath(r.url, s.id), 'utf8'), `${s.id}.js`);
        this.compiled.set(key, script);
      } catch (err) {
        r.scriptErrors[s.id] = (err as Error).message;
        return null;
      }
    }
    return { kind: 'nuvio', key, id: s.id, name: s.name, settings: this.config.providers[key]?.settings ?? {}, script, fallbacks };
  }
}
