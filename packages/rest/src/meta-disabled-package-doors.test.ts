// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#7557, #24210] The `RestServer` doors that read past the by-name read for a
 * DISABLED package's item, each pinned before, during and after the disable,
 * beside a control (another package's item, still served):
 *
 *  - `GET /meta/:type/:name/published`, a non-object item: answered as a name
 *    with nothing behind it, status and body, on both of its exits (the stored
 *    overlay row and the code/package snapshot). The owner is the plain read's
 *    kept protection envelope's `packageId`, asked of the registry.
 *  - `GET /meta/object/:name/state/:field`: the protocol's own refusal, `404
 *    OBJECT_PACKAGE_DISABLED`, byte for byte what `GET /meta/object/:name`
 *    answers, and the registry is never asked for the schema.
 *  - the layered view, `GET /meta/:type/:name/layers` and the deprecated
 *    `?layers=true`, a non-object item: answered as a name with nothing behind
 *    it, status, body and headers, for a code-shipped, an overlay-only and a
 *    combined item, to an author as to any other caller. The owner is the plain
 *    read's kept envelope `packageId` under the same `?package=` scope, asked
 *    of the registry by the shared chain's step 1b; the protocol's layered read
 *    keeps serving its layers.
 *
 * The protocol and the registry are the REAL ones (the predicate lives on the
 * registry, so a double would measure the double); only `sys_metadata` is
 * held in memory.
 */

import { describe, it, expect, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL, SchemaRegistry } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createRegistryEmailTemplateLoader } from '@objectstack/plugin-email';
// [#34901] Paid at collection, not inside a case's clock: the withheld-field pins boot the real plugin.
import { SecurityPlugin } from '@objectstack/plugin-security';
import { RestServer } from './rest-server.js';

const META = '/api/v1/meta';
const PKG = 'app.disabled_demo';
const OTHER_PKG = 'app.healthy_demo';

const objectBody = (name: string) => ({
    name,
    label: 'Gadget',
    sharingModel: 'private',
    fields: { name: { name: 'name', type: 'text', label: 'Name' } },
});

const rowKey = (w: Record<string, unknown>) =>
    [w.type, w.name, w.organization_id ?? '', w.package_id ?? '', w.state ?? 'active'].join('|');

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

const matchesWhere = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if (v === null) return row[k] === null || row[k] === undefined;
        return whereValueMatches(row[k], v);
    });

/** In-memory `sys_metadata` carrying a REAL `SchemaRegistry`. */
function makeHarness() {
    const registry = new SchemaRegistry({ multiTenant: false });
    (registry as any).logLevel = 'silent';
    const rows = new Map<string, any>();
    let nextId = 0;
    const findRow = (w: Record<string, unknown>) => {
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };
    const engine: any = {
        registry,
        async findOne(table: string, o: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, o);
            if (table !== 'sys_metadata') return null;
            return findRow(o.where)?.row ?? null;
        },
        async find(table: string, o: { where: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const matched = Array.from(rows.values()).filter((r) => matchesWhere(r, o.where));
            return typeof o?.limit === 'number' ? matched.slice(0, o.limit) : matched;
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table !== 'sys_metadata') return { id: `rec_${++nextId}` };
            const row = { id: `r_${++nextId}`, ...(data as any) };
            rows.set(rowKey(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, o: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, o);
            if (table !== 'sys_metadata') return { id: null };
            const found = findRow(o.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(rowKey(merged), merged);
            return { id: merged.id };
        },
        async delete(table: string, o?: Record<string, unknown>) {
            assertEngineDeleteDispatch(o);
            if (table !== 'sys_metadata') return { deleted: 0 };
            const found = findRow(((o as any)?.where ?? {}) as Record<string, unknown>);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async syncObjectSchema() { /* no physical storage in this double */ },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, undefined, 'env_test');
    return { protocol, registry };
}

/**
 * Each package: a runtime-saved dashboard (the `/published` overlay exit), a
 * code-registered page (the snapshot exit, served by the metadata service's
 * `getPublished`) and a runtime-saved object (the `/state` door).
 */
async function seed(protocol: any, registry: SchemaRegistry) {
    for (const [pkg, prefix] of [[PKG, 'demo'], [OTHER_PKG, 'healthy']] as const) {
        registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        await protocol.saveMetaItem({
            type: 'dashboard', name: `${prefix}_dash`, packageId: pkg,
            item: { name: `${prefix}_dash`, label: `${prefix} board`, widgets: [] },
        });
        registry.registerItem('page', { name: `${prefix}_page`, label: `${prefix} page` } as any, 'name', pkg);
        await protocol.saveMetaItem({ type: 'object', name: `${prefix}_gadget`, packageId: pkg, item: objectBody(`${prefix}_gadget`) });
    }
}

/**
 * [#24210] The layered doors' extra specimens, beside {@link seed}'s: a
 * dashboard the disabled package ships whose name also carries an unpackaged
 * overlay row (the combined item: a code layer and an overlay), and one name
 * stored in BOTH packages, which `?package=` tells apart.
 */
async function seedLayered(protocol: any, registry: SchemaRegistry) {
    registry.registerItem('dashboard', { name: 'demo_both', label: 'shipped', widgets: [] } as any, 'name', PKG);
    await protocol.saveMetaItem({ type: 'dashboard', name: 'demo_both', item: { name: 'demo_both', label: 'customised', widgets: [] } });
    for (const [pkg, label] of [[PKG, 'disabled copy'], [OTHER_PKG, 'healthy copy']] as const) {
        await protocol.saveMetaItem({ type: 'dashboard', name: 'twin_dash', packageId: pkg, item: { name: 'twin_dash', label, widgets: [] } });
    }
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.headers = {} as Record<string, string>;
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn(); res.send = vi.fn();
    return res;
}

function setup(objectQLProvider?: () => Promise<unknown>, caller: Record<string, unknown> = { userId: 'u1' }) {
    const h = makeHarness();
    const snapshot = {
        // [#32183 M4] `stamped_page`: the copy the metadata service keeps for a
        // type it keys by name alone, when the disabled holder's body
        // registered last (stamped with that holder).
        getPublished: vi.fn(async (type: string, name: string, _packageId?: string) =>
            (type === 'page' && name === 'stamped_page'
                ? { name, label: 'disabled code', _packageId: PKG }
                : type === 'page' && name.endsWith('_page') && !name.startsWith('no_such')
                    ? { name, label: `${name} (published)` }
                    : undefined)),
    };
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest = new RestServer(server as any, h.protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => caller;
    (rest as any).metadataServiceProvider = async () => snapshot;
    (rest as any).objectQLProvider = objectQLProvider ?? (async () => ({ registry: h.registry }));
    rest.registerRoutes();
    const call = async (pattern: string, path: string, params: Record<string, string>, query: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}${pattern}`);
        if (!route) throw new Error(`GET ${pattern} is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}${path}`, params, query, body: {}, headers: {} }, res);
        return { status: res.statusCode, body: res.body, headers: res.headers as Record<string, string> };
    };
    const get = async (pattern: string, path: string, params: Record<string, string>, query: Record<string, string> = {}) => {
        const { status, body } = await call(pattern, path, params, query);
        return { status, body };
    };
    return {
        ...h,
        rest,
        snapshot,
        published: (type: string, name: string) => get('/:type/:name/published', `/${type}/${name}/published`, { type, name }),
        state: (name: string) => get('/object/:name/state/:field', `/object/${name}/state/status`, { name, field: 'status' }, { from: 'open' }),
        plain: (type: string, name: string) => get('/:type/:name', `/${type}/${name}`, { type, name }),
        plainWith: (type: string, name: string, query: Record<string, string>) =>
            get('/:type/:name', `/${type}/${name}`, { type, name }, query),
        // [#24210] The layered view's two spellings, with every header each answer carries.
        layers: (type: string, name: string, query: Record<string, string> = {}) =>
            call('/:type/:name/layers', `/${type}/${name}/layers`, { type, name }, query),
        layersFlag: (type: string, name: string, query: Record<string, string> = {}) =>
            call('/:type/:name', `/${type}/${name}`, { type, name }, { ...query, layers: 'true' }),
    };
}

describe('[#24210] RestServer: /published and /state of a disabled package\'s item', () => {
    it('/published, a non-object item: served, then the missing name\'s answer on both exits, then served again', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);

        // Enabled: the overlay exit (a runtime-saved dashboard) and the
        // snapshot exit (a code-registered page) both serve.
        expect(await host.published('dashboard', 'demo_dash')).toMatchObject({ status: 200, body: { label: 'demo board' } });
        expect(await host.published('page', 'demo_page')).toEqual({ status: 200, body: { name: 'demo_page', label: 'demo_page (published)' } });

        host.registry.disablePackage(PKG);
        const missing = await host.published('dashboard', 'no_such_dash');
        expect(missing).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
        expect(await host.published('page', 'no_such_page')).toEqual(missing);
        host.snapshot.getPublished.mockClear();
        expect(await host.published('dashboard', 'demo_dash')).toEqual(missing);
        expect(await host.published('page', 'demo_page')).toEqual(missing);
        // The snapshot was never asked for a withheld item.
        expect(host.snapshot.getPublished).not.toHaveBeenCalled();
        // Control: another package's item, both exits, still served.
        expect(await host.published('dashboard', 'healthy_dash')).toMatchObject({ status: 200, body: { label: 'healthy board' } });
        expect(await host.published('page', 'healthy_page')).toEqual({ status: 200, body: { name: 'healthy_page', label: 'healthy_page (published)' } });

        host.registry.enablePackage(PKG);
        expect(await host.published('dashboard', 'demo_dash')).toMatchObject({ status: 200, body: { label: 'demo board' } });
        expect(await host.published('page', 'demo_page')).toEqual({ status: 200, body: { name: 'demo_page', label: 'demo_page (published)' } });
    }, 60_000);

    it('/state/:field: served, then GET /meta/object/:name\'s own 404 OBJECT_PACKAGE_DISABLED, then served again', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        const served = { status: 200, body: { object: 'demo_gadget', field: 'status', from: 'open', next: null } };
        expect(await host.state('demo_gadget')).toEqual(served);

        host.registry.disablePackage(PKG);
        const getObject = vi.spyOn(host.registry, 'getObject');
        const refused = await host.state('demo_gadget');
        expect({ status: refused.status, code: refused.body?.code }).toEqual({ status: 404, code: 'OBJECT_PACKAGE_DISABLED' });
        // Byte for byte the by-name read's answer for the same object.
        expect(refused).toEqual(await host.plain('object', 'demo_gadget'));
        // The schema is never read for that name.
        expect(getObject.mock.calls.filter(([name]) => name === 'demo_gadget')).toEqual([]);
        getObject.mockRestore();
        // Control: another package's object, and a name with no object behind it.
        expect(await host.state('healthy_gadget')).toEqual({ ...served, body: { ...served.body, object: 'healthy_gadget' } });
        expect(await host.state('no_such_gadget')).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Object not found' } } });

        host.registry.enablePackage(PKG);
        expect(await host.state('demo_gadget')).toEqual(served);
    }, 60_000);

    // The objectQLProvider slot's consumer census (`objectql-slot-consumer-census.test.ts`)
    // cites this case: the `/published` consumer keeps a failed engine and an
    // absent one apart, as every consumer of the slot must.
    it('/published reads the objectQLProvider slot through wiredEngineOrLoud: a rejecting engine is loud, an absent one serves as before', async () => {
        const rejecting = setup(async () => { throw new Error('driver handshake failed'); });
        await seed(rejecting.protocol, rejecting.registry);
        const failed = await rejecting.published('dashboard', 'demo_dash');
        expect({ status: failed.status, code: failed.body?.code ?? failed.body?.error?.code })
            .toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(JSON.stringify(failed.body)).not.toContain('demo board');

        const absent = setup(async () => undefined);
        await seed(absent.protocol, absent.registry);
        absent.registry.disablePackage(PKG);
        // No engine to ask, so nothing is withheld: the door's answer before #24210.
        expect(await absent.published('dashboard', 'demo_dash')).toMatchObject({ status: 200, body: { label: 'demo board' } });
    }, 60_000);
});

/**
 * [#43337] The metadata service holds what the booted artifact shipped, and no
 * install writes to it. The specimens are registered under a package the way
 * an install registers them, and the snapshot stub answers nothing for them.
 */
describe('[#43337] RestServer: /published of an item the metadata service does not hold', () => {
    const FORM_VIEW = {
        name: 'demo_gadget.edit', object: 'demo_gadget', viewKind: 'form', label: 'demo form',
        config: { type: 'simple', sections: [{ label: 'Main', fields: ['name'] }] },
    };

    it('the package\'s code layer, as the plain read; the missing name\'s answer while it is disabled; served again', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        host.registry.registerItem('dashboard', { name: 'demo_code_dash', label: 'demo code', widgets: [] } as any, 'name', PKG);
        const served = async () => {
            const [plain, published] = [await host.plain('dashboard', 'demo_code_dash'), await host.published('dashboard', 'demo_code_dash')];
            return [plain.status, plain.body?.item?.label, published.status, published.body?.label];
        };
        expect(await served()).toEqual([200, 'demo code', 200, 'demo code']);
        // The metadata service was asked first.
        expect(host.snapshot.getPublished).toHaveBeenCalledWith('dashboard', 'demo_code_dash');

        host.registry.disablePackage(PKG);
        expect(await host.published('dashboard', 'demo_code_dash')).toEqual(await host.published('dashboard', 'no_such_dash'));
        expect(await served()).toEqual([404, undefined, 404, undefined]);

        host.registry.enablePackage(PKG);
        expect(await served()).toEqual([200, 'demo code', 200, 'demo code']);
    }, 60_000);

    it('a name whose plain read serves no item is not served from its code layer either: a form filed as a view', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        host.registry.registerItem('view', FORM_VIEW as any, 'name', PKG);
        // The premise: the layered read does report the body.
        expect((await host.protocol.getMetaItemLayered({ type: 'view', name: FORM_VIEW.name }))?.code).toMatchObject({ viewKind: 'form' });
        expect((await host.plain('view', FORM_VIEW.name)).status).toBe(404);
        expect(await host.published('view', FORM_VIEW.name)).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    }, 60_000);
});

