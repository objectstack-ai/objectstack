// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43302] `GET /meta/app/:appId/bundle` when several enabled packages ship a
 * page or a dashboard of one name.
 *
 * Over the real ObjectQL engine and the real metadata protocol
 * (better-sqlite3 `:memory:`), so the refusal of a bare name, the exact
 * address, the served `_packageId` and the change counters the validator memo
 * reads are the product's own, on the mounted routes of a real `RestServer`.
 *
 * `com.acme.base` ships the invoice object; `com.acme.sales` and
 * `com.acme.store` each ship an app that opens it and a print page `document`
 * for it, as the two apps in the card do.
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
import { sharedPageAddress } from './meta-app-bundle-routes.js';

const META = '/api/v1/meta';
const BASE = 'com.acme.base';
const SALES = 'com.acme.sales';
const STORE = 'com.acme.store';
const DESK = 'com.acme.desk';

const object = (name: string, extra: Record<string, unknown> = {}) => ({
    name, label: name, sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } }, ...extra,
});
/** A print page: drawn by name only, never as the object's record page. */
const printPage = (packageId: string, extra: Record<string, unknown> = {}) => ({
    name: 'document', label: `document of ${packageId}`, type: 'record', object: 'base_invoice', print: { paperSize: 'A4' }, regions: [], ...extra,
});
const openInvoices = { id: 'nav_invoices', type: 'object', objectName: 'base_invoice', label: 'Invoices' };
const app = (name: string, navigation: any[] = [openInvoices]) => ({ name, label: name, navigation });
const board = (label: string) => ({ name: 'board', label, widgets: [] });

const base = (extra: Record<string, unknown> = {}) => ({
    id: BASE, name: 'acme_base', version: '1.0.0', namespace: 'base', objects: [object('base_invoice')], ...extra,
});
const sales = (extra: Record<string, unknown> = {}) => ({
    id: SALES, name: 'acme_sales', version: '1.0.0', namespace: 'sales', apps: [app('sales')], pages: [printPage(SALES)], ...extra,
});
const store = (extra: Record<string, unknown> = {}) => ({
    id: STORE, name: 'acme_store', version: '1.0.0', namespace: 'store', apps: [app('store')], pages: [printPage(STORE)], ...extra,
});

