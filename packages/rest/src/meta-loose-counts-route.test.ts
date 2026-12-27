// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `GET /api/v1/meta/_loose-counts` (#42690): per metadata type, how many of the
 * items the caller may list belong to no package.
 *
 * The rule the read stands on is that its number is the LIST's: one fixture is
 * read the way the console read it before this route (every writable type's
 * `GET /meta/:type`, counted row by row) and the way the server counts it, for
 * two callers, and the two are held equal. The fixture holds the rows the two
 * could part on: a record the platform registered, an item of a `.custom`
 * package, an environment overlay of a shipped item, a dashboard one caller may
 * not open, and a view container bound to no package.
 *
 * Driven on the real `RestServer` registration, through the wrapper every
 * `/meta` route is registered by; the protocol and the caller are the stand-ins.
 */

import { describe, it, expect, vi } from 'vitest';
// The server's source reaches the engine through a dynamic import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/objectql';
import { GetLooseItemCountsResponseSchema, isLooseMetadataItem } from '@objectstack/spec/api';
import { isAggregatedViewContainer } from '@objectstack/spec/ui';
import { RestServer } from './rest-server.js';

const META = '/api/v1/meta';
const PATH = `${META}/_loose-counts`;
const BOARD_CAP = 'legal.view';

// ── The one fixture, as `getMetaItems` serves it ──────────────────────────────

const STORE: Record<string, any[]> = {
    flow: [
        { name: 'f_unbound', label: 'Unbound' },
        { name: 'f_pseudo', label: 'Pseudo package', _packageId: 'sys_metadata' },
        { name: 'f_shipped', label: 'Shipped', _packageId: 'com.acme.crm', _provenance: 'package' },
        { name: 'f_custom', label: 'In the customization package', _packageId: 'com.acme.crm.custom' },
    ],
    // A record the platform registers at every boot: no package, and not loose.
    dataset: [
        { name: 'platform_usage', label: 'Usage', _provenance: 'platform' },
        { name: 'pipeline', label: 'Pipeline', _provenance: 'org' },
    ],
    // An environment overlay of a shipped item is served under the shipped item's package.
    report: [{ name: 'sales', label: 'Sales (renamed here)', _packageId: 'com.acme.crm', _provenance: 'org', _customized: true }],
    // Both loose; the first opens to the capability's holder alone.
    dashboard: [
        { name: 'legal_board', label: 'Legal board', requiredPermissions: [BOARD_CAP], widgets: [] },
        { name: 'ops', label: 'Operations', widgets: [] },
    ],
    // The container the framework keeps beside the views it expands to: the console hides it.
    view: [
        { name: 'lead', object: 'lead', list: { type: 'grid', columns: ['name'] } },
        { name: 'lead.mine', object: 'lead', viewKind: 'list', label: 'Mine', config: { type: 'grid', columns: ['name'] } },
        { name: 'lead.all', object: 'lead', viewKind: 'list', label: 'All', _packageId: 'com.acme.crm', config: { type: 'grid', columns: ['name'] } },
    ],
    page: [],
    datasource: [{ name: 'default', label: 'Default', driver: 'sqlite' }],
    // Takes no runtime write, so it holds no loose item however its rows read.
    kind: [{ name: 'k1' }],
};
const ENTRIES = [
    { type: 'flow', allowRuntimeCreate: true },
    { type: 'dataset', allowRuntimeCreate: true },
    { type: 'report', allowEnvironmentOverlay: true },
    { type: 'kind', allowRuntimeCreate: false, allowEnvironmentOverlay: false },
    { type: 'dashboard', allowRuntimeCreate: true, allowEnvironmentOverlay: true },
    { type: 'view', allowRuntimeCreate: true },
    { type: 'page', allowRuntimeCreate: true },
    { type: 'datasource', allowRuntimeCreate: true },
];

const CALLERS = {
    holder: { userId: 'u_legal', systemPermissions: ['manage_metadata', 'manage_platform_settings', BOARD_CAP] },
    'non-holder': { userId: 'u_author', systemPermissions: ['manage_metadata'] },
    anonymous: undefined,
    gated: { userId: 'u_expired', systemPermissions: ['manage_metadata'], authGate: { code: 'PASSWORD_EXPIRED', message: 'Change your password.' } },
} as const;
type CallerName = keyof typeof CALLERS;

// ── Harness ───────────────────────────────────────────────────────────────────

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function makeRes() {
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => res);
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    return res;
}

