// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42700, ruling 7999306345] The app a member is served leaves out a
 * `dashboard` entry, and a `report` entry that names its report, when the
 * server refuses THIS member every dataset behind it.
 *
 * Before this arm the entry was served to every member of the app, and a member
 * who may read none of its data opened a page that said "You don't have access".
 *
 * Driven through the mounted list, by-name, bundle, layered and draft doors of
 * a real `RestServer`. The verdict is the real analytics service's (the one
 * `AnalyticsServicePlugin` registers), over a `security` double that grants
 * object reads per user, so what the menu leaves out is what the query door
 * refuses.
 */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
// The server's routes reach `import('@objectstack/objectql')`: pay its load at collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/objectql';
import { DatasetSchema } from '@objectstack/spec/ui';
// Explicit `.js` extension: NodeNext resolution (see the sibling nav-gate tests).
import { RestServer } from './rest-server.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const text = { type: 'text' };
const OBJECTS = [
    { name: 'deal', label: 'Deal', fields: { id: text, name: text } },
    { name: 'invoice', label: 'Invoice', fields: { id: text, name: text } },
    { name: 'switched_off', label: 'Off', enable: { apiEnabled: false }, fields: { id: text, name: text } },
];
const dataset = (name: string, object: string, extra: object = {}) => ({
    name, label: name, object, dimensions: [], measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }], ...extra,
});
const DATASETS = [
    dataset('deals', 'deal'),
    dataset('invoices', 'invoice'),
    dataset('broken_join', 'deal', { include: ['no_such_link'] }),
    dataset('off_object', 'switched_off'),
    { name: 'unparseable', label: 'Unparseable' },
];
const board = (name: string, ...widgets: object[]) => ({ name, label: name, widgets: widgets.map((w, i) => ({ id: `w${i}`, type: 'metric', ...w })) });
const over = (name: string) => ({ dataset: name, values: ['cnt'] });
const DASHBOARDS = [
    board('deals_only', over('deals'), over('deals')),
    board('deals_and_invoices', over('deals'), over('invoices')),
    board('deals_and_text', over('deals'), { type: 'text' }),
    board('missing_dataset', over('deals'), over('nobody_wrote_this')),
    board('broken_dataset', over('broken_join')),
    board('unparseable_dataset', over('unparseable')),
    board('switched_off_object', over('off_object')),
    board('no_widgets'),
    // The second widget is not served here: its service is not registered.
    board('unserved_text', over('deals'), { type: 'text', requiresService: 'tenancy' }),
];
const REPORTS = [
    { name: 'deal_report', label: 'Deals', type: 'summary', ...over('deals') },
    { name: 'joined_some', label: 'Some', type: 'joined', blocks: [{ name: 'a', ...over('deals') }, { name: 'b', ...over('invoices') }] },
    { name: 'joined_none', label: 'None', type: 'joined', blocks: [{ name: 'a', ...over('deals') }, { name: 'b', ...over('deals') }] },
];

const dash = (dashboardName: string) => ({ id: `d_${dashboardName}`, type: 'dashboard', label: dashboardName, dashboardName });
const report = (reportName: string) => ({ id: `r_${reportName}`, type: 'report', label: reportName, reportName });
const APP = {
    name: 'crm', label: 'CRM',
    navigation: [
        { id: 'n_deal', type: 'object', objectName: 'deal' },
        ...DASHBOARDS.map((d) => dash(d.name)),
        dash('no_such_dashboard'),
        ...REPORTS.map((r) => report(r.name)),
        { id: 'r_index', type: 'report', label: 'All reports' },
        { id: 'g_deals', type: 'group', label: 'Deals', children: [{ ...dash('deals_only'), id: 'g_d' }, { ...report('deal_report'), id: 'g_r' }] },
        { id: 'g_mixed', type: 'group', label: 'Mixed', children: [{ ...dash('deals_only'), id: 'm_d' }, { id: 'm_page', type: 'page', pageName: 'home' }] },
    ],
    areas: [
        { id: 'a_deals', label: 'Deals', navigation: [{ ...dash('deals_only'), id: 'a_d' }] },
        { id: 'a_mixed', label: 'Mixed', navigation: [{ ...dash('deals_only'), id: 'a_m' }, { id: 'a_page', type: 'page', pageName: 'home' }] },
    ],
};
const ALL_IDS = [...APP.navigation.map((e) => e.id), 'g_d', 'g_r', 'm_d', 'm_page', 'a_deals', 'a_d', 'a_mixed', 'a_m', 'a_page'].sort();

