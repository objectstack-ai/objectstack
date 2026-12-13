// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] The install-local door refuses an author's package that declares a
 * platform-reserved marker — a namespace `ManifestSchema.namespace` reserves
 * ("base", "system", "sys"), `scope: 'system'`, or an id under
 * `com.objectstack.` — on a caller's body (400) and on a cloud snapshot (502),
 * for the package itself and for every package a composed artifact bundles,
 * before anything is judged or written. Before, the namespace-ownership check
 * skipped the reserved namespaces ("nothing held") and such a package
 * installed. The harness is `marketplace-install-local-judges-installed-manifest.test.ts`'s.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BaseResponseSchema, ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
}

function makeC(body: unknown) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => body,
            param: () => undefined,
        },
        json,
    };
}

/** A namespace's holders, and the packages behind them, as the registry answers. */
interface RegistryState {
    owners?: Record<string, string[]>;
    packages?: Record<string, { manifest: Bag }>;
}

/** The plugin through its real lifecycle over a recorded registry; every writer the install path reaches is recorded. */
async function mount(dir: string, opts: { controlPlaneUrl?: string; registry?: RegistryState } = {}) {
    const rawApp = makeRawApp();
    const hooks = new Map<string, any>();
    const register = vi.fn(async () => undefined);
    const syncSchemas = vi.fn(async () => undefined);
    const state = opts.registry ?? {};
    const services: Record<string, any> = {
        manifest: { register },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas,
            manifests: new Map(),
            registry: {
                getAllPackages: () => [],
                getNamespaceOwners: (ns: string) => [...(state.owners?.[ns] ?? [])],
                getPackage: (id: string) => state.packages?.[id],
            },
        }),
    };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: opts.controlPlaneUrl ?? 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    register.mockClear();
    syncSchemas.mockClear();
    return {
        install: (body: unknown) => rawApp.routes.get(`POST ${ROUTE}`)!(makeC(body)),
        register,
        syncSchemas,
    };
}

/** A package's manifest fields. */
function meta(extra: Bag = {}): Bag {
    return { id: 'com.example.crm', namespace: 'crm', version: '4.0.0', type: 'app', name: 'CRM', ...extra };
}

const OBJECTS = [{ name: 'crm_lead', label: 'Lead', fields: { title: { type: 'text', label: 'Title' } } }];

/** The compiled artifact: the manifest nested once under `manifest:`, the collections beside it. */
function nestedOnce(manifestFields: Bag): Bag {
    return { manifest: manifestFields, id: manifestFields.id, version: manifestFields.version, objects: OBJECTS };
}

function serveSnapshot(manifest: unknown) {
    vi.stubEnv('OS_MARKETPLACE_PUBLIC_BASE_URL', 'off');
    vi.stubEnv('OS_CLOUD_API_KEY', 'svc-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
        JSON.stringify({ data: { manifest, version: '4.0.0', version_id: 'ver_1' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
    )));
}

let dir: string;
let savedPosture: string | undefined;
const kernels: ObjectKernel[] = [];
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-judges-installed-'));
    savedPosture = process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_TENANCY_POSTURE;
});
afterEach(async () => {
    while (kernels.length) {
        const k = kernels.pop()!;
        if (k.getState() === 'running') await k.shutdown();
    }
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = savedPosture;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

function expectNothingWritten(h: { register: { mock: { calls: unknown[] } }; syncSchemas: { mock: { calls: unknown[] } } }) {
    expect(h.register.mock.calls).toEqual([]);
    expect(h.syncSchemas.mock.calls).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
}


function expectReservedRefusal(res: { payload: any; status: number }, status: number, marker: string, value: string) {
    expect(res.status, JSON.stringify(res.payload)).toBe(status);
    expect(BaseResponseSchema.safeParse(res.payload).success).toBe(true);
    expect(envelopeViolations(res.payload)).toEqual([]);
    expect(ApiErrorSchema.safeParse(res.payload.error).success).toBe(true);
    expect(res.payload.success).toBe(false);
    expect(res.payload.error.code).toBe('INVALID_REQUEST');
    expect(res.payload.error.details?.marker).toBe(marker);
    expect(res.payload.error.message).toContain('reserved for the platform');
    expect(res.payload.error.message).toContain(value);
}

describe('[#40601] install-local refuses an author package carrying a platform-reserved marker', () => {
    for (const ns of ['sys', 'base', 'system']) {
        it(`namespace '${ns}': refused 400 INVALID_REQUEST, nothing written`, async () => {
            const h = await mount(dir);
            const res = await h.install({ manifest: { ...meta({ namespace: ns }), objects: OBJECTS } });
            expectReservedRefusal(res, 400, 'namespace', `namespace: '${ns}'`);
            expectNothingWritten(h);
        });
    }

    it("scope 'system': refused 400 INVALID_REQUEST, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: nestedOnce(meta({ scope: 'system' })) });
        expectReservedRefusal(res, 400, 'scope', "scope: 'system'");
        expectNothingWritten(h);
    });

    it("an id under 'com.objectstack.': refused 400 INVALID_REQUEST, nothing written", async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: { ...meta({ id: 'com.objectstack.crm' }), objects: OBJECTS } });
        expectReservedRefusal(res, 400, 'id', 'com.objectstack.crm');
        expectNothingWritten(h);
    });

    it('a cloud snapshot carrying one: the same refusal at 502, nothing written', async () => {
        serveSnapshot(nestedOnce(meta({ namespace: 'sys' })));
        const h = await mount(dir, { controlPlaneUrl: 'http://cloud.test' });
        const res = await h.install({ packageId: 'com.example.crm' });
        expectReservedRefusal(res, 502, 'namespace', "namespace: 'sys'");
        expectNothingWritten(h);
    });

    it('a composed artifact bundling a package that carries one: refused, nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install({
            manifest: {
                ...meta(),
                objects: OBJECTS,
                packages: [{ manifest: { id: 'com.objectstack.helper', namespace: 'helper', version: '1.0.0', type: 'module', name: 'Helper' } }],
            },
        });
        expectReservedRefusal(res, 400, 'id', 'com.objectstack.helper');
        expectNothingWritten(h);
    });

    it('lit control — the same package with its own namespace, scope and id installs as before', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: { ...meta(), objects: OBJECTS } });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.register).toHaveBeenCalledTimes(1);
    });
});
