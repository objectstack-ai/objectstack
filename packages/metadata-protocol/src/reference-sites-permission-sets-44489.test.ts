// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44489] A property that names permission sets as `permissionSet(s)` is a
 * reference to them, and every reader of the reference index sees it.
 *
 * `position.permissionSets`, a delegate's `assignablePermissionSets` and a
 * book's `audience.permissionSet` hold names of `permission` items, but the
 * naming rule reads only spellings of the type's own name, so none was a site:
 * a duplicated package's positions kept naming the source's sets, and a set's
 * "Used by" answer missed every position that hands it out. Each declares its
 * target now (`.meta({ xReference: 'permission' })`), for its own type alone.
 *
 * The third reader, the move of loose items into a package, answers as before:
 * pinned in `protocol-package-move-in.test.ts`.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { PositionSchema } from '@objectstack/spec/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { BookSchema } from '@objectstack/spec/system';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { REFERENCE_SITES } from './reference-sites.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { planNamespaceRename, type NamespaceRenameItem } from './package-namespace-rename.js';

const POSITION = { name: 'crm_lead', label: 'Lead', permissionSets: ['crm_sales', 'member_default', 'hr_viewer', 'plain_set'] };
const DELEGATE = {
    name: 'crm_delegate', label: 'Delegate', objects: {},
    adminScope: { businessUnit: 'emea', assignablePermissionSets: ['crm_sales', 'member_default', 'hr_viewer', 'plain_set'] },
};
const BOOK = { name: 'crm_manual', label: 'Manual', audience: { permissionSet: 'crm_sales' }, groups: [] };

/** The package's own items; `plain_set` lacks the package's prefix, so no copy renames it. */
const ITEMS: NamespaceRenameItem[] = [
    { type: 'permission', name: 'crm_sales', body: {} },
    { type: 'permission', name: 'plain_set', body: {} },
    { type: 'permission', name: 'crm_delegate', body: DELEGATE },
    { type: 'position', name: 'crm_lead', body: POSITION },
    { type: 'position', name: 'desk_lead', body: { ...POSITION, name: 'desk_lead' } },
    { type: 'permission', name: 'desk_delegate', body: { ...DELEGATE, name: 'desk_delegate' } },
    { type: 'book', name: 'crm_manual', body: BOOK },
    { type: 'book', name: 'desk_manual', body: { ...BOOK, name: 'desk_manual' } },
];
const planFor = (door: 'duplicate' | 'install') => planNamespaceRename({
    sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'crm2',
    items: ITEMS, retryVerb: door, ...(door === 'duplicate' ? { sourceStaysInstalled: true } : {}),
});
const DOORS = ['duplicate', 'install'] as const;
/** The renamed set follows the copy; a platform set, another package's and one the copy keeps stay. */
const COPIED_SETS = ['crm2_sales', 'member_default', 'hr_viewer', 'plain_set'];

describe('[#44489] the derived index files the declared properties under `permission`', () => {
    it('the fixtures are items their schemas accept', () => {
        for (const [schema, item] of [[PositionSchema, POSITION], [PermissionSetSchema, DELEGATE], [BookSchema, BOOK]] as const) {
            expect(schema.safeParse(item).error).toBeUndefined();
        }
    });

    it('THE PIN: these are the sites a producer declares, and no other', () => {
        const declared = [...REFERENCE_SITES.byTarget].flatMap(([target, sites]) =>
            sites.filter((s) => s.declared).map((s) => `${s.fromType}.${s.property} -> ${target}`));
        expect(declared.sort()).toEqual([
            'book.pages -> doc',
            'book.permissionSet -> permission',
            'permission.assignablePermissionSets -> permission',
            'position.permissionSets -> permission',
        ]);
    });
});

describe('[#44489] a permission set\'s "Used by" answer', () => {
    const items: Record<string, unknown[]> = {
        position: [POSITION],
        permission: [DELEGATE],
        book: [BOOK],
        // The same property names on types that declare nothing.
        flow: [{ name: 'crm_onboard', nodes: [{ id: 'n', type: 'create_record', config: { fields: { permissionSet: 'crm_sales' } } }] }],
        page: [{ name: 'crm_home', regions: [{ components: [{ type: 'app:badge', properties: { permissionSet: 'crm_sales' } }] }] }],
    };
    const engine: any = {
        async find() { return []; },
        async findOne(object: string, query?: EngineFindOneQueryInput) { assertEngineFindOnePredicate(object, query); return null; },
        async count() { return 0; },
        registry: {
            listItems: (type: string) => items[type] ?? [],
            getItem: () => undefined, getObject: () => undefined, isPackageDisabled: () => false, getPackage: () => undefined,
            registerItem: () => {}, registerObject: () => {}, applyNavContributions: (app: unknown) => app,
        },
    };

    it('lists the position, the delegate and the book that name it, and nothing else', async () => {
        const result = await new ObjectStackProtocolImplementation(engine as never).findReferencesToMeta({ type: 'permission', name: 'crm_sales' });
        expect(result.references.map((r) => `${r.type}:${r.name}:${r.path}`).sort()).toEqual([
            'book:crm_manual:audience.permissionSet',
            'permission:crm_delegate:adminScope.assignablePermissionSets[]',
            'position:crm_lead:permissionSets[]',
        ]);
    });
});

