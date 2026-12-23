// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27627] `GET /meta/app/:appId/bundle` — one request for an app's metadata,
 * each member the answer of its own `GET /meta/{type}/{name}`, as the same
 * caller.
 *
 * Pinned on the mounted route of a real `RestServer`, against the item route of
 * the SAME server for every member (the store answers the plain read's uncached
 * arm, the item chain the bundle asks), so "the item read's answer" is measured
 * rather than restated: what the bundle holds, a member the caller may not read
 * left out, two callers whose gates differ answered two validators, an
 * unchanged bundle revalidated to `304`, an app the caller may not read refused
 * with the app read's own answer, and the closed query set.
 */

import { describe, it, expect, vi } from 'vitest';
import { AppMetadataBundleResponseSchema } from '@objectstack/spec/api';
import { PerfTiming, runWithPerfTiming } from '@objectstack/observability';
import { representationEtag } from '@objectstack/types';
// `RestServer` imports the engine inside some handlers: its first load is paid here, not in a case's clock.
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling meta tests).
import { RestServer } from './rest-server.js';
import { appNavigationReach, inboundRelationObjects, inObjectListOrder, META_APP_BUNDLE_PARAMS } from './meta-app-bundle-routes.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const SALES_ADMIN = 'sales.admin';
const LEGAL_CAP = 'legal.view';

const CRM_APP = {
    name: 'crm',
    label: 'CRM',
    navigation: [
        { id: 'nav_accounts', type: 'object', objectName: 'account', viewName: 'account.all' },
        {
            id: 'nav_sales',
            type: 'group',
            label: 'Sales',
            children: [
                { id: 'nav_deals', type: 'object', objectName: 'secret_deal', requiredPermissions: [SALES_ADMIN] },
                { id: 'nav_home', type: 'page', pageName: 'home_page' },
                { id: 'nav_pipeline', type: 'dashboard', dashboardName: 'pipeline' },
                { id: 'nav_legal', type: 'dashboard', dashboardName: 'legal_board' },
            ],
        },
    ],
    areas: [
        { id: 'area_service', label: 'Service', navigation: [{ id: 'nav_contacts', type: 'object', objectName: 'contact' }] },
    ],
};
const PAYROLL_APP = { name: 'payroll', label: 'Payroll', requiredPermissions: ['payroll.access'], navigation: [] };

const field = (type: string, reference?: string) => ({ type, label: type, ...(reference ? { reference } : {}) });
const OBJECTS = [
    { name: 'account', label: 'Account', fields: { name: field('text') } },
    { name: 'contact', label: 'Contact', fields: { name: field('text'), account: field('lookup', 'account') } },
    { name: 'secret_deal', label: 'Deal', fields: { amount: field('number') } },
    // Inbound relations: `note` points at an account, `task` at a contact (array-shaped fields).
    { name: 'note', label: 'Note', fields: { body: field('text'), account: field('lookup', 'account') } },
    { name: 'task', label: 'Task', fields: [{ name: 'contact', ...field('master_detail', 'contact') }] },
    // Related only to a nav-reached object the member may not reach, and to nothing reached.
    { name: 'deal_line', label: 'Deal line', fields: { deal: field('master_detail', 'secret_deal') } },
    { name: 'invoice', label: 'Invoice', fields: { total: field('number') } },
];
const VIEWS = [
    { name: 'account.all', object: 'account', viewKind: 'list', order: 0, config: { type: 'grid', columns: ['name'] } },
    { name: 'account.legal', object: 'account', viewKind: 'list', order: 1, type: 'grid', requiredPermissions: [LEGAL_CAP] },
    { name: 'contact.mine', object: 'contact', viewKind: 'list', order: 0, config: { type: 'grid', columns: ['name'] } },
    { name: 'invoice.all', object: 'invoice', viewKind: 'list', order: 0, config: { type: 'grid', columns: ['total'] } },
];
const PAGES = [
    { name: 'home_page', label: 'Home', type: 'home' },
    { name: 'account_record', label: 'Account', type: 'record', object: 'account' },
    { name: 'invoice_record', label: 'Invoice', type: 'record', object: 'invoice' },
];
const DASHBOARDS = [
    { name: 'pipeline', label: 'Pipeline', widgets: [{ id: 'w_open', type: 'metric' }] },
    { name: 'legal_board', label: 'Legal', requiredPermissions: [LEGAL_CAP], widgets: [{ id: 'w_matters', type: 'metric' }] },
];

