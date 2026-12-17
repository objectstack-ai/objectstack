// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] ADR-0146 D3 (as amended 2026-12-09): the organization customization
 * package at its ensure door, `POST /api/v1/packages/ensure-organization-customization`.
 * The door answers the deployment's one package — id
 * `com.objectstack.organization-customization`, namespace `org_customization`
 * (declared, never derived) — creating it through `installPackage` when
 * absent (`201`) and answering it unchanged when present (`200`). And the
 * install doors' side of it: `POST /api/v1/packages` admits an export of the
 * package (the id AND its namespace), while a duplicate's target and the id
 * under any other namespace stay refused.
 *
 * The protocol primitive and the registry are REAL, as in
 * `packages-ensure-customization.test.ts`; the `package` service is a
 * recording double of `sys_packages`' `publish`.
 */

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ApiErrorSchema, EnsureOrganizationCustomizationPackageResponseSchema } from '@objectstack/spec/api';
import { ORGANIZATION_CUSTOMIZATION_NAMESPACE, ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';
import { HttpDispatcher } from '../http-dispatcher.js';

let home: string;
let priorHome: string | undefined;

beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-ensure-org-customization-'));
    process.env.OS_HOME = home;
});

afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const ctx = (executionContext: Record<string, unknown>): any => ({
    request: {},
    environmentId: 'pkg-ensure-org-customization-test',
    executionContext,
});
const ADMIN = { userId: 'u_pkg_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const READER = { userId: 'u_reader', systemPermissions: ['studio.access'] };
const TENANT_ADMIN = { userId: 'u_tenant', tenantId: 'org_a', systemPermissions: ['manage_metadata'], posture: 'TENANT_ADMIN' };
const OPERATOR = { userId: 'u_operator', systemPermissions: ['manage_metadata'], posture: 'PLATFORM_ADMIN' };

const ID = ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
const NS = ORGANIZATION_CUSTOMIZATION_NAMESPACE;
const SEGMENT = '/ensure-organization-customization';
/** The manifest the ensure door writes, as an export of it carries it. */
const EXPORTED = { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: NS };

interface Options {
    posture?: 'single' | 'isolated' | 'group';
    noProtocol?: boolean;
}

function door(options: Options = {}) {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as unknown as { logLevel: string }).logLevel = 'silent';
    const manifests = new Map<string, unknown>();
    const engine: any = { registry, find: async () => [], manifests };
    const published: any[] = [];
    const services = new Map<string, unknown>([['package', {
        publish: async ({ manifest }: { manifest: any }) => { published.push(structuredClone(manifest)); return { success: true }; },
    }]]);
    const named: Record<string, unknown> = { objectql: { registry, manifests } };
    if (!options.noProtocol) named.protocol = new ObjectStackProtocolImplementation(engine, () => services);
    if (options.posture) named.tenancy = { posture: options.posture };
    const resolve = (name: string): unknown => named[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel), registry, engine, published };
}
type Door = ReturnType<typeof door>;

const ensure = (d: Door, caller: Record<string, unknown> = ADMIN, body?: unknown, query: Record<string, unknown> = {}) =>
    d.dispatcher.handlePackages(SEGMENT, 'POST', body, query, ctx(caller)) as Promise<any>;
const install = (d: Door, body: unknown) =>
    d.dispatcher.handlePackages('', 'POST', body, {}, ctx(ADMIN)) as Promise<any>;
const ids = (d: Door) => d.registry.getAllPackages().map((p: any) => p.manifest?.id).sort();

function expectRefusal(r: any, status: number, code: string, ...phrases: string[]) {
    expect(r.response.status, JSON.stringify(r.response.body)).toBe(status);
    const error = r.response.body.error;
    expect(error.code).toBe(code);
    expect(ApiErrorSchema.safeParse(error).success).toBe(true);
    for (const phrase of phrases) expect(String(error.message)).toContain(phrase);
}

