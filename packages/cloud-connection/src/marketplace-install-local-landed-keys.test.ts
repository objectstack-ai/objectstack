// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34405, #31021] install-local's seed loads keep, and honour, the record of
 * which seed rows landed in the organization they seed (`sys_seed_landed_key`).
 *
 * The loader's guard (`SeedLoaderService` option `landedKeys`) records every
 * keyed row an `ignore` or `upsert` dataset lands and, in `'honour'` mode, does
 * not insert again a recorded row that is now gone: a person removed it. In
 * `'reseed'` mode it records the same and inserts every missing row. This door
 * built its loader without the option, so it neither read nor wrote the
 * record: a sample row a tenant deleted came back on the next reinstall,
 * upgrade, restart heal or per-organization replay.
 *
 * Real here: `SeedLoaderService` (`@objectstack/runtime`), over a faithful
 * in-memory engine that registers `sys_seed_landed_key` the way
 * `@objectstack/platform-objects` does. Each pin runs on a flat bundle (one
 * top-level `data`) and on a composed one (`packages[]`, the seed datasets in
 * each package body), which must behave the same.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The first load of the runtime's dist paid at module top, never inside a
// clocked `it` (`scripts/check-test-source-alias.mjs`): the plugin reaches the
// seed loader through a dynamic `import()`.
import '@objectstack/runtime';
import { assertEngineDeleteDispatch } from '@objectstack/metadata-core';
import { LocalManifestSource } from './local-manifest-source.js';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { INSTALLER_ORGANIZATION, installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Row = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';
const LEDGER = 'sys_seed_landed_key';
const ORG = INSTALLER_ORGANIZATION.id;

/**
 * `where` as it is spelled here: field equality, and `$in`. A combinator or any
 * other value operator is REFUSED rather than answered, so a shape this double
 * does not implement can never read as a match or a miss.
 */
function rowMatches(row: Row, where: Record<string, unknown> = {}): boolean {
    return Object.entries(where).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`engine double: unsupported combinator ${k}`);
        // The purge asks about rows by id, in batches.
        if (v !== null && typeof v === 'object' && Object.keys(v).join() === '$in') return (v as { $in: unknown[] }).$in.includes(row[k]);
        if (v !== null && typeof v === 'object') {
            throw new Error(`engine double: unsupported value operator on ${k}: ${JSON.stringify(v)}`);
        }
        return (row[k] ?? null) === (v ?? null);
    });
}

/**
 * A faithful in-memory engine: `where` filters, ids minted on insert. `store`
 * outlives a boot. Every dataset here is `ignore` (create-only), and a
 * person's deletion is a direct edit of `store`, so no load here writes
 * anything but an insert (the owner stamp asks `update` and skips an engine
 * without one; the rows have no owner column anyway). `delete` is the purge's:
 * by primary key, under the real dispatch contract.
 */
function createEngine(store: Record<string, Row[]>) {
    let next = 0;
    const engine: any = {
        syncSchemas: async () => undefined,
        async find(object: string, query?: any) {
            let rows = (store[object] ?? []).filter((r) => rowMatches(r, query?.where));
            if (typeof query?.limit === 'number') rows = rows.slice(0, query.limit);
            return rows.map((r) => ({ ...r }));
        },
        async insert(object: string, data: any) {
            const mint = (d: Row) => ({ id: d.id ?? `gen_${object}_${++next}`, created_at: new Date().toISOString(), ...d });
            const rows = Array.isArray(data) ? data.map(mint) : [mint(data)];
            (store[object] ??= []).push(...rows);
            return Array.isArray(data) ? rows.map((r) => ({ ...r })) : { ...rows[0] };
        },
        async delete(object: string, options?: any) {
            const dispatch = assertEngineDeleteDispatch(options);
            if (dispatch.kind !== 'by-id') throw new Error('engine double: the purge deletes by primary key only');
            const table = store[object] ?? [];
            const at = table.findIndex((r) => r.id === String(dispatch.id));
            if (at < 0) return false;
            table.splice(at, 1);
            return true;
        },
        async count(object: string, query?: any) {
            return (await engine.find(object, query)).length;
        },
        async aggregate() {
            return [];
        },
    };
    return engine;
}

const objectDef = (name: string) => ({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } });

