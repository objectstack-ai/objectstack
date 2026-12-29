// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42129] `GET /packages/summary` — the package list slimmed to what the
 * Console's entry gate and (#43261) Studio's pages read, with its validator (`ListPackageSummariesResponseSchema`).
 *
 * Driven through the real dispatcher over a REAL {@link SchemaRegistry}, with
 * `manifests` standing in for the engine's boot map as
 * `packages-writable-verdict.test.ts` does next door. Pinned:
 *
 *  - the rows: every row the full list carries, kernel packages included, each
 *    projected onto `manifest.{id,name,scope,namespace,version,type,dependencies}`,
 *    the row's `source`, `status` and `enabled`, and the full list's own
 *    `writable`, `disableable` and `uninstallable` verdicts and
 *    `admittedTypes` — nothing else of the manifest travels (#44850);
 *  - the validator: `private, no-cache` and a weak `ETag` that is the hash of
 *    the answer sent; a request naming it gets a bodiless `304` with the same
 *    headers, one naming another gets the answer;
 *  - freshness: a client-side write (the install door) and a server-side one
 *    no client saw (a package landing in the registry from a server-side
 *    producer, as an agent's does; a package turning read-only) each move the
 *    validator, so a held validator is answered with the new list;
 *  - the gate: a caller without `studio.access` / `setup.access` is answered
 *    `403` with or without a validator, before anything is read;
 *  - the closed query set.
 */

// Pays the source's first dynamic load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, expect, it, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { ListPackageSummariesResponseSchema } from '@objectstack/spec/api';
import {
    ORGANIZATION_CUSTOMIZATION_METADATA_TYPES,
    SYNCABLE_PACKAGE_METADATA_TYPES,
    ORGANIZATION_CUSTOMIZATION_NAMESPACE,
    ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
} from '@objectstack/spec/kernel';
import { representationEtag } from '@objectstack/types';
import { HttpDispatcher } from '../http-dispatcher.js';
import { ROUTE_LEDGER } from '../route-ledger.js';

const BOOTED = 'app.acme.crm';
const BASE = 'com.acme.mybase';
const KERNEL = 'com.objectstack.platform';

const manifest = (id: string, extra: Record<string, unknown> = {}): any => ({ id, name: id, version: '1.0.0', ...extra });

function make() {
    const registry = new SchemaRegistry({ logLevel: 'silent' } as any);
    // A booted package whose manifest is heavy: what the full list carries whole.
    registry.installPackage(manifest(BOOTED, {
        name: 'Acme CRM',
        scope: 'project',
        namespace: 'crm',
        type: 'app',
        description: 'x'.repeat(8_000),
        objects: Array.from({ length: 20 }, (_, i) => ({ name: `crm_thing_${i}`, fields: { name: { type: 'text' } } })),
    }), 'code');
    registry.installPackage(manifest(BASE), 'authored');
    registry.installPackage(manifest(KERNEL, { scope: 'system' }), 'code');
    const manifests = new Map<string, any>([[BOOTED, manifest(BOOTED, { scope: 'project' })]]);
    const objectql = { registry, manifests };
    const kernel: any = { context: { getService: (name: string) => (name === 'objectql' ? objectql : null) } };
    return { dispatcher: new HttpDispatcher(kernel), registry, manifests };
}

const ctx = (executionContext: any, headers: Record<string, string> = {}): any => ({
    request: { headers }, environmentId: 'pkg-summary-42129', executionContext,
});
const reader = (headers?: Record<string, string>) =>
    ctx({ userId: 'u_admin', isSystem: false, systemPermissions: ['studio.access'] }, headers);
const system = () => ctx({ isSystem: true });

const summary = (d: HttpDispatcher, c: any = reader(), query: Record<string, unknown> = {}) =>
    d.handlePackages('/summary', 'GET', undefined, query, c);

describe('[#42129] GET /packages/summary — the rows', () => {
    it('answers every row of the full list, kernel packages included, projected, and parses as declared', async () => {
        const { dispatcher } = make();
        const r = await summary(dispatcher);
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(200);
        const data = r.response?.body?.data;
        expect(ListPackageSummariesResponseSchema.safeParse(data).success).toBe(true);
        const full = (await dispatcher.handlePackages('/', 'GET', undefined, {}, reader())).response?.body?.data?.packages;
        expect(data.packages.map((p: any) => p.manifest.id)).toEqual(full.map((p: any) => p.manifest.id));
        expect(data.packages.map((p: any) => p.manifest.id)).toContain(KERNEL);
        // The same verdicts and lifecycle state as the full list's row, per package.
        for (const row of data.packages) {
            const listed = full.find((p: any) => p.manifest.id === row.manifest.id);
            for (const member of ['source', 'status', 'enabled', 'writable', 'disableable', 'uninstallable']) {
                expect(row[member], `${row.manifest.id} ${member}`).toBe(listed[member]);
            }
        }
        expect(data.packages.find((p: any) => p.manifest.id === BASE).writable).toBe(true);
        expect(data.packages.find((p: any) => p.manifest.id === BOOTED).writable).toBe(false);
    });

    it('keeps the declared members of the row and its manifest, and nothing else of the manifest', async () => {
        const { dispatcher } = make();
        const rows = (await summary(dispatcher)).response?.body?.data?.packages;
        expect(rows.find((p: any) => p.manifest.id === BOOTED)).toEqual({
            manifest: { id: BOOTED, name: 'Acme CRM', scope: 'project', namespace: 'crm', version: '1.0.0', type: 'app' },
            source: 'code',
            status: 'installed',
            enabled: true,
            writable: false,
            disableable: false,
            uninstallable: false,
        });
        // A member the manifest does not carry stays absent rather than null.
        expect(rows.find((p: any) => p.manifest.id === BASE)).toEqual({
            manifest: { id: BASE, name: BASE, version: '1.0.0' },
            source: 'authored',
            status: 'installed',
            enabled: true,
            writable: true,
            disableable: true,
            uninstallable: true,
        });
        const full = (await dispatcher.handlePackages('/', 'GET', undefined, {}, reader())).response?.body;
        expect(JSON.stringify((await summary(dispatcher)).response?.body).length)
            .toBeLessThan(JSON.stringify(full).length / 10);
    });

    it('serves what folds a module under its app, and its own disable verdict (#44850)', async () => {
        const { dispatcher, registry, manifests } = make();
        const MODULE = 'app.acme.crm.quotes';
        const body = manifest(MODULE, { type: 'module', dependencies: { [BOOTED]: '^1.0.0' } });
        registry.installPackage(body, 'code');
        manifests.set(MODULE, body);
        const data = (await summary(dispatcher)).response?.body?.data;
        expect(ListPackageSummariesResponseSchema.safeParse(data).success).toBe(true);
        const row = data.packages.find((p: any) => p.manifest.id === MODULE);
        expect(row.manifest).toMatchObject({ type: 'module', dependencies: { [BOOTED]: '^1.0.0' } });
        // A module of an installed app: read-only, and still switched off on its own.
        expect(row).toMatchObject({ writable: false, disableable: true, uninstallable: false });
    });

    it('omits a plugin\'s boot-order list under `dependencies`, which is no package map (#44850)', async () => {
        const { dispatcher, registry } = make();
        registry.installPackage(manifest('com.objectstack.setup', { scope: 'system', type: 'plugin', dependencies: ['com.objectstack.plugin-auth'] }), 'code');
        const data = (await summary(dispatcher)).response?.body?.data;
        expect(ListPackageSummariesResponseSchema.safeParse(data).success).toBe(true);
        expect(data.packages.find((p: any) => p.manifest.id === 'com.objectstack.setup').manifest).not.toHaveProperty('dependencies');
    });

    it('serves `admittedTypes` on the organization customization package alone, as the full list does (#43261)', async () => {
        const { dispatcher, registry } = make();
        registry.installPackage(manifest(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, {
            namespace: ORGANIZATION_CUSTOMIZATION_NAMESPACE,
        }), 'authored');
        const data = (await summary(dispatcher)).response?.body?.data;
        expect(ListPackageSummariesResponseSchema.safeParse(data).success).toBe(true);
        const full = (await dispatcher.handlePackages('/', 'GET', undefined, {}, reader())).response?.body?.data?.packages;
        for (const row of data.packages) {
            expect(row.admittedTypes, row.manifest.id).toEqual(full.find((p: any) => p.manifest.id === row.manifest.id).admittedTypes);
        }
        expect(data.packages.filter((p: any) => 'admittedTypes' in p).map((p: any) => [p.manifest.id, p.admittedTypes]))
            .toEqual([[ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, [...ORGANIZATION_CUSTOMIZATION_METADATA_TYPES]]]);
    });

    it('serves `syncedTypes` on a syncable package alone, as the full list does (#46783)', async () => {
        const { dispatcher, registry } = make();
        registry.installPackage(manifest('com.acme.leave', { syncable: true }), 'authored');
        registry.installPackage(manifest('com.acme.plain', { syncable: false }), 'authored');
        const data = (await summary(dispatcher)).response?.body?.data;
        expect(ListPackageSummariesResponseSchema.safeParse(data).success).toBe(true);
        const full = (await dispatcher.handlePackages('/', 'GET', undefined, {}, reader())).response?.body?.data?.packages;
        for (const rows of [data.packages, full]) {
            expect(rows.filter((p: any) => 'syncedTypes' in p).map((p: any) => [p.manifest.id, p.syncedTypes]))
                .toEqual([['com.acme.leave', [...SYNCABLE_PACKAGE_METADATA_TYPES]]]);
        }
        // The type gate is another key's: a synced package takes an item of any type.
        expect(data.packages.find((p: any) => p.manifest.id === 'com.acme.leave')).not.toHaveProperty('admittedTypes');
    });

    it('the ledger row names the schema this file parses with', () => {
        const row = ROUTE_LEDGER.find((e) => e.route === 'GET /packages/summary');
        expect(row?.responseSchema).toBe('ListPackageSummariesResponseSchema');
    });
});

describe('[#42129] GET /packages/summary — the validator', () => {
    it('sends `private, no-cache` and a weak ETag that is the hash of the answer sent', async () => {
        const r = await summary(make().dispatcher);
        expect(r.response?.headers?.['Cache-Control']).toBe('private, no-cache');
        expect(r.response?.headers?.ETag).toMatch(/^W\/"/);
        expect(r.response?.headers?.ETag).toBe(representationEtag(r.response?.body));
    });

    it('answers a second read that sends the validator 304, with no body and the same headers', async () => {
        const { dispatcher } = make();
        const first = await summary(dispatcher);
        const etag = first.response?.headers?.ETag as string;
        const second = await summary(dispatcher, reader({ 'if-none-match': etag }));
        expect(second.response?.status).toBe(304);
        expect(second.response?.body).toBeUndefined();
        expect(second.response?.headers).toEqual({ ETag: etag, 'Cache-Control': 'private, no-cache' });
        // A `Headers` object, the other shape the context carries, is read the same way.
        const viaHeaders = await summary(dispatcher, ctx(reader().executionContext, new Headers({ 'If-None-Match': etag }) as any));
        expect(viaHeaders.response?.status).toBe(304);
    });

    it('answers a validator it did not issue with the list', async () => {
        const r = await summary(make().dispatcher, reader({ 'if-none-match': 'W/"0000000000000000"' }));
        expect(r.response?.status).toBe(200);
        expect(r.response?.body?.data?.packages.length).toBeGreaterThan(0);
    });
});

describe('[#42129] GET /packages/summary — every write moves the validator', () => {
    it('a client-side write (the install door) changes it, and the held validator is answered with the new list', async () => {
        const { dispatcher } = make();
        const before = (await summary(dispatcher)).response?.headers?.ETag as string;
        const installed = await dispatcher.handlePackages('/', 'POST', { manifest: manifest('com.acme.added', { type: 'app' }) }, {}, system());
        expect(installed.response?.status, JSON.stringify(installed.response?.body)).toBeLessThan(300);
        const after = await summary(dispatcher, reader({ 'if-none-match': before }));
        expect(after.response?.status).toBe(200);
        expect(after.response?.headers?.ETag).not.toBe(before);
        expect(after.response?.body?.data?.packages.map((p: any) => p.manifest.id)).toContain('com.acme.added');
    });

    it('a server-side write no client saw (a package an agent creates lands in the registry) changes it', async () => {
        const { dispatcher, registry } = make();
        const before = (await summary(dispatcher)).response?.headers?.ETag as string;
        registry.installPackage(manifest('com.acme.agentmade', { name: 'Made by an agent' }), 'authored');
        const after = await summary(dispatcher, reader({ 'if-none-match': before }));
        expect(after.response?.status).toBe(200);
        expect(after.response?.headers?.ETag).not.toBe(before);
        expect(after.response?.body?.data?.packages.map((p: any) => p.manifest.id)).toContain('com.acme.agentmade');
    });

    it('a new version of a package changes it (#43261)', async () => {
        const { dispatcher, registry } = make();
        const before = (await summary(dispatcher)).response?.headers?.ETag as string;
        registry.installPackage(manifest(BASE, { version: '1.1.0' }), 'authored');
        const after = await summary(dispatcher, reader({ 'if-none-match': before }));
        expect(after.response?.status).toBe(200);
        expect(after.response?.body?.data?.packages.find((p: any) => p.manifest.id === BASE).manifest.version).toBe('1.1.0');
    });

    it('a package switched off through its door changes it, and the new row says so (#44850)', async () => {
        const { dispatcher } = make();
        const before = (await summary(dispatcher)).response?.headers?.ETag as string;
        const off = await dispatcher.handlePackages(`/${BASE}/disable`, 'PATCH', {}, {}, system());
        expect(off.response?.status, JSON.stringify(off.response?.body)).toBe(200);
        const after = await summary(dispatcher, reader({ 'if-none-match': before }));
        expect(after.response?.status).toBe(200);
        expect(after.response?.body?.data?.packages.find((p: any) => p.manifest.id === BASE)).toMatchObject({ status: 'disabled', enabled: false });
    });

    it('a package turning read-only server-side (booted over its row) changes it', async () => {
        const { dispatcher, manifests } = make();
        const before = (await summary(dispatcher)).response?.headers?.ETag as string;
        manifests.set(BASE, manifest(BASE));
        const after = await summary(dispatcher, reader({ 'if-none-match': before }));
        expect(after.response?.status).toBe(200);
        expect(after.response?.body?.data?.packages.find((p: any) => p.manifest.id === BASE).writable).toBe(false);
    });
});

describe('[#42129] GET /packages/summary — the door', () => {
    it('refuses a caller without `studio.access` / `setup.access` 403, with or without a validator, before reading', async () => {
        const { dispatcher, registry } = make();
        const etag = (await summary(dispatcher)).response?.headers?.ETag as string;
        const spy = vi.spyOn(registry, 'getAllPackages');
        for (const headers of [{}, { 'if-none-match': etag }] as Array<Record<string, string>>) {
            const r = await summary(dispatcher, ctx({ userId: 'u_1', isSystem: false, systemPermissions: ['manage_metadata'] }, headers));
            expect(r.response?.status, JSON.stringify(headers)).toBe(403);
            expect(r.response?.headers?.ETag).toBeUndefined();
        }
        expect(spy).not.toHaveBeenCalled();
        for (const caps of [['studio.access'], ['setup.access']]) {
            const r = await summary(dispatcher, ctx({ userId: 'u_1', isSystem: false, systemPermissions: caps }));
            expect(r.response?.status, caps.join()).toBe(200);
        }
    });

    it('refuses any query parameter 400 VALIDATION_ERROR, naming it, before reading', async () => {
        const { dispatcher, registry } = make();
        const spy = vi.spyOn(registry, 'getAllPackages');
        const r = await summary(dispatcher, reader(), { fields: 'id' });
        expect(r.response?.status).toBe(400);
        expect(r.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(r.response?.body?.error?.message).toContain('fields');
        expect(spy).not.toHaveBeenCalled();
    });

    it('leaves the full list as it was: no validator on `GET /packages`', async () => {
        const r = await make().dispatcher.handlePackages('/', 'GET', undefined, {}, reader());
        expect(r.response?.status).toBe(200);
        expect(r.response?.headers?.ETag).toBeUndefined();
    });
});
