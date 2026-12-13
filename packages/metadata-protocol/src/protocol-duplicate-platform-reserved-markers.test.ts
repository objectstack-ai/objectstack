// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] `duplicatePackage` asks the platform-reserved-marker predicate on the
 * id and namespace its copy WOULD install, beside the pair rule and before a
 * row is read, so a copy into a platform-reserved namespace ("base", "system",
 * "sys") or an id under `com.objectstack.` is refused `400 INVALID_REQUEST`
 * with the markers in `details`, and nothing is written — whatever the source
 * holds, a registered package record or rows alone.
 */
// The protocol reaches this through a lazy `import()`; its first load is paid
// at collection, never inside a clocked `it`.
import '@objectstack/lint';
import { describe, expect, it, vi } from 'vitest';
import { isPlatformReservedMarkerError } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

const SOURCE = 'com.example.leave';

/** One source holding one object row; `withRecord` registers its package record too. */
function makeHarness(withRecord: boolean) {
    const rows = [{
        id: 'r_1',
        type: 'object',
        name: 'leave_ticket',
        organization_id: null,
        package_id: SOURCE,
        state: 'active',
        metadata: JSON.stringify({ name: 'leave_ticket', label: 'Ticket' }),
    }];
    const packages = new Map<string, any>();
    if (withRecord) packages.set(SOURCE, { manifest: { id: SOURCE, name: 'Leave', type: 'app', namespace: 'leave', version: '1.0.0' } });
    const registry: any = {
        getPackage: vi.fn((id: string) => packages.get(id)),
        getNamespaceOwners: vi.fn(() => []),
        installPackage: vi.fn((manifest: any) => {
            const row = { manifest, status: 'installed', enabled: true };
            packages.set(manifest.id, row);
            return row;
        }),
        unregisterItem: vi.fn(),
        unregisterNamespace: vi.fn(),
    };
    const find = vi.fn(async () => rows);
    const engine: any = { find, registry };
    const impl = new ObjectStackProtocolImplementation(engine as never, () => new Map() as never);
    const saveMetaItem = vi.spyOn(impl, 'saveMetaItem' as never);
    (saveMetaItem as any).mockResolvedValue({ success: true } as never);
    return { impl, registry, saveMetaItem, find };
}

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
    try {
        await run();
    } catch (e) {
        return e;
    }
    throw new Error('expected the duplicate to be refused, but it resolved');
}

describe('[#40601] duplicatePackage refuses a copy carrying a platform-reserved marker', () => {
    for (const withRecord of [true, false]) {
        const source = withRecord ? 'a source with a package record' : 'a source with rows alone';
        for (const target of [
            { targetPackageId: 'com.example.leave-sys', targetNamespace: 'sys', marker: 'namespace' },
            { targetPackageId: 'com.example.leave-base', targetNamespace: 'base', marker: 'namespace' },
            { targetPackageId: 'com.objectstack.leave', targetNamespace: 'leave_copy', marker: 'id' },
        ]) {
            it(`${source}: ${target.marker} of ${target.targetPackageId} / ${target.targetNamespace} → 400 INVALID_REQUEST, nothing read or written`, async () => {
                const h = makeHarness(withRecord);
                const err = await refusalOf(() => h.impl.duplicatePackage({
                    sourcePackageId: SOURCE,
                    targetPackageId: target.targetPackageId,
                    targetNamespace: target.targetNamespace,
                }));
                expect(isPlatformReservedMarkerError(err), String(err?.message)).toBe(true);
                expect(err.statusCode).toBe(400);
                expect(err.code).toBe('INVALID_REQUEST');
                expect(err.details.marker).toBe(target.marker);
                expect(String(err.message)).toContain('reserved for the platform');
                expect(h.find).not.toHaveBeenCalled();
                expect(h.registry.installPackage).not.toHaveBeenCalled();
                expect(h.saveMetaItem).not.toHaveBeenCalled();
            });
        }

        it(`${source}: CONTROL — a copy under its own id and namespace is made`, async () => {
            const h = makeHarness(withRecord);
            await h.impl.duplicatePackage({ sourcePackageId: SOURCE, targetPackageId: 'com.example.leave-copy', targetNamespace: 'leave_copy' });
            expect(h.saveMetaItem).toHaveBeenCalled();
            expect(h.registry.installPackage).toHaveBeenCalledTimes(withRecord ? 1 : 0);
        });
    }
});
