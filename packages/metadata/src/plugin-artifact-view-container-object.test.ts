// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #13912 — the artifact/HMR registrar never read a view container's OWN
 * top-level `object` field.
 *
 * ---------------------------------------------------------------------------
 * The defect, and why it survived #13407 and #13913
 * ---------------------------------------------------------------------------
 * `MetadataPlugin._parseAndRegisterArtifact` derives "which object does this
 * container bind to" at two sites, and both walked exactly two levels —
 * `list.data.object` then `form.data.object` — never consulting
 * `ViewSchema.object`, the field whose own `.describe()` names its readers:
 * "how a stack-level `views: [...]` entry says which object its views belong
 * to; read by `getViewsByObject()` / `GET /meta/view?object=`".
 *
 * #13407 repaired the RUNTIME door (`packages/metadata-protocol`, the
 * `PUT /meta/view` path) and #13913 repaired the READ backstop
 * (`MetadataManager.getViewsByObject`, which expands a container it finds in
 * its own store). Neither reaches this registrar, and the reason the backstop
 * does not cover it is structural rather than incidental: on the failing shape
 * the first site's `if (!viewObject) continue` dropped the container BEFORE any
 * registration, so `list('view')` never returned it and `getViewsByObject()`
 * had nothing to expand. The gap therefore survived both fixes exactly as the
 * card reports.
 *
 * ---------------------------------------------------------------------------
 * What is driven, and why it is the real door
 * ---------------------------------------------------------------------------
 * Every case goes through `_parseAndRegisterArtifact` — the same entry the boot
 * artifact load and the HMR reload share — with a bare `ObjectStackDefinition`,
 * so each fixture also passes the door's STRICT parse. That is load-bearing
 * here: `ObjectListViewSchema.data` requires `object` when `data` is present at
 * all, so the reachable failing shape is a container that declares the binding
 * once at the top and omits `data` from its view arms (measured — a `list` with
 * `data: { provider: 'object' }` and no `object` is refused by the door before
 * this code is reached, and a pin written on that shape would be testing the
 * schema, not this registrar).
 *
 * ---------------------------------------------------------------------------
 * Controls
 * ---------------------------------------------------------------------------
 * The two `CONTROL:` cases are green in BOTH directions, measured under the
 * ablation recorded in the PR body: this change must not move what the door
 * already registered, so a control going red would be reporting a regression
 * rather than this fix. Neither may therefore depend on the top-level `object`
 * being read.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid during collection, not inside a clocked case: `plugin.ts` `import()`s it in a function body (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata-fs';
import { MetadataPlugin } from './plugin.js';

const logger = vi.hoisted(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
}));

vi.mock('@objectstack/core', async (orig) => ({
    ...((await orig()) as object),
    createLogger: () => logger,
}));

const MANIFEST = { id: 'com.example.crm', name: 'CRM', version: '1.0.0', type: 'app' };

/**
 * The card's shape: the binding lives ONLY in the container's own top-level
 * `object`. No view arm carries `data` at all — which is both the natural way
 * to author a container whose object is declared once at the top, and the only
 * arrangement the door's strict parse admits with no `data.object` anywhere.
 */
const objectOnlyContainer = {
    object: 'crm_lead',
    list: { label: 'All Leads', type: 'grid', columns: [{ field: 'name' }, { field: 'company' }] },
    listViews: { hot: { label: 'Hot Leads', type: 'grid', columns: [{ field: 'name' }] } },
};

/** What `objectOnlyContainer` expands to, sorted — the whole expected answer. */
const EXPANDED = ['crm_lead.default', 'crm_lead.hot'];

/** The pre-existing shape: the binding lives only in `list.data.object`. */
const listDataObjectContainer = {
    list: {
        label: 'All Accounts',
        type: 'grid',
        columns: [{ field: 'name' }],
        data: { provider: 'object', object: 'crm_account' },
    },
};

function fakeCtx() {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        registerService: vi.fn(),
        getService: vi.fn(() => undefined),
        trigger: vi.fn(),
    } as any;
}

function newPlugin(): any {
    return new MetadataPlugin({ watch: false, config: { bootstrap: 'lazy' } });
}

/** Load `views` through the real artifact door; returns the plugin. */
async function loadViews(views: unknown[]): Promise<{ plugin: any; total: number }> {
    const plugin = newPlugin();
    // Fresh deep copy per load — the door mutates items in place (`applyProtection`).
    const definition = JSON.parse(JSON.stringify({ manifest: MANIFEST, views }));
    const total = await plugin._parseAndRegisterArtifact(fakeCtx(), definition, 'fixture-13912');
    return { plugin, total };
}