/**
 * [#24210] The flag's answer with its `Link` set aside: that header names the
 * item's own path, so it differs from the missing name's by the name alone.
 */
const withoutLink = (r: { status: number; body: any; headers: Record<string, string> }) => {
    const { Link: _link, ...headers } = r.headers;
    return { ...r, headers };
};

describe('[#24210] RestServer: the layered view of a disabled package\'s item, both spellings', () => {
    const SPECIMENS = [
        ['page', 'demo_page'], // code-shipped: a code layer only
        ['dashboard', 'demo_dash'], // runtime-saved: an overlay only, whose layers name no owner
        ['dashboard', 'demo_both'], // combined: the shipped layer and an overlay row
    ] as const;

    it('served, then the missing name\'s answer on /layers and ?layers=true, then served again', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        await seedLayered(host.protocol, host.registry);

        const before = new Map<string, unknown>();
        for (const [type, name] of SPECIMENS) {
            const layers = await host.layers(type, name);
            expect(layers.status).toBe(200);
            expect(layers.body?.effective).toMatchObject({ name });
            const flag = await host.layersFlag(type, name);
            expect(flag.status).toBe(200);
            expect(flag.headers.Deprecation).toBe('true');
            // One body behind both spellings.
            expect(flag.body).toEqual(layers.body);
            before.set(`${type}/${name}`, { layers, flag });
        }

        host.registry.disablePackage(PKG);
        const missingPlain = await host.plain('dashboard', 'no_such_dash');
        expect(missingPlain.status).toBe(404);
        const missingLayers = await host.layers('dashboard', 'no_such_dash');
        const missingFlag = await host.layersFlag('dashboard', 'no_such_dash');
        // The two spellings' missing name is the plain read's own absence.
        expect({ status: missingLayers.status, body: missingLayers.body }).toEqual(missingPlain);
        expect({ status: missingFlag.status, body: missingFlag.body }).toEqual(missingPlain);
        for (const [type, name] of SPECIMENS) {
            // Status, body and headers, byte for byte the missing name's.
            expect(await host.layers(type, name)).toEqual(missingLayers);
            const flag = await host.layersFlag(type, name);
            expect(withoutLink(flag)).toEqual(withoutLink(missingFlag));
            expect(flag.headers.Link).toBe(`<${META}/${type}/${name}/layers>; rel="successor-version"`);
            // …and the plain read's, which the list read agrees with.
            expect(await host.plain(type, name)).toEqual(missingPlain);
            // The producer keeps serving its layers to its resolution readers.
            expect((await host.protocol.getMetaItemLayered({ type, name }))?.effective).toMatchObject({ name });
        }
        // Control: another package's items, both spellings, still served.
        for (const [type, name] of [['page', 'healthy_page'], ['dashboard', 'healthy_dash']] as const) {
            expect(await host.layers(type, name)).toMatchObject({ status: 200, body: { effective: { name } } });
            expect(await host.layersFlag(type, name)).toMatchObject({ status: 200, body: { effective: { name } } });
        }

        host.registry.enablePackage(PKG);
        for (const [type, name] of SPECIMENS) {
            const { layers, flag } = before.get(`${type}/${name}`) as any;
            expect(await host.layers(type, name)).toEqual(layers);
            expect(await host.layersFlag(type, name)).toEqual(flag);
        }
    }, 60_000);

    it('an author is answered the same absence: the owner step precedes the per-caller gate', async () => {
        const author = { userId: 'u_author', systemPermissions: ['manage_metadata', 'studio.access'] };
        expect((RestServer as any).metaSaveVerdict(author).allowed).toBe(true);
        const authorHost = setup(undefined, author);
        const memberHost = setup(undefined, { userId: 'u_member' });
        for (const host of [authorHost, memberHost]) {
            await seed(host.protocol, host.registry);
            await host.protocol.saveMetaItem({
                type: 'app', name: 'demo_gated_app', packageId: PKG,
                item: {
                    name: 'demo_gated_app', label: 'Gated',
                    navigation: [
                        { id: 'gated_entry', type: 'url', label: 'Gated', url: 'https://example.com/a', requiredPermissions: ['gate_24210_cap'] },
                        { id: 'open_entry', type: 'url', label: 'Open', url: 'https://example.com/b' },
                    ],
                },
            });
        }
        const navIds = (r: any) => (r.body?.effective?.navigation ?? []).map((e: any) => e?.id);
        // Enabled: the per-caller gate decides. The author reads the stored
        // version whole (ruling 5856774816); the member reads it pruned.
        const authorServed = await authorHost.layers('app', 'demo_gated_app');
        expect(authorServed.status).toBe(200);
        expect(navIds(authorServed)).toEqual(['gated_entry', 'open_entry']);
        const memberServed = await memberHost.layers('app', 'demo_gated_app');
        expect(memberServed.status).toBe(200);
        expect(navIds(memberServed)).toEqual(['open_entry']);

        for (const host of [authorHost, memberHost]) {
            host.registry.disablePackage(PKG);
            const missing = await host.layers('app', 'no_such_app');
            expect(missing.status).toBe(404);
            // Both callers, both spellings: the missing name's answer, not the
            // author's whole view, and not the member's pruned one.
            expect(await host.layers('app', 'demo_gated_app')).toEqual(missing);
            expect(withoutLink(await host.layersFlag('app', 'demo_gated_app')))
                .toEqual(withoutLink(await host.layersFlag('app', 'no_such_app')));
            host.registry.enablePackage(PKG);
        }
        expect(await authorHost.layers('app', 'demo_gated_app')).toEqual(authorServed);
        expect(await memberHost.layers('app', 'demo_gated_app')).toEqual(memberServed);
    }, 60_000);

    it('an object keeps the protocol\'s own 404 OBJECT_PACKAGE_DISABLED, the plain read\'s refusal', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        host.registry.disablePackage(PKG);
        const plain = await host.plain('object', 'demo_gadget');
        expect({ status: plain.status, code: plain.body?.code ?? plain.body?.error?.code })
            .toEqual({ status: 404, code: 'OBJECT_PACKAGE_DISABLED' });
        const layers = await host.layers('object', 'demo_gadget');
        expect({ status: layers.status, body: layers.body }).toEqual(plain);
        const flag = await host.layersFlag('object', 'demo_gadget');
        expect({ status: flag.status, body: flag.body }).toEqual(plain);
        expect(await host.layers('object', 'healthy_gadget')).toMatchObject({ status: 200, body: { effective: { name: 'healthy_gadget' } } });
    }, 60_000);

    it('?package= picks the owner: the healthy package\'s copy of a shared name is served, the disabled one\'s is absent', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        await seedLayered(host.protocol, host.registry);
        host.registry.disablePackage(PKG);
        const missing = await host.layers('dashboard', 'no_such_dash', { package: OTHER_PKG });
        expect(missing.status).toBe(404);
        expect(await host.layers('dashboard', 'twin_dash', { package: OTHER_PKG }))
            .toMatchObject({ status: 200, body: { effective: { label: 'healthy copy' } } });
        expect(await host.layersFlag('dashboard', 'twin_dash', { package: OTHER_PKG }))
            .toMatchObject({ status: 200, body: { effective: { label: 'healthy copy' } } });
        expect(await host.layers('dashboard', 'twin_dash', { package: PKG })).toEqual(missing);
    }, 60_000);

    // The objectQLProvider slot's consumer census (`objectql-slot-consumer-census.test.ts`)
    // cites this case: the layered owner step keeps a failed engine and an
    // absent one apart, as every consumer of the slot must.
    it('the owner step reads the objectQLProvider slot through wiredEngineOrLoud: a rejecting engine is loud, an absent one serves as before', async () => {
        const rejecting = setup(async () => { throw new Error('driver handshake failed'); });
        await seed(rejecting.protocol, rejecting.registry);
        for (const read of [rejecting.layers, rejecting.layersFlag]) {
            const failed = await read('dashboard', 'demo_dash');
            expect({ status: failed.status, code: failed.body?.code ?? failed.body?.error?.code })
                .toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
            expect(JSON.stringify(failed.body)).not.toContain('demo board');
        }

        const absent = setup(async () => undefined);
        await seed(absent.protocol, absent.registry);
        absent.registry.disablePackage(PKG);
        // No engine to ask, so nothing is withheld: the doors' answer before #24210.
        expect(await absent.layers('dashboard', 'demo_dash')).toMatchObject({ status: 200, body: { effective: { label: 'demo board' } } });
        expect(await absent.layersFlag('dashboard', 'demo_dash')).toMatchObject({ status: 200, body: { effective: { label: 'demo board' } } });
    }, 60_000);
});

/**
 * [#32183, contract review M1] A name an enabled and a disabled package both
 * ship: every bare door (the plain read, `/layers`, `/published`) serves the
 * enabled holder's stack, whichever registered first, and a stored row bound
 * to the disabled holder reaches none of them. The page's `/published` is the
 * snapshot exit, whose stub here (as the metadata service) is blind to the
 * package. [contract review M4] Its `stamped_page` copy is the one a service
 * that keys the type by name alone keeps when the disabled holder's body
 * registered last: the door serves the enabled holder's code layer instead
 * (the artifact door's own pin is
 * `packages/runtime/src/domains/meta-disabled-holder-artifact-door.test.ts`).
 *
 * Contract review M4: with this door's stamp check ablated (fix round 2,
 * leg A12), `stamped_page`'s `/published` served the disabled holder's copy
 * in both orders.
 *
 * Contract review M1 (branch head 340f7cbc, measured on this fixture): with a
 * stored row bound to the disabled holder, the plain read, `/layers` and
 * `/published` answered 404 (the bare read took that row and the face withheld
 * it); with a stored row bound to each holder, `/layers` answered 409.
 */
describe('[#32183] RestServer: a name an enabled and a disabled package both ship', () => {
    const tag = (pkg: string) => (pkg === PKG ? 'disabled' : 'healthy');
    const SPECIMENS = [
        // [type, name, plain, code, overlay, /published]
        ['page', 'mix_page', 'healthy code', 'healthy code', undefined, 'mix_page (published)'],
        // [contract review M4] The snapshot's copy is the disabled holder's: never served; the
        // enabled holder's code layer is.
        ['page', 'stamped_page', 'healthy code', 'healthy code', undefined, 'healthy code'],
        // [#43337] The metadata service has no copy (no install writes to it): the enabled holder's
        // code layer is served, as the plain read serves it.
        ['dashboard', 'row_one_dash', 'healthy code', 'healthy code', undefined, 'healthy code'],
        ['dashboard', 'row_both_dash', 'healthy row', 'healthy code', 'healthy row', 'healthy row'],
    ] as const;

    it.each([['disabled first', [PKG, OTHER_PKG]], ['enabled first', [OTHER_PKG, PKG]]] as const)('%s: the plain read, /layers and /published serve the enabled holder\'s code layer and stored row, never the disabled one\'s', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of packages) {
            for (const name of ['mix_page', 'stamped_page']) {
                host.registry.registerItem('page', { name, label: `${tag(pkg)} code` } as any, 'name', pkg);
            }
            for (const name of ['row_one_dash', 'row_both_dash']) {
                host.registry.registerItem('dashboard', { name, label: `${tag(pkg)} code`, widgets: [] } as any, 'name', pkg);
            }
        }
        // A stored row bound to the disabled holder alone, and one bound to each holder.
        await host.protocol.saveMetaItem({ type: 'dashboard', name: 'row_one_dash', packageId: PKG, item: { name: 'row_one_dash', label: 'disabled row', widgets: [] } });
        for (const pkg of packages) {
            await host.protocol.saveMetaItem({ type: 'dashboard', name: 'row_both_dash', packageId: pkg, item: { name: 'row_both_dash', label: `${tag(pkg)} row`, widgets: [] } });
        }
        // CONTROL: the fixture carries the disabled holder's layers; its own address serves them while it is enabled.
        expect(await host.layers('dashboard', 'row_one_dash', { package: PKG }))
            .toMatchObject({ status: 200, body: { code: { label: 'disabled code' }, effective: { label: 'disabled row' } } });

        host.registry.disablePackage(PKG);
        for (const [type, name, plain, code, overlay, published] of SPECIMENS) {
            const read = await host.plain(type, name);
            expect([read.status, read.body?.item?.label, name], JSON.stringify(read.body)).toEqual([200, plain, name]);
            const layers = await host.layers(type, name);
            expect([layers.status, layers.body?.code?.label, layers.body?.overlay?.label, layers.body?.effective?.label, name], JSON.stringify(layers.body))
                .toEqual([200, code, overlay, overlay ?? code, name]);
            const served = await host.published(type, name);
            expect([served.status, served.body?.label, name], JSON.stringify(served.body)).toEqual([200, published, name]);
            for (const answer of [read, layers, served]) expect(JSON.stringify(answer.body ?? null)).not.toMatch(/disabled (code|row)/);
        }
        // [contract review M4] The snapshot is read at the enabled holder's package, so a type the
        // metadata service stores per (package, name) answers that package's copy.
        expect(host.snapshot.getPublished).toHaveBeenCalledWith('page', 'stamped_page', OTHER_PKG);
    }, 60_000);
});

