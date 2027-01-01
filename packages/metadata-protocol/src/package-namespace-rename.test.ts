// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30794] The rename engine alone — `planNamespaceRename`, the pure function
 * both copy doors call. The doors' own pins live beside their harnesses: the
 * duplicate's in the objectql `protocol-duplicate-package-*` battery, the
 * unmanaged import's (and the parity of the two) in
 * `package-unmanaged-install.test.ts`. What is pinned here is what no door can
 * reach: the engine does not trust its caller's judgement of the names.
 */
import { describe, expect, it } from 'vitest';
import { FormSchema } from '@objectstack/spec/ui';
import {
    METADATA_ITEM_NAME_STORAGE_LIMIT,
    OBJECT_TABLE_IDENTIFIER_LIMIT,
    planNamespaceRename,
    type NamespaceRenameItem,
} from './package-namespace-rename.js';

const items = [
    { type: 'object', name: 'crm_lead', body: { name: 'crm_lead', fields: { title: { name: 'title', type: 'text' } } } },
    { type: 'view', name: 'crm_lead.board', body: { name: 'crm_lead.board', object: 'crm_lead' } },
    { type: 'translation', name: 'crm_en', body: { name: 'crm_en', locale: 'en', objects: { crm_lead: { label: 'Lead' } } } },
];

describe('planNamespaceRename — the one rename engine (#30794)', () => {
    it('reads its storage limits off their declarations: the table identifier, and the `sys_metadata.name` column', () => {
        expect(OBJECT_TABLE_IDENTIFIER_LIMIT).toBe(63);
        expect(METADATA_ITEM_NAME_STORAGE_LIMIT).toBe(255);
    });

    it('a copy name the item grammar refuses is refused, naming the item — the engine does not trust its caller', () => {
        // No door hands the engine a namespace its declaration refuses; the engine judges the copy name anyway.
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'Acme', items, retryVerb: 'install',
        });
        expect(rename.copyName('object', 'crm_lead')).toBe('Acme_lead');
        expect(rename.copyNameRefusal('object', 'crm_lead'))
            .toContain("Object 'crm_lead' is not copied: its copy name 'Acme_lead' in namespace 'Acme' is not a legal metadata item name");
        expect(rename.copyNameRefusal('view', 'crm_lead.board')).toContain("View 'crm_lead.board' is not copied");
    });

    it('an item the copy does not rename is never refused by name, whatever its length', () => {
        const long = `ext_${'x'.repeat(70)}`;
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme',
            items: [...items, { type: 'object', name: long, body: {} }], retryVerb: 'install',
        });
        // `ext_…` lacks the source prefix, so it takes the target prefix in front — a rename, judged.
        expect(rename.copyNameRefusal('object', long)).toContain('storage identifier limit');
        // A view of an object outside the package keeps its name, so nothing is judged.
        expect(rename.copyName('view', `other_${'y'.repeat(300)}.board`)).toBe(`other_${'y'.repeat(300)}.board`);
        expect(rename.copyNameRefusal('view', `other_${'y'.repeat(300)}.board`)).toBeUndefined();
    });

    it('the remedy names the door: "then duplicate again" for the duplicate, "then install again" for the import', () => {
        const withBare = [...items, { type: 'object', name: 'lead', body: {} }];
        const duplicate = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items: withBare, retryVerb: 'duplicate',
        });
        const install = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items: withBare, retryVerb: 'install',
        });
        expect(duplicate.objectRefusal('lead')).toMatch(/then duplicate again\.$/);
        expect(install.objectRefusal('lead')).toMatch(/then install again\.$/);
        expect(install.objectRefusal('crm_lead')).toBeUndefined();
    });

    it('a view named by its object follows the object whole — a bare object\'s container included', () => {
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme',
            items: [...items, { type: 'object', name: 'ticket', body: {} }, { type: 'view', name: 'ticket', body: { object: 'ticket' } }],
            retryVerb: 'install',
        });
        // The prefix swap kept `ticket`, while the container's `object` follows the copy to `acme_ticket`.
        expect(rename.copyName('view', 'ticket')).toBe('acme_ticket');
        expect(rename.copyName('views', 'ticket')).toBe('acme_ticket');
        expect(rename.rewrite('view', 'ticket', { object: 'ticket' })).toEqual({ item: { name: 'acme_ticket', object: 'acme_ticket' } });
        // A prefixed object's container: the name the swap gave already.
        expect(rename.copyName('view', 'crm_lead')).toBe('acme_lead');
        // NEGATIVE CONTROL: a bare name that is no object of the package keeps it, and so does a non-view row.
        expect(rename.copyName('view', 'board')).toBe('board');
        expect(rename.copyName('action', 'ticket')).toBe('ticket');
    });

    it('rewrites a body: names, the reference site, a record key, and `name` set to the copy name', () => {
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items, retryVerb: 'install',
        });
        expect(rename.rewrite('view', 'crm_lead.board', items[1]!.body)).toEqual({
            item: { name: 'acme_lead.board', object: 'acme_lead' },
        });
        expect(rename.rewrite('translation', 'crm_en', items[2]!.body)).toEqual({
            item: { name: 'acme_en', locale: 'en', objects: { acme_lead: { label: 'Lead' } } },
        });
    });
});

