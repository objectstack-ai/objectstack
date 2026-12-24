import { afterEach, describe, it, expect, vi } from 'vitest';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RestServer } from './rest-server.js';

const PKG = 'com.acme.big';
const engines: ObjectQL[] = [];
afterEach(async () => { vi.unstubAllEnvs(); for (const e of engines.splice(0)) await e.destroy().catch(() => undefined); });

const pad = (i: number) => String(i).padStart(3, '0');
function manifest(n: number) {
    const idx = Array.from({ length: n }, (_, i) => pad(i));
    return {
        id: PKG, name: 'acme_big', version: '1.0.0', namespace: 'big',
        objects: idx.map((i) => ({ name: `big_o${i}`, label: `O${i}`, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' }, secret: { name: 'secret', type: 'text', label: 'Secret' } } })),
        views: idx.map((i) => ({ name: `big_o${i}`, object: `big_o${i}`, listViews: { all: { name: 'all', label: 'All', type: 'grid', data: { provider: 'object', object: `big_o${i}` }, columns: ['name'] }, mine: { name: 'mine', label: 'Mine', type: 'grid', data: { provider: 'object', object: `big_o${i}` }, columns: ['name'] } } })),
        pages: idx.map((i) => ({ name: `big_p${i}`, label: `P${i}`, type: 'home', regions: [] })),
        dashboards: idx.map((i) => ({ name: `big_d${i}`, label: `D${i}`, widgets: [] })),
        apps: [{ name: 'big', label: 'Big', navigation: idx.flatMap((i) => [
            { id: `n_o${i}`, type: 'object', objectName: `big_o${i}`, label: 'o', viewName: `big_o${i}.all` },
            { id: `n_p${i}`, type: 'page', pageName: `big_p${i}`, label: 'p' },
            { id: `n_d${i}`, type: 'dashboard', dashboardName: `big_d${i}`, label: 'd' },
        ]) }],
    };
}

async function boot(n: number) {
    const engine = new ObjectQL();
    engines.push(engine);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    engine.registerDriver(driver, true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
    await engine.syncSchemas();
    engine.registerApp(manifest(n) as any);
    const sql: string[] = [];
    (driver as any).knex.on('query', (q: any) => sql.push(q.sql));
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map(), 'env_prod');
    const finds: any[] = [];
    const f = engine.find.bind(engine);
    (engine as any).find = async (t: string, q: any) => { finds.push([t, q?.where]); return f(t, q); };
    const server = { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(), listen: vi.fn(), close: vi.fn() };
    const rest: any = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'u_1' });
    rest.objectQLProvider = async () => engine;
    rest.registerRoutes();
    const get = async (appId: string) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/app/:appId/bundle');
        const res: any = { statusCode: 200, headers: {} };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: any) => { res.body = b; return res; };
        res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
        res.send = () => res; res.setHeader = () => res; res.write = () => true; res.end = () => {};
        await route.handler({ method: 'GET', path: `/api/v1/meta/app/${appId}/bundle`, params: { appId }, query: {}, body: {}, headers: {} }, res);
        return res;
    };
    return { engine, driver, protocol, sql, finds, get };
}
const table = (sql: string[]) => {
    const m = new Map<string, number>();
    for (const s of sql) m.set(s.replace(/\?(, \?)*/g, '?'), (m.get(s.replace(/\?(, \?)*/g, '?')) ?? 0) + 1);
    return [...m].map(([k, v]) => `${v} x ${k}`).join('\n');
};

describe('measure', () => {
    for (const n of [3, 12]) for (const appId of ['big', PKG]) it(`n=${n} ${appId}`, async () => {
        const h = await boot(n);
        h.sql.length = 0; h.finds.length = 0;
        const res = await h.get(appId);
        console.log(n, appId, res.statusCode, Object.fromEntries(Object.entries(res.body).map(([k, v]: any) => [k, v.length])), 'SQL', h.sql.length, '\n' + table(h.sql));
        console.log(table(h.finds.map(([t, w]) => t + ' ' + JSON.stringify({ ...w, name: w?.name === undefined ? undefined : '?' }))));
        h.sql.length = 0;
        await h.engine.insert('sys_metadata', { id: 'r1', type: 'object', name: 'big_o001', state: 'active', package_id: null, scope: 'platform', metadata: JSON.stringify({ name: 'big_o001', label: 'X', fields: {} }) }, { context: { isSystem: true } } as any);
        h.sql.length = 0;
        const r2 = await h.get(appId);
        console.log('after write', r2.statusCode, h.sql.length, '\n' + table(h.sql));
    });
});
