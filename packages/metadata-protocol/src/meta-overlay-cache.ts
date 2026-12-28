// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ── Leg D of #11633: the `getMetaItems` overlay read cache (#11967) ─────────
 *
 * `getMetaItems` re-reads `sys_metadata` on every authenticated request. On the
 * hot path — `enforceApiAccess` → `loadObjectItems` → `getMetaItems({ type:
 * 'object' })`, once per REST request — that read costs **two** sequentially
 * awaited engine queries whenever the environment holds no overlay rows for the
 * type, because the empty first result triggers the alt-type retry. An app
 * whose objects are all code-authored pays both on every request forever. That
 * is the shape #11633 §1 calls out: *"most of leg D's win is negative caching"*.
 *
 * This module caches the OUTCOME OF THAT READ — the raw `sys_metadata` rows —
 * per `(engine, type, packageId)` — the environment's rows; ADR-0131 D6 reads
 * no organization's — and retires the entry the
 * moment the engine's write epoch moves.
 *
 * ## ⭐ Where this cache sits, and why that IS the resolution of the
 * ##    SchemaRegistry-hydration trap (#11633 §4 leg D)
 *
 * The design names a trap that a naive leg D walks into: `getMetaItems` is not
 * a pure read. Its overlay branch **registers overlay rows back into the
 * SchemaRegistry** (`hydrateOverlayIntoRegistry`, gated to unscoped kernels).
 * A cache that skips the read also skips that registration, and the symptom is
 * not a stale answer — it is a registry that quietly stops being populated.
 *
 * The design offers two ways out: cache the merged post-hydration result, or
 * keep hydration outside the cached path and prove it idempotent. This module
 * takes a third position that makes the trap **unreachable rather than
 * avoided**: the cached value sits **UPSTREAM of the hydration branch**, not
 * downstream of it.
 *
 * What is cached is the row set — the value the `queryByOrg` calls produce.
 * Everything the row set feeds still runs on every single call, hit or miss:
 * the overlay parse, the package-aware merge, `hydrateOverlayIntoRegistry`, the
 * MetadataService merge, the disabled-package filter, the nav contributions and
 * the decorations. A cache hit changes exactly one thing — where the rows came
 * from — and changes nothing about what is done with them. So hydration cannot
 * be skipped by a hit, and its idempotence never has to be proven, because it
 * is not being replayed: it runs once per call, exactly as it does today.
 *
 * ⛔ Do NOT "optimise" this by moving the cache below the merge. That is the
 * naive shape the trap describes, and it also silently breaks the three
 * mutable, non-`sys_metadata` sources the merged answer depends on — see next.
 *
 * ## ⭐ Why THIS cache holds only the row set, and never the merged answer
 *
 * Measured on the shipped ref: `getMetaItems`' answer is a function of FOUR
 * mutable sources, and the write epoch observes only ONE of them.
 *
 *   | source                                            | epoch sees it? |
 *   |---------------------------------------------------|----------------|
 *   | `sys_metadata` rows (`engine.find`)               | YES — every write goes through `SysMetadataRepository` → `engine.insert/update/delete` → the middleware seam |
 *   | SchemaRegistry (`listItems`, `isPackageDisabled`, `applyNavContributions`) | NO — in-memory registration, no engine operation |
 *   | MetadataService (`metadataService.list`)          | NO — loader-driven |
 *   | artifact protection (`lookupArtifactItem`)        | NO — in-memory |
 *
 * An epoch-keyed cache of the MERGED answer would therefore be serving three
 * sources whose changes nothing in its key can observe. Caching the row set
 * keeps the cache's reach exactly co-extensive with what its key can validate:
 * the one source the epoch does see. That containment is the whole argument for
 * this shape, and it is the property to protect when editing this file.
 *
 * This is a statement about THIS module, not a ban on caching a merged answer
 * anywhere. ADR-0156 states when a compiled metadata answer may be cached: only
 * when every source it reads counts its own changes at its own mutation point,
 * and a time bound covers what this process cannot see. A source in the table
 * above without a counter makes such a cache decline. That cache lives in its
 * own layer; it never moves this one below the merge.
 *
 * ## Invalidation
 *
 *  1. **Primary — a write to `sys_metadata`, at the engine middleware seam**
 *     ({@link META_OVERLAY_CACHE_WATCHED_OBJECTS}, {@link readOverlayCacheGeneration}).
 *     The row set is read from that table and from no other, so a write to it
 *     — and only a write to it — can change the answer: a `sys_metadata`
 *     publish retires this cache synchronously, in-process, before the next
 *     read. The bump lands AFTER the write settles, so a read in flight across
 *     a write stamps the pre-write generation and is dead on arrival.
 *     [#10757 leg 6] Until then this was the engine write epoch, which every
 *     `insert`/`update`/`delete` on ANY object advances — so on an idle stock
 *     boot the outbox pollers, and on a live one every user's data write,
 *     retired the overlay rows the next `/data` request needed. #11633 §4's
 *     leg-D design named the narrower trigger ("any engine-seam write to
 *     `sys_metadata`"); the leg-B shape (`resolve-user-grants-cache.ts` in
 *     `@objectstack/core`) is the mechanism, with this cache's own table.
 *  2. **Everything that seam cannot see — the epoch's non-`write` reasons,
 *     wholesale** (`'remote'`, `'metadata'`, `'manual'`). Read STRUCTURALLY,
 *     never by import: `@objectstack/metadata-protocol` does not depend on
 *     `@objectstack/objectql`, and the substrate declared `WriteEpochLike`
 *     separately for exactly this kind of consumer. A local `'write'` bump is
 *     the middleware's to judge, with object precision.
 *  3. **TTL** — `OS_METADATA_OVERLAY_CACHE_TTL_MS`, default 30s, `0` = off.
 *     The residual bound, covering only what the seams cannot see: a PEER
 *     node's write on a deployment with no cluster bridge attached at all.
 *     With one attached, the bridge's own receipt path bumps the LOCAL epoch —
 *     `authz-invalidation-bridge.ts` calls `epoch.bump('remote')` for the
 *     authorization cache, and `protocol.ts`'s `applyRemoteMetadataMutation`
 *     calls {@link bumpWriteEpoch} for THIS one, after its registry converges
 *     and before local listeners run (#13609, ruling A′, 2026-09-03) — so
 *     cross-node convergence narrows for free for both.
 *     ⚠️ Before that fix, the metadata bridge converged the registry but never
 *     bumped this cache, so a read landing inside the residue window fed the
 *     untimed registry a row this cache should already have retired — see
 *     `protocol.datasource-delete-prolongation.test.ts` for the measurement.
 *  4. **The end of a transaction that wrote** ({@link retireOverlayCacheOnRollback}):
 *     every transaction this package opens retires the cache again when it
 *     ends after moving the generation. The middleware (1) moves it when the
 *     row's statement settles, which is before the commit: a read between the
 *     two, on another connection, sees the old row under the new generation.
 *     After a commit the reads answer the committed rows, with the one
 *     exception that function names; after a failure they answer only
 *     committed rows.
 *
 * ⚠️ **`metadata.changed` is NOT a trigger here, and #11633 §4's expectation
 * that it would be does not survive measurement.** That channel is published by
 * `MetadataManager.notifyWatchers`, driven by loader/repository events. The
 * writer whose rows THIS cache holds is `SysMetadataRepository`, and
 * `metadata-protocol/src/protocol.ts` contains no `notifyWatchers`, `subscribe`
 * or `watchService` call at all — a `sys_metadata` overlay write emits no
 * `metadata.changed` event. Subscribing to it would have bought this cache
 * nothing and would have read, to the next maintainer, as a live invalidation
 * path that never fires. The cross-node story for leg D is the
 * `authz.invalidated` channel plus the TTL, which is the substrate's own
 * contract.
 *
 * ## [#10757 leg 6] The by-name read is the second reader of this cache
 *
 * `getMetaItem`'s active-row read (`readItemActiveRows` — one item's rows,
 * both spellings of its type, in one store read) is the read the REST
 * API-exposure gate (`enforceApiAccess` → `loadObjectItem`) makes on every
 * `/data` request since that gate stopped asking the list. A local reading
 * measured it as one uncached `sys_metadata` round trip per request. It is the
 * same kind of value — raw `sys_metadata` rows, upstream of every parse, merge
 * and registry hydration — so it is cached by this same contract (pre-read
 * epoch, TTL, clone both ways), under a key that names the item.
 *
 * ⚠️ Only the SERVED face reads through it (`getMetaItem`). The protocol's own
 * authoring checks call the private body directly (the destructive-change
 * gate before a save, among them) and keep reading the store on every call,
 * so a save is never judged against a cached row.
 *
 * ## ⭐ A success is cached ONLY when the engine exposes the write epoch AND the middleware seam
 *
 * The rule leg C (#11966) landed, and it transfers unchanged. A `ql` without
 * them is a `ql` whose writes this cache cannot see, so instead of degrading to
 * a TTL-only shape — publish-visibility as a timer, which #11633 §4 rules out
 * for this leg specifically — the cache declines. The whole surface is checked,
 * not just `current`: a bare `{ current: number }` on some unrelated double
 * would otherwise read as a live seam and licence caching against a counter
 * nothing ever bumps.
 *
 * Every existing test double takes the declining path and keeps its exact query
 * multiset; only a real engine caches.
 *
 * ## ⛔ Rows are cloned in BOTH directions, and that is correctness, not hygiene
 *
 * The overlay parse downstream reads `record.metadata` and, when it is already
 * an object rather than a JSON string, hands that very object on to a merge
 * chain that MUTATES it (`Object.assign(data, patch)`, `data._packageId = …`,
 * `data._draft = true`). So:
 *
 *   - **clone on store**, or this call's own merge corrupts the snapshot it
 *     just took;
 *   - **clone on serve**, or the first hit's merge corrupts the snapshot for
 *     every later hit.
 *
 * A fresh engine read hands back fresh rows, so cloning is what keeps a hit
 * byte-equivalent to a miss. A row set that cannot be cloned is not cached —
 * declining again rather than serving something aliased.
 *
 * ## [#44842] One read in flight answers every caller of its key
 *
 * The cache keeps finished reads only, so callers that asked for the same rows
 * at the same time each sent the same statement. {@link shareOverlayRead} lets
 * them wait for the first one's, by the rules above: under the generation the
 * read started at, cloned for each waiter, and not at all where nothing is
 * cached.
 */

/** The identity of one cached overlay read. */
export interface MetaOverlayCacheKey {
  /** Canonical metadata type — already folded by `canonicalizeMetaRequestType`. */
  type: string;
  packageId?: string;
  /**
   * [#10757 leg 6] Set for the BY-NAME read (`readItemActiveRows`: one item's
   * active rows under both spellings of its type), absent for the list read.
   * The two reads never share an entry: the key spells them differently.
   */
  name?: string;
}

/** One cached row set, with everything needed to decide it is still the answer. */
interface MetaOverlayCacheEntry {
  /** A private, already-cloned snapshot. Never handed out un-cloned. */
  records: unknown[];
  /** The generation ({@link readOverlayCacheGeneration}) this row set was read at. Compared, never interpreted. */
  epoch: number;
  /** Wall-clock expiry of the residual TTL bound. */
  expiresAt: number;
}

/**
 * One bucket per engine. Keyed on the ENGINE rather than on the protocol
 * instance because the engine is what owns BOTH halves of an entry's validity:
 * the `sys_metadata` table the rows came from, and the write epoch that says
 * when they stop being the answer. Two protocol instances over one engine read
 * one table and share one epoch, so sharing a bucket is correct; two engines
 * never share, which is what keeps two environments in one process from seeing
 * each other's rows.
 */
interface MetaOverlayCacheBucket {
  /**
   * The epoch every entry in {@link entries} was read at. The epoch is
   * process-wide and object-agnostic (any write to any object advances it), so
   * when it moves EVERY entry here is stale at once — Fork 1 → A's coarse
   * invalidation, applied to storage and not only to validity.
   *
   * ⚠️ The per-entry `epoch` comparison in {@link readMetaOverlayCache} remains
   * the VALIDITY rule and is not redundant with this. Entries are dropped in
   * {@link writeMetaOverlayCache}, which only runs on a miss, so between a write
   * and the next miss a stale entry is still present and it is the read-side
   * comparison — nothing else — that refuses to serve it.
   */
  epoch: number;
  entries: Map<string, MetaOverlayCacheEntry>;
}

const metaOverlayCache = new WeakMap<object, MetaOverlayCacheBucket>();

export const META_OVERLAY_CACHE_TTL_ENV = 'OS_METADATA_OVERLAY_CACHE_TTL_MS';
export const META_OVERLAY_CACHE_DEFAULT_TTL_MS = 30_000;

/**
 * Staleness bound for the overlay cache, in ms. `0` disables it — a real path
 * that restores the pre-#11967 query multiset exactly, not a degenerate TTL.
 *
 * Deployment config, never a settings row (#11633 §5).
 *
 * ⚠️ A malformed value resolves to `0` (off), the same arm leg C
 * (`localizationSuccessCacheTtlMs`) chose and for the same reason: the default
 * here is ON, so the two candidate readings of a typo are "off" and "30s", and
 * folding `3OOO` (letter O) into the default would hand the operator a LONGER
 * staleness window than the one they were trying to set. Off is the only arm
 * whose failure mode is a missed optimisation rather than an unasked-for
 * window.
 */
export function metaOverlayCacheTtlMs(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): number {
  const raw = env[META_OVERLAY_CACHE_TTL_ENV];
  if (raw === undefined || raw.trim() === '') return META_OVERLAY_CACHE_DEFAULT_TTL_MS;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

/** The structural shape read off `engine.writeEpoch`, once validated. */
interface WriteEpochSeam {
  readonly current: number;
  bump(reason: string): number;
  subscribe(listener: (epoch: number, reason: string) => void): unknown;
}

/**
 * `engine.writeEpoch`, validated against the full `{ current, bump, subscribe
 * }` surface — or `undefined` when the engine carries no such seam, or only a
 * partial one. Mirrors `isWriteEpochLike` from `@objectstack/objectql` rather
 * than importing it (see this file's header for why that import is
 * unavailable in this direction): both {@link readWriteEpoch} and
 * {@link bumpWriteEpoch} resolve through here, so the two never drift on what
 * counts as a real seam.
 *
 * ⚠️ The whole surface is checked, `subscribe` included, even though neither
 * caller uses it: a `{ current, bump }` pair with no `subscribe` is not this
 * engine's real epoch either (see `readWriteEpoch accepts the full surface and
 * refuses every partial one` in this package's test file), and checking less
 * here would silently let such a shape through one call path and not the
 * other.
 */
function resolveWriteEpochSeam(engine: unknown): WriteEpochSeam | undefined {
  if (!engine || typeof engine !== 'object') return undefined;
  const epoch = (engine as { writeEpoch?: unknown }).writeEpoch;
  if (!epoch || typeof epoch !== 'object') return undefined;
  const seam = epoch as { current?: unknown; bump?: unknown; subscribe?: unknown };
  if (
    typeof seam.current !== 'number' ||
    typeof seam.bump !== 'function' ||
    typeof seam.subscribe !== 'function'
  ) {
    return undefined;
  }
  return seam as unknown as WriteEpochSeam;
}

/**
 * The engine's current write epoch, or `undefined` when this engine carries no
 * such seam.
 */
export function readWriteEpoch(engine: unknown): number | undefined {
  return resolveWriteEpochSeam(engine)?.current;
}

/**
 * [#10757 leg 6] The objects the cached row sets are read from: the
 * environment's `sys_metadata` rows, for the list read
 * (`readActiveOverlayRows`) and the by-name read (`readItemActiveRows`) alike.
 * A write to any other object cannot change them.
 */
export const META_OVERLAY_CACHE_WATCHED_OBJECTS: ReadonlySet<string> = new Set(['sys_metadata']);

/** The engine operations that read; every other operation on a watched object retires the cache. */
const OVERLAY_READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** Per-engine retirement counter. Compared, never interpreted. */
interface OverlayWriteState {
  gen: number;
  /**
   * [#34554] When {@link gen} last moved (or the state was made). Every row
   * set held under the current generation was read at or after it: an entry
   * is stamped with the generation its read STARTED under and refused when it
   * moved, so none can predate this. Read by {@link readOverlayCacheGenerationSince}.
   */
  since: number;
}

/** Move the generation and note when (the one place a generation moves). */
function advance(state: OverlayWriteState): number {
  state.gen += 1;
  state.since = Date.now();
  return state.gen;
}

/**
 * `null` records an engine whose wiring THREW partway — poisoned, never cached
 * behind, so a half-attached seam can never stand behind an entry.
 */
const overlayWriteStates = new WeakMap<object, OverlayWriteState | null>();

/**
 * [#10757 leg 6] The generation an overlay cache entry is stamped with and
 * validated against, or `undefined` when this engine cannot license caching
 * (no full write-epoch seam, no `registerMiddleware`, or wiring that threw).
 *
 * On first sight of an engine it wires two things, and nothing else: an
 * engine middleware that advances the generation after every write to
 * {@link META_OVERLAY_CACHE_WATCHED_OBJECTS} settles (on a throw too — a
 * partial write is a write), and an epoch subscription that advances it on
 * every non-`write` reason (a peer's `'remote'` hint — the metadata bridge's
 * {@link bumpWriteEpoch} included — `'metadata'`, `'manual'`). The middleware
 * is registered without an `object` filter, so `hasObjectMiddleware` — which
 * decides whether the analytics native-SQL strategy serves an object — is not
 * moved for `sys_metadata`.
 *
 * ⚠️ The engine snapshots its middleware list when a write starts, so a write
 * that started before this registration never passes it; registration happens
 * in the first read that names the engine, before that read takes its
 * generation, so every write that starts after any entry's reading is seen.
 * The epoch reading this replaced was blind to such a write as well (it had
 * already bumped). The TTL bounds it.
 *
 * Callers ask only with a non-zero TTL in hand: with the cache OFF this leaves
 * no footprint on the engine.
 */
export function readOverlayCacheGeneration(engine: unknown): number | undefined {
  if (!engine || typeof engine !== 'object') return undefined;
  const existing = overlayWriteStates.get(engine);
  if (existing !== undefined) return existing?.gen;
  const seam = resolveWriteEpochSeam(engine);
  const register = (engine as { registerMiddleware?: unknown }).registerMiddleware;
  if (!seam || typeof register !== 'function') return undefined;
  const state: OverlayWriteState = { gen: 0, since: Date.now() };
  try {
    (register as (
      fn: (ctx: { object?: unknown; operation?: unknown }, next: () => Promise<void>) => Promise<void>,
    ) => void).call(engine, async (ctx, next) => {
      const operation = ctx?.operation;
      if (
        typeof ctx?.object !== 'string'
        || !META_OVERLAY_CACHE_WATCHED_OBJECTS.has(ctx.object)
        || (typeof operation === 'string' && OVERLAY_READ_OPERATIONS.has(operation))
      ) {
        return next();
      }
      try {
        await next();
      } finally {
        advance(state);
      }
    });
    seam.subscribe((_epoch, reason) => {
      if (reason !== 'write') advance(state);
    });
  } catch {
    overlayWriteStates.set(engine, null);
    return undefined;
  }
  overlayWriteStates.set(engine, state);
  return state.gen;
}

/**
 * [#34206, ADR-0156 D5] Retire every row set this engine holds, from outside
 * its write path, by advancing the generation the entries are stamped with.
 * The shared compile cache (`meta-compile-cache.ts`) calls it each time it
 * takes a reading of the store, so whatever it compiles under that reading
 * reads rows at least as new as the reading: an entry here filled before
 * another writer's change would otherwise feed a recompile the older rows,
 * and that answer would then stand under the newer reading.
 *
 * ⛔ It does not move the engine's write epoch ({@link bumpWriteEpoch} does),
 * which would retire the authorization cache that shares it. Returns the new
 * generation, or `undefined` for an engine this cache does not cover.
 */
export function retireMetaOverlayCache(engine: unknown): number | undefined {
  if (!engine || typeof engine !== 'object') return undefined;
  const state = overlayWriteStates.get(engine);
  if (!state) return undefined;
  return advance(state);
}

/**
 * [ADR-0067 D2] Open a transaction — `open` is the call to
 * `engine.transaction(...)` — and, when it ends, retire every row set this
 * engine holds if the generation moved while it was open. The name is older
 * than the second half of the rule: a commit retires too.
 *
 * The rule: once a transaction this package opened has ended, a read answers
 * the committed rows — the list and by-name reads and the registry hydration
 * of `getMetaItems` alike — before the caller that opened the transaction reads
 * or answers anything.
 *
 *   - **It failed.** A read inside it may have cached a row that was then
 *     rolled back.
 *   - **[#44842] It committed.** The generation moved when the row's statement
 *     settled, and the row became visible to other connections only now. A read
 *     that began in between holds the old row under the generation a caller
 *     after the commit would ask with, finished in the cache or still in flight
 *     ({@link shareOverlayRead}).
 *
 * ⚠️ One order breaks the rule, where the database gives a transaction a
 * snapshot (MySQL's default). Another transaction, still open, took its
 * snapshot before this commit. A cached read inside it after the commit gets
 * the older rows and stores them under the new generation, so other callers
 * are answered them too: until the next `sys_metadata` write or the time
 * bound, or until that transaction ends when it was opened through here too.
 *
 * Every transaction this package opens is opened through here. One that JOINED
 * an outer transaction (ADR-0067 D2) commits nothing when it returns, so it
 * retires nothing then; the outer one does at its commit, where that one is
 * this package's too. A joined one that fails retires on its own failure, and
 * the outer one again when it ends.
 *
 * Retires only when the generation moved, so a transaction that wrote no
 * `sys_metadata` row costs the cache nothing. The error is rethrown as it came.
 */
export async function retireOverlayCacheOnRollback<T>(engine: unknown, open: () => Promise<T>): Promise<T> {
  const covered = engine !== null && typeof engine === 'object';
  const opened = covered ? overlayWriteStates.get(engine)?.gen : undefined;
  const joined = covered && insideTransaction(engine);
  const retireIfMoved = () => {
    const state = covered ? overlayWriteStates.get(engine) : undefined;
    if (state && state.gen !== opened) advance(state);
  };
  let result: T;
  try {
    result = await open();
  } catch (e) {
    retireIfMoved();
    throw e;
  }
  if (!joined) retireIfMoved();
  return result;
}

/**
 * [#34554] The wall-clock time the current generation began
 * ({@link readOverlayCacheGeneration}): every row set this engine holds was
 * read at or after it. `undefined` for an engine this cache does not cover.
 *
 * The shared compile cache reads it when a counter it watches moves, to keep
 * the row sets instead of retiring them while its next bound still ends
 * within one bound of this time (`meta-compile-cache.ts`).
 */
export function readOverlayCacheGenerationSince(engine: unknown): number | undefined {
  if (!engine || typeof engine !== 'object') return undefined;
  return overlayWriteStates.get(engine)?.since;
}

/**
 * [#13609] Bump the engine's write epoch from OUTSIDE this engine's own write
 * path — the structural sibling to {@link readWriteEpoch}, spelled the same
 * way and for the same reason: `@objectstack/metadata-protocol` must not
 * import `@objectstack/objectql`, so the epoch's real type
 * (`WriteEpochLike`/`AuthzInvalidationReason`) is never named here, only its
 * shape.
 *
 * The call this exists for is `protocol.ts`'s `applyRemoteMetadataMutation`,
 * mirroring `authz-invalidation-bridge.ts`'s `epoch.bump('remote')` on the
 * IDENTICAL substrate (#11968) — that bridge already retires this package's
 * sibling cache (the authorization one) the moment a peer's hint converges;
 * this is the metadata cluster channel getting the same bump the authz
 * channel already had. See this module's header, "Invalidation" ①, for why a
 * PEER's mutation does not otherwise move this replica's epoch at all.
 *
 * A no-op — declining exactly like {@link readWriteEpoch} — when this engine
 * exposes no write-epoch seam, or only a partial one.
 *
 * @returns the epoch's new value, or `undefined` when there was no seam to
 * bump.
 */
export function bumpWriteEpoch(engine: unknown, reason: string): number | undefined {
  return resolveWriteEpochSeam(engine)?.bump(reason);
}

/**
 * The cache key. `JSON.stringify` over the tuple rather than a delimiter join:
 * a package id containing the delimiter would otherwise let two different
 * reads collide on one key.
 */
function cacheKeyOf(key: MetaOverlayCacheKey): string {
  return key.name === undefined
    ? JSON.stringify([key.type, key.packageId ?? null])
    : JSON.stringify(['item', key.type, key.packageId ?? null, key.name]);
}

/**
 * Deep-clone a row set, or `undefined` when it cannot be cloned. See the
 * header: an un-cloned row set is an aliased one, and the merge chain
 * downstream mutates what it is handed.
 */
function cloneRecords(records: unknown[]): unknown[] | undefined {
  try {
    return structuredClone(records);
  } catch {
    return undefined;
  }
}

/**
 * A live cached row set for `key`, or `undefined` for a miss.
 *
 * `epoch` is the caller's PRE-READ epoch reading — see the call site for why it
 * must be taken before the read and not after.
 */
export function readMetaOverlayCache(
  engine: unknown,
  key: MetaOverlayCacheKey,
  epoch: number | undefined,
  ttlMs: number,
  now: number,
): unknown[] | undefined {
  const entry = liveEntry(engine, key, epoch, ttlMs, now);
  return entry && cloneRecords(entry.records);
}

/** The entry `key` names while it is still the answer, or `undefined`. */
function liveEntry(
  engine: unknown,
  key: MetaOverlayCacheKey,
  epoch: number | undefined,
  ttlMs: number,
  now: number,
): MetaOverlayCacheEntry | undefined {
  if (epoch === undefined || ttlMs <= 0) return undefined;
  if (!engine || typeof engine !== 'object') return undefined;
  const entry = metaOverlayCache.get(engine as object)?.entries.get(cacheKeyOf(key));
  if (!entry) return undefined;
  if (entry.epoch !== epoch) return undefined;
  if (entry.expiresAt <= now) return undefined;
  return entry;
}

/**
 * [#43263] Would {@link readMetaOverlayCache} answer `key` from the cache? The
 * same rules, without the clone a served row set pays.
 */
export function hasMetaOverlayCacheEntry(
  engine: unknown,
  key: MetaOverlayCacheKey,
  epoch: number | undefined,
  ttlMs: number,
  now: number,
): boolean {
  return liveEntry(engine, key, epoch, ttlMs, now) !== undefined;
}

/**
 * How many entries this engine's bucket currently holds. Diagnostics and pins
 * only — the eviction in {@link writeMetaOverlayCache} has no behavioural
 * signature (a stale entry is refused by the read-side epoch rule whether or
 * not it was evicted), so without an observation channel it would be an
 * unpinned optimisation, which is the kind that silently regresses.
 *
 * ⛔ Package-internal: this module is deliberately NOT re-exported from
 * `src/index.ts`, so nothing here is public surface.
 */
export function metaOverlayCacheEntryCount(engine: unknown): number {
  if (!engine || typeof engine !== 'object') return 0;
  return metaOverlayCache.get(engine as object)?.entries.size ?? 0;
}

/**
 * Remember `records` for `key`. A no-op when this engine exposes no write
 * epoch, when the TTL is off, or when the rows do not clone.
 *
 * ⭐ An EMPTY row set is cached, deliberately and as the main point: the empty
 * result is what triggers `getMetaItems`' alt-type retry, so "no overlay rows
 * for this type" is the answer whose caching removes both reads. #11633 §4
 * names this the bulk of leg D's saving, and the epoch — never the TTL — is
 * what keeps a newly published overlay promptly visible.
 */
export function writeMetaOverlayCache(
  engine: unknown,
  key: MetaOverlayCacheKey,
  epoch: number | undefined,
  records: unknown[],
  ttlMs: number,
  now: number,
): void {
  if (epoch === undefined || ttlMs <= 0) return;
  if (!engine || typeof engine !== 'object') return;
  const snapshot = cloneRecords(records);
  if (snapshot === undefined) return;
  let bucket = metaOverlayCache.get(engine as object);
  if (bucket === undefined) {
    bucket = { epoch, entries: new Map<string, MetaOverlayCacheEntry>() };
    metaOverlayCache.set(engine as object, bucket);
  } else if (epoch < bucket.epoch) {
    // [#44842] A generation only grows, so these rows are dead on arrival: a
    // read that began before a write and ended after reads that began later.
    // Storing them would drop the live entries those reads left.
    return;
  } else if (bucket.epoch !== epoch) {
    // ⭐ Every entry read at an older epoch is already dead by the read-side
    // rule, so keeping it costs memory and buys nothing. Without this a
    // long-lived process accumulates one never-evicted entry per distinct
    // `(type, packageId)` ever requested — bounded in principle by the
    // package count, which is not a bound worth shipping.
    bucket.entries.clear();
    bucket.epoch = epoch;
  }
  bucket.entries.set(cacheKeyOf(key), { records: snapshot, epoch, expiresAt: now + ttlMs });
}

/** A store read in flight, and the callers waiting for it. */
interface SharedOverlayRead {
  /** When the read was sent. */
  startedAt: number;
  /** Settles as the read does. */
  done: Promise<unknown[]>;
  /** How many callers beside the first wait for it. */
  waiters: number;
  /** The rows as read, cloned before the first caller sees them; taken only when somebody waits. */
  copy: unknown[] | undefined;
}

/** Per engine: the reads in flight, by generation and key. */
const sharedOverlayReads = new WeakMap<object, Map<string, SharedOverlayRead>>();

/**
 * Is this call inside a transaction of `engine`? Read structurally, as
 * `legacyOrganizationRowsRead` reads the same store.
 */
function insideTransaction(engine: object): boolean {
  const store = (engine as { txStore?: { getStore?: () => { transaction?: unknown } | undefined } }).txStore;
  return typeof store?.getStore === 'function' && store.getStore()?.transaction != null;
}

/**
 * [#44842] Run `read`, or wait for the same read when one is in flight.
 *
 * `epoch` is the caller's own generation reading, taken before this call. It is
 * part of the key. The generation moves when a write settles and again when the
 * transaction it ran in commits ({@link retireOverlayCacheOnRollback}), so a
 * caller that arrives after either never waits for a read that started before
 * it. The read is dropped the moment it settles, on an error too, and its error
 * reaches every waiter. Each waiter is handed its own clone; rows that do not
 * clone are read again. A read older than the cache's time bound is not waited
 * for: the next caller sends its own, and later callers wait for that one.
 *
 * `undefined` for `epoch` (the cache is off, or this engine cannot license it)
 * shares nothing. Neither does a call inside a transaction: its read sees rows
 * no other caller may, and where the store has one connection a read outside
 * waits for that transaction to end, so waiting for it would never return.
 */
export async function shareOverlayRead<R>(
  engine: unknown,
  key: MetaOverlayCacheKey | Readonly<Record<string, unknown>>,
  epoch: number | undefined,
  read: () => Promise<R[]>,
): Promise<R[]> {
  if (epoch === undefined || !engine || typeof engine !== 'object' || insideTransaction(engine)) return read();
  const inFlight = sharedOverlayReads.get(engine) ?? new Map<string, SharedOverlayRead>();
  sharedOverlayReads.set(engine, inFlight);
  const id = JSON.stringify([epoch, key]);
  const running = inFlight.get(id);
  if (running !== undefined && Date.now() - running.startedAt < metaOverlayCacheTtlMs()) {
    running.waiters += 1;
    await running.done;
    return ((running.copy && cloneRecords(running.copy)) as R[] | undefined) ?? read();
  }
  const shared: SharedOverlayRead = { startedAt: Date.now(), done: Promise.resolve([]), waiters: 0, copy: undefined };
  inFlight.set(id, shared);
  const own = (async () => {
    try {
      const rows = await read();
      if (shared.waiters > 0) shared.copy = cloneRecords(rows);
      return rows;
    } finally {
      if (inFlight.get(id) === shared) inFlight.delete(id);
    }
  })();
  shared.done = own;
  return own;
}
