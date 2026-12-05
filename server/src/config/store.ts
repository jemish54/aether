import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import Value from 'typebox/value';
import {
  DEFAULT_MANIFEST_URL,
  MASK_CHAR,
  SECRET_KEYS,
  SettingsSchema,
  type Settings,
  type SettingsPatch,
} from '@aether/shared';

/** Per-provider state, keyed `<manifestUrl lowercased>:<id>` as in the Nuvio app. */
export interface ProviderState {
  enabled: boolean;
  settings?: Record<string, unknown>;
}

interface ConfigFile {
  version: 1;
  settings: Settings;
  providers: Record<string, ProviderState>;
}

type EnvVars = Record<string, string | undefined>;

function bool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

/** Environment variables seed the first config; config.json wins afterwards. */
export function defaultsFromEnv(env: EnvVars): Settings {
  const timeout = Number.parseInt(env.PROVIDER_TIMEOUT_MS ?? '', 10);
  return normalizeSettings({
    tmdbApiKey: env.TMDB_API_KEY ?? '',
    gopeedUrl: env.GOPEED_URL ?? '',
    gopeedToken: env.GOPEED_TOKEN ?? '',
    siloUrl: env.SILO_URL ?? '',
    siloJellyfinUrl: env.SILO_JELLYFIN_URL ?? '',
    siloApiKey: env.SILO_API_KEY ?? '',
    moviesRoot: env.MOVIES_ROOT || '/mnt/media/movies',
    seriesRoot: env.SERIES_ROOT || '/mnt/media/series',
    tagTmdbFolders: bool(env.TAG_TMDB_FOLDERS, false),
    providerTimeoutMs: Number.isInteger(timeout) ? timeout : 12_000,
    manifestUrls: (env.NUVIO_MANIFEST_URLS ?? DEFAULT_MANIFEST_URL)
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean),
    setupComplete: false,
  });
}

const trimSlash = (url: string): string => url.trim().replace(/\/+$/, '');

/** Nuvio rule: a repo URL without a `.json` file gets `/manifest.json` appended. */
export function normalizeManifestUrl(url: string): string {
  // Stremio install links use stremio://; the addon itself is served over https.
  const u = url.trim().replace(/^stremio:\/\//i, 'https://');
  if (!u) return u;
  const [base, query] = u.split('?', 2) as [string, string | undefined];
  const fixed = /\.json$/i.test(base) ? base : `${trimSlash(base)}/manifest.json`;
  return query ? `${fixed}?${query}` : fixed;
}

function normalizeRoot(path: string): string {
  const p = path.trim().replace(/\/+$/, '');
  return p === '' ? '/' : p;
}

export function normalizeSettings(s: Settings): Settings {
  return {
    ...s,
    tmdbApiKey: s.tmdbApiKey.trim(),
    gopeedToken: s.gopeedToken.trim(),
    siloApiKey: s.siloApiKey.trim(),
    gopeedUrl: trimSlash(s.gopeedUrl),
    siloUrl: trimSlash(s.siloUrl),
    siloJellyfinUrl: trimSlash(s.siloJellyfinUrl),
    moviesRoot: normalizeRoot(s.moviesRoot),
    seriesRoot: normalizeRoot(s.seriesRoot),
    manifestUrls: [...new Set(s.manifestUrls.map(normalizeManifestUrl).filter(Boolean))],
  };
}

/** `••••••••1a2b` for a set secret, '' for an unset one. Short secrets show no tail. */
export function maskSecret(value: string): string {
  if (!value) return '';
  return MASK_CHAR.repeat(8) + (value.length >= 12 ? value.slice(-4) : '');
}

export function maskSettings(s: Settings): Settings {
  const out = { ...s };
  for (const key of SECRET_KEYS) out[key] = maskSecret(s[key]);
  return out;
}

/** Keeps each field of `stored` that is valid, falling back to the default per field. */
function mergeValid(defaults: Settings, stored: unknown): Settings {
  const merged: Record<string, unknown> = { ...defaults };
  if (stored && typeof stored === 'object') {
    for (const [key, schema] of Object.entries(SettingsSchema.properties)) {
      const value = (stored as Record<string, unknown>)[key];
      if (value !== undefined && Value.Check(schema, value)) merged[key] = value;
    }
  }
  return normalizeSettings(merged as Settings);
}

/**
 * The whole of Aether's persistent state in one small JSON file.
 * Writes are serialized and atomic (temp file + rename), mode 0600 because it holds secrets.
 */
export class ConfigStore {
  private data: ConfigFile;
  private writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly path: string,
    data: ConfigFile,
  ) {
    this.data = data;
  }

  static async open(path: string, defaults: Settings): Promise<ConfigStore> {
    let raw: unknown = null;
    try {
      raw = JSON.parse(await readFile(path, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error(`Cannot read ${path}: ${(err as Error).message}`);
      }
    }
    const file = (raw ?? {}) as Partial<ConfigFile>;
    const providers =
      file.providers && typeof file.providers === 'object' ? (file.providers as Record<string, ProviderState>) : {};
    const settings = mergeValid(defaults, file.settings);
    // Installs from before onboarding existed already have a config file: don't send them through setup again.
    if (raw !== null && (file.settings as Partial<Settings> | undefined)?.setupComplete === undefined) {
      settings.setupComplete = true;
    }
    return new ConfigStore(path, { version: 1, settings, providers });
  }

  get settings(): Readonly<Settings> {
    return this.data.settings;
  }

  get providers(): Readonly<Record<string, ProviderState>> {
    return this.data.providers;
  }

  /** Applies a validated patch. A masked secret sent back unchanged keeps the stored value. */
  async updateSettings(patch: SettingsPatch): Promise<Settings> {
    const next: Settings = { ...this.data.settings };
    for (const [key, value] of Object.entries(patch) as [keyof Settings, Settings[keyof Settings]][]) {
      if (value === undefined) continue;
      if ((SECRET_KEYS as readonly string[]).includes(key) && typeof value === 'string' && value.startsWith(MASK_CHAR)) {
        continue;
      }
      (next as Record<string, unknown>)[key] = value;
    }
    this.data = { ...this.data, settings: normalizeSettings(next) };
    await this.persist();
    return this.data.settings;
  }

  async updateProviders(mutate: (providers: Record<string, ProviderState>) => void): Promise<void> {
    const providers = structuredClone(this.data.providers);
    mutate(providers);
    this.data = { ...this.data, providers };
    await this.persist();
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.data, null, 2);
    const run = async () => {
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${process.pid}.tmp`;
      await writeFile(tmp, snapshot, { mode: 0o600 });
      await rename(tmp, this.path);
    };
    this.writing = this.writing.then(run, run);
    return this.writing;
  }
}
