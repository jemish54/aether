import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { normalizeProviders } from '@aether/shared';
import { readJson, writeJsonAtomic } from '../lib/json-file.js';

/**
 * Per-series provider pins, keyed by TMDB id string, in `series-providers.json`.
 * Empty selections are removed so the file only holds series with overrides.
 */
export class SeriesProvidersStore {
  private map: Record<string, string[]>;
  private writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly path: string,
    map: Record<string, string[]>,
  ) {
    this.map = map;
  }

  static async open(path: string): Promise<SeriesProvidersStore> {
    const raw = await readJson<unknown>(path, null);
    const map: Record<string, string[]> = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!/^[0-9]+$/.test(k) || !Array.isArray(v)) continue;
        const clean = normalizeProviders(v.filter((x): x is string => typeof x === 'string'));
        if (clean.length > 0) map[k] = clean;
      }
    }
    return new SeriesProvidersStore(path, map);
  }

  get(tmdbId: number): string[] {
    return this.map[String(tmdbId)] ?? [];
  }

  async set(tmdbId: number, providers: readonly string[]): Promise<string[]> {
    const clean = normalizeProviders(providers);
    const next = { ...this.map };
    if (clean.length === 0) delete next[String(tmdbId)];
    else next[String(tmdbId)] = clean;
    this.map = next;
    await this.persist();
    return clean;
  }

  private persist(): Promise<void> {
    const snapshot = this.map;
    const run = async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await writeJsonAtomic(this.path, snapshot);
    };
    this.writing = this.writing.then(run, run);
    return this.writing;
  }
}