function store(): Record<string, any[]> {
    return { app: [CRM_APP, PAYROLL_APP], object: OBJECTS, view: VIEWS, page: PAGES, dashboard: DASHBOARDS };
}

const CALLERS = {
    admin: { userId: 'u_admin', systemPermissions: [SALES_ADMIN, LEGAL_CAP] },
    member: { userId: 'u_member', systemPermissions: [] as string[] },
} as const;
type CallerName = keyof typeof CALLERS;

// ── Harness ───────────────────────────────────────────────────────────────────

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string>, sent: false };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => { res.sent = true; return res; });
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    return res;
}

const META = '/api/v1/meta';

function setup(who: CallerName, data: Record<string, any[]> = store()) {
    const find = (type: unknown, name: unknown): any => (data[singular(type)] ?? []).find((i: any) => i.name === name);
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue({ types: Object.keys(data) }),
        getMetaItems: vi.fn(async ({ type }: any) => ({ type: singular(type), items: clone(data[singular(type)] ?? []) })),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
        }),
    };
    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    rest.resolveExecCtx = async () => clone(CALLERS[who]);
    rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => [] });
    rest.serviceExistsProvider = () => true;
    rest.registerRoutes();
    const route = (path: string) => rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
    return { rest, protocol, route };
}

async function bundle(
    who: CallerName,
    appId = 'crm',
    opts: { headers?: Record<string, string>; query?: Record<string, string>; data?: Record<string, any[]>; patch?: (rest: any) => void } = {},
) {
    const { rest, protocol, route } = setup(who, opts.data);
    opts.patch?.(rest);
    const res = makeRes();
    await route(`${META}/app/:appId/bundle`).handler({
        method: 'GET', path: `${META}/app/${appId}/bundle`, params: { appId }, query: opts.query ?? {}, body: {}, headers: opts.headers ?? {},
    }, res);
    return { res, protocol };
}

async function item(who: CallerName, type: string, name: string) {
    const { route } = setup(who);
    const res = makeRes();
    await route(`${META}/:type/:name`).handler({
        method: 'GET', path: `${META}/${type}/${name}`, params: { type, name }, query: {}, body: {}, headers: {},
    }, res);
    return res;
}

const namesOf = (entries: any[]): string[] => entries.map((e) => e.name);

// ── The derivation ────────────────────────────────────────────────────────────

describe('[#27627] which items an app reaches', () => {
    it('reads every navigation tree: top level, nested children and areas, in order, each name once', () => {
        expect(appNavigationReach(CRM_APP)).toEqual({
            objects: ['account', 'secret_deal', 'contact'],
            views: ['account.all'],
            pages: ['home_page'],
            dashboards: ['pipeline', 'legal_board'],
        });
        expect(appNavigationReach(undefined)).toEqual({ objects: [], views: [], pages: [], dashboards: [] });
    });

    it('takes one hop of inbound lookup and master-detail relationships, from either shape of `fields`', () => {
        expect(inboundRelationObjects(OBJECTS, ['account', 'contact'])).toEqual(['note', 'task']);
        expect(inboundRelationObjects(OBJECTS, ['secret_deal'])).toEqual(['deal_line']);
        expect(inboundRelationObjects(OBJECTS, [])).toEqual([]);
    });

    it('[#29680] orders names as the object list does, names it does not list after, in their own order', () => {
        expect(inObjectListOrder(OBJECTS, ['secret_deal', 'contact', 'account', 'note'])).toEqual(['account', 'contact', 'secret_deal', 'note']);
        expect(inObjectListOrder(OBJECTS, ['ghost', 'contact', 'phantom', 'account'])).toEqual(['account', 'contact', 'ghost', 'phantom']);
        expect(inObjectListOrder(OBJECTS, [])).toEqual([]);
    });

    it('declares an EMPTY closed query set', () => {
        expect(META_APP_BUNDLE_PARAMS).toEqual([]);
    });
});

// ── The bundle ────────────────────────────────────────────────────────────────

