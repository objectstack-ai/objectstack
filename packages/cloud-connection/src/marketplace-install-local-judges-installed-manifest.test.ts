// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/marketplace/install-local` judges the manifest it installs.
 *
 * A package body declares its manifest once: flat (its manifest fields at the
 * top), or nested ONCE under `manifest:` beside its collections (the compiled
 * artifact). The door normalizes either to one flat body, and that flat body
 * is what registration installs. `manifest` is not a package-manifest key
 * (`ManifestSchema` is closed), so a flat body that still carries a
 * `manifest` object declares a second manifest no registration reads — and
 * the door refuses it, `PLUGIN_MANIFEST_INVALID` (400 inline, 502 for a cloud
 * snapshot), before any judgement of the package and before any write.
 *
 * Pinned, each refusal with its zero-write evidence (no register, no schema
 * sync, no ledger entry), on the judges that decide a managed install — the
 * permitted install modes and the writable-holder refusal — on both sources
 * and over a real engine; and the lit controls: a flat body and a body nested
 * once still install, judged as before.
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
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { LocalManifestSource } from './local-manifest-source.js';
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

/** A body whose manifest itself carries a further `manifest` object. */
function declaredTwice(manifestFields: Bag, inner: Bag): Bag {
    return nestedOnce({ ...manifestFields, manifest: inner });
}

function serveSnapshot(manifest: unknown) {
    vi.stubEnv('OS_MARKETPLACE_PUBLIC_BASE_URL', 'off');
    vi.stubEnv('OS_CLOUD_API_KEY', 'svc-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
        JSON.stringify({ data: { manifest, version: '4.0.0', version_id: 'ver_1' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
    )));
}

function expectManifestRefusal(res: { payload: any; status: number }, status: number) {
    expect(res.status, JSON.stringify(res.payload)).toBe(status);
    expect(BaseResponseSchema.safeParse(res.payload).success).toBe(true);
    expect(envelopeViolations(res.payload)).toEqual([]);
    expect(ApiErrorSchema.safeParse(res.payload.error).success).toBe(true);
    expect(res.payload.success).toBe(false);
    expect(res.payload.error.code).toBe('PLUGIN_MANIFEST_INVALID');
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

describe('the install door judges the manifest it installs — a body that declares its manifest twice is refused', () => {
    it('the permitted install modes: refused 400, nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: declaredTwice(meta({ installModes: ['unmanaged'] }), {}) });
        expectManifestRefusal(res, 400);
        expect(res.payload.error.message).toContain('`manifest`');
        expectNothingWritten(h);
    });

    it('the writable holder of the namespace: refused 400, nothing written', async () => {
        const h = await mount(dir, {
            registry: {
                owners: { crm: ['com.example.crm-copy'] },
                packages: { 'com.example.crm-copy': { manifest: { id: 'com.example.crm-copy', namespace: 'crm' } } },
            },
        });
        const res = await h.install({ manifest: declaredTwice(meta(), { namespace: 'crm_other' }) });
        expectManifestRefusal(res, 400);
        expectNothingWritten(h);
    });

    it('a cloud snapshot: the same refusal at 502, nothing written', async () => {
        serveSnapshot(declaredTwice(meta({ installModes: ['unmanaged'] }), {}));
        const h = await mount(dir, { controlPlaneUrl: 'http://cloud.test' });
        const res = await h.install({ packageId: 'com.example.crm' });
        expectManifestRefusal(res, 502);
        expectNothingWritten(h);
    });

    it('lit control — a flat body is judged and installed as before', async () => {
        const h = await mount(dir);
        const refused = await h.install({ manifest: { ...meta({ installModes: ['unmanaged'] }), objects: OBJECTS } });
        expect(refused.status, JSON.stringify(refused.payload)).toBe(422);
        expect(refused.payload.error.code).toBe('INSTALL_MODE_NOT_PERMITTED');
        const res = await h.install({ manifest: { ...meta(), objects: OBJECTS } });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.register).toHaveBeenCalledTimes(1);
    });

    it('lit control — a body nested once is judged on its manifest and installed as before', async () => {
        const h = await mount(dir);
        const refused = await h.install({ manifest: nestedOnce(meta({ installModes: ['unmanaged'] })) });
        expect(refused.status, JSON.stringify(refused.payload)).toBe(422);
        expect(refused.payload.error.code).toBe('INSTALL_MODE_NOT_PERMITTED');
        const res = await h.install({ manifest: nestedOnce(meta()) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.register).toHaveBeenCalledTimes(1);
    });
});

describe('over a real engine, a body that declares its manifest twice registers nothing', () => {
    async function bootPlugin() {
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
        kernels.push(kernel);
        await kernel.use(new ObjectQLPlugin());
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        ql.registry.logLevel = 'silent';
        const rawApp = makeRawApp();
        const hooks = new Map<string, () => Promise<void>>();
        const services: Record<string, unknown> = {
            manifest: kernel.getService('manifest'),
            auth: installerAuthService(),
            objectql: withInstallerGrants({
                convertPackageBodyForward: (body: unknown) => ql.convertPackageBodyForward(body),
                registry: ql.registry,
                get manifests() { return (ql as unknown as { manifests: Map<string, unknown> }).manifests; },
                syncSchemas: async () => undefined,
            }),
        };
        const ctx = {
            hook: (e: string, h: () => Promise<void>) => hooks.set(e, h),
            getService: (name: string) => {
                if (name === 'http-server') return { getRawApp: () => rawApp };
                if (!(name in services)) throw new Error(`no ${name}`);
                return services[name];
            },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        };
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
        const p = plugin as unknown as Record<string, unknown>;
        p.bindArtifactHandlers = async () => undefined;
        p.applySideEffects = async () => ({ translationsLoaded: 0, seeded: { mode: 'none' } });
        await plugin.start(ctx as never);
        await hooks.get('kernel:ready')?.();
        const install = (body: Bag) => rawApp.routes.get(`POST ${ROUTE}`)!(makeC(body));
        return { ql, install };
    }

    const twice = (inner: Bag) => ({
        manifest: { manifest: { id: 'com.qa.twice', name: 'twice', version: '1.0.0', type: 'app', namespace: 'qa_twice', installModes: ['unmanaged'], manifest: inner } },
    });

    it('a managed install the package does not permit: refused 400, the registry holds nothing under its namespace', async () => {
        const { ql, install } = await bootPlugin();
        const res = await install(twice({}));
        expectManifestRefusal(res, 400);
        expect(ql.registry.getPackage('com.qa.twice')).toBeUndefined();
        expect(ql.registry.getNamespaceOwners('qa_twice')).toEqual([]);
        expect(new LocalManifestSource(dir).list().entries).toEqual([]);
    });

    it('lit control — the same package declared once is refused by its install modes, and once permitted installs under its namespace', async () => {
        const { ql, install } = await bootPlugin();
        const once = (installModes: string[]) => ({
            manifest: { manifest: { id: 'com.qa.once', name: 'once', version: '1.0.0', type: 'app', namespace: 'qa_once', installModes } },
        });
        const refused = await install(once(['unmanaged']));
        expect(refused.status, JSON.stringify(refused.payload)).toBe(422);
        expect(refused.payload.error.code).toBe('INSTALL_MODE_NOT_PERMITTED');
        const res = await install(once(['managed']));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(ql.registry.getNamespaceOwners('qa_once')).toEqual(['com.qa.once']);
    });
});
