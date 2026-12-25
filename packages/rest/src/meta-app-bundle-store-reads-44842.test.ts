// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44842] `GET /meta/app/:appId/bundle` reads its members' stored rows once,
 * not once for each member.
 *
 * Over the real ObjectQL engine and the real metadata protocol
 * (better-sqlite3 `:memory:`), on the mounted route of a real `RestServer`.
 * What is counted is every statement the driver sends.
 *
 * The bodies are compared with the read-ahead OFF
 * (`OS_METADATA_OVERLAY_CACHE_TTL_MS=0`), where nothing is kept and each member
 * still reads for itself.
 *
 * Reverse verification: take the `primeRows` calls out of the route and every
 * case that compares two sizes goes red; the body comparisons stay green. Read
 * each member's `version` from the store again (`servedVersionToken` in
 * `@objectstack/metadata-protocol`) and the customized case goes red.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
// Explicit `.js` extension: NodeNext resolution (see the sibling meta tests).
import { RestServer } from './rest-server.js';

const PKG = 'com.acme.big';
const SYSTEM = { context: { isSystem: true } };
/** The two names an app's bundle is asked under: its own, and its package's. */
const SPELLINGS = [['the app name', 'big'], ['the package id', PKG]] as const;

type Caller = 'admin' | 'member' | 'author';

/** An app that opens `size` objects, each with two views, `size` pages and `size` dashboards. */
function manifest(size: number) {
    const ids = Array.from({ length: size }, (_, i) => String(i));
    const list = (id: string, name: string) => ({
        name, label: name, type: 'grid', data: { provider: 'object', object: `big_o${id}` }, columns: ['name'],
    });
    return {
        id: PKG, name: 'acme_big', version: '1.0.0', namespace: 'big',
        objects: ids.map((id) => ({
            name: `big_o${id}`, label: `Object ${id}`, sharingModel: 'private',
            fields: { name: { name: 'name', type: 'text', label: 'Name' }, salary: { name: 'salary', type: 'number', label: 'Salary' } },
        })),
        views: ids.map((id) => ({ name: `big_o${id}`, object: `big_o${id}`, listViews: { all: list(id, 'all'), mine: list(id, 'mine') } })),
        pages: ids.map((id) => ({ name: `big_p${id}`, label: `Page ${id}`, type: 'home', regions: [] })),
        dashboards: ids.map((id) => ({ name: `big_d${id}`, label: `Dashboard ${id}`, widgets: [] })),
        apps: [{
            name: 'big', label: 'Big',
            navigation: ids.flatMap((id) => [
                { id: `nav_o${id}`, type: 'object', objectName: `big_o${id}`, label: `Object ${id}`, viewName: `big_o${id}.all` },
                { id: `nav_p${id}`, type: 'page', pageName: `big_p${id}`, label: `Page ${id}` },
                { id: `nav_d${id}`, type: 'dashboard', dashboardName: `big_d${id}`, label: `Dashboard ${id}` },
            ]),
        }],
    };
}