function boot(who: CallerName, opts: { failing?: Record<string, Error>; types?: unknown } = {}) {
    const getMetaItems = vi.fn(async ({ type }: any) => {
        const failure = opts.failing?.[type];
        if (failure) throw failure;
        return { type, items: clone(STORE[type] ?? []) };
    });
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue('types' in opts ? opts.types : { types: ENTRIES.map((e) => e.type), entries: clone(ENTRIES) }),
        getMetaItems,
        getMetaItem: vi.fn().mockResolvedValue(null),
    };
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol, {} as any);
    rest.resolveExecCtx = async () => clone(CALLERS[who]);
    rest.registerRoutes();
    const call = async (path: string, params: Record<string, string>, url: string, query: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`GET ${path} is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: url, params, query, body: {}, headers: {} }, res);
        return res;
    };
    return {
        getMetaItems,
        counts: (query?: Record<string, string>) => call(PATH, {}, PATH, query),
        list: (type: string) => call(`${META}/:type`, { type }, `${META}/${type}`),
    };
}

/** What the console counted before this route: each writable type's own list, row by row. */
async function countsReadFromTheLists(who: CallerName): Promise<{ counts: Array<{ type: string; count: number }>; uncounted: string[] }> {
    const app = boot(who);
    const counts: Array<{ type: string; count: number }> = [];
    const uncounted: string[] = [];
    for (const { type, ...e } of ENTRIES) {
        if (!e.allowRuntimeCreate && !(e as any).allowEnvironmentOverlay) continue;
        const res = await app.list(type);
        if (res.statusCode !== 200) { uncounted.push(type); continue; }
        const rows: any[] = Array.isArray(res.body) ? res.body : res.body.items;
        counts.push({ type, count: rows.filter(isLooseMetadataItem).length });
    }
    return { counts, uncounted };
}

const outage = () => Object.assign(new Error('the metadata store cannot be read'), { status: 503, code: 'SERVICE_UNAVAILABLE' });

// ── The numbers ───────────────────────────────────────────────────────────────

describe('GET /meta/_loose-counts: a count is the number of loose rows the caller\'s own list holds', () => {
    it.each(['holder', 'non-holder'] as const)('%s: the server\'s numbers are the ones read off the lists', async (who) => {
        const res = await boot(who).counts();
        expect(res.statusCode).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data).toEqual(await countsReadFromTheLists(who));
    });

    it('holder: the numbers themselves, so the equality above cannot hold over nothing', async () => {
        const { body } = await boot('holder').counts();
        expect(body.data).toEqual({
            counts: [
                { type: 'flow', count: 2 },
                { type: 'dataset', count: 1 },
                { type: 'report', count: 0 },
                { type: 'dashboard', count: 2 },
                { type: 'view', count: 2 },
                { type: 'page', count: 0 },
                { type: 'datasource', count: 1 },
            ],
            uncounted: [],
        });
        expect(GetLooseItemCountsResponseSchema.safeParse(body.data).success).toBe(true);
    });

    it('non-holder: the dashboard it may not open is not counted, and the type it may not list is named', async () => {
        const { body } = await boot('non-holder').counts();
        expect(body.data.counts).toContainEqual({ type: 'dashboard', count: 1 });
        expect(body.data.uncounted).toEqual(['datasource']);
        expect(body.data.counts.map((c: any) => c.type)).not.toContain('datasource');
    });

    it('a view container is a row of the list, so it is counted; the console\'s hide rule leaves one of the two', async () => {
        const res = await boot('holder').list('view');
        const loose = res.body.items.filter(isLooseMetadataItem);
        expect(loose.map((v: any) => v.name)).toEqual(['lead', 'lead.mine']);
        expect(loose.filter((v: any) => !isAggregatedViewContainer(v)).map((v: any) => v.name)).toEqual(['lead.mine']);
    });

    it('is one caller\'s reading: nothing may keep it', async () => {
        const res = await boot('holder').counts();
        expect(res.headers['Cache-Control']).toBe('private, no-store');
        expect(res.headers.ETag).toBeUndefined();
    });
});

// ── What is not a number ──────────────────────────────────────────────────────

describe('GET /meta/_loose-counts: what could not be counted is said', () => {
    it('a type whose list cannot be built is named, and is in no count', async () => {
        const { body, statusCode } = await boot('holder', { failing: { flow: new Error('not listable in this scope') } }).counts();
        expect(statusCode).toBe(200);
        expect(body.data.uncounted).toEqual(['flow']);
        expect(body.data.counts.map((c: any) => c.type)).not.toContain('flow');
        expect(body.data.counts).toContainEqual({ type: 'dataset', count: 1 });
    });

    it('a store that is down fails the read, and is never a zero', async () => {
        const res = await boot('holder', { failing: { view: outage() } }).counts();
        expect(res.statusCode).toBe(503);
        expect(res.body).toMatchObject({ success: false, error: { code: 'SERVICE_UNAVAILABLE' } });
        expect(res.body.data).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain('count":');
    });

    it('a kernel that does not say which types take a write answers 501, not an empty count', async () => {
        const res = await boot('holder', { types: [] }).counts();
        expect(res.statusCode).toBe(501);
        expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_IMPLEMENTED' } });
    });
});

// ── The door ──────────────────────────────────────────────────────────────────

describe('GET /meta/_loose-counts: the door', () => {
    it.each([
        ['anonymous', 401, undefined],
        ['gated', 403, 'PASSWORD_EXPIRED'],
    ] as const)('refuses a caller the list refuses (%s: %i), and reads nothing', async (who, status, code) => {
        const app = boot(who);
        const res = await app.counts();
        const list = await app.list('flow');
        expect([res.statusCode, list.statusCode]).toEqual([status, status]);
        expect(res.body?.error?.code).toEqual(list.body?.error?.code);
        if (code) expect(res.body.error.code).toBe(code);
        expect(res.body?.data).toBeUndefined();
        expect(app.getMetaItems).not.toHaveBeenCalled();
    });

    it.each(['type', 'package', 'preview'])('refuses the query parameter `%s`: the set is closed and empty', async (name) => {
        const app = boot('holder');
        const res = await app.counts({ [name]: 'flow' });
        expect(res.statusCode).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.message).toContain(`"${name}"`);
        expect(app.getMetaItems).not.toHaveBeenCalled();
    });

    it('control: with no parameter it answers', async () => {
        expect((await boot('holder').counts({})).statusCode).toBe(200);
    });
});
