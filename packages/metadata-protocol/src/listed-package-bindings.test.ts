// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38573] `listedPackageBoundItems`: the merged list read's binding read keeps
 * the service's `list` footing. Before, the merge asked `listPackageBindings`
 * on every call, uncached, and on the dogfood stack a package move's flow
 * re-sync waited up to 281 ms for it inside the move's transaction, so the
 * moved flow was armed after the move answered (`package-move-in.dogfood`,
 * A3: 404 at the package's address).
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { MetadataPackageBinding } from '@objectstack/spec/contracts';
import { DEGRADED_LIST_BOUND_MS, LIST_BOUND_MS, listedPackageBoundItems, withoutUnshippedStandInBases } from './listed-package-bindings.js';

const ROW_PKG = 'com.example.policy';
const BODY_PKG = 'com.example.crm';

function service(opts: { revision?: number; degraded?: boolean; bindings?: boolean } = {}) {
    const items: MetadataPackageBinding[] = [
        { name: 'differs', data: { name: 'differs', _packageId: BODY_PKG }, packageId: ROW_PKG, source: 'row' },
        { name: 'legacy', data: { name: 'legacy', _packageId: BODY_PKG }, packageId: null, source: 'row' },
        { name: 'shipped', data: { name: 'shipped', _packageId: BODY_PKG }, packageId: BODY_PKG, source: 'registration' },
    ];
    const svc: Record<string, unknown> = {
        list: vi.fn(async () => items.map((b) => b.data)),
        ...(opts.revision !== undefined ? { revision: opts.revision } : {}),
    };
    if (opts.bindings !== false) {
        svc.listPackageBindings = vi.fn(async () => ({ items, degraded: opts.degraded ?? false, errors: [] }));
    }
    return svc as unknown as {
        list: Mock<(type: string) => Promise<unknown[]>>;
        listPackageBindings: Mock<(type: string) => Promise<{ items: MetadataPackageBinding[]; degraded: boolean; errors: string[] }>>;
        revision?: number;
    };
}

const filed = (items: unknown[]) => (items as Array<{ name: string; _packageId?: string }>).map((i) => `${i.name}|${i._packageId ?? '(none)'}`);

describe('[#38573] listedPackageBoundItems', () => {
    it("files a row's copy under its column, a legacy row under none, and a registration as registered", async () => {
        expect(filed(await listedPackageBoundItems(service({ revision: 1 }), 'skill'))).toEqual([
            `differs|${ROW_PKG}`, 'legacy|(none)', `shipped|${BODY_PKG}`,
        ]);
    });

    it("reads the bindings once while the service's revision stands and the list bound has not passed (BEFORE: once per call)", async () => {
        const svc = service({ revision: 7 });
        let now = 1_000;
        for (let i = 0; i < 3; i++) await listedPackageBoundItems(svc, 'skill', () => now);
        now += LIST_BOUND_MS - 1;
        expect(filed(await listedPackageBoundItems(svc, 'skill', () => now))).toEqual([
            `differs|${ROW_PKG}`, 'legacy|(none)', `shipped|${BODY_PKG}`,
        ]);
        expect(svc.listPackageBindings).toHaveBeenCalledTimes(1);
        expect(svc.list).not.toHaveBeenCalled();
    });

    it('reads again once the revision moves, per type', async () => {
        const svc = service({ revision: 1 });
        await listedPackageBoundItems(svc, 'skill');
        await listedPackageBoundItems(svc, 'agent');
        svc.revision = 2;
        await listedPackageBoundItems(svc, 'skill');
        expect(svc.listPackageBindings.mock.calls.map((c) => c[0])).toEqual(['skill', 'agent', 'skill']);
    });

    it("reads again once the service's list bound passes: 30 s, 2 s for a degraded answer", async () => {
        let now = 0;
        const healthy = service({ revision: 1 });
        await listedPackageBoundItems(healthy, 'skill', () => now);
        now = LIST_BOUND_MS;
        await listedPackageBoundItems(healthy, 'skill', () => now);
        expect(healthy.listPackageBindings).toHaveBeenCalledTimes(2);

        now = 0;
        const degraded = service({ revision: 1, degraded: true });
        await listedPackageBoundItems(degraded, 'skill', () => now);
        now = DEGRADED_LIST_BOUND_MS - 1;
        await listedPackageBoundItems(degraded, 'skill', () => now);
        now = DEGRADED_LIST_BOUND_MS;
        await listedPackageBoundItems(degraded, 'skill', () => now);
        expect(degraded.listPackageBindings).toHaveBeenCalledTimes(2);
    });

    it('keeps no answer the revision moved under while it was read', async () => {
        const svc = service({ revision: 1 });
        const read = svc.listPackageBindings.getMockImplementation()!;
        svc.listPackageBindings.mockImplementationOnce(async (type: string) => {
            svc.revision = 2;
            return read(type);
        });
        await listedPackageBoundItems(svc, 'skill');
        await listedPackageBoundItems(svc, 'skill');
        expect(svc.listPackageBindings).toHaveBeenCalledTimes(2);
    });

    it('keeps no failed read: the next call reads again', async () => {
        const svc = service({ revision: 1 });
        svc.listPackageBindings.mockRejectedValueOnce(new Error('sys_metadata unreachable'));
        await expect(listedPackageBoundItems(svc, 'skill')).rejects.toThrow('sys_metadata unreachable');
        expect(filed(await listedPackageBoundItems(svc, 'skill'))).toContain(`differs|${ROW_PKG}`);
        expect(svc.listPackageBindings).toHaveBeenCalledTimes(2);
    });

    it('a service with no revision is read every time: no counter is guessed', async () => {
        const svc = service();
        await listedPackageBoundItems(svc, 'skill');
        await listedPackageBoundItems(svc, 'skill');
        expect(svc.listPackageBindings).toHaveBeenCalledTimes(2);
    });

    it("a service with no listPackageBindings answers its list bodies as they are", async () => {
        const svc = service({ revision: 1, bindings: false });
        expect(filed(await listedPackageBoundItems(svc, 'skill'))).toEqual([
            `differs|${BODY_PKG}`, `legacy|${BODY_PKG}`, `shipped|${BODY_PKG}`,
        ]);
        expect(svc.list).toHaveBeenCalledTimes(1);
    });
});

describe('[#44485] withoutUnshippedStandInBases', () => {
    const shipping = (byName: Record<string, string[]>, anyName: string[] = []) => () => ({
        byName: new Map(Object.entries(byName).map(([name, ids]) => [name, new Set(ids)])),
        anyName: new Set(anyName),
    });
    const runtime = [{ name: 'f', _packageId: 'gone' }, { name: 'f', _packageId: 'kept' }, { name: 'g', _packageId: 'gone' }, { name: 'f' }];
    const stored = [{ name: 'f' }];
    const names = (items: unknown[]) => (items as Array<{ name: string; _packageId?: string }>).map((i) => `${i.name}|${i._packageId ?? '(none)'}`);

    it('leaves out the item of a package that no longer ships the name, when a package-less stored item of the name is listed', () => {
        expect(names(withoutUnshippedStandInBases('form', runtime, stored, shipping({ f: ['kept'] }))))
            .toEqual(['f|kept', 'g|gone', 'f|(none)']);
    });

    it('keeps the item of a package probed for every name (a disabled package)', () => {
        expect(names(withoutUnshippedStandInBases('form', runtime, stored, shipping({ f: ['kept'] }, ['gone']))))
            .toEqual(names(runtime));
    });

    it('keeps every item with no package-less stored item of the name, and for a type outside the sealed siblings', () => {
        const ask = vi.fn(shipping({}));
        expect(names(withoutUnshippedStandInBases('form', runtime, [{ name: 'f', _packageId: 'kept' }], ask))).toEqual(names(runtime));
        expect(names(withoutUnshippedStandInBases('skill', runtime, stored, ask))).toEqual(names(runtime));
        expect(ask).not.toHaveBeenCalled();
    });
});