describe(`POST /api/v1/packages${SEGMENT}: creates the one package through installPackage`, () => {
    it('creates it with the declared namespace org_customization: 201, created true, writable', async () => {
        const d = door();
        const r = await ensure(d);
        expect(r.response.status, JSON.stringify(r.response.body)).toBe(201);
        expect(EnsureOrganizationCustomizationPackageResponseSchema.parse(r.response.body.data))
            .toEqual({ packageId: ID, namespace: NS, created: true, writable: true });
        expect(d.registry.getPackage(ID)?.manifest).toMatchObject(EXPORTED);
        expect(d.registry.getPackage(ID)?.source).toBe('authored');
        expect(d.registry.getPackage(ID)?.enabled).toBe(true);
        expect(d.published).toEqual([expect.objectContaining({ id: ID, namespace: NS })]);
    });

    it('a re-ensure answers it unchanged: 200, created false, nothing written', async () => {
        const d = door();
        expect((await ensure(d)).response.status).toBe(201);
        const before = structuredClone(d.registry.getPackage(ID));
        const again = await ensure(d, ADMIN, {});
        expect(again.response.status, JSON.stringify(again.response.body)).toBe(200);
        expect(again.response.body.data).toEqual({ packageId: ID, namespace: NS, created: false, writable: true });
        expect(d.published).toHaveLength(1);
        expect(d.registry.getPackage(ID)).toEqual(before);
    });

    it('concurrent ensures leave one package and one write', async () => {
        const d = door();
        const answers = await Promise.all([ensure(d), ensure(d), ensure(d)]);
        expect(answers.map((a) => a.response.status).sort()).toEqual([200, 200, 201]);
        expect(ids(d)).toEqual([ID]);
        expect(d.published).toHaveLength(1);
    });
});

describe(`POST /api/v1/packages${SEGMENT}: refusals leave nothing`, () => {
    async function leavesNothing(d: Door, act: () => Promise<any>): Promise<any> {
        const before = ids(d);
        const writes = d.published.length;
        const r = await act();
        expect(ids(d)).toEqual(before);
        expect(d.published).toHaveLength(writes);
        return r;
    }

    it('a caller without manage_metadata: 403', async () => {
        const d = door();
        const r = await leavesNothing(d, () => ensure(d, READER));
        expect(r.response.status).toBe(403);
    });

    it('a tenant administrator under a wall: 403 (one package per deployment); the platform operator passes', async () => {
        const d = door({ posture: 'isolated' });
        const r = await leavesNothing(d, () => ensure(d, TENANT_ADMIN));
        expect(r.response.status, JSON.stringify(r.response.body)).toBe(403);
        expect((await ensure(d, OPERATOR)).response.status).toBe(201);
    });

    it('a body carrying a key: 400, nothing read', async () => {
        const d = door();
        const r = await leavesNothing(d, () => ensure(d, ADMIN, { namespace: 'mine' }));
        expect(r.response.status).toBe(400);
        expect(String(r.response.body.error.message)).toContain('reads no body');
    });

    it('a query parameter: 400', async () => {
        const d = door();
        const r = await leavesNothing(d, () => ensure(d, ADMIN, undefined, { force: 'true' }));
        expect(r.response.status).toBe(400);
    });

    it('a package under the id without the namespace is never adopted: 409', async () => {
        const d = door();
        d.registry.installPackage({ ...EXPORTED, namespace: 'orgcust' } as any, 'authored');
        const r = await leavesNothing(d, () => ensure(d));
        expectRefusal(r, 409, 'RESOURCE_CONFLICT', "declares namespace 'orgcust'", 'not adopted');
    });

    it('the namespace owned by another package: 422 NAMESPACE_CONFLICT', async () => {
        const d = door();
        expect((await install(d, { manifest: { id: 'com.acme.org', name: 'Org', version: '1.0.0', type: 'module', namespace: NS } })).response.status).toBe(201);
        const r = await leavesNothing(d, () => ensure(d));
        expectRefusal(r, 422, 'NAMESPACE_CONFLICT', "'com.acme.org'");
    });

    it('no protocol service: 501, nothing created', async () => {
        const d = door({ noProtocol: true });
        const r = await leavesNothing(d, () => ensure(d));
        expect(r.response.status).toBe(501);
    });
});

