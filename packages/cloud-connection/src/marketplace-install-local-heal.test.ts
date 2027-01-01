// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rehydrate-time restore of an installed package into an empty database, and
 * the install's question about sample rows an earlier install left behind.
 *
 * The install ledger lives under `<cwd>/.objectstack/installed-packages/` while
 * the database can be swapped out from under it (`os dev --fresh`, a deleted
 * dev.db, a `--database` switch). Rehydrate restores the package (registered,
 * tables created). [#39798, ruling 7591829901 D2 「恢复应用,不装示例」] Its
 * sample data is NOT seeded: an admin who reset the database did not ask for
 * demo rows in a language nobody chose. Pinned:
 *
 *   • all seeded objects empty  → nothing seeded; the ledger and the listing
 *                                  say `sampleDataNotLoaded: { reason: 'restored' }`,
 *                                  and the reseed door (Setup's one-click load) clears it
 *   • any surviving row         → untouched, nothing marked
 *   • explicit purge            → stays empty across restarts, nothing marked
 *   • multi-tenant mode         → left to the per-org replay
 *
 * [#39798 D1 「安装前询问」] `earlierSampleData: 'ask'` holds a first install's
 * sample load when rows an earlier install left are in scope, answering their
 * count and languages; absent (or `keep`) loads as before.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SeedLoaderRequestSchema } from '@objectstack/spec/data';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// What the (mocked) seed loader reports back, plus a call journal so tests can
// assert whether/what the healer actually seeded.
let seedResult: any = { summary: { totalInserted: 0, totalUpdated: 0, totalSkipped: 0 }, errors: [] };
let loadCalls: any[] = [];

vi.mock('@objectstack/runtime', () => ({
    SeedLoaderService: class {
        // [#34613] The real `loadStored` parses the stored request and hands it to `load`;
        // the stand-in keeps that funnel, so the request `load` records is the parsed one.
        async loadStored(raw: any) {
            return this.load(SeedLoaderRequestSchema.parse(raw));
        }
        async load(request: any) { loadCalls.push(request); return seedResult; }
        // The purge reads the loader's dependency order; these objects
        // reference nothing, so the order is the order asked.
        async buildDependencyGraph(objectNames: string[]) {
            return {
                nodes: objectNames.map((object) => ({ object, dependsOn: [], references: [] })),
                insertOrder: objectNames,
                circularDependencies: [],
            };
        }
    },
    // #3430 — the heal path records a per-source outcome for the boot banner.
    recordSeedOutcome: vi.fn(),
    // [#30281] The seed-locale producer, answering "no locale": this suite's
    // subject is not the locale (pinned in marketplace-install-local-seed-replayer.test.ts).
    resolveSeedLocaleForLoad: async () => undefined,
    appDefaultSeedLocale: () => undefined,
    describeSeedLocale: () => 'none',
}));
// Only the seed-request parse is stubbed; every other export stays the real one,
// because `@objectstack/core` reads `@objectstack/spec/data` values at module load
// (the bulk-import coercion moved there, #20919).
vi.mock('@objectstack/spec/data', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@objectstack/spec/data')>()),
    SeedLoaderRequestSchema: { parse: (x: any) => x },
}));

import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { LocalManifestSource } from './local-manifest-source.js';
import { LANDED_KEY_OBJECT, landedSeedRows } from './landed-seed-rows.fixtures.js';
import { recordSeedOutcome } from '@objectstack/runtime';
import { assertEngineDeleteDispatch } from '@objectstack/metadata-core';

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

function makeCtx(rawApp: any, services: Record<string, any>) {
    const hooks = new Map<string, any>();
    return {
        ctx: {
            hook: (e: string, h: any) => hooks.set(e, h),
            getService: (name: string) => {
                if (name === 'http-server') return { getRawApp: () => rawApp };
                const svc = services[name];
                if (svc === undefined) throw new Error(`no ${name}`);
                return svc;
            },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        },
        fire: async () => { await hooks.get('kernel:ready')?.(); },
    };
}

/** A Hono-ish context. `param` carries the :manifestId route value. */
function makeC(body: any, manifestId?: string) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: 'http://localhost:3000/api/v1/marketplace/install-local',
            raw: new Request('http://localhost:3000/x'),
            json: async () => body,
            param: (k: string) => (k === 'manifestId' ? manifestId : undefined),
            header: () => undefined,
        },
        json,
    };
}

const MANIFEST = {
    id: 'app.test.crm',
    version: '1.0.0',
    objects: [{ name: 'crm_x', fields: { name: { type: 'text' } } }],
    data: [
        { object: 'crm_x', records: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] },
        { object: 'crm_y', records: [{ id: 'c', name: 'c' }] },
    ],
};