describe('planNamespaceRename — a `form` item\'s OBJECT.KEY name follows its object (ADR-0159 D3)', () => {
    const ticketForm = {
        name: 'ticket.entry', object: 'ticket', type: 'simple', sections: [{ fields: [{ field: 'title' }] }],
    };
    const leadForm = {
        name: 'crm_lead.entry', object: 'crm_lead', type: 'simple', sections: [{ fields: [{ field: 'title' }] }],
    };
    const formItems: NamespaceRenameItem[] = [
        ...items,
        { type: 'object', name: 'ticket', body: { name: 'ticket', fields: { title: { name: 'title', type: 'text' } } } },
        { type: 'form', name: 'ticket.entry', body: ticketForm },
        { type: 'form', name: 'crm_lead.entry', body: leadForm },
        { type: 'action', name: 'open_entry', body: { name: 'open_entry', type: 'form', target: 'ticket.entry' } },
    ];
    const plan = () => planNamespaceRename({
        sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items: formItems, retryVerb: 'install',
    });

    it('a bare object\'s form takes the object\'s copy name as its prefix, and the copy parses as a `form`', () => {
        const rename = plan();
        expect(rename.copyName('form', 'ticket.entry')).toBe('acme_ticket.entry');
        expect(rename.copyName('forms', 'ticket.entry')).toBe('acme_ticket.entry');
        const out = rename.rewrite('form', 'ticket.entry', ticketForm) as { item: Record<string, unknown> };
        expect(out.item).toMatchObject({ name: 'acme_ticket.entry', object: 'acme_ticket' });
        expect(FormSchema.safeParse(out.item).success).toBe(true);
    });

    it('a form action\'s `target` naming the form follows it, as one naming a view item does', () => {
        const out = plan().rewrite('action', 'open_entry', formItems[6]!.body) as { item: Record<string, unknown> };
        expect(out.item.target).toBe('acme_ticket.entry');
    });

    it('CONTROL: a prefixed object\'s form takes the same name the prefix swap gives it', () => {
        const rename = plan();
        expect(rename.copyName('form', 'crm_lead.entry')).toBe('acme_lead.entry');
        const out = rename.rewrite('form', 'crm_lead.entry', leadForm) as { item: Record<string, unknown> };
        expect(FormSchema.safeParse(out.item).success).toBe(true);
    });

    it('CONTROL: a form of an object the copy does not rename keeps its name', () => {
        expect(plan().copyName('form', 'other_case.entry')).toBe('other_case.entry');
    });
});

