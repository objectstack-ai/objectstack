// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] The per-type list door's validator memo
 * (`GET {metaPath}/:type`).
 *
 * Pinned on the mounted route of a real `RestServer`, as the app bundle's
 * memo is (`meta-app-bundle-memo.test.ts`). Every pin that says "builds"
 * changes the store SILENTLY (no counter moves) and changes exactly one input:
 * a memo that missed that input would answer the stale `304`; the door
 * answers `200` with the new body.
 *
 * - a hit answers `304` with the build's headers and reads no build port;
 * - one `200` pin per key input and one per reading;
 * - every decline;
 * - no entry outlives its bound;
 * - the port table is a closed record.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
// The server's routes reach `import('@objectstack/objectql')`: pay its load at collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling meta tests).
import { RestServer } from './rest-server.js';
import { LIST_MEMO_PORTS, listMemoDeclines } from './meta-list-memo.js';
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
        object: clone(OBJECTS), view: clone(VIEWS), app: clone(APPS), page: [{ name: 'ai_page', label: 'AI', type: 'home' }], api: clone(APIS), position: clone(POSITIONS), permission: clone(PERMISSIONS),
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
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type`);

    /** One list request. */
    const get = async (headers: Record<string, string> = {}, type = 'object', query: Record<string, unknown> = {}) => {
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/${type}`, params: { type }, query, body: {}, headers }, res);
        return res;
    };
    /** The builder spies: every one a build reads, none a hit reads. */
    const builds = () => protocol.getMetaItems.mock.calls.length + masker.mock.calls.length;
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

/** The first listed item's label, in either answer shape. */
const firstLabel = (body: any): unknown => (Array.isArray(body) ? body : body?.items)?.[0]?.label;

afterEach(() => {
    vi.restoreAllMocks();
});

// ── A hit ─────────────────────────────────────────────────────────────────────