const engines: ObjectQL[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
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
    for (const manifest of packages) engine.registerApp(manifest as any);
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map(), 'env_prod');
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'u_1' });
    rest.objectQLProvider = async () => engine;
    rest.registerRoutes();
    const get = async (pattern: string, params: Record<string, string>, query: Record<string, string> = {}, headers: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}${pattern}`);
        if (!route) throw new Error(`GET ${pattern} is not registered`);
        const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: any) => { res.body = b; return res; };
        res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
        res.send = () => res; res.setHeader = () => res; res.write = () => true; res.end = () => {};
        const path = `${META}${pattern.replace(/:(\w+)/g, (_m, key) => params[key]!)}`;
        await route.handler({ method: 'GET', path, params, query, body: {}, headers }, res);
        return res as { statusCode: number; body: any; headers: Record<string, string> };
    };
    return {
        engine,
        protocol,
        bundle: (appId: string, headers: Record<string, string> = {}) => get('/app/:appId/bundle', { appId }, {}, headers),
        item: (type: string, name: string, query: Record<string, string> = {}) => get('/:type/:name', { type, name }, query),
        /** The page list the console reads when it holds no bundle. */
        pages: async (): Promise<any[]> => (await protocol.getMetaItems({ type: 'page' } as any) as any).items,
    };
}

/** `name@package` of each member of one list. */
const membersOf = (list: any[]): string[] => list.map((m) => `${m.name}@${m.item._packageId}`);

describe('[#43302] a page name two enabled packages ship', () => {
    for (const [order, packages] of [
        ['sales first', [base(), sales(), store()]],
        ['store first', [base(), store(), sales()]],
    ] as const) {
        it(`${order}: each app's bundle carries its own page, as its own \`?package=\` read answers it`, async () => {
            const host = await boot(packages);
            // CONTROL: the bare read of the name is the refusal the bundle meets.
            expect((await host.item('page', 'document')).statusCode).toBe(409);
            for (const [appId, packageId] of [['sales', SALES], ['store', STORE]] as const) {
                const res = await host.bundle(appId);
                expect(res.statusCode, `${appId}: ${JSON.stringify(res.body)}`).toBe(200);
                expect(AppMetadataBundleResponseSchema.safeParse(res.body).success).toBe(true);
                expect(membersOf(res.body.pages)).toEqual([`document@${packageId}`]);
                expect(res.body.objects.map((m: any) => m.name)).toEqual(['base_invoice']);
                const single = await host.item('page', 'document', { package: packageId });
                expect(single.statusCode).toBe(200);
                expect(JSON.stringify(res.body.pages[0])).toBe(JSON.stringify(single.body));
            }
        });
    }

    it('an app that ships none carries the page of the package that ships the object, whichever was installed first', async () => {
        const desk = { id: DESK, name: 'acme_desk', version: '1.0.0', namespace: 'desk', apps: [app('desk')] };
        const withPage = base({ pages: [printPage(BASE)] });
        for (const packages of [[withPage, sales(), desk], [sales(), withPage, desk]]) {
            const host = await boot(packages);
            const res = await host.bundle('desk');
            expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
            expect(membersOf(res.body.pages)).toEqual([`document@${BASE}`]);
        }
    });

    it('an app that ships none, on an object whose package ships none, carries the first page of that name', async () => {
        const desk = { id: DESK, name: 'acme_desk', version: '1.0.0', namespace: 'desk', apps: [app('desk')] };
        for (const [packages, first] of [
            [[base(), sales(), store(), desk], SALES],
            [[base(), store(), sales(), desk], STORE],
        ] as const) {
            const res = await (await boot(packages)).bundle('desk');
            expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
            expect(membersOf(res.body.pages)).toEqual([`document@${first}`]);
        }
    });

    it('a page the other app ships on an object this app does not open leaves this app\'s own', async () => {
        const host = await boot([
            base({ objects: [object('base_invoice'), object('base_receipt')] }),
            store({ apps: [app('store', [{ id: 'nav_receipts', type: 'object', objectName: 'base_receipt' }])], pages: [printPage(STORE, { object: 'base_receipt' })] }),
            sales(),
        ]);
        expect(membersOf((await host.bundle('sales')).body.pages)).toEqual([`document@${SALES}`]);
        expect(membersOf((await host.bundle('store')).body.pages)).toEqual([`document@${STORE}`]);
    });

    it('a disabled second package holds no name: the bundle is the enabled package\'s, and the disabled package\'s page is nowhere in it', async () => {
        const host = await boot([base(), store(), sales()]);
        host.engine.registry.disablePackage(STORE);
        const res = await host.bundle('sales');
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        expect(membersOf(res.body.pages)).toEqual([`document@${SALES}`]);
        expect(JSON.stringify(res.body)).not.toContain(STORE);
    });
});