/**
 * [#32354, ADR-0150 D3] The row layer judges a name's holders over the served
 * set too: a holder is a registry holder or a package a stored row of the name
 * is bound to. With one of them disabled, the bare doors read at the one
 * served holder's address, and refuse naming only the served holders when two
 * or more are; `?package=DISABLED` is that package's withheld item whether it
 * holds the name in the registry or only as a stored row. The runtime
 * dispatcher's pins are in
 * `packages/runtime/src/domains/meta-disabled-holder-served-stack.test.ts`.
 *
 * Measured on the #32183 head (6655b742, step 0 of #32354): rows saved by the
 * save door (which writes each through to the registry's one bare slot of the
 * name), the disabled row saved first: the plain read and /layers answered
 * 404; the enabled row first: /layers answered 409 naming the disabled
 * package. `?package=DISABLED` of a name the enabled package ships in code
 * served the disabled row's body under the enabled package's envelope.
 */
describe('[#32354] RestServer: stored rows judged over the served set', () => {
    const THIRD_PKG = 'app.third_demo';
    const tag = (pkg: string) => (pkg === PKG ? 'disabled' : pkg === THIRD_PKG ? 'third' : 'healthy');
    const save = (host: ReturnType<typeof setup>, name: string, pkg: string) => host.protocol.saveMetaItem({
        type: 'dashboard', name, packageId: pkg, item: { name, label: `${tag(pkg)} row`, widgets: [] },
    });
    const noDisabledTrace = (answers: ReadonlyArray<{ body: unknown }>) => {
        for (const answer of answers) {
            const text = JSON.stringify(answer.body ?? null);
            expect(text).not.toMatch(/disabled (code|row)/);
            expect(text).not.toContain(PKG);
        }
    };
    const ORDERS = [['disabled first', [PKG, OTHER_PKG, THIRD_PKG]], ['enabled first', [OTHER_PKG, THIRD_PKG, PKG]]] as const;

    it.each(ORDERS.flatMap(([order, packages]) => [
        [`${order}, the disabled row saved first`, packages, [PKG, OTHER_PKG]],
        [`${order}, the enabled row saved first`, packages, [OTHER_PKG, PKG]],
    ] as const))('%s: no package ships the name; the plain read, /layers and /published serve the enabled row', async (_label, packages, saved) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of saved) await save(host, 'rows_only_dash', pkg);
        host.registry.disablePackage(PKG);
        const read = await host.plain('dashboard', 'rows_only_dash');
        expect([read.status, read.body?.item?.label, read.body?.packageId], JSON.stringify(read.body)).toEqual([200, 'healthy row', OTHER_PKG]);
        const layers = await host.layers('dashboard', 'rows_only_dash');
        expect([layers.status, layers.body?.overlay?.label, layers.body?.effective?.label], JSON.stringify(layers.body))
            .toEqual([200, 'healthy row', 'healthy row']);
        const published = await host.published('dashboard', 'rows_only_dash');
        expect([published.status, published.body?.label], JSON.stringify(published.body)).toEqual([200, 'healthy row']);
        const exact = await host.plainWith('dashboard', 'rows_only_dash', { package: PKG });
        expect(exact.status, JSON.stringify(exact.body)).toBe(404);
        noDisabledTrace([read, layers, published, exact]);
        // Re-enabled: two holders again, and /layers refuses naming both.
        host.registry.enablePackage(PKG);
        const again = await host.layers('dashboard', 'rows_only_dash');
        expect(again.status).toBe(409);
        expect(JSON.stringify(again.body)).toContain(PKG);
    }, 60_000);

    it.each(ORDERS)('%s, ruling Q2: two served row holders beside a disabled one are refused naming only the served holders, the plain read with details.candidates', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of [PKG, OTHER_PKG, THIRD_PKG]) await save(host, 'three_rows_dash', pkg);
        host.registry.disablePackage(PKG);
        const read = await host.plain('dashboard', 'three_rows_dash');
        expect([read.status, read.body?.code], JSON.stringify(read.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect([...(read.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(read.body))
            .toEqual([OTHER_PKG, THIRD_PKG].sort());
        // [#32622, ADR-0150 D5] The layered door names the same served holders as `details.candidates`.
        const layers = await host.layers('dashboard', 'three_rows_dash');
        expect([layers.status, layers.body?.code], JSON.stringify(layers.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect([...(layers.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(layers.body))
            .toEqual([OTHER_PKG, THIRD_PKG].sort());
        // [contract review S3] Bare /published asks the plain read first and answers its refusal.
        const published = await host.published('dashboard', 'three_rows_dash');
        expect([published.status, published.body?.code ?? published.body?.error?.code], JSON.stringify(published.body))
            .toEqual([409, 'RESOURCE_CONFLICT']);
        for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(JSON.stringify(published.body)).toContain(pkg);
        noDisabledTrace([read, layers, published]);
        // [contract review S1] In-process, the layered read never throws the refusal: its resolution
        // readers (the security catalog echo, the packaged-permission-set lock gate) keep the answer
        // they had. The door's step 1c is the one that refuses, naming only the served holders.
        await expect(host.protocol.getMetaItemLayered({ type: 'dashboard', name: 'three_rows_dash' })).resolves.toBeDefined();
        const refusal: any = await host.protocol.packagelessLayeredReadRefusal({ type: 'dashboard', name: 'three_rows_dash' });
        expect([refusal?.code, refusal?.status]).toEqual(['RESOURCE_CONFLICT', 409]);
        expect(String(refusal?.message)).not.toContain(PKG);
        for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(String(refusal?.message)).toContain(pkg);
    }, 60_000);

    it.each(ORDERS)('%s, contract review S4: a shipped flow name whose shipper is disabled, with rows of two other packages the reads decline, is not refused naming them', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        host.registry.registerItem('flow', { name: 'shipped_flow', label: 'disabled code', type: 'autolaunched', nodes: [], edges: [] } as any, 'name', PKG);
        const engine: any = (host.protocol as any).engine;
        for (const pkg of [OTHER_PKG, THIRD_PKG]) {
            await engine.insert('sys_metadata', {
                type: 'flow', name: 'shipped_flow', package_id: pkg, state: 'active', scope: 'platform', strategy: 'merge', version: 1,
                metadata: JSON.stringify({ name: 'shipped_flow', label: `${tag(pkg)} row`, type: 'autolaunched', nodes: [], edges: [] }),
            });
        }
        host.registry.disablePackage(PKG);
        // Neither row is served (an undeclared row of a shipped flow name is declined), so neither
        // package holds the name: the read is the missing name's, as before, never a 409 naming them.
        for (const answer of [await host.plain('flow', 'shipped_flow'), await host.layers('flow', 'shipped_flow'), await host.published('flow', 'shipped_flow')]) {
            expect(answer.status, JSON.stringify(answer.body)).toBe(404);
            expect(JSON.stringify(answer.body ?? null)).not.toMatch(/healthy row|third row|disabled code/);
        }
    }, 60_000);

    it.each(ORDERS)('%s, case 3: ?package=DISABLED, where the enabled package ships the name and the disabled one holds it only as a stored row, is the withheld 404', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        host.registry.registerItem('dashboard', { name: 'shipped_dash', label: 'healthy code', widgets: [] } as any, 'name', OTHER_PKG);
        await save(host, 'shipped_dash', PKG);
        // CONTROL: enabled, that address serves the row.
        const own = await host.plainWith('dashboard', 'shipped_dash', { package: PKG });
        expect([own.status, own.body?.item?.label], JSON.stringify(own.body)).toEqual([200, 'disabled row']);
        host.registry.disablePackage(PKG);
        const exact = await host.plainWith('dashboard', 'shipped_dash', { package: PKG });
        expect(exact.status, JSON.stringify(exact.body)).toBe(404);
        const bare = await host.plain('dashboard', 'shipped_dash');
        expect([bare.status, bare.body?.item?.label], JSON.stringify(bare.body)).toEqual([200, 'healthy code']);
        noDisabledTrace([exact, bare]);
    }, 60_000);
});

/**
 * [#32354 contract review S2, N2] A customization pair is a package of its
 * own. S2: `?package=PAIR` of a disabled pair whose base is enabled is the
 * pair's withheld 404 with its declared override row; with no row the pair
 * holds nothing and the strict envelope refuses the address naming the base
 * (#32501), enabled or not. N2: a disabled base's declared override row,
 * bound to its enabled pair, is the base's item (ADR-0146 D9): the bare doors
 * never serve it.
 *
 * Measured on `main` (2c98485d, this change's four source files put back):
 * every answer here is the same, so neither case moves. With this change's
 * row holders counting the pair's override row for the enabled pair (fix
 * round 2, before the N2 exclusion), N2's three doors answered 200 with the
 * pair override.
 */
describe('[#32354] RestServer: a disabled customization pair and a disabled base\'s pair row', () => {
    // A base whose id derives a pair (`MANIFEST_ID_PATTERN`: no underscore), and that pair.
    const BASE = 'com.qa.pair-base';
    const PAIR = `${BASE}.custom`;
    const install = (host: ReturnType<typeof setup>) => {
        host.registry.installPackage({ id: BASE, name: BASE, version: '1.0.0' } as any, 'code');
        host.registry.installPackage({ id: PAIR, name: PAIR, version: '1.0.0', dependencies: { [BASE]: '^1' } } as any, 'authored');
        host.registry.registerItem('dashboard', { name: 'pair_dash', label: 'base code', widgets: [] } as any, 'name', BASE);
    };
    const overrideRow = (host: ReturnType<typeof setup>) => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'dashboard', name: 'pair_dash', package_id: PAIR, state: 'active', scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name: 'pair_dash', label: 'pair override', widgets: [], overrides: { package: BASE, basedOn: '1.0.0' } }),
    });

    it.each([['without an override row', false], ['with its declared override row', true]] as const)('S2, %s: ?package=PAIR of a disabled pair is the withheld 404 while its base is enabled', async (_label, withRow) => {
        const host = setup();
        install(host);
        if (withRow) await overrideRow(host);
        // CONTROL: the pair enabled, its address serves its override row, or with none the base's item.
        const own = await host.plainWith('dashboard', 'pair_dash', { package: PAIR });
        expect([own.status, own.body?.item?.label], JSON.stringify(own.body)).toEqual([200, withRow ? 'pair override' : 'base code']);
        host.registry.disablePackage(PAIR);
        const exact = await host.plainWith('dashboard', 'pair_dash', { package: PAIR });
        expect([exact.status, exact.body?.error?.code], JSON.stringify(exact.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
        expect(JSON.stringify(exact.body ?? null)).not.toMatch(/pair override|base code/);
        // The base's own address is untouched.
        const base = await host.plainWith('dashboard', 'pair_dash', { package: BASE });
        expect(base.status, JSON.stringify(base.body)).toBe(200);
    }, 60_000);

    it.each([['alone', false], ['beside an enabled package\'s row', true]] as const)('N2, %s: a disabled base\'s declared override row at its enabled pair is never served by the bare read, and holds nothing', async (_label, withOther) => {
        const host = setup();
        install(host);
        await overrideRow(host);
        if (withOther) {
            host.registry.installPackage({ id: 'com.qa.other', name: 'other', version: '1.0.0' } as any, 'code');
            await (host.protocol as any).engine.insert('sys_metadata', {
                type: 'dashboard', name: 'pair_dash', package_id: 'com.qa.other', state: 'active', scope: 'platform', strategy: 'merge', version: 1,
                metadata: JSON.stringify({ name: 'pair_dash', label: 'other row', widgets: [] }),
            });
        }
        host.registry.disablePackage(BASE);
        const read = await host.plain('dashboard', 'pair_dash');
        const layers = await host.layers('dashboard', 'pair_dash');
        const published = await host.published('dashboard', 'pair_dash');
        // Alone: the missing name. Beside an enabled package's row: that row, the one served holder.
        expect([read.status, read.body?.item?.label], JSON.stringify(read.body)).toEqual(withOther ? [200, 'other row'] : [404, undefined]);
        expect([layers.status, layers.body?.effective?.label], JSON.stringify(layers.body)).toEqual(withOther ? [200, 'other row'] : [404, undefined]);
        expect([published.status, published.body?.label], JSON.stringify(published.body)).toEqual(withOther ? [200, 'other row'] : [404, undefined]);
        for (const answer of [read, layers, published]) expect(JSON.stringify(answer.body ?? null)).not.toMatch(/pair override|base code/);
    }, 60_000);
});

/**
 * [#42922] The draft doors naming no package, over the real registry, for a
 * type it does not read by package (`object`): a disabled package holds no
 * draft, and the enabled customization pair of a disabled holder still holds
 * its own, as `listDrafts` names it.
 */