describe('planNamespaceRename — a copied capability, and every grant and requirement of it (#35157)', () => {
    // The shape an AI-built app writes: the package DECLARES its capability,
    // a set GRANTS it, an action and an object REQUIRE it (ADR-0066 D1).
    const app: NamespaceRenameItem[] = [
        { type: 'object', name: 'demoasset_asset', body: {
            name: 'demoasset_asset',
            requiredPermissions: { delete: ['demoasset.manage_assets'], read: ['view_reports'] },
            fields: {},
        } },
        { type: 'capability', name: 'demoasset.manage_assets', body: { name: 'demoasset.manage_assets', label: 'Manage assets', scope: 'org' } },
        { type: 'capability', name: 'demoasset_decide_scrap', body: { name: 'demoasset_decide_scrap', label: 'Decide scrap' } },
        { type: 'capability', name: 'audit_trail', body: { name: 'audit_trail', label: 'Audit trail' } },
        { type: 'permission', name: 'demoasset_manager', body: {
            name: 'demoasset_manager',
            objects: { demoasset_asset: { allowRead: true } },
            systemPermissions: ['demoasset.manage_assets', 'demoasset_decide_scrap', 'manage_users'],
        } },
        { type: 'action', name: 'demoasset_scrap', body: {
            name: 'demoasset_scrap', objectName: 'demoasset_asset', requiredPermissions: ['demoasset_decide_scrap'],
        } },
    ];
    const plan = (targetNamespace: string, items = app) => planNamespaceRename({
        sourcePackageId: 'com.demo.asset', sourceNamespace: 'demoasset', targetNamespace, items, retryVerb: 'install',
    });

    it('a capability the package names with its prefix takes the target prefix, in either separator', () => {
        const rename = plan('trial1');
        expect(rename.copyName('capability', 'demoasset.manage_assets')).toBe('trial1.manage_assets');
        expect(rename.copyName('capabilities', 'demoasset.manage_assets')).toBe('trial1.manage_assets');
        expect(rename.copyName('capability', 'demoasset_decide_scrap')).toBe('trial1_decide_scrap');
        expect(rename.rewrite('capability', 'demoasset.manage_assets', app[1]!.body))
            .toEqual({ item: { name: 'trial1.manage_assets', label: 'Manage assets', scope: 'org' } });
    });

    it('every grant and requirement of a renamed capability follows it — and nothing else moves', () => {
        const rename = plan('trial1');
        const set = rename.rewrite('permission', 'demoasset_manager', app[4]!.body);
        // The platform capability the set also grants is not the package's, so it keeps its name.
        expect((set as { item: any }).item.systemPermissions).toEqual(['trial1.manage_assets', 'trial1_decide_scrap', 'manage_users']);
        const action = rename.rewrite('action', 'demoasset_scrap', app[5]!.body);
        expect((action as { item: any }).item.requiredPermissions).toEqual(['trial1_decide_scrap']);
        // An object's per-operation map follows too; `view_reports` (a platform name) does not move.
        const object = rename.rewrite('object', 'demoasset_asset', app[0]!.body);
        expect((object as { item: any }).item.requiredPermissions)
            .toEqual({ delete: ['trial1.manage_assets'], read: ['view_reports'] });
    });

    it('a capability declared WITHOUT the source prefix keeps its name — the save door refuses a second holder', () => {
        const rename = plan('trial1');
        expect(rename.copyName('capability', 'audit_trail')).toBe('audit_trail');
    });

    it('CONTROL: a copy that keeps the source namespace renames no capability', () => {
        const rename = plan('demoasset');
        expect(rename.copyName('capability', 'demoasset.manage_assets')).toBe('demoasset.manage_assets');
        const set = rename.rewrite('permission', 'demoasset_manager', app[4]!.body);
        expect((set as { item: any }).item.systemPermissions).toEqual(['demoasset.manage_assets', 'demoasset_decide_scrap', 'manage_users']);
    });

    it('a copy name another capability of the package declares is refused at its own name — two gates never merge', () => {
        const rename = plan('trial1', [
            ...app,
            { type: 'capability', name: 'trial1.manage_assets', body: { name: 'trial1.manage_assets' } },
        ]);
        const refused = rename.rewrite('capability', 'demoasset.manage_assets', app[1]!.body);
        expect(refused).toEqual({ refusal: expect.stringContaining("Capability 'demoasset.manage_assets' is not copied") });
        expect((refused as { refusal: string }).refusal).toMatch(/then install again\.$/);
    });

    it('a `hasCapability` predicate follows the renamed capability, as the action it pairs with does', () => {
        const rename = plan('trial1');
        const page = rename.rewrite('page', 'demoasset_asset_page', {
            name: 'demoasset_asset_page',
            visibleWhen: "current_user.hasCapability('demoasset_decide_scrap') && record.demoasset_asset != ''",
            hint: 'current_user.hasCapability("manage_users")',
        });
        expect((page as { item: any }).item.visibleWhen)
            .toBe("current_user.hasCapability('trial1_decide_scrap') && record.trial1_asset != ''");
        // A name the package does not declare keeps its name.
        expect((page as { item: any }).item.hint).toBe('current_user.hasCapability("manage_users")');
    });

    it('a capability named after a renamed object is ONE name in the copy: declaration, grant, requirement and predicate agree', () => {
        const items: NamespaceRenameItem[] = [
            { type: 'object', name: 'crm_invoice', body: { name: 'crm_invoice', fields: {} } },
            { type: 'capability', name: 'crm.crm_invoice.void', body: { name: 'crm.crm_invoice.void', label: 'Void invoices' } },
            { type: 'permission', name: 'crm_billing', body: { name: 'crm_billing', systemPermissions: ['crm.crm_invoice.void'] } },
            { type: 'action', name: 'crm_void', body: {
                name: 'crm_void', objectName: 'crm_invoice', requiredPermissions: ['crm.crm_invoice.void'],
                visible: "current_user.hasCapability('crm.crm_invoice.void')",
            } },
        ];
        const rename = planNamespaceRename({
            sourcePackageId: 'com.demo.crm', sourceNamespace: 'crm', targetNamespace: 'shop', items, retryVerb: 'install',
        });
        const declared = (rename.rewrite('capability', 'crm.crm_invoice.void', items[1]!.body) as { item: any }).item.name;
        expect(declared).toBe('shop.crm_invoice.void');
        const set = (rename.rewrite('permission', 'crm_billing', items[2]!.body) as { item: any }).item;
        expect(set.systemPermissions).toEqual([declared]);
        const action = (rename.rewrite('action', 'crm_void', items[3]!.body) as { item: any }).item;
        expect(action.requiredPermissions).toEqual([declared]);
        expect(action.visible).toBe(`current_user.hasCapability('${declared}')`);
        // CONTROL: the object reference outside the capability places still follows the object.
        expect(action.objectName).toBe('shop_invoice');
    });

    it('a token the package does NOT declare still follows a renamed object, in grant, requirement and predicate alike', () => {
        const items: NamespaceRenameItem[] = [
            { type: 'object', name: 'crm_invoice', body: { name: 'crm_invoice', fields: {} } },
            { type: 'permission', name: 'crm_billing', body: { name: 'crm_billing', systemPermissions: ['crm_invoice.void', 'manage_users'] } },
            { type: 'action', name: 'crm_void', body: {
                name: 'crm_void', objectName: 'crm_invoice', requiredPermissions: ['crm_invoice.void'],
                visible: "current_user.hasCapability('crm_invoice.void')",
            } },
        ];
        const rename = planNamespaceRename({
            sourcePackageId: 'com.demo.crm', sourceNamespace: 'crm', targetNamespace: 'shop', items,
            retryVerb: 'duplicate', sourceStaysInstalled: true,
        });
        const set = (rename.rewrite('permission', 'crm_billing', items[1]!.body) as { item: any }).item;
        expect(set.systemPermissions).toEqual(['shop_invoice.void', 'manage_users']);
        const action = (rename.rewrite('action', 'crm_void', items[2]!.body) as { item: any }).item;
        expect(action.requiredPermissions).toEqual(['shop_invoice.void']);
        expect(action.visible).toBe("current_user.hasCapability('shop_invoice.void')");
    });

    describe('when the source stays installed beside the copy (duplicatePackage)', () => {
        const duplicate = (items = app) => planNamespaceRename({
            sourcePackageId: 'com.demo.asset', sourceNamespace: 'demoasset', targetNamespace: 'trial1', items,
            retryVerb: 'duplicate', sourceStaysInstalled: true,
        });

        it('a declared capability the copy cannot rename is refused, and so is every item that names it — no shared gate', () => {
            const items: NamespaceRenameItem[] = [
                ...app,
                { type: 'permission', name: 'demoasset_auditor', body: { name: 'demoasset_auditor', systemPermissions: ['audit_trail'] } },
                { type: 'page', name: 'demoasset_audit_page', body: {
                    name: 'demoasset_audit_page', visibleWhen: "current_user.hasCapability('audit_trail')",
                } },
            ];
            const rename = duplicate(items);
            const capability = rename.rewrite('capability', 'audit_trail', { name: 'audit_trail' });
            expect((capability as { refusal: string }).refusal).toMatch(
                /^Capability 'audit_trail' is not copied: it carries no 'demoasset\.' or 'demoasset_' prefix .* share one gate\. .*then duplicate again\.$/,
            );
            const set = rename.rewrite('permission', 'demoasset_auditor', items[6]!.body);
            expect((set as { refusal: string }).refusal).toMatch(
                /^Permission set 'demoasset_auditor' is not copied: it names capability 'audit_trail', which package 'com\.demo\.asset' declares/,
            );
            const page = rename.rewrite('page', 'demoasset_audit_page', items[7]!.body);
            expect((page as { refusal: string }).refusal).toMatch(/it names capability 'audit_trail'/);
        });

        it('a capability whose copy name the package already declares refuses the items that name it too', () => {
            const rename = duplicate([
                ...app,
                { type: 'capability', name: 'trial1.manage_assets', body: { name: 'trial1.manage_assets' } },
            ]);
            const set = rename.rewrite('permission', 'demoasset_manager', app[4]!.body);
            expect((set as { refusal: string }).refusal).toMatch(
                /it names capability 'demoasset\.manage_assets'.*a capability the package already declares/,
            );
        });

        it('CONTROL: renamed capabilities and names the package does not declare copy as before', () => {
            const rename = duplicate(app.filter((item) => item.name !== 'audit_trail'));
            const set = rename.rewrite('permission', 'demoasset_manager', app[4]!.body);
            expect((set as { item: any }).item.systemPermissions).toEqual(['trial1.manage_assets', 'trial1_decide_scrap', 'manage_users']);
        });

        it('CONTROL: the unmanaged import (source not installed) keeps an unprefixed capability and the items naming it', () => {
            const items: NamespaceRenameItem[] = [
                ...app,
                { type: 'permission', name: 'demoasset_auditor', body: { name: 'demoasset_auditor', systemPermissions: ['audit_trail'] } },
            ];
            const rename = plan('trial1', items);
            expect(rename.rewrite('capability', 'audit_trail', { name: 'audit_trail' })).toEqual({ item: { name: 'audit_trail' } });
            expect((rename.rewrite('permission', 'demoasset_auditor', items[6]!.body) as { item: any }).item.systemPermissions)
                .toEqual(['audit_trail']);
        });
    });
});