const engines: ObjectQL[] = [];
const folders: string[] = [];
afterEach(async () => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    for (const engine of engines.splice(0)) await engine.destroy().catch(() => undefined);
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/**
 * The first bundle of a process loads the modules a read needs, which takes
 * seconds on a loaded machine and says nothing about the statements. It is
 * paid here, under a limit of its own, so no case is clocked on it.
 */
beforeAll(async () => {
    const host = await boot(1);
    for (const [, appId] of SPELLINGS) await host.bundle(appId);
    await host.store('dashboard', 'big_d0', { label: 'Renamed', widgets: [] });
    await host.bundle(PKG);
    for (const engine of engines.splice(0)) await engine.destroy().catch(() => undefined);
}, 120_000);

/** One mounted server holding an app of `size`, over a store of its own or the one in `filename`. */
async function boot(size: number, filename = ':memory:') {
    const engine = new ObjectQL();
    engines.push(engine);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
    engine.registerDriver(driver, true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    await engine.syncSchemas();
    const app = manifest(size);
    engine.registerApp(app as any);

    const statements: string[] = [];
    (driver as any).knex.on('query', ({ sql }: { sql: string }) => { statements.push(sql); });

    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map(), 'env_prod');
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
    let caller: Caller = 'admin';
    rest.resolveExecCtx = async () => ({ userId: caller, tenantId: 'org_1', systemPermissions: caller === 'author' ? ['manage_metadata'] : [] });
    rest.objectQLProvider = async () => engine;
    /** A member reads every object, and no field `salary`. */
    rest.securityServiceProvider = async () => ({
        resolvePermissionSetNames: async () => [],
        canReadObject: async () => true,
        getReadableFields: async () => (caller === 'member' ? ['name'] : ['name', 'salary']),
    });
    rest.registerRoutes();

    let sentHeaders: Record<string, string> = {};
    /** What the door at `method path` answers `who`. */
    const call = async (method: string, path: string, req: Record<string, unknown>, who: Caller) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/meta/${path}`);
        caller = who;
        const res: any = { statusCode: 200, body: undefined };
        sentHeaders = {};
        res.status = (code: number) => { res.statusCode = code; return res; };
        res.json = (body: any) => { res.body = body; return res; };
        res.header = res.setHeader = (name: string, value: string) => { sentHeaders[name.toLowerCase()] = value; return res; };
        res.send = () => res; res.write = () => true; res.end = () => {};
        await route.handler({ method, query: {}, body: {}, headers: {}, ...req }, res);
        return res;
    };
    /** The bundle as `who` is sent it. */
    const bundle = async (appId: string, who: Caller = 'admin') => {
        const res = await call('GET', 'app/:appId/bundle', { path: `/api/v1/meta/app/${appId}/bundle`, params: { appId } }, who);
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        return res.body;
    };
    /** How many statements `act` sends. */
    const counted = async (act: () => Promise<unknown>): Promise<number> => {
        const before = statements.length;
        await act();
        return statements.length - before;
    };
    let rows = 0;
    /** Store one row. */
    const store = async (type: string, name: string, body: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
        await engine.insert('sys_metadata', {
            id: `row_${rows++}`, type, name, state: 'active', scope: 'platform', package_id: null,
            metadata: JSON.stringify({ name, ...body }), ...extra,
        }, SYSTEM as any);
    };
    /** The validator of the last bundle sent. */
    const etag = () => sentHeaders.etag;
    return { engine, driver, protocol, bundle, call, counted, store, etag };
}

/**
 * Give each member of `ids` a stored row of its own, stamped as a save stamps
 * it: every object, both its views, every page and every dashboard.
 */
async function customize(host: Awaited<ReturnType<typeof boot>>, ids: readonly number[]) {
    const own = async (type: string, name: string, body: Record<string, unknown>) => {
        await host.store(type, name, body, { checksum: `sha256:${type}/${name}` });
    };
    for (const id of ids) {
        await own('object', `big_o${id}`, { label: 'My object', fields: { name: { name: 'name', type: 'text', label: 'Name' } } });
        for (const view of ['all', 'mine']) {
            await own('view', `big_o${id}.${view}`, {
                label: `My ${view}`, object: `big_o${id}`, viewKind: 'list', type: 'grid', columns: [{ field: 'name', label: 'Name' }],
            });
        }
        await own('page', `big_p${id}`, { label: 'My page', type: 'home', regions: [] });
        await own('dashboard', `big_d${id}`, { label: 'My dashboard', widgets: [] });
    }
}

describe.each(SPELLINGS)('[#44842] the bundle asked by %s', (_label, appId) => {
    it('sends as many statements for an app four times the size: cold, after a write, and after the bound', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const readings: number[][] = [];
        for (const size of [3, 12]) {
            const host = await boot(size);
            const cold = await host.counted(async () => {
                // CONTROL: the bundle holds every member.
                const body = await host.bundle(appId);
                expect([body.objects, body.views, body.pages, body.dashboards].map((list) => list.length)).toEqual([size, 2 * size, size, size]);
            });
            const again = await host.counted(() => host.bundle(appId));
            await host.store('dashboard', 'big_d1', { label: 'Renamed', widgets: [] });
            const written = await host.counted(async () => {
                const body = await host.bundle(appId);
                expect(body.dashboards.map((d: any) => d.item.label)).toContain('Renamed');
            });
            vi.setSystemTime(Date.now() + 31_000);
            const expired = await host.counted(() => host.bundle(appId));
            readings.push([cold, again, written, expired]);
        }
        const [small, large] = readings;
        expect(large).toEqual(small);
        expect(small![1]).toBe(0);
        expect(small![0]).toBeGreaterThan(0);
        expect(small![2]).toBeGreaterThan(0);
        expect(small![3]).toBeGreaterThan(0);
    });

    it('sends as many statements whether one member is customized or every one, in an app of any size', async () => {
        const readings: number[] = [];
        for (const [size, ids] of [[3, [1]], [3, [0, 1, 2]], [6, [0, 1, 2, 3, 4, 5]], [12, Array.from({ length: 12 }, (_, i) => i)]] as const) {
            const host = await boot(size);
            await customize(host, ids);
            readings.push(await host.counted(async () => {
                // CONTROL: every customized member states a version.
                const body = await host.bundle(appId);
                const versions = [...body.views, ...body.dashboards].map((member: any) => member.version).filter((version) => version != null);
                expect(versions).toHaveLength(3 * ids.length);
            }));
        }
        expect(new Set(readings).size, `statements: ${readings.join(', ')}`).toBe(1);
    });

    it('CONTROL: with the read-ahead off the larger app sends more', async () => {
        vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', '0');
        const small = await boot(3);
        const large = await boot(12);
        const [few, many] = [await small.counted(() => small.bundle(appId)), await large.counted(() => large.bundle(appId))];
        // Five members for each step of the size: an object, two views, a page and a dashboard.
        expect(many - few).toBeGreaterThanOrEqual(5 * (12 - 3));
    });

    it.each(['admin', 'member'] as const)('serves the %s the same bytes as when each member reads for itself', async (who) => {
        const host = await boot(4);
        // Stored rows of every shape a member read selects from: beside the
        // package's item and in its package, under the plural spelling, two of
        // one name, a draft, a stored view container, and names no member has.
        await host.store('object', 'big_o1', { label: 'Renamed object', fields: { name: { name: 'name', type: 'text', label: 'Name' }, salary: { name: 'salary', type: 'number', label: 'Pay' } } });
        await host.store('page', 'big_p2', { label: 'Renamed page', type: 'home', regions: [] }, { package_id: PKG });
        await host.store('dashboard', 'big_d2', { label: 'In the package', widgets: [] }, { package_id: PKG });
        await host.store('dashboard', 'big_d2', { label: 'Beside it', widgets: [] });
        await host.store('dashboards', 'big_d3', { label: 'Plural', widgets: [] });
        await host.store('dashboard', 'big_d0', { label: 'Draft', widgets: [] }, { state: 'draft' });
        await host.store('view', 'big_o0', { object: 'big_o0', listViews: { extra: { name: 'extra', label: 'Extra', type: 'grid', data: { provider: 'object', object: 'big_o0' }, columns: ['name'] } } });
        // Saved rows carry the stamp their version is made of; the ones above carry none.
        await host.store('dashboard', 'big_d1', { label: 'Saved', widgets: [] }, { checksum: 'sha256:saved' });
        await host.store('dashboard', 'big_d1', { label: 'Saved in the package', widgets: [] }, { package_id: PKG, checksum: 'sha256:packaged' });
        await host.store('view', 'big_o1.all', { label: 'Saved view', object: 'big_o1', viewKind: 'list', type: 'grid', columns: [{ field: 'name', label: 'Name' }] }, { checksum: 'sha256:view' });
        await host.store('page', 'elsewhere', { label: 'Elsewhere', type: 'home', regions: [] });

        vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', '0');
        vi.stubEnv('OS_METADATA_COMPILE_CACHE_TTL_MS', '0');
        await host.bundle(appId, who); // The list reads register what they read; from here on the registry stands.
        const alone = JSON.stringify(await host.bundle(appId, who));
        const validator = host.etag();
        vi.unstubAllEnvs();
        const primed = JSON.stringify(await host.bundle(appId, who));

        expect(primed).toBe(alone);
        expect(validator).toMatch(/^W\/"/);
        expect(host.etag()).toBe(validator);
        // CONTROL: the stored rows reached the answer, and the mask did its work.
        for (const label of ['In the package', 'Plural', 'Extra', 'Saved in the package', 'Saved view']) expect(primed).toContain(label);
        // An object and a page are sealed to their package: a stored row of one gives its `version` alone.
        expect([JSON.parse(primed).objects[1].version, JSON.parse(primed).pages[2].version]).toEqual([expect.any(String), expect.any(String)]);
        expect(primed.includes('salary')).toBe(who === 'admin');
    });
});

describe('[#44842] a read inside a transaction never waits for one outside it', () => {
    it('completes while the same read waits outside for the store\'s one connection', async () => {
        const { engine, protocol } = await boot(3);
        const read = () => (protocol as any).readItemActiveRows('page', 'big_p1', true);
        let release: () => void = () => {};
        const opened = new Promise<void>((resolve) => { release = resolve; });
        // Begun outside the transaction, so it is no part of it.
        const outside = opened.then(read);
        await engine.transaction(async () => {
            release();
            await new Promise((resolve) => { setTimeout(resolve, 20); });
            await expect(read()).resolves.toEqual([]);
        });
        await expect(outside).resolves.toEqual([]);
    });
});

describe('[#44842] the version of a served item is its served row\'s', () => {
    const DASHBOARD = { type: 'dashboard', name: 'big_d1' };
    const boots = async () => {
        const host = await boot(3);
        await host.store('dashboard', 'big_d1', { label: 'First', widgets: [] }, { checksum: 'sha256:first' });
        return { ...host, authoring: () => (host.protocol as any).readMetaItem(DASHBOARD), served: () => host.protocol.getMetaItemForExecution(DASHBOARD) as Promise<any> };
    };

    it('it is the token an authoring read states; that read asks the store for it every time', async () => {
        const host = await boots();
        const authored = await host.authoring();
        expect((await host.served()).version).toBe(authored.version);
        expect(authored.version).toMatch(/^hmac-sha256:/);
        // Both hold the rows and the version of this item now: the served read asks nothing, the authoring one asks for both.
        expect(await host.counted(host.served)).toBe(0);
        expect(await host.counted(host.authoring)).toBe(2);
    });

    it('a row another server wrote never lends its version to the body of the row before it', async () => {
        const host = await boots();
        const first = await host.served();
        // Past this engine, so nothing here retires the rows it holds.
        await (host.driver as any).knex('sys_metadata').where({ name: 'big_d1' })
            .update({ metadata: JSON.stringify({ name: 'big_d1', label: 'Second', widgets: [] }), checksum: 'sha256:second' });
        const second = await host.authoring();
        expect([second.item.label, second.version === first.version]).toEqual(['Second', false]);
        const served = await host.served();
        expect([served.item.label, served.version]).toEqual(['First', first.version]);
        // CONTROL: once the rows are retired, the served read states the new body and its version.
        await host.store('page', 'elsewhere', { label: 'Elsewhere', type: 'home', regions: [] });
        const after = await host.served();
        expect([after.item.label, after.version]).toEqual(['Second', second.version]);
    });

    it('at the door: a save that sends back a body another server has replaced is refused, and the other change stands', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'os-44842-'));
        folders.push(folder);
        const filename = join(folder, 'shared.db');
        const [here, there] = [await boot(3, filename), await boot(3, filename)];
        const own = 'com.acme.own';
        for (const host of [here, there]) host.engine.registry.installPackage({ id: own, name: own, version: '1.0.0' } as any, 'code');
        const at = { path: '/api/v1/meta/dashboard/own_board', params: { type: 'dashboard', name: 'own_board' }, query: { package: own } };
        const read = async (host: typeof here) => {
            const res = await host.call('GET', ':type/:name', at, 'author');
            expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
            return res.body;
        };
        const save = (host: typeof here, label: string, version?: string) => host.call('PUT', ':type/:name', {
            ...at, body: { name: 'own_board', label, widgets: [] }, headers: version === undefined ? {} : { 'if-match': version },
        }, 'author');

        expect((await save(here, 'First')).body).toMatchObject({ success: true });
        expect((await read(here)).item.label).toBe('First');
        // The other server writes; this one still holds the rows it read.
        expect((await save(there, 'Theirs')).body).toMatchObject({ success: true });
        const seen = await read(here);
        expect(seen.item.label).toBe('First');

        const refused = await save(here, 'Mine, over the first', seen.version);
        expect([refused.statusCode, refused.body.code]).toEqual([409, 'METADATA_CONFLICT']);
        const theirs = await read(there);
        expect(theirs.item.label).toBe('Theirs');
        // The refusal names the version stored now, and a save over it is taken.
        expect(refused.body.currentVersion).toBe(theirs.version);
        expect((await save(here, 'Mine, over theirs', refused.body.currentVersion)).body).toMatchObject({ success: true });
        expect((await read(here)).item.label).toBe('Mine, over theirs');
    });

    it('Setup\'s write of a default visibility pins the row it changes, not one read before another server\'s write', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'os-44842-'));
        folders.push(folder);
        const [here, there] = [await boot(3, join(folder, 'shared.db')), await boot(3, join(folder, 'shared.db'))];
        const set = async (host: typeof here, sharingModel: string) => {
            await (host.protocol as any).ensureCustomizationPackage({ basePackageId: PKG });
            return (host.protocol as any).writeObjectDefaultVisibility({ object: 'big_o1', packageId: `${PKG}.custom`, sharingModel });
        };
        const served = async (host: typeof here) => (await host.protocol.getMetaItem({ type: 'object_extension', name: 'big_o1', packageId: `${PKG}.custom` }) as any).item?.sharingModel;
        expect(await set(here, 'public_read')).toMatchObject({ published: 'written' });
        expect(await served(here)).toBe('public_read');
        expect(await set(there, 'public_read_write')).toMatchObject({ published: 'written' });
        // CONTROL: this server still holds the row it read.
        expect(await served(here)).toBe('public_read');
        expect(await set(here, 'private')).toMatchObject({ published: 'written' });
        expect(await served(here)).toBe('private');
    });
});
