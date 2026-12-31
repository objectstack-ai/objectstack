// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] The item door's validator memo
 * (`GET {metaPath}/:type/:name`).
 *
 * Pinned on the mounted route of a real `RestServer`, as the app bundle's and
 * the per-type list's memos are. Both arms are reached: the shared cached
 * read (`getMetaItemCached`: object, view, page …) and the uncached chain
 * (`createMetaItemAnswer`: app, dashboard). Every pin that says "builds"
 * changes the store SILENTLY (no counter moves) and changes exactly one input:
 * a memo that missed that input would answer the stale `304`; the door
 * answers `200` with the new body.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
// The server's routes reach `import('@objectstack/objectql')`: pay its load at collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling meta tests).
import { RestServer } from './rest-server.js';
import { ITEM_MEMO_PORTS, itemMemoDeclines } from './meta-item-memo.js';
import type { MetaMemoPort } from './meta-validator-memo-state.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const OBJECTS = [
    { name: 'account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'contact', label: 'Contact', fields: { name: { type: 'text', label: 'Name' } } },
];
const VIEWS = [{ name: 'all_accounts', label: 'All accounts', object: 'account', viewKind: 'list' }];
const APIS = [{ name: 'ping', label: 'Ping', path: '/ping', method: 'GET' }];
const APPS = [{
    name: 'crm',
    label: 'CRM',
    navigation: [
        { id: 'nav_accounts', type: 'object', objectName: 'account' },
        { id: 'nav_ai', type: 'page', pageName: 'ai_page', requiresService: 'ai' },
    ],
}];
const POSITIONS = [{ name: 'sales_rep', label: 'Sales rep' }];
const PERMISSIONS = [{ name: 'sales', label: 'Sales' }];
const DASHBOARDS = [{ name: 'sales_board', label: 'Sales board', widgets: [{ id: 'w_ai', type: 'metric', requiresService: 'ai' }] }];
const FORMS = [{ name: 'lead_form', label: 'Lead form', object: 'account' }];
const FLOWS = [{ name: 'on_lead', label: 'On lead' }];
/** The item each type's pins read. */
const FIRST: Record<string, string> = {
    object: 'account', view: 'all_accounts', app: 'crm', dashboard: 'sales_board', page: 'ai_page',
    position: 'sales_rep', permission: 'sales', api: 'ping', form: 'lead_form', flow: 'on_lead',
};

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

/** The protocol's change readings, as `readServedAnswerStamp` hands them over. */
interface Counters {
    overlay: number;
    objectRevision: number;
    registryRevision: number;
    metadataService: object;
    metadataServiceRevision: number;
    disabledActions: string;
    boundMs: number;
    /** A source with no counter: the protocol hands no readings. */
    uncounted: boolean;
}

interface Caller {
    userId?: string;
    tenantId?: string;
    __admittedBy?: string;
    systemPermissions?: string[];
    positions?: string[];
    isSystem?: boolean;
    accessToken?: string;
}