describe('planNamespaceRename — a position\'s name has one definition (ADR-0150 D7)', () => {
    const items: NamespaceRenameItem[] = [
        { type: 'position', name: 'crm_lead', body: { name: 'crm_lead', label: 'Lead' } },
        { type: 'position', name: 'field_lead', body: { name: 'field_lead', label: 'Field lead' } },
    ];
    const plan = (over: Partial<Parameters<typeof planNamespaceRename>[0]> = {}) => planNamespaceRename({
        sourcePackageId: 'com.demo.crm', sourceNamespace: 'crm', targetNamespace: 'shop', items,
        retryVerb: 'duplicate', sourceStaysInstalled: true, ...over,
    });

    it('beside its installed source, a prefixed position is copied under the target\'s prefix', () => {
        expect(plan().rewrite('position', 'crm_lead', items[0]!.body)).toEqual({ item: { name: 'shop_lead', label: 'Lead' } });
    });

    it('a position the copy cannot rename is refused at its own name, with the rename that clears it', () => {
        for (const type of ['position', 'positions']) {
            const refused = plan().rewrite(type, 'field_lead', items[1]!.body) as { refusal: string };
            expect(refused.refusal).toContain("Position 'field_lead' is not copied");
            expect(refused.refusal).toContain("'com.demo.crm'");
            expect(refused.refusal).toMatch(/then duplicate again\.$/);
        }
    });

    it('a copy that keeps the source\'s namespace, or a source with none, renames no position, so each is refused', () => {
        expect(plan({ targetNamespace: 'crm' }).rewrite('position', 'crm_lead', items[0]!.body)).toHaveProperty('refusal');
        expect(plan({ sourceNamespace: undefined }).rewrite('position', 'crm_lead', items[0]!.body)).toHaveProperty('refusal');
    });

    it('CONTROL: the unmanaged import (source not installed) keeps an unprefixed position', () => {
        expect(plan({ sourceStaysInstalled: undefined, retryVerb: 'install' }).rewrite('position', 'field_lead', items[1]!.body))
            .toEqual({ item: { name: 'field_lead', label: 'Field lead' } });
    });
});

