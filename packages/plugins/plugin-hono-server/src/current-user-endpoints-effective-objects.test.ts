// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#18783] `/auth/me/permissions`' `objects` slot is `buildEffectiveObjectPermissions`
// (`@objectstack/core`) over the resolved sets and the request's engine — the
// ONE function `ISecurityService.getEffectiveObjectPermissions` also answers
// from (plugin-security's `get-effective-object-permissions.test.ts` pins that
// half). Together the two pins are the byte-equality the contract member
// promises: "the `objects` slot of the published /auth/me/permissions
// response … the same answer computed once rather than twice". A local merge
// reintroduced here — the second copy that would let the console and the
// server's own `current_user.can()` disagree — turns this red.
//
// The fixtures make every step of the composition fire (merge, super-user
// seed, plain-wildcard coverage, fold, managed-write clamp, apiOperations
// annotation), because an equality over a map none of them touched would pin
// nothing.

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { buildEffectiveObjectPermissions, engineExternalWriteForbidden, registryObjectPackageDisabled, servedObjectPermissions } from '@objectstack/core';
import { registerCurrentUserEndpoints } from './current-user-endpoints';

const ME_PERMISSIONS = '/api/v1/auth/me/permissions';
const USER = 'usr_admin';

/**
 * The sets the resolver hands back — a super-user wildcard, and a second set whose explicit denies it
 * folds over. [#20136] The denies sit in the OTHER set on purpose: a super-user set's own explicit
 * entry is that set's whole answer for the object, so the fold never reaches it.
 */
const SUPER_WILDCARD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true };
const RESOLVED = [
    { name: 'ops_admin', objects: { '*': SUPER_WILDCARD }, fields: {} },
    {
        name: 'sales',
        objects: { deal: { allowRead: true, allowEdit: false }, sys_member: { allowRead: true, allowEdit: false } },
        fields: {},
    },
];

/**
 * Registered schemas: plain, better-auth-managed, one whose `apiMethods` tighten exposure,
 * [#20135] one with its API switched off, and one private.
 */
const SCHEMAS: Record<string, any> = {
    deal: { name: 'deal' },
    sys_member: { name: 'sys_member', managedBy: 'better-auth' },
    report: { name: 'report', enable: { apiMethods: ['get', 'list'] } },
    hidden: { name: 'hidden', enable: { apiEnabled: false } },
    vault: { name: 'vault', access: { default: 'private' } },
};

/** [#28877] Objects whose owning package the registry reports disabled — empty but in one case. */
const DISABLED = new Set<string>();

/** [#30370] Objects whose external write gate the engine reports closed — empty but in one case. */
const READ_ONLY_EXTERNAL = new Set<string>();

const ql = {
    find: async () => [],
    registry: {
        getAllApps: () => [],
        getAllObjects: () => Object.values(SCHEMAS),
        isObjectPackageDisabled: (name: string) => DISABLED.has(name),
    },
    getSchema: (name: string) => SCHEMAS[name],
    isExternalWriteForbidden: (name: string) => READ_ONLY_EXTERNAL.has(name),
};

function mount(resolved: unknown[] = RESOLVED) {
    const services: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => ({
                    user: { id: USER, email: 'admin@example.com' },
                    session: { activeOrganizationId: 'org_1' },
                }),
            },
        },
        objectql: ql,
        metadata: { list: async () => [] as unknown[] },
        security: { resolvePermissionSetsForContext: async () => resolved },
    };
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn() {} },
            getService: <T,>(name: string): T => {
                if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
                return services[name] as T;
            },
        },
    });
    return app;
}