describe('[#42922] RestServer: the draft doors naming no package of an object a disabled package holds', () => {
    const BASE = 'com.qa.pair-base';
    const PAIR = `${BASE}.custom`;
    const OTHER = 'com.qa.other';
    const NAME = 'pair_gadget';
    /** BASE (then disabled) ships the object; BASE and OTHER hold active rows of it; `drafted` hold a draft each. */
    const arrange = async (drafted: readonly string[]) => {
        const host = setup();
        host.registry.installPackage({ id: BASE, name: BASE, version: '1.0.0' } as any, 'code');
        host.registry.installPackage({ id: PAIR, name: PAIR, version: '1.0.0', dependencies: { [BASE]: '^1' } } as any, 'authored');
        host.registry.installPackage({ id: OTHER, name: OTHER, version: '1.0.0' } as any, 'code');
        host.registry.registerItem('object', { ...objectBody(NAME), label: 'base code' } as any, 'name', BASE);
        const row = (state: string, packageId: string) => (host.protocol as any).engine.insert('sys_metadata', {
            type: 'object', name: NAME, package_id: packageId, organization_id: null, state, version: 1, checksum: `sha-${state}-${packageId}`,
            metadata: JSON.stringify({ ...objectBody(NAME), label: `${state} ${packageId}` }),
        });
        for (const packageId of [BASE, OTHER]) await row('active', packageId);
        for (const packageId of drafted) await row('draft', packageId);
        host.registry.disablePackage(BASE);
        expect(host.registry.readsByPackage('object')).toBe(false);
        expect(host.registry.packageScopedHoldersOf('object', NAME, null, { includeDisabledPackages: true })).toEqual([BASE]);
        const at = { type: 'object', name: NAME };
        const protocol = host.protocol as any;
        return {
            strict: () => protocol.getMetaItem({ ...at, state: 'draft' }),
            preview: () => protocol.getMetaItem({ ...at, previewDrafts: true }),
            layered: () => protocol.getMetaItemLayered(at, { withDraft: true }),
            listed: async () => (await protocol.listDrafts({ type: 'object' })).drafts.map((draft: { packageId: string }) => draft.packageId).sort(),
        };
    };
    const servedBy = async (doors: Awaited<ReturnType<typeof arrange>>) => [
        (await doors.strict()).item?.label, (await doors.preview()).item?.label, (await doors.layered()).draft?.label,
    ];

    it.each([
        ['the disabled package and an enabled one: the enabled one\'s', [BASE, OTHER], OTHER],
        ['the disabled holder\'s pair alone: the pair\'s', [PAIR], PAIR],
    ] as const)('drafts in %s draft is served on every door', async (_label, drafted, holder) => {
        const doors = await arrange(drafted);
        expect(await servedBy(doors)).toEqual(Array(3).fill(`draft ${holder}`));
        expect(await doors.listed()).toEqual([holder]);
    }, 60_000);

    it('drafts in the disabled holder\'s pair and in an enabled package: every door refuses 409 naming both', async () => {
        const doors = await arrange([PAIR, OTHER]);
        for (const door of [doors.strict, doors.preview, doors.layered]) {
            await expect(door()).rejects.toMatchObject({
                code: 'RESOURCE_CONFLICT',
                refusal: { candidates: [OTHER, PAIR].sort().map((packageId) => ({ kind: 'package', packageId })) },
            });
        }
        expect(await doors.listed()).toEqual([OTHER, PAIR].sort());
    }, 60_000);
});

/**
 * [#43550] The same doors for a type other than `object` that the registry
 * does not read by package: a draft in the enabled customization pair of a
 * disabled base is withheld while every package the REGISTRY counts as a
 * holder of the name (`packageScopedHoldersOf`) is disabled, though that
 * pair's draft still counts beside an enabled package's (ADR-0048, the #42670
 * amendment). [#43184] It is withheld while an enabled package holds the name too. A package that holds only a draft of the name is no such holder.
 *
 * `seed` and not `doc` stands beside `view`: a read naming no package of a
 * `doc` two enabled packages ship is refused naming them before it reaches a
 * draft (#34069). `job` stood here until the registry read it by package
 * (ADR-0153 D11).
 */
describe('[#43550] RestServer: the draft doors naming no package, a draft in the pair of a disabled base, types other than object', () => {
    const BASE = 'com.qa.pair-base';
    const PAIR = `${BASE}.custom`;
    const OTHER = 'com.qa.other';
    const THIRD = 'com.qa.third';
    const BODIES = {
        view: { name: 'qa_thing.pair_list', object: 'qa_thing', viewKind: 'list', config: { type: 'grid', columns: ['name'] } },
        seed: { name: 'pair_seed' },
    } as const;
    const TYPES = ['view', 'seed'] as const;
    /** `ships` ship the item in code and `drafted` hold a draft each, all enabled; no active row is stored. */
    const arrange = async (type: typeof TYPES[number], ships: readonly string[], drafted: readonly string[]) => {
        const host = setup();
        for (const id of [BASE, OTHER, THIRD]) host.registry.installPackage({ id, name: id, version: '1.0.0' } as any, 'code');
        host.registry.installPackage({ id: PAIR, name: PAIR, version: '1.0.0', dependencies: { [BASE]: '^1' } } as any, 'authored');
        const body = BODIES[type];
        for (const id of ships) host.registry.registerItem(type, { ...body, label: `code ${id}` } as any, 'name', id);
        const protocol = host.protocol as any;
        for (const packageId of drafted) {
            await protocol.engine.insert('sys_metadata', {
                type, name: body.name, package_id: packageId, organization_id: null, state: 'draft', version: 1, checksum: `sha-${packageId}`,
                metadata: JSON.stringify({ ...body, label: `draft ${packageId}` }),
            });
        }
        // The premises: the type's class, and who the registry says holds the name.
        expect(host.registry.readsByPackage(type)).toBe(false);
        expect(host.registry.packageScopedHoldersOf(type, body.name, null, { includeDisabledPackages: true })).toEqual(ships);
        const at = { type, name: body.name };
        const strict = () => protocol.getMetaItem({ ...at, state: 'draft' });
        const preview = () => protocol.getMetaItem({ ...at, previewDrafts: true });
        const layered = () => protocol.getMetaItemLayered(at, { withDraft: true });
        return {
            registry: host.registry, strict, preview, layered,
            labels: async () => [(await strict()).item?.label, (await preview()).item?.label, (await layered()).draft?.label],
        };
    };
    const pairDraftOnEveryDoor = Array(3).fill(`draft ${PAIR}`);

    it.each(TYPES)('%s, the pair\'s lone draft where the disabled base is the name\'s only holder: no pending draft on every door; re-enabled, served', async (type) => {
        const doors = await arrange(type, [BASE], [PAIR]);
        expect(await doors.labels()).toEqual(pairDraftOnEveryDoor);

        doors.registry.disablePackage(BASE);
        await expect(doors.strict()).rejects.toMatchObject({ code: 'NO_DRAFT', status: 404 });
        // The preview answers the published read, which withholds the base's item; the layer is empty.
        expect((await doors.preview()).item).toBeUndefined();
        expect((await doors.layered()).draft).toBeNull();

        doors.registry.enablePackage(BASE);
        expect(await doors.labels()).toEqual(pairDraftOnEveryDoor);
    }, 60_000);

    it.each(TYPES)('%s, the pair\'s draft beside an enabled package\'s: every door refuses 409 naming both', async (type) => {
        const doors = await arrange(type, [BASE], [PAIR, OTHER]);
        doors.registry.disablePackage(BASE);
        for (const door of [doors.strict, doors.preview, doors.layered]) {
            await expect(door()).rejects.toMatchObject({
                code: 'RESOURCE_CONFLICT',
                refusal: { candidates: [OTHER, PAIR].sort().map((packageId) => ({ kind: 'package', packageId })) },
            });
        }
    }, 60_000);

    // [#43184] …and holds no name beside two enabled holders either.
    it.each(TYPES)('%s, two enabled packages also ship the name: the pair\'s draft is on no door', async (type) => {
        const doors = await arrange(type, [BASE, OTHER, THIRD], [PAIR]);
        doors.registry.disablePackage(BASE);
        await expect(doors.strict()).rejects.toMatchObject({ code: 'NO_DRAFT', status: 404 });
        expect((await doors.preview()).item?.label).not.toBe(`draft ${PAIR}`);
        expect((await doors.layered()).draft).toBeNull();
    }, 60_000);

    it.each([
        ['the disabled base holds only a draft of the name, so the registry counts no holder', [], [BASE, PAIR]],
    ].flatMap(([label, ships, drafted]) => TYPES.map((type) => [type, label, ships, drafted] as [typeof type, string, string[], string[]])))('%s, %s: the pair\'s draft is served on every door', async (type, _label, ships, drafted) => {
        const doors = await arrange(type, ships, drafted);
        doors.registry.disablePackage(BASE);
        expect(await doors.labels()).toEqual(pairDraftOnEveryDoor);
    }, 60_000);
});

/**
 * [#32354, ADR-0150 D3, epic note 6820147040] `GET /meta/:type` beside a
 * disabled holder, and the send naming no package that reads its execution
 * face. ALPHA ships `welcome` in `en-US`; its pair stores a `fr-FR` row of it
 * (or DEP, depending on ALPHA, ships a `fr-FR` addition); ALPHA is disabled.
 * FROM: the unscoped list, `?package=ALPHA` and `?package=ALPHA.custom` listed
 * the pair's row, the unscoped list listed DEP's addition, and a send naming
 * no package sent either. TO: none of them; `?package=DEP` keeps its addition.
 */
describe('[#32354] RestServer: the list doors and the send naming no package beside a disabled holder', () => {
    const ALPHA = 'com.qa.alpha';
    const PAIR = `${ALPHA}.custom`;
    const DEP = 'com.qa.dep';
    const tpl = (host: ReturnType<typeof setup>, packageId: string, locale: string) => host.registry.registerItem('email_template', {
        name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale, subject: `${packageId} ${locale}`, bodyHtml: '<p>x</p>',
    } as any, 'name', packageId);
    const pairRow = (host: ReturnType<typeof setup>) => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'email_template', name: 'welcome', package_id: PAIR, bundle_member: 'fr-FR', state: 'active', scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>' }),
    });
    const list = async (host: ReturnType<typeof setup>, query: Record<string, string> = {}) => {
        const route = host.rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type`);
        if (!route) throw new Error('GET /:type is not registered');
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/email_template`, params: { type: 'email_template' }, query, body: {}, headers: {} }, res);
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        const items: any[] = res.body?.items ?? res.body?.data?.items ?? res.body ?? [];
        return items.filter((it) => it?.name === 'welcome').map((it) => it.label as string).sort();
    };
    const answers = async (host: ReturnType<typeof setup>) => {
        const loader = createRegistryEmailTemplateLoader({ protocol: host.protocol as any, registry: host.registry as any });
        return {
            list: await list(host),
            atAlpha: await list(host, { package: ALPHA }),
            atPair: await list(host, { package: PAIR }),
            atDep: await list(host, { package: DEP }),
            send: (await loader.load('welcome', 'fr-FR'))?.subject ?? null,
            sendFromDep: (await loader.load('welcome', 'fr-FR', { callerPackageId: DEP }))?.subject ?? null,
        };
    };
    const CASES = [
        ['the pair\'s row', 'registered first', 'row stored first'],
        ['the pair\'s row', 'registered first', 'row stored last'],
        ['the pair\'s row', 'registered last', 'row stored first'],
        ['the pair\'s row', 'registered last', 'row stored last'],
        ['a dependent\'s addition', 'registered first', 'no row'],
        ['a dependent\'s addition', 'registered last', 'no row'],
    ] as const;

    it.each(CASES)('%s, ALPHA installed and shipped %s, %s: ALPHA disabled, no list and no send naming no package serves it; re-enabled, as before', async (carried, order, save) => {
        const host = setup();
        const installs = [() => host.registry.installPackage({ id: ALPHA, name: ALPHA, version: '1.0.0' } as any, 'code'),
            () => host.registry.installPackage({ id: DEP, name: DEP, version: '1.0.0', dependencies: { [ALPHA]: '^1' } } as any, 'code')];
        for (const install of order === 'registered first' ? installs : [...installs].reverse()) install();
        host.registry.installPackage({ id: PAIR, name: PAIR, version: '1.0.0', dependencies: { [ALPHA]: '^1' } } as any, 'authored');
        const pair = carried === 'the pair\'s row';
        if (pair && save === 'row stored first') await pairRow(host);
        const ships = [() => tpl(host, ALPHA, 'en-US'), ...(pair ? [] : [() => tpl(host, DEP, 'fr-FR')])];
        for (const ship of order === 'registered first' ? ships : [...ships].reverse()) ship();
        if (pair && save === 'row stored last') await pairRow(host);

        const carriedLabel = pair ? 'pair fr-FR' : 'dep fr-FR';
        const carriedSubject = pair ? 'pair fr-FR' : `${DEP} fr-FR`;
        const enabled = {
            list: ['alpha en-US', carriedLabel].sort(),
            atAlpha: pair ? ['alpha en-US', 'pair fr-FR'] : ['alpha en-US'],
            atPair: pair ? ['pair fr-FR'] : [],
            atDep: pair ? [] : ['dep fr-FR'],
            send: carriedSubject,
            sendFromDep: carriedSubject,
        };
        // CONTROL — nothing disabled: as FROM.
        expect(await answers(host)).toEqual(enabled);
        host.registry.disablePackage(ALPHA);
        expect(await answers(host)).toEqual({
            list: [],
            atAlpha: [],
            atPair: [],
            atDep: pair ? [] : ['dep fr-FR'],
            send: null,
            // Declared: a send from DEP reads the list naming no package for this
            // name until the send door judges the served holders (#32670).
            sendFromDep: null,
        });
        host.registry.enablePackage(ALPHA);
        expect(await answers(host)).toEqual(enabled);
    }, 60_000);
});