/**
 * Services with a controllable emptiness probe. The purge deletes through the
 * `objectql` ENGINE, so that is where `delete` lives — opened with the real
 * dispatch contract. A bare `driver` service used to stand here: no kernel
 * registers one (drivers register as `driver.<name>`), and mocking it is how a
 * purge that always answered 500 stayed green.
 */
function makeServices(findRows: Record<string, any[]>) {
    return {
        manifest: { register: vi.fn() },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas: async () => undefined,
            // The rows are a seed load's, save the ones a case names 'Mine'.
            find: vi.fn(async (object: string, query?: any) => (object === LANDED_KEY_OBJECT
                ? landedSeedRows(findRows, (row) => row.name !== 'Mine').filter((row) => row.object_name === query?.where?.object_name)
                : findRows[object] ?? [])),
            delete: vi.fn(async (object: string, options?: any) => {
                const dispatch = assertEngineDeleteDispatch(options);
                if (dispatch.kind !== 'by-id') throw new Error('fake engine: the purge deletes by primary key only');
                const rows = findRows[object] ?? [];
                const at = rows.findIndex((r) => r.id === dispatch.id);
                if (at < 0) return false;
                rows.splice(at, 1);
                return true;
            }),
        }),
        metadata: {},
    };
}

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-heal-'));
    seedResult = { summary: { totalInserted: 0, totalUpdated: 0, totalSkipped: 0 }, errors: [] };
    loadCalls = [];
    vi.mocked(recordSeedOutcome).mockClear();
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.OS_MULTI_ORG_ENABLED;
    vi.restoreAllMocks();
});

/** Pre-write a ledger entry, then boot a fresh plugin so rehydrate runs. */
async function rehydrateWith(entryOverrides: Record<string, any>, findRows: Record<string, any[]>) {
    new LocalManifestSource(dir).write({
        packageId: 'pkg_1',
        versionId: 'pkgv_1',
        manifestId: MANIFEST.id,
        version: MANIFEST.version,
        manifest: MANIFEST,
        installedAt: '2026-01-01T00:00:00.000Z',
        installedBy: 'admin',
        withSampleData: false,
        ...entryOverrides,
    });
    const rawApp = makeRawApp();
    const services = makeServices(findRows);
    const { ctx, fire } = makeCtx(rawApp, services);
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await fire();
    return { rawApp, services, ctx };
}

