// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#33904, ADR-0150 D4, ruling 6942962369] A writable package P holds the
// action `qa_x` on `account`; the environment saved its own package-less
// `qa_x` on `contact`, an object no package's action of the name binds. D4
// keys an action `(package, objectName, name)`, so these are two items, and
// the environment's own item answers first on every door naming no package.
// Driven on a real ObjectQL engine and `sys_metadata` store (SQLite file),
// through the runtime dispatcher and the `RestServer` routes, in both save
// orders and after a restart.
//
// FROM (main, measured on this harness): the plain read, `/layers`
// `effective` and `/published` served P's item on `account`; the list named
// P's item only; the delete naming no package removed P's row and left the
// environment's.

import '@objectstack/metadata';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { RestServer } from '@objectstack/rest';
import { HttpDispatcher } from '../http-dispatcher.js';

const P = 'com.qa.envaction';
const NAME = 'qa_x';
const AUTHOR = { userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata'] };

const live: ObjectQL[] = [];
const roots: string[] = [];
afterEach(async () => {
    while (live.length) {
        try { await live.pop()?.destroy(); } catch { /* noop */ }
    }
    while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function makeRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: unknown) => { res.body = body; return res; };
    res.send = () => res;
    res.end = () => res;
    res.header = () => res;
    res.setHeader = () => {};
    return res;
}

async function boot(file: string) {
    const engine = new ObjectQL();
    live.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadata as any, 'objectstack-test');
    engine.registry.registerObject(SysMetadataHistoryObject as any, 'objectstack-test');
    engine.registry.registerObject(SysMetadataAuditObject as any, 'objectstack-test');
    // A writable base: installed, no read-only manifest scope, no code item of the name.
    engine.registry.installPackage({ id: P, name: P, namespace: 'envaction', version: '1.0.0', type: 'app' } as any, 'code');
    for (const object of ['account', 'contact']) {
        engine.registry.registerObject({ name: object, label: object, fields: { name: { type: 'text', label: 'Name' } } } as any, P);
    }
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const services: Record<string, unknown> = { protocol, objectql: engine };
    const get = (name: string) => services[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...AUTHOR });
    const call = async (method: string, path: string, body?: unknown, query: Record<string, string> = {}) => {
        const res = await dispatcher.dispatch(method, path, body, query, { request: { headers: {} } } as any);
        return { status: res.response?.status as number | undefined, body: res.response?.body };
    };
    const noop = () => {};
    const rest: any = new RestServer({ get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} } as any, protocol as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ ...AUTHOR });
    rest.registerRoutes();
    const restCall = async (method: 'GET' | 'DELETE', path: string, params: Record<string, string>) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
        const res = makeRes();
        await route.handler({ method, path: '/api/v1/meta/action', params, headers: {}, query: {}, body: undefined }, res);
        return { status: res.statusCode as number, body: res.body };
    };
    return { engine, protocol, call, restCall };
}

const action = (label: string, objectName: string) => ({
    name: NAME, label, objectName, type: 'url', target: `https://example.invalid/${label}`, locations: ['record_page'], component: 'action:menu',
});
// [#38174] The environment's loose `qa_x` on `contact`, laid into the store
// with the system context (a package-less save of it would be a create).
async function layEnv(engine: ObjectQL) {
    await engine.insert('sys_metadata', {
        type: 'action', name: NAME, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge',
        state: 'active', version: 1, metadata: JSON.stringify(action('env', 'contact')),
    }, { context: { isSystem: true } } as any);
}
const faceOf = (item: any) => [item?.objectName ?? null, item?.label ?? null, item?._packageId ?? null];
const itemOf = (body: any) => body?.data?.item ?? body?.item ?? body?.data;