/** What goes for a member who may read `invoice` and not `deal`. */
const GONE_WITHOUT_DEAL = [
    'd_deals_only', 'd_unserved_text', 'r_deal_report', 'r_joined_none',
    // A group with nothing left goes with its entries, as does an area; one with a page left stays.
    'g_deals', 'g_d', 'g_r', 'm_d', 'a_deals', 'a_d', 'a_m',
];
/** What goes as well for a member who may read neither object. */
const GONE_WITH_NOTHING = [...GONE_WITHOUT_DEAL, 'd_deals_and_invoices', 'r_joined_some'];

const without = (gone: string[]) => ALL_IDS.filter((id) => !gone.includes(id));

/** Every entry and area id an app document carries, in every tree. */
function idsOf(app: any): string[] {
    const out: string[] = [];
    const walk = (entries: any[] | undefined) => { for (const e of entries ?? []) { out.push(e.id); walk(e.children); } };
    walk(app?.navigation);
    for (const area of app?.areas ?? []) { out.push(area.id); walk(area.navigation); }
    return out.sort();
}

// ── The mounted server ────────────────────────────────────────────────────────

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => res);
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    return res;
}

interface MountOpts {
    /** The objects each user may read; `'throws'` is a permission store that is down. */
    grants?: Record<string, string[] | 'throws'>;
    /** `off`: no analytics service. `narrow`: one without the verdict face. */
    analytics?: 'on' | 'off' | 'narrow';
    store?: Record<string, any[]>;
    /** Which package holds a dataset name for a reader in `callerPackageId`. */
    address?: (request: { name: string; callerPackageId: string }) => { kind: 'package'; packageId: string } | { kind: 'environment' };
}