describe('rehydrate restores an installed package without its sample data (#39798 D2)', () => {
    it('restores the package without seeding it when every seeded object is empty, and says so', async () => {
        const { ctx, rawApp } = await rehydrateWith({}, { crm_x: [], crm_y: [] });

        expect(loadCalls).toHaveLength(0);
        expect(recordSeedOutcome).not.toHaveBeenCalled();
        const entry = new LocalManifestSource(dir).read(MANIFEST.id).entry!;
        expect(entry.withSampleData).toBe(false);
        expect(entry.sampleDataNotLoaded).toEqual({ reason: 'restored' });
        expect((ctx.logger.info as any).mock.calls.some((c: any[]) => String(c[0]).includes(`restored ${MANIFEST.id}`))).toBe(true);

        // The listing answers it, so Setup can offer the load.
        const list = await rawApp.routes.get('GET /api/v1/marketplace/install-local')!(makeC({}));
        const item = list.payload?.data?.items?.find((i: any) => i.manifestId === MANIFEST.id);
        expect(item).toMatchObject({ withSampleData: false, sampleDataNotLoaded: { reason: 'restored' } });
    });

    it('the one-click load (the reseed door) loads the sample data and clears the mark', async () => {
        const { rawApp } = await rehydrateWith({}, { crm_x: [], crm_y: [] });
        seedResult = { summary: { totalInserted: 3, totalUpdated: 0, totalSkipped: 0 }, errors: [] };

        const res = await rawApp.routes.get('POST /api/v1/marketplace/install-local/:manifestId/reseed-sample-data')!(makeC({}, MANIFEST.id));

        expect(res.payload?.success).toBe(true);
        expect(loadCalls).toHaveLength(1);
        const entry = new LocalManifestSource(dir).read(MANIFEST.id).entry!;
        expect(entry.withSampleData).toBe(true);
        expect(entry.sampleDataNotLoaded).toBeUndefined();
    });

    it('does NOT reseed when any seeded object still has rows', async () => {
        await rehydrateWith({}, { crm_x: [], crm_y: [{ id: 'c' }] });
        expect(loadCalls).toHaveLength(0);
        expect(new LocalManifestSource(dir).read(MANIFEST.id).entry!.sampleDataNotLoaded).toBeUndefined();
    });

    it('does NOT resurrect explicitly purged sample data', async () => {
        await rehydrateWith({ sampleDataPurged: true }, { crm_x: [], crm_y: [] });
        expect(loadCalls).toHaveLength(0);
        expect(new LocalManifestSource(dir).read(MANIFEST.id).entry!.sampleDataNotLoaded).toBeUndefined();
    });

    it('leaves multi-tenant seeding to the per-org replay', async () => {
        process.env.OS_MULTI_ORG_ENABLED = 'true';
        await rehydrateWith({}, { crm_x: [], crm_y: [] });
        expect(loadCalls).toHaveLength(0);
    });

    it('purge → restart keeps the package empty (end to end through the endpoints)', async () => {
        // Install over an empty DB, with rows landing.
        seedResult = { summary: { totalInserted: 3, totalUpdated: 0, totalSkipped: 0 }, errors: [] };
        const rawApp = makeRawApp();
        const db: Record<string, any[]> = { crm_x: [], crm_y: [] };
        const services = makeServices(db);
        const { ctx, fire } = makeCtx(rawApp, services);
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
        await plugin.start(ctx as any);
        await fire();
        const installRes = await rawApp.routes.get('POST /api/v1/marketplace/install-local')!(
            makeC({ manifest: MANIFEST }),
        );
        expect(installRes.payload?.success).toBe(true);
        // What the (mocked) loader reported, as rows: keyed by `name`, the
        // spec's default `externalId` — these datasets declare none.
        db.crm_x.push({ id: 'row-1', name: 'a' }, { id: 'row-2', name: 'b' });
        db.crm_y.push({ id: 'row-3', name: 'c' });

        // Purge the sample data.
        const purgeRes = await rawApp.routes.get('POST /api/v1/marketplace/install-local/:manifestId/purge-sample-data')!(
            makeC({}, MANIFEST.id),
        );
        expect(purgeRes.payload?.success).toBe(true);
        expect(purgeRes.payload?.data).toMatchObject({ deleted: 3, skipped: 0, errors: 0 });
        expect(db).toEqual({ crm_x: [], crm_y: [] });
        expect(new LocalManifestSource(dir).read(MANIFEST.id).entry?.sampleDataPurged).toBe(true);

        // Restart (fresh plugin over the same ledger, DB now empty): no reseed.
        loadCalls = [];
        const rawApp2 = makeRawApp();
        const { ctx: ctx2, fire: fire2 } = makeCtx(rawApp2, makeServices({ crm_x: [], crm_y: [] }));
        const plugin2 = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
        await plugin2.start(ctx2 as any);
        await fire2();
        expect(loadCalls).toHaveLength(0);
    });

    it('install marks withSampleData=true when rows were skipped (already present)', async () => {
        // Reinstall over a database that already holds the demo rows: the
        // loader reports all-skipped. The ledger must still say the install
        // carries sample data — this was the stale-`false` quirk that made
        // older ledgers look purge-like.
        seedResult = { summary: { totalInserted: 0, totalUpdated: 0, totalSkipped: 3 }, errors: [] };
        const rawApp = makeRawApp();
        const { ctx, fire } = makeCtx(rawApp, makeServices({ crm_x: [{ id: 'a' }], crm_y: [{ id: 'c' }] }));
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
        await plugin.start(ctx as any);
        await fire();
        const installRes = await rawApp.routes.get('POST /api/v1/marketplace/install-local')!(
            makeC({ manifest: MANIFEST }),
        );
        expect(installRes.payload?.success).toBe(true);
        expect(new LocalManifestSource(dir).read(MANIFEST.id).entry?.withSampleData).toBe(true);
    });
});

/** A package shipping its sample data in two languages, keyed by `name`. */
const BILINGUAL = {
    id: 'app.test.shop',
    version: '1.0.0',
    objects: [{ name: 'shop_product', fields: { name: { type: 'text' } } }],
    data: [
        { object: 'shop_product', locale: ['en'], records: [{ name: 'Laptop' }, { name: 'Monitor' }] },
        { object: 'shop_product', locale: ['zh-CN'], records: [{ name: '笔记本电脑' }, { name: '显示器' }] },
    ],
};

