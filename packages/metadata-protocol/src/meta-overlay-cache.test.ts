// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Leg D of #11633 (#11967) — the `getMetaItems` overlay cache.
 *
 * ## What every case here is built to refuse
 *
 * "Invalidation works" passes trivially on a cache that never caches, and
 * "the cache hits" passes trivially on a cache that never invalidates. So every
 * staleness assertion in this file is PAIRED with a hit assertion on the same
 * engine — a repeat issues **zero** reads — and the two ablations below move
 * them in opposite directions. Neither half can carry the file alone.
 *
 * ## Test-path resolution — MEASURED, not assumed
 *
 * Both subjects are imported by RELATIVE specifier (`./protocol.js`,
 * `./meta-overlay-cache.js`), so vitest resolves them from this package's
 * SOURCE, never from its `dist/`. That is what decides whether an ablation
 * needs a rebuild leg, and it was checked rather than inherited: the sibling
 * file `protocol.hydrate-overlay-canonical-type.test.ts` needed
 * mutate→rebuild→prove-in-artifact for its ablation precisely because ITS
 * target (`canonicalMetaUrlType`) lives in `@objectstack/spec`, a WORKSPACE
 * dependency that resolves through `exports` to built output. Nothing this file
 * ablates crosses a package boundary, so no rebuild leg applies here, and the
 * ablations below were run and observed without one.
 *
 * ## ⭐ ABLATION 1 — the staleness half (`epoch` comparison neutered)
 *
 * Mutation: in `meta-overlay-cache.ts`, `readMetaOverlayCache`'s
 * `if (entry.epoch !== epoch) return undefined;` replaced by
 * `if (false) return undefined;` — an entry is served no matter how far the
 * write epoch has moved past it.
 *
 * PREDICTED IN WRITING BEFORE THE MUTATION (committed ahead of it): RED,
 * exactly **5** failing cases, named —
 *   1. §1 "the answer after an epoch bump equals the answer an UNCACHED engine gives"
 *   2. §1 "a bumped epoch re-reads even when the row set did not change"
 *   3. §4 "a newly published row appears promptly — the epoch, never the timer"
 *   4. §5 "an epoch bump retires an entry the TTL would still have served"
 *   5. §9 "does not accumulate one never-evicted entry per requested key" — the
 *      post-bump read would HIT instead of missing, so the store that performs
 *      the eviction never runs and the count stays at 2.
 * Every other case either never bumps the epoch or never reaches the comparison.
 * OBSERVED: RED, **5** failed / 15 passed (20) — the prediction's exact count AND its
 * exact named set, §9 included.
 *
 * ## ⭐ ABLATION 2 — the hit half (`writeMetaOverlayCache` call removed)
 *
 * Mutation: in `protocol.ts`, the `writeMetaOverlayCache(...)` call in
 * `getMetaItems` replaced by a no-op — the cache is read but never populated,
 * i.e. a cache that never caches.
 *
 * PREDICTED IN WRITING BEFORE THE MUTATION (committed ahead of it): RED,
 * exactly **10** failing cases — every case carrying a "the repeat read
 * nothing" assertion: §1 (2 of 3), §2 (both), §4 (both), §5 (1 of 3), §6, §8,
 * and §9 (nothing is ever stored, so its entry count is 0, not 2). The three §7
 * key-separation cases and §1's "a bumped epoch re-reads" use `toBeGreaterThan`
 * and stay green, as do all of §3.
 * OBSERVED: RED, **10** failed / 10 passed (20) — the prediction's exact count AND its
 * exact named set, §9 included.
 *
 * Named positive control for BOTH ablations, predicted GREEN throughout:
 * §3 "an engine with no write-epoch seam keeps its exact query multiset". It
 * never stores an entry, so ablation 1 never reaches its neutered comparison
 * and ablation 2 removes a store it never made. Its staying green is what shows
 * each ablation cut the intended half rather than the cache as a whole.
 *
 * ⭐ The two failure sets are what shows the halves are independent. They
 * overlap on exactly FOUR cases — §1 "…equals the answer an UNCACHED engine
 * gives", §4 "a newly published row appears promptly", §5 "an epoch bump
 * retires…" and §9 — and that overlap is not slack: those are precisely the
 * cases written to carry BOTH a hit assertion and a staleness assertion, so
 * each ablation kills a DIFFERENT assertion inside the same case. Outside the
 * overlap the sets are disjoint: ablation 1 alone takes §1 "a bumped epoch
 * re-reads", while ablation 2 alone takes §1 "a repeat … issues ZERO reads",
 * both of §2, §4 "an empty overlay set costs two reads once", §6 and §8.
 *
 * ⭐ Both ablations also MEASURE the source-resolution claim above rather than
 * restating it: each mutated only this package's source, ran vitest with NO
 * rebuild of any kind, and the behaviour changed on that run. A dist-mediated
 * test path would have stayed green through both.
 */

