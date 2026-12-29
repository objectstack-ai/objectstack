// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] ADR-0146 D3 merge question 21: the organization customization
 * package is never disabled, never uninstalled, never a duplicate's source,
 * and its manifest is never edited over the API. Each door refuses the act
 * `409 RESOURCE_CONFLICT` before anything is written, and the package row
 * serves the verdicts the doors ask (`writable: true`, `disableable: false`,
 * `uninstallable: false`), so a client offers none of the refused acts.
 *
 * "The package" is the id AND the namespace `org_customization`: a package
 * installed under the id with any other namespace (only possible before the
 * install doors admitted the id) is an author's like any other and keeps every
 * act — pinned last.
 */

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ApiErrorSchema } from '@objectstack/spec/api';
import { InstalledPackageAtEitherStageSchema } from '@objectstack/spec/api-assembled';
import { ORGANIZATION_CUSTOMIZATION_NAMESPACE, ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';
import { HttpDispatcher } from '../http-dispatcher.js';

let home: string;
let priorHome: string | undefined;

beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-org-customization-lifecycle-'));
    process.env.OS_HOME = home;
});

afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const ctx = (executionContext: Record<string, unknown>): any => ({
    request: {},
    environmentId: 'pkg-org-customization-lifecycle-test',
    executionContext,
});
const ADMIN = { userId: 'u_pkg_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };

const ID = ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
const NS = ORGANIZATION_CUSTOMIZATION_NAMESPACE;

function door() {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as unknown as { logLevel: string }).logLevel = 'silent';
    const manifests = new Map<string, unknown>();
    const engine: any = { registry, find: async () => [], manifests };
    const published: any[] = [];
    const services = new Map<string, unknown>([['package', {
        publish: async ({ manifest }: { manifest: any }) => { published.push(structuredClone(manifest)); return { success: true }; },
    }]]);
    const protocol = new ObjectStackProtocolImplementation(engine, () => services);
    const named: Record<string, unknown> = { objectql: { registry, manifests }, protocol };
    const resolve = (name: string): unknown => named[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel), registry, engine, published, protocol };
}
type Door = ReturnType<typeof door>;

const call = (d: Door, path: string, method: string, body?: unknown) =>
    d.dispatcher.handlePackages(path, method, body, {}, ctx(ADMIN)) as Promise<any>;

async function withPackage(): Promise<Door> {
    const d = door();
    const r = await call(d, '/ensure-organization-customization', 'POST');
    expect(r.response.status, JSON.stringify(r.response.body)).toBe(201);
    return d;
}

function expectHeld(r: any, d: Door, writesBefore: number, phrase: string) {
    expect(r.response.status, JSON.stringify(r.response.body)).toBe(409);
    const error = r.response.body.error;
    expect(error.code).toBe('RESOURCE_CONFLICT');
    expect(ApiErrorSchema.safeParse(error).success).toBe(true);
    expect(String(error.message)).toContain("is the deployment's organization customization package");
    expect(String(error.message)).toContain(phrase);
    // Nothing moved: the package is installed, enabled, with its own manifest.
    const row: any = d.registry.getPackage(ID);
    expect(row?.enabled).toBe(true);
    expect(row?.manifest).toMatchObject({ id: ID, namespace: NS, name: 'Organization customization', version: '0.1.0' });
    expect(d.published).toHaveLength(writesBefore);
}