/**
 * [#32607, ADR-0150 D3] With NO package disabled, a name two enabled packages
 * hold only as stored rows (no package ships it) is refused on every bare door
 * naming both, whichever was saved first; each exact address serves its own
 * row, and one row holder is served as before. The reboot leg (the registry's
 * one bare slot hydrated from the last row) is pinned on a booted kernel in
 * `packages/runtime/src/domains/meta-disabled-holder-served-stack.test.ts`.
 *
 * Measured on the #32183 head plus #32354's work (step 0 of #32607): the plain
 * read and `/published` served the row saved first, while `/layers` refused 409
 * naming both.
 */
describe('[#32607] RestServer: two enabled row holders and no shipper', () => {
    const THIRD_PKG = 'app.third_demo';
    const label = (pkg: string) => (pkg === OTHER_PKG ? 'healthy row' : 'third row');
    const save = (host: ReturnType<typeof setup>, name: string, pkg: string) => host.protocol.saveMetaItem({
        type: 'dashboard', name, packageId: pkg, item: { name, label: label(pkg), widgets: [] },
    });
    const ORDERS = [['healthy registered first', [OTHER_PKG, THIRD_PKG]], ['third registered first', [THIRD_PKG, OTHER_PKG]]] as const;

    it.each(ORDERS.flatMap(([order, packages]) => [
        [`${order}, the healthy row saved first`, packages, [OTHER_PKG, THIRD_PKG]],
        [`${order}, the third row saved first`, packages, [THIRD_PKG, OTHER_PKG]],
    ] as const))('%s: the plain read, /layers, /published and the execution face refuse naming both', async (_label, packages, saved) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of saved) await save(host, 'two_rows_dash', pkg);
        const read = await host.plain('dashboard', 'two_rows_dash');
        expect([read.status, read.body?.code], JSON.stringify(read.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect([...(read.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(read.body))
            .toEqual([OTHER_PKG, THIRD_PKG].sort());
        // `/published` answers the plain read's refusal; `/layers` keeps the package-less writes' own (#28337). Both name both holders and serve no row.
        for (const answer of [await host.layers('dashboard', 'two_rows_dash'), await host.published('dashboard', 'two_rows_dash')]) {
            expect(answer.status, JSON.stringify(answer.body)).toBe(409);
            for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(JSON.stringify(answer.body)).toContain(pkg);
            expect(JSON.stringify(answer.body)).not.toMatch(/(healthy|third) row/);
        }
        await expect(host.protocol.getMetaItemForExecution({ type: 'dashboard', name: 'two_rows_dash' }))
            .rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', httpStatus: 409 });
        for (const pkg of [OTHER_PKG, THIRD_PKG]) {
            const exact = await host.plainWith('dashboard', 'two_rows_dash', { package: pkg });
            expect([exact.status, exact.body?.item?.label], JSON.stringify(exact.body)).toEqual([200, label(pkg)]);
        }
    }, 60_000);

    // [#32607, A1] The layered chain's owner step reads the plain read first; its refusal of two row holders is
    // left to step 1c (the writes' own refusal, #28337), and every other refusal of it is answered as before.
    const WRITES_SENTENCE = 'Name the package this layered read is for';
    const messageOf = (body: any): string => String(body?.error?.message ?? body?.message ?? body?.error ?? '');

    it.each(ORDERS)('%s, A1 CONTROL: /layers of a name two packages ship in code keeps the plain read\'s refusal', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) {
            host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
            host.registry.registerItem('dashboard', { name: 'two_code_dash', label: `${label(pkg)} code`, widgets: [] } as any, 'name', pkg);
        }
        const read = await host.plain('dashboard', 'two_code_dash');
        const layers = await host.layers('dashboard', 'two_code_dash');
        expect([read.status, layers.status], JSON.stringify([read.body, layers.body])).toEqual([409, 409]);
        expect(messageOf(layers.body), JSON.stringify(layers.body)).toBe(messageOf(read.body));
        expect(messageOf(layers.body)).not.toContain(WRITES_SENTENCE);
    }, 60_000);

    // [contract review S1] Only the row judgment's own refusal is handed over: a name two packages ship in code,
    // each with its own bound row, keeps the plain read's refusal (the registry's) on `/layers`, as on `main`.
    it.each(ORDERS)('%s, A1 CONTROL (S1): /layers of a name two packages ship in code, each with its own stored row, keeps the plain read\'s refusal', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) {
            host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
            host.registry.registerItem('dashboard', { name: 's1_dash', label: `${label(pkg)} code`, widgets: [] } as any, 'name', pkg);
            await (host.protocol as any).engine.insert('sys_metadata', {
                type: 'dashboard', name: 's1_dash', package_id: pkg, state: 'active', scope: 'platform', strategy: 'merge', version: 1,
                metadata: JSON.stringify({ name: 's1_dash', label: label(pkg), widgets: [] }),
            });
        }
        const read = await host.plain('dashboard', 's1_dash');
        const layers = await host.layers('dashboard', 's1_dash');
        expect([read.status, layers.status], JSON.stringify([read.body, layers.body])).toEqual([409, 409]);
        expect(messageOf(layers.body), JSON.stringify(layers.body)).toBe(messageOf(read.body));
        expect(messageOf(layers.body)).not.toContain(WRITES_SENTENCE);
    }, 60_000);

    it.each(ORDERS)('%s, A1 CONTROL: /layers of two served row holders beside a disabled one keeps the plain read\'s refusal (#32354 Q2)', async (_order, packages) => {
        const host = setup();
        for (const pkg of [...packages, PKG]) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of [PKG, ...packages]) await save(host, 'q2_rows_dash', pkg);
        host.registry.disablePackage(PKG);
        const read = await host.plain('dashboard', 'q2_rows_dash');
        const layers = await host.layers('dashboard', 'q2_rows_dash');
        expect([read.status, layers.status], JSON.stringify([read.body, layers.body])).toEqual([409, 409]);
        expect(messageOf(layers.body), JSON.stringify(layers.body)).toBe(messageOf(read.body));
        expect(messageOf(layers.body)).not.toContain(WRITES_SENTENCE);
        expect(JSON.stringify(layers.body)).not.toContain(PKG);
    }, 60_000);

    it.each(ORDERS)('%s, A1: /layers of two enabled row holders answers the package-less writes\' refusal, not the plain read\'s', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of packages) await save(host, 'a1_rows_dash', pkg);
        const read = await host.plain('dashboard', 'a1_rows_dash');
        const layers = await host.layers('dashboard', 'a1_rows_dash');
        expect([read.status, layers.status], JSON.stringify([read.body, layers.body])).toEqual([409, 409]);
        expect(messageOf(layers.body).startsWith(WRITES_SENTENCE), JSON.stringify(layers.body)).toBe(true);
        for (const pkg of packages) expect(messageOf(layers.body)).toContain(pkg);
    }, 60_000);

    it.each(ORDERS)('%s, CONTROL: one row holder is served on every bare door as before', async (_order, packages) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        await save(host, 'one_row_dash', OTHER_PKG);
        const read = await host.plain('dashboard', 'one_row_dash');
        expect([read.status, read.body?.item?.label, read.body?.packageId], JSON.stringify(read.body)).toEqual([200, 'healthy row', OTHER_PKG]);
        const layers = await host.layers('dashboard', 'one_row_dash');
        expect([layers.status, layers.body?.effective?.label], JSON.stringify(layers.body)).toEqual([200, 'healthy row']);
        const published = await host.published('dashboard', 'one_row_dash');
        expect([published.status, published.body?.label], JSON.stringify(published.body)).toEqual([200, 'healthy row']);
        const executed: any = await host.protocol.getMetaItemForExecution({ type: 'dashboard', name: 'one_row_dash' });
        expect(executed?.item?.label).toBe('healthy row');
    }, 60_000);
});

/**
 * [#33210, ADR-0150 D3 red line 2] A package-less row beside two enabled
 * packages' rows of a name no package ships: three rows and no one holder.
 * The read naming no package refuses 409 naming both packages, as `/layers`
 * does, in every save order, and never serves the package-less row in their
 * place; `/published` and the execution face take the plain read's refusal,
 * and each exact address serves its own row. CONTROL: one package's row
 * beside a package-less row has one holder and is served on every bare door
 * as before.
 *
 * FROM (`main` 5a755791a9, measured before the fix): the plain read,
 * `/published` and the execution face served a row by store order (the
 * package-less row's arm of the judgment left the read as it was), while
 * `/layers` refused 409 naming both.
 */
