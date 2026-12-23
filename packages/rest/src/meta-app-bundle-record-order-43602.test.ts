// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43602] A record opens the same page from `GET /meta/app/:appId/bundle` as
 * from the page list, also when the app's navigation names a record page of
 * its object.
 *
 * Over the real ObjectQL engine and the real metadata protocol
 * (better-sqlite3 `:memory:`), so the page list, its order and each member are
 * the product's own, on the mounted routes of a real `RestServer`. The case of
 * two packages that ship one page name is
 * `meta-app-bundle-shared-names-43302.test.ts`'s; here it is one of the sets.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { AppMetadataBundleResponseSchema } from '@objectstack/spec/api';
import { defaultRecordPageObject } from '@objectstack/spec/ui';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
// Explicit `.js` extension: NodeNext resolution (see the sibling meta tests).
import { RestServer } from './rest-server.js';

const META = '/api/v1/meta';
const BASE = 'com.acme.base';
const SALES = 'com.acme.sales';
const STORE = 'com.acme.store';
const print = { print: { paperSize: 'A4' } };

const object = (name: string) => ({
    name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } },
});
const page = (name: string, extra: Record<string, unknown> = {}) =>
    ({ name, label: name, type: 'record', object: 'base_invoice', regions: [], ...extra });
const navObject = (objectName: string) => ({ id: `nav_${objectName}`, type: 'object', objectName, label: objectName });
const navPage = (pageName: string) => ({ id: `nav_page_${pageName}`, type: 'page', pageName });
const app = (name: string, navigation: any[]) => ({ name, label: name, navigation });
const manifest = (id: string, extra: Record<string, unknown>) => {
    const namespace = id.split('.').pop()!;
    return { id, name: `acme_${namespace}`, version: '1.0.0', namespace, ...extra };
};

const engines: ObjectQL[] = [];
afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.destroy().catch(() => undefined);
});

/** One mounted server holding `packages`, installed in order. */
async function boot(packages: readonly Record<string, any>[]) {
    const engine = new ObjectQL();
    engines.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    await engine.syncSchemas();
    for (const m of packages) engine.registerApp(m as any);
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map(), 'env_prod');
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'u_1' });
    rest.objectQLProvider = async () => engine;
    rest.registerRoutes();
    const get = async (pattern: string, params: Record<string, string>, query: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}${pattern}`);
        if (!route) throw new Error(`GET ${pattern} is not registered`);
        const res: any = { statusCode: 200, body: undefined };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: any) => { res.body = b; return res; };
        res.header = () => res; res.send = () => res; res.setHeader = () => res; res.write = () => true; res.end = () => {};
        const path = `${META}${pattern.replace(/:(\w+)/g, (_m, key) => params[key]!)}`;
        await route.handler({ method: 'GET', path, params, query, body: {}, headers: {} }, res);
        return res as { statusCode: number; body: any };
    };
    return {
        bundle: (appId: string) => get('/app/:appId/bundle', { appId }),
        /** The page's own read at its package's address, the envelope a member is. */
        item: (name: string, packageId: string) => get('/:type/:name', { type: 'page', name }, { package: packageId }),
        /** The page list the console reads when it holds no bundle. */
        pages: async (): Promise<any[]> => (await protocol.getMetaItems({ type: 'page' } as any) as any).items,
    };
}

/**
 * The page the console's record route opens for `objectName` in `appId`, in
 * the order of `usePageAssignment` (`@object-ui/react`): the page scoped to
 * the app, the object's default page, then the first page with no `print`.
 */
const opens = (pages: any[], objectName: string, appId: string): string | undefined => {
    const own = pages.filter((p) => p.type === 'record' && p.object === objectName);
    const opened = own.find((p) => defaultRecordPageObject(p, appId) === objectName)
        ?? own.find((p) => defaultRecordPageObject(p) === objectName)
        ?? own.find((p) => p.print === null || typeof p.print !== 'object');
    return opened && `${opened.name}@${opened._packageId}`;
};
const itemsOf = (res: { body: any }): any[] => res.body.pages.map((m: any) => m.item);
const namesOf = (res: { body: any }): string[] => res.body.pages.map((m: any) => m.name);

describe('[#43602] the navigation names a record page of an object the app opens', () => {
    /** One package: the invoice object, `pages`, and the app `sales` with `navigation` beside the invoices. */
    const one = (pages: any[], navigation: any[], objects: any[] = [object('base_invoice')]) =>
        boot([manifest(BASE, { objects, pages, apps: [app('sales', [navObject('base_invoice'), ...navigation])] })]);

    it('the record opens the first page of the list that is not for printing, as from the page list', async () => {
        const host = await one([page('document', print), page('detail'), page('summary')], [navPage('summary')]);
        const listed = await host.pages();
        expect(opens(listed, 'base_invoice', 'sales')).toBe(`detail@${BASE}`);
        const res = await host.bundle('sales');
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        expect(AppMetadataBundleResponseSchema.safeParse(res.body).success).toBe(true);
        // The page the navigation names is still held, at its place in the list.
        expect(namesOf(res)).toEqual(['document', 'detail', 'summary']);
        expect(opens(itemsOf(res), 'base_invoice', 'sales')).toBe(`detail@${BASE}`);
    });

    for (const [how, chosen] of [['isDefault', { isDefault: true }], ['apps', { apps: ['sales'] }]] as const) {
        it(`an author who wants the page the navigation names to open declares \`${how}\` on it`, async () => {
            const host = await one([page('detail'), page('summary', chosen)], [navPage('summary')]);
            expect(opens(await host.pages(), 'base_invoice', 'sales')).toBe(`summary@${BASE}`);
            expect(opens(itemsOf(await host.bundle('sales')), 'base_invoice', 'sales')).toBe(`summary@${BASE}`);
        });
    }

    it('a page only the navigation names stays in the bundle, in front and in navigation order', async () => {
        const host = await one(
            [
                page('detail'), page('summary'),
                page('receipt', { object: 'base_receipt' }),
                page('start', { type: 'home', object: undefined }),
                page('board', { type: 'list' }),
            ],
            // A list page of the object, a page of no object, a record page of an object the app does not open.
            [navPage('board'), navPage('start'), navPage('summary'), navPage('receipt')],
            [object('base_invoice'), object('base_receipt')],
        );
        const res = await host.bundle('sales');
        expect(res.body.objects.map((m: any) => m.name)).toEqual(['base_invoice']);
        expect(namesOf(res)).toEqual(['board', 'start', 'receipt', 'detail', 'summary']);
    });
});

