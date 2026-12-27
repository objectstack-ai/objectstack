// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44060] The unscoped diagnostics sweep counts a LIVE-ONLY metadata kind —
// one `GET /meta/types` advertises (via `listLiveMetadataTypes`) that has no
// static `DEFAULT_METADATA_TYPE_REGISTRY` entry: `webhook`, `connector`,
// `analytics_cube`. Before the fix the sweep walked the static registry alone,
// so `stats` carried no row for these kinds: Studio's "All types" directory
// drew the webhook card as "none yet" with no count, though the package held
// two webhooks and the type's own list showed them (objectstack#44060,
// measured 2026-12-23, Chinese UI, on main plus #43631).
//
// The pin is an ENUMERATION over the live-only kinds, with a vacuity guard
// (each is genuinely absent from the static registry, so the union widening is
// load-bearing) and a static control (`object`) that was counted before and
// after.
//
// Reverse verification: restore the sweep's `targetTypes` to
// `DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type)` and every live-only case
// below goes red while the `object` control stays green.

import { describe, it, expect, vi } from 'vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';

const PAIR = 'com.example.app';

/**
 * Metadata kinds `GET /meta/types` serves from the live registry that have no
 * static `DEFAULT_METADATA_TYPE_REGISTRY` entry (the `getMetaTypes` synthesis
 * path names exactly these as the legitimate plugin kinds with no static row).
 */
const LIVE_ONLY_KINDS = ['webhook', 'connector', 'analytics_cube'] as const;

/** A body of each live-only kind that parses clean, so only the count is pinned. */
const BODY_FOR: Record<string, Record<string, unknown>> = {
    webhook: { url: 'https://hooks.test/a', object: 'account', triggers: ['create'] },
    connector: {},
    analytics_cube: {},
    object: { label: 'Account' },
};

const STATIC_TYPES = DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type);

/**
 * An engine whose live registry reports the live-only kinds (and `object`), and
 * whose store holds one active row of each in the pair. `listLiveMetadataTypes`
 * reads `registry.getRegisteredTypes()`; `getMetaItems` reads `find`.
 */
function engineWithLiveOnlyRows() {
    const registered = ['object', ...LIVE_ONLY_KINDS];
    const rowFor = (type: string) => ({
        type,
        name: `one_${type}`,
        state: 'active',
        package_id: PAIR,
        metadata: JSON.stringify({ name: `one_${type}`, ...(BODY_FOR[type] ?? {}) }),
    });
    return {
        registry: {
            getObject: () => undefined,
            getItem: () => undefined,
            listItems: () => [],
            applyNavContributions: (x: any) => x,
            isPackageDisabled: () => false,
            getObjectOwner: () => undefined,
            getRegisteredTypes: () => registered,
        },
        find: vi.fn(async (_object: string, opts: any) => {
            const type = opts?.where?.type;
            if (opts?.where?.state !== 'active') return [];
            if (registered.includes(type)) return [rowFor(type)];
            return [];
        }),
        findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
            assertEngineFindOnePredicate(object, query);
            return null;
        }),
    } as any;
}

describe('[#44060] the diagnostics sweep counts the live-only metadata kinds', () => {
    it('the live-only kinds are genuinely absent from the static registry (the widening is load-bearing)', () => {
        for (const kind of LIVE_ONLY_KINDS) {
            expect(STATIC_TYPES).not.toContain(kind);
        }
    });

    it.each(LIVE_ONLY_KINDS)('the unscoped sweep has a stats entry for %s', async (kind) => {
        const p = new ObjectStackProtocolImplementation(engineWithLiveOnlyRows());
        const res: any = await p.getMetaDiagnostics({});
        expect(res.stats[kind]?.count).toBe(1);
        expect(res.stats[kind]?.packages).toEqual([PAIR]);
    });

    it.each(LIVE_ONLY_KINDS)('the sweep scoped to the pair counts its %s', async (kind) => {
        const p = new ObjectStackProtocolImplementation(engineWithLiveOnlyRows());
        const res: any = await p.getMetaDiagnostics({ packageId: PAIR });
        expect(res.stats[kind]?.count).toBe(1);
        expect(res.stats[kind]?.packages).toEqual([PAIR]);
    });

    it('a webhook the package holds is counted — the exact card the issue measured as "none yet"', async () => {
        const p = new ObjectStackProtocolImplementation(engineWithLiveOnlyRows());
        const res: any = await p.getMetaDiagnostics({ packageId: PAIR });
        // The directory tile reads `packagesByType[webhook]` to decide "held"
        // and `countsByType[webhook]` for the number — both from `stats`.
        expect(res.stats.webhook).toMatchObject({ count: 1, packages: [PAIR] });
    });

    it('CONTROL: a static-registry type is still counted', async () => {
        const p = new ObjectStackProtocolImplementation(engineWithLiveOnlyRows());
        const res: any = await p.getMetaDiagnostics({});
        expect(res.stats.object?.count).toBe(1);
    });

    it('CONTROL: the swept set is the static registry unioned with the live kinds', async () => {
        const p = new ObjectStackProtocolImplementation(engineWithLiveOnlyRows());
        const res: any = await p.getMetaDiagnostics({});
        // Every static type is still present (a strict superset of the old set).
        for (const t of STATIC_TYPES) expect(res.stats[t]).toBeDefined();
        // Plus the live-only kinds the static sweep missed.
        expect(res.scannedTypes).toBe(STATIC_TYPES.length + LIVE_ONLY_KINDS.length);
    });
});