describe('the five refused acts (merge question 21): 409 RESOURCE_CONFLICT, nothing written', () => {
    it('PATCH /packages/:id/disable', async () => {
        const d = await withPackage();
        expectHeld(await call(d, `/${ID}/disable`, 'PATCH'), d, 1, 'never disabled');
    });

    it('DELETE /packages/:id', async () => {
        const d = await withPackage();
        expectHeld(await call(d, `/${ID}`, 'DELETE'), d, 1, 'never uninstalled');
    });

    it('the protocol uninstall verb refuses it too, for a door that reaches it without the HTTP one', async () => {
        const d = await withPackage();
        await expect(d.protocol.runUninstallGuards({ packageId: ID })).rejects.toMatchObject({
            statusCode: 409, code: 'RESOURCE_CONFLICT', act: 'uninstall',
        });
        await expect(d.protocol.deletePackage({ packageId: ID } as any)).rejects.toMatchObject({ statusCode: 409 });
        expect(d.registry.getPackage(ID)).toBeDefined();
    });

    it('POST /packages/:id/duplicate (the package as the source)', async () => {
        const d = await withPackage();
        const r = await call(d, `/${ID}/duplicate`, 'POST', { targetPackageId: 'com.acme.copy' });
        expectHeld(r, d, 1, 'never the source of a duplicate');
        expect(d.registry.getPackage('com.acme.copy')).toBeUndefined();
    });

    it('PATCH /packages/:id (manifest edit), whatever the body', async () => {
        const d = await withPackage();
        expectHeld(await call(d, `/${ID}`, 'PATCH', { name: 'Renamed' }), d, 1, 'manifest is fixed');
        expectHeld(await call(d, `/${ID}`, 'PATCH', {}), d, 1, 'manifest is fixed');
    });

    it('the protocol verbs refuse duplicate-as-source and manifest edit too, for an in-process caller', async () => {
        const d = await withPackage();
        await expect(d.protocol.duplicatePackage({ sourcePackageId: ID, targetPackageId: 'com.acme.copy' } as any))
            .rejects.toMatchObject({ statusCode: 409, code: 'RESOURCE_CONFLICT', act: 'duplicate' });
        await expect(d.protocol.updatePackage({ packageId: ID, patch: { name: 'Renamed' } }))
            .rejects.toMatchObject({ statusCode: 409, code: 'RESOURCE_CONFLICT', act: 'edit-manifest' });
        expect(d.registry.getPackage('com.acme.copy')).toBeUndefined();
        expect(d.registry.getPackage(ID)?.manifest).toMatchObject({ name: 'Organization customization' });
        expect(d.published).toHaveLength(1);
    });

    it('the install primitive refuses enableOnInstall: false on it', async () => {
        const d = door();
        await expect(d.protocol.installPackage({
            manifest: { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', namespace: NS },
            enableOnInstall: false,
            admitOrganizationCustomization: true,
        } as any)).rejects.toMatchObject({ statusCode: 409, code: 'RESOURCE_CONFLICT', act: 'install-disabled' });
        expect(d.registry.getPackage(ID)).toBeUndefined();
    });

    it('authoring stays open: enable is a no-op, and the package is writable', async () => {
        const d = await withPackage();
        expect((await call(d, `/${ID}/enable`, 'PATCH')).response.status).toBe(200);
    });
});

describe('the row serves the verdicts the doors ask', () => {
    it('GET /packages/:id and GET /packages: writable true, disableable false, uninstallable false', async () => {
        const d = await withPackage();
        const one = await call(d, `/${ID}`, 'GET');
        expect(one.response.status).toBe(200);
        expect(one.response.body.data).toMatchObject({ writable: true, disableable: false, uninstallable: false });
        expect(InstalledPackageAtEitherStageSchema.safeParse(one.response.body.data).success).toBe(true);
        const list = await call(d, '', 'GET');
        const row = list.response.body.data.packages.find((p: any) => p.manifest?.id === ID);
        expect(row).toMatchObject({ writable: true, disableable: false, uninstallable: false });
    });

    it('[Q18] the package row serves the types it takes; no other row carries admittedTypes', async () => {
        const d = await withPackage();
        await call(d, '', 'POST', { manifest: { id: 'com.acme.notes', name: 'Notes', version: '1.0.0', type: 'module' } });
        const one = await call(d, `/${ID}`, 'GET');
        expect(one.response.body.data.admittedTypes).toEqual(['position', 'permission', 'view', 'object_extension', 'translation']);
        expect(InstalledPackageAtEitherStageSchema.safeParse(one.response.body.data).success).toBe(true);
        const list = await call(d, '', 'GET');
        const rows = list.response.body.data.packages;
        expect(rows.find((p: any) => p.manifest?.id === ID).admittedTypes).toEqual(['position', 'permission', 'view', 'object_extension', 'translation']);
        expect(rows.find((p: any) => p.manifest?.id === 'com.acme.notes')).not.toHaveProperty('admittedTypes');
    });

    it('an ordinary writable package is uninstallable and disableable', async () => {
        const d = door();
        await call(d, '', 'POST', { manifest: { id: 'com.acme.notes', name: 'Notes', version: '1.0.0', type: 'module' } });
        const r = await call(d, '/com.acme.notes', 'GET');
        expect(r.response.body.data).toMatchObject({ writable: true, disableable: true, uninstallable: true });
    });
});

describe('[O-2] the served `uninstallable` is the verdict the duplicate-source, manifest-edit and uninstall doors answer', () => {
    const refusedBy = (r: any) => r.response.status === 409 && r.response.body?.error?.code === 'RESOURCE_CONFLICT';

    it('the organization customization package: uninstallable false, and all three doors refuse it', async () => {
        const d = await withPackage();
        const row = (await call(d, `/${ID}`, 'GET')).response.body.data;
        expect(row.uninstallable).toBe(false);
        expect(refusedBy(await call(d, `/${ID}/duplicate`, 'POST', { targetPackageId: 'com.acme.copy' }))).toBe(true);
        expect(refusedBy(await call(d, `/${ID}`, 'PATCH', { name: 'Renamed' }))).toBe(true);
        expect(refusedBy(await call(d, `/${ID}`, 'DELETE'))).toBe(true);
    });

    it('an ordinary writable package: uninstallable true, and none of the three doors refuses it as held', async () => {
        const d = door();
        await call(d, '', 'POST', { manifest: { id: 'com.acme.notes', name: 'Notes', version: '1.0.0', type: 'module' } });
        const row = (await call(d, '/com.acme.notes', 'GET')).response.body.data;
        expect(row.uninstallable).toBe(true);
        for (const r of [
            await call(d, '/com.acme.notes/duplicate', 'POST', { targetPackageId: 'com.acme.copy' }),
            await call(d, '/com.acme.notes', 'PATCH', { name: 'Renamed' }),
            await call(d, '/com.acme.notes', 'DELETE'),
        ]) {
            expect(JSON.stringify(r.response.body)).not.toContain('organization customization package');
        }
    });
});

describe('the id under another namespace is not the package: every act stays open', () => {
    it('a hand-installed package under the id (namespace orgcust) disables and deletes as any author package', async () => {
        const d = door();
        d.registry.installPackage({ id: ID, name: 'Hand-made', version: '1.0.0', type: 'module', namespace: 'orgcust' } as any, 'authored');
        const read = await call(d, `/${ID}`, 'GET');
        expect(read.response.body.data).toMatchObject({ writable: true, disableable: true, uninstallable: true });
        expect(read.response.body.data).not.toHaveProperty('admittedTypes');
        expect((await call(d, `/${ID}/disable`, 'PATCH')).response.status).toBe(200);
        const del = await call(d, `/${ID}`, 'DELETE');
        expect(del.response.status, JSON.stringify(del.response.body)).not.toBe(409);
    });
});