describe('planNamespaceRename — a flow name follows the flow, at every site that calls it (#38595)', () => {
    const subflow = (name: string, calls: string) => ({
        name, label: name, type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'call', type: 'subflow', label: 'Call', config: { flowName: calls } },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'call' }],
    });
    const flowItems: NamespaceRenameItem[] = [
        ...items,
        { type: 'flow', name: 'crm_parent', body: subflow('crm_parent', 'crm_child') },
        { type: 'flow', name: 'crm_child', body: { name: 'crm_child', label: 'Child', type: 'autolaunched', nodes: [], edges: [] } },
        // The prefix swap keeps a flow without the source prefix, so nothing names it anew.
        { type: 'flow', name: 'bare_child', body: { name: 'bare_child', label: 'Bare', type: 'autolaunched', nodes: [], edges: [] } },
    ];
    const plan = (targetNamespace = 'crm2', list = flowItems) => planNamespaceRename({
        sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace, items: list, retryVerb: 'install',
    });
    const itemOf = (out: unknown) => (out as { item: any }).item;

    it('a subflow step\'s `config.flowName` naming a package flow takes that flow\'s copy name', () => {
        const rename = plan();
        expect(rename.copyName('flow', 'crm_child')).toBe('crm2_child');
        const parent = itemOf(rename.rewrite('flow', 'crm_parent', flowItems[3]!.body));
        expect(parent.name).toBe('crm2_parent');
        expect(parent.nodes[1].config.flowName).toBe('crm2_child');
        // The edge's `target` is a node id, not a flow: it is never a flow site.
        expect(parent.edges[0]).toEqual({ id: 'e1', source: 'start', target: 'call' });
    });

    it('CONTROL: a flow the package does not hold keeps its name, and so does one the prefix swap keeps', () => {
        const rename = plan();
        expect(itemOf(rename.rewrite('flow', 'crm_parent', subflow('crm_parent', 'other_flow'))).nodes[1].config.flowName)
            .toBe('other_flow');
        expect(itemOf(rename.rewrite('flow', 'crm_parent', subflow('crm_parent', 'bare_child'))).nodes[1].config.flowName)
            .toBe('bare_child');
        // Never a substring: a name that merely contains a renamed flow's is another name.
        expect(itemOf(rename.rewrite('flow', 'crm_parent', subflow('crm_parent', 'crm_child_v2'))).nodes[1].config.flowName)
            .toBe('crm_child_v2');
    });

    it('a flow action\'s `target` follows the flow; a `target` beside any other executor does not (CONTROL)', () => {
        const rename = plan();
        const flowAction = itemOf(rename.rewrite('action', 'crm_run_child', {
            name: 'crm_run_child', objectName: 'crm_lead', type: 'flow', target: 'crm_child',
        }));
        expect(flowAction).toMatchObject({ name: 'crm2_run_child', objectName: 'crm2_lead', type: 'flow', target: 'crm2_child' });
        for (const type of ['modal', 'script', 'api']) {
            const other = itemOf(rename.rewrite('action', 'crm_open_child', {
                name: 'crm_open_child', objectName: 'crm_lead', type, target: 'crm_child',
            }));
            expect(other.target).toBe('crm_child');
        }
    });

    it('the same `target` rule holds wherever an action sits: an object\'s actions, an API endpoint, a page action block', () => {
        const rename = plan();
        const object = itemOf(rename.rewrite('object', 'crm_lead', {
            name: 'crm_lead', fields: {}, actions: [{ name: 'run', type: 'flow', target: 'crm_child' }, { name: 'open', type: 'modal', target: 'crm_child' }],
        }));
        expect(object.actions.map((a: any) => a.target)).toEqual(['crm2_child', 'crm_child']);
        const api = itemOf(rename.rewrite('api', 'crm_run', { name: 'crm_run', path: '/api/v1/apps/crm/run', method: 'POST', type: 'flow', target: 'crm_child' }));
        expect(api.target).toBe('crm2_child');
        // On a page block `type` is the component, so the executor is `actionType`.
        const page = itemOf(rename.rewrite('page', 'crm_home', {
            name: 'crm_home',
            regions: [{ components: [
                { type: 'action:button', properties: { label: 'Run', actionType: 'flow', target: 'crm_child' } },
                { type: 'action:button', properties: { label: 'Go', actionType: 'url', target: '/crm_child' } },
            ] }],
        }));
        expect(page.regions[0].components.map((c: any) => c.properties.target)).toEqual(['crm2_child', '/crm_child']);
    });

    it('a translation\'s `flows` keys follow the flows — the index\'s second flow site', () => {
        const rename = plan();
        const bundle = itemOf(rename.rewrite('translation', 'crm_en', {
            name: 'crm_en', locale: 'en', flows: { crm_child: { label: 'Child' }, other_flow: { label: 'Other' } },
        }));
        expect(bundle.flows).toEqual({ crm2_child: { label: 'Child' }, other_flow: { label: 'Other' } });
    });

    it('a renamed flow name meeting one the item already holds there is refused, never merged — as for an object', () => {
        const out = plan().rewrite('translation', 'crm_en', {
            name: 'crm_en', locale: 'en', flows: { crm_child: { label: 'Child' }, crm2_child: { label: 'Copy' } },
        });
        expect((out as { refusal: string }).refusal).toMatch(
            /^Translation 'crm_en' is not copied: its `flows` key 'crm_child' follows the copied flow to 'crm2_child', a key it already holds there/,
        );
    });

    it('CONTROL: a copy that keeps the source namespace renames no flow and rewrites no call', () => {
        const rename = plan('crm');
        expect(rename.copyName('flow', 'crm_child')).toBe('crm_child');
        expect(itemOf(rename.rewrite('flow', 'crm_parent', flowItems[3]!.body)).nodes[1].config.flowName).toBe('crm_child');
    });
});

