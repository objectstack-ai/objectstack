// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * OwnerScopeCache — a tiny TTL + LRU cache for resolved hierarchy owner-id sets.
 *
 * WHY a dedicated cache and not the kernel `cache` service: resolving a scope
 * (`HierarchyScopeResolver.resolveOwnerIds`) runs on the HOT read path — the
 * `SharingService.buildReadFilter` calls it on EVERY `find`
 * against a private object with a hierarchy read scope. Without a cache each
 * call walks the org tree / manager chain with a burst of `find` queries (BFS,
 * up to `MAX_DEPTH` round-trips). We need:
 *
 *   1. a SYNCHRONOUS lookup (the kernel `cache` service is async — an extra
 *      awaited round-trip on every read defeats the point), and
 *   2. GROUP invalidation ("drop everything, the org tree changed") — the
 *      kernel `cache` KV has no prefix/scan delete, and computing the exact set
 *      of users a single `manager_id` / BU-membership change affects is itself a
 *      graph traversal, so coarse `invalidateAll()` is both correct and cheap.
 *
 * One entry per DEPTH, not per person: a depth is a scope, or, when the platform
 * states them, the legs it is made of (`depth-legs.ts`), and a person whose
 * permission sets differ between objects holds a few of them. The key carries
 * the legs in canonical form, so the same depth stated in another order is the
 * same entry. The bound below therefore counts depths; past it the
 * least-recently-used ones are walked again, which costs reads and never changes
 * an answer.
 *
 * Correctness is paramount (this gates record visibility): the cache NEVER makes
 * a read more permissive than the uncached path. Structural writes invalidate it
 * (wired by `hierarchy-wiring.ts`), and an answer whose reads began before an
 * invalidation is not stored after it ({@link OwnerScopeCache#set}); the TTL is a
 * secondary safety bound for anything not caught by an explicit invalidation
 * (e.g. out-of-band DB edits, or a future multi-node deployment where another
 * node mutated the tree).
 */

/** A resolved owner-id set plus its expiry (epoch ms). */
interface Entry {
  ids: readonly string[];
  expires: number;
}

export interface OwnerScopeCacheOptions {
  /** Entry lifetime in ms. `0` disables TTL expiry (rely on explicit invalidation). Default 60_000. */
  ttlMs?: number;
  /** LRU bound on distinct (org, depth, user) keys, across all users. Default 5_000. */
  maxEntries?: number;
  /** Injectable clock for tests. Default `Date.now`. */
  now?: () => number;
}

const DEFAULT_TTL_MS = 60_000;
const DEFAULT_MAX_ENTRIES = 5_000;

export class OwnerScopeCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  /** Insertion-ordered Map doubles as the LRU recency list (re-set on hit). */
  private readonly store = new Map<string, Entry>();
  private dropCount = 0;
  private hits = 0;
  private misses = 0;

  constructor(options: OwnerScopeCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries && options.maxEntries > 0 ? options.maxEntries : DEFAULT_MAX_ENTRIES;
    this.now = options.now ?? Date.now;
  }

  /**
   * Stable cache key. NUL-joined so no component can collide with another.
   * `depth` is a scope, or `depthPlanKey` of the legs, which holds no raw NUL.
   */
  static key(orgId: string, depth: string, userId: string): string {
    return `${orgId}\u0000${depth}\u0000${userId}`;
  }

  /**
   * Return a COPY of the cached owner-id set, or undefined on miss / expiry.
   * A copy is returned so callers can never mutate a shared cached array.
   */
  get(key: string): string[] | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (this.ttlMs > 0 && this.now() >= entry.expires) {
      this.store.delete(key);
      this.misses++;
      return undefined;
    }
    // LRU touch: re-insert so this key becomes most-recently-used.
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits++;
    return [...entry.ids];
  }

  /** How often entries were dropped. Take it before the first read of an answer, for {@link set}. */
  get drops(): number {
    return this.dropCount;
  }

  /**
   * Store an owner-id set, unless entries were dropped since `drops` was taken:
   * its reads may be older than the change. Copies the array so later mutation
   * can't leak in.
   */
  set(key: string, ids: readonly string[], drops = this.dropCount): void {
    if (drops !== this.dropCount) return;
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { ids: [...ids], expires: this.now() + this.ttlMs });
    // Evict least-recently-used entries (front of the Map) past the bound.
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  /** Drop every entry — the hierarchy / reporting structure changed. */
  invalidateAll(): void {
    this.dropCount++;
    this.store.clear();
  }

  /** Drop a single key (rarely needed; invalidateAll is the usual path). */
  delete(key: string): boolean {
    this.dropCount++;
    return this.store.delete(key);
  }

  /** Observability: hit/miss counters + current size. */
  stats(): { hits: number; misses: number; size: number } {
    return { hits: this.hits, misses: this.misses, size: this.store.size };
  }
}
