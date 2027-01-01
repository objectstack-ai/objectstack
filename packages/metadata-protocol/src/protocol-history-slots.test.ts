// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3/D4/D5] Which row slot the history and rollback doors address
 * (`historySlotOf`), judged against a fake host so each arm is pinned on its
 * own: the served row's slot for `?package=P` (P's own, or the package-less
 * row the read falls back to when P ships the name; [#37130] a P that neither
 * holds nor ships the name is refused, never addressed at that row), the bare
 * plain read's refusal counting holders in code, `?package=` refused on a
 * type not stored per package, and whether the addressed slot holds a row.
 */

import { describe, expect, it } from 'vitest';
// The source reaches `@objectstack/lint` lazily; pay that load at collection, never in a clocked case.
import '@objectstack/lint';
import { PackageScopedNameRefusedError, packageScopedRefusalMessage } from '@objectstack/core';
import {
    PACKAGE_ADDRESSED_HISTORY_META_TYPES,
    PACKAGE_SLOTTED_METADATA_TYPES,
    isPackageAddressedHistoryMetaType,
    isPackageSlottedMetaType,
} from '@objectstack/spec/api';
import { PACKAGE_SCOPED_TYPES } from '@objectstack/metadata-core';
import { historySlotOf, refusePackageSelectorOutsideSlottedTypes } from './protocol-history-slots.js';
import { findServedOverlayRow, packagelessAddress } from './protocol-environment-rows.js';
import { packagelessReadAddress } from './protocol-lock-version-gates.js';
import { isNameHolderType } from './protocol-own-package-item.js';

interface FakeOptions {
    candidates?: string[];
    unbound?: boolean;
    /** The row `findServedOverlayRow` serves for `?package=`; `undefined` serves none. */
    served?: { package_id?: string | null } | undefined;
    shippers?: string[];
    /** What the registry's `resolveItem` does for a bare read. */
    resolve?: () => unknown;
}

function fakeHost(options: FakeOptions) {
    return {
        engine: {
            registry: {
                readsByPackage: () => true,
                resolveItem: options.resolve ?? (() => ({ status: 'resolved' })),
            },
        },
        packagelessAddress: async () => ({
            candidates: options.candidates ?? [],
            unbound: options.unbound ?? false,
        }),
        findServedOverlayRow: async () => (options.served === undefined ? undefined : { row: options.served }),
        shippedArtifactsOf: () => (options.shippers ?? []).map((id) => ({ _packageId: id })),
    } as any;
}

function twoShipperRefusal(): PackageScopedNameRefusedError {
    const base = {
        status: 'refused' as const,
        reason: 'ambiguous-in-environment' as const,
        type: 'flow' as any,
        name: 'n',
        callerPackageId: null,
        candidates: [
            { kind: 'package' as const, packageId: 'com.a' },
            { kind: 'package' as const, packageId: 'com.b' },
        ],
    };
    return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
}