describe('a connector the package holds is followed where a body names one, and nowhere else (#45409)', () => {
    const step = (connectorId: string, input: Record<string, unknown> = {}) => ({
        id: 'call', type: 'connector_action', label: 'Call', connectorConfig: { connectorId, actionId: 'request', input },
    });
    const rename = planNamespaceRename({
        sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'crm2', retryVerb: 'duplicate',
        items: [
            // The stored spelling of a type may be the plural.
            { type: 'connectors', name: 'crm_api', body: { name: 'crm_api' } },
            { type: 'connector', name: 'billing_api', body: { name: 'billing_api' } },
            { type: 'mapping', name: 'crm_orders', body: {} },
        ],
    });
    const rewritten = (type: string, name: string, body: unknown): any => {
        const out = rename.rewrite(type, name, body);
        if ('refusal' in out) throw new Error(out.refusal);
        return out.item;
    };

    it('a mapping\'s `connectorSource.connector`; the fixed input a pull sends is data', () => {
        const source = { connector: 'crm_api', action: 'request', input: { connector: 'crm_api', external: { connector: 'crm_api' } } };
        expect(rewritten('mapping', 'crm_orders', { name: 'crm_orders', connectorSource: source }).connectorSource)
            .toEqual({ ...source, connector: 'crm2_api' });
    });

    it('a datasource\'s `external.connector`; a driver\'s own `config.connector` is not one', () => {
        expect(rewritten('datasource', 'crm_erp', { name: 'crm_erp', config: { connector: 'crm_api' }, external: { connector: 'crm_api' } }))
            .toMatchObject({ config: { connector: 'crm_api' }, external: { connector: 'crm2_api' } });
    });

    it('a flow step\'s `connectorConfig.connectorId`, in a nested region too; a `connectorId` in what a step sends or writes is data', () => {
        const flow = rewritten('flow', 'crm_sync', {
            name: 'crm_sync',
            nodes: [
                step('crm_api', { connectorId: 'crm_api' }),
                { id: 'loop', type: 'loop', config: { body: { nodes: [step('crm_api')] } } },
                { id: 'write', type: 'create_record', config: { fields: { connectorId: 'crm_api', connector: 'crm_api' } } },
            ],
        });
        expect(flow.nodes[0].connectorConfig).toEqual({ connectorId: 'crm2_api', actionId: 'request', input: { connectorId: 'crm_api' } });
        expect(flow.nodes[1].config.body.nodes[0].connectorConfig.connectorId).toBe('crm2_api');
        expect(flow.nodes[2].config.fields).toEqual({ connectorId: 'crm_api', connector: 'crm_api' });
    });

    it('a connector the package does not hold, or one the copy does not rename, keeps its name', () => {
        for (const kept of ['crm_shared_api', 'slack', 'billing_api']) {
            expect(rewritten('mapping', 'crm_orders', { name: 'crm_orders', connectorSource: { connector: kept } }).connectorSource.connector).toBe(kept);
            expect(rewritten('datasource', 'crm_erp', { name: 'crm_erp', external: { connector: kept } }).external.connector).toBe(kept);
            expect(rewritten('flow', 'crm_sync', { name: 'crm_sync', nodes: [step(kept)] }).nodes[0].connectorConfig.connectorId).toBe(kept);
        }
    });
});