/** The objects the metadata service answers: the packages' own, the organization and the landed-key record. */
const METADATA_OBJECTS: Record<string, any> = {
    lk_account: objectDef('lk_account'),
    lk_order: objectDef('lk_order'),
    sys_organization: { name: 'sys_organization', systemFields: { tenant: false }, fields: { name: { type: 'text' }, slug: { type: 'text' } } },
    [LEDGER]: {
        name: LEDGER,
        fields: {
            object_name: { type: 'text' },
            seed_key: { type: 'textarea' },
            organization_id: { type: 'lookup', reference: 'sys_organization' },
        },
    },
};

const ACCOUNTS = (withUpgradeRow: boolean) => ({
    object: 'lk_account',
    externalId: 'name',
    records: [{ name: 'Acme' }, { name: 'Globex' }, ...(withUpgradeRow ? [{ name: 'Initech' }] : [])],
});
const ORDERS = { object: 'lk_order', externalId: 'name', records: [{ name: 'SO-1' }, { name: 'SO-2' }] };

/** A flat bundle: one top-level `data`. v2 adds a row to the seed. */
const flat = (version: '1.0.0' | '2.0.0') => ({
    id: 'com.example.lkflat',
    name: 'Landed keys flat',
    version,
    type: 'app',
    objects: [objectDef('lk_account'), objectDef('lk_order')],
    data: [ACCOUNTS(version === '2.0.0'), ORDERS],
});

/** A composed bundle: `packages[]`, the datasets in each package body, no top-level `data`. v2 adds a row to the seed. */
const composed = (version: '1.0.0' | '2.0.0') => ({
    id: 'com.example.lksuite',
    name: 'Landed keys suite',
    version,
    type: 'app',
    packages: [
        {
            manifest: {
                id: 'com.example.lksuite.o2c', name: 'o2c', version, type: 'module',
                dependencies: { 'com.example.lksuite.core': '*' },
                objects: [objectDef('lk_order')],
                data: [ORDERS],
            },
        },
        {
            manifest: {
                id: 'com.example.lksuite.core', name: 'core', version, type: 'module',
                objects: [objectDef('lk_account')],
                data: [ACCOUNTS(version === '2.0.0')],
            },
        },
    ],
});

function makeC(reqBody: any, manifestId?: string) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => reqBody,
            param: (k: string) => (k === 'manifestId' ? manifestId : undefined),
            header: () => undefined,
            query: () => undefined,
        },
        json,
    };
}

let dir: string;
let store: Record<string, Row[]>;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-landed-keys-'));
    // The `single` posture's Default Organization, the sole one: the loads seed it.
    store = { sys_organization: [{ id: ORG, slug: 'default', name: 'Default' }] };
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

/**
 * One runtime over the ledger directory and `store`: a fresh plugin, booted
 * through `kernel:ready` (so a second boot is a restart over the same
 * database, its rehydrate and heal included). `posture: 'isolated'` puts the
 * organization wall in force, the session's active organization the one the
 * install seeds.
 */