async function mount(opts: MountOpts = {}) {
    const grants = opts.grants ?? { u_admin: ['deal', 'invoice'], u_invoice: ['invoice'], u_none: [] };
    const store: Record<string, any[]> = { app: [APP], dashboard: DASHBOARDS, report: REPORTS, dataset: DATASETS, object: OBJECTS, ...opts.store };
    const counters = { overlay: 1 };
    const engine = {
        writeEpoch: { current: 1 },
        getSchema: (name: string) => store.object.find((o) => o.name === name),
        getObject: (name: string) => store.object.find((o) => o.name === name),
        execute: async () => ({ rows: [{ cnt: 1 }] }),
        aggregate: async () => [{ cnt: 1 }],
        hasObjectMiddleware: () => false,
        resolveEffectiveDatasource: () => undefined,
    };
    const security = {
        resolvePermissionSetNames: async () => [],
        getReadFilter: async () => undefined,
        getReadableFields: async () => ['id', 'name'],
        getQueryableFields: async () => ['id', 'name'],
        getMetadataReadableFields: async () => ['id', 'name'],
        canReadObject: vi.fn(async (object: string, ctx: any) => {
            const held = grants[ctx?.userId] ?? [];
            if (held === 'throws') throw new Error('permission store is down');
            return held.includes(object);
        }),
    };
    const registered: Record<string, any> = {};
    await new AnalyticsServicePlugin().init({
        getService: (name: string) => (name === 'security' ? security : name === 'data' ? engine : registered[name]),
        registerService: (name: string, service: unknown) => { registered[name] = service; },
        replaceService: (name: string, service: unknown) => { registered[name] = service; },
        logger: { info() {}, warn() {}, error() {}, debug() {} },
    } as never);
    const analytics = registered.analytics;
    const verdict = vi.spyOn(analytics, 'isDatasetReadRefused');

    const getMetaItem = vi.fn(async ({ type, name, packageId }: any) => {
        const found = (store[singular(type)] ?? []).find((i) => i.name === name && (packageId === undefined || i._packageId === packageId));
        return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
    });
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue({ types: Object.keys(store) }),
        getMetaItems: vi.fn(async ({ type }: any) => ({ type: singular(type), items: clone(store[singular(type)] ?? []) })),
        getMetaItem,
        getMetaItemForExecution: getMetaItem,
        getMetaItemLayered: vi.fn(async ({ type, name }: any) => {
            const { item } = await getMetaItem({ type, name });
            return { type: singular(type), name, code: item, overlay: null, effective: item };
        }),
        readServedAnswerStamp: () => ({ readings: [counters.overlay], boundMs: 30_000 }),
        ...(opts.address ? { resolveCallerPackageAddress: opts.address } : {}),
    };

    let caller: any = { userId: 'u_admin', systemPermissions: [] };
    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    rest.resolveExecCtx = async () => (caller ? clone(caller) : undefined);
    rest.objectQLProvider = async () => engine;
    rest.securityServiceProvider = async () => security;
    rest.serviceExistsProvider = (name: string) => name !== 'tenancy';
    if (opts.analytics !== 'off') {
        rest.analyticsServiceProvider = async () => (opts.analytics === 'narrow' ? { queryDataset: analytics.queryDataset } : analytics);
    }
    rest.registerRoutes();
    const META = '/api/v1/meta';
    const call = async (path: string, params: Record<string, string>, query: Record<string, string> = {}, headers: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}${path}`);
        if (!route) throw new Error(`GET ${META}${path} is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}${path}`, params, query, body: {}, headers }, res);
        return res;
    };
    const as = (userId: string, systemPermissions: string[] = []) => { caller = { userId, systemPermissions }; };
    const list = (headers = {}) => call('/:type', { type: 'app' }, {}, headers);
    const byName = (query = {}) => call('/:type/:name', { type: 'app', name: 'crm' }, query);
    const bundle = (headers = {}) => call('/app/:appId/bundle', { appId: 'crm' }, {}, headers);
    const appIn = (body: any) => (Array.isArray(body) ? body : body?.items ?? []).find((a: any) => a?.name === 'crm');
    return {
        store, counters, engine, security, grants, analytics, verdict, getMetaItem, call, as, list, byName, bundle,
        setCaller: (next: any) => { caller = next; },
        /** What each of the three doors serves this caller, by entry id. */
        doors: async () => ({
            list: idsOf(appIn((await list()).body)),
            byName: idsOf((await byName()).body?.item),
            bundle: idsOf((await bundle()).body?.app?.item ?? (await bundle()).body?.app),
        }),
    };
}

const everyDoor = (ids: string[]) => ({ list: ids, byName: ids, bundle: ids });

beforeAll(() => { vi.stubEnv('OS_REST_LOG', 'silent'); });

// ── The rule ──────────────────────────────────────────────────────────────────

describe('[#42700] the entry goes when every dataset behind it is refused for this member', () => {
    it('a member who may read one of the two objects: the wholly refused entries go, in every tree, on every door', async () => {
        const m = await mount();
        m.as('u_invoice');
        expect(await m.doors()).toEqual(everyDoor(without(GONE_WITHOUT_DEAL)));
    });

    it('a member who may read neither: the partly refused dashboard and joined report go as well, nothing undecided does', async () => {
        const m = await mount();
        m.as('u_none');
        const served = without(GONE_WITH_NOTHING);
        expect(await m.doors()).toEqual(everyDoor(served));
        // The boundaries of the rule, by name.
        expect(served).toEqual(expect.arrayContaining([
            'd_deals_and_text', 'd_missing_dataset', 'd_broken_dataset', 'd_unparseable_dataset',
            'd_switched_off_object', 'd_no_widgets', 'd_no_such_dashboard', 'r_index', 'g_mixed', 'a_mixed',
        ]));
    });

    it('someone who may read everything is served the app whole', async () => {
        const m = await mount();
        m.as('u_admin');
        expect(await m.doors()).toEqual(everyDoor(ALL_IDS));
    });

    it('what the menu leaves out, the query door refuses with 403 PERMISSION_DENIED', async () => {
        const m = await mount();
        await expect(m.analytics.queryDataset(DatasetSchema.parse(DATASETS[0]), { measures: ['cnt'] }, { userId: 'u_invoice' }))
            .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    });
});

describe('[#42700] what the server cannot decide keeps the entry', () => {
    it.each<[string, MountOpts]>([
        ['no analytics service', { analytics: 'off' }],
        ['an analytics service with no verdict to ask', { analytics: 'narrow' }],
    ])('%s', async (_name, opts) => {
        const m = await mount(opts);
        m.as('u_none');
        expect(await m.doors()).toEqual(everyDoor(ALL_IDS));
    });

    it('a permission gate that throws', async () => {
        const m = await mount({ grants: { u_none: 'throws' } });
        m.as('u_none');
        // The two app doors: the bundle answers this outage as a fault of its own object schemas.
        expect(idsOf((await m.byName()).body?.item)).toEqual(ALL_IDS);
        expect(idsOf(((await m.list()).body?.items ?? []).find((a: any) => a.name === 'crm'))).toEqual(ALL_IDS);
    });

    it('an app with no such entry asks nothing', async () => {
        const m = await mount({ store: { app: [{ name: 'crm', label: 'CRM', navigation: [{ id: 'n_deal', type: 'object', objectName: 'deal' }, { id: 'r_index', type: 'report' }] }] } });
        m.as('u_none');
        expect((await m.doors()).list).toEqual(['n_deal', 'r_index']);
        expect(m.verdict).not.toHaveBeenCalled();
        expect(m.getMetaItem.mock.calls.filter(([r]: any) => ['dashboard', 'report', 'dataset'].includes(singular(r.type)))).toEqual([]);
    });
});

describe('[#42700] who is served the app whole whatever they may read', () => {
    it('an author on the layered read and on the draft read: a save keeps the entry', async () => {
        const m = await mount();
        m.as('u_none', ['manage_metadata']);
        const layered = await m.byName({ layers: 'true' });
        expect(layered.statusCode).toBe(200);
        expect(idsOf(layered.body?.data?.effective ?? layered.body?.effective)).toEqual(ALL_IDS);
        const draft = await m.byName({ state: 'draft' });
        expect(draft.statusCode).toBe(200);
        expect(idsOf(draft.body?.item)).toEqual(ALL_IDS);
        // The plain read is the menu, and it is pruned for an author as for anyone.
        expect((await m.doors()).byName).toEqual(without(GONE_WITH_NOTHING));
    });

    it('a system caller is never asked about', async () => {
        const m = await mount();
        m.setCaller({ isSystem: true });
        await m.byName();
        await m.list();
        expect(m.verdict).not.toHaveBeenCalled();
    });
});

// ── Which item a name means ───────────────────────────────────────────────────

describe('[#42700] a name two packages hold', () => {
    const packaged = (_packageId: string, item: any) => ({ ...clone(item), _packageId });
    const store = {
        app: [{ name: 'crm', label: 'CRM', _packageId: 'pkg.a', navigation: [dash('home')] }],
        // `pkg.b` is listed first: the bare name answers its dashboard and its dataset.
        dashboard: [packaged('pkg.b', board('home', over('invoices'))), packaged('pkg.a', board('home', over('numbers')))],
        dataset: [packaged('pkg.b', dataset('numbers', 'invoice')), packaged('pkg.a', dataset('numbers', 'deal'))],
    };

    it('the app\'s own package\'s dashboard, and its dataset as that dashboard\'s own query addresses it', async () => {
        const address = vi.fn(({ callerPackageId }: any) => ({ kind: 'package' as const, packageId: callerPackageId }));
        const m = await mount({ store, address });
        m.as('u_invoice');
        expect((await m.doors()).list).toEqual([]);
        expect(address).toHaveBeenCalledWith({ type: 'dataset', name: 'numbers', callerPackageId: 'pkg.a' });
    });

    it('a dataset name the reader\'s package cannot settle keeps the entry', async () => {
        const m = await mount({ store, address: () => { throw Object.assign(new Error('ambiguous'), { code: 'METADATA_NAME_AMBIGUOUS' }); } });
        m.as('u_invoice');
        expect((await m.doors()).list).toEqual(['d_home']);
    });
});

// ── What is asked again, and when ─────────────────────────────────────────────

describe('[#42700] the 304 and the kept verdicts follow a permission change', () => {
    it.each(['bundle', 'list'] as const)('%s: a grant is a new validator, and the next conditional request answers 200 with the entry back', async (door) => {
        const m = await mount();
        m.as('u_invoice');
        const appOf = (body: any) => (door === 'bundle' ? body?.app?.item ?? body?.app : (body?.items ?? body).find((a: any) => a.name === 'crm'));
        const first = await m[door]();
        expect(idsOf(appOf(first.body))).toEqual(without(GONE_WITHOUT_DEAL));
        const etag = first.headers.ETag;
        expect(etag).toBeDefined();
        const asked = m.verdict.mock.calls.length;
        expect((await m[door]({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(m.verdict.mock.calls.length).toBe(asked);

        // The grant is a write: it moves the epoch the permission answers are kept under.
        m.grants.u_invoice = ['invoice', 'deal'];
        m.engine.writeEpoch.current++;
        const granted = await m[door]({ 'if-none-match': etag });
        expect(granted.statusCode).toBe(200);
        expect(idsOf(appOf(granted.body))).toEqual(ALL_IDS);

        // And a revoke takes it out again.
        m.grants.u_invoice = ['invoice'];
        m.engine.writeEpoch.current++;
        const revoked = await m[door]({ 'if-none-match': granted.headers.ETag });
        expect(revoked.statusCode).toBe(200);
        expect(idsOf(appOf(revoked.body))).toEqual(without(GONE_WITHOUT_DEAL));
    });

    it('a kept verdict is one caller\'s: the next member is asked about on their own', async () => {
        const m = await mount();
        m.as('u_none');
        expect((await m.doors()).list).toEqual(without(GONE_WITH_NOTHING));
        m.as('u_admin');
        expect((await m.doors()).list).toEqual(ALL_IDS);
        m.as('u_none');
        expect((await m.doors()).list).toEqual(without(GONE_WITH_NOTHING));
    });

    it('each dataset is judged once while nothing is written, and again after a write', async () => {
        const m = await mount({ store: { app: [{ name: 'crm', label: 'CRM', navigation: [dash('deals_only'), dash('deals_and_invoices'), report('deal_report')] }] } });
        m.as('u_none');
        await m.list();
        await m.byName();
        expect(m.verdict.mock.calls.map(([d]: any) => d.name)).toEqual(['deals', 'invoices']);
        m.engine.writeEpoch.current++;
        await m.list();
        expect(m.verdict).toHaveBeenCalledTimes(4);
    });

    it('with no epoch to read, every request asks again', async () => {
        const m = await mount();
        delete (m.engine as any).writeEpoch;
        m.as('u_invoice');
        await m.list();
        m.grants.u_invoice = ['invoice', 'deal'];
        expect((await m.doors()).list).toEqual(ALL_IDS);
    });

    it('a dashboard that moves to another dataset is read again', async () => {
        const m = await mount({ store: { app: [{ name: 'crm', label: 'CRM', navigation: [dash('home')] }], dashboard: [board('home', over('deals'))] } });
        m.as('u_invoice');
        expect((await m.doors()).list).toEqual([]);
        m.store.dashboard = [board('home', over('invoices'))];
        m.counters.overlay++;
        expect((await m.doors()).list).toEqual(['d_home']);
    });
});

describe('[#48507] what the menu opens is read at once', () => {
    it('every dashboard and report is asked for before the first one answers, and no one waits on another', async () => {
        const m = await mount();
        const answer = m.getMetaItem.getMockImplementation()!;
        const asked = new Set<string>();
        let open!: () => void;
        const everyoneAsked = new Promise<void>((resolve) => { open = resolve; });
        // No document answers until all of them were asked for: read one after another, this never ends.
        const wanted = new Set([...DASHBOARDS.map((d) => d.name), 'no_such_dashboard', ...REPORTS.map((r) => r.name)]);
        m.getMetaItem.mockImplementation(async (request: any) => {
            if (request.type !== 'dashboard' && request.type !== 'report') return answer(request);
            asked.add(request.name);
            if (asked.size === wanted.size) open();
            await everyoneAsked;
            return answer(request);
        });
        m.as('u_invoice');
        const served = m.list();
        await vi.waitFor(() => expect([...asked].sort()).toEqual([...wanted].sort()));
        const { body } = await served;
        expect(idsOf((body?.items ?? body).find((a: any) => a.name === 'crm'))).toEqual(without(GONE_WITHOUT_DEAL));
    });

    it('a dataset several of them show is read once, and so is each of them while the metadata stands', async () => {
        const m = await mount();
        m.as('u_invoice');
        await m.list();
        const reads = m.getMetaItem.mock.calls.map(([r]: any) => `${r.type}|${r.name}`).filter((k) => /^(dashboard|report|dataset)\|/.test(k));
        expect(reads.length).toBe(new Set(reads).size);
        expect(reads).toContain('dataset|deals');
        m.getMetaItem.mockClear();
        await m.list();
        expect(m.getMetaItem.mock.calls.filter(([r]: any) => /^(dashboard|report|dataset)$/.test(r.type))).toEqual([]);
    });

    it('one that cannot be read keeps its entry and changes nothing for the others', async () => {
        const m = await mount();
        const answer = m.getMetaItem.getMockImplementation()!;
        m.getMetaItem.mockImplementation(async (request: any) => {
            if (request.type === 'dashboard' && request.name === 'deals_only') throw new Error('the store is down');
            return answer(request);
        });
        m.as('u_invoice');
        expect((await m.doors()).list).toEqual(without(['d_unserved_text', 'r_deal_report', 'r_joined_none', 'g_r']));
    });
});