describe('[#18783] /auth/me/permissions `objects` is the one effective-map function', () => {
    it('serves buildEffectiveObjectPermissions over the resolved sets, byte for byte', async () => {
        const body: any = await (await mount().request(`http://localhost${ME_PERMISSIONS}`)).json();
        const expected = buildEffectiveObjectPermissions(RESOLVED, {
            allSchemas: () => ql.registry.getAllObjects(),
            schemaOf: (name) => ql.getSchema(name),
        });
        expect(JSON.stringify(body.objects)).toBe(JSON.stringify(expected));

        // …and the fixture really exercised every step, so the equality means something.
        expect(body.objects.deal).toMatchObject({ allowEdit: true });            // fold over an explicit deny
        expect(body.objects.sys_member).toMatchObject({ allowEdit: false });     // clamp over the fold
        expect(body.objects.report).toMatchObject({ allowRead: true });          // seed for a super-user
        expect(Array.isArray(body.objects.report.apiOperations)).toBe(true);     // annotation
        // [#20134] the per-set super-user fold: `modifyAllRecords` grants transfer, on a seeded
        // entry and on one another set names narrower alike.
        expect(body.objects.report).toMatchObject({ allowTransfer: true });
        expect(body.objects.deal).toMatchObject({ allowTransfer: true });
    });

    it('[#20083] a PLAIN wildcard reaches every registered public object it covers — the same bytes', async () => {
        // The wall-less org admin's shape: a `'*'` with no super-user bit, and a
        // second set naming one object explicitly. The server lets this subject
        // write `report` and `deal` through the wildcard, so the map carries them.
        const plain = [
            { name: 'ops_plain', objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } }, fields: {} },
            { name: 'sales', objects: { deal: { allowRead: true, allowEdit: false } }, fields: {} },
        ];
        const body: any = await (await mount(plain).request(`http://localhost${ME_PERMISSIONS}`)).json();
        const expected = buildEffectiveObjectPermissions(plain, {
            allSchemas: () => ql.registry.getAllObjects(),
            schemaOf: (name) => ql.getSchema(name),
        });
        expect(JSON.stringify(body.objects)).toBe(JSON.stringify(expected));
        expect(body.objects.report).toMatchObject({ allowRead: true, allowEdit: true });        // named by no set
        expect(body.objects.deal).toMatchObject({ allowRead: true, allowEdit: true });          // another set's wildcard widens it
        expect(body.objects.sys_member).toMatchObject({ allowRead: true, allowEdit: false });   // the clamp still has the last word
    });

    it('[#20135] apiOperations offers what the REST door serves — the same bytes', async () => {
        // The platform admin's super-user wildcard beside a plain export-only one.
        const resolved = [
            RESOLVED[0],
            { name: 'exporter', objects: { '*': { allowExport: true } }, fields: {} },
        ];
        const body: any = await (await mount(resolved).request(`http://localhost${ME_PERMISSIONS}`)).json();
        const expected = buildEffectiveObjectPermissions(resolved, {
            allSchemas: () => ql.registry.getAllObjects(),
            schemaOf: (name) => ql.getSchema(name),
        });
        expect(JSON.stringify(body.objects)).toBe(JSON.stringify(expected));
        // `enable.apiEnabled: false`: the door answers 404 OBJECT_API_DISABLED for every verb, so
        // nothing is offered — while the entry keeps the grants the data plane honours.
        expect(body.objects.hidden.apiOperations).toEqual([]);
        expect(body.objects.hidden).toMatchObject({ allowRead: true, allowEdit: true });
        // A private object: the plain `'*'` does not reach it and the super-user `'*'` grants no
        // export, so the export door answers 403 EXPORT_NOT_PERMITTED — and export is not offered…
        expect(body.objects.vault.apiOperations).toBeDefined();
        expect(body.objects.vault.apiOperations).not.toContain('export');
        // …while a public object the plain `'*'` covers keeps its whole closure, export included.
        expect(body.objects.deal).not.toHaveProperty('apiOperations');
        expect(body.objects.report.apiOperations).toContain('export');
    });

    it('[#20136] a super-user set\'s OWN narrower entry is served as that set\'s answer — the same bytes', async () => {
        // The walled org admin's shape: the set carrying the super-user `'*'` names `report` read-only itself.
        const walled = [
            { name: 'org_admin', objects: { '*': SUPER_WILDCARD, report: { allowRead: true, allowEdit: false } }, fields: {} },
        ];
        const body: any = await (await mount(walled).request(`http://localhost${ME_PERMISSIONS}`)).json();
        const expected = buildEffectiveObjectPermissions(walled, {
            allSchemas: () => ql.registry.getAllObjects(),
            schemaOf: (name) => ql.getSchema(name),
        });
        expect(JSON.stringify(body.objects)).toBe(JSON.stringify(expected));
        // The server answers that set with its explicit entry, so no write is granted on it…
        expect(body.objects.report).toMatchObject({ allowRead: true, allowEdit: false });
        expect(body.objects.report.allowCreate).not.toBe(true);
        expect(body.objects.report.allowDelete).not.toBe(true);
        expect(body.objects.report.allowTransfer).not.toBe(true);
        // …while an object it does not name takes its wildcard, every bit the wildcard grants.
        expect(body.objects.deal).toMatchObject({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true });
    });

    it('[#28877] leaves out an object of a disabled package, as the data plane refuses it — the same bytes', async () => {
        DISABLED.add('report').add('deal');
        try {
            const body: any = await (await mount().request(`http://localhost${ME_PERMISSIONS}`)).json();
            const expected = buildEffectiveObjectPermissions(RESOLVED, {
                allSchemas: () => ql.registry.getAllObjects(),
                schemaOf: (name) => ql.getSchema(name),
                isObjectPackageDisabled: registryObjectPackageDisabled(ql.registry),
            });
            expect(JSON.stringify(body.objects)).toBe(JSON.stringify(expected));
            // `report` reached the map by the super-user seed, `deal` by an explicit grant.
            expect(Object.keys(body.objects)).not.toContain('report');
            expect(Object.keys(body.objects)).not.toContain('deal');
            expect(body.objects.sys_member).toMatchObject({ allowRead: true });
        } finally {
            DISABLED.clear();
        }
        // Re-enabled: back on the next request.
        const again: any = await (await mount().request(`http://localhost${ME_PERMISSIONS}`)).json();
        expect(again.objects.deal).toMatchObject({ allowEdit: true });
    });

    it('[#30370] serves a read-only external object no write grant and no write operation — the same bytes', async () => {
        READ_ONLY_EXTERNAL.add('deal');
        try {
            const body: any = await (await mount().request(`http://localhost${ME_PERMISSIONS}`)).json();
            const expected = buildEffectiveObjectPermissions(RESOLVED, {
                allSchemas: () => ql.registry.getAllObjects(),
                schemaOf: (name) => ql.getSchema(name),
                isObjectPackageDisabled: registryObjectPackageDisabled(ql.registry),
                isExternalWriteForbidden: engineExternalWriteForbidden(ql),
            });
            expect(JSON.stringify(body.objects)).toBe(JSON.stringify(expected));
            // The super-user's wildcard would grant every write on `deal`; the gate refuses each one.
            expect(body.objects.deal).toMatchObject({ allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false, allowTransfer: false });
            for (const op of ['create', 'update', 'delete', 'upsert', 'bulk', 'import']) {
                expect(body.objects.deal.apiOperations, op).not.toContain(op);
            }
            expect(body.objects.deal.apiOperations).toEqual(expect.arrayContaining(['get', 'list']));
        } finally {
            READ_ONLY_EXTERNAL.clear();
        }
        // Gate open again: the write is back on the next request.
        const again: any = await (await mount().request(`http://localhost${ME_PERMISSIONS}`)).json();
        expect(again.objects.deal).toMatchObject({ allowCreate: true, allowEdit: true });
        expect(again.objects.deal.apiOperations).toEqual(expect.arrayContaining(['create', 'update', 'delete', 'import']));
    });

    it('[ADR-0066 D3] withholds what an object\'s requiredPermissions refuse the caller — the same bytes', async () => {
        SCHEMAS.gated = { name: 'gated', requiredPermissions: ['manage_settings'] };
        try {
            const sets = (systemPermissions: string[]) => [
                RESOLVED[0],
                { name: 'reader', objects: { gated: { allowRead: true } }, fields: {}, systemPermissions },
            ];
            const answer = async (systemPermissions: string[]) => {
                const resolved = sets(systemPermissions);
                const body: any = await (await mount(resolved).request(`http://localhost${ME_PERMISSIONS}`)).json();
                expect(JSON.stringify(body.objects)).toBe(JSON.stringify(buildEffectiveObjectPermissions(resolved, {
                    allSchemas: () => ql.registry.getAllObjects(),
                    schemaOf: (name) => ql.getSchema(name),
                    heldCapabilities: new Set(systemPermissions),
                })));
                return body.objects;
            };
            // The super-user's wildcard would grant every verb; the capability is not held.
            const without = await answer([]);
            expect(without.gated).toMatchObject({ allowRead: false, allowEdit: false, allowDelete: false, apiOperations: [] });
            expect(without.gated.viewAllRecords === true || without.gated.modifyAllRecords === true).toBe(false);
            expect(without.deal).toMatchObject({ allowRead: true });
            // CONTROL: the holder is served the grants.
            const holder = await answer(['manage_settings']);
            expect(holder.gated).toMatchObject({ allowRead: true, allowEdit: true, allowDelete: true });
        } finally {
            delete SCHEMAS.gated;
        }
    });

    it('keeps the rest of the envelope on its own merges', async () => {
        const body: any = await (await mount().request(`http://localhost${ME_PERMISSIONS}`)).json();
        expect(body.permissionSets).toEqual(['ops_admin', 'sales']);
        expect(body.fields).toEqual({});
        expect(body.systemPermissions).toEqual([]);
        expect(body.tabPermissions).toEqual({});
    });
});