describe('[#43302] a name one member cannot stand for is still refused whole, so the console reads both pages itself', () => {
    it('the object\'s default record page is the other app\'s page of that name', async () => {
        const host = await boot([base(), store({ pages: [printPage(STORE, { isDefault: true })] }), sales()]);
        const res = await host.bundle('sales');
        expect([res.statusCode, res.body?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        // CONTROL: the store's own page is the default one, so its bundle needs no other.
        expect(membersOf((await host.bundle('store')).body.pages)).toEqual([`document@${STORE}`]);
    });

    it('two objects the app opens each have a page of that name', () => {
        const pages = [
            { ...printPage(SALES), _packageId: SALES },
            { ...printPage(STORE), object: 'base_receipt', _packageId: STORE },
        ];
        const objects = new Map([['base_invoice', BASE], ['base_receipt', BASE]]);
        expect(sharedPageAddress(pages, 'document', { name: 'sales', packageId: SALES }, objects)).toEqual({ packageId: undefined, drawn: true });
        // CONTROL: one object, one page.
        expect(sharedPageAddress(pages.slice(0, 1), 'document', { name: 'sales', packageId: SALES }, objects)).toEqual({ packageId: SALES, drawn: true });
    });

    it('two record pages that declare neither `print` nor a default: the record route opens the first, so only its app\'s bundle is served', async () => {
        const recordPage = (packageId: string) => printPage(packageId, { print: undefined });
        const host = await boot([base(), sales({ pages: [recordPage(SALES)] }), store({ pages: [recordPage(STORE)] })]);
        expect(membersOf((await host.bundle('sales')).body.pages)).toEqual([`document@${SALES}`]);
        expect((await host.bundle('store')).statusCode).toBe(409);
    });

    for (const [order, installed] of [['sales first', [SALES, STORE]], ['store first', [STORE, SALES]]] as const) {
        it(`${order}: two such record pages that each name their app in \`apps\`: the record route opens each app's own, and both bundles are served`, async () => {
            const packages = { [SALES]: sales({ pages: [printPage(SALES, { print: undefined, apps: ['sales'] })] }), [STORE]: store({ pages: [printPage(STORE, { print: undefined, apps: ['store'] })] }) };
            const host = await boot([base(), ...installed.map((id) => packages[id])]);
            expect(membersOf((await host.bundle('sales')).body.pages)).toEqual([`document@${SALES}`]);
            expect(membersOf((await host.bundle('store')).body.pages)).toEqual([`document@${STORE}`]);
        });
    }

    it('a record page whose own address is refused too is never left out', async () => {
        const host = await boot([base(), sales(), store()]);
        const read = host.protocol.getMetaItem.bind(host.protocol);
        // Every read of the page is refused as the bare one is.
        vi.spyOn(host.protocol, 'getMetaItem').mockImplementation(async (request: any) =>
            read(request.type === 'page' ? { type: 'page', name: request.name } : request));
        const res = await host.bundle('sales');
        expect([res.statusCode, res.body?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    });
});

describe('[#43302] the record route opens the same page from the bundle as from the whole page list', () => {
    /**
     * The page the console's record route opens for `object` in `appId`, in the
     * order of `usePageAssignment` (`@object-ui/react`): the page scoped to the
     * app, the object's default page, then the first page with no `print`.
     */
    const opens = (pages: any[], objectName: string, appId: string): string | undefined => {
        const own = pages.filter((page) => page.type === 'record' && page.object === objectName);
        const page = own.find((p) => defaultRecordPageObject(p, appId) === objectName)
            ?? own.find((p) => defaultRecordPageObject(p) === objectName)
            ?? own.find((p) => p.print === null || typeof p.print !== 'object');
        return page && `${page.name}@${page._packageId}`;
    };
    const page = (packageId: string, name: string, extra: Record<string, unknown> = {}) =>
        ({ name, label: `${name} of ${packageId}`, type: 'record', object: 'base_invoice', regions: [], ...extra });
    const print = { print: { paperSize: 'A4' } };
    const navPage = (pageName: string) => ({ id: `nav_${pageName}`, type: 'page', pageName });

    /** `sales` and `store` as each package lists its pages, and what the store app's bundle holds and opens per install order. */
    const cases: ReadonlyArray<{
        title: string;
        sales: any[];
        store: any[];
        navigation?: any[];
        /** `[store's bundle, the page it opens]`, sales installed first, then store installed first. */
        expected: readonly [readonly [string[], string], readonly [string[], string]];
    }> = [
        {
            title: 'the other app\'s page of the name is listed before the page that opens',
            sales: [page(SALES, 'document', print)],
            store: [page(STORE, 'detail'), page(STORE, 'document')],
            expected: [
                [[`detail@${STORE}`, `document@${STORE}`], `detail@${STORE}`],
                [[`detail@${STORE}`, `document@${STORE}`], `detail@${STORE}`],
            ],
        },
        {
            title: 'the navigation names the shared page of the object too',
            sales: [page(SALES, 'document', print)],
            store: [page(STORE, 'detail'), page(STORE, 'document')],
            navigation: [openInvoices, navPage('document')],
            expected: [
                [[`detail@${STORE}`, `document@${STORE}`], `detail@${STORE}`],
                [[`detail@${STORE}`, `document@${STORE}`], `detail@${STORE}`],
            ],
        },
        {
            title: 'the navigation names a page of the object that is not shared, and one of no object',
            sales: [page(SALES, 'document', print)],
            store: [page(STORE, 'document'), page(STORE, 'summary'), page(STORE, 'start', { type: 'home', object: undefined })],
            navigation: [navPage('summary'), navPage('start'), openInvoices],
            expected: [
                [[`start@${STORE}`, `document@${STORE}`, `summary@${STORE}`], `document@${STORE}`],
                [[`start@${STORE}`, `document@${STORE}`, `summary@${STORE}`], `document@${STORE}`],
            ],
        },
        {
            title: 'two shared names, which the two apps list in opposite orders',
            sales: [page(SALES, 'document', print), page(SALES, 'letter', print)],
            store: [page(STORE, 'letter'), page(STORE, 'document')],
            expected: [
                [[`letter@${STORE}`, `document@${STORE}`], `letter@${STORE}`],
                [[`letter@${STORE}`, `document@${STORE}`], `letter@${STORE}`],
            ],
        },
        {
            title: 'the shared page names its app in `apps`',
            sales: [page(SALES, 'document', print)],
            store: [page(STORE, 'detail'), page(STORE, 'document', { apps: ['store'] })],
            expected: [
                [[`detail@${STORE}`, `document@${STORE}`], `document@${STORE}`],
                [[`detail@${STORE}`, `document@${STORE}`], `document@${STORE}`],
            ],
        },
        {
            title: 'the shared page is a print page, and the page that opens is the other app\'s',
            sales: [page(SALES, 'document', print), page(SALES, 'detail')],
            store: [page(STORE, 'document', print), page(STORE, 'summary')],
            expected: [
                [[`detail@${SALES}`, `document@${STORE}`, `summary@${STORE}`], `detail@${SALES}`],
                [[`document@${STORE}`, `summary@${STORE}`, `detail@${SALES}`], `summary@${STORE}`],
            ],
        },
    ];
    for (const { title, sales: salesPages, store: storePages, navigation, expected } of cases) {
        for (const [index, order] of ['sales first', 'store first'].entries()) {
            it(`${order}: ${title}`, async () => {
                const packages = [sales({ pages: salesPages }), store({ apps: [app('store', navigation)], pages: storePages })];
                const host = await boot([base(), ...(index === 0 ? packages : packages.reverse())]);
                const listed = await host.pages();
                const res = await host.bundle('store');
                expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
                const [held, opened] = expected[index]!;
                expect(membersOf(res.body.pages)).toEqual(held);
                expect(opens(res.body.pages.map((m: any) => m.item), 'base_invoice', 'store')).toBe(opened);
                expect(opens(listed, 'base_invoice', 'store')).toBe(opened);
            });
        }
    }

    // [#43602] Until then such a bundle kept the navigation's record page in front, so the record route opened it instead.
    it('a bundle with no shared page name has the page list\'s order too', async () => {
        const host = await boot([
            base(),
            sales({ pages: [page(SALES, 'letter')] }),
            store({ apps: [app('store', [navPage('summary'), openInvoices])], pages: [page(STORE, 'detail'), page(STORE, 'summary')] }),
        ]);
        expect(membersOf((await host.bundle('store')).body.pages)).toEqual([`letter@${SALES}`, `detail@${STORE}`, `summary@${STORE}`]);
    });

    /**
     * Every pair of these page sets, one app pair and one object per pair, on
     * one server: each app's bundle is refused exactly when the app needs two
     * pages of one name, and otherwise opens what the whole list opens.
     */
    for (const order of ['sales first', 'store first']) {
        it(`${order}: over every combination of the two apps' pages`, async () => {
            const scope = { apps: ['self'] };
            const sets: ReadonlyArray<ReadonlyArray<readonly [string, Record<string, unknown>]>> = [
                [['document', print]],
                [['document', {}], ['detail', {}]],
                [['detail', {}], ['document', {}]],
                [['detail', {}], ['document', { ...print, ...scope }]],
                [['letter', print], ['document', {}]],
                [['letter', {}], ['document', print]],
            ];
            const navigations = [[], ['document'], ['letter'], ['detail']];
            const pairs = sets.flatMap((a, i) => sets.map((b, j) => ({ a, b, nav: navigations[(i + j) % navigations.length]! })));
            const objects: any[] = [];
            const shipped = { sales: { apps: [] as any[], pages: [] as any[] }, store: { apps: [] as any[], pages: [] as any[] } };
            for (const [n, { a, b, nav }] of pairs.entries()) {
                objects.push(object(`base_o${n}`));
                for (const [who, set] of [['sales', a], ['store', b]] as const) {
                    const name = `${who}_${n}`;
                    shipped[who].apps.push(app(name, [
                        { id: 'nav_object', type: 'object', objectName: `base_o${n}` },
                        ...nav.map((p) => navPage(`${p}_${n}`)),
                    ]));
                    for (const [p, extra] of set) {
                        shipped[who].pages.push(page(who, `${p}_${n}`, { object: `base_o${n}`, ...extra, ...('apps' in extra ? { apps: [name] } : {}) }));
                    }
                }
            }
            const packages = [sales(shipped.sales), store(shipped.store)];
            const host = await boot([base({ objects }), ...(order === 'sales first' ? packages : packages.reverse())]);
            const listed = await host.pages();
            const wrong: string[] = [];
            const answered = { 200: 0, 409: 0 };
            for (const [n] of pairs.entries()) {
                for (const [who, packageId] of [['sales', SALES], ['store', STORE]] as const) {
                    const appId = `${who}_${n}`;
                    const opened = opens(listed, `base_o${n}`, appId);
                    // Two pages of one name: the app ships the name, and the page that opens is the other app's.
                    const needsTwo = opened !== undefined && !opened.endsWith(`@${packageId}`)
                        && listed.some((p) => p._packageId === packageId && p.name === opened.split('@')[0]);
                    const res = await host.bundle(appId);
                    answered[res.statusCode as 200 | 409] += 1;
                    const got = res.statusCode === 200 ? opens(res.body.pages.map((m: any) => m.item), `base_o${n}`, appId) : 'refused';
                    if (got !== (needsTwo ? 'refused' : opened)) wrong.push(`${appId}: ${got}, expected ${needsTwo ? 'refused' : opened}`);
                }
            }
            expect(wrong).toEqual([]);
            // CONTROL: both answers occur.
            expect(answered[200]).toBeGreaterThan(answered[409]);
            expect(answered[409]).toBeGreaterThan(0);
        // 36 objects, two apps each and 72 bundles on one server: 5.3 s on a busy CI machine, over the 5 s default.
        }, 20_000);
    }
});

describe('[#43302] a page that is no record page is the app\'s own, whatever its type or binding', () => {
    const REVIEW = 'review';
    const review = (packageId: string, extra: Record<string, unknown>) => ({ name: REVIEW, label: `review of ${packageId}`, regions: [], ...extra });
    const bound = { type: 'list', object: 'base_invoice' };
    const withReview = [openInvoices, { id: 'nav_review', type: 'page', pageName: REVIEW }];
    /** `[case, packages]` with the sales and the store package in both install orders. */
    const bothOrders = (salesExtra: Record<string, unknown>, storeExtra: Record<string, unknown>) => [
        ['sales first', [base(), sales(salesExtra), store(storeExtra)]],
        ['store first', [base(), store(storeExtra), sales(salesExtra)]],
    ] as const;

    for (const [order, packages] of bothOrders({ pages: [review(SALES, bound)] }, { pages: [review(STORE, bound)] })) {
        it(`${order}: both apps ship a list page of one name on one object, and each carries its own`, async () => {
            const host = await boot(packages);
            expect((await host.item('page', REVIEW)).statusCode).toBe(409);
            for (const [appId, packageId] of [['sales', SALES], ['store', STORE]] as const) {
                const res = await host.bundle(appId);
                expect(res.statusCode, `${appId}: ${JSON.stringify(res.body)}`).toBe(200);
                expect(membersOf(res.body.pages)).toEqual([`${REVIEW}@${packageId}`]);
            }
        });
    }

    for (const [order, packages] of bothOrders(
        { pages: [review(SALES, bound)] },
        { apps: [app('store', withReview)], pages: [review(STORE, { type: 'home' })] },
    )) {
        it(`${order}: a page bound to no object that the navigation names is not replaced by the other app's page on an object this app opens`, async () => {
            const host = await boot(packages);
            const res = await host.bundle('store');
            expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
            expect(membersOf(res.body.pages)).toEqual([`${REVIEW}@${STORE}`]);
            expect(membersOf((await host.bundle('sales')).body.pages)).toEqual([`${REVIEW}@${SALES}`]);
        });
    }

    for (const [which, own] of [['on no object', { type: 'home' }], ['on the same object', bound]] as const) {
        for (const [order, packages] of bothOrders(
            { pages: [review(SALES, { type: 'record', object: 'base_invoice' })] },
            { apps: [app('store', withReview)], pages: [review(STORE, own)] },
        )) {
            it(`${order}: the app's own page of the name ${which} beside the other app's record page is two pages, refused whole`, async () => {
                const host = await boot(packages);
                const res = await host.bundle('store');
                expect([res.statusCode, res.body?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
                // CONTROL: the record page is the sales app's own, so its bundle needs no other.
                expect(membersOf((await host.bundle('sales')).body.pages)).toEqual([`${REVIEW}@${SALES}`]);
            });
        }
    }

    it('an app that ships none is served without it, and the console reads it itself', async () => {
        const desk = { id: DESK, name: 'acme_desk', version: '1.0.0', namespace: 'desk', apps: [app('desk', withReview)] };
        const host = await boot([base(), sales({ pages: [review(SALES, bound), printPage(SALES)] }), store({ pages: [review(STORE, bound)] }), desk]);
        const res = await host.bundle('desk');
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        expect(membersOf(res.body.pages)).toEqual([`document@${SALES}`]);
        expect((await host.item('page', REVIEW)).statusCode).toBe(409);
    });
});

describe('[#43302] a member only the navigation names', () => {
    const withBoard = [openInvoices, { id: 'nav_board', type: 'dashboard', dashboardName: 'board' }];

    it('a dashboard name two packages ship: each app carries its own', async () => {
        const host = await boot([
            base(),
            sales({ apps: [app('sales', withBoard)], dashboards: [board('sales board')] }),
            store({ apps: [app('store', withBoard)], dashboards: [board('store board')] }),
        ]);
        expect((await host.item('dashboard', 'board')).statusCode).toBe(409);
        expect(membersOf((await host.bundle('sales')).body.dashboards)).toEqual([`board@${SALES}`]);
        expect(membersOf((await host.bundle('store')).body.dashboards)).toEqual([`board@${STORE}`]);
    });

    it('a dashboard refused at every address the app has is left out, and the rest of the bundle is served', async () => {
        const desk = { id: DESK, name: 'acme_desk', version: '1.0.0', namespace: 'desk', apps: [app('desk', withBoard)] };
        const host = await boot([base(), sales({ dashboards: [board('sales board')] }), store({ dashboards: [board('store board')] }), desk]);
        const res = await host.bundle('desk');
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        expect(res.body.dashboards).toEqual([]);
        expect(res.body.objects.map((m: any) => m.name)).toEqual(['base_invoice']);
        expect(membersOf(res.body.pages)).toEqual([`document@${SALES}`]);
        // The console then reads it itself, and is answered as before.
        expect((await host.item('dashboard', 'board')).statusCode).toBe(409);
    });
});

describe('[#43302] a read failure is still the whole answer', () => {
    const outage = () => Object.assign(new Error('metadata store unavailable'), { code: 'SERVICE_UNAVAILABLE', status: 503 });

    for (const [which, fails] of [
        ['the bare read', (request: any) => request.packageId === undefined],
        ['the read at the package\'s address', (request: any) => request.packageId !== undefined],
    ] as const) {
        it(`a page whose ${which.replace(/^the /, '')} fails answers 503, never a bundle without it`, async () => {
            const host = await boot([base(), sales(), store()]);
            const read = host.protocol.getMetaItem.bind(host.protocol);
            vi.spyOn(host.protocol, 'getMetaItem').mockImplementation(async (request: any) => {
                if (request.type === 'page' && fails(request)) throw outage();
                return read(request);
            });
            const res = await host.bundle('sales');
            expect(res.statusCode).toBe(503);
            expect(res.body.pages).toBeUndefined();
        });
    }

    it('a conflict that is no refusal of the name is not read as one', async () => {
        const host = await boot([base(), sales(), store()]);
        const read = host.protocol.getMetaItem.bind(host.protocol);
        vi.spyOn(host.protocol, 'getMetaItem').mockImplementation(async (request: any) => {
            if (request.type === 'page') throw Object.assign(new Error('busy'), { code: 'RESOURCE_CONFLICT', status: 409 });
            return read(request);
        });
        expect((await host.bundle('sales')).statusCode).toBe(409);
    });
});

describe('[#43302] the validator memo never outlives the pick', () => {
    const desk = { id: DESK, name: 'acme_desk', version: '1.0.0', namespace: 'desk', apps: [app('desk')] };

    /**
     * The desk app's bundle, asked with the validator `held`: a full answer
     * whose page is `from`'s, then the same bundle answered from the memo (a
     * `304` that reads no member). Answers the new validator.
     */
    const rebuilt = async (host: Awaited<ReturnType<typeof boot>>, held: string, from: string): Promise<string> => {
        const res = await host.bundle('desk', { 'if-none-match': held });
        expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
        expect(membersOf(res.body.pages)).toEqual([`document@${from}`]);
        const etag = res.headers.ETag!;
        // A process's first build moves a counter itself, so it is the second that is remembered.
        expect((await host.bundle('desk', { 'if-none-match': etag })).statusCode).toBe(304);
        const reads = vi.spyOn(host.protocol, 'getMetaItem');
        expect((await host.bundle('desk', { 'if-none-match': etag })).statusCode).toBe(304);
        expect(reads).not.toHaveBeenCalled();
        reads.mockRestore();
        return etag;
    };

    it('disabling the picked page\'s package, then enabling it: a 200 with the page that is drawn now, each time', async () => {
        const host = await boot([base(), desk, sales(), store()]);
        const first = await rebuilt(host, 'W/"none"', SALES);
        host.engine.registry.disablePackage(SALES);
        const other = await rebuilt(host, first, STORE);
        host.engine.registry.enablePackage(SALES);
        expect(await rebuilt(host, other, SALES)).toBe(first);
    });

    it('a new version of the object\'s package that ships the page: a 200 with that page', async () => {
        const host = await boot([base(), desk, sales()]);
        const first = await rebuilt(host, 'W/"none"', SALES);
        host.engine.registerApp(base({ version: '1.1.0', pages: [printPage(BASE)] }) as any);
        await rebuilt(host, first, BASE);
    });
});