describe('an install that asks first holds its sample load over an earlier install\'s rows (#39798 D1)', () => {
    async function installInto(db: Record<string, any[]>, body: Record<string, unknown>) {
        const rawApp = makeRawApp();
        const { ctx, fire } = makeCtx(rawApp, makeServices(db));
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
        await plugin.start(ctx as any);
        await fire();
        const res = await rawApp.routes.get('POST /api/v1/marketplace/install-local')!(makeC({ manifest: BILINGUAL, ...body }));
        return { res, rawApp };
    }

    it('ask + rows an earlier (English) install left: nothing loaded, the count and language answered and recorded', async () => {
        // What the uninstall kept: the English rows, plus a row a person added.
        const db = { shop_product: [{ id: 'p1', name: 'Laptop' }, { id: 'p2', name: 'Monitor' }, { id: 'p3', name: 'Mine' }] };
        const { res, rawApp } = await installInto(db, { earlierSampleData: 'ask' });

        expect(res.payload?.success).toBe(true);
        expect(loadCalls).toHaveLength(0);
        expect(res.payload?.data?.seeded).toMatchObject({
            mode: 'skipped',
            reason: 'earlier-sample-data',
            earlierSampleData: { count: 2, locales: ['en'] },
        });
        expect(db.shop_product).toHaveLength(3); // nothing deleted
        const entry = new LocalManifestSource(dir).read(BILINGUAL.id).entry!;
        expect(entry.sampleDataNotLoaded).toEqual({ reason: 'earlier-sample-data', count: 2, locales: ['en'] });

        const list = await rawApp.routes.get('GET /api/v1/marketplace/install-local')!(makeC({}));
        const item = list.payload?.data?.items?.find((i: any) => i.manifestId === BILINGUAL.id);
        // The scope holds the package's (English) rows, so it answers those, not the mark.
        expect(item).toMatchObject({ withSampleData: true });
        expect(item).not.toHaveProperty('sampleDataNotLoaded');
    });

    it.each([
        { case: 'no key (the API default, keep)', body: {} },
        { case: 'keep', body: { earlierSampleData: 'keep' } },
    ])('$case: loads beside the earlier rows, as before', async ({ body }) => {
        seedResult = { summary: { totalInserted: 2, totalUpdated: 0, totalSkipped: 0 }, errors: [] };
        const { res } = await installInto({ shop_product: [{ id: 'p1', name: 'Laptop' }] }, body);

        expect(res.payload?.success).toBe(true);
        expect(loadCalls).toHaveLength(1);
        expect(res.payload?.data?.seeded?.earlierSampleData).toBeUndefined();
        expect(new LocalManifestSource(dir).read(BILINGUAL.id).entry!.sampleDataNotLoaded).toBeUndefined();
    });

    it('ask over a database with none of its rows: loads, nothing to ask', async () => {
        seedResult = { summary: { totalInserted: 2, totalUpdated: 0, totalSkipped: 0 }, errors: [] };
        const { res } = await installInto({ shop_product: [{ id: 'p3', name: 'Mine' }] }, { earlierSampleData: 'ask' });

        expect(res.payload?.success).toBe(true);
        expect(loadCalls).toHaveLength(1);
    });

    it('ask over an installed package (an upgrade): its rows are its own current samples, replayed as always', async () => {
        new LocalManifestSource(dir).write({
            packageId: 'pkg_1', versionId: 'pkgv_1', manifestId: BILINGUAL.id, version: '0.9.0', manifest: { ...BILINGUAL, version: '0.9.0' },
            installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: true,
        });
        seedResult = { summary: { totalInserted: 0, totalUpdated: 0, totalSkipped: 2 }, errors: [] };
        const { res } = await installInto({ shop_product: [{ id: 'p1', name: 'Laptop' }, { id: 'p2', name: 'Monitor' }] }, { earlierSampleData: 'ask' });

        expect(res.payload?.success).toBe(true);
        expect(loadCalls).toHaveLength(1);
    });

    it.each([
        { case: 'a value it does not know', body: { earlierSampleData: 'clear' }, says: "must be 'ask' or 'keep'" },
        { case: 'beside an unmanaged copy', body: { earlierSampleData: 'ask', installMode: 'unmanaged' }, says: 'unmanaged copy' },
    ])('refuses $case before anything is written', async ({ body, says }) => {
        const { res } = await installInto({ shop_product: [] }, body);

        expect(res.status).toBe(400);
        expect(res.payload?.error?.code).toBe('INVALID_REQUEST');
        expect(res.payload?.error?.message).toContain(says);
        expect(loadCalls).toHaveLength(0);
        expect(new LocalManifestSource(dir).read(BILINGUAL.id).entry).toBeNull();
    });
});