describe('[#27627] one request answers the app, its reached objects, views, pages and dashboards', () => {
    it('admin: every reached member, objects in the object list\'s order (#29680), the body parsing against the declared shape', async () => {
        const { res } = await bundle('admin');
        expect(res.statusCode).toBe(200);
        expect(AppMetadataBundleResponseSchema.safeParse(res.body).success).toBe(true);
        expect(res.body.app.name).toBe('crm');
        expect(namesOf(res.body.objects)).toEqual(['account', 'contact', 'secret_deal', 'note', 'task', 'deal_line']);
        expect(namesOf(res.body.views)).toEqual(['account.all', 'account.legal', 'contact.mine']);
        expect(namesOf(res.body.pages)).toEqual(['home_page', 'account_record']);
        expect(namesOf(res.body.dashboards)).toEqual(['pipeline', 'legal_board']);
    });

    it('every member is byte-equal to its own GET /meta/{type}/{name} answer, for each caller', async () => {
        for (const who of Object.keys(CALLERS) as CallerName[]) {
            const { res } = await bundle(who);
            const members: Array<[string, any]> = [
                ['app', res.body.app],
                ...res.body.objects.map((m: any) => ['object', m] as [string, any]),
                ...res.body.views.map((m: any) => ['view', m] as [string, any]),
                ...res.body.pages.map((m: any) => ['page', m] as [string, any]),
                ...res.body.dashboards.map((m: any) => ['dashboard', m] as [string, any]),
            ];
            for (const [type, member] of members) {
                const single = await item(who, type, member.name);
                expect(single.statusCode, `${who} ${type}/${member.name}`).toBe(200);
                expect(JSON.stringify(member), `${who} ${type}/${member.name}`).toBe(JSON.stringify(single.body));
            }
        }
    });

    it('member: what the item reads withhold is absent — the gated nav entry reaches nothing, the gated view and dashboard are left out', async () => {
        const { res } = await bundle('member');
        expect(res.statusCode).toBe(200);
        expect(namesOf(res.body.objects)).toEqual(['account', 'contact', 'note', 'task']);
        expect(namesOf(res.body.views)).toEqual(['account.all', 'contact.mine']);
        expect(namesOf(res.body.dashboards)).toEqual(['pipeline']);
        // The members carry none of it. (The app is its own read's answer: it
        // still names the dashboard, whose entry no app gate prunes.)
        const { app, ...members } = res.body;
        const text = JSON.stringify(members);
        for (const withheld of ['secret_deal', 'deal_line', 'account.legal', 'legal_board', 'w_matters']) {
            expect(text, withheld).not.toContain(withheld);
        }
        expect(JSON.stringify(app)).not.toContain('secret_deal');
        // The controls: the same caller's own item reads refuse what the bundle left out.
        expect((await item('member', 'view', 'account.legal')).statusCode).toBe(403);
        expect((await item('member', 'dashboard', 'legal_board')).statusCode).toBe(403);
        expect(JSON.stringify((await item('member', 'app', 'crm')).body)).not.toContain('secret_deal');
    });

    it('times its metadata reads as one `meta` span', async () => {
        const timing = new PerfTiming();
        await runWithPerfTiming(timing, () => bundle('admin'));
        expect(timing.marks().map((m) => m.name)).toContain('meta');
    });
});

// ── [#29680] The objects, in the object list's order ──────────────────────────

