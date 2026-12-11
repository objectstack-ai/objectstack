// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, ruling 7517889498's family] `diffMetaItem` named bare, on a
 * name one row slot holds after another holder's row was deleted: the door
 * judges each version against that sole slot (`historySlotOf`'s owner, the
 * predicate `isVersionOf`), as the bare rollback does, judged against a fake
 * host so each arm is pinned on its own:
 *
 *  - a named version recorded as the deleted holder's is refused
 *    `404 VERSION_NOT_FOUND` naming that holder, on either side;
 *  - the default `from` side is the remaining slot's own nearest earlier
 *    version, never the deleted holder's body;
 *  - CONTROL: a version attributed to no package, or to the environment,
 *    is the sole slot's and compares.
 *
 * The real-store pins (rollback and diff) live in
 * `packages/runtime/src/domains/meta-flow-bare-rollback-deleted-holder.test.ts`.
 */

import { describe, expect, it } from 'vitest';
// The source reaches `@objectstack/lint` lazily; pay that load at collection, never in a clocked case.
import '@objectstack/lint';
import { ENVIRONMENT_HISTORY_MARK } from '@objectstack/metadata';
import { ProtocolDiffDeleteLoadFacet } from './protocol-diff-delete-load.js';

const ALPHA = 'com.acme.alpha.custom';
const BETA = 'com.acme.beta.custom';
const body = (label: string) => ({ name: 'shared_flow', label });

/** v1 alpha, v2 beta, v3 alpha, v4 beta's delete tombstone, v5 attributed to no package, v6 the environment's. */
const HISTORY = [
    { version: 1, package_id: ALPHA, metadata: JSON.stringify(body('alpha r1')) },
    { version: 2, package_id: BETA, metadata: JSON.stringify(body('beta r1')) },
    { version: 3, package_id: ALPHA, metadata: JSON.stringify(body('alpha r2')) },
    { version: 4, package_id: BETA, metadata: null },
    { version: 5, metadata: JSON.stringify(body('legacy')) },
    { version: 6, package_id: ENVIRONMENT_HISTORY_MARK, metadata: JSON.stringify(body('env')) },
];

/** Beta's row was deleted: alpha's is the name's one active row. */
const ACTIVE = [{ package_id: ALPHA, version: 3, state: 'active', metadata: JSON.stringify(body('alpha r2')) }];

function fakeHost() {
    const host: any = {
        engine: { registry: { readsByPackage: () => true, resolveItem: () => ({ status: 'resolved' }) } },
        packagelessAddress: async () => ({ candidates: [ALPHA], unbound: false }),
        findServedOverlayRow: async () => ({ row: ACTIVE[0] }),
        shippedArtifactsOf: () => [],
        resolveRowlessExpandedView: async () => undefined,
        rethrowUnlessMetadataStoreUnprovisioned: (error: unknown) => { throw error; },
        findEnvironmentRows: async (table: string) => (table === 'sys_metadata_history'
            ? HISTORY.map((r: any) => ({ type: 'flow', name: 'shared_flow', ...r }))
            : ACTIVE),
        findEnvironmentRow: async () => ACTIVE[0] ?? null,
    };
    host.diffMetaItem = (request: any) => ProtocolDiffDeleteLoadFacet.diffMetaItem(host, request);
    return host;
}

async function refusalOf(p: Promise<unknown>): Promise<any> {
    return p.then(() => null, (e: unknown) => e);
}

const label = (answer: any) => answer.changed.find((e: any) => e.path === 'label');

describe('[#40495] a bare diff of a name one slot holds after another holder\'s row was deleted', () => {
    it('refuses a version recorded as the deleted holder\'s 404 naming it, on either side', async () => {
        const host = fakeHost();
        for (const request of [{ fromVersion: 2 }, { fromVersion: 1, toVersion: 2 }, { fromVersion: 4, toVersion: 3 }]) {
            const err = await refusalOf(host.diffMetaItem({ type: 'flow', name: 'shared_flow', ...request }));
            expect({ code: err?.code, status: err?.status }, JSON.stringify(request)).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
            expect(err.message).toContain(`that version belongs to package '${BETA}'`);
        }
    });

    it('the default from side is the remaining slot\'s own nearest earlier version', async () => {
        const answer = await fakeHost().diffMetaItem({ type: 'flow', name: 'shared_flow' });
        expect([answer.fromVersion, answer.toVersion]).toEqual([1, 3]);
        expect(label(answer)).toEqual({ path: 'label', from: 'alpha r1', to: 'alpha r2' });
    });

    it('CONTROL: versions attributed to no package or to the environment are the sole slot\'s', async () => {
        const host = fakeHost();
        const legacy = await host.diffMetaItem({ type: 'flow', name: 'shared_flow', fromVersion: 5, toVersion: 3 });
        expect(label(legacy)).toEqual({ path: 'label', from: 'legacy', to: 'alpha r2' });
        const env = await host.diffMetaItem({ type: 'flow', name: 'shared_flow', fromVersion: 6, toVersion: 1 });
        expect(label(env)).toEqual({ path: 'label', from: 'env', to: 'alpha r1' });
    });
});
