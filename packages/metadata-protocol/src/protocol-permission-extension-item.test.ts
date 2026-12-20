// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41797, ADR-0168 D3.3] The item doors' judge for a `permission_extension`
 * body (save, draft promotion, restore), its shape gate, and the stored-row
 * registration the catalog reads (D4.7: a row the schema refuses is still
 * registered, as the pair's unreadable difference).
 *
 * The registry is a stand-in: permission sets listed with the package that
 * ships them, read by `(package, name)`, and a platform package of namespace
 * `sys`.
 */

import { describe, it, expect } from 'vitest';
import {
    PERMISSION_EXTENSION_ITEM_SCHEMA,
    permissionExtensionItemRefusal,
    registerStoredPermissionExtension,
    resyncStoredPermissionExtensions,
    type PermissionExtensionRegistry,
} from './protocol-permission-extension-item.js';

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;
const PLATFORM = 'com.objectstack.security';

function standIn() {
    const items = new Map<string, Array<Record<string, unknown>>>();
    items.set('permission', [
        { name: 'crm_sales_user', _packageId: CRM, objects: { crm_account: { allowRead: true, allowEdit: true } } },
        { name: 'env_set' },
        { name: 'member_default', _packageId: PLATFORM },
        { name: 'showcase_contributor', _packageId: 'com.example.showcase' },
    ]);
    const registry: PermissionExtensionRegistry = {
        listItems: (type) => items.get(type) ?? [],
        getItem: (type, name) => (items.get(type) ?? []).find((i) => i.name === name),
        getPackageScopedItem: (type, name, pkg) => (items.get(type) ?? []).find((i) => i.name === name && i._packageId === pkg),
        registerItem: (type, item, _key, packageId) => {
            const list = items.get(type) ?? [];
            list.push({ ...(item as Record<string, unknown>), ...(packageId ? { _packageId: packageId } : {}) });
            items.set(type, list);
        },
        unregisterItem: (type, name) => {
            const list = items.get(type) ?? [];
            const at = list.findIndex((i) => i.name === name);
            if (at >= 0) list.splice(at, 1);
        },
        getPackage: (id) => (id === PLATFORM ? { manifest: { namespace: 'sys' } } : { manifest: { namespace: 'crm' } }),
    };
    return { registry, items };
}

const S15 = { extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowExport: false } } };

const judge = (item: unknown, opts: { name?: string; binding?: string | null; registry?: PermissionExtensionRegistry } = {}) =>
    permissionExtensionItemRefusal('permission_extension', {
        item,
        name: opts.name ?? 'crm_sales_user',
        binding: opts.binding === undefined ? PAIR : opts.binding,
        registry: 'registry' in opts ? opts.registry : standIn().registry,
    }) as (Error & { code?: string; status?: number; issues?: Array<{ path: string }> }) | undefined;

describe('permissionExtensionItemRefusal — the item doors\' judge', () => {
    it('admits the S15 row written by the pair (control)', () => {
        expect(judge(S15)).toBeUndefined();
    });

    it('is silent for any other type', () => {
        expect(permissionExtensionItemRefusal('permission', { item: {}, name: 'x', binding: CRM, registry: undefined })).toBeUndefined();
    });

    it.each([
        ['no package', null],
        ['the app itself', CRM],
        ['another package', 'com.example.other'],
    ])('refuses a write bound to %s (rule 1: only the pair writes it)', (_label, binding) => {
        expect(judge(S15, { binding })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('refuses a row filed under another name than its `extend` (rule 2)', () => {
        const err = judge(S15, { name: 'crm_manager' });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err!.issues!.map((i) => i.path)).toEqual(['extend']);
    });

    it('refuses a `package` that is not the pair\'s base (rule 3), and another app\'s pair', () => {
        expect(judge({ ...S15, package: 'com.example.showcase' })!.issues!.map((i) => i.path)).toEqual(['package']);
        expect(judge(S15, { binding: 'com.example.showcase.custom' })!.issues!.map((i) => i.path)).toEqual(['package']);
    });

    it('refuses an adjustment of nothing, pointing to Setup\'s restore, never a generic delete (rule 4)', () => {
        const err = judge({ extend: 'crm_sales_user', package: CRM, objects: {} });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        // [ADR-0168 D3.3] The generic delete is a door only Setup passes.
        expect(err!.message).toContain('Setup → Permission sets');
        expect(err!.message).not.toContain('DELETE /api/v1/meta');
    });

    it('refuses a platform set (ADR-0168 D5 row 2), a set the app does not ship, and an environment set (rule 5)', () => {
        expect(judge({ ...S15, extend: 'member_default', package: PLATFORM }, { name: 'member_default', binding: `${PLATFORM}.custom` }))
            .toMatchObject({ code: 'VALIDATION_ERROR', status: 400, issues: [expect.objectContaining({ path: 'extend' })] });
        expect(judge({ ...S15, extend: 'crm_nope' }, { name: 'crm_nope' })!.issues!.map((i) => i.path)).toEqual(['extend']);
        expect(judge({ ...S15, extend: 'env_set' }, { name: 'env_set' })!.issues!.map((i) => i.path)).toEqual(['extend']);
    });

    it('refuses a body whose composition with the app\'s set fails the set\'s own shape check (rule 6)', () => {
        const err = judge({ extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowRead: false } } });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err!.issues!.map((i) => i.path)).toEqual([expect.stringMatching(/^objects\.crm_account/)]);
    });

    it('admits the same cell once the composed entry holds, and leaves a malformed body to the shape gate (rule 6)', () => {
        expect(judge({ extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowRead: false, allowEdit: false } } }))
            .toBeUndefined();
        expect(judge({ extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowRead: false, allowExprot: true } } }))
            .toBeUndefined();
    });
});