describe('[#42127] a list revalidation the memo answers', () => {
    it('answers 304 with the build\'s headers, and reads no build port (builder spy not called)', async () => {
        const m = mount();
        const first = await m.get();
        const etag = first.headers.ETag;
        const built = m.builds();
        expect(built).toBeGreaterThan(0);

        const hit = await m.get({ 'if-none-match': etag });
        expect(hit.statusCode).toBe(304);
        expect(hit.body).toBeUndefined();
        expect(m.builds()).toBe(built);
        expect(hit.headers).toEqual({
            Vary: 'Accept-Language',
            'Cache-Control': REVALIDATE_PRIVATE_CACHE_CONTROL,
            ETag: etag,
        });
        expect(first.headers['Cache-Control']).toBe(REVALIDATE_PRIVATE_CACHE_CONTROL);
        expect(first.headers.Vary).toBe('Accept-Language');
    });

    it('a type with no mask (views) hits the same way', async () => {
        const m = mount();
        const etag = await m.prime({}, 'view');
        const built = m.builds();
        expect((await m.get({ 'if-none-match': etag }, 'view')).statusCode).toBe(304);
        expect(m.builds()).toBe(built);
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

    it('an unknown type is still refused before any memo reading', async () => {
        const m = mount();
        const res = await m.get({ 'if-none-match': '"any"' }, 'not_a_type');
        expect(res.statusCode).toBe(400);
        expect(m.protocol.readServedAnswerStamp).not.toHaveBeenCalled();
    });
});

// ── One 200 pin per key input ─────────────────────────────────────────────────

describe('[#42127] every list key input: a different value builds (200 over a silent change)', () => {
    const keyInputs: Array<[string, (c: Caller) => Caller]> = [
        ['the user', (c) => ({ ...c, userId: 'u_2' })],
        ['the active organization', (c) => ({ ...c, tenantId: 'org_2' })],
        ['the credential kind', (c) => ({ ...c, __admittedBy: 'api-key' })],
        ['a resolved permission fact', (c) => ({ ...c, systemPermissions: ['x.read'] })],
        ['a resolved position (grant validity applied at resolution)', (c) => ({ ...c, positions: ['p_1'] })],
    ];
    it.each(keyInputs)('%s', async (_name, change) => {
        const m = mount();
        const etag = await m.prime();
        silentlyRelabel(m, 'Changed');
        m.setCaller(change(m.caller()));
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the Accept-Language header', async () => {
        const m = mount();
        const etag = await m.prime({ 'accept-language': 'en' });
        silentlyRelabel(m, 'Changed');
        const res = await m.get({ 'if-none-match': etag, 'accept-language': 'fr' });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the request\'s environment', async () => {
        const m = mount();
        let env = 'env_a';
        m.rest.resolveRequestEnvironmentId = vi.fn(async () => env);
        const etag = await m.prime();
        silentlyRelabel(m, 'Changed');
        env = 'env_b';
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the type named by the route', async () => {
        const m = mount();
        const etag = await m.prime({}, 'object');
        const built = m.builds();
        const res = await m.get({ 'if-none-match': etag }, 'view');
        expect(m.builds()).toBeGreaterThan(built);
        expect(res.statusCode).toBe(200);
    });

    it('a query parameter (?names=)', async () => {
        const m = mount();
        const etag = await m.prime({}, 'object', { names: 'account' });
        silentlyRelabel(m, 'Changed');
        const res = await m.get({ 'if-none-match': etag }, 'object', { names: 'account,contact' });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the bearer secret is NOT part of the key: the same user on another token hits', async () => {
        const m = mount();
        const etag = await m.prime();
        m.setCaller({ ...m.caller(), accessToken: 'tok_b' });
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
    });
});

// ── One 200 pin per reading ───────────────────────────────────────────────────

describe('[#42127] every list counter: a moved reading builds (200 over a silent change)', () => {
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
    it.each(readings)('%s', async (_name, move) => {
        const m = mount();
        const etag = await m.prime();
        silentlyRelabel(m, 'Changed');
        move(m);
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the api list: the endpoint matcher\'s revision', async () => {
        const m = mount();
        const etag = await m.prime({}, 'api');
        expect((await m.get({ 'if-none-match': etag }, 'api')).statusCode).toBe(304);
        silentlyRelabel(m, 'Changed', 'api');
        m.matcher.revision++;
        const res = await m.get({ 'if-none-match': etag }, 'api');
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('the api list: the endpoint matcher\'s identity', async () => {
        const m = mount();
        const etag = await m.prime({}, 'api');
        silentlyRelabel(m, 'Changed', 'api');
        m.rest.metadataServiceProvider = vi.fn(async () => ({ ...m.matcher }));
        const res = await m.get({ 'if-none-match': etag }, 'api');
        expect(res.statusCode).toBe(200);
        expect(firstLabel(res.body)).toBe('Changed');
    });

    it('a service probe is a witness: its answer moving builds (the app list\'s nav prune)', async () => {
        const m = mount();
        const etag = await m.prime({}, 'app');
        expect((await m.get({ 'if-none-match': etag }, 'app')).statusCode).toBe(304);
        m.setServices({ ai: false });
        const res = await m.get({ 'if-none-match': etag }, 'app');
        expect(res.statusCode).toBe(200);
        expect(res.headers.ETag).not.toBe(etag);
    });

    it('a reading that moves DURING the build leaves no entry', async () => {
        const m = mount();
        const original = m.protocol.getMetaItems.getMockImplementation();
        m.protocol.getMetaItems.mockImplementation(async (req: any) => {
            m.counters.registryRevision++;
            return original(req);
        });
        const etag = await m.prime();
        m.protocol.getMetaItems.mockImplementation(original);
        const built = m.builds();
        await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBeGreaterThan(built);
    });
});

// ── Declines ──────────────────────────────────────────────────────────────────

describe('[#42127] the list memo declines: every request builds', () => {
    const declines: Array<[string, (m: ReturnType<typeof mount>) => void, string?, Record<string, unknown>?]> = [
        ['a source with no counter (the protocol hands no readings)', (m) => { m.counters.uncounted = true; }],
        ['a bound of 0', (m) => { m.counters.boundMs = 0; }],
        ['a security service whose engine has no write epoch', (m) => { delete m.engine.writeEpoch; }],
        ['an i18n service with no revision', (m) => { delete m.i18n.revision; }],
        ['an object whose schemaReadDelegate the masker consulted', (m) => {
            m.engine.schemas.set('account', { schemaReadDelegate: 'approvals' });
            m.security.canReadObject.mockResolvedValue(false);
        }],
        ['an api list whose endpoint matcher has no revision', (m) => { delete m.matcher.revision; }, 'api'],
        ['an admitted ?preview=draft (pending drafts have no counter here)', (m) => {
            m.setCaller({ ...m.caller(), isSystem: true });
        }, 'object', { preview: 'draft' }],
        ['the flow list (its registrations are the automation engine\'s live state)', () => {}, 'flow'],
        ['position ?include=grants (holder counts are stored records)', () => {}, 'position', { include: 'grants' }],
        ['permission ?include=usage (usage counts are stored records)', () => {}, 'permission', { include: 'usage' }],
    ];
    it.each(declines)('%s', async (_name, arrange, type = 'object', query = {}) => {
        const m = mount();
        arrange(m);
        const first = await m.get({}, type, query);
        const etag = first.headers.ETag;
        const built = m.builds();
        const again = await m.get({ 'if-none-match': etag }, type, query);
        expect(m.builds()).toBeGreaterThan(built);
        // Still revalidated, by the build, as before the memo existed.
        if (etag !== undefined) expect(again.statusCode).toBe(304);
    });

    it('[#43257] the engine\'s verdict on a flow moves with no counter: the old tag is answered in full', async () => {
        const m = mount();
        m.data.flow = [{ name: 'on_lead', label: 'On lead' }];
        const registrations: Record<string, unknown> = { on_lead: { state: 'refused' } };
        m.protocol.getMetaItems.mockImplementation(async () => ({
            type: 'flow', items: clone(m.data.flow), registrations: clone(registrations),
        }));
        const etag = await m.prime({}, 'flow');
        registrations.on_lead = { state: 'registered' };
        const again = await m.get({ 'if-none-match': etag }, 'flow');
        expect(again.statusCode).toBe(200);
        expect(again.body.registrations).toEqual({ on_lead: { state: 'registered' } });
        expect((await m.get({ 'if-none-match': again.headers.ETag }, 'flow')).statusCode).toBe(304);
    });

    it('an un-admitted ?preview=draft is the published list, and is remembered', async () => {
        const m = mount();
        const etag = await m.prime({}, 'object', { preview: 'draft' });
        const built = m.builds();
        expect((await m.get({ 'if-none-match': etag }, 'object', { preview: 'draft' })).statusCode).toBe(304);
        expect(m.builds()).toBe(built);
    });

    it('the decline rule reads only the type, ?include= and the admitted switch', () => {
        expect(listMemoDeclines('object', {}, false)).toBe(false);
        expect(listMemoDeclines('object', {}, true)).toBe(true);
        expect(listMemoDeclines('flow', {}, false)).toBe(true);
        expect(listMemoDeclines('position', { include: 'grants' }, false)).toBe(true);
        expect(listMemoDeclines('position', {}, false)).toBe(false);
        expect(listMemoDeclines('permission', { include: 'usage' }, false)).toBe(true);
        expect(listMemoDeclines('permission', { include: 'grants' }, false)).toBe(false);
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
        const res = await m.get({ 'if-none-match': '"any"' });
        expect(res.statusCode).not.toBe(304);
    });
});

// ── The bound ─────────────────────────────────────────────────────────────────

describe('[#42127] no list entry outlives its bound', () => {
    it('inside the bound a hit; at the bound a build', async () => {
        let now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const m = mount();
        m.counters.boundMs = 30_000;
        const etag = await m.prime();
        now += 29_999;
        let built = m.builds();
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(m.builds()).toBe(built);
        now += 1;
        built = m.builds();
        await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBeGreaterThan(built);
    });
});

// ── The port table ────────────────────────────────────────────────────────────

describe('[#42127] the list port table is a closed record', () => {
    it('classifies exactly the build host\'s members, the memo host\'s and the list answer ports', () => {
        expect(Object.keys(LIST_MEMO_PORTS).sort()).toEqual([
            'getObjectItem', 'isItemOfDisabledPackage', 'listMetaItems', 'metaListAnswerSources', 'metaTypeSingular',
            'navDatasetReads', 'navPruneLogged', 'notifyMissingEndpointMatcher', 'objectQLProvider', 'packagelessLayeredReadRefusal',
            'refuseUnknownMetaListType', 'requestLocale', 'resolveAudienceSystemPermissions', 'resolveCaller',
            'resolveEndpointMatcher', 'resolveExecCtx', 'resolveI18nService', 'resolveMessageTranslator',
            'resolveObjectMasker', 'resolveProtocol', 'resolveRequestEnvironmentId', 'resolveSecurityService',
            'serviceProbe', 'translateList',
        ]);
        for (const port of Object.values(LIST_MEMO_PORTS) as MetaMemoPort[]) {
            expect(port.kinds.length).toBeGreaterThan(0);
            expect(port.by.length).toBeGreaterThan(0);
        }
    });

    it('rejects a row naming no port, and a missing row, at compile time', () => {
        // @ts-expect-error — not a port.
        const extra: typeof LIST_MEMO_PORTS = { ...LIST_MEMO_PORTS, notAPort: { kinds: ['key'], by: 'x' } };
        const { serviceProbe: _dropped, ...rest } = LIST_MEMO_PORTS;
        // @ts-expect-error — serviceProbe is unclassified.
        const missing: typeof LIST_MEMO_PORTS = rest;
        expect(extra && missing).toBeTruthy();
    });

    it('enableCache: false keeps no memo and sends no validator', async () => {
        const m = mount();
        m.rest.config.metadata.enableCache = false;
        const first = await m.get();
        expect(first.headers.ETag).toBeUndefined();
        expect(m.protocol.readServedAnswerStamp).not.toHaveBeenCalled();
    });
});
