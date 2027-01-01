// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44622, ADR-0150 D4, ADR-0010 §3.3] Of two actions one package ships under
// a name, a write is held to the lock of the one it touches. The table and its
// oracle are `lock-action-object.testkit.ts`; the doors themselves, on a real
// kernel, are `packages/runtime/src/action-pair-lock-44622.integration.test.ts`.

import './lint-root-preload.testkit.js';
import { describe, expect, it, vi } from 'vitest';
import { evaluateLockForDelete, evaluateLockForWrite } from '@objectstack/spec/kernel';
import { lockedObjectOf, touchedByDelete, touchedByPublish, touchedByRollback, touchedBySave, type TouchedActionsReader } from './action-lock-object.js';
import { resolveArtifactLockLayer, type ItemAddress } from './item-lock.js';
import { ACTION, ACTION_PAIR_TABLE, artifactsOfPair, expectedOf, NAMED_OBJECTS, shippedAction, SHIPPER, titleOfPair } from './lock-action-object.testkit.js';
import { getEffectiveLock } from './protocol-lock-version-gates.js';
import type { StoredItemRow } from './stored-item-rows.js';

/** The gate over `artifacts`, no stored row of its own declaring a lock. */
const gateOver = (artifacts: readonly unknown[], failure: 'outage' | 'unprovisioned' = 'outage') => (type: string, touched?: TouchedActionsReader) =>
    getEffectiveLock.call({
        artifactLockLayerAt: (address: ItemAddress) => resolveArtifactLockLayer(address, () => artifacts),
        readLockGateOverlayLayer: async () => null,
        rethrowUnlessMetadataStoreUnprovisioned: () => {
            if (failure === 'outage') throw Object.assign(new Error('The metadata store could not be read.'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
        },
    } as unknown as ThisParameterType<typeof getEffectiveLock>, type, ACTION, undefined, touched);

const verbs = ({ lock }: { lock: Parameters<typeof evaluateLockForWrite>[0] }) => ({ save: evaluateLockForWrite(lock) === null, delete: evaluateLockForDelete(lock) === null });
const row = (object: string | null, state: 'active' | 'draft' = 'active', package_id: string | null = `${SHIPPER}.custom`): StoredItemRow =>
    ({ type: 'action', name: ACTION, state, package_id, metadata: JSON.stringify(shippedAction(object)) });
const hostOf = (rows: readonly StoredItemRow[], versions: readonly StoredItemRow[] = []) => ({
    findEnvironmentRows: async (object: string, query: { where: Record<string, unknown> }) => (object === 'sys_metadata_history' ? versions : rows)
        .filter((stored) => Object.entries(query.where).every(([key, value]) => stored[key] === value)),
}) as unknown as Parameters<typeof touchedByDelete>[0];

describe('[#44622] the lock of one of two same-named actions', () => {
    it('binds the writes that touch that action, and no other (the table)', async () => {
        const got: Record<string, unknown> = {};
        const want: Record<string, unknown> = {};
        for (const arrangement of ACTION_PAIR_TABLE) {
            const { written, replaced } = arrangement;
            got[titleOfPair(arrangement)] = verbs(await gateOver(artifactsOfPair(arrangement))('action', async () => ({ written: [written], replaced })));
            want[titleOfPair(arrangement)] = expectedOf(arrangement);
        }
        expect(Object.keys(want)).toHaveLength(ACTION_PAIR_TABLE.length);
        expect(got).toEqual(want);
        // Both answers occur, so neither side of the rule is vacuous.
        expect(new Set(Object.values(want).map((verdict) => JSON.stringify(verdict))).size).toBe(4);
    });

    it('binds both where nobody says which action is meant, and every type that is not an action', async () => {
        const pair = [shippedAction('qa_x', 'full'), shippedAction('qa_y')];
        const touched = vi.fn(async () => ({ written: ['qa_y'], replaced: [] }));
        expect((await gateOver(pair)('action')).lock).toBe('full');
        expect((await gateOver(pair)('view', touched)).lock).toBe('full');
        expect(touched).not.toHaveBeenCalled();
    });

    it('reads nothing more for a name with one action, or two locked alike', async () => {
        const touched = vi.fn(async () => ({ written: ['qa_y'], replaced: [] }));
        expect((await gateOver([shippedAction('qa_x', 'full')])('action', touched)).lock).toBe('full');
        expect((await gateOver([shippedAction('qa_x'), shippedAction('qa_y')])('action', touched)).lock).toBe('none');
        expect(touched).not.toHaveBeenCalled();
    });

    it('a store that cannot say which action is touched is a 503, and one with no tables leaves the strict answer', async () => {
        const pair = [shippedAction('qa_x', 'full'), shippedAction('qa_y')];
        const broken = async () => { throw new Error('connection refused'); };
        await expect(gateOver(pair)('action', broken)).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect((await gateOver(pair, 'unprovisioned')('action', broken)).lock).toBe('full');
    });

    it('the layer keeps, per object named, the actions the package ships on it, in either order', () => {
        for (const order of [['qa_x', null], [null, 'qa_x'], ['qa_x', 'qa_y'], ['qa_y', 'qa_x']] as const) {
            const shipped = order.map((object) => shippedAction(object));
            for (const object of NAMED_OBJECTS) {
                const kept = resolveArtifactLockLayer({ type: 'action', name: ACTION, packageId: undefined, object }, () => shipped);
                const meant = shipped.filter((action) => (action.objectName ?? null) === object);
                expect(kept, `${JSON.stringify(order)} ${String(object)}`).toEqual(meant.length > 0 ? meant : shipped);
            }
        }
    });

    it('a body names one action, or none where two readers of it would disagree', () => {
        const bodies: Array<[unknown, string | null | undefined]> = [
            [{ objectName: 'qa_x' }, 'qa_x'], [{ object: 'qa_x' }, 'qa_x'], [{}, null], [{ objectName: 'global' }, null], [{ objectName: '*' }, null],
            [{ objectName: 'qa_x', metadata: { name: ACTION, objectName: 'qa_y' } }, undefined],
            [undefined, undefined], [null, undefined], ['qa_x', undefined], [[], undefined],
        ];
        for (const [body, object] of bodies) expect(lockedObjectOf('action', body), JSON.stringify(body)).toBe(object);
        expect(lockedObjectOf('view', { objectName: 'qa_x' })).toBeUndefined();
    });

    it('each door says which actions its write touches', async () => {
        const rows = [row('qa_x'), row('qa_y', 'draft'), row(null, 'active', 'com.example.third')];
        const reader = async () => rows;
        const address = { type: 'action', name: ACTION };
        const own = `${SHIPPER}.custom`;
        expect(await touchedBySave('action', { objectName: 'qa_y' }, undefined, reader)()).toEqual({ written: ['qa_y'], replaced: ['qa_x', null] });
        expect(await touchedBySave('action', { objectName: 'qa_y' }, 'draft', reader)()).toEqual({ written: ['qa_y'], replaced: ['qa_x', 'qa_y', null] });
        expect(await touchedBySave('action', { object: 'qa_y' }, undefined, reader)()).toMatchObject({ written: [undefined] });
        expect(await touchedByPublish('action', own, reader)()).toEqual({ written: ['qa_y'], replaced: ['qa_x', null] });
        expect(await touchedByPublish('action', null, reader)()).toMatchObject({ written: [undefined] });
        expect(await touchedByDelete(hostOf(rows), { ...address, packageId: own })()).toEqual({ written: ['qa_x'], replaced: [] });
        expect(await touchedByDelete(hostOf(rows), { ...address, packageId: own, state: 'draft' })()).toEqual({ written: ['qa_y'], replaced: [] });
        expect(await touchedByDelete(hostOf(rows), address)()).toEqual({ written: ['qa_x', null], replaced: [] });
        expect(await touchedByDelete(hostOf([]), address)()).toEqual({ written: [undefined], replaced: [] });
        const versions = [{ ...row('qa_y'), version: 3 }, { ...row('qa_x'), version: 4, metadata: '{not json' }];
        expect(await touchedByRollback(hostOf(rows, versions), { ...address, toVersion: 3 })()).toEqual({ written: ['qa_y'], replaced: ['qa_x', null] });
        for (const toVersion of [4, 9]) expect(await touchedByRollback(hostOf(rows, versions), { ...address, toVersion })()).toMatchObject({ written: [undefined] });
    });
});