describe('the install doors admit the package only as its ensure door writes it', () => {
    it('POST /packages installs an export of it (the id AND org_customization): 201, writable', async () => {
        const d = door();
        const r = await install(d, { manifest: EXPORTED });
        expect(r.response.status, JSON.stringify(r.response.body)).toBe(201);
        expect(d.registry.getPackage(ID)?.source).toBe('authored');
    });

    it('POST /packages refuses the id under another namespace: 400 INVALID_REQUEST naming the ensure door', async () => {
        const d = door();
        const r = await install(d, { manifest: { ...EXPORTED, namespace: 'orgcust' } });
        expectRefusal(r, 400, 'INVALID_REQUEST', `the id '${ID}'`, "namespace: 'org_customization'", `POST /api/v1/packages${SEGMENT}`);
        expect(d.registry.getPackage(ID)).toBeUndefined();
    });

    it('POST /packages refuses the id with no namespace (never derived): 400', async () => {
        const d = door();
        const { namespace: _ns, ...bare } = EXPORTED;
        const r = await install(d, { manifest: bare });
        expectRefusal(r, 400, 'INVALID_REQUEST', `the id '${ID}'`);
    });

    it('POST /packages refuses an install of it that asks to land disabled: 409, nothing written', async () => {
        const d = door();
        const r = await install(d, { manifest: EXPORTED, enableOnInstall: false });
        expectRefusal(r, 409, 'RESOURCE_CONFLICT', 'never installed disabled');
        expect(d.registry.getPackage(ID)).toBeUndefined();
        expect(d.published).toHaveLength(0);
    });

    it('a first install with a manifest other than the ensure door\'s is refused 400, nothing written', async () => {
        for (const manifest of [
            { ...EXPORTED, name: 'Renamed' },
            { ...EXPORTED, version: '2.0.0' },
            { ...EXPORTED, type: 'app' },
            { ...EXPORTED, dependencies: { 'com.acme.crm': '^1' } },
            { ...EXPORTED, description: 'extra key' },
        ]) {
            const d = door();
            const r = await install(d, { manifest });
            expectRefusal(r, 400, 'INVALID_REQUEST', 'installs only as its ensure door writes it');
            expect(d.registry.getPackage(ID)).toBeUndefined();
            expect(d.published).toHaveLength(0);
        }
    });

    it('an overwrite of the installed package is a manifest edit: 409, nothing changed', async () => {
        const d = door();
        expect((await ensure(d)).response.status).toBe(201);
        for (const manifest of [EXPORTED, { ...EXPORTED, name: 'Renamed', version: '9.9.9' }]) {
            const r = await install(d, { manifest, overwrite: true });
            expectRefusal(r, 409, 'RESOURCE_CONFLICT', 'manifest is fixed');
        }
        expect(d.registry.getPackage(ID)?.manifest).toMatchObject(EXPORTED);
        expect(d.published).toHaveLength(1);
    });

    it('an overwrite of a same-id package under another namespace never adopts it: 409', async () => {
        const d = door();
        d.registry.installPackage({ ...EXPORTED, name: 'Hand-made', namespace: 'orgcust' } as any, 'authored');
        const r = await install(d, { manifest: EXPORTED, overwrite: true });
        expectRefusal(r, 409, 'RESOURCE_CONFLICT', 'manifest is fixed');
        expect(d.registry.getPackage(ID)?.manifest).toMatchObject({ namespace: 'orgcust', name: 'Hand-made' });
        expect(d.published).toHaveLength(0);
    });

    it('a duplicate onto the id is refused: the target is not admitted', async () => {
        const d = door();
        expect((await install(d, { manifest: { id: 'com.acme.src', name: 'Src', version: '1.0.0', type: 'module' } })).response.status).toBe(201);
        const r = await d.dispatcher.handlePackages('/com.acme.src/duplicate', 'POST',
            { targetPackageId: ID, targetNamespace: NS }, {}, ctx(ADMIN)) as any;
        expect(r.response.status, JSON.stringify(r.response.body)).toBe(400);
        expect(String(r.response.body.error.message)).toContain(`POST /api/v1/packages${SEGMENT}`);
        expect(d.registry.getPackage(ID)).toBeUndefined();
    });
});