const names = (items: unknown[]): string[] =>
    (items as { name: string }[]).map((i) => i.name).sort();

describe('#13912 artifact door — a container binds by its own top-level `object`', () => {
    it('the fixture carries the card shape (premise guard)', () => {
        // If a later edit gives any view arm a `data.object`, the cases below
        // stop testing this defect and start passing through the old chain.
        const raw = JSON.stringify(objectOnlyContainer);
        expect(raw).toContain('"object":"crm_lead"');
        expect(raw).not.toContain('"data"');
        expect(objectOnlyContainer).not.toHaveProperty('name');
    });

    it('registers the container under the object its own `object` field names', async () => {
        const { plugin } = await loadViews([objectOnlyContainer]);

        // Pre-fix the two-deep chain found nothing here and the container was
        // dropped by `if (!viewObject) continue` — never registered at all.
        expect(await plugin.manager.get('view', 'crm_lead')).toBeDefined();
    });

    it('expands it into the independent `<object>.<key>` ViewItems', async () => {
        const { plugin, total } = await loadViews([objectOnlyContainer]);

        for (const name of EXPANDED) {
            const item = (await plugin.manager.get('view', name)) as any;
            expect(item, `expanded view '${name}' should register`).toBeDefined();
            expect(item.object).toBe('crm_lead');
            expect(item.viewKind).toBe('list');
        }
        // One container + its two expanded lists.
        expect(total).toBe(1 + EXPANDED.length);
    });

    it('makes `getViewsByObject()` answer for that object, with the expansion and never the container', async () => {
        const { plugin } = await loadViews([objectOnlyContainer]);

        const views = (await plugin.manager.getViewsByObject('crm_lead')) as Record<string, unknown>[];

        // The card's symptom, in one assertion: this used to be `[]`.
        expect(views.length).toBeGreaterThan(0);
        expect(names(views)).toEqual(EXPANDED);
        // #7163 — the container itself is never an answer.
        expect(names(views)).not.toContain('crm_lead');
        expect(views.some((v) => v.list !== undefined || v.listViews !== undefined)).toBe(false);
    });

    it('prefers the container own `object` over a disagreeing `list.data.object`', async () => {
        // The ordering #13407 settled at the runtime door, made observable: the
        // authorial top-level field decides the registration key. No container
        // shipped in this repo sets both, so nothing existing moves — this pins
        // the order itself so the four derivation sites cannot drift apart again.
        const { plugin } = await loadViews([
            {
                object: 'crm_lead',
                list: {
                    label: 'All',
                    type: 'grid',
                    columns: [{ field: 'name' }],
                    data: { provider: 'object', object: 'crm_account' },
                },
            },
        ]);

        expect(await plugin.manager.get('view', 'crm_lead')).toBeDefined();
        expect(await plugin.manager.get('view', 'crm_lead.default')).toBeDefined();
        expect(await plugin.manager.get('view', 'crm_account')).toBeUndefined();
        expect(await plugin.manager.get('view', 'crm_account.default')).toBeUndefined();
    });

    it('reads the same field on the fall-through registrar (the second derivation site)', async () => {
        // A `view` entry that is NOT an aggregated container (no `list`/`form`/
        // `listViews`/`formViews`) and carries no `name` reaches the second
        // site. It, too, used to be dropped despite declaring its binding — the
        // door discarding an item's own declared identity, which is exactly the
        // shape `ViewSchema.name`'s comment says the door must not repeat.
        const { plugin, total } = await loadViews([{ object: 'crm_lead', label: 'Lead views' }]);

        expect(total).toBe(1);
        expect(await plugin.manager.get('view', 'crm_lead')).toBeDefined();
    });

    // ------------------------------------------------------------------
    // Controls — green in BOTH directions, and measured so.
    // ------------------------------------------------------------------

    it('CONTROL: a container bound through `list.data.object` still registers and expands', async () => {
        const { plugin, total } = await loadViews([listDataObjectContainer]);

        expect(await plugin.manager.get('view', 'crm_account')).toBeDefined();
        expect(names(await plugin.manager.getViewsByObject('crm_account'))).toEqual([
            'crm_account.default',
        ]);
        expect(total).toBe(2);
    });

    // [ADR-0159 D7] Since @objectstack/spec 19 a container holds lists only.
    // This artifact declares no range, so the door replays the whole chain, the
    // form move included: a container that still holds a form registers with
    // its lists, a named `formViews` entry arrives as a `form` item under the
    // name it is served as, and a default-slot `form` nothing opens is an
    // internal record form the move deletes.
    it.each([
        ['formViews', { ...objectOnlyContainer, formViews: { edit: { type: 'simple', sections: [{ label: 'Info', fields: [{ field: 'name' }] }] } } }, ['crm_lead.edit']],
        ['form', { ...objectOnlyContainer, form: { type: 'simple', sections: [{ label: 'Info', fields: [{ field: 'name' }] }] } }, []],
    ] as const)('a container that still holds `%s` registers its lists, its form moved by the replay', async (_member, container, forms) => {
        const { plugin, total } = await loadViews([container]);
        expect(await plugin.manager.get('view', 'crm_lead')).toBeDefined();
        expect(names(await plugin.manager.getViewsByObject('crm_lead'))).toEqual(EXPANDED);
        expect(names(await plugin.manager.list('form'))).toEqual([...forms]);
        // One container + its two expanded lists + the forms that moved.
        expect(total).toBe(1 + EXPANDED.length + forms.length);
    });

    it('CONTROL: a container with no derivable binding at all is still skipped', async () => {
        // No top-level `object`, no `data.object`, no `name` — the derivation
        // returns undefined and nothing is registered. The fix widens WHERE the
        // binding may be declared; it does not invent one.
        const { plugin, total } = await loadViews([
            { list: { label: 'Orphan', type: 'grid', columns: [{ field: 'name' }] } },
        ]);

        expect(total).toBe(0);
        expect(await plugin.manager.list('view')).toEqual([]);
    });
});