/** One mounted server with a memo-capable protocol, engine, security and i18n. */
function mount(opts: { withStamp?: boolean } = {}) {
    const data: Record<string, any[]> = {
        object: clone(OBJECTS), view: clone(VIEWS), app: clone(APPS), page: [{ name: 'ai_page', label: 'AI', type: 'home' }], dashboard: clone(DASHBOARDS), form: clone(FORMS), flow: clone(FLOWS), api: clone(APIS), position: clone(POSITIONS), permission: clone(PERMISSIONS),
    };
    const counters: Counters = {
        overlay: 1, objectRevision: 1, registryRevision: 1, metadataService: {}, metadataServiceRevision: 1,
        disabledActions: '[]', boundMs: 30_000, uncounted: false,
    };
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue({ types: Object.keys(data) }),
        getMetaItems: vi.fn(async ({ type }: any) => ({ type: singular(type), items: clone(data[singular(type)] ?? []) })),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            const found = (data[singular(type)] ?? []).find((i: any) => i.name === name);
            return { type: singular(type), name, item: found ? clone(found) : undefined };
        }),
        // The shared cached read: its validator is the stored document's own,
        // so a silent change moves it (as the real one hashes the document).
        getMetaItemCached: vi.fn(async ({ type, name }: any) => {
            const found = (data[singular(type)] ?? []).find((i: any) => i.name === name);
            if (!found) throw Object.assign(new Error('not found'), { status: 404 });
            return {
                data: clone(found),
                etag: { value: `v-${JSON.stringify(found).length}-${found.label}`, weak: false },
                cacheControl: { directives: ['private', 'no-cache'] },
                notModified: false,
            };
        }),
    };
    if (opts.withStamp !== false) {
        protocol.readServedAnswerStamp = vi.fn(() => counters.uncounted ? undefined : {
            readings: [
                counters.overlay, counters.objectRevision, counters.registryRevision,
                counters.metadataService, counters.metadataServiceRevision, counters.disabledActions,
            ],
            boundMs: counters.boundMs,
        });
    }
    const engine: any = {
        writeEpoch: { current: 1 },
        schemas: new Map<string, any>(),
        getSchema(name: string) { return this.schemas.get(name); },
    };
    const security: any = {
        resolvePermissionSetNames: async () => [],
        canReadObject: vi.fn(async () => true),
    };
    const i18n: any = {
        revision: 1,
        getDefaultLocale: () => 'en',
        getLocales: () => [],
        getTranslations: () => ({}),
    };
    const matcher: any = {
        revision: 1,
        matchEndpoint: vi.fn(async ({ path }: { path: string }) => ({ endpoint: { name: path === '/ping' ? 'ping' : 'other' } })),
    };
    let caller: Caller = { userId: 'u_1', tenantId: 'org_1', __admittedBy: 'session', systemPermissions: [], accessToken: 'tok_a' };
    let services: Record<string, boolean> = { ai: true };

    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    rest.resolveExecCtx = vi.fn(async () => clone(caller));
    rest.objectQLProvider = vi.fn(async () => engine);
    rest.securityServiceProvider = vi.fn(async () => security);
    rest.i18nServiceProvider = vi.fn(async () => i18n);
    rest.metadataServiceProvider = vi.fn(async () => matcher);
    rest.serviceExistsProvider = (name: string) => services[name] === true;
    rest.registerRoutes();
    const masker = vi.spyOn(rest, 'resolveObjectMasker');
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type/:name`);

    /** One item request. */
    const get = async (headers: Record<string, string> = {}, type = 'object', query: Record<string, unknown> = {}, name = FIRST[type] ?? 'account') => {
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/${type}/${name}`, params: { type, name }, query, body: {}, headers }, res);
        return res;
    };
    /** The builder spies: every one a build reads, none a hit reads. */
    const builds = () => protocol.getMetaItem.mock.calls.length + protocol.getMetaItemCached.mock.calls.length
        + protocol.getMetaItems.mock.calls.length + masker.mock.calls.length;
    /** Answer, then revalidate with the validator issued. */
    const prime = async (headers: Record<string, string> = {}, type = 'object', query: Record<string, unknown> = {}) => {
        const first = await get(headers, type, query);
        expect(first.statusCode).toBe(200);
        expect(first.headers.ETag).toBeDefined();
        return first.headers.ETag as string;
    };
    return {
        rest, protocol, data, counters, engine, security, i18n, matcher, get, builds, prime, masker,
        setCaller: (next: Caller) => { caller = next; },
        caller: () => caller,
        setServices: (next: Record<string, boolean>) => { services = next; },
    };
}

/** A silent change to the store: the next build answers another body, and no counter moves. */
function silentlyRelabel(m: ReturnType<typeof mount>, label: string, type = 'object'): void {
    m.data[type][0].label = label;
}

/** The served item's label. */
const firstLabel = (body: any): unknown => body?.item?.label;

