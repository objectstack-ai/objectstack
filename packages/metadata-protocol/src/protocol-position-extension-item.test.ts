// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41796, ADR-0168 D3.2] The item doors' judge for a `position_extension`
 * body (save, draft promotion, restore), its shape gate, and the stored-row
 * registration the catalog reads (D4.7: a row the schema refuses is still
 * registered, as the pair's unreadable difference).
 *
 * The registry is a stand-in: positions listed with the package that declared
 * them, permission sets read by name (the judge's by-name reading when the
 * package-scoped reads are absent), and a scoped variant for the holder count.
 */

import { describe, it, expect } from 'vitest';
import {
    POSITION_EXTENSION_ITEM_SCHEMA,
    positionExtensionItemRefusal,
    registerStoredPositionExtension,
    resyncStoredPositionExtensions,
    type PositionExtensionRegistry,
} from './protocol-position-extension-item.js';

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;

function standIn(extra: Partial<PositionExtensionRegistry> = {}) {
    const items = new Map<string, Array<Record<string, unknown>>>();
    items.set('position', [
        { name: 'crm_sales_rep', permissionSets: ['crm_sales_user', 'crm_quote_user'], _packageId: CRM },
        { name: 'env_position', permissionSets: [] },
        { name: 'platform_position', permissionSets: [], _packageId: 'com.objectstack.platform' },
    ]);
    items.set('permission', [{ name: 'crm_sales_user' }, { name: 'crm_quote_user' }, { name: 'showcase_contributor' }]);
    const registry: PositionExtensionRegistry = {
        listItems: (type) => items.get(type) ?? [],
        getItem: (type, name) => (items.get(type) ?? []).find((i) => i.name === name),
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
        getPackage: (id) => (id === 'com.objectstack.platform' ? { manifest: { namespace: 'sys' } } : { manifest: { namespace: 'crm' } }),
        ...extra,
    };
    return { registry, items };
}

const judge = (item: unknown, opts: { name?: string; binding?: string | null; registry?: PositionExtensionRegistry } = {}) =>
    positionExtensionItemRefusal('position_extension', {
        item,
        name: opts.name ?? 'crm_sales_rep',
        binding: opts.binding === undefined ? PAIR : opts.binding,
        registry: 'registry' in opts ? opts.registry : standIn().registry,
    }) as (Error & { code?: string; status?: number; issues?: Array<{ path: string }> }) | undefined;

describe('positionExtensionItemRefusal — the item doors\' judge', () => {
    it('admits an addition of a held set and a removal of an app set, written by the pair', () => {
        expect(judge({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor' }], removeSets: ['crm_quote_user'] })).toBeUndefined();
    });

    it('is silent for any other type', () => {
        expect(positionExtensionItemRefusal('position', { item: {}, name: 'x', binding: CRM, registry: undefined })).toBeUndefined();
    });

    it.each([
        ['no package', null],
        ['the app itself', CRM],
        ['another package', 'com.example.other'],
    ])('refuses a write bound to %s (rule 1: only the pair writes it)', (_label, binding) => {
        expect(judge({ extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, { binding })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('refuses a row filed under another name than its `extend` (rule 2)', () => {
        const err = judge({ extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, { name: 'crm_manager' });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err!.issues!.map((i) => i.path)).toEqual(['extend']);
    });

    it.each(['everyone', 'guest', 'org_admin'])('refuses a row targeting the built-in position `%s` (rule 3)', (anchor) => {
        expect(judge({ extend: anchor, addSets: [{ name: 'showcase_contributor' }] }, { name: anchor }))
            .toMatchObject({ code: 'VALIDATION_ERROR', status: 400, issues: [expect.objectContaining({ path: 'extend' })] });
    });

    it('refuses a target the app does not declare, one the environment owns, and one another app declares (rule 3)', () => {
        expect(judge({ extend: 'nope', removeSets: ['crm_quote_user'] }, { name: 'nope' })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(judge({ extend: 'env_position', addSets: [{ name: 'showcase_contributor' }] }, { name: 'env_position' })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(judge({ extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, { binding: 'com.example.other.custom' }))
            .toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('refuses a target the platform ships (ADR-0168 D5 row 2)', () => {
        expect(judge({ extend: 'platform_position', addSets: [{ name: 'showcase_contributor' }] },
            { name: 'platform_position', binding: 'com.objectstack.platform.custom' })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('refuses an added set the app already declares, one also removed, one listed twice, one nobody holds (rule 4)', () => {
        const err = judge({
            extend: 'crm_sales_rep',
            addSets: [
                { name: 'crm_sales_user', package: 'com.example.namesake' },
                { name: 'showcase_contributor' },
                { name: 'showcase_contributor', package: 'com.example.showcase' },
                { name: 'ghost_set' },
            ],
            removeSets: ['crm_quote_user'],
        });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err!.issues!.map((i) => i.path)).toEqual(['addSets.0.name', 'addSets.2.name', 'addSets.3.name']);
    });

    it('refuses an added agent ceiling set: a position never gives one to a person (ADR-0090 D10)', () => {
        const err = judge({ extend: 'crm_sales_rep', addSets: [{ name: 'mcp_agent_data_read' }] });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err!.issues!.map((i) => i.path)).toEqual(['addSets.0.name']);
    });

    it('refuses a removed set the app\'s position does not declare (rule 5)', () => {
        const err = judge({ extend: 'crm_sales_rep', removeSets: ['showcase_contributor'] });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err!.issues!.map((i) => i.path)).toEqual(['removeSets.0']);
    });

    it('refuses an adjustment of nothing, pointing to Setup\'s restore, never a generic delete (rule 6)', () => {
        const err = judge({ extend: 'crm_sales_rep', addSets: [], removeSets: [] });
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        // [ADR-0168 D3.2] The generic delete is a door only Setup passes.
        expect(err!.message).toContain('Setup → Positions');
        expect(err!.message).not.toContain('DELETE /api/v1/meta');
    });

    it('counts holders through the package-scoped reads: two holders of an unpackaged name are ambiguous, a named package resolves one', () => {
        const scoped = standIn({
            packageScopedHoldersOf: () => ['com.example.showcase', 'com.example.other'],
            getPackageScopedItem: (_t: string, name: string, pkg: string) => (pkg === 'com.example.showcase' ? { name } : undefined),
            getEnvironmentScopedItem: () => undefined,
        } as Partial<PositionExtensionRegistry>).registry;
        const ambiguous = judge({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor' }] }, { registry: scoped });
        expect(ambiguous!.issues!.map((i) => i.path)).toEqual(['addSets.0.name']);
        expect(judge({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }, { registry: scoped }))
            .toBeUndefined();
    });
});

describe('POSITION_EXTENSION_ITEM_SCHEMA — the doors\' shape gate', () => {
    it('reads a served registry item back: the envelope and the `name` stamp equal to `extend` are peeled', () => {
        const served = { extend: 'crm_sales_rep', removeSets: ['crm_quote_user'], name: 'crm_sales_rep', _packageId: PAIR };
        expect(POSITION_EXTENSION_ITEM_SCHEMA.safeParse(served).success).toBe(true);
    });

    it('keeps a `name` that is not the stamp, which the strict schema refuses', () => {
        expect(POSITION_EXTENSION_ITEM_SCHEMA.safeParse({ extend: 'crm_sales_rep', removeSets: ['crm_quote_user'], name: 'other' }).success)
            .toBe(false);
    });
});

describe('registerStoredPositionExtension — the stored row as the catalog reads it', () => {
    it('registers the row under its position, stamped with the pair, replacing the pair\'s prior registration only', () => {
        const { registry, items } = standIn();
        registry.registerItem!('position_extension', { name: 'crm_sales_rep', extend: 'crm_sales_rep', removeSets: ['x_set'] }, 'name', 'com.example.stranger');
        expect(registerStoredPositionExtension(registry, { extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, PAIR)).toBe(true);
        expect(registerStoredPositionExtension(registry, { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor' }] }, PAIR)).toBe(true);
        const held = items.get('position_extension')!;
        expect(held.map((i) => i._packageId).sort()).toEqual([PAIR, 'com.example.stranger'].sort());
        expect(held.find((i) => i._packageId === PAIR)).toMatchObject({ addSets: [{ name: 'showcase_contributor' }], _storedRow: true });
    });

    it('registers a body that is not an object as the pair\'s unreadable row (D4.7), never as no row', () => {
        const { registry, items } = standIn();
        expect(registerStoredPositionExtension(registry, 'garbled', PAIR, 'crm_sales_rep')).toBe(true);
        expect(items.get('position_extension')).toEqual([
            { name: 'crm_sales_rep', _unreadableBody: true, _storedRow: true, _packageId: PAIR },
        ]);
    });

    it('registers nothing for a row bound to no package, and refuses a body that names no position', () => {
        const { registry, items } = standIn();
        expect(registerStoredPositionExtension(registry, { extend: 'crm_sales_rep' }, null)).toBe(false);
        expect(items.get('position_extension')).toBeUndefined();
        expect(() => registerStoredPositionExtension(registry, { removeSets: [] }, PAIR)).toThrow(expect.objectContaining({ code: 'INVALID_METADATA', status: 422 }));
    });

    it('after a delete, withdraws the stored registrations of the name and re-registers the rows still stored; a code entry stays', async () => {
        const { registry, items } = standIn();
        registry.registerItem!('position_extension', { name: 'crm_sales_rep', extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, 'name', 'com.example.code.custom');
        registerStoredPositionExtension(registry, { extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, PAIR);
        await resyncStoredPositionExtensions(registry, 'crm_sales_rep', { activeRows: async () => [], bodyOf: () => undefined });
        expect(items.get('position_extension')!.map((i) => i._packageId)).toEqual(['com.example.code.custom']);
    });

    it('a failed read withdraws nothing: an outage is not an absence', async () => {
        const { registry, items } = standIn();
        registerStoredPositionExtension(registry, { extend: 'crm_sales_rep', removeSets: ['crm_quote_user'] }, PAIR);
        await expect(resyncStoredPositionExtensions(registry, 'crm_sales_rep', {
            activeRows: async () => { throw new Error('store down'); },
            bodyOf: () => undefined,
        })).rejects.toThrow('store down');
        expect(items.get('position_extension')).toHaveLength(1);
    });
});