describe('#45030 artifact door — the default list a package names on an object', () => {
    const leadObject = { name: 'crm_lead', label: 'Lead', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
    const grid = (label: string) => ({ label, type: 'grid', columns: [{ field: 'name' }] });
    const lists = { object: 'crm_lead', listViews: { hot: grid('Hot'), cold: grid('Cold') } };
    const ADDON = { id: 'com.example.addon', name: 'Addon', version: '1.0.0', type: 'app' };

    /** The names flagged default once the artifact is loaded, and every expanded name. */
    async function load(definition: unknown): Promise<{ defaults: string[]; served: string[] }> {
        const plugin = newPlugin();
        await plugin._parseAndRegisterArtifact(fakeCtx(), JSON.parse(JSON.stringify(definition)), 'fixture-45030');
        const views = (await plugin.manager.getViewsByObject('crm_lead')) as Array<{ name: string; isDefault?: boolean }>;
        return { defaults: names(views.filter((v) => v.isDefault)), served: names(views) };
    }

    it('a container with only `listViews` names none on an object the artifact does not declare', async () => {
        expect(await load({ manifest: MANIFEST, views: [lists] })).toEqual({ defaults: [], served: ['crm_lead.cold', 'crm_lead.hot'] });
    });

    it('an explicit `list` names the default there, as before', async () => {
        expect((await load({ manifest: MANIFEST, views: [{ ...lists, list: grid('All') }] })).defaults).toEqual(['crm_lead.default']);
    });

    it('on an object of its own package the first named list is the default, as before', async () => {
        expect((await load({ manifest: MANIFEST, objects: [leadObject], views: [lists] })).defaults).toEqual(['crm_lead.hot']);
    });

    it('two packages of one stack: the one that adds lists to the other\'s object names no default, in either order', async () => {
        const owner = { manifest: { ...MANIFEST, objects: [leadObject] } };
        const addon = { manifest: { ...ADDON, views: [lists] } };
        for (const packages of [[owner, addon], [addon, owner]]) {
            expect(await load({ manifest: MANIFEST, packages })).toEqual({ defaults: [], served: ['crm_lead.cold', 'crm_lead.hot'] });
        }
    });

    it('a top-level container no package declares counts the objects of the package whose id the stack carries', async () => {
        const packages = [{ manifest: { ...MANIFEST, objects: [leadObject] } }, { manifest: ADDON }];
        expect((await load({ manifest: MANIFEST, packages, views: [lists] })).defaults).toEqual(['crm_lead.hot']);
        expect((await load({ manifest: ADDON, packages, views: [lists] })).defaults).toEqual([]);
    });
});