describe('PERMISSION_EXTENSION_ITEM_SCHEMA — the doors\' shape gate', () => {
    it('reads a served registry item back: the envelope and the `name` stamp equal to `extend` are peeled', () => {
        expect(PERMISSION_EXTENSION_ITEM_SCHEMA.safeParse({ ...S15, name: 'crm_sales_user', _packageId: PAIR }).success).toBe(true);
    });

    it('refuses an unknown cell and a `name` that is not the stamp', () => {
        expect(PERMISSION_EXTENSION_ITEM_SCHEMA.safeParse({ ...S15, objects: { crm_account: { allowExprot: false } } }).success).toBe(false);
        expect(PERMISSION_EXTENSION_ITEM_SCHEMA.safeParse({ ...S15, name: 'other' }).success).toBe(false);
    });
});

describe('registerStoredPermissionExtension — the stored row as the catalog reads it', () => {
    it('registers the row under its set, stamped with the pair, replacing the pair\'s prior registration only', () => {
        const { registry, items } = standIn();
        registry.registerItem!('permission_extension', { name: 'crm_sales_user', extend: 'crm_sales_user' }, 'name', 'com.example.stranger');
        expect(registerStoredPermissionExtension(registry, S15, PAIR)).toBe(true);
        expect(registerStoredPermissionExtension(registry, { ...S15, objects: { crm_account: { allowDelete: false } } }, PAIR)).toBe(true);
        const held = items.get('permission_extension')!;
        expect(held.map((i) => i._packageId).sort()).toEqual([PAIR, 'com.example.stranger'].sort());
        expect(held.find((i) => i._packageId === PAIR)).toMatchObject({ objects: { crm_account: { allowDelete: false } }, _storedRow: true });
    });

    it('registers a body that is not an object as the pair\'s unreadable row (D4.7), never as no row', () => {
        const { registry, items } = standIn();
        expect(registerStoredPermissionExtension(registry, 'garbled', PAIR, 'crm_sales_user')).toBe(true);
        expect(items.get('permission_extension')).toEqual([
            { name: 'crm_sales_user', _unreadableBody: true, _storedRow: true, _packageId: PAIR },
        ]);
    });

    it('registers a body the schema refuses AS STORED, so the catalog reads it as unreadable', () => {
        const { registry, items } = standIn();
        registerStoredPermissionExtension(registry, { ...S15, objects: { crm_account: { allowExprot: false } } }, PAIR);
        expect(items.get('permission_extension')![0]).toMatchObject({ objects: { crm_account: { allowExprot: false } } });
    });

    it('registers nothing for a row bound to no package, and refuses a body that names no set', () => {
        const { registry, items } = standIn();
        expect(registerStoredPermissionExtension(registry, S15, null)).toBe(false);
        expect(items.get('permission_extension')).toBeUndefined();
        expect(() => registerStoredPermissionExtension(registry, { objects: {} }, PAIR)).toThrow(expect.objectContaining({ code: 'INVALID_METADATA', status: 422 }));
    });

    it('after a delete, withdraws the stored registrations of the name and re-registers the rows still stored; a code entry stays', async () => {
        const { registry, items } = standIn();
        registry.registerItem!('permission_extension', { name: 'crm_sales_user', ...S15 }, 'name', 'com.example.code.custom');
        registerStoredPermissionExtension(registry, S15, PAIR);
        await resyncStoredPermissionExtensions(registry, 'crm_sales_user', { activeRows: async () => [], bodyOf: () => undefined });
        expect(items.get('permission_extension')!.map((i) => i._packageId)).toEqual(['com.example.code.custom']);
    });

    it('a failed read withdraws nothing: an outage is not an absence', async () => {
        const { registry, items } = standIn();
        registerStoredPermissionExtension(registry, S15, PAIR);
        await expect(resyncStoredPermissionExtensions(registry, 'crm_sales_user', {
            activeRows: async () => { throw new Error('store down'); },
            bodyOf: () => undefined,
        })).rejects.toThrow('store down');
        expect(items.get('permission_extension')).toHaveLength(1);
    });
});