describe('[#33210] RestServer: a package-less row beside two enabled row holders and no shipper', () => {
    const THIRD_PKG = 'app.third_demo';
    const label = (pkg: string | null) => (pkg === OTHER_PKG ? 'healthy row' : pkg === THIRD_PKG ? 'third row' : 'package-less row');
    const lay = (host: ReturnType<typeof setup>, name: string, pkg: string | null) => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'dashboard', name, package_id: pkg, state: 'active', scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name, label: label(pkg), widgets: [] }),
    });
    const WRITES_SENTENCE = 'Name the package this layered read is for';
    const messageOf = (body: any): string => String(body?.error?.message ?? body?.message ?? body?.error ?? '');
    const install = (host: ReturnType<typeof setup>) => {
        for (const pkg of [OTHER_PKG, THIRD_PKG]) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
    };
    const tagOf = (pkg: string | null) => pkg ?? 'package-less';
    const SAVE_ORDERS: ReadonlyArray<readonly (string | null)[]> = [
        [null, OTHER_PKG, THIRD_PKG], [null, THIRD_PKG, OTHER_PKG],
        [OTHER_PKG, null, THIRD_PKG], [THIRD_PKG, null, OTHER_PKG],
        [OTHER_PKG, THIRD_PKG, null], [THIRD_PKG, OTHER_PKG, null],
    ];

    it.each(SAVE_ORDERS.map((saved) => [saved.map(tagOf).join(' then '), saved] as const))(
        'saved %s: the plain read, /layers, /published and the execution face refuse naming both packages',
        async (_order, saved) => {
            const host = setup();
            install(host);
            for (const pkg of saved) await lay(host, 'three_rows_dash', pkg);
            const read = await host.plain('dashboard', 'three_rows_dash');
            expect([read.status, read.body?.code], JSON.stringify(read.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            expect([...(read.body?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(read.body))
                .toEqual([OTHER_PKG, THIRD_PKG].sort());
            const layers = await host.layers('dashboard', 'three_rows_dash');
            const published = await host.published('dashboard', 'three_rows_dash');
            // [#33210 L1-b R3] Each door's refusal is pinned by its status AND
            // its code (ADR-0112), as the runtime helper pins them.
            for (const [door, answer] of [['plain', read], ['layers', layers], ['published', published]] as const) {
                expect([door, answer.status, answer.body?.code ?? answer.body?.error?.code], JSON.stringify(answer.body))
                    .toEqual([door, 409, 'RESOURCE_CONFLICT']);
                for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(JSON.stringify(answer.body)).toContain(pkg);
                expect(JSON.stringify(answer.body)).not.toMatch(/(healthy|third|package-less) row/);
            }
            // `/layers` answers the package-less writes' own refusal (#28337), as on `main`.
            expect(messageOf(layers.body).startsWith(WRITES_SENTENCE), JSON.stringify(layers.body)).toBe(true);
            await expect(host.protocol.getMetaItemForExecution({ type: 'dashboard', name: 'three_rows_dash' }))
                .rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', httpStatus: 409 });
            for (const pkg of [OTHER_PKG, THIRD_PKG]) {
                const exact = await host.plainWith('dashboard', 'three_rows_dash', { package: pkg });
                expect([exact.status, exact.body?.item?.label], JSON.stringify(exact.body)).toEqual([200, label(pkg)]);
            }
        }, 60_000);

    it.each([
        ['the package-less row saved first', [null, OTHER_PKG]],
        ['the package\'s row saved first', [OTHER_PKG, null]],
    ] as const)('CONTROL, %s: one package\'s row beside a package-less row is served on every bare door as before', async (_order, saved) => {
        const host = setup();
        install(host);
        for (const pkg of saved) await lay(host, 'one_holder_dash', pkg);
        const read = await host.plain('dashboard', 'one_holder_dash');
        expect([read.status, read.body?.item?.label, read.body?.packageId], JSON.stringify(read.body)).toEqual([200, 'healthy row', OTHER_PKG]);
        const layers = await host.layers('dashboard', 'one_holder_dash');
        expect([layers.status, layers.body?.effective?.label], JSON.stringify(layers.body)).toEqual([200, 'healthy row']);
        const published = await host.published('dashboard', 'one_holder_dash');
        expect([published.status, published.body?.label], JSON.stringify(published.body)).toEqual([200, 'healthy row']);
        const executed: any = await host.protocol.getMetaItemForExecution({ type: 'dashboard', name: 'one_holder_dash' });
        expect(executed?.item?.label).toBe('healthy row');
    }, 60_000);
});

/**
 * [#34440, ADR-0150 D3] A package-less row beside a disabled holder's row and
 * enabled holders' rows, no shipper: every bare door gives the answer it
 * gives when the disabled holder is absent (#33210 above). Two enabled
 * holders are refused naming exactly them, never the disabled package, and
 * the package-less row is never served in their place; one enabled holder is
 * served. Every save order, both registration orders.
 *
 * FROM (`main` 7213177e, the card's re-measure): the judgment left a
 * package-less row beside a disabled holder as it was, so the plain read and
 * the execution face followed save order, `/published` served the
 * package-less row and `/layers` refused naming the disabled package too; one
 * enabled holder saved after the disabled one and the package-less row
 * answered 404.
 */
describe('[#34440] RestServer: a package-less row beside a disabled holder\'s row', () => {
    const THIRD_PKG = 'app.third_demo';
    const label = (pkg: string | null) => (pkg === OTHER_PKG ? 'healthy row' : pkg === THIRD_PKG ? 'third row' : pkg === PKG ? 'disabled row' : 'package-less row');
    const lay = (host: ReturnType<typeof setup>, name: string, pkg: string | null) => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'dashboard', name, package_id: pkg, state: 'active', scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name, label: label(pkg), widgets: [] }),
    });
    const ORDERS = [['disabled first', [PKG, OTHER_PKG, THIRD_PKG]], ['enabled first', [OTHER_PKG, THIRD_PKG, PKG]]] as const;
    const tagOf = (pkg: string | null) => (pkg === null ? 'package-less' : label(pkg).split(' ')[0]);
    const candidatesOf = (body: any) => [...(body?.details?.candidates ?? body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort();
    const noTrace = (answers: ReadonlyArray<{ body: unknown }>) => {
        for (const answer of answers) {
            const text = JSON.stringify(answer.body ?? null);
            expect(text).not.toMatch(/(disabled|package-less) row/);
            expect(text).not.toContain(PKG);
        }
    };
    const boot = async (packages: readonly string[], name: string, saved: readonly (string | null)[]) => {
        const host = setup();
        for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        for (const pkg of saved) await lay(host, name, pkg);
        host.registry.disablePackage(PKG);
        return host;
    };

    const TWO: ReadonlyArray<readonly (string | null)[]> = [
        [OTHER_PKG, THIRD_PKG, PKG, null], [null, PKG, THIRD_PKG, OTHER_PKG], [PKG, null, OTHER_PKG, THIRD_PKG],
    ];
    it.each(ORDERS.flatMap(([order, packages]) => TWO.map((saved) => [`${order}, saved ${saved.map(tagOf).join(' then ')}`, packages, saved] as const)))(
        '%s: two enabled holders are refused on every bare door naming exactly them',
        async (_label, packages, saved) => {
            const host = await boot(packages, 'pl_two_dash', saved);
            const read = await host.plain('dashboard', 'pl_two_dash');
            const layers = await host.layers('dashboard', 'pl_two_dash');
            const published = await host.published('dashboard', 'pl_two_dash');
            for (const [door, answer] of [['plain', read], ['layers', layers], ['published', published]] as const) {
                expect([door, answer.status, answer.body?.code ?? answer.body?.error?.code], JSON.stringify(answer.body))
                    .toEqual([door, 409, 'RESOURCE_CONFLICT']);
                for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(JSON.stringify(answer.body)).toContain(pkg);
            }
            expect(candidatesOf(read.body), JSON.stringify(read.body)).toEqual([OTHER_PKG, THIRD_PKG].sort());
            expect(candidatesOf(layers.body), JSON.stringify(layers.body)).toEqual([OTHER_PKG, THIRD_PKG].sort());
            noTrace([read, layers, published]);
            const executed = await host.protocol.getMetaItemForExecution({ type: 'dashboard', name: 'pl_two_dash' }).then(
                () => 'served',
                (error: any) => [error?.code, error?.httpStatus, [...(error?.refusal?.candidates ?? [])].map((c: any) => c.packageId).sort()],
            );
            expect(executed).toEqual(['RESOURCE_CONFLICT', 409, [OTHER_PKG, THIRD_PKG].sort()]);
            for (const pkg of [OTHER_PKG, THIRD_PKG]) {
                const exact = await host.plainWith('dashboard', 'pl_two_dash', { package: pkg });
                expect([exact.status, exact.body?.item?.label], JSON.stringify(exact.body)).toEqual([200, label(pkg)]);
            }
            const withheld = await host.plainWith('dashboard', 'pl_two_dash', { package: PKG });
            expect(withheld.status, JSON.stringify(withheld.body)).toBe(404);
        }, 60_000);

    const ONE: ReadonlyArray<readonly (string | null)[]> = [
        [OTHER_PKG, PKG, null], [null, OTHER_PKG, PKG], [PKG, null, OTHER_PKG],
    ];
    it.each(ORDERS.flatMap(([order, packages]) => ONE.map((saved) => [`${order}, saved ${saved.map(tagOf).join(' then ')}`, packages, saved] as const)))(
        '%s: one enabled holder is served on every bare door, and none names the disabled package',
        async (_label, packages, saved) => {
            const host = await boot(packages, 'pl_one_dash', saved);
            const read = await host.plain('dashboard', 'pl_one_dash');
            expect([read.status, read.body?.item?.label, read.body?.packageId], JSON.stringify(read.body)).toEqual([200, 'healthy row', OTHER_PKG]);
            const layers = await host.layers('dashboard', 'pl_one_dash');
            expect([layers.status, layers.body?.effective?.label], JSON.stringify(layers.body)).toEqual([200, 'healthy row']);
            const published = await host.published('dashboard', 'pl_one_dash');
            expect([published.status, published.body?.label], JSON.stringify(published.body)).toEqual([200, 'healthy row']);
            noTrace([read, layers, published]);
            const executed: any = await host.protocol.getMetaItemForExecution({ type: 'dashboard', name: 'pl_one_dash' });
            expect(executed?.item?.label).toBe('healthy row');
            const withheld = await host.plainWith('dashboard', 'pl_one_dash', { package: PKG });
            expect(withheld.status, JSON.stringify(withheld.body)).toBe(404);
        }, 60_000);

    // [#34440 contract review S4] The disabled package may hold the name in
    // code alone: beside two enabled packages' rows and a package-less row the
    // judgment runs as it does beside its stored row, and every bare door
    // refuses naming exactly the two enabled packages, whichever saves first.
    it.each(ORDERS.flatMap(([order, packages]) => [[OTHER_PKG, THIRD_PKG, null], [null, THIRD_PKG, OTHER_PKG]].map((saved) => [`${order}, saved ${saved.map(tagOf).join(' then ')}`, packages, saved] as const)))(
        '%s: two enabled holders beside a disabled code holder are refused on every bare door naming exactly them',
        async (_label, packages, saved) => {
            const host = setup();
            for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
            host.registry.registerItem('dashboard', { name: 'pl_s4_dash', label: 'disabled code', widgets: [] } as any, 'name', PKG);
            for (const pkg of saved) await lay(host, 'pl_s4_dash', pkg);
            host.registry.disablePackage(PKG);
            const read = await host.plain('dashboard', 'pl_s4_dash');
            const layers = await host.layers('dashboard', 'pl_s4_dash');
            const published = await host.published('dashboard', 'pl_s4_dash');
            for (const [door, answer] of [['plain', read], ['layers', layers], ['published', published]] as const) {
                expect([door, answer.status, answer.body?.code ?? answer.body?.error?.code], JSON.stringify(answer.body))
                    .toEqual([door, 409, 'RESOURCE_CONFLICT']);
                for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(JSON.stringify(answer.body)).toContain(pkg);
            }
            expect(candidatesOf(read.body), JSON.stringify(read.body)).toEqual([OTHER_PKG, THIRD_PKG].sort());
            expect(candidatesOf(layers.body), JSON.stringify(layers.body)).toEqual([OTHER_PKG, THIRD_PKG].sort());
            noTrace([read, layers, published]);
        }, 60_000);

    // [#34440 contract review S2; #38753 (folded #38771), #32354] Beside rows
    // bound to ONE enabled package (its row and a package-less row), with the
    // disabled package holding the name only as code, every bare door answers
    // as it does without the disabled package: the enabled package's row.
    // FROM (`main` 8338d070, the CONTROL "left as it was"): every bare read
    // answered 404, in both orders, with or without an environment item in
    // the registry's bare slot. The answer is compared with the same fixture
    // minus the disabled package's code item, so it can never pass on a 404.
    it.each(ORDERS)('%s: one bound package beside a disabled code holder is served on every bare door, as without the disabled package, whatever the bare slot holds', async (_order, packages) => {
        for (const environmentItem of [false, true]) {
            const answers = [];
            for (const disabledShips of [true, false]) {
                const host = setup();
                for (const pkg of packages) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
                if (disabledShips) host.registry.registerItem('dashboard', { name: 'pl_s2_dash', label: 'disabled code', widgets: [] } as any, 'name', PKG);
                for (const pkg of [OTHER_PKG, null]) await lay(host, 'pl_s2_dash', pkg);
                if (environmentItem) host.registry.registerItem('dashboard', { name: 'pl_s2_dash', label: 'package-less row', widgets: [] } as any, 'name');
                host.registry.disablePackage(PKG);
                const read = await host.plain('dashboard', 'pl_s2_dash');
                const layers = await host.layers('dashboard', 'pl_s2_dash');
                const published = await host.published('dashboard', 'pl_s2_dash');
                answers.push([read.status, read.body?.item?.label, read.body?.packageId, layers.status, layers.body?.effective?.label, published.status, published.body?.label]);
                if (disabledShips) noTrace([read, layers, published]);
            }
            expect([environmentItem, answers[0]], JSON.stringify(answers)).toEqual([environmentItem, [200, 'healthy row', OTHER_PKG, 200, 'healthy row', 200, 'healthy row']]);
            expect([environmentItem, answers[0]]).toEqual([environmentItem, answers[1]]);
        }
    }, 60_000);
});

/**
 * [ruling record 6787890900] An object the caller may not read is answered on
 * every object door exactly as a name with nothing behind it — decided BEFORE
 * the store is read, so no store answer about that object (the protocol's own
 * refusal of a disabled package's object among them) reaches the caller.
 */
describe('[ruling record 6787890900] RestServer: an object the caller may not read is answered as a missing name before any store read', () => {
    /**
     * A security service that admits `healthy_gadget` alone — as the real one
     * answers: an object the caller holds no read grant on, and a name with no
     * object behind it, are both not admitted.
     */
    const hidingDemo = () => ({
        getMetadataReadableFields: async () => ['name'],
        canReadObject: async (object: string) => object === 'healthy_gadget',
    });
    /** The answer, with the requested name written out of it (a `Link` header echoes the path it was asked on). */
    const answerOf = (r: { status: number; body: unknown; headers?: Record<string, string> }, name: string) =>
        JSON.stringify({ status: r.status, body: r.body, headers: r.headers ?? {} }).split(name).join('NAME');

    for (const disabledPackage of [false, true]) {
        it(`the plain read, /layers, ?layers=true and /state answer exactly as for a missing name${disabledPackage ? ' — its package disabled' : ''}`, async () => {
            const host = setup();
            await seed(host.protocol, host.registry);
            (host.rest as any).securityServiceProvider = async () => hidingDemo();
            if (disabledPackage) host.registry.disablePackage(PKG);
            const layered = vi.spyOn(host.protocol as any, 'getMetaItemLayered');
            const byName = vi.spyOn(host.protocol as any, 'getMetaItem');
            const cached = vi.spyOn(host.protocol as any, 'getMetaItemCached');
            const doors = {
                plain: (name: string) => host.plain('object', name),
                // A NAMED member: decided before the store, exactly as without one.
                plainMember: (name: string) => host.plainWith('object', name, { member: 'en' }),
                layers: (name: string) => host.layers('object', name),
                layersFlag: (name: string) => host.layersFlag('object', name),
                state: (name: string) => host.state(name),
            };
            for (const [door, read] of Object.entries(doors)) {
                const missing = await read('no_such_gadget');
                expect(missing.status, door).toBe(404);
                layered.mockClear();
                byName.mockClear();
                cached.mockClear();
                expect(answerOf(await read('demo_gadget'), 'demo_gadget'), door).toBe(answerOf(missing, 'no_such_gadget'));
                expect(cached.mock.calls.filter(([request]: any[]) => request?.name === 'demo_gadget'), door).toEqual([]);
                // Decided before the store: neither read is ever asked about it.
                expect(layered.mock.calls.filter(([request]: any[]) => request?.name === 'demo_gadget'), door).toEqual([]);
                expect(byName.mock.calls.filter(([request]: any[]) => request?.name === 'demo_gadget'), door).toEqual([]);
            }
            // Control: the readable object, same caller and service, is served on every door.
            expect((await doors.plain('healthy_gadget')).status).toBe(200);
            expect((await doors.layers('healthy_gadget')).status).toBe(200);
            expect((await doors.state('healthy_gadget')).status).toBe(200);
        }, 60_000);
    }

    it('/state: an object read that cannot be evaluated is the field-visibility fault, never the state answer', async () => {
        const host = setup();
        await seed(host.protocol, host.registry);
        (host.rest as any).securityServiceProvider = async () => ({
            getMetadataReadableFields: async () => ['name'],
            canReadObject: async () => { throw new Error('security service unhealthy (test)'); },
        });
        const answer = await host.state('healthy_gadget');
        expect({ status: answer.status, code: answer.body?.error?.code ?? answer.body?.code })
            .toEqual({ status: 503, code: 'FIELD_VISIBILITY_UNRESOLVED' });
    }, 60_000);
});

/**
 * [#32814] The bare doors at the member only a holder's customization pair
 * stores, where every package holding the name is disabled: an `email_template`
 * one module of an App ships (`en-US`), the App's pair (`<App>.custom`)
 * storing an undeclared `fr-FR` row. FROM (`main` e540baf88, measured on the
 * protocol): the plain read served the pair's row. TO: the missing name, as
 * with no row stored, on the plain read and the layered view; re-enabled, the
 * pair's row on both.
 */