describe('rewriteSeed — a seed is data; only `object` and `dependsOn` follow the copy (#39358)', () => {
    const seedItems: NamespaceRenameItem[] = [
        { type: 'object', name: 'crm_account', body: { name: 'crm_account', fields: { title: { type: 'text' } } } },
        { type: 'object', name: 'crm_lead', body: { name: 'crm_lead', fields: { crm_account: { type: 'lookup', reference: 'crm_account' } } } },
        // A bare legacy object, renamed with the target prefix in front.
        { type: 'object', name: 'band', body: { name: 'band' } },
        // An unprefixed object spelled like a COPY name: `crm_x`'s copy is `acme_x`.
        { type: 'object', name: 'crm_x', body: { name: 'crm_x' } },
        { type: 'object', name: 'acme_x', body: { name: 'acme_x' } },
    ];
    const rename = planNamespaceRename({
        sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items: seedItems, retryVerb: 'duplicate',
    });

    it('maps `object` and every `dependsOn` entry whole, leaves the records, `externalId` and other names as written, and stamps no `name`', () => {
        const seed = {
            object: 'crm_lead', externalId: 'title', dependsOn: ['crm_account', 'band', 'sys_user'],
            records: [{ title: 'crm_lead', object: 'crm_account', band: 'band' }],
        };
        expect(rename.rewriteSeed(seed)).toEqual({
            object: 'acme_lead', externalId: 'title', dependsOn: ['acme_account', 'acme_band', 'sys_user'],
            records: [{ title: 'crm_lead', object: 'crm_account', band: 'band' }],
        });
        // The input is not mutated.
        expect(seed.dependsOn).toEqual(['crm_account', 'band', 'sys_user']);
    });

    it('`objectNamed`: an `object` the caller already named is not mapped a second time', () => {
        expect(rename.objectRenames.get('acme_x')).toBe('acme_acme_x');
        expect(rename.rewriteSeed({ object: 'acme_x', records: [], dependsOn: ['crm_x'] }, { objectNamed: true }))
            .toEqual({ object: 'acme_x', records: [], dependsOn: ['acme_x'] });
    });
});