async function boot(opts: { posture?: 'single' | 'isolated' } = {}) {
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const auth = installerAuthService();
    const services: Record<string, any> = {
        manifest: { register: vi.fn() },
        auth: {
            api: {
                getSession: async () => ({
                    ...(await auth.api.getSession()),
                    session: opts.posture === 'isolated' ? { activeOrganizationId: ORG } : {},
                }),
            },
        },
        objectql: withInstallerGrants(createEngine(store)),
        metadata: {
            getObject: async (name: string) => METADATA_OBJECTS[name],
            listObjects: async () => Object.values(METADATA_OBJECTS),
            get: async (_type: string, name: string) => METADATA_OBJECTS[name],
            list: async () => [],
        },
        ...(opts.posture ? { tenancy: { posture: opts.posture } } : {}),
    };
    const hooks = new Map<string, any>();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        registerService: (name: string, svc: unknown) => { services[name] = svc; },
        logger,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    const install = async (manifest: unknown) => {
        const res = await routes.get(`POST ${ROUTE}`)!(makeC({ manifest }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        return res;
    };
    const reseed = (manifestId: string) => routes.get(`POST ${ROUTE}/:manifestId/reseed-sample-data`)!(makeC({}, manifestId));
    const purge = (manifestId: string) => routes.get(`POST ${ROUTE}/:manifestId/purge-sample-data`)!(makeC({}, manifestId));
    /** The per-organization replayer this door registered (no other plugin registers one here). */
    const replayer = () => services['seed-replayer'] as (orgId: string, options?: { userId?: string; reseed?: boolean }) => Promise<any>;
    return { plugin, ctx, install, reseed, purge, replayer, logger };
}

/** The seed rows of `object` in `org`, by name. */
const names = (object: string, org: string = ORG) =>
    (store[object] ?? []).filter((r) => r.organization_id === org).map((r) => r.name).sort();
/** The landed-key record of `org`, as `object:name` pairs. */
const landed = (org: string = ORG) =>
    (store[LEDGER] ?? [])
        .filter((r) => r.organization_id === org)
        .map((r) => `${r.object_name}:${(JSON.parse(r.seed_key) as Array<[string, string]>).map(([, v]) => v).join('|')}`)
        .sort();
/** [#47863] The packages whose samples `org` purged. */
const purges = (org: string = ORG) =>
    (store[LEDGER] ?? [])
        .filter((r) => r.organization_id === org && r.object_name === LEDGER)
        .map((r) => (JSON.parse(r.seed_key) as Array<[string, string]>)[0][1]);
/** A person deletes the seed row `name` of `object` in `org`. */
const removeRow = (object: string, name: string, org: string = ORG) => {
    store[object] = (store[object] ?? []).filter((r) => !(r.name === name && r.organization_id === org));
};

/**
 * What a boot recorded for `manifestId` on the kernel's `seed-summary`, if
 * anything. [#39798 D2] A restore seeds nothing, so it records nothing.
 */
const bootSeedOutcome = (rt: { ctx: any }, manifestId: string) => {
    let summary: Array<Record<string, unknown>> | undefined;
    try { summary = rt.ctx.getService('seed-summary'); } catch { /* none recorded */ }
    return (summary ?? []).find((s) => s.source === manifestId && s.marketplace === true);
};
/** The install record's mark for a package whose sample data was not loaded. */
const notLoadedMark = (manifestId: string) => new LocalManifestSource(dir).read(manifestId).entry?.sampleDataNotLoaded;

const BUNDLES = [
    { kind: 'flat', id: 'com.example.lkflat', body: flat },
    { kind: 'composed', id: 'com.example.lksuite', body: composed },
] as const;

describe.each(BUNDLES)('$kind bundle: install-local keeps and honours the record of landed seed rows', ({ id, body }) => {
    it('install writes sys_seed_landed_key for every row it lands, in the organization it seeds', async () => {
        const rt = await boot();
        const res = await rt.install(body('1.0.0'));
        expect(res.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 4, errors: 0 });
        expect(names('lk_account')).toEqual(['Acme', 'Globex']);
        expect(names('lk_order')).toEqual(['SO-1', 'SO-2']);
        expect(landed()).toEqual(['lk_account:Acme', 'lk_account:Globex', 'lk_order:SO-1', 'lk_order:SO-2']);
    });

    it('a seed row deleted after the install stays deleted across a reinstall and an upgrade; the row the upgrade adds lands', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        removeRow('lk_account', 'Globex');

        const reinstall = await rt.install(body('1.0.0'));
        expect(names('lk_account')).toEqual(['Acme']);
        expect(reinstall.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 0, errors: 0 });

        const upgrade = await rt.install(body('2.0.0'));
        expect(upgrade.payload.data.upgradedFrom, JSON.stringify(upgrade.payload)).toBeDefined();
        expect(names('lk_account')).toEqual(['Acme', 'Initech']);
        expect(names('lk_order')).toEqual(['SO-1', 'SO-2']);
        expect(upgrade.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 1, errors: 0 });
        expect(landed()).toContain('lk_account:Initech');
    });

    it('under the organization wall, the install and the upgrade keep it in the caller\'s active organization', async () => {
        // A second organization, so no sole organization stands in for the caller's.
        store.sys_organization.push({ id: 'org_other', slug: 'other', name: 'Other' });
        const rt = await boot({ posture: 'isolated' });
        await rt.install(body('1.0.0'));
        expect(landed()).toEqual(['lk_account:Acme', 'lk_account:Globex', 'lk_order:SO-1', 'lk_order:SO-2']);
        expect(landed('org_other')).toEqual([]);
        removeRow('lk_order', 'SO-2');

        await rt.install(body('2.0.0'));
        expect(names('lk_order')).toEqual(['SO-1']);
        expect(names('lk_account')).toEqual(['Acme', 'Globex', 'Initech']);
    });

    it('reseed is the deliberate re-seed: it inserts every missing row and records it again', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        removeRow('lk_account', 'Globex');
        removeRow('lk_order', 'SO-1');

        const res = await rt.reseed(id);
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload).toEqual({
            success: true,
            data: { manifestId: id, inserted: 2, updated: 0, skipped: 2, errors: 0, withSampleData: true },
        });
        expect(names('lk_account')).toEqual(['Acme', 'Globex']);
        expect(names('lk_order')).toEqual(['SO-1', 'SO-2']);
        // Recorded once per key: the re-seed does not duplicate the record.
        expect(landed()).toEqual(['lk_account:Acme', 'lk_account:Globex', 'lk_order:SO-1', 'lk_order:SO-2']);

        // …and the record still stands for the next removal.
        removeRow('lk_account', 'Globex');
        await rt.install(body('1.0.0'));
        expect(names('lk_account')).toEqual(['Acme']);
    });

    // [#39798, ruling 7591829901 D2] A restart restores the package and loads no
    // sample data — rows a person deleted stay deleted, and a database that
    // never held them gets none either, only the mark Setup offers the load by.
    it('a restart loads no sample data back: deleted rows stay deleted, a new database is restored without them', async () => {
        const first = await boot();
        await first.install(body('1.0.0'));
        for (const r of ['Acme', 'Globex']) removeRow('lk_account', r);
        for (const r of ['SO-1', 'SO-2']) removeRow('lk_order', r);

        const restart = await boot();
        expect(names('lk_account')).toEqual([]);
        expect(names('lk_order')).toEqual([]);
        expect(bootSeedOutcome(restart, id)).toBeUndefined();
        expect(notLoadedMark(id)).toEqual({ reason: 'restored' });

        // A new database (no row, no record): restored, still without its rows.
        for (const object of Object.keys(store)) if (object !== 'sys_organization') delete store[object];
        const fresh = await boot();
        expect(names('lk_account')).toEqual([]);
        expect(names('lk_order')).toEqual([]);
        expect(bootSeedOutcome(fresh, id)).toBeUndefined();
    });

    it('a purge stays purged across a reinstall and a restart', async () => {
        const first = await boot();
        await first.install(body('1.0.0'));
        const purged = await first.purge(id);
        expect(purged.status, JSON.stringify(purged.payload)).toBe(200);
        expect(purged.payload.data).toMatchObject({ deleted: 4, errors: 0 });

        // The reinstall withholds every recorded row (counted in `skipped`).
        const reinstall = await first.install(body('1.0.0'));
        expect(reinstall.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 0, errors: 0 });
        expect(names('lk_account')).toEqual([]);
        expect(names('lk_order')).toEqual([]);

        // Every seeded object empty again: the restart leaves it empty, and
        // offers no load of samples somebody purged (#47863: the reinstall
        // keeps the purge flag).
        const restart = await boot();
        expect(names('lk_account')).toEqual([]);
        expect(names('lk_order')).toEqual([]);
        expect(bootSeedOutcome(restart, id)).toBeUndefined();
        expect(notLoadedMark(id)).toBeUndefined();
    });

    // ── [#47863] A purge holds for the rows that never landed, too ───────────
    it('after a purge a higher version adds no sample; loading it again does, and ends the purge', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        await rt.purge(id);
        expect(purges()).toEqual([id]);

        const upgrade = await rt.install(body('2.0.0'));
        expect(upgrade.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 0, skipped: 5, errors: 0 });
        expect([...names('lk_account'), ...names('lk_order')]).toEqual([]);
        expect(rt.logger.info.mock.calls.flat().join('\n')).toContain(`5 seed row(s) of '${id}' were not loaded`);
        // [#48121] Held back, one that never landed included: none is called deleted after an earlier load.
        const sum = (answer: any, key: string) => answer.payload.data.seeded.objects.reduce((n: number, o: any) => n + o[key], 0);
        expect([sum(upgrade, 'heldBack'), sum(upgrade, 'withdrawn')]).toEqual([5, 0]);
        expect(new LocalManifestSource(dir).read(id).entry).toMatchObject({ withSampleData: false, sampleDataPurged: true });

        const reseed = await rt.reseed(id);
        expect(reseed.payload.data).toMatchObject({ inserted: 5, errors: 0 });
        expect(purges()).toEqual([]);
        // A row deleted by hand is one row again, not a purge.
        removeRow('lk_account', 'Initech');
        const again = await rt.install(body('2.0.0'));
        expect([sum(again, 'heldBack'), sum(again, 'withdrawn')]).toEqual([0, 1]);
        expect(names('lk_account')).toEqual(['Acme', 'Globex']);
    });

    it('purging again is one mark, and an uninstall leaves it', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        await rt.purge(id);
        await rt.purge(id);
        expect(purges()).toEqual([id]);
        new LocalManifestSource(dir).remove(id);
        await rt.install(body('2.0.0'));
        expect(names('lk_account')).toEqual([]);
    });

    it('a purge speaks for one organization', async () => {
        store.sys_organization.push({ id: 'org_other', slug: 'other', name: 'Other' });
        const rt = await boot({ posture: 'isolated' });
        await rt.install(body('1.0.0'));
        await rt.replayer()('org_other');
        await rt.purge(id);

        await rt.install(body('2.0.0'));
        expect(names('lk_account')).toEqual([]);
        await rt.replayer()('org_other');
        await rt.replayer()('org_new');
        for (const org of ['org_other', 'org_new']) expect(names('lk_account', org)).toEqual(['Acme', 'Globex', 'Initech']);

        // The replay honours the purge too, and its deliberate re-seed ends it.
        expect(await rt.replayer()(ORG)).toMatchObject({ inserted: 0, errors: [] });
        expect(await rt.replayer()(ORG, { reseed: true })).toMatchObject({ inserted: 5, errors: [] });
        expect(purges()).toEqual([]);
    });

    it('a purge speaks for one package: another one that seeds the same object is not touched', async () => {
        const other = (rows: string[]) => ({
            id: 'com.example.lkother', name: 'Other', version: `${rows.length}.0.0`, type: 'app',
            data: [{ object: 'lk_account', externalId: 'name', records: rows.map((name) => ({ name })) }],
        });
        const rt = await boot();
        await rt.install(body('1.0.0'));
        await rt.install(other(['Umbrella']));
        await rt.purge(id);
        expect(names('lk_account')).toEqual(['Umbrella']);

        await rt.install(other(['Umbrella', 'Initech']));
        await rt.install(body('2.0.0'));
        expect(names('lk_account')).toEqual(['Initech', 'Umbrella']);
    });

    it('a purge from before this record: the install record still says so, without a wall', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        await rt.purge(id);
        store[LEDGER] = store[LEDGER].filter((row) => row.object_name !== LEDGER);
        const source = new LocalManifestSource(dir);
        const entry = source.read(id).entry!;
        delete entry.samplePurgeRecorded;
        source.write(entry);

        await rt.install(body('2.0.0'));
        expect(names('lk_account')).toEqual([]);
        expect(purges()).toEqual([id]);

        // Loaded again by the host's own re-seed, which the install record does
        // not learn of: that purge is not recorded a second time.
        await rt.replayer()(ORG, { reseed: true });
        removeRow('lk_account', 'Initech');
        store[LEDGER] = store[LEDGER].filter((row) => !String(row.seed_key).includes('Initech'));
        await rt.install(body('2.0.0'));
        expect(names('lk_account')).toEqual(['Acme', 'Globex', 'Initech']);
        expect(purges()).toEqual([]);
    });

    it('a purge that cannot be recorded deletes nothing', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        const engine = rt.ctx.getService('objectql');
        const insert = engine.insert;
        engine.insert = async (object: string, ...rest: unknown[]) => {
            if (object === LEDGER) throw new Error('disk full');
            return insert(object, ...rest);
        };
        const res = await rt.purge(id);
        expect(res.status).toBe(500);
        expect(res.payload.error).toMatchObject({ code: 'MARKETPLACE_STORAGE_FAILED', message: expect.not.stringContaining('disk full') });
        expect(names('lk_account')).toEqual(['Acme', 'Globex']);
    });

    it('the per-organization replayer honours it per organization, and `{ reseed: true }` brings a removed row back', async () => {
        const rt = await boot();
        await rt.install(body('1.0.0'));
        const replay = rt.replayer();
        expect(typeof replay).toBe('function');

        await replay('org_a');
        await replay('org_b');
        removeRow('lk_account', 'Acme', 'org_a');

        const again = await replay('org_a');
        await replay('org_b');
        expect(again).toMatchObject({ inserted: 0, errors: [] });
        expect(names('lk_account', 'org_a')).toEqual(['Globex']);
        expect(names('lk_account', 'org_b')).toEqual(['Acme', 'Globex']);
        expect(landed('org_a')).toEqual(['lk_account:Acme', 'lk_account:Globex', 'lk_order:SO-1', 'lk_order:SO-2']);

        const reseeded = await replay('org_a', { reseed: true });
        expect(reseeded).toMatchObject({ inserted: 1, errors: [] });
        expect(names('lk_account', 'org_a')).toEqual(['Acme', 'Globex']);
    });
});