describe('[#32814] RestServer: a pair row of a name only a disabled package holds, read naming no package', () => {
    const APP = 'com.qa.suite';
    const MODULE = 'com.qa.suitex';
    const PAIR = `${APP}.custom`;
    const install = (host: ReturnType<typeof setup>) => {
        host.registry.installPackage({ id: APP, name: APP, version: '1.0.0', type: 'app', namespace: 'suite' } as any, 'code');
        host.registry.installPackage({ id: MODULE, name: MODULE, version: '1.0.0', type: 'module', namespace: 'suitex', dependencies: { [APP]: '^1.0.0' } } as any, 'code');
        host.registry.registerItem('email_template', {
            name: 'welcome', label: 'suitex en-US', locale: 'en-US', subject: 'en', bodyHtml: '<p>x</p>',
        } as any, 'name', MODULE);
    };
    const pairRow = (host: ReturnType<typeof setup>) => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'email_template', name: 'welcome', package_id: PAIR, bundle_member: 'fr-FR', state: 'active', scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>' }),
    });

    it.each([['the row saved, then the module disabled', false], ['the module disabled, then the row saved', true]] as const)('%s: the plain read and `/layers` at the member answer 404, never the pair\'s row; re-enabled, the pair\'s row', async (_order, disableFirst) => {
        const host = setup();
        install(host);
        if (disableFirst) host.registry.disablePackage(MODULE);
        await pairRow(host);
        if (!disableFirst) host.registry.disablePackage(MODULE);
        const read = await host.plainWith('email_template', 'welcome', { member: 'fr-FR' });
        const layers = await host.layers('email_template', 'welcome', { member: 'fr-FR' });
        expect([read.status, read.body?.error?.code], JSON.stringify(read.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
        expect([layers.status, layers.body?.error?.code], JSON.stringify(layers.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
        for (const answer of [read, layers]) expect(JSON.stringify(answer.body ?? null)).not.toContain('pair fr-FR');
        // CONTROL — the module enabled again: the pair's row on both doors.
        host.registry.enablePackage(MODULE);
        const again = await host.plainWith('email_template', 'welcome', { member: 'fr-FR' });
        const againLayers = await host.layers('email_template', 'welcome', { member: 'fr-FR' });
        expect([again.status, again.body?.item?.label], JSON.stringify(again.body)).toEqual([200, 'pair fr-FR']);
        expect([againLayers.status, againLayers.body?.effective?.label], JSON.stringify(againLayers.body)).toEqual([200, 'pair fr-FR']);
    }, 60_000);

    it('CONTROL — no row stored: the plain read at the member answers the same 404', async () => {
        const host = setup();
        install(host);
        host.registry.disablePackage(MODULE);
        const read = await host.plainWith('email_template', 'welcome', { member: 'fr-FR' });
        expect([read.status, read.body?.error?.code], JSON.stringify(read.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
    }, 60_000);
});

/**
 * [ADR-0106 D1/D3/D5, #34901] The served object read names a disabled
 * package's withheld fields in its `_withheldFields` read decoration; this
 * door's projection keeps an entry only for a caller the security service's
 * `getMetadataReadableWithheldFields` admits, judged against the field's
 * STORAGE definition. Real protocol, real registry and the real
 * `SecurityPlugin`'s registered service: package `PROJECTS` extends `m1_deal`
 * with `m1_project`, guarded by the capability `view_projects`, and is
 * disabled. FROM (the head before this fix): every caller was served the entry,
 * both denied ones included. TO: only the admitted caller is.
 */
describe('[ADR-0106 D1/D3, #34901] RestServer: a disabled package\'s withheld field, per caller', () => {
    const DEALS = 'com.qa.m1.deals';
    const PROJECTS = 'com.qa.m1.projects';
    const OBJECT = 'm1_deal';
    const set = (name: string, extra: Record<string, unknown> = {}) =>
        ({ name, label: name, objects: { [OBJECT]: { allowRead: true } }, ...extra });
    const SETS = [
        set('member_default'),
        set('deny_project', { systemPermissions: ['view_projects'], fields: { [`${OBJECT}.m1_project`]: { readable: false, editable: false } } }),
        set('open'),
        set('projects_viewer', { systemPermissions: ['view_projects'] }),
        set('projects_viewer_too', { systemPermissions: ['view_projects'] }),
    ];
    /** Denied by a permission set's `readable: false`; denied by the stored field's `requiredPermissions`; admitted (twice, for the 304 cohort). */
    const CALLERS: Record<string, Record<string, unknown>> = {
        'denied by a permission set': { userId: 'u_deny', positions: [], permissions: ['deny_project'] },
        'denied by requiredPermissions': { userId: 'u_open', positions: [], permissions: ['open'] },
        admitted: { userId: 'u_viewer', positions: [], permissions: ['projects_viewer'] },
        'admitted, another set': { userId: 'u_viewer2', positions: [], permissions: ['projects_viewer_too'] },
    };
    const WITHHELD = { m1_project: { packageId: PROJECTS } };

    async function realSecurityService(registry: SchemaRegistry) {
        // Where the plugin's catalog reads the sets once it binds to this registry at start.
        for (const s of SETS) registry.registerItem('permission', s as any, 'name' as any);
        const ql = {
            registerMiddleware: () => {},
            getSchema: (n: string) => registry.getObject(n) ?? null,
            findOne: async (object: string, query?: any) => { assertEngineFindOnePredicate(object, query); return null; },
            registry,
        };
        const metadata = { get: async (_t: string, n: string) => registry.getObject(n) ?? null, list: async () => SETS };
        const services: Record<string, unknown> = { manifest: { register: vi.fn() }, objectql: ql, metadata };
        const registerService = vi.fn();
        const ctx = {
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            registerService,
            getService: (n: string) => { if (!(n in services)) throw new Error(`no ${n}`); return services[n]; },
        };
        const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' } as any);
        await plugin.init(ctx as any);
        await plugin.start(ctx as any);
        return registerService.mock.calls.find((c: unknown[]) => c[0] === 'security')?.[1] as Record<string, unknown>;
    }

    async function withheldHost(caller: Record<string, unknown>, options: { cached?: boolean; dropMember?: boolean } = {}) {
        const host = setup(undefined, caller);
        host.registry.installPackage({ id: DEALS, name: DEALS, version: '1.0.0', type: 'app', namespace: 'm1' } as any, 'code');
        host.registry.installPackage({ id: PROJECTS, name: PROJECTS, version: '1.0.0', type: 'module', namespace: 'm1', dependencies: { [DEALS]: '^1.0.0' } } as any, 'code');
        host.registry.registerObject({
            name: OBJECT, label: 'Deal',
            fields: { name: { name: 'name', type: 'text', label: 'Name' }, amount: { name: 'amount', type: 'number', label: 'Amount' } },
        } as any, DEALS, 'm1', 'own');
        host.registry.registerObject({
            name: OBJECT,
            fields: { m1_project: { name: 'm1_project', type: 'text', label: 'Project', requiredPermissions: ['view_projects'] } },
        } as any, PROJECTS, 'm1', 'extend');
        host.registry.disablePackage(PROJECTS);
        const security = await realSecurityService(host.registry);
        const served = options.dropMember ? { ...security, getMetadataReadableWithheldFields: undefined } : security;
        (host.rest as any).securityServiceProvider = async () => served;
        if (options.cached === false) (host.protocol as any).getMetaItemCached = undefined;
        const read = async (pattern: string, path: string, params: Record<string, string>) => {
            const route = host.rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}${pattern}`);
            if (!route) throw new Error(`GET ${pattern} is not registered`);
            const res = makeRes();
            await route.handler({ method: 'GET', path: `${META}${path}`, params, query: {}, body: {}, headers: {} }, res);
            return { status: res.statusCode, body: res.body, headers: res.headers as Record<string, string> };
        };
        return {
            item: () => read('/:type/:name', `/object/${OBJECT}`, { type: 'object', name: OBJECT }),
            list: () => read('/:type', '/object', { type: 'object' }),
        };
    }
    const itemOf = (body: any) => body?.item ?? body?.data?.item ?? body;
    const listed = (body: any) => {
        const items: any[] = Array.isArray(body) ? body : body?.items ?? body?.data?.items ?? body?.data ?? [];
        return items.find((i) => i?.name === OBJECT);
    };

    for (const cached of [true, false]) {
        it(`the item read (${cached ? 'cached' : 'uncached'}): only the admitted caller is told the field is withheld`, async () => {
            const seen: Record<string, unknown> = {};
            for (const [label, caller] of Object.entries(CALLERS)) {
                const answer = await (await withheldHost(caller, { cached })).item();
                expect(answer.status, label).toBe(200);
                expect(Object.keys(itemOf(answer.body)?.fields ?? {}), label).toContain('amount');
                seen[label] = itemOf(answer.body)?._withheldFields ?? null;
            }
            expect(seen).toEqual({
                'denied by a permission set': null,
                'denied by requiredPermissions': null,
                admitted: WITHHELD,
                'admitted, another set': WITHHELD,
            });
        }, 60_000);
    }

    it('the object list read: only the admitted caller is told the field is withheld', async () => {
        const seen: Record<string, unknown> = {};
        for (const [label, caller] of Object.entries(CALLERS)) {
            const answer = await (await withheldHost(caller)).list();
            expect(answer.status, label).toBe(200);
            seen[label] = listed(answer.body)?._withheldFields ?? null;
        }
        expect(seen).toEqual({
            'denied by a permission set': null,
            'denied by requiredPermissions': null,
            admitted: WITHHELD,
            'admitted, another set': WITHHELD,
        });
    }, 60_000);

    it('[D3] the cached read\'s ETag differs between callers who see different withheld sets, and is equal for the same set', async () => {
        const etag: Record<string, string | undefined> = {};
        for (const [label, caller] of Object.entries(CALLERS)) {
            etag[label] = (await (await withheldHost(caller)).item()).headers.ETag;
        }
        expect(etag.admitted).toBeTruthy();
        expect(etag['denied by a permission set']).not.toBe(etag.admitted);
        expect(etag['denied by a permission set']).toBe(etag['denied by requiredPermissions']);
        expect(etag.admitted).toBe(etag['admitted, another set']);
    }, 60_000);

    it('fails closed: a security service without the member drops the entry for every caller, the admitted one included', async () => {
        for (const [label, caller] of Object.entries(CALLERS)) {
            const host = await withheldHost(caller, { dropMember: true });
            const item = await host.item();
            expect(item.status, label).toBe(200);
            expect(itemOf(item.body)?._withheldFields, label).toBeUndefined();
            expect(listed((await host.list()).body)?._withheldFields, label).toBeUndefined();
        }
    }, 60_000);
});

/**
 * [#37915, ADR-0150 D3] `GET /meta/:type/:name/history` of a name only a
 * disabled package holds, over the real ObjectQL engine (better-sqlite3
 * `:memory:`, the real `sys_metadata*` objects) so the history rows are the
 * protocol's own: `com.acme.mail` ships `acme.welcome` in `en-US` and
 * `zh-CN`, and the environment saved two versions at `fr-FR`, a member the
 * package never shipped. An `email_template` is no type `eventDoorRefusal`
 * fetches, so the protocol's answer is the door's.
 */
describe('[#37915] RestServer: the history naming no package of a name only a disabled package holds', () => {
    const MAIL = 'com.acme.mail';
    const NAME = 'acme.welcome';
    const template = (locale: string, subject: string) => ({ name: NAME, label: 'Welcome', locale, subject, bodyHtml: `<p>${subject}</p>` });

    it('answers the plain read\'s 404 body, byte for byte, while the package is disabled; re-enabled, the versions; `?package=` answers as before', async () => {
        const engine = new ObjectQL();
        engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
        await engine.init();
        try {
            for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
                engine.registry.registerObject(o as any, 'test-package');
            }
            await engine.syncSchemas();
            engine.registerApp({
                id: MAIL, name: 'acme_mail', version: '1.0.0', namespace: 'acmemail',
                emailTemplates: [template('en-US', 'PKG en'), template('zh-CN', 'PKG zh')],
            } as any);
            const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map(), 'env_prod');
            await protocol.loadMetaFromDb();
            for (const subject of ['SAVED fr 1', 'SAVED fr 2']) {
                await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', subject) } as any);
            }
            const server = {
                get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
                listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
            };
            const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
            (rest as any).resolveExecCtx = async () => ({ isSystem: true });
            (rest as any).objectQLProvider = async () => engine;
            rest.registerRoutes();
            const get = async (suffix: string, query: Record<string, string>) => {
                const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type/:name${suffix}`);
                if (!route) throw new Error(`GET /:type/:name${suffix} is not registered`);
                const res = makeRes();
                await route.handler({ method: 'GET', path: `${META}/email_template/${NAME}${suffix}`, params: { type: 'email_template', name: NAME }, query, body: {}, headers: {} }, res);
                return { status: res.statusCode as number, body: res.body };
            };
            const history = (query: Record<string, string> = {}) => get('/history', { member: 'fr-FR', ...query });
            const enabled = await history();
            expect([enabled.status, enabled.body?.events?.length], JSON.stringify(enabled.body)).toEqual([200, 2]);
            const namedBefore = await history({ package: MAIL });

            engine.registry.disablePackage(MAIL);
            const read = await get('', { member: 'fr-FR' });
            expect([read.status, read.body?.error?.code], JSON.stringify(read.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
            // FROM (`main` ee9fd3d4): `200` with both versions. TO: the plain read's own answer.
            const withheld = await history();
            expect([withheld.status, withheld.body?.error?.code], JSON.stringify(withheld.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
            expect(JSON.stringify(withheld.body)).toBe(JSON.stringify(read.body));
            expect(JSON.stringify(withheld.body)).not.toContain(MAIL);
            // The history naming the package answers as it did with the package enabled.
            expect(await history({ package: MAIL })).toEqual(namedBefore);

            // CONTROL — re-enabled: both versions again.
            engine.registry.enablePackage(MAIL);
            const again = await history();
            expect([again.status, again.body?.events?.length], JSON.stringify(again.body)).toEqual([200, 2]);
        } finally {
            await engine.destroy().catch(() => undefined);
        }
    }, 60_000);
});

/**
 * [#38753 (folded #38769), ADR-0150 D3/D5, #32354] Rows bound to a disabled
 * package D and to E, the only ENABLED package that ships the name: the bare
 * read serves E and the bare publish save writes E's row, so the bare delete
 * and the bare draft discard act at E's address, as without D, and D's rows
 * stay byte-unchanged. FROM (`main` 8338d070, measured on this fixture, both
 * save orders, D shipping the name in code or not): both refused `409
 * RESOURCE_CONFLICT` naming D and E. The bare draft save too writes E's
 * draft, as without D; FROM (`main` 444dce61): it refused `409` naming D
 * and E.
 */
describe('[#38753] RestServer: the bare delete and draft discard beside a disabled package\'s rows and the one enabled shipper', () => {
    const lay = (host: ReturnType<typeof setup>, pkg: string, label: string, state: 'active' | 'draft') => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'dashboard', name: 'one_shipper_dash', package_id: pkg, state, scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name: 'one_shipper_dash', label, widgets: [] }),
    });
    const rowsOf = async (host: ReturnType<typeof setup>) => ((await (host.protocol as any).engine.find('sys_metadata', { where: { type: 'dashboard', name: 'one_shipper_dash' } })) as any[])
        .map((row) => `${row.state}:${row.package_id}:${row.metadata}`).sort();
    const boot = async (order: readonly string[], withD: boolean, disabledShips: boolean) => {
        const host = setup();
        for (const pkg of [PKG, OTHER_PKG]) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        host.registry.registerItem('dashboard', { name: 'one_shipper_dash', label: 'healthy code', widgets: [] } as any, 'name', OTHER_PKG);
        if (withD && disabledShips) host.registry.registerItem('dashboard', { name: 'one_shipper_dash', label: 'disabled code', widgets: [] } as any, 'name', PKG);
        for (const state of ['active', 'draft'] as const) {
            for (const pkg of order) if (withD || pkg !== PKG) await lay(host, pkg, `${pkg === PKG ? 'disabled' : 'healthy'} ${state}`, state);
        }
        host.registry.disablePackage(PKG);
        return host;
    };
    const CELLS = (['disabled saved first', 'enabled saved first'] as const).flatMap((order) => [false, true].map((disabledShips) =>
        [`${order}, D ${disabledShips ? 'ships the name in code' : 'holds rows only'}`, order === 'disabled saved first' ? [PKG, OTHER_PKG] : [OTHER_PKG, PKG], disabledShips] as const));

    it.each(CELLS)('%s: the bare delete and the bare draft discard remove E\'s row and draft, as without D, and D\'s rows stay', async (_label, order, disabledShips) => {
        const effects: Array<{ deleted: string[]; discarded: string[] }> = [];
        for (const withD of [true, false]) {
            const host = await boot(order, withD, disabledShips);
            const read = await host.plain('dashboard', 'one_shipper_dash');
            expect([withD, read.status, read.body?.item?.label], JSON.stringify(read.body)).toEqual([withD, 200, 'healthy active']);
            const before = await rowsOf(host);
            const discarded = await (host.protocol as any).deleteMetaItem({ type: 'dashboard', name: 'one_shipper_dash', state: 'draft' });
            expect([withD, discarded?.success, String(discarded?.message)], JSON.stringify(discarded)).toEqual([withD, true, expect.stringContaining(`package=${OTHER_PKG}`)]);
            const afterDiscard = await rowsOf(host);
            const deleted = await (host.protocol as any).deleteMetaItem({ type: 'dashboard', name: 'one_shipper_dash' });
            expect([withD, deleted?.success, String(deleted?.message)], JSON.stringify(deleted)).toEqual([withD, true, expect.stringContaining(`package=${OTHER_PKG}`)]);
            const afterDelete = await rowsOf(host);
            effects.push({
                discarded: before.filter((row) => !afterDiscard.includes(row)),
                deleted: afterDiscard.filter((row) => !afterDelete.includes(row)),
            });
            // D's rows, both states, byte-unchanged.
            expect(afterDelete.filter((row) => row.includes(`:${PKG}:`)), 'D\'s rows').toEqual(before.filter((row) => row.includes(`:${PKG}:`)));
        }
        expect(effects[0], JSON.stringify(effects)).toEqual(effects[1]);
        expect(effects[0].discarded.map((row) => row.split(':').slice(0, 2).join(':'))).toEqual([`draft:${OTHER_PKG}`]);
        expect(effects[0].deleted.map((row) => row.split(':').slice(0, 2).join(':'))).toEqual([`active:${OTHER_PKG}`]);
    }, 60_000);

    it.each(CELLS)('%s: the bare draft save writes E\'s draft, as without D, never 409 naming D, and D\'s rows stay', async (_label, order, disabledShips) => {
        const effects: Array<{ removed: string[]; added: string[] }> = [];
        for (const withD of [true, false]) {
            const host = await boot(order, withD, disabledShips);
            const before = await rowsOf(host);
            const saved = await (host.protocol as any).saveMetaItem({
                type: 'dashboard', name: 'one_shipper_dash', mode: 'draft',
                item: { name: 'one_shipper_dash', label: 'edited draft', widgets: [] },
            }).catch((error: any) => ({ refused: `${error?.code}:${error?.status ?? error?.httpStatus}:${error?.message}` }));
            expect([withD, saved?.refused], String(saved?.refused)).toEqual([withD, undefined]);
            const after = await rowsOf(host);
            effects.push({
                removed: before.filter((row) => !after.includes(row)),
                added: after.filter((row) => !before.includes(row)),
            });
            // D's rows, both states, byte-unchanged.
            expect(after.filter((row) => row.includes(`:${PKG}:`)), 'D\'s rows').toEqual(before.filter((row) => row.includes(`:${PKG}:`)));
        }
        expect(effects[0], JSON.stringify(effects)).toEqual(effects[1]);
        expect(effects[0].removed.map((row) => row.split(':').slice(0, 2).join(':'))).toEqual([`draft:${OTHER_PKG}`]);
        expect(effects[0].added.map((row) => row.split(':').slice(0, 2).join(':'))).toEqual([`draft:${OTHER_PKG}`]);
        expect(effects[0].added.join('\n')).toContain('edited draft');
    }, 60_000);

    it('CONTROL — a second enabled shipper: the bare delete, draft discard and draft save still refuse 409 naming the two enabled shippers, never D, and nothing is written', async () => {
        const THIRD_PKG = 'app.third_demo';
        const host = await boot([PKG, OTHER_PKG], true, true);
        host.registry.installPackage({ id: THIRD_PKG, name: THIRD_PKG, version: '1.0.0' } as any, 'code');
        host.registry.registerItem('dashboard', { name: 'one_shipper_dash', label: 'third code', widgets: [] } as any, 'name', THIRD_PKG);
        const before = await rowsOf(host);
        for (const state of [undefined, 'draft'] as const) {
            let refusal: any;
            try { await (host.protocol as any).deleteMetaItem({ type: 'dashboard', name: 'one_shipper_dash', ...(state ? { state } : {}) }); } catch (error) { refusal = error; }
            expect([state, refusal?.code, refusal?.status ?? refusal?.httpStatus], String(refusal?.message)).toEqual([state, 'RESOURCE_CONFLICT', 409]);
            for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(String(refusal?.message)).toContain(pkg);
            expect(String(refusal?.message)).not.toContain(PKG);
        }
        let saveRefusal: any;
        try {
            await (host.protocol as any).saveMetaItem({
                type: 'dashboard', name: 'one_shipper_dash', mode: 'draft',
                item: { name: 'one_shipper_dash', label: 'edited draft', widgets: [] },
            });
        } catch (error) { saveRefusal = error; }
        expect([saveRefusal?.code, saveRefusal?.status ?? saveRefusal?.httpStatus], String(saveRefusal?.message)).toEqual(['RESOURCE_CONFLICT', 409]);
        for (const pkg of [OTHER_PKG, THIRD_PKG]) expect(String(saveRefusal?.message)).toContain(pkg);
        expect(String(saveRefusal?.message)).not.toContain(PKG);
        expect(await rowsOf(host)).toEqual(before);
    }, 60_000);

    /**
     * [#38753 (folded delete-receipt finding), ADR-0150 D3, #32354] The
     * receipts of those writes say what the read naming no package serves
     * once they land, so a disabled package's row is no remaining overlay and
     * is never named: each receipt reads as it reads without D (its `[seq=N]`
     * aside), the delete naming E and the no-op repeats included. FROM (`main`
     * 645e6b15 with the re-address above): the delete answered "still carries
     * another overlay: its row bound to package 'D' remains", and the repeats
     * "so nothing was deleted (discarded): its row (draft) bound to package
     * 'D' remains".
     */
    const receiptsOf = async (host: ReturnType<typeof setup>, packageId: string | undefined): Promise<string[]> => {
        const named = packageId === undefined ? {} : { packageId };
        const receipts: string[] = [];
        for (const request of [{ state: 'draft' }, {}, { state: 'draft' }, {}]) {
            const answer = await (host.protocol as any).deleteMetaItem({ type: 'dashboard', name: 'one_shipper_dash', ...named, ...request });
            receipts.push(`${answer?.success}:${answer?.reset}:${String(answer?.message).replace(/ \[seq=\d+\]$/, '')}`);
        }
        return receipts;
    };
    it.each(CELLS)('%s: the delete and discard receipts, bare and naming E, read as without D and never name D', async (_label, order, disabledShips) => {
        for (const packageId of [undefined, OTHER_PKG]) {
            const answers: string[][] = [];
            for (const withD of [true, false]) answers.push(await receiptsOf(await boot(order, withD, disabledShips), packageId));
            expect([packageId, answers[0]], JSON.stringify(answers)).toEqual([packageId, answers[1]]);
            expect(answers[0].join('\n')).not.toContain(PKG);
            expect(answers[0][1], 'the delete removed E\'s row').toContain(`package=${OTHER_PKG}`);
        }
    }, 60_000);
});