async function stored(engine: ObjectQL) {
    const rows = (await engine.find('sys_metadata', { where: { type: 'action', name: NAME }, context: { isSystem: true } })) as any[];
    return rows.map((row) => [row.package_id ?? null, JSON.parse(row.metadata).objectName]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

type Booted = Awaited<ReturnType<typeof boot>>;
async function doors({ call, restCall }: Booted) {
    const read = async (query: Record<string, string> = {}) => {
        const a = await call('GET', `/meta/action/${NAME}`, undefined, query);
        expect(a.status, JSON.stringify(a.body).slice(0, 300)).toBe(200);
        return faceOf(itemOf(a.body));
    };
    const layers = await call('GET', `/meta/action/${NAME}/layers`);
    const published = await call('GET', `/meta/action/${NAME}/published`);
    const env = await restCall('GET', '/api/v1/meta/:type/:ns/:name', { type: 'action', ns: '_env', name: NAME });
    const listed = await call('GET', '/meta/action');
    return {
        bare: await read(),
        restBare: faceOf(itemOf((await restCall('GET', '/api/v1/meta/:type/:name', { type: 'action', name: NAME })).body)),
        atPackage: await read({ package: P }),
        environment: [env.status, ...faceOf(itemOf(env.body))],
        layersEffective: [layers.status, ...faceOf((layers.body?.data ?? layers.body)?.effective)].slice(0, 3),
        published: [published.status, ...faceOf(itemOf(published.body))].slice(0, 3),
        list: ((listed.body?.data?.items ?? listed.body?.items ?? []) as any[])
            .filter((item) => item?.name === NAME).map(faceOf).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    };
}

const ENV = ['contact', 'env', null];
const PKG = ['account', 'pkg', P];

describe('[#33904] the environment\'s own action on an object no package\'s action of the name binds', () => {
    for (const order of ['P\'s save first', 'the environment\'s save first'] as const) {
        it(`${order}: every door naming no package answers the environment's item, the list names both, and after a restart too`, async () => {
            const root = mkdtempSync(join(tmpdir(), 'os-33904-'));
            roots.push(root);
            const file = join(root, 'db.sqlite');
            let booted = await boot(file);
            const saveP = () => booted.call('PUT', `/meta/action/${NAME}`, action('pkg', 'account'), { package: P });
            const saveEnv = () => booted.call('PUT', `/meta/action/${NAME}`, action('env', 'contact'));
            // [#38174] A package-less CREATE is refused (ADR-0070 D1), and in
            // either order the environment's `qa_x` on `contact` is a create:
            // with P's save first, P's holder binds another object, so the
            // name is the environment's new item (ADR-0150 D4; contract review
            // 7396202327 M2). The environment's loose row is laid straight
            // into the store, and its package-less save below runs in place.
            await layEnv(booted.engine);
            for (const save of order === 'P\'s save first' ? [saveP, saveEnv] : [saveEnv, saveP]) {
                expect((await save()).status).toBe(200);
            }
            expect(await stored(booted.engine)).toEqual([[P, 'account'], [null, 'contact']]);

            const expected = {
                bare: ENV,
                restBare: ENV,
                atPackage: PKG,
                environment: [200, ...ENV],
                layersEffective: [200, 'contact', 'env'],
                published: [200, 'contact', 'env'],
                list: [PKG, ENV],
            };
            expect(await doors(booted)).toEqual(expected);

            await booted.engine.destroy();
            booted = await boot(file);
            await (booted.protocol as any).loadMetaFromDb();
            expect(await doors(booted)).toEqual(expected);
        }, 60_000);
    }

    it('the delete naming no package removes the environment\'s row; P\'s item is then the one the bare read serves', async () => {
        const root = mkdtempSync(join(tmpdir(), 'os-33904-'));
        roots.push(root);
        const booted = await boot(join(root, 'db.sqlite'));
        expect((await booted.call('PUT', `/meta/action/${NAME}`, action('pkg', 'account'), { package: P })).status).toBe(200);
        await layEnv(booted.engine);
        expect((await booted.call('PUT', `/meta/action/${NAME}`, action('env', 'contact'))).status).toBe(200);

        const deleted = await booted.restCall('DELETE', '/api/v1/meta/:type/:name', { type: 'action', name: NAME });
        expect(deleted.status).toBe(200);
        expect(String(deleted.body?.message ?? deleted.body?.data?.message)).not.toContain(`(package=${P})`);
        expect(await stored(booted.engine)).toEqual([[P, 'account']]);
        // The registry's bare slot held the environment's entry: retired with its row.
        const read = await booted.call('GET', `/meta/action/${NAME}`);
        expect([read.status, ...faceOf(itemOf(read.body))]).toEqual([200, ...PKG]);
        expect(faceOf(itemOf((await booted.call('GET', `/meta/action/${NAME}`, undefined, { package: P })).body))).toEqual(PKG);
    }, 60_000);

    it('CONTROL: with no environment row, the bare doors answer P\'s item and the delete naming no package removes P\'s row', async () => {
        const root = mkdtempSync(join(tmpdir(), 'os-33904-'));
        roots.push(root);
        const booted = await boot(join(root, 'db.sqlite'));
        expect((await booted.call('PUT', `/meta/action/${NAME}`, action('pkg', 'account'), { package: P })).status).toBe(200);
        const read = await booted.call('GET', `/meta/action/${NAME}`);
        expect(faceOf(itemOf(read.body))).toEqual(PKG);
        const deleted = await booted.restCall('DELETE', '/api/v1/meta/:type/:name', { type: 'action', name: NAME });
        expect(String(deleted.body?.message ?? deleted.body?.data?.message)).toContain(`package=${P}`);
        expect(await stored(booted.engine)).toEqual([]);
    }, 60_000);
});
