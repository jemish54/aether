export interface TtlCacheOptions<V> {
  /** Total weight the cache may hold, e.g. bytes. Oldest entries are evicted to stay under it. */
  maxWeight?: number;
  /** Weight of one value. Required for maxWeight to have an effect. */
  weigh?: (value: V) => number;
}

/**
 * Bounded TTL cache with in-flight de-duplication: concurrent misses for one key share a
 * single load, and failed loads are not cached. Bounded by entry count and, optionally, by
 * total weight; the least recently used entries go first.
 */
export class TtlCache<V> {
  private readonly entries = new Map<string, { value: V; expires: number; weight: number }>();
  private readonly pending = new Map<string, Promise<V>>();
  private totalWeight = 0;

  constructor(
    private readonly max: number,
    private readonly ttlMs: number,
    private readonly opts: TtlCacheOptions<V> = {},
  ) {}

  get size(): number {
    return this.entries.size;
  }

  /** Sum of the weights of the entries held. */
  get weight(): number {
    return this.totalWeight;
  }

  get(key: string): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= Date.now()) {
      this.delete(key);
      return undefined;
    }
    // Refresh recency: Map iteration order is insertion order.
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V, ttlMs = this.ttlMs): void {
    const { maxWeight = Infinity, weigh } = this.opts;
    const weight = weigh ? weigh(value) : 0;
    this.delete(key);
    // A value larger than the whole budget is not cached at all.
    if (weight > maxWeight) return;
    this.entries.set(key, { value, expires: Date.now() + ttlMs, weight });
    this.totalWeight += weight;
    while (this.entries.size > this.max || this.totalWeight > maxWeight) {
      this.delete(this.entries.keys().next().value as string);
    }
  }

  delete(key: string): void {
    const hit = this.entries.get(key);
    if (!hit) return;
    this.totalWeight -= hit.weight;
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.totalWeight = 0;
  }

  async getOrLoad(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const p = load()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }
}
