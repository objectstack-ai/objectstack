// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39698] The rollback door's refusal of an extension name two packages hold,
 * judged on its own: both extension types refuse with the ADR-0112 envelope
 * naming every holder; one holder, none, or any other type is admitted
 * without a refusal. The doors' end-to-end pins (history answered, rollback
 * refused and no row moved, one holder still restored) live with the real
 * store in `@objectstack/runtime`'s `meta-object-extension-item.test.ts` and
 * `meta-picklist-extension-item.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { refuseAmbiguousExtensionRollback } from './protocol-extension-rollback-refusal.js';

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

const refusalOf = async (run: () => Promise<void>) => {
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

    it.each(['object_extension', 'picklist_extension'])('%s: one holder (its rows counted once), or none, is admitted', async (type) => {
        for (const rows of [[], [{ package_id: 'com.acme.crm.custom' }], [{ package_id: 'com.acme.crm.custom' }, { package_id: 'com.acme.crm.custom' }]]) {
            const { host } = hostOf(rows);
            await expect(refuseAmbiguousExtensionRollback(host, type, 'crm_account'), JSON.stringify(rows)).resolves.toBeUndefined();
        }
    });

    it('a row bound to no package is not counted as a holder', async () => {
        const { host } = hostOf([{ package_id: null }, { package_id: '' }, { package_id: 'com.acme.crm.custom' }]);
        await expect(refuseAmbiguousExtensionRollback(host, 'object_extension', 'crm_account')).resolves.toBeUndefined();
    });

    it('any other type is not asked: the store is not read', async () => {
        for (const type of ['object', 'view', 'picklist', 'toString', '__proto__']) {
            const { host, asked } = hostOf([{ package_id: 'a' }, { package_id: 'b' }]);
            await expect(refuseAmbiguousExtensionRollback(host, type, 'x'), type).resolves.toBeUndefined();
            expect(asked, type).toEqual([]);
        }
    });
});