import { describe, expect, it } from 'vitest';
// check:test-source-alias — the protocol's lazy `@objectstack/lint` load is paid at collection, not in a case's window.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import {
    bumpWriteEpoch,
    META_OVERLAY_CACHE_DEFAULT_TTL_MS,
    metaOverlayCacheEntryCount,
    metaOverlayCacheTtlMs,
    readOverlayCacheGeneration,
    readWriteEpoch,
    retireOverlayCacheOnRollback,
} from './meta-overlay-cache.js';

interface StoredRow {
    id: string;
    type: string;
    name: string;
    package_id: string | null;
    state: string;
    metadata: string;
}

const storedRow = (
    type: string,
    name: string,
    extra: Partial<StoredRow> = {},
): StoredRow => ({
    id: `r_${type}_${name}`,
    type,
    name,
    package_id: null,
    state: 'active',
    metadata: JSON.stringify({ name, label: `Label for ${name}` }),
    ...extra,
});

/** A minimal `{ current, bump, subscribe }` seam — the shape the engine ships. */
function makeEpochSeam() {
    let epoch = 0;
    const listeners = new Set<(n: number, reason: string) => void>();
    return {
        get current() {
            return epoch;
        },
        bump(reason = 'write'): number {
            epoch += 1;
            for (const l of [...listeners]) l(epoch, reason);
            return epoch;
        },
        subscribe(listener: (n: number, reason: string) => void): () => void {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}

type Middleware = (ctx: { object: string; operation: string }, next: () => Promise<void>) => Promise<void>;

interface HarnessOptions {
    /** `undefined` (default) is the unscoped kernel — the only one that hydrates. */
    environmentId?: string;
    /** Omit the seam entirely, or hand over a partial one. */
    writeEpoch?: unknown;
    /** [#10757 leg 6] `false` omits `registerMiddleware` — the other seam the cache requires. */
    middleware?: boolean;
    /** What `registry.listItems` answers, if anything. */
    registryItems?: unknown[];
}

/**
 * The observation channels this file is about: every `sys_metadata` WHERE
 * clause in call order (the query multiset), and every `registerItem` call in
 * call order (the read-side registry hydration).
 */
function makeHarness(rows: StoredRow[], options: HarnessOptions = {}) {
    const finds: Array<Record<string, unknown>> = [];
    const registeredItems: Array<{ type: string; name: unknown }> = [];

    const seam = 'writeEpoch' in options ? options.writeEpoch : makeEpochSeam();
    const middlewares: Middleware[] = [];

    const engine: any = {
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = opts?.where ?? {};
            finds.push({ ...where });
            // `check:where-matcher` — a hand-written matcher with no combinator
            // branch reads `$and` as a field name and answers the wrong
            // question rather than failing. Refuse the shape this double does
            // not implement, matching the sibling doubles' convention.
            for (const k of Object.keys(where)) {
                if (k.startsWith('$')) {
                    throw new Error(`[test double] unsupported WHERE combinator '${k}'`);
                }
            }
            const matched = rows.filter((r) =>
                Object.entries(where).every(([k, v]) => {
                    if (v === undefined) return true;
                    return (r as unknown as Record<string, unknown>)[k] === v;
                }),
            );
            // `check:objectql-double-limit` (commit 4c9780c7a) — hold the caller's bound,
            // applied AFTER the filter and BY PRESENCE. A double that hands
            // back every row it matched cannot tell a dropped bound from no
            // bound at all.
            return opts?.limit === undefined ? matched : matched.slice(0, opts.limit);
        },
        // ⛔ No `findOne` / `insert` / `update` / `delete` on this double,
        // deliberately —
        // the overlay path under test issues exactly one verb — `find` — so
        // declaring any other would add a dispatch contract
        // (`check:engine-double-contract`) no case here exercises. An
        // unexercised double is a pin that cannot fail, and the pinned ledger
        // would have to learn a double that protects nothing. A write is
        // simulated as the observables a real engine write produces
        // (`writeTo` below): `executeWithMiddleware` calls
        // `writeEpoch.bump('write')` ahead of the middleware chain, then runs
        // the chain around the driver step. That the engine does so on every
        // insert/update/delete is already pinned by
        // `objectql/src/write-epoch.test.ts`; this file pins the CACHE's
        // reaction to those observables, not the engine's emission of them.
        registry: {
            registerItem: (type: string, item: any) => {
                registeredItems.push({ type, name: item?.name });
            },
            registerObject: () => undefined,
            listItems: () => options.registryItems ?? [],
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
        },
    };
    if (seam !== undefined) engine.writeEpoch = seam;
    if (options.middleware !== false) {
        engine.registerMiddleware = (fn: Middleware) => {
            middlewares.push(fn);
        };
    }
    /** One engine write of `object`: the epoch first, then the chain around the driver step. */
    const writeTo = async (object: string, apply: () => void = () => {}, operation = 'update') => {
        (seam as { bump?(reason: string): number } | undefined)?.bump?.('write');
        const chain = [...middlewares];
        let i = 0;
        const next = async (): Promise<void> => {
            if (i < chain.length) return chain[i++]!({ object, operation }, next);
            apply();
        };
        await next();
    };

    const protocol = new ObjectStackProtocolImplementation(
        engine,
        () => new Map(),
        options.environmentId,
    ) as any;

    return {
        protocol,
        engine,
        finds,
        registeredItems,
        rows,
        middlewares,
        writeTo,
        /** A `sys_metadata` write — the event that retires this cache. */
        bumpEpoch: () => writeTo('sys_metadata'),
    };
}

const OVERLAY_ROWS = [storedRow('object', 'alpha'), storedRow('object', 'beta')];
const clone = <T>(v: T): T => structuredClone(v);

// ═══════════════════════════════════════════════════════════════════════════
// 1. The acceptance criterion — cached answer ≡ uncached answer, paired with
//    a hit assertion so neither half passes on a degenerate cache
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §1 cached ≡ uncached, and the repeat issues zero reads', () => {
    it('a repeat of the same read issues ZERO engine reads and returns an equal answer', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));

        const first = await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterFirst = h.finds.length;
        expect(findsAfterFirst).toBeGreaterThan(0);

        const second = await h.protocol.getMetaItems({ type: 'object' });

        // The hit half: the repeat read nothing.
        expect(h.finds.length).toBe(findsAfterFirst);
        // The identity half: deep-equal INCLUDING array order.
        expect(second).toEqual(first);
        expect((second.items as any[]).map((i) => i.name))
            .toEqual((first.items as any[]).map((i) => i.name));
    });

    it('the answer after an epoch bump equals the answer an UNCACHED engine gives', async () => {
        // ⭐ This is #11967's stated acceptance criterion: write → epoch change
        // → fresh read, and the cached answer must be the uncached answer.
        const cached = makeHarness(clone(OVERLAY_ROWS));

        await cached.protocol.getMetaItems({ type: 'object' });
        const findsBeforeWrite = cached.finds.length;
        // A repeat before the write is a HIT — asserted here so the bump below
        // is demonstrably retiring a LIVE entry rather than an absent one.
        await cached.protocol.getMetaItems({ type: 'object' });
        expect(cached.finds.length).toBe(findsBeforeWrite);

        // The write: a new overlay row lands and the engine seam advances.
        cached.rows.push(storedRow('object', 'gamma'));
        await cached.bumpEpoch();

        const afterBump = await cached.protocol.getMetaItems({ type: 'object' });
        // The staleness half: a bumped epoch re-read.
        expect(cached.finds.length).toBeGreaterThan(findsBeforeWrite);

        // The identity half: the same rows through an engine that never caches
        // (no seam), on a fresh protocol, must give the same answer.
        const uncached = makeHarness(clone(cached.rows), { writeEpoch: undefined });
        const fresh = await uncached.protocol.getMetaItems({ type: 'object' });

        expect(afterBump).toEqual(fresh);
        expect((afterBump.items as any[]).map((i) => i.name))
            .toEqual((fresh.items as any[]).map((i) => i.name));
        // ⭐ Assert the END of the chain, not the middle: the newly published
        // row is PRESENT. "The cache was cleared" would pass on a
        // clear-then-repopulate-from-a-stale-read implementation.
        expect((afterBump.items as any[]).map((i) => i.name)).toContain('gamma');
    });

    it('a bumped epoch re-reads even when the row set did not change', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));
        const before = await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterFirst = h.finds.length;

        await h.bumpEpoch();
        const after = await h.protocol.getMetaItems({ type: 'object' });

        expect(h.finds.length).toBeGreaterThan(findsAfterFirst);
        expect(after).toEqual(before);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. ⭐ The SchemaRegistry-hydration trap (#11633 §4 leg D)
// ═══════════════════════════════════════════════════════════════════════════
//
// The trap: `getMetaItems` registers overlay rows back into the SchemaRegistry
// as a side effect of the read, so a cache that skips the read skips the
// registration and the symptom is a registry that stops being populated — not a
// stale answer. This cache is placed UPSTREAM of the hydration branch, so a hit
// still hydrates. These cases are what make that a measurement.

describe('[#11967] §2 a cache hit still hydrates the SchemaRegistry', () => {
    it('registerItem is called on the CACHED call exactly as on the uncached one', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS)); // environmentId undefined ⇒ hydrates

        await h.protocol.getMetaItems({ type: 'object' });
        const afterFirst = h.registeredItems.map((r) => `${r.type}:${String(r.name)}`);
        const findsAfterFirst = h.finds.length;
        expect(afterFirst.length).toBeGreaterThan(0);

        await h.protocol.getMetaItems({ type: 'object' });

        // The hit half: the second call read nothing from the engine …
        expect(h.finds.length).toBe(findsAfterFirst);
        // … and the trap half: it hydrated anyway, the same rows in the same
        // order. A cache placed below the merge would leave this at `afterFirst`.
        const afterSecond = h.registeredItems.map((r) => `${r.type}:${String(r.name)}`);
        expect(afterSecond).toEqual([...afterFirst, ...afterFirst]);
    });

    it('hydration keeps running on every hit, not just the second call', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));
        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.registeredItems.length;
        const findsAfterFirst = h.finds.length;

        await h.protocol.getMetaItems({ type: 'object' });
        await h.protocol.getMetaItems({ type: 'object' });

        expect(h.finds.length).toBe(findsAfterFirst);
        expect(h.registeredItems.length).toBe(perCall * 3);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. No seam ⇒ no cache (leg C's rule, re-measured for leg D)
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §3 a success is cached ONLY when the engine exposes the write epoch', () => {
    // ⭐ NAMED POSITIVE CONTROL for both ablations — see the file header.
    it('an engine with no write-epoch seam keeps its exact query multiset', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS), { writeEpoch: undefined });

        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        expect(perCall).toBeGreaterThan(0);

        await h.protocol.getMetaItems({ type: 'object' });
        await h.protocol.getMetaItems({ type: 'object' });

        expect(h.finds.length).toBe(perCall * 3);
    });

    it('[#10757 leg 6] an engine with the epoch but no middleware seam keeps its exact query multiset too', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS), { middleware: false });
        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall * 2);
        expect(metaOverlayCacheEntryCount(h.engine)).toBe(0);
    });

    it('a partial `{ current }` object is NOT a seam and does not licence caching', async () => {
        // The whole surface is checked. A bare counter on some unrelated double
        // would otherwise read as a live invalidation seam and licence caching
        // against something nothing ever bumps.
        const h = makeHarness(clone(OVERLAY_ROWS), { writeEpoch: { current: 0 } });

        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        await h.protocol.getMetaItems({ type: 'object' });

        expect(h.finds.length).toBe(perCall * 2);
    });

    it('readWriteEpoch accepts the full surface and refuses every partial one', () => {
        expect(readWriteEpoch({ writeEpoch: makeEpochSeam() })).toBe(0);
        expect(readWriteEpoch({ writeEpoch: { current: 3 } })).toBeUndefined();
        expect(readWriteEpoch({ writeEpoch: { current: 3, bump: () => 4 } })).toBeUndefined();
        expect(readWriteEpoch({ writeEpoch: { bump: () => 1, subscribe: () => () => undefined } }))
            .toBeUndefined();
        expect(readWriteEpoch({})).toBeUndefined();
        expect(readWriteEpoch(null)).toBeUndefined();
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// [#13609] bumpWriteEpoch — the structural sibling that retires this cache
// from OUTSIDE a local engine write, mirroring `authz-invalidation-bridge.ts`'s
// `epoch.bump('remote')` on the identical substrate. `protocol.ts`'s
// `applyRemoteMetadataMutation` is the one call site (see
// `protocol.datasource-delete-prolongation.test.ts` for the end-to-end
// measurement); this block pins the helper itself, the same way §3 above pins
// `readWriteEpoch` apart from any one caller.
// ═══════════════════════════════════════════════════════════════════════════

describe('[#13609] bumpWriteEpoch — the OUTSIDE-a-write invalidation seam', () => {
    it('bumps the seam and returns its new value when the engine exposes one', () => {
        const engine = { writeEpoch: makeEpochSeam() };
        expect(readWriteEpoch(engine)).toBe(0);
        expect(bumpWriteEpoch(engine, 'remote')).toBe(1);
        expect(readWriteEpoch(engine)).toBe(1);
    });

    it('declines the same way readWriteEpoch does — no seam, or only a partial one', () => {
        expect(bumpWriteEpoch({ writeEpoch: { current: 3 } }, 'remote')).toBeUndefined();
        expect(bumpWriteEpoch({ writeEpoch: { current: 3, bump: () => 4 } }, 'remote')).toBeUndefined();
        expect(bumpWriteEpoch({}, 'remote')).toBeUndefined();
        expect(bumpWriteEpoch(null, 'remote')).toBeUndefined();
    });

    it('retires a live cache entry the same way a local engine write does', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));

        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        expect(perCall).toBeGreaterThan(0);

        // A repeat still hits — the control half of this assertion, paired per
        // this file's own header rule.
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall);

        // The bump this pin is about: never a local `insert`/`update`/`delete`
        // on `h.engine` — exactly what a PEER's converged mutation looks like
        // from this replica's own engine's point of view.
        bumpWriteEpoch(h.engine, 'remote');

        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall * 2);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. Negative caching — the bulk of leg D's win (#11633 §1, §4)
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §4 the EMPTY result is cached, and that is the point', () => {
    it('an empty overlay set costs two reads once and zero thereafter', async () => {
        // No rows at all: the first `queryByOrg(null)` comes back empty, which
        // is exactly what fires the alt-type retry — the doubled read #11633 §1
        // measured on every request of a code-authored app.
        const h = makeHarness([]);

        const first = await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(2);
        expect(h.finds[0].type).toBe('object');
        expect(h.finds[1].type).toBe('objects');

        const second = await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(2);
        expect(second).toEqual(first);
    });

    it('a newly published row appears promptly — the epoch, never the timer', async () => {
        const h = makeHarness([]);
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(2);
        // Paired hit assertion: the empty answer really is cached …
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(2);

        // … and a publish still shows up on the very next read, with no clock
        // advance anywhere in this test.
        h.rows.push(storedRow('object', 'freshly_published'));
        await h.bumpEpoch();

        const after = await h.protocol.getMetaItems({ type: 'object' });
        expect((after.items as any[]).map((i) => i.name)).toContain('freshly_published');
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. The TTL — a real off switch, and never the primary mechanism
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §5 the TTL bounds what the epoch cannot see, and 0 is a real path', () => {
    it('TTL 0 restores the pre-#11967 query multiset exactly', async () => {
        const previous = process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS;
        process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS = '0';
        try {
            const h = makeHarness(clone(OVERLAY_ROWS));
            await h.protocol.getMetaItems({ type: 'object' });
            const perCall = h.finds.length;
            await h.protocol.getMetaItems({ type: 'object' });
            await h.protocol.getMetaItems({ type: 'object' });
            expect(h.finds.length).toBe(perCall * 3);
        } finally {
            if (previous === undefined) delete process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS;
            else process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS = previous;
        }
    });

    it('an epoch bump retires an entry the TTL would still have served', async () => {
        // The two bounds are independent, and this is the one that matters:
        // well inside a 30s default TTL, a write still retires the entry.
        const h = makeHarness(clone(OVERLAY_ROWS));
        await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterFirst = h.finds.length;
        // Paired hit assertion — inside the TTL, unbumped, this is a hit.
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(findsAfterFirst);

        await h.bumpEpoch();
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBeGreaterThan(findsAfterFirst);
    });

    it('parses the TTL env var, and folds a malformed value to OFF', () => {
        expect(metaOverlayCacheTtlMs({})).toBe(META_OVERLAY_CACHE_DEFAULT_TTL_MS);
        expect(metaOverlayCacheTtlMs({ OS_METADATA_OVERLAY_CACHE_TTL_MS: '' }))
            .toBe(META_OVERLAY_CACHE_DEFAULT_TTL_MS);
        expect(metaOverlayCacheTtlMs({ OS_METADATA_OVERLAY_CACHE_TTL_MS: '5000' })).toBe(5000);
        expect(metaOverlayCacheTtlMs({ OS_METADATA_OVERLAY_CACHE_TTL_MS: '0' })).toBe(0);
        // ⚠️ `3OOO` (letter O) is the case the arm exists for: folding it into
        // the 30s default would hand the operator a LONGER window than the one
        // they were trying to set.
        expect(metaOverlayCacheTtlMs({ OS_METADATA_OVERLAY_CACHE_TTL_MS: '3OOO' })).toBe(0);
        expect(metaOverlayCacheTtlMs({ OS_METADATA_OVERLAY_CACHE_TTL_MS: '-1' })).toBe(0);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 6. Aliasing — a cached row set is cloned in both directions
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §6 a caller mutating the answer cannot corrupt the cache', () => {
    it('mutating a returned item leaves the next read unaffected', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));

        const first = await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterFirst = h.finds.length;
        const target = (first.items as any[]).find((i) => i.name === 'alpha');
        expect(target).toBeDefined();
        target.label = 'MUTATED BY A CALLER';
        (target as any).injected = true;

        const second = await h.protocol.getMetaItems({ type: 'object' });
        // Paired hit assertion: this genuinely came from the cache …
        expect(h.finds.length).toBe(findsAfterFirst);
        // … and it is pristine.
        const again = (second.items as any[]).find((i) => i.name === 'alpha');
        expect(again.label).toBe('Label for alpha');
        expect((again as any).injected).toBeUndefined();
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 7. Key separation — one entry per (engine, type, package, org)
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §7 distinct reads never share an entry', () => {
    it('a different type does not answer from another type entry', async () => {
        const h = makeHarness([storedRow('object', 'alpha'), storedRow('app', 'console')]);

        const objects = await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterObjects = h.finds.length;
        const apps = await h.protocol.getMetaItems({ type: 'app' });

        expect(h.finds.length).toBeGreaterThan(findsAfterObjects);
        expect((objects.items as any[]).map((i) => i.name)).toEqual(['alpha']);
        expect((apps.items as any[]).map((i) => i.name)).toEqual(['console']);
    });

    it('a packageId-scoped read does not answer from the unscoped entry', async () => {
        const h = makeHarness([
            storedRow('object', 'alpha'),
            storedRow('object', 'beta', { package_id: 'pkg_b', id: 'r_object_beta_pkg' }),
        ]);

        await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterUnscoped = h.finds.length;

        const scoped = await h.protocol.getMetaItems({ type: 'object', packageId: 'pkg_b' });
        expect(h.finds.length).toBeGreaterThan(findsAfterUnscoped);
        expect((scoped.items as any[]).map((i) => i.name)).toEqual(['beta']);
    });

    // [ADR-0131 D6, C7] The cache holds the environment's rows only, and every
    // read is the environment read: one naming an organization, by any key —
    // the anonymous form doors' deleted `legacyFormOrganizationId` included —
    // answers from the environment's entry.
    it('a read naming an organization, by any key, answers from the env-wide entry', async () => {
        const h = makeHarness([storedRow('view', 'alpha')]);

        const envWide = await h.protocol.getMetaItems({ type: 'view' });
        const findsAfterEnvWide = h.finds.length;
        expect((envWide.items as any[]).map((i) => i.name)).toEqual(['alpha']);

        for (const named of [{ legacyFormOrganizationId: 'org_1' }, { organizationId: 'org_1' }]) {
            const read = await h.protocol.getMetaItems({ type: 'view', ...named } as { type: string });
            expect((read.items as any[]).map((i) => i.name)).toEqual(['alpha']);
        }
        expect(h.finds.length).toBe(findsAfterEnvWide);
    });


    it('two engines never share a bucket', async () => {
        const a = makeHarness([storedRow('object', 'from_engine_a')]);
        const b = makeHarness([storedRow('object', 'from_engine_b')]);

        const fromA = await a.protocol.getMetaItems({ type: 'object' });
        const fromB = await b.protocol.getMetaItems({ type: 'object' });

        expect((fromA.items as any[]).map((i) => i.name)).toEqual(['from_engine_a']);
        expect((fromB.items as any[]).map((i) => i.name)).toEqual(['from_engine_b']);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 8. The scoped kernel — cached the same way, and provably not hydrating
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §8 a scoped (environment) kernel caches without hydrating', () => {
    it('caches the overlay read and registers nothing', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS), { environmentId: 'env_1' });

        const first = await h.protocol.getMetaItems({ type: 'object' });
        const findsAfterFirst = h.finds.length;
        const second = await h.protocol.getMetaItems({ type: 'object' });

        expect(h.finds.length).toBe(findsAfterFirst);
        expect(second).toEqual(first);
        // The hydration limb is gated to unscoped kernels, so this stays empty
        // on BOTH calls — the cache did not change which limb runs.
        expect(h.registeredItems).toEqual([]);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 9. Storage is bounded — a new epoch drops the entries it just orphaned
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11967] §9 a write at a new epoch evicts the entries it orphaned', () => {
    it('does not accumulate one never-evicted entry per requested key', async () => {
        const h = makeHarness([storedRow('object', 'alpha'), storedRow('app', 'console')]);

        await h.protocol.getMetaItems({ type: 'object' });
        await h.protocol.getMetaItems({ type: 'app' });
        expect(metaOverlayCacheEntryCount(h.engine)).toBe(2);

        // Paired hit assertion — both entries are live, so the drop below is
        // demonstrably removing real entries rather than an empty bucket.
        const findsBefore = h.finds.length;
        await h.protocol.getMetaItems({ type: 'object' });
        await h.protocol.getMetaItems({ type: 'app' });
        expect(h.finds.length).toBe(findsBefore);

        await h.bumpEpoch();
        // One read at the new epoch is enough: every entry from the old one is
        // already dead by the read-side rule, so the bucket is dropped whole.
        await h.protocol.getMetaItems({ type: 'app' });
        expect(metaOverlayCacheEntryCount(h.engine)).toBe(1);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 10. [#10757 leg 6] Only a `sys_metadata` write retires it
//
// The measured defect: the cache was retired by the engine write epoch, which
// every write to ANY object advances — on an idle stock boot the outbox
// pollers' claim UPDATEs, on a live one every data write — so the `/data`
// request after it paid the overlay read again. Each pin pairs "not retired"
// with the hit it protects.
// ═══════════════════════════════════════════════════════════════════════════

describe('[#10757 leg 6] §10 a write to any OTHER object does not retire the overlay rows', () => {
    it.each(['sys_http_delivery', 'sys_notification_delivery', 'showcase_task', 'sys_session', 'sys_setting'])(
        'a `%s` write leaves the entry serving, with zero reads',
        async (object) => {
            const h = makeHarness(clone(OVERLAY_ROWS));
            const first = await h.protocol.getMetaItems({ type: 'object' });
            const perCall = h.finds.length;
            await h.writeTo(object);
            await h.writeTo(object, () => {}, 'insert');
            await h.writeTo(object, () => {}, 'delete');
            const second = await h.protocol.getMetaItems({ type: 'object' });
            expect(h.finds.length).toBe(perCall);
            expect(second).toEqual(first);
        },
    );

    it('a `sys_metadata` write, by any verb, retires it and the new row is served', async () => {
        for (const operation of ['insert', 'update', 'delete']) {
            const rows = clone(OVERLAY_ROWS);
            const h = makeHarness(rows);
            await h.protocol.getMetaItems({ type: 'object' });
            await h.writeTo('sys_metadata', () => rows.push(storedRow('object', 'gamma')), operation);
            const after = await h.protocol.getMetaItems({ type: 'object' });
            expect((after.items as any[]).map((i) => i.name), operation).toContain('gamma');
        }
    });

    it('a READ of `sys_metadata` through the chain retires nothing', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));
        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        await h.writeTo('sys_metadata', () => {}, 'find');
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall);
    });

    it('the retirement lands AFTER the write settles — a read while it is in flight is dead on arrival', async () => {
        const rows = clone(OVERLAY_ROWS);
        const h = makeHarness(rows);
        await h.protocol.getMetaItems({ type: 'object', packageId: 'pkg_other' }); // first sight: wires the seam
        let land!: () => void;
        const landed = new Promise<void>((r) => {
            land = r;
        });
        let started = false;
        const inFlight = (async () => {
            (h.engine.writeEpoch as { bump(reason: string): number }).bump('write');
            const chain = [...h.middlewares];
            let i = 0;
            const next = async (): Promise<void> => {
                if (i < chain.length) return chain[i++]!({ object: 'sys_metadata', operation: 'insert' }, next);
                started = true;
                await landed;
                rows.push(storedRow('object', 'gamma'));
            };
            await next();
        })();
        const during = await h.protocol.getMetaItems({ type: 'object' });
        expect(started).toBe(true);
        expect((during.items as any[]).map((i) => i.name)).not.toContain('gamma');
        land();
        await inFlight;
        const after = await h.protocol.getMetaItems({ type: 'object' });
        expect((after.items as any[]).map((i) => i.name)).toContain('gamma');
    });

    it('the observer is registered once per engine, unkeyed, and not at all with the TTL off', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));
        await h.protocol.getMetaItems({ type: 'object' });
        await h.protocol.getMetaItems({ type: 'object', packageId: 'pkg_a' });
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.middlewares).toHaveLength(1);

        const previous = process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS;
        process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS = '0';
        try {
            const off = makeHarness(clone(OVERLAY_ROWS));
            await off.protocol.getMetaItems({ type: 'object' });
            expect(off.middlewares).toHaveLength(0);
        } finally {
            if (previous === undefined) delete process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS;
            else process.env.OS_METADATA_OVERLAY_CACHE_TTL_MS = previous;
        }
    });

    it('a bare `write` epoch bump is the middleware\'s to judge, and on its own retires nothing', async () => {
        const h = makeHarness(clone(OVERLAY_ROWS));
        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        (h.engine.writeEpoch as { bump(reason: string): number }).bump('write');
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall);
    });
});

