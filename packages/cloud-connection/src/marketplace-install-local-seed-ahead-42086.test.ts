// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42086] The install door hands the seed load the packages this environment
// loads AHEAD of the one it installs (ruling 7865226946): the shared
// `seed-datasets` list's entries before that package's slot. The loader then
// refuses a record whose key one of them writes with a value that does not
// settle, naming both packages, and the earlier value stays; that refusal is
// pinned at the loader (`packages/metadata-protocol/src/seed-loader-cross-package-42086.test.ts`).
// This file pins the door: what `ahead` it hands, on an install after another
// package, on the first install, on a reinstall (an upgrade keeps its slot), and
// on the per-organization replay (the whole list, nothing ahead).
//
// Real plugin, real routes, real ledger on a temp dir, a kernel-faithful
// registry; only `SeedLoaderService`'s load is substituted, so the request it
// is handed can be read. `datasetsAhead` is the real one.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SeedLoaderRequestSchema } from '@objectstack/spec/data';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

let storedCalls: any[] = [];
const seedResult = { summary: { totalInserted: 1, totalUpdated: 0, totalSkipped: 0 }, errors: [] };

vi.mock('@objectstack/runtime', async () => {
    const real = await vi.importActual<any>('@objectstack/metadata-protocol');
    return {
        SeedLoaderService: class {
            static datasetsAhead = real.SeedLoaderService.datasetsAhead;
            async loadStored(raw: any) {
                storedCalls.push(raw);
                return this.load(SeedLoaderRequestSchema.parse(raw));
            }
            async load(_request?: unknown) { return seedResult; }
        },
        recordSeedOutcome: vi.fn(),
        resolveSeedLocaleForLoad: async () => undefined,
        appDefaultSeedLocale: () => undefined,
        describeSeedLocale: () => 'none',
    };
});
vi.mock('@objectstack/spec/data', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@objectstack/spec/data')>()),
    SeedLoaderRequestSchema: { parse: (x: any) => x },
}));

import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { declareInstallerPlatformOwner, installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Handler = (c: any) => Promise<any>;

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
}

function makeCtx(rawApp: any, services: Record<string, any>, posture: string) {
    const hooks = new Map<string, any>();
    const registry = new Map<string, any>();
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            if (name === 'tenancy') return { posture };
            if (registry.has(name)) return registry.get(name);
            const svc = services[name];
            if (svc === undefined) throw new Error(`[Kernel] Service '${name}' not found.`);
            return svc;
        },
        registerService: (name: string, svc: unknown) => {
            if (registry.has(name) || services[name] !== undefined) throw new Error(`Service '${name}' already registered`);
            registry.set(name, svc);
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    return { ctx, registry, fire: async () => { await hooks.get('kernel:ready')?.(); } };
}

function makeC(body: any) {
    return {
        req: {
            url: 'http://localhost:3000/api/v1/marketplace/install-local',
            raw: new Request('http://localhost:3000/x'),
            json: async () => body,
            param: () => undefined,
            header: () => undefined,
        },
        json: vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 })),
    };
}

const pkg = (id: string, n: number) => ({
    id,
    version: '1.0.0',
    objects: [{ name: 'crm_x', fields: { name: { type: 'text' }, n: { type: 'number' } } }],
    data: [{ object: 'crm_x', mode: 'upsert', records: [{ name: 'e', n }] }],
});
const BASE = pkg('app.test.base', 10);
const ADDON = pkg('app.test.addon', 20);

const SERVICES = () => ({
    manifest: { register: vi.fn() },
    auth: installerAuthService(),
    objectql: withInstallerGrants({ syncSchemas: async () => undefined, find: vi.fn(async () => []) }),
    metadata: {},
});

const OLD_POSTURE = process.env.OS_TENANCY_POSTURE;
let dir: string;
let restoreOwner: () => void;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-ahead-'));
    storedCalls = [];
    process.env.OS_TENANCY_POSTURE = 'single';
    restoreOwner = declareInstallerPlatformOwner();
});
afterEach(() => {
    restoreOwner();
    rmSync(dir, { recursive: true, force: true });
    if (OLD_POSTURE === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = OLD_POSTURE;
});

async function harness() {
    const rawApp = makeRawApp();
    const h = makeCtx(rawApp, SERVICES(), 'single');
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(h.ctx as any);
    await h.fire();
    const install = async (manifest: any) =>
        rawApp.routes.get('POST /api/v1/marketplace/install-local')!(makeC({ manifest }));
    return { ...h, install };
}

const recordsOf = (datasets: any[]) => datasets.map((d) => d.records[0].n);

describe('[#42086] install-local hands the seed load the packages ahead of the one it installs', () => {
    it('the first install has nothing ahead', async () => {
        const { install } = await harness();
        await install(BASE);
        expect(storedCalls).toHaveLength(1);
        expect(storedCalls[0].ahead).toEqual([]);
    });

    it("a second package's install has the first package's datasets ahead (the clash the loader refuses)", async () => {
        const { install } = await harness();
        await install(BASE);
        await install(ADDON);
        expect(storedCalls).toHaveLength(2);
        expect(recordsOf(storedCalls[1].seeds)).toEqual([20]);
        expect(recordsOf(storedCalls[1].ahead)).toEqual([10]);
    });

    it('a reinstall of the first package keeps its slot: the later package is not ahead of it', async () => {
        const { install } = await harness();
        await install(BASE);
        await install(ADDON);
        await install({ ...BASE, version: '1.0.1' });
        expect(storedCalls).toHaveLength(3);
        expect(recordsOf(storedCalls[2].seeds)).toEqual([10]);
        expect(storedCalls[2].ahead).toEqual([]);
    });

    it('the per-organization replay loads the whole list and has nothing ahead', async () => {
        const { install, registry } = await harness();
        await install(BASE);
        await install(ADDON);
        const replayer = registry.get('seed-replayer');
        expect(typeof replayer).toBe('function');
        storedCalls = [];
        await replayer('org_replay_42086');
        expect(storedCalls).toHaveLength(1);
        expect(recordsOf(storedCalls[0].seeds)).toEqual([10, 20]);
        expect(storedCalls[0].ahead).toEqual([]);
    });
});