describe('historySlotOf: ?package=P addresses the slot of the row a read naming P serves', () => {
    it('P ships the name and the read falls back to the package-less row: the environment slot', async () => {
        const slot = await historySlotOf(
            fakeHost({ unbound: true, served: { package_id: null }, shippers: ['com.a'] }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        );
        expect(slot).toEqual({ owner: { packageId: null, sole: true }, addressed: true, held: true });
    });

    it('[#37130] P neither holds nor ships the name and the read falls back to the package-less row: refused not-held-by-qualifier, never that row (BASE: the environment slot)', async () => {
        const refused = await historySlotOf(
            fakeHost({ unbound: true, served: { package_id: null }, shippers: [] }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        ).catch((error) => error);
        expect(refused).toBeInstanceOf(PackageScopedNameRefusedError);
        expect(refused.refusal.reason).toBe('not-held-by-qualifier');
        expect(refused.refusal.callerPackageId).toBe('com.a');
        expect(refused.refusal.candidates).toEqual([{ kind: 'environment' }]);
    });

    it('[#37130] beside another package\'s row too: a P that neither holds nor ships the name is refused naming both holders (BASE: the environment slot)', async () => {
        const refused = await historySlotOf(
            fakeHost({ candidates: ['com.b'], unbound: true, served: { package_id: null }, shippers: ['com.b'] }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        ).catch((error) => error);
        expect(refused).toBeInstanceOf(PackageScopedNameRefusedError);
        expect(refused.refusal.reason).toBe('not-held-by-qualifier');
        expect(refused.refusal.candidates).toEqual([{ kind: 'package', packageId: 'com.b' }, { kind: 'environment' }]);
    });

    it('CONTROL: P\'s .custom pair row that declares the override of P is P\'s address: that row\'s slot', async () => {
        const slot = await historySlotOf(
            fakeHost({ candidates: ['com.a.custom'], unbound: true, served: { package_id: 'com.a.custom' }, shippers: [] }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        );
        expect(slot).toEqual({ owner: { packageId: 'com.a.custom', sole: false }, addressed: true, held: true });
    });

    it("P's own row: P's slot, not sole beside the package-less row", async () => {
        const slot = await historySlotOf(
            fakeHost({ candidates: ['com.a'], unbound: true, served: { package_id: 'com.a' } }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        );
        expect(slot).toEqual({ owner: { packageId: 'com.a', sole: false }, addressed: true, held: true });
    });

    it('P ships the name and holds no row while another package does: P\'s own empty slot', async () => {
        const slot = await historySlotOf(
            fakeHost({ candidates: ['com.b'], served: undefined, shippers: ['com.a', 'com.b'] }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        );
        expect(slot).toEqual({ owner: { packageId: 'com.a', sole: false }, addressed: true, held: false });
    });

    it('no row of the name is stored at all: P\'s slot, held by nothing', async () => {
        const slot = await historySlotOf(
            fakeHost({ served: undefined }),
            { type: 'flow', name: 'n', packageId: 'com.nope' },
        );
        expect(slot).toEqual({ owner: { packageId: 'com.nope', sole: true }, addressed: true, held: false });
    });

    it('a package that neither holds nor ships the name, while another holds it: refused not-held-by-qualifier', async () => {
        const refused = await historySlotOf(
            fakeHost({ candidates: ['com.b'], served: undefined, shippers: ['com.b'] }),
            { type: 'flow', name: 'n', packageId: 'com.a' },
        ).catch((error) => error);
        expect(refused).toBeInstanceOf(PackageScopedNameRefusedError);
        expect(refused.refusal.reason).toBe('not-held-by-qualifier');
        expect(refused.refusal.candidates).toEqual([{ kind: 'package', packageId: 'com.b' }]);
    });
});

describe('historySlotOf: naming no package', () => {
    it('two row slots: refused ambiguous-in-environment naming both', async () => {
        const refused = await historySlotOf(
            fakeHost({ candidates: ['com.a'], unbound: true }),
            { type: 'flow', name: 'n' },
        ).catch((error) => error);
        expect(refused).toBeInstanceOf(PackageScopedNameRefusedError);
        expect(refused.refusal.reason).toBe('ambiguous-in-environment');
        expect(refused.refusal.candidates).toEqual([
            { kind: 'package', packageId: 'com.a' },
            { kind: 'environment' },
        ]);
    });

    it('one row slot the bare plain read refuses (a second holder in code): the read\'s own refusal', async () => {
        const thrown = twoShipperRefusal();
        const refused = await historySlotOf(
            fakeHost({ candidates: ['com.a'], resolve: () => { throw thrown; } }),
            { type: 'flow', name: 'n' },
        ).catch((error) => error);
        expect(refused).toBe(thrown);
    });

    it('a resolver failure that is not a package-scoped refusal leaves the door to its row slots', async () => {
        const slot = await historySlotOf(
            fakeHost({ candidates: ['com.a'], resolve: () => { throw new Error('not found'); } }),
            { type: 'flow', name: 'n' },
        );
        expect(slot).toEqual({ owner: { packageId: 'com.a', sole: true }, addressed: false, held: true });
    });

    it('CONTROL: one row slot the bare read serves answers that slot as sole', async () => {
        const slot = await historySlotOf(fakeHost({ unbound: true }), { type: 'flow', name: 'n' });
        expect(slot).toEqual({ owner: { packageId: null, sole: true }, addressed: false, held: true });
    });

    it('CONTROL: no row slot answers nothing (the door answers as before)', async () => {
        expect(await historySlotOf(fakeHost({}), { type: 'flow', name: 'n' })).toBeUndefined();
    });
});

describe('[#43742] historySlotOf: a declared override beside what it overrides is one item', () => {
    const X = 'com.a';
    const PAIR = 'com.a.custom';
    const row = (package_id: string | null, overrides?: string) => ({
        type: 'view', name: 'n', state: 'active', package_id,
        metadata: JSON.stringify({ name: 'n', ...(overrides ? { overrides: { package: overrides } } : {}) }),
    });
    /** The real row selection of the reads, over `rows`, in store order. */
    function storeOf(rows: Array<ReturnType<typeof row>>, shippers: string[]) {
        const host: any = {
            engine: { registry: {} },
            readItemActiveRows: async () => rows,
            findEnvironmentRows: async () => rows,
            shippedArtifactsOf: () => shippers.map((id) => ({ _packageId: id })),
            packagelessAddress: (...a: any[]) => (packagelessAddress as any).call(host, ...a),
            packagelessReadAddress: (...a: any[]) => (packagelessReadAddress as any).call(host, ...a),
            findServedOverlayRow: (request: any, active = rows) => (findServedOverlayRow as any).call(host, request, active),
        };
        return host;
    }
    const answer = async (host: any, packageId?: string, type = 'view'): Promise<unknown> =>
        historySlotOf(host, { type, name: 'n', ...(packageId ? { packageId } : {}) }).catch((error) => error.refusal?.reason ?? error);
    const PAIRS = { owner: { packageId: PAIR, sole: true, overrides: X }, addressed: true, held: true };

    it.each([
        ['the base\'s own row', [row(X)]],
        ['the package-less row', [row(null)]],
        ['both', [row(null), row(X)]],
    ])('beside %s: the pair\'s slot, sole, named or not', async (_beside, others) => {
        const host = storeOf([...others, row(PAIR, X)], [X]);
        for (const packageId of [undefined, PAIR, X]) expect(await answer(host, packageId)).toEqual(PAIRS);
    });

    it('the door follows the read where that serves another of the rows: two packages ship the name, or none does', async () => {
        const environment = { owner: { packageId: null, sole: true }, addressed: true, held: true };
        expect(await answer(storeOf([row(null), row(PAIR, X)], [X, 'com.b']))).toEqual(environment);
        expect(await answer(storeOf([row(null), row(PAIR, X)], []))).toEqual(PAIRS);
        // An override that declares a former owner of the item is served as its present owner's (`suite-moved-overlay.ts`).
        expect(await answer(storeOf([row(X), row(PAIR, 'com.former')], [X]))).toEqual(PAIRS);
        expect(await answer(storeOf([row(X), row(PAIR, X)], []))).toEqual({ owner: { packageId: X, sole: true }, addressed: true, held: true });
        expect(await answer(storeOf([row(PAIR, X), row(X)], []))).toEqual(PAIRS);
    });

    it.each([
        ['the pair\'s row declares nothing', [row(X), row(PAIR)]],
        ['a third package\'s row', [row(X), row('com.b'), row(PAIR, X)]],
        ['another base\'s pair', [row(X), row('com.b.custom', 'com.b'), row(PAIR, X)]],
        ['another package\'s row in place of the base\'s', [row('com.b'), row(PAIR, X)]],
    ])('as many holders as rows, refused: %s', async (_state, rows) => {
        expect(await answer(storeOf(rows, [X]))).toBe('ambiguous-in-environment');
        expect(await answer(storeOf(rows, [X]), PAIR)).toMatchObject({ owner: { packageId: PAIR, sole: false } });
    });

    it('refused: the pair\'s row declares an override of another package that ships the name', async () => {
        expect(await answer(storeOf([row(X), row(PAIR, 'com.b')], [X, 'com.b']))).toBe('ambiguous-in-environment');
    });

    it('CONTROL: a type of PACKAGE_SCOPED_TYPES is refused in this state, as before', async () => {
        const rows = [row(X), row(PAIR, X)].map((r) => ({ ...r, type: 'page' }));
        expect(await answer(storeOf(rows, [X]), undefined, 'page')).toBe('ambiguous-in-environment');
        expect(await answer(storeOf(rows, [X]), PAIR, 'page')).toEqual({ owner: { packageId: PAIR, sole: false }, addressed: true, held: true });
    });
});

describe('historySlotOf: a type these doors do not address by package', () => {
    it('?package= is refused 400 VALIDATION_ERROR on param "package"', async () => {
        const refused = await historySlotOf(fakeHost({}), { type: 'object', name: 'n', packageId: 'com.a' })
            .catch((error) => error);
        expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, param: 'package' });
    });

    it('CONTROL: named bare it answers nothing', async () => {
        expect(await historySlotOf(fakeHost({}), { type: 'object', name: 'n' })).toBeUndefined();
    });
});

describe('the doors and the console read one list of types addressed by package', () => {
    // The console names a package on the history and rollback doors only where
    // `isPackageAddressedHistoryMetaType` answers true; the doors refuse `?package=`
    // everywhere else. Pinned together so the two cannot disagree: a type the
    // console would name a package for is never refused here, and a type it
    // would not is.
    it('every type the console names a package for is accepted by the doors', () => {
        expect(PACKAGE_ADDRESSED_HISTORY_META_TYPES.length).toBeGreaterThan(0);
        for (const type of PACKAGE_ADDRESSED_HISTORY_META_TYPES) {
            expect(isPackageAddressedHistoryMetaType(type), type).toBe(true);
            expect(() => refusePackageSelectorOutsideSlottedTypes(type, 'com.a'), type).not.toThrow();
        }
    });

    it('every type the console reads bare is refused the selector by the doors', () => {
        for (const type of ['object', 'capability', 'object_extension', 'picklist_extension']) {
            expect(isPackageAddressedHistoryMetaType(type), type).toBe(false);
            expect(() => refusePackageSelectorOutsideSlottedTypes(type, 'com.a'), type).toThrow(/not stored per package/);
        }
    });

    it('[#42948, #43568, #43742] these types are addressed by package here and still kept by name in the metadata service', () => {
        const added = PACKAGE_ADDRESSED_HISTORY_META_TYPES.filter((type) => !isPackageSlottedMetaType(type));
        expect([...added].sort()).toEqual([
            'analytics_cube', 'app', 'book', 'dashboard', 'datasource', 'doc', 'external_catalog', 'form', 'hook', 'page',
            'position', 'report', 'seed', 'translation', 'view',
        ]);
        expect(PACKAGE_SLOTTED_METADATA_TYPES.filter((type) => !isPackageAddressedHistoryMetaType(type))).toEqual([]);
        // Any `/meta/:type` spelling folds, as the item doors fold it.
        expect(isPackageAddressedHistoryMetaType('dashboards')).toBe(true);
    });

    // The bare rollback is refused beside another package's own item of every
    // type the read judges by holder; its remedy is `?package=` at this door.
    it('[#42948] every type whose bare rollback counts name holders is addressed by package', () => {
        const judged = PACKAGE_SCOPED_TYPES.filter((type) => isNameHolderType(type));
        expect(judged.length).toBeGreaterThanOrEqual(20);
        expect(judged.filter((type) => !isPackageAddressedHistoryMetaType(type))).toEqual([]);
    });
});

describe('[#37915, ADR-0150 D3] historySlotOf: the bare history read of a name only disabled packages hold', () => {
    /** A registry whose one holder of the name is `com.a`, disabled or not. */
    function hostWith(disabled: boolean, options: FakeOptions = {}) {
        const host = fakeHost({ shippers: ['com.a'], ...options });
        Object.assign(host.engine.registry, {
            packageScopedHoldersOf: () => ['com.a'],
            isPackageDisabled: (id: string) => disabled && id === 'com.a',
        });
        return host;
    }
    const refusalOf = (pending: Promise<unknown>): Promise<any> => pending.then(() => undefined, (error: unknown) => error);

    it.each<[string, FakeOptions]>([
        ['the package-less row', { unbound: true }],
        ['the package\'s own row', { candidates: ['com.a'] }],
        ['both rows (BASE: the two-holder 409 naming the disabled package)', { candidates: ['com.a'], unbound: true }],
        ['no row', {}],
    ])('%s: the read is the missing name, 404 RESOURCE_NOT_FOUND', async (_cell, options) => {
        const absent = await refusalOf(historySlotOf(hostWith(true, options), { type: 'flow', name: 'n', read: true }));
        expect([absent?.status, absent?.code]).toEqual([404, 'RESOURCE_NOT_FOUND']);
    });

    it('CONTROL — enabled: the one slot, as before', async () => {
        expect(await historySlotOf(hostWith(false, { unbound: true }), { type: 'flow', name: 'n', read: true }))
            .toEqual({ owner: { packageId: null, sole: true }, addressed: false, held: true });
    });

    it('CONTROL — not a read (the rollback, the diff): the slot, as before; the door judges the name itself', async () => {
        expect(await historySlotOf(hostWith(true, { unbound: true }), { type: 'flow', name: 'n' }))
            .toEqual({ owner: { packageId: null, sole: true }, addressed: false, held: true });
    });

    it('CONTROL — an enabled package binds a stored row: not withheld (the two-holder refusal stands)', async () => {
        const refused = await refusalOf(historySlotOf(hostWith(true, { candidates: ['com.a', 'com.b'] }), { type: 'flow', name: 'n', read: true }));
        expect(refused).toBeInstanceOf(PackageScopedNameRefusedError);
        expect(refused.refusal.reason).toBe('ambiguous-in-environment');
    });

    it('CONTROL — the read naming the package is not judged here', async () => {
        const slot = await historySlotOf(
            hostWith(true, { candidates: ['com.a'], served: { package_id: 'com.a' } }),
            { type: 'flow', name: 'n', packageId: 'com.a', read: true },
        );
        expect(slot).toEqual({ owner: { packageId: 'com.a', sole: true }, addressed: true, held: true });
    });
});

describe('[#46255, ADR-0150 D3] historySlotOf: the history and the diff of a name one enabled package holds beside a disabled one', () => {
    /** `com.off` is disabled; the rows are read as the doors read them. */
    function hostWith(rowPackages: Array<string | null>, shippers: string[] = []) {
        const rows = rowPackages.map((package_id) => ({ type: 'flow', name: 'n', state: 'active', package_id, metadata: '{"name":"n"}' }));
        const holders = [...new Set([...shippers, ...rowPackages.filter((id): id is string => id !== null)])];
        const host: any = fakeHost({ shippers });
        Object.assign(host.engine.registry, {
            packageScopedHoldersOf: (_t: string, _n: string, _c: unknown, options?: { includeDisabledPackages?: boolean }) =>
                holders.filter((id) => id !== 'com.off' || options?.includeDisabledPackages === true),
            isPackageDisabled: (id: string) => id === 'com.off',
        });
        host.readItemActiveRows = async () => rows;
        host.packagelessAddress = async (_t: string, _n: string, _m: unknown, state = 'active', given = rows) => {
            const at = state === 'active' ? given : [];
            return {
                packageId: null,
                candidates: at.map((row: any) => row.package_id).filter((id: unknown) => id !== null),
                unbound: at.some((row: any) => row.package_id === null),
            };
        };
        return host;
    }
    const ask = (host: any, enabledHolder = true) =>
        historySlotOf(host, { type: 'flow', name: 'n', ...(enabledHolder ? { enabledHolder } : {}) })
            .catch((error) => [error.status, error.refusal?.reason]);

    it('its row\'s slot, not sole: a version attributed to no package is not guessed onto it', async () => {
        expect(await ask(hostWith(['com.off', 'com.on']))).toEqual({ owner: { packageId: 'com.on', sole: false }, addressed: true, held: true });
    });

    it('two enabled holders: refused', async () => {
        expect(await ask(hostWith(['com.off', 'com.on', 'com.two']))).toEqual([409, 'ambiguous-in-environment']);
        expect(await ask(hostWith(['com.off', 'com.on'], ['com.two']))).toEqual([409, 'ambiguous-in-environment']);
    });

    it('CONTROL — not asked (the rollback): refused, as before', async () => {
        expect(await ask(hostWith(['com.off', 'com.on']), false)).toEqual([409, 'ambiguous-in-environment']);
    });

    it('CONTROL — no enabled holder: the disabled package\'s slot, as before; the history read answers its 404 first', async () => {
        expect(await ask(hostWith(['com.off']))).toEqual({ owner: { packageId: 'com.off', sole: true }, addressed: false, held: true });
    });
});
