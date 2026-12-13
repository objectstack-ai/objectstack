// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] `POST /api/v1/packages/:id/duplicate` mints the copy's package
 * record through the install primitive (`installPackage`), with the id and
 * namespace the caller wrote (`targetPackageId`, `targetNamespace`). The
 * primitive asks the platform-reserved-marker predicate, so a copy into a
 * platform-reserved namespace ("base", "system", "sys") or an id under
 * `com.objectstack.` is refused `400 INVALID_REQUEST` naming the marker, and
 * no copy is installed or persisted.
 *
 * ## The harness
 *
 * The protocol primitive and the registry are REAL
 * (`ObjectStackProtocolImplementation` over a `SchemaRegistry`), as in
 * `packages-ensure-customization.test.ts`, so the refusal under test is the
 * one production throws. The `package` service records `sys_packages`'
 * `publish`, so "nothing persisted" is counted.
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
import { HttpDispatcher } from '../http-dispatcher.js';

let home: string;
let priorHome: string | undefined;

beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-duplicate-reserved-'));
    process.env.OS_HOME = home;
});

afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const ADMIN = {
    request: {},
    environmentId: 'pkg-duplicate-reserved-test',
    executionContext: { userId: 'u_pkg_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
} as any;

/** The composed door over a real protocol and registry. */
function door() {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as unknown as { logLevel: string }).logLevel = 'silent';
    const manifests = new Map<string, unknown>();
    const engine: any = { registry, find: async () => [], manifests };
    const published: any[] = [];
    const services = new Map<string, unknown>([
        ['package', { publish: async ({ manifest }: { manifest: any }) => { published.push(structuredClone(manifest)); return { success: true }; } }],
    ]);
    const protocol = new ObjectStackProtocolImplementation(engine, () => services);
    const named: Record<string, unknown> = { objectql: { registry, manifests }, protocol };
    const resolve = (name: string): unknown => named[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel), registry, published };
}

type Door = ReturnType<typeof door>;

const SOURCE = { id: 'com.acme.notes', name: 'Notes', version: '1.0.0', type: 'app', namespace: 'notes' };

/** The door with a writable base installed through `POST /packages`. */
async function withSource(): Promise<Door> {
    const d = door();
    const r = await d.dispatcher.handlePackages('', 'POST', { manifest: SOURCE }, {}, ADMIN) as any;
    expect(r.response.status, JSON.stringify(r.response.body)).toBe(201);
    return d;
}

const duplicate = (d: Door, body: Record<string, unknown>) =>
    d.dispatcher.handlePackages(`/${SOURCE.id}/duplicate`, 'POST', body, {}, ADMIN) as Promise<any>;

/**
 * The refusal comes first from `duplicatePackage`'s own check, beside the pair
 * rule (the install primitive asks the same predicate behind it). This door
 * answers it through the shared thrown-error resolver, which keeps the
 * sentence and drops the carrier's `details`, so the marker is read from the
 * message here; the `details` are pinned at the install door and on the verb
 * (`protocol-duplicate-platform-reserved-markers.test.ts`).
 */
function expectReserved(r: any, phrase: string) {
    expect(r.handled).toBe(true);
    expect(r.response.status, JSON.stringify(r.response.body)).toBe(400);
    expect(r.response.body.success).toBe(false);
    const error = r.response.body.error;
    expect(error.code).toBe('INVALID_REQUEST');
    expect(ApiErrorSchema.safeParse(error).success).toBe(true);
    expect(String(error.message)).toContain('reserved for the platform');
    expect(String(error.message)).toContain(phrase);
    expect(String(error.message)).toContain('Nothing was installed.');
}

describe('[#40601] POST /api/v1/packages/:id/duplicate refuses a copy carrying a platform-reserved marker', () => {
    for (const ns of ['sys', 'base', 'system']) {
        it(`targetNamespace '${ns}' → 400 INVALID_REQUEST naming the marker, no copy installed or persisted`, async () => {
            const d = await withSource();
            const writes = d.published.length;
            const target = `com.acme.notes-${ns}`;
            expectReserved(await duplicate(d, { targetPackageId: target, targetNamespace: ns }), `namespace: '${ns}'`);
            expect(d.registry.getPackage(target)).toBeUndefined();
            expect(d.published).toHaveLength(writes);
        });
    }

    it("targetPackageId under 'com.objectstack.' → 400 INVALID_REQUEST naming the id, no copy installed or persisted", async () => {
        const d = await withSource();
        const writes = d.published.length;
        const target = 'com.objectstack.notes';
        expectReserved(await duplicate(d, { targetPackageId: target, targetNamespace: 'notes_copy' }), `the id '${target}'`);
        expect(d.registry.getPackage(target)).toBeUndefined();
        expect(d.published).toHaveLength(writes);
    });

    it('CONTROL: the same copy under its own id and namespace is made (200)', async () => {
        const d = await withSource();
        const r = await duplicate(d, { targetPackageId: 'com.acme.notes-copy', targetNamespace: 'notes_copy' });
        expect(r.response.status, JSON.stringify(r.response.body)).toBe(200);
        expect(d.registry.getPackage('com.acme.notes-copy')?.manifest).toMatchObject({ id: 'com.acme.notes-copy', namespace: 'notes_copy' });
    });
});
