// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] `POST /api/v1/packages` refuses an author's package that declares a
 * platform-reserved marker: a namespace `ManifestSchema.namespace` reserves
 * ("base", "system", "sys") or an id under `com.objectstack.`. A platform
 * package loads in-process and never reaches this door, so the marker would
 * only make readers take the author's package for the platform's.
 *
 * (`scope: 'system'` is refused here already, by the install manifest's own
 * declaration — §9 of `packages-install-body-contract.test.ts`.)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The door reaches this through a lazy `import()`; its first load is paid at
// collection, never inside a clocked `it`.
import '@objectstack/metadata';
import { SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { HttpDispatcher } from '../http-dispatcher.js';

const PKG_ADMIN = () => ({
    request: {},
    executionContext: {
        userId: 'u_pkg_admin',
        systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'],
    },
}) as any;

let home: string;
let priorHome: string | undefined;

beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-install-reserved-'));
    process.env.OS_HOME = home;
});

afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

function door() {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as any).logLevel = 'silent';
    const kernel: any = {
        getService: (name: string) => (name === 'objectql' ? Promise.resolve({ registry }) : null),
        context: { getService: () => null },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const install = (body: unknown) => dispatcher.handlePackages('', 'POST', body, {}, PKG_ADMIN());
    return { registry, install };
}

const authored = (over: Record<string, unknown> = {}) => ({
    id: 'com.acme.helpdesk',
    name: 'Helpdesk',
    namespace: 'helpdesk',
    version: '1.0.0',
    type: 'app',
    ...over,
});

function expectReserved(result: any, marker: 'namespace' | 'id', value: string) {
    expect(result.handled).toBe(true);
    expect(result.response?.status, JSON.stringify(result.response?.body)).toBe(400);
    expect(result.response?.body?.success).toBe(false);
    const error = result.response?.body?.error;
    expect(error?.code).toBe('INVALID_REQUEST');
    expect(String(error?.message)).toContain('reserved for the platform');
    expect(String(error?.message)).toContain(value);
    expect(String(error?.message)).toContain('Nothing was installed.');
    expect(JSON.stringify(error)).toContain(`"marker":"${marker}"`);
}