describe('[ADR-0067 D2] §11 after a transaction ends, the reads answer the committed rows', () => {
    /**
     * One transaction over the harness: a `sys_metadata` insert of `gamma`
     * through the seam, a read inside it, then the callback's outcome; a failure undoes the insert BELOW the seam,
     * as a driver rollback does, and rethrows.
     */
    const transaction = (h: ReturnType<typeof makeHarness>, rows: StoredRow[], fail: Error | null, write = true) =>
        retireOverlayCacheOnRollback(h.engine, async () => {
            if (write) await h.writeTo('sys_metadata', () => rows.push(storedRow('object', 'gamma')), 'insert');
            const inside = await h.protocol.getMetaItems({ type: 'object' });
            if (fail) {
                if (write) rows.pop();
                throw fail;
            }
            return inside;
        });
    const names = (answer: { items: unknown[] }) => (answer.items as Array<{ name?: string }>).map((i) => i.name);

    it('rolled back: the next read answers the committed rows, and the error is rethrown as it came', async () => {
        const rows = clone(OVERLAY_ROWS);
        const h = makeHarness(rows);
        await h.protocol.getMetaItems({ type: 'object' });
        const refused = new Error('refused part-way');
        let generationInside: number | undefined;
        await expect(retireOverlayCacheOnRollback(h.engine, async () => {
            await h.writeTo('sys_metadata', () => rows.push(storedRow('object', 'gamma')), 'insert');
            expect(names(await h.protocol.getMetaItems({ type: 'object' }))).toContain('gamma');
            generationInside = readOverlayCacheGeneration(h.engine);
            rows.pop();
            throw refused;
        })).rejects.toBe(refused);
        expect(readOverlayCacheGeneration(h.engine)).toBe(generationInside! + 1);
        const perCall = h.finds.length;
        expect(names(await h.protocol.getMetaItems({ type: 'object' }))).not.toContain('gamma');
        expect(h.finds.length).toBeGreaterThan(perCall);
    });

    it('committed: the next read asks the store once more, then the committed row is answered with zero reads', async () => {
        const rows = clone(OVERLAY_ROWS);
        const h = makeHarness(rows);
        await transaction(h, rows, null);
        // [#44842] A read on another connection before the commit saw the old rows, so a commit retires too.
        const inside = h.finds.length;
        expect(names(await h.protocol.getMetaItems({ type: 'object' }))).toContain('gamma');
        const perCall = h.finds.length;
        expect(perCall).toBeGreaterThan(inside);
        expect(names(await h.protocol.getMetaItems({ type: 'object' }))).toContain('gamma');
        expect(h.finds.length).toBe(perCall);
    });

    it('CONTROL: a committed transaction that wrote no `sys_metadata` row retires nothing', async () => {
        const rows = clone(OVERLAY_ROWS);
        const h = makeHarness(rows);
        await h.protocol.getMetaItems({ type: 'object' });
        const perCall = h.finds.length;
        await transaction(h, rows, null, false);
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall);
    });

    it('CONTROL: a failed transaction that wrote no `sys_metadata` row retires nothing', async () => {
        const rows = clone(OVERLAY_ROWS);
        const h = makeHarness(rows);
        await h.protocol.getMetaItems({ type: 'object' }); // first sight: wires the seam before the transaction opens
        const refused = new Error('refused');
        await expect(transaction(h, rows, refused, false)).rejects.toBe(refused);
        const perCall = h.finds.length;
        await h.protocol.getMetaItems({ type: 'object' });
        expect(h.finds.length).toBe(perCall);
    });
});