describe('an unmanaged copy\'s sample data: the install honours the record, the reseed re-seeds', () => {
    it('a row deleted after the copy\'s first load is not loaded again by another install load; the reseed brings it back', async () => {
        const rt = await boot();
        const seed = (door: 'install' | 'reseed') => (rt.plugin as any).seedUnmanagedCopy(makeC({}), rt.ctx, {
            app: flat('1.0.0'),
            appId: 'com.example.lkflat',
            targetPackageId: 'com.example.lkflat-copy',
            datasets: [ACCOUNTS(false)],
            userId: null,
            door,
        });

        expect(await seed('install')).toMatchObject({ mode: 'inline', inserted: 2, errors: 0 });
        expect(landed()).toEqual(['lk_account:Acme', 'lk_account:Globex']);
        removeRow('lk_account', 'Acme');

        expect(await seed('install')).toMatchObject({ mode: 'inline', inserted: 0, errors: 0 });
        expect(names('lk_account')).toEqual(['Globex']);

        expect(await seed('reseed')).toMatchObject({ mode: 'inline', inserted: 1, errors: 0 });
        expect(names('lk_account')).toEqual(['Acme', 'Globex']);

        // [#47863] A copy's install loads samples only when its request asks,
        // so over a purge it loads them all, and the purge has ended.
        const { SeedLoaderService } = await import('@objectstack/runtime');
        store.lk_account = [];
        await new SeedLoaderService(rt.ctx.getService('objectql'), rt.ctx.getService('metadata'), rt.logger as any)
            .recordSamplePurge('com.example.lkflat-copy');
        expect(await seed('install')).toMatchObject({ mode: 'inline', inserted: 2, errors: 0 });
        expect(purges()).toEqual([]);
    });
});

