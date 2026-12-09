import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import Value from 'typebox/value';
import {
  DEFAULT_HOME_RAILS,
  HomeLayoutSchema,
  MAX_CUSTOM_ITEMS,
  MAX_RAILS,
  type CustomItem,
  type HomeLayout,
  type HomeRail,
} from '@aether/shared';
import { HttpError } from '../lib/http.js';
import { readJson, writeJsonAtomic } from '../lib/json-file.js';

const defaults = (): HomeLayout => ({ rails: structuredClone([...DEFAULT_HOME_RAILS]) });

/** The home page's rows, in `home.json`. Writes are serialized and atomic, like config.json. */
export class HomeStore {
  private layout: HomeLayout;
  private writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly path: string,
    layout: HomeLayout,
  ) {
    this.layout = layout;
  }

  static async open(path: string): Promise<HomeStore> {
    const raw = await readJson<unknown>(path, null);
    // A missing or damaged file means the default rows, never a blank page.
    const valid = Value.Check(HomeLayoutSchema, raw) && new Set(raw.rails.map((r) => r.id)).size === raw.rails.length;
    return new HomeStore(path, valid ? (raw as HomeLayout) : defaults());
  }

  get(): HomeLayout {
    return this.layout;
  }

  /** Replaces the whole layout. Ids must be unique; the schema has already checked the rest. */
  async set(next: HomeLayout): Promise<HomeLayout> {
    if (new Set(next.rails.map((r) => r.id)).size !== next.rails.length) {
      throw new HttpError(400, 'DUPLICATE_RAIL', 'Two rows share the same id');
    }
    this.layout = { rails: next.rails };
    await this.persist();
    return this.layout;
  }

  async reset(): Promise<HomeLayout> {
    return this.set(defaults());
  }

  /** Adds an empty hand-made list at the end. */
  async addCustom(title: string): Promise<{ layout: HomeLayout; id: string }> {
    if (this.layout.rails.length >= MAX_RAILS) {
      throw new HttpError(400, 'TOO_MANY_RAILS', `The home page holds at most ${MAX_RAILS} rows`);
    }
    const id = `list-${randomUUID().slice(0, 8)}`;
    const rail: HomeRail = { id, title: title.trim() || 'My list', hidden: false, source: { kind: 'custom', items: [] } };
    return { layout: await this.set({ rails: [...this.layout.rails, rail] }), id };
  }

  private custom(id: string): { rail: HomeRail; items: CustomItem[] } {
    const rail = this.layout.rails.find((r) => r.id === id);
    if (!rail || rail.source.kind !== 'custom') throw new HttpError(404, 'LIST_NOT_FOUND', 'No such list on the home page');
    return { rail, items: rail.source.items };
  }

  /** Adds a title to a hand-made list. Adding one that is already there changes nothing. */
  async addItem(id: string, item: CustomItem): Promise<HomeLayout> {
    const { items } = this.custom(id);
    if (items.some((i) => i.type === item.type && i.id === item.id)) return this.layout;
    if (items.length >= MAX_CUSTOM_ITEMS) {
      throw new HttpError(400, 'LIST_FULL', `A list holds at most ${MAX_CUSTOM_ITEMS} titles`);
    }
    return this.set({
      rails: this.layout.rails.map((r) => (r.id === id ? { ...r, source: { kind: 'custom', items: [...items, item] } } : r)),
    });
  }

  async removeItem(id: string, type: CustomItem['type'], tmdbId: number): Promise<HomeLayout> {
    const { items } = this.custom(id);
    return this.set({
      rails: this.layout.rails.map((r) =>
        r.id === id ? { ...r, source: { kind: 'custom', items: items.filter((i) => !(i.type === type && i.id === tmdbId)) } } : r,
      ),
    });
  }

  private persist(): Promise<void> {
    const snapshot = this.layout;
    const run = async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await writeJsonAtomic(this.path, snapshot);
    };
    this.writing = this.writing.then(run, run);
    return this.writing;
  }
}