describe('[#43602] a bundle whose navigation names no record page of its objects keeps its order and its bytes', () => {
    for (const [which, navigation, order] of [
        ['no page', [], ['document', 'board', 'detail']],
        ['a home page and a list page of the object', ['start', 'board'], ['start', 'board', 'document', 'detail']],
    ] as const) {
        it(`the navigation names ${which}: its pages in navigation order, then the bound pages in list order`, async () => {
            const host = await boot([manifest(BASE, {
                objects: [object('base_invoice')],
                pages: [page('document', print), page('board', { type: 'list' }), page('detail'), page('start', { type: 'home', object: undefined })],
                apps: [app('sales', [navObject('base_invoice'), ...navigation.map(navPage)])],
            })]);
            const res = await host.bundle('sales');
            const reads = await Promise.all(order.map(async (name) => (await host.item(name, BASE)).body));
            expect(JSON.stringify(res.body.pages)).toBe(JSON.stringify(reads));
        });
    }
});

describe('[#43602] over the page sets of one object: the bundle opens what the whole list opens', () => {
    type PageSet = ReadonlyArray<readonly [string, Record<string, unknown>]>;
    /** The sets of the shared-names test, and the card's; `self` becomes the shipping app. */
    const sets: readonly PageSet[] = [
        [['document', print]],
        [['document', {}], ['detail', {}]],
        [['detail', {}], ['document', {}]],
        [['detail', {}], ['document', { ...print, apps: ['self'] }]],
        [['letter', print], ['document', {}]],
        [['letter', {}], ['document', print]],
        [['document', print], ['detail', {}], ['letter', {}]],
    ];
    const names = ['document', 'detail', 'letter'];
    /** What the navigation names: nothing, one page, or two in either order. */
    const navigations: ReadonlyArray<readonly string[]> = [
        [], ...names.map((a) => [a]), ...names.flatMap((a) => names.filter((b) => b !== a).map((b) => [a, b])),
    ];
    const shippedAs = (set: PageSet, objectName: string, appId: string, pageName: (p: string) => string) =>
        set.map(([p, extra]) => page(pageName(p), { object: objectName, ...extra, ...('apps' in extra ? { apps: [appId] } : {}) }));

    // One server per set: a bundle reads the whole page list, so one server for every set would read a long one each time.
    it('one package', async () => {
        const wrong: string[] = [];
        let movedByNavigation = 0;
        for (const set of sets) {
            const objects: any[] = [];
            const pages: any[] = [];
            const apps: any[] = [];
            for (const [n, nav] of navigations.entries()) {
                objects.push(object(`base_o${n}`));
                pages.push(...shippedAs(set, `base_o${n}`, `app_${n}`, (p) => `${p}_${n}`));
                apps.push(app(`app_${n}`, [navObject(`base_o${n}`), ...nav.map((p) => navPage(`${p}_${n}`))]));
            }
            const host = await boot([manifest(BASE, { objects, pages, apps })]);
            const listed = await host.pages();
            for (const [n, nav] of navigations.entries()) {
                const [objectName, appId] = [`base_o${n}`, `app_${n}`];
                const expected = opens(listed, objectName, appId);
                const res = await host.bundle(appId);
                const got = res.statusCode === 200 ? opens(itemsOf(res), objectName, appId) : `answered ${res.statusCode}`;
                if (got !== expected) wrong.push(`[${set.map(([p]) => p)}] with [${nav}] named: ${got}, expected ${expected}`);
                // What the navigation's pages in front would open, as the route answered before.
                const inFront = [...nav.map((p) => listed.find((l) => l.name === `${p}_${n}`)).filter(Boolean), ...listed];
                if (opens(inFront, objectName, appId) !== expected) movedByNavigation += 1;
            }
        }
        expect(wrong).toEqual([]);
        // CONTROL: the sets hold apps whose navigation would move the page.
        expect(movedByNavigation).toBeGreaterThan(0);
    });

    for (const [shared, order] of [[false, 'sales first'], [false, 'store first'], [true, 'sales first'], [true, 'store first']] as const) {
        it(`two packages, ${order}, ${shared ? 'one page name in both' : 'each page name in one'}`, async () => {
            const wrong: string[] = [];
            const answered = { 200: 0, 409: 0 };
            for (const [i, a] of sets.entries()) {
                const objects: any[] = [];
                const shipped = { sales: { apps: [] as any[], pages: [] as any[] }, store: { apps: [] as any[], pages: [] as any[] } };
                for (const [n, b] of sets.entries()) {
                    objects.push(object(`base_o${n}`));
                    const pageName = (owner: string) => (p: string) => (shared ? `${p}_${n}` : `${owner}_${p}_${n}`);
                    const nav = navigations[(i + n) % navigations.length]!;
                    for (const [who, other, set] of [['sales', 'store', a], ['store', 'sales', b]] as const) {
                        // The first page named is the app's own at every second object; every other one is the other app's.
                        const named = nav.map((p, at) => navPage(pageName(at === 0 && (i + n) % 2 === 0 ? who : other)(p)));
                        shipped[who].pages.push(...shippedAs(set, `base_o${n}`, `${who}_${n}`, pageName(who)));
                        shipped[who].apps.push(app(`${who}_${n}`, [navObject(`base_o${n}`), ...named]));
                    }
                }
                const packages = [manifest(SALES, shipped.sales), manifest(STORE, shipped.store)];
                const host = await boot([manifest(BASE, { objects }), ...(order === 'sales first' ? packages : packages.reverse())]);
                const listed = await host.pages();
                for (const n of sets.keys()) {
                    for (const [who, packageId] of [['sales', SALES], ['store', STORE]] as const) {
                        const [objectName, appId] = [`base_o${n}`, `${who}_${n}`];
                        const opened = opens(listed, objectName, appId);
                        // Two pages of one name: the app ships the name, and the page that opens is the other app's.
                        const needsTwo = opened !== undefined && !opened.endsWith(`@${packageId}`)
                            && listed.some((p) => p._packageId === packageId && p.name === opened.split('@')[0]);
                        const res = await host.bundle(appId);
                        answered[res.statusCode as 200 | 409] += 1;
                        const got = res.statusCode === 200 ? opens(itemsOf(res), objectName, appId) : 'refused';
                        if (got !== (needsTwo ? 'refused' : opened)) wrong.push(`sets ${i} and ${n}, ${who}: ${got}, expected ${needsTwo ? 'refused' : opened}`);
                    }
                }
            }
            expect(wrong).toEqual([]);
            // CONTROL: only a shared name is ever refused, and both answers occur there.
            expect(answered[200]).toBeGreaterThan(0);
            expect(answered[409] > 0).toBe(shared);
        });
    }
});