describe('[#44489] a namespace copy renames the sets its items name', () => {
    it.each(DOORS)('%s: a renamed position names the copied set; every set the copy does not rename keeps its name', (door) => {
        expect(planFor(door).rewrite('position', 'crm_lead', POSITION)).toEqual({
            item: { name: 'crm2_lead', label: 'Lead', permissionSets: COPIED_SETS },
        });
    });

    it.each(DOORS)('%s: a delegate\'s allowlist and a book\'s audience follow the copied set', (door) => {
        expect(planFor(door).rewrite('permission', 'crm_delegate', DELEGATE)).toEqual({
            item: { ...DELEGATE, name: 'crm2_delegate', adminScope: { businessUnit: 'emea', assignablePermissionSets: COPIED_SETS } },
        });
        expect(planFor(door).rewrite('book', 'crm_manual', BOOK)).toEqual({
            item: { ...BOOK, name: 'crm2_manual', audience: { permissionSet: 'crm2_sales' } },
        });
    });

    it.each([
        ['permission', { ...DELEGATE, name: 'desk_delegate' }, { adminScope: { businessUnit: 'emea', assignablePermissionSets: COPIED_SETS } }],
        ['book', { ...BOOK, name: 'desk_manual' }, { audience: { permissionSet: 'crm2_sales' } }],
    ])('a duplicate leaves a %s whose name it keeps as it was; the import rewrites the sets it names', (type, kept, rewritten) => {
        expect(planFor('duplicate').rewrite(type, kept.name, kept)).toEqual({ item: kept });
        expect(planFor('install').rewrite(type, kept.name, kept)).toEqual({ item: { ...kept, ...rewritten } });
    });

    it('a position whose name the copy keeps: the import rewrites its sets, and a duplicate does not copy it', () => {
        const kept = { ...POSITION, name: 'desk_lead' };
        expect(planFor('install').rewrite('position', 'desk_lead', kept)).toEqual({ item: { ...kept, permissionSets: COPIED_SETS } });
        // ADR-0150 D7: the copy would be a second definition of the name.
        expect((planFor('duplicate').rewrite('position', 'desk_lead', kept) as { refusal?: string }).refusal).toContain("Position 'desk_lead' is not copied");
    });

    it('a book whose name a duplicate keeps still names the copied docs', () => {
        const items = [...ITEMS, { type: 'doc', name: 'crm_intro', body: {} }];
        const plan = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'crm2',
            items, retryVerb: 'duplicate', sourceStaysInstalled: true,
        });
        const kept = { ...BOOK, name: 'desk_manual', groups: [{ key: 'start', label: 'Start', pages: ['crm_intro'] }] };
        expect(plan.rewrite('book', 'desk_manual', kept)).toEqual({ item: { ...kept, groups: [{ key: 'start', label: 'Start', pages: ['crm2_intro'] }] } });
    });

    it.each(DOORS)('%s: a renamed set that meets a set the position already names is refused, never merged', (door) => {
        const outcome = planFor(door).rewrite('position', 'crm_lead', { ...POSITION, permissionSets: ['crm_sales', 'crm2_sales'] });
        expect((outcome as { refusal?: string }).refusal).toContain("`permissionSets` entry 'crm_sales' follows the copied permission to 'crm2_sales'");
    });

    it.each(DOORS)('%s: the same property name on a type that declares nothing keeps its value', (door) => {
        const flow = {
            name: 'crm_onboard',
            nodes: [{ id: 'n', type: 'create_record', config: { fields: { permissionSet: 'crm_sales', permissionSets: ['crm_sales'] } } }],
        };
        const page = { name: 'crm_home', regions: [{ components: [{ type: 'app:badge', properties: { permissionSet: 'crm_sales' } }] }] };
        expect(planFor(door).rewrite('flow', 'crm_onboard', flow)).toEqual({ item: { ...flow, name: 'crm2_onboard' } });
        expect(planFor(door).rewrite('page', 'crm_home', page)).toEqual({ item: { ...page, name: 'crm2_home' } });
    });
});