afterEach(() => {
    vi.restoreAllMocks();
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ── A hit ─────────────────────────────────────────────────────────────────────

describe('[#42127] an item revalidation the memo answers', () => {
    it.each(['object', 'view', 'app', 'dashboard', 'page'])('%s: 304 with the build\'s headers, and no build port read (builder spy not called)', async (type) => {
        const m = mount();
        const first = await m.get({}, type);
        expect(first.statusCode).toBe(200);
        const etag = first.headers.ETag;
        expect(etag).toBeDefined();
        const built = m.builds();
        expect(built).toBeGreaterThan(0);

        const hit = await m.get({ 'if-none-match': etag }, type);
        expect(hit.statusCode).toBe(304);
        expect(hit.body).toBeUndefined();
        expect(m.builds()).toBe(built);
        expect(hit.headers).toEqual({
            Vary: 'Accept-Language',
            'Cache-Control': REVALIDATE_PRIVATE_CACHE_CONTROL,
            ETag: etag,
        });
        // The same validator posture a build's 200 sends.
        expect(first.headers['Cache-Control']).toBe(REVALIDATE_PRIVATE_CACHE_CONTROL);
        expect(first.headers.Vary).toBe('Accept-Language');
    });

    it('resolves the caller on every request, a hit included (no identity is cached)', async () => {
        const m = mount();
        const etag = await m.prime();
        const before = m.rest.resolveExecCtx.mock.calls.length;
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(m.rest.resolveExecCtx.mock.calls.length).toBeGreaterThan(before);
    });

    it('a request with no If-None-Match, or another validator, builds and answers in full', async () => {
        const m = mount();
        await m.prime();
        const built = m.builds();
        expect((await m.get()).statusCode).toBe(200);
        expect(m.builds()).toBeGreaterThan(built);
        const again = m.builds();
        expect((await m.get({ 'if-none-match': '"other"' })).statusCode).toBe(200);
        expect(m.builds()).toBeGreaterThan(again);
    });

    it('the build\'s own 304 (cached arm) stores the validator too', async () => {
        const m = mount();
        const etag = (await m.get()).headers.ETag;
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        const built = m.builds();
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(m.builds()).toBe(built);
    });
});

// ── One 200 pin per key input ─────────────────────────────────────────────────

describe('[#42127] every item key input: a different value builds (200 over a silent change)', () => {
    const keyInputs: Array<[string, (c: Caller) => Caller]> = [
        ['the user', (c) => ({ ...c, userId: 'u_2' })],
        ['the active organization', (c) => ({ ...c, tenantId: 'org_2' })],
        ['the credential kind', (c) => ({ ...c, __admittedBy: 'api-key' })],
        ['a resolved permission fact', (c) => ({ ...c, systemPermissions: ['x.read'] })],
        ['a resolved position (grant validity applied at resolution)', (c) => ({ ...c, positions: ['p_1'] })],
    ];
    it.each(keyInputs)('%s', async (_name, change) => {
        const m = mount();
        const etag = await m.prime({}, 'app');
        silentlyRelabel(m, 'Changed', 'app');
        m.setCaller(change(m.caller()));
        const res = await m.get({ 'if-none-match': etag }, 'app');
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the Accept-Language header', async () => {
        const m = mount();
        const etag = await m.prime({ 'accept-language': 'en' }, 'app');
        silentlyRelabel(m, 'Changed', 'app');
        const res = await m.get({ 'if-none-match': etag, 'accept-language': 'fr' }, 'app');
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the request\'s environment', async () => {
        const m = mount();
        let env = 'env_a';
        m.rest.resolveRequestEnvironmentId = vi.fn(async () => env);
        const etag = await m.prime({}, 'app');
        silentlyRelabel(m, 'Changed', 'app');
        env = 'env_b';
        const res = await m.get({ 'if-none-match': etag }, 'app');
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the item named by the route', async () => {
        const m = mount();
        m.data.app.push({ ...clone(APPS[0]), name: 'crm2' });
        const etag = await m.prime({}, 'app');
        const built = m.builds();
        const res = await m.get({ 'if-none-match': etag }, 'app', {}, 'crm2');
        expect(m.builds()).toBeGreaterThan(built);
        expect(res.statusCode).toBe(200);
    });

    it('the type named by the route', async () => {
        const m = mount();
        m.data.view.push({ ...clone(VIEWS[0]), name: 'crm' });
        const etag = await m.prime({}, 'app');
        const built = m.builds();
        await m.get({ 'if-none-match': etag }, 'view', {}, 'crm');
        expect(m.builds()).toBeGreaterThan(built);
    });

    it('a query parameter (?package=)', async () => {
        const m = mount();
        const etag = await m.prime({}, 'app');
        silentlyRelabel(m, 'Changed', 'app');
        const res = await m.get({ 'if-none-match': etag }, 'app', { package: 'all' });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the bearer secret is NOT part of the key: the same user on another token hits', async () => {
        const m = mount();
        const etag = await m.prime({}, 'app');
        m.setCaller({ ...m.caller(), accessToken: 'tok_b' });
        expect((await m.get({ 'if-none-match': etag }, 'app')).statusCode).toBe(304);
    });
});

// ── One 200 pin per reading ───────────────────────────────────────────────────

describe('[#42127] every item counter: a moved reading builds (200 over a silent change)', () => {
    const readings: Array<[string, (m: ReturnType<typeof mount>) => void]> = [
        ['overlay generation', (m) => { m.counters.overlay++; }],
        ['registry objectRevision', (m) => { m.counters.objectRevision++; }],
        ['registry revision', (m) => { m.counters.registryRevision++; }],
        ['metadata service identity', (m) => { m.counters.metadataService = {}; }],
        ['metadata service revision', (m) => { m.counters.metadataServiceRevision++; }],
        ['disabled actions', (m) => { m.counters.disabledActions = '["x"]'; }],
        ['engine write epoch (the security service\'s permission memo)', (m) => { m.engine.writeEpoch.current++; }],
        ['security service identity', (m) => { m.rest.securityServiceProvider = vi.fn(async () => ({ ...m.security })); }],
        ['i18n revision', (m) => { m.i18n.revision++; }],
        ['i18n service identity', (m) => { m.rest.i18nServiceProvider = vi.fn(async () => ({ ...m.i18n })); }],
        ['engine identity', (m) => { m.rest.objectQLProvider = vi.fn(async () => ({ ...m.engine, writeEpoch: { current: m.engine.writeEpoch.current } })); }],
    ];
    it.each(readings)('%s (cached arm, object)', async (_name, move) => {
        const m = mount();
        const etag = await m.prime();
        silentlyRelabel(m, 'Changed');
        move(m);
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });
    it.each(readings)('%s (uncached arm, app)', async (_name, move) => {
        const m = mount();
        const etag = await m.prime({}, 'app');
        silentlyRelabel(m, 'Changed', 'app');
        move(m);
        const res = await m.get({ 'if-none-match': etag }, 'app');
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it.each(['app', 'dashboard'])('a service probe is a witness (%s): its answer moving builds', async (type) => {
        const m = mount();
        const etag = await m.prime({}, type);
        expect((await m.get({ 'if-none-match': etag }, type)).statusCode).toBe(304);
        m.setServices({ ai: false });
        const res = await m.get({ 'if-none-match': etag }, type);
        expect(res.statusCode).toBe(200);
        expect(res.headers.ETag).not.toBe(etag);
    });

    it('a reading that moves DURING the build leaves no entry', async () => {
        const m = mount();
        const original = m.protocol.getMetaItem.getMockImplementation();
        m.protocol.getMetaItem.mockImplementation(async (req: any) => {
            m.counters.registryRevision++;
            return original(req);
        });
        const etag = await m.prime({}, 'app');
        m.protocol.getMetaItem.mockImplementation(original);
        const built = m.builds();
        await m.get({ 'if-none-match': etag }, 'app');
        expect(m.builds()).toBeGreaterThan(built);
    });
});

// ── Declines ──────────────────────────────────────────────────────────────────

describe('[#42127] the item memo declines: every request builds', () => {
    const declines: Array<[string, (m: ReturnType<typeof mount>) => void, string?, Record<string, unknown>?]> = [
        ['a source with no counter (the protocol hands no readings)', (m) => { m.counters.uncounted = true; }],
        ['a bound of 0', (m) => { m.counters.boundMs = 0; }],
        ['a security service whose engine has no write epoch', (m) => { delete m.engine.writeEpoch; }],
        ['an i18n service with no revision', (m) => { delete m.i18n.revision; }],
        ['an object whose schemaReadDelegate the masker consulted', (m) => {
            m.engine.schemas.set('account', { schemaReadDelegate: 'approvals' });
            m.security.canReadObject.mockResolvedValue(false);
        }],
        ['an object a schemaReadDelegate admits (its answer has no counter)', (m) => {
            m.engine.schemas.set('account', { schemaReadDelegate: 'approvals' });
            m.security.canReadObject.mockResolvedValue(false);
            m.rest.kernelServiceProvider = vi.fn(async (name: string) => (name === 'approvals'
                ? { authorizeSchemaRead: async () => true }
                : undefined));
        }],
        ['a form (its anonymous intake posture has no counter)', () => {}, 'form'],
        ['a flow (its registration is judged beside the validator)', () => {}, 'flow'],
        ['an admitted ?preview=draft', (m) => { m.setCaller({ ...m.caller(), isSystem: true }); }, 'app', { preview: 'draft' }],
        ['?state=draft', (m) => { m.setCaller({ ...m.caller(), isSystem: true }); }, 'app', { state: 'draft' }],
    ];
    it.each(declines)('%s', async (_name, arrange, type = 'object', query = {}) => {
        const m = mount();
        arrange(m);
        const first = await m.get({}, type, query);
        const etag = first.headers.ETag;
        const built = m.builds();
        await m.get({ 'if-none-match': etag ?? '"none"' }, type, query);
        expect(m.builds()).toBeGreaterThan(built);
    });

    it('the decline rule', () => {
        expect(itemMemoDeclines('object', {}, false)).toBe(false);
        expect(itemMemoDeclines('object', {}, true)).toBe(true);
        expect(itemMemoDeclines('form', {}, false)).toBe(true);
        expect(itemMemoDeclines('flow', {}, false)).toBe(true);
        expect(itemMemoDeclines('object', { layers: 'true' }, false)).toBe(true);
        expect(itemMemoDeclines('object', { layers: '' }, false)).toBe(false);
        expect(itemMemoDeclines('object', { member: 'x' }, false)).toBe(true);
        expect(itemMemoDeclines('app', { state: 'DRAFT' }, false)).toBe(true);
        expect(itemMemoDeclines('app', { preview: 'draft' }, false)).toBe(true);
        expect(itemMemoDeclines('app', { package: 'all' }, false)).toBe(false);
    });

    it('a protocol without readServedAnswerStamp', async () => {
        const m = mount({ withStamp: false });
        const etag = await m.prime();
        const built = m.builds();
        await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBeGreaterThan(built);
    });

    it('a caller with no user has no key: never a memo 304', async () => {
        const m = mount();
        m.setCaller({ tenantId: 'org_1' });
        const res = await m.get({ 'if-none-match': '"any"' }, 'app');
        expect(res.statusCode).not.toBe(304);
    });
});

// ── The bound ─────────────────────────────────────────────────────────────────

describe('[#42127] no item entry outlives its bound', () => {
    it('inside the bound a hit; at the bound a build', async () => {
        let now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const m = mount();
        m.counters.boundMs = 30_000;
        const etag = await m.prime({}, 'app');
        now += 29_999;
        let built = m.builds();
        expect((await m.get({ 'if-none-match': etag }, 'app')).statusCode).toBe(304);
        expect(m.builds()).toBe(built);
        now += 1;
        built = m.builds();
        await m.get({ 'if-none-match': etag }, 'app');
        expect(m.builds()).toBeGreaterThan(built);
    });
});

// ── The port table ────────────────────────────────────────────────────────────

describe('[#42127] the item port table is a closed record', () => {
    it('classifies exactly the route host\'s members and the item answer ports', () => {
        expect(Object.keys(ITEM_MEMO_PORTS).sort()).toEqual([
            'STORED_VERSION_DOOR_POLICY', 'anonymousFormIntakeWarnings', 'extractLocale', 'getObjectItem',
            'isItemOfDisabledPackage', 'listMetaItems', 'maskObjectDocument', 'metaItemAnswerSources', 'metaItemReadGate',
            'metaReadAudienceSources', 'metaTypeSingular', 'navDatasetReads', 'navPruneLogged', 'objectQLProvider',
            'packagelessLayeredReadRefusal', 'requestLocale', 'resolveAudienceSystemPermissions', 'resolveCaller',
            'resolveClearedReferences', 'resolveExecCtx', 'resolveI18nService', 'resolveMessageTranslator', 'resolveObjectMasker', 'resolveProtocol',
            'resolveRequestEnvironmentId', 'resolveSecurityService', 'routeManager', 'sendMetaReadRefusal',
            'serveMetaItemLayered', 'serviceProbe', 'translateEnvelope', 'translateMetaEnvelope',
        ]);
        for (const port of Object.values(ITEM_MEMO_PORTS) as MetaMemoPort[]) {
            expect(port.kinds.length).toBeGreaterThan(0);
            expect(port.by.length).toBeGreaterThan(0);
        }
    });

    it('rejects a row naming no port, and a missing row, at compile time', () => {
        // @ts-expect-error — not a port.
        const extra: typeof ITEM_MEMO_PORTS = { ...ITEM_MEMO_PORTS, notAPort: { kinds: ['key'], by: 'x' } };
        const { serviceProbe: _dropped, ...rest } = ITEM_MEMO_PORTS;
        // @ts-expect-error — serviceProbe is unclassified.
        const missing: typeof ITEM_MEMO_PORTS = rest;
        expect(extra && missing).toBeTruthy();
    });

    it('enableCache: false keeps no memo', async () => {
        const m = mount();
        m.rest.config.metadata.enableCache = false;
        await m.get({}, 'app');
        expect(m.protocol.readServedAnswerStamp).not.toHaveBeenCalled();
    });
});