/**
 * [Ruling of record 6755714726 on #32004] The served slot is the one map with
 * one derivation, `servedObjectPermissions`: `allowTransfer` follows edit. The
 * map `buildEffectiveObjectPermissions` builds — the one `current_user.can()`
 * reads — keeps the transfer grant.
 */
describe('/auth/me/permissions serves a transfer only with edit', () => {
    it('a transfer grant without edit is served allowTransfer false; the base map keeps it; nothing else moves', async () => {
        const resolved = [{ name: 'transferrer', objects: { deal: { allowRead: true, allowTransfer: true } }, fields: {} }];
        const body: any = await (await mount(resolved).request(`http://localhost${ME_PERMISSIONS}`)).json();
        const base: any = buildEffectiveObjectPermissions(resolved, {
            allSchemas: () => ql.registry.getAllObjects(),
            schemaOf: (name) => ql.getSchema(name),
        });
        expect(base.deal.allowTransfer).toBe(true);
        expect(body.objects.deal.allowTransfer).toBe(false);
        expect(JSON.stringify(body.objects)).toBe(JSON.stringify(servedObjectPermissions(base)));
        expect(body.objects.deal).toEqual({ ...base.deal, allowTransfer: false });
    });

    it('CONTROL: edit and the transfer grant are served allowTransfer true', async () => {
        const resolved = [{ name: 'editor', objects: { deal: { allowRead: true, allowEdit: true, allowTransfer: true } }, fields: {} }];
        const body: any = await (await mount(resolved).request(`http://localhost${ME_PERMISSIONS}`)).json();
        expect(body.objects.deal.allowTransfer).toBe(true);
    });
});