describe('[#29680] the bundle serves its objects in the object list\'s order, not navigation-reach first', () => {
    // `contact` references `account`; the navigation names `contact` first.
    const REVERSED_APP = {
        name: 'service',
        label: 'Service',
        navigation: [
            { id: 'nav_contacts', type: 'object', objectName: 'contact' },
            { id: 'nav_accounts', type: 'object', objectName: 'account' },
        ],
    };
    // CONTROL: the navigation already follows the object list, so reach-first and list order agree.
    const IN_ORDER_APP = {
        name: 'accounts',
        label: 'Accounts',
        navigation: [{ id: 'nav_accounts', type: 'object', objectName: 'account' }],
    };
    const data = () => ({ ...store(), app: [...store().app, REVERSED_APP, IN_ORDER_APP] });
    /** The order the bundle served before #29680: navigation reach, then inbound relations. */
    const reachFirst = (app: unknown) => {
        const reach = appNavigationReach(app).objects;
        return [...reach, ...inboundRelationObjects(OBJECTS, reach)];
    };

    it('two navigation objects where one references the other come back in object-list order', async () => {
        const { res } = await bundle('admin', 'service', { data: data() });
        expect(res.statusCode).toBe(200);
        expect(AppMetadataBundleResponseSchema.safeParse(res.body).success).toBe(true);
        expect(reachFirst(REVERSED_APP)).toEqual(['contact', 'account', 'note', 'task']);
        expect(namesOf(res.body.objects)).toEqual(['account', 'contact', 'note', 'task']);
        // The same set, and only the order moved: views and pages derive from that set.
        expect(namesOf(res.body.views)).toEqual(['account.all', 'account.legal', 'contact.mine']);
        expect(namesOf(res.body.pages)).toEqual(['account_record']);
    });

    it('CONTROL: a bundle whose navigation already follows the list serves exactly the reach-first body', async () => {
        const { res } = await bundle('admin', 'accounts', { data: data() });
        expect(res.statusCode).toBe(200);
        const expected = reachFirst(IN_ORDER_APP);
        expect(expected).toEqual(['account', 'contact', 'note']);
        expect(namesOf(res.body.objects)).toEqual(expected);
        const singles = await Promise.all(expected.map(async (name) => (await item('admin', 'object', name)).body));
        expect(JSON.stringify(res.body.objects)).toBe(JSON.stringify(singles));
    });
});

// ── [#42219] The bundle's pages and the page list, one admission ──────────────

describe('[#42219] the bundle and `GET /meta/page` admit the same pages for the same caller', () => {
    // The bundle asks the item gate about each page and the list route asks the
    // list gate: two functions. The console draws a record page from whichever
    // answer it holds, so a page rule added to one gate alone would make the
    // page it draws depend on which read came back.
    const DEAL_PAGE = { name: 'deal_record', label: 'Deal', type: 'record', object: 'secret_deal' };
    const PAGE_LIST = [
        ...PAGES,
        { name: 'account_print', label: 'Account sheet', type: 'record', object: 'account' },
        // Bound to the object the member may not read.
        DEAL_PAGE,
        // `requiredPermissions` is no key of a page: neither gate reads it. It is
        // here so that a rule copied from the `form` or `dashboard` arm into one
        // gate has a page to judge. No case says whether this page is served,
        // only that both reads agree on it.
        { name: 'legal_page', label: 'Legal', type: 'app', requiredPermissions: [LEGAL_CAP] },
    ];
    // Its navigation names every page, so what the bundle leaves out was refused, never unreached.
    const EVERY_PAGE_APP = {
        name: 'every_page',
        label: 'Every page',
        navigation: [
            { id: 'nav_accounts', type: 'object', objectName: 'account' },
            { id: 'nav_deals', type: 'object', objectName: 'secret_deal' },
            ...PAGE_LIST.map((page) => ({ id: `nav_${page.name}`, type: 'page', pageName: page.name })),
        ],
    };
    const data = () => ({ ...store(), app: [CRM_APP, EVERY_PAGE_APP], page: PAGE_LIST });

    /** The object-level read admission: the member may read every object but `secret_deal`. */
    const withObjectReads = (who: CallerName) => (rest: any) => {
        rest.securityServiceProvider = async () => ({
            resolvePermissionSetNames: async () => [],
            canReadObject: async (object: string) => who === 'admin' || object !== 'secret_deal',
            getReadableFields: async (object: string) => {
                const fields: any = OBJECTS.find((o) => o.name === object)?.fields ?? {};
                return Array.isArray(fields) ? fields.map((f) => f.name) : Object.keys(fields);
            },
        });
    };
    const bundleOf = async (who: CallerName, appId: string) => {
        const { res } = await bundle(who, appId, { data: data(), patch: withObjectReads(who) });
        expect(res.statusCode).toBe(200);
        return res.body;
    };
    /** `GET /meta/page`: the documents this caller is listed, in the list's order. */
    const listedPages = async (who: CallerName): Promise<any[]> => {
        const { rest, route } = setup(who, data());
        withObjectReads(who)(rest);
        const res = makeRes();
        await route(`${META}/:type`).handler({
            method: 'GET', path: `${META}/page`, params: { type: 'page' }, query: {}, body: {}, headers: {},
        }, res);
        expect(res.statusCode).toBe(200);
        return res.body.items;
    };
    const pagesOf = (body: any): any[] => body.pages.map((m: any) => m.item);
    const byName = (pages: any[]) => [...pages].sort((a, b) => a.name.localeCompare(b.name));

    for (const who of Object.keys(CALLERS) as CallerName[]) {
        it(`${who}: an app that reaches every page is served the documents the page list serves`, async () => {
            const body = await bundleOf(who, 'every_page');
            const listed = await listedPages(who);
            expect(byName(pagesOf(body))).toEqual(byName(listed));
            // CONTROL: neither read is empty, so the two did not agree on nothing.
            expect(namesOf(listed)).toContain('home_page');
        });
    }

    it('member: a page bound to an object the caller may not read is judged alike, while the object itself is withheld', async () => {
        const body = await bundleOf('member', 'every_page');
        // CONTROL: the admission is real; the admin is served the object, the member is not.
        expect(namesOf((await bundleOf('admin', 'every_page')).objects)).toContain('secret_deal');
        expect(namesOf(body.objects)).not.toContain('secret_deal');
        expect(namesOf(pagesOf(body)).includes(DEAL_PAGE.name)).toBe(namesOf(await listedPages('member')).includes(DEAL_PAGE.name));
    });

    it('for each object the bundle serves, its bound pages are the list\'s; an object it does not serve is the list\'s to answer', async () => {
        for (const who of Object.keys(CALLERS) as CallerName[]) {
            const body = await bundleOf(who, 'crm');
            const listed = await listedPages(who);
            const boundTo = (pages: any[], object: string) => byName(pages.filter((page) => page.object === object));
            for (const object of namesOf(body.objects)) {
                expect(boundTo(pagesOf(body), object), `${who} ${object}`).toEqual(boundTo(listed, object));
            }
            // CONTROL: one served object has two bound pages to compare.
            expect(namesOf(boundTo(pagesOf(body), 'account')), who).toEqual(['account_print', 'account_record']);
            // `crm` names no deal page: the bundle holds it exactly where it holds the object.
            expect(namesOf(pagesOf(body)).includes(DEAL_PAGE.name), who).toBe(namesOf(body.objects).includes('secret_deal'));
        }
    });
});