/**
 * [#38753 (folded delete-receipt finding), ADR-0150 D2/D3, #32354] One
 * enabled package E's row (beside a package-less row or not) of a name a
 * DISABLED package ships in code only: the delete of E's row, bare or naming
 * E, says what is left as it says without the disabled package's code item.
 * A disabled package's code is no artifact default a delete resets to, and
 * its row is no remaining overlay. FROM (`main` 645e6b15): "Customization
 * overlay deleted (package=E) — reset to artifact default" (or "still carries
 * another overlay"), where without the disabled code the same delete answers
 * "it no longer exists" (or "and it still exists").
 */
describe('[#38753] RestServer: the delete receipt beside a disabled package that ships the name in code only', () => {
    const lay = (host: ReturnType<typeof setup>, pkg: string | null) => (host.protocol as any).engine.insert('sys_metadata', {
        type: 'dashboard', name: 'code_only_dash', package_id: pkg, state: 'active', scope: 'platform', strategy: 'merge', version: 1,
        metadata: JSON.stringify({ name: 'code_only_dash', label: pkg === null ? 'package-less row' : 'healthy row', widgets: [] }),
    });
    const receiptOf = async (packagelessRow: boolean, disabledShips: boolean, packageId: string | undefined): Promise<string> => {
        const host = setup();
        for (const pkg of [PKG, OTHER_PKG]) host.registry.installPackage({ id: pkg, name: pkg, version: '1.0.0' } as any, 'code');
        if (disabledShips) host.registry.registerItem('dashboard', { name: 'code_only_dash', label: 'disabled code', widgets: [] } as any, 'name', PKG);
        await lay(host, OTHER_PKG);
        if (packagelessRow) await lay(host, null);
        host.registry.disablePackage(PKG);
        const answer = await (host.protocol as any).deleteMetaItem({ type: 'dashboard', name: 'code_only_dash', ...(packageId === undefined ? {} : { packageId }) })
            .catch((error: any) => ({ refused: `${error?.code}:${error?.message}` }));
        return answer?.refused ?? `${answer?.success}:${answer?.reset}:${String(answer?.message).replace(/ \[seq=\d+\]$/, '')}`;
    };
    it.each([[false], [true]] as const)('package-less row %s: the delete of E\'s row reads as without the disabled code item', async (packagelessRow) => {
        for (const packageId of [undefined, OTHER_PKG]) {
            const withD = await receiptOf(packagelessRow, true, packageId);
            const withoutD = await receiptOf(packagelessRow, false, packageId);
            expect([packageId, withD]).toEqual([packageId, withoutD]);
            expect(withD).toContain(`package=${OTHER_PKG}`);
            expect(withD).not.toContain('artifact default');
        }
    }, 60_000);
});