/**
 * The record has no package component (`(organization_id, object_name,
 * seed_key)`), so it is the organization's, not the installing package's. The
 * scenario runner loads its seed, and puts a removed seed row back, as data-only
 * packages keyed on `id`, each under a namespace of its own
 * (`loadSeedRows` in `packages/qa/scenarios/src/runner/orchestrate.ts`). This
 * pins what such a load meets at this door: a second package carrying a
 * recorded row that is gone does not insert it (withheld, counted in
 * `skipped`, no error), and that package's reseed does.
 */
describe('a data-only package keyed on `id`: the record is the organization\'s, whichever package carries the row', () => {
    const dataOnly = (namespace: string, records: Row[]) => ({
        id: `com.scenario.seed.${namespace}`,
        namespace,
        version: '0.0.1',
        type: 'app',
        scope: 'project',
        name: 'Scenario seed',
        data: [{ object: 'lk_account', externalId: 'id', records }],
    });
    const ids = (object: string) => (store[object] ?? []).filter((r) => r.organization_id === ORG).map((r) => r.id).sort();

    it('a row deleted after one package seeded it is withheld from a second package\'s install; the second package\'s reseed brings it back', async () => {
        const rt = await boot();
        const first = await rt.install(dataOnly('scenarioseeda', [{ id: 'ct1', name: 'Ann' }, { id: 'ct2', name: 'Ben' }]));
        expect(first.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 2, skipped: 0, errors: 0 });
        expect(landed()).toEqual(['lk_account:ct1', 'lk_account:ct2']);
        store.lk_account = store.lk_account!.filter((r) => r.id !== 'ct2');

        const second = await rt.install(dataOnly('scenarioseedb', [{ id: 'ct2', name: 'Ben' }]));
        expect(second.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 0, skipped: 1, errors: 0, errorList: [] });
        expect(ids('lk_account')).toEqual(['ct1']);

        const reseed = await rt.reseed('com.scenario.seed.scenarioseedb');
        expect(reseed.status, JSON.stringify(reseed.payload)).toBe(200);
        expect(reseed.payload.data).toMatchObject({ inserted: 1, skipped: 0, errors: 0 });
        expect(ids('lk_account')).toEqual(['ct1', 'ct2']);
        expect(landed()).toEqual(['lk_account:ct1', 'lk_account:ct2']);
    });

    it('control: a row no load recorded is inserted by a second package\'s install', async () => {
        const rt = await boot();
        await rt.install(dataOnly('scenarioseeda', [{ id: 'ct1', name: 'Ann' }]));
        const second = await rt.install(dataOnly('scenarioseedb', [{ id: 'ct2', name: 'Ben' }]));
        expect(second.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 1, skipped: 0, errors: 0 });
        expect(ids('lk_account')).toEqual(['ct1', 'ct2']);
    });
});
