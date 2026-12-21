// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 R7] The objects a package act moved, and the queued reconcile of
 * their sharing rules (`package-sharing-reconcile.ts`). The wire reading is
 * `../package-pair-sharing-reconcile.http.pin.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import {
    changedDefaultVisibilityObjects,
    packageSharingReconcileIdle,
    reconcileChangedDefaultVisibilities,
    servedDefaultVisibilities,
} from './package-sharing-reconcile.js';

const registryOf = (objects: Array<Record<string, unknown>>) => ({ getAllObjects: () => objects });

describe('servedDefaultVisibilities / changedDefaultVisibilityObjects', () => {
    it('reads each served object as the sharing service does and names only the objects whose value moved', () => {
        const before = servedDefaultVisibilities(registryOf([
            { name: 'a', sharingModel: 'public_read_write' },
            { name: 'b', sharingModel: 'private' },
            { name: 'c' },
            { name: 'gone', sharingModel: 'private' },
        ]));
        expect(before.get('c')).toBe('private');
        const after = servedDefaultVisibilities(registryOf([
            { name: 'a', sharingModel: 'private' },
            { name: 'b', sharingModel: 'public_read' },
            { name: 'c', sharingModel: 'private' },
            { name: 'added', sharingModel: 'public_read' },
        ]));
        expect(changedDefaultVisibilityObjects(before, after)).toEqual(['a', 'b']);
    });
});

describe('reconcileChangedDefaultVisibilities', () => {
    const deps = (service: unknown, logger = { warn: vi.fn() }) => ({
        resolveService: vi.fn(async () => service),
        logger,
    }) as any;

    it('queues every moved object without waiting on it, and a failure is named at warn while the rest still run', async () => {
        const before = servedDefaultVisibilities(registryOf([{ name: 'a', sharingModel: 'public_read_write' }, { name: 'b', sharingModel: 'private' }]));
        const registry = registryOf([{ name: 'a', sharingModel: 'private' }, { name: 'b', sharingModel: 'public_read_write' }]);
        let release!: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        const done: string[] = [];
        const service = {
            evaluateAllRulesForObject: vi.fn(async (object: string) => {
                await gate;
                if (object === 'a') throw new Error('boom');
                done.push(object);
                return 1;
            }),
        };
        const d = deps(service);
        const queued = await reconcileChangedDefaultVisibilities(d, { environmentId: 'env' } as any, registry, before, 'p.custom');
        expect(queued).toEqual(['a', 'b']);
        expect(done).toEqual([]); // the door has its answer before any reconcile finishes
        release();
        await packageSharingReconcileIdle();
        expect(done).toEqual(['b']);
        expect(d.logger.warn).toHaveBeenCalledTimes(1);
        expect(d.logger.warn.mock.calls[0][0]).toContain("object 'a'");
        expect(d.resolveService).toHaveBeenCalledWith(expect.anything(), 'sharingRules', 'env');
    });

    it('queues nothing when no object moved, or when the deployment has no sharing-rule service', async () => {
        const before = servedDefaultVisibilities(registryOf([{ name: 'a', sharingModel: 'private' }]));
        const d = deps({ evaluateAllRulesForObject: vi.fn() });
        expect(await reconcileChangedDefaultVisibilities(d, {} as any, registryOf([{ name: 'a', sharingModel: 'private' }]), before, 'p')).toEqual([]);
        expect(d.resolveService).not.toHaveBeenCalled();
        const none = deps(undefined);
        expect(await reconcileChangedDefaultVisibilities(none, {} as any, registryOf([{ name: 'a', sharingModel: 'public_read' }]), before, 'p')).toEqual([]);
    });
});