// ── The validator ─────────────────────────────────────────────────────────────

describe('[#27627] a per-caller validator: ETag, private, no-cache, and 304', () => {
    it('sends the /meta reads\' shared weak ETag of the served body, under their cache posture', async () => {
        const { res } = await bundle('admin');
        expect(res.headers.ETag).toMatch(/^W\/"[0-9a-f]{16}"$/);
        expect(res.headers.ETag).toBe(representationEtag(res.body));
        expect(res.headers['Cache-Control']).toBe('private, no-cache');
        expect(res.headers.Vary).toBe('Accept-Language');
    });

    it('two callers whose gates differ are answered two validators; one caller twice, one validator', async () => {
        const admin = (await bundle('admin')).res.headers.ETag;
        const member = (await bundle('member')).res.headers.ETag;
        expect(admin).not.toBe(member);
        expect((await bundle('admin')).res.headers.ETag).toBe(admin);
    });

    it('an unchanged bundle answers 304 with no body; another caller\'s validator, or a changed store, is answered in full', async () => {
        const etag = (await bundle('member')).res.headers.ETag;
        const again = (await bundle('member', 'crm', { headers: { 'if-none-match': etag } })).res;
        expect(again.statusCode).toBe(304);
        expect(again.body).toBeUndefined();
        expect(again.sent).toBe(true);
        // Compared weakly (RFC 9110 §13.1.2): the opaque tag without its `W/` matches too.
        expect((await bundle('member', 'crm', { headers: { 'if-none-match': etag.replace(/^W\//, '') } })).res.statusCode).toBe(304);

        const admin = (await bundle('admin', 'crm', { headers: { 'if-none-match': etag } })).res;
        expect(admin.statusCode).toBe(200);
        expect(admin.headers.ETag).not.toBe(etag);

        const changed = store();
        changed.object = changed.object.map((o) => (o.name === 'account' ? { ...o, label: 'Customer' } : o));
        const edited = (await bundle('member', 'crm', { headers: { 'if-none-match': etag }, data: changed })).res;
        expect(edited.statusCode).toBe(200);
        expect(edited.headers.ETag).not.toBe(etag);
    });

    it('a member served under an undetermined field visibility serves the bundle no-store with no validator', async () => {
        const { res } = await bundle('admin', 'crm', {
            headers: { 'if-none-match': (await bundle('admin')).res.headers.ETag },
            patch: (rest) => {
                rest.resolveObjectMasker = async (_env: unknown, _req: unknown, type: string) => async () => (
                    type === 'object' ? { kind: 'undetermined' } : { kind: 'passthrough', reason: 'not-applicable' }
                );
            },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers['Cache-Control']).toBe('private, no-store');
        expect(res.headers.ETag).toBeUndefined();
        expect(namesOf(res.body.objects)).toEqual(['account', 'contact', 'secret_deal', 'note', 'task', 'deal_line']);
    });

    it('`metadata.enableCache: false` sends no validator and answers a matching If-None-Match in full, as the item reads do', async () => {
        const etag = (await bundle('admin')).res.headers.ETag;
        const { res } = await bundle('admin', 'crm', {
            headers: { 'if-none-match': etag },
            patch: (rest) => { rest.config.metadata.enableCache = false; },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers.ETag).toBeUndefined();
        expect(res.headers['Cache-Control']).toBeUndefined();
        expect(namesOf(res.body.objects)).toEqual(['account', 'contact', 'secret_deal', 'note', 'task', 'deal_line']);
    });
});

// ── Refusals ──────────────────────────────────────────────────────────────────

describe('[#27627] an app the caller cannot read refuses the whole request with the app read\'s own answer', () => {
    it('an unknown app: the item read\'s absence, byte for byte, and no member is read', async () => {
        const { res, protocol } = await bundle('admin', 'no_such_app');
        const single = await item('admin', 'app', 'no_such_app');
        expect(res.statusCode).toBe(single.statusCode);
        expect(res.body).toEqual(single.body);
        expect(res.headers.ETag).toBeUndefined();
        expect(protocol.getMetaItem.mock.calls.map((c: any[]) => c[0].type)).toEqual(['app']);
    });

    it('an app the caller may not open: the item read\'s 403, byte for byte', async () => {
        const { res } = await bundle('member', 'payroll');
        const single = await item('member', 'app', 'payroll');
        expect(single.statusCode).toBe(403);
        expect(res.statusCode).toBe(403);
        expect(res.body).toEqual(single.body);
    });

    it('an unrecognised query parameter is a located 400 before anything is read', async () => {
        const { res, protocol } = await bundle('admin', 'crm', { query: { package: 'x' } });
        expect(res.statusCode).toBe(400);
        expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(protocol.getMetaItem).not.toHaveBeenCalled();
    });
});

// ── [#28001] The objects a delete cascades into ───────────────────────────────

describe('[#28001] a bundled object carries `cascadeDeleteObjects` exactly as its own item read serves it', () => {
    it('the bundle\'s entry and `GET /meta/object/{name}` answer the same list, beside the item', async () => {
        const { protocol, route } = setup('member');
        const plain = protocol.getMetaItem.getMockImplementation();
        protocol.getMetaItem.mockImplementation(async (request: any) => {
            const envelope = await plain(request);
            return singular(request.type) === 'object' && request.name === 'account'
                ? { ...envelope, cascadeDeleteObjects: ['note'] }
                : envelope;
        });
        const read = async (path: string, params: Record<string, string>) => {
            const res = makeRes();
            await route(path).handler({ method: 'GET', path, params, query: {}, body: {}, headers: {} }, res);
            return res;
        };

        const bundled = await read(`${META}/app/:appId/bundle`, { appId: 'crm' });
        expect(bundled.statusCode).toBe(200);
        expect(AppMetadataBundleResponseSchema.safeParse(bundled.body).success).toBe(true);
        const account = bundled.body.objects.find((m: any) => m.name === 'account');
        expect(account.cascadeDeleteObjects).toEqual(['note']);
        expect(account.item).not.toHaveProperty('cascadeDeleteObjects');
        // The control: an object the engine did not answer for carries no key.
        expect(bundled.body.objects.find((m: any) => m.name === 'contact')).not.toHaveProperty('cascadeDeleteObjects');

        const single = await read(`${META}/:type/:name`, { type: 'object', name: 'account' });
        expect(JSON.stringify(account)).toBe(JSON.stringify(single.body));
    });
});
