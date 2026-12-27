// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39698] The rollback door's refusal of an extension name two packages hold,
 * judged on its own: both extension types refuse with the ADR-0112 envelope
 * naming every holder; one holder, none, or any other type is admitted
 * without a refusal. [#40349] One holder is answered as the owner of the
 * versions the rollback may restore (that holder's slot, sole) with the type's
 * remedy; none, or any other type, answers nothing. The doors' end-to-end pins
 * (history answered, rollback refused and no row moved, one holder restoring
 * only its own versions) live with the real store in `@objectstack/runtime`'s
 * `meta-object-extension-item.test.ts` and `meta-picklist-extension-item.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { EXTENSION_WRITER_RECORDED_TYPES, deletedExtensionRollbackRefusal, refuseAmbiguousExtensionRollback } from './protocol-extension-rollback-refusal.js';

const hostOf = (rows: ReadonlyArray<Record<string, unknown>>) => {
    const asked: Array<[string, string]> = [];
    return {
        asked,
        host: {
            readItemActiveRows: async (type: string, name: string) => {
                asked.push([type, name]);
                return rows as any;
            },
        },
    };
};

const refusalOf = async (run: () => Promise<unknown>) => {
    try {
        await run();
    } catch (e) {
        return e as any;
    }
    return undefined;
};

describe('[#39698] refuseAmbiguousExtensionRollback', () => {
    it.each([
        ['object_extension', 'crm_account', 'Object extension'],
        ['picklist_extension', 'lead_source', 'Picklist extension'],
    ])('%s: two packages each holding a row of the name are refused 409 naming both', async (type, name, noun) => {
        const { host, asked } = hostOf([
            { package_id: 'com.acme.partner' },
            { package_id: 'com.acme.crm.custom' },
        ]);
        const caught = await refusalOf(() => refuseAmbiguousExtensionRollback(host, type, name));
        expect(caught, 'the rollback was admitted').toBeInstanceOf(PackageScopedNameRefusedError);
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(caught.refusal.reason).toBe('ambiguous-in-environment');
        expect(caught.refusal.candidates).toEqual([
            { kind: 'package', packageId: 'com.acme.crm.custom' },
            { kind: 'package', packageId: 'com.acme.partner' },
        ]);
        expect(caught.message.startsWith(`${noun} '${name}' cannot be rolled back:`)).toBe(true);
        expect(asked).toEqual([[type, name]]);
    });

    it.each(['object_extension', 'picklist_extension'])('%s: one holder (its rows counted once) is admitted as the sole owner of the versions restored', async (type) => {
        for (const rows of [[{ package_id: 'com.acme.crm.custom' }], [{ package_id: 'com.acme.crm.custom' }, { package_id: 'com.acme.crm.custom' }]]) {
            const { host } = hostOf(rows);
            const owner = await refuseAmbiguousExtensionRollback(host, type, 'crm_account');
            expect(owner?.versionOf, JSON.stringify(rows)).toEqual({ packageId: 'com.acme.crm.custom', sole: true });
            expect(owner?.remedy, JSON.stringify(rows)).toMatch(/^To return one package's /);
        }
    });

    it.each(['object_extension', 'picklist_extension'])('%s: no holder is admitted with no owner, as before', async (type) => {
        const { host } = hostOf([]);
        await expect(refuseAmbiguousExtensionRollback(host, type, 'crm_account')).resolves.toBeUndefined();
    });

    it('a row bound to no package is not counted as a holder', async () => {
        const { host } = hostOf([{ package_id: null }, { package_id: '' }, { package_id: 'com.acme.crm.custom' }]);
        expect((await refuseAmbiguousExtensionRollback(host, 'object_extension', 'crm_account'))?.versionOf)
            .toEqual({ packageId: 'com.acme.crm.custom', sole: true });
        const unbound = hostOf([{ package_id: null }, { package_id: '' }]);
        await expect(refuseAmbiguousExtensionRollback(unbound.host, 'object_extension', 'crm_account')).resolves.toBeUndefined();
    });

    it('[#40349] the two extension types, and no other, record their writer on history', () => {
        expect([...EXTENSION_WRITER_RECORDED_TYPES].sort()).toEqual(['object_extension', 'picklist_extension']);
    });

    it('any other type is not asked: the store is not read', async () => {
        for (const type of ['object', 'view', 'picklist', 'toString', '__proto__']) {
            const { host, asked } = hostOf([{ package_id: 'a' }, { package_id: 'b' }]);
            await expect(refuseAmbiguousExtensionRollback(host, type, 'x'), type).resolves.toBeUndefined();
            expect(asked, type).toEqual([]);
        }
    });
});

describe('[#43919] deletedExtensionRollbackRefusal: may the recorded package take a deleted extension back', () => {
    const PAIR = 'com.acme.crm.custom';
    const judge = (type: string, state: { installed?: boolean; writable?: boolean; disabled?: boolean }) => deletedExtensionRollbackRefusal({
        engine: { registry: { isPackageDisabled: () => state.disabled === true } } as any,
        isWritablePackage: () => state.writable !== false,
        uninstalledNamedBaseRefusal: () => (state.installed === false ? new Error('not installed') : null),
    }, type, 'crm_account', 3, PAIR) as any;

    it.each(['object_extension', 'picklist_extension'])('%s: installed, writable and enabled: admitted', (type) => {
        expect(judge(type, {})).toBeUndefined();
    });

    it.each(['object_extension', 'picklist_extension'].flatMap((type) => ([
        // An uninstalled package is neither writable nor disabled: named as uninstalled.
        [type, 'uninstalled', { installed: false, writable: false }, 'WRITABLE_PACKAGE_REQUIRED', 422],
        [type, 'read-only', { writable: false }, 'WRITABLE_PACKAGE_REQUIRED', 422],
        [type, 'disabled', { disabled: true }, 'RESOURCE_CONFLICT', 409],
    ] as const)))('%s, its package %s: refused, naming the package and never prescribing the `package` selector the door refuses', (type, _state, state, code, status) => {
        const refused = judge(type, state);
        expect({ code: refused?.code, status: refused?.status, packageId: refused?.packageId }).toEqual({ code, status, packageId: PAIR });
        expect(refused.message).toContain(`'${PAIR}'`);
        expect(refused.message).not.toContain('package=');
        // Whole on the REST door, whose client message is cut at 500 characters.
        expect(refused.message.length).toBeLessThan(500);
    });
});