describe('[#40601] POST /api/v1/packages refuses an author package carrying a platform-reserved marker', () => {
    for (const ns of ['sys', 'base', 'system']) {
        it(`namespace '${ns}' → 400 INVALID_REQUEST naming the marker, nothing installed`, async () => {
            const { registry, install } = door();
            const m = authored({ id: `com.acme.ns-${ns}`, namespace: ns });
            const r = await install({ manifest: m });
            expectReserved(r, 'namespace', `namespace: '${ns}'`);
            expect(registry.getPackage(m.id)).toBeUndefined();
        });
    }

    it("an id under 'com.objectstack.' → 400 INVALID_REQUEST naming the id, nothing installed (bare form too)", async () => {
        const { registry, install } = door();
        const m = authored({ id: 'com.objectstack.helpdesk' });
        expectReserved(await install({ manifest: m }), 'id', 'com.objectstack.helpdesk');
        expectReserved(await install(m), 'id', 'com.objectstack.helpdesk');
        expect(registry.getPackage(m.id)).toBeUndefined();
    });

    it('CONTROL: the same package with its own namespace and id installs (201)', async () => {
        const { registry, install } = door();
        const r = await install({ manifest: authored() });
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(201);
        expect(registry.getPackage('com.acme.helpdesk')).toBeDefined();
    });

    it("CONTROL: a platform base's paired customization package installs (201) — its id is the base's, not the author's", async () => {
        // Workbench is a `scope: 'project'` platform app the ensure door pairs
        // (ADR-0146 D3); the pair is how an administrator's customization of it
        // moves to another environment, and it arrives through this door.
        const { registry, install } = door();
        registry.installPackage({ id: 'com.objectstack.workbench', name: 'Workbench', version: '1.0.0', type: 'app', namespace: 'workbench', scope: 'project' } as any, 'code');
        const pair = { id: 'com.objectstack.workbench.custom', name: 'Workbench (custom)', version: '0.1.0', type: 'module', namespace: 'workbench_custom', dependencies: { 'com.objectstack.workbench': '^1' } };
        const r = await install({ manifest: pair });
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(201);
        expect(registry.getPackage(pair.id)).toBeDefined();
    });

    it("'com.objectstack.custom' → 400 naming the id: its base 'com.objectstack' is not a platform package, so the pair exemption does not reach it", async () => {
        const { registry, install } = door();
        registry.installPackage({ id: 'com.objectstack', name: 'Look-alike', version: '1.0.0', type: 'app', namespace: 'objectstack', scope: 'project' } as any, 'code');
        const m = { id: 'com.objectstack.custom', name: 'Look-alike (custom)', version: '0.1.0', type: 'module', namespace: 'objectstack_custom', dependencies: { 'com.objectstack': '^1' } };
        expectReserved(await install({ manifest: m }), 'id', 'com.objectstack.custom');
        expect(registry.getPackage(m.id)).toBeUndefined();
    });

    it('the pair of an authored base under the prefix → 400 naming the id: an author cannot mint the base and then its pair', async () => {
        const { registry, install } = door();
        registry.installPackage({ id: 'com.objectstack.helpdesk', name: 'Helpdesk', version: '1.0.0', type: 'app', namespace: 'helpdesk', scope: 'project' } as any, 'authored');
        const pair = { id: 'com.objectstack.helpdesk.custom', name: 'Helpdesk (custom)', version: '0.1.0', type: 'module', namespace: 'helpdesk_custom', dependencies: { 'com.objectstack.helpdesk': '^1' } };
        expectReserved(await install({ manifest: pair }), 'id', 'com.objectstack.helpdesk.custom');
        expect(registry.getPackage(pair.id)).toBeUndefined();
    });

    it("CONTROL: an id that only resembles the prefix ('com.objectstacks.x', 'com.acme.objectstack') installs", async () => {
        const { install } = door();
        for (const id of ['com.objectstacks.helpdesk', 'com.acme.objectstack']) {
            const r = await install({ manifest: authored({ id, namespace: id.endsWith('stack') ? 'acme_os' : 'oss_help' }) });
            expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(201);
        }
    });
});

/** The composed door over a REAL protocol primitive and registry, its `sys_packages` publish recorded. */
function protocolDoor() {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as any).logLevel = 'silent';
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
    const dispatcher = new HttpDispatcher(kernel);
    const install = (body: unknown) => dispatcher.handlePackages('', 'POST', body, {}, PKG_ADMIN());
    return { registry, install, published };
}

describe('[#40601] POST /api/v1/packages judges the namespace the package ends up holding', () => {
    for (const ns of ['sys', 'base', 'system']) {
        it(`id 'com.acme.${ns}' with no namespace declared → 400 INVALID_REQUEST naming namespace '${ns}', nothing installed or persisted`, async () => {
            const { registry, install, published } = protocolDoor();
            const { namespace: _none, ...m } = authored({ id: `com.acme.${ns}` });
            const r: any = await install({ manifest: m });
            expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(400);
            expect(r.response?.body?.error?.code).toBe('INVALID_REQUEST');
            expect(String(r.response?.body?.error?.message)).toContain(`namespace: '${ns}'`);
            expect(String(r.response?.body?.error?.message)).toContain('Nothing was installed.');
            expect(registry.getPackage(m.id)).toBeUndefined();
            expect(published).toEqual([]);
        });
    }

    it('CONTROL: an id whose default namespace is not reserved installs with it (201)', async () => {
        const { registry, install, published } = protocolDoor();
        const { namespace: _none, ...m } = authored({ id: 'com.acme.helpdesk' });
        const r: any = await install({ manifest: m });
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(201);
        expect((registry.getPackage(m.id)?.manifest as { namespace?: string }).namespace).toBe('helpdesk');
        expect(published).toHaveLength(1);
    });
});
