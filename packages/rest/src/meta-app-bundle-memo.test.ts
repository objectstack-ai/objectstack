// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] The bundle door's validator memo.
 *
 * Pinned on the mounted route of a real `RestServer`. Every pin that says
 * "builds" changes the store SILENTLY (no counter moves) and changes exactly
 * one input: a memo that missed that input would answer the stale `304`; the
 * door answers `200` with the new body. So each input is shown to be part of
 * the key or of the readings by the answer itself, not by a restated rule.
 *
 * - a hit answers `304` with the build's headers and reads no build port;
 * - one `200` pin per key input and one per reading;
 * - a source with no counter declines (and every other decline);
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
import { BUNDLE_MEMO_PORTS, type BundleMemoPort } from './meta-app-bundle-routes.js';
import { callerMemoKey, MetaValidatorMemo, sameReadings } from './meta-validator-memo.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const APP = {
    name: 'crm',
    label: 'CRM',
    navigation: [
        { id: 'nav_accounts', type: 'object', objectName: 'account' },
        { id: 'nav_ai', type: 'page', pageName: 'ai_page', requiresService: 'ai' },
    ],
};
const OBJECTS = [
    { name: 'account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } },
];
const PAGES = [{ name: 'ai_page', label: 'AI', type: 'home' }];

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
    accessToken?: string;
}

/** One mounted server with a memo-capable protocol, engine, security and i18n. */
function mount(opts: { withSecurity?: boolean; withI18n?: boolean; withStamp?: boolean } = {}) {
    const data: Record<string, any[]> = { app: [clone(APP)], object: clone(OBJECTS), page: clone(PAGES), view: [], dashboard: [] };
    const counters: Counters = {
        overlay: 1, objectRevision: 1, registryRevision: 1, metadataService: {}, metadataServiceRevision: 1,
        disabledActions: '[]', boundMs: 30_000, uncounted: false,
    };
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
    let caller: Caller = { userId: 'u_1', tenantId: 'org_1', __admittedBy: 'session', systemPermissions: [], accessToken: 'tok_a' };
    let services: Record<string, boolean> = { ai: true };

    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    rest.resolveExecCtx = vi.fn(async () => clone(caller));
    rest.objectQLProvider = vi.fn(async () => engine);
    if (opts.withSecurity !== false) rest.securityServiceProvider = vi.fn(async () => security);
    if (opts.withI18n !== false) rest.i18nServiceProvider = vi.fn(async () => i18n);
    rest.serviceExistsProvider = (name: string) => services[name] === true;
    rest.registerRoutes();
    const masker = vi.spyOn(rest, 'resolveObjectMasker');
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/app/:appId/bundle`);

    /** One bundle request. */
    const get = async (headers: Record<string, string> = {}, appId = 'crm') => {
        const res = makeRes();
        await route.handler({
            method: 'GET', path: `${META}/app/${appId}/bundle`, params: { appId }, query: {}, body: {}, headers,
        }, res);
        return res;
    };
    /** The builder spies: every one a build reads, none a hit reads. */
    const builds = () => protocol.getMetaItem.mock.calls.length + protocol.getMetaItems.mock.calls.length + masker.mock.calls.length;
    /** Answer, then revalidate with the validator issued. */
    const prime = async (headers: Record<string, string> = {}) => {
        const first = await get(headers);
        expect(first.statusCode).toBe(200);
        expect(first.headers.ETag).toBeDefined();
        return first.headers.ETag as string;
    };
    return {
        rest, protocol, data, counters, engine, security, i18n, get, builds, prime, masker,
        setCaller: (next: Caller) => { caller = next; },
        caller: () => caller,
        setServices: (next: Record<string, boolean>) => { services = next; },
    };
}

/** A silent change to the store: the next build answers another body, and no counter moves. */
function silentlyRelabel(m: ReturnType<typeof mount>, label: string): void {
    m.data.object[0].label = label;
}

afterEach(() => {
    vi.restoreAllMocks();
});

// ── A hit ─────────────────────────────────────────────────────────────────────

describe('[#42127] a revalidation the memo answers', () => {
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
        // The same headers a build's own 304 carries.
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

    it('stores no body: an entry holds a validator, readings, witnesses and a time', () => {
        const memo = new MetaValidatorMemo();
        memo.set('k', { etag: '"e"', readings: [1], witnesses: new Map(), builtAt: 0 });
        expect(Object.keys(memo.get('k', 10, 1)!).sort()).toEqual(['builtAt', 'etag', 'readings', 'witnesses']);
    });
});

// ── One 200 pin per key input ─────────────────────────────────────────────────

describe('[#42127] every key input: a different value builds (200 over a silent change)', () => {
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
        expect(res.body.objects[0].item.label).toBe('Changed');
    });

    it('the Accept-Language header', async () => {
        const m = mount();
        const etag = await m.prime({ 'accept-language': 'en' });
        silentlyRelabel(m, 'Changed');
        const res = await m.get({ 'if-none-match': etag, 'accept-language': 'fr' });
        expect(res.statusCode).toBe(200);
        expect(res.body.objects[0].item.label).toBe('Changed');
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
        expect(res.body.objects[0].item.label).toBe('Changed');
    });

    it('the app named by the route', async () => {
        const m = mount();
        m.data.app.push({ ...clone(APP), name: 'crm2' });
        const etag = await m.prime();
        const built = m.builds();
        const res = await m.get({ 'if-none-match': etag }, 'crm2');
        expect(m.builds()).toBeGreaterThan(built);
        expect(res.headers.ETag).not.toBe(etag);
    });

    it('the bearer secret is NOT part of the key: the same user on another token hits', async () => {
        const m = mount();
        const etag = await m.prime();
        m.setCaller({ ...m.caller(), accessToken: 'tok_b' });
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(callerMemoKey({ userId: 'u', accessToken: 'secret' })).not.toContain('secret');
    });
});

// ── One 200 pin per reading ───────────────────────────────────────────────────

describe('[#42127] every counter: a moved reading builds (200 over a silent change)', () => {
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
        expect(res.body.objects[0].item.label).toBe('Changed');
    });

    it('the readings compare member by member with Object.is', () => {
        expect(sameReadings([1, 'a', NaN], [1, 'a', NaN])).toBe(true);
        expect(sameReadings([{}], [{}])).toBe(false);
        expect(sameReadings([1], [1, 2])).toBe(false);
    });

    it('a service probe is a witness: its answer moving builds', async () => {
        const m = mount();
        const etag = await m.prime();
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        m.setServices({ ai: false });
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
    });

    it('a reading that moves DURING the build leaves no entry', async () => {
        const m = mount();
        const original = m.protocol.getMetaItem.getMockImplementation();
        m.protocol.getMetaItem.mockImplementation(async (req: any) => {
            m.counters.registryRevision++;
            return original(req);
        });
        const etag = await m.prime();
        m.protocol.getMetaItem.mockImplementation(original);
        const built = m.builds();
        await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBeGreaterThan(built);
    });
});

// ── Declines ──────────────────────────────────────────────────────────────────

describe('[#42127] the memo declines: every request builds', () => {
    const declines: Array<[string, (m: ReturnType<typeof mount>) => void]> = [
        ['a source with no counter (the protocol hands no readings)', (m) => { m.counters.uncounted = true; }],
        ['a bound of 0', (m) => { m.counters.boundMs = 0; }],
        ['a security service whose engine has no write epoch', (m) => { delete m.engine.writeEpoch; }],
        ['an i18n service with no revision', (m) => { delete m.i18n.revision; }],
        ['an object whose schemaReadDelegate the masker consulted', (m) => {
            m.engine.schemas.set('account', { schemaReadDelegate: 'approvals' });
            m.security.canReadObject.mockResolvedValue(false);
        }],
    ];
    it.each(declines)('%s', async (_name, arrange) => {
        const m = mount();
        arrange(m);
        const first = await m.get();
        const etag = first.headers.ETag;
        const built = m.builds();
        const again = await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBeGreaterThan(built);
        // Still revalidated, by the build, as before the memo existed.
        if (etag !== undefined) expect(again.statusCode).toBe(304);
    });

    it('a caller with no user has no key (and the door refuses such a caller before any build)', async () => {
        expect(callerMemoKey(undefined)).toBeUndefined();
        expect(callerMemoKey({ tenantId: 'org_1' })).toBeUndefined();
        const m = mount();
        m.setCaller({ tenantId: 'org_1' });
        const res = await m.get({ 'if-none-match': '"any"' });
        expect(res.statusCode).not.toBe(304);
        expect(res.statusCode).not.toBe(200);
    });

    it('a protocol without readServedAnswerStamp', async () => {
        const m = mount({ withStamp: false });
        const etag = await m.prime();
        const built = m.builds();
        await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBeGreaterThan(built);
    });

    it('an object that declares a schemaReadDelegate the caller does not need is remembered', async () => {
        const m = mount();
        m.engine.schemas.set('account', { schemaReadDelegate: 'approvals' });
        const etag = await m.prime();
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        const built = m.builds();
        await m.get({ 'if-none-match': etag });
        expect(m.builds()).toBe(built);
    });
});

// ── The bound ─────────────────────────────────────────────────────────────────

describe('[#42127] no entry outlives its bound (the compiled-answer cache\'s age cap)', () => {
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

    it('a hit never renews an entry: its bound runs from its build', () => {
        const memo = new MetaValidatorMemo();
        memo.set('k', { etag: '"e"', readings: [], witnesses: new Map(), builtAt: 0 });
        expect(memo.get('k', 100, 50)).toBeDefined();
        expect(memo.get('k', 100, 99)).toBeDefined();
        expect(memo.get('k', 100, 100)).toBeUndefined();
        expect(memo.size).toBe(0);
    });

    it('keeps at most its entry cap, evicting the oldest', () => {
        const memo = new MetaValidatorMemo(2);
        for (const k of ['a', 'b', 'c']) memo.set(k, { etag: k, readings: [], witnesses: new Map(), builtAt: 0 });
        expect(memo.size).toBe(2);
        expect(memo.get('a', 10, 1)).toBeUndefined();
    });
});

/**
 * The protocol's confirmation, as `readServedAnswerStamp` hands it over: past
 * `confirmedUntil` the stamp carries `confirm()`, which (unless it moves the
 * readings or rejects) carries `confirmedUntil` one bound on.
 */
function withConfirmation(m: ReturnType<typeof mount>, clock: () => number, opts: { maxAgeMs?: number } = {}) {
    const plain = m.protocol.readServedAnswerStamp;
    const state = {
        confirmedUntil: clock() + m.counters.boundMs,
        /** What the next confirmation does: keep the readings, move them, or reject. */
        outcome: 'keep' as 'keep' | 'move' | 'reject',
        confirm: vi.fn(async () => {
            if (state.outcome === 'reject') throw new Error('store unreachable');
            if (state.outcome === 'move') m.counters.overlay += 1;
            state.confirmedUntil = clock() + m.counters.boundMs;
        }),
    };
    m.protocol.readServedAnswerStamp = vi.fn(() => {
        const stamp = plain();
        if (stamp === undefined) return undefined;
        return {
            ...stamp,
            confirmedUntil: state.confirmedUntil,
            maxAgeMs: opts.maxAgeMs ?? 5 * m.counters.boundMs,
            ...(clock() >= state.confirmedUntil ? { confirm: state.confirm } : {}),
        };
    });
    return state;
}

describe('[#42127, ADR-0156 D5] an entry outlives its bound only through the cache\'s confirmation', () => {
    const at = () => {
        let now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        return { now: () => now, pass: (ms: number) => { now += ms; } };
    };

    it('past the bound a confirmation that keeps the readings renews the entry: 304, builder spy not called', async () => {
        const clock = at();
        const m = mount();
        const confirmation = withConfirmation(m, clock.now);
        const etag = await m.prime();
        clock.pass(30_000);
        const built = m.builds();
        const hit = await m.get({ 'if-none-match': etag });
        expect(hit.statusCode).toBe(304);
        expect(m.builds()).toBe(built);
        expect(confirmation.confirm).toHaveBeenCalledTimes(1);
        // Renewed for one more bound: inside it, no second confirmation.
        clock.pass(29_999);
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(confirmation.confirm).toHaveBeenCalledTimes(1);
        expect(m.builds()).toBe(built);
    });

    it('inside the bound no confirmation runs', async () => {
        const clock = at();
        const m = mount();
        const confirmation = withConfirmation(m, clock.now);
        const etag = await m.prime();
        clock.pass(29_999);
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        expect(confirmation.confirm).not.toHaveBeenCalled();
    });

    it('a confirmation that finds the store moved moves the readings: a build, and the new body', async () => {
        const clock = at();
        const m = mount();
        const confirmation = withConfirmation(m, clock.now);
        const etag = await m.prime();
        silentlyRelabel(m, 'Moved');
        confirmation.outcome = 'move';
        clock.pass(30_000);
        const built = m.builds();
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
        expect(m.builds()).toBeGreaterThan(built);
        expect(res.headers.ETag).not.toBe(etag);
    });

    it('a confirmation that cannot read the store renews nothing: a build', async () => {
        const clock = at();
        const m = mount();
        const confirmation = withConfirmation(m, clock.now);
        const etag = await m.prime();
        silentlyRelabel(m, 'Unconfirmed');
        confirmation.outcome = 'reject';
        clock.pass(30_000);
        const built = m.builds();
        const res = await m.get({ 'if-none-match': etag });
        expect(res.statusCode).toBe(200);
        expect(m.builds()).toBeGreaterThan(built);
    });

    it('an entry built before the confirmation\'s bound began is not renewed by a confirmation that predates it', async () => {
        const clock = at();
        const m = mount();
        const confirmation = withConfirmation(m, clock.now);
        const etag = await m.prime();
        // A confirmation another reader ran a moment before the bound: it stands, but past this entry's bound only.
        clock.pass(30_000);
        confirmation.confirmedUntil = clock.now() - 1;
        confirmation.outcome = 'reject';
        silentlyRelabel(m, 'Stale');
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(200);
    });

    it('no entry is answered past the age cap, confirmed or not', async () => {
        const clock = at();
        const m = mount();
        const confirmation = withConfirmation(m, clock.now, { maxAgeMs: 90_000 });
        const etag = await m.prime();
        clock.pass(60_000);
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        clock.pass(29_999);
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(304);
        silentlyRelabel(m, 'Capped');
        clock.pass(1);
        const built = m.builds();
        expect((await m.get({ 'if-none-match': etag })).statusCode).toBe(200);
        expect(m.builds()).toBeGreaterThan(built);
        // The confirmation kept the readings and stands: only the cap ended the entry.
        expect(confirmation.confirm).toHaveBeenCalledTimes(2);
        expect(confirmation.confirmedUntil).toBeGreaterThan(clock.now());
    });

    it('the memo itself: past the bound an entry stands only inside a confirmation and the cap', () => {
        const memo = new MetaValidatorMemo();
        const put = () => memo.set('k', { etag: '"e"', readings: [], witnesses: new Map(), builtAt: 0 });
        put();
        expect(memo.get('k', { boundMs: 100, confirmedUntil: 150, maxAgeMs: 500 }, 120)).toBeDefined();
        expect(memo.get('k', { boundMs: 100, confirmedUntil: 150, maxAgeMs: 500 }, 150)).toBeUndefined();
        put();
        expect(memo.get('k', { boundMs: 100, confirmedUntil: 900, maxAgeMs: 500 }, 499)).toBeDefined();
        expect(memo.get('k', { boundMs: 100, confirmedUntil: 900, maxAgeMs: 500 }, 500)).toBeUndefined();
        put();
        expect(memo.get('k', { boundMs: 100 }, 100)).toBeUndefined();
    });
});

// ── The port table ────────────────────────────────────────────────────────────

describe('[#42127] the port table is a closed record', () => {
    it('classifies exactly the build host\'s members and the item answer ports', () => {
        expect(Object.keys(BUNDLE_MEMO_PORTS).sort()).toEqual([
            'getObjectItem', 'isItemOfDisabledPackage', 'listMetaItems', 'metaItemAnswerSources', 'metaListSource',
            'navDatasetReads', 'navPruneLogged', 'packagelessLayeredReadRefusal', 'requestLocale', 'resolveAudienceSystemPermissions',
            'resolveCaller', 'resolveClearedReferences', 'resolveMessageTranslator', 'resolveObjectMasker', 'resolveProtocol', 'resolveSecurityService',
            'sendMetaReadRefusal', 'serviceProbe', 'translateEnvelope',
        ]);
        for (const port of Object.values(BUNDLE_MEMO_PORTS) as BundleMemoPort[]) {
            expect(port.kinds.length).toBeGreaterThan(0);
            expect(port.by.length).toBeGreaterThan(0);
        }
    });

    it('rejects a row naming no port, and a missing row, at compile time', () => {
        // @ts-expect-error — not a port.
        const extra: typeof BUNDLE_MEMO_PORTS = { ...BUNDLE_MEMO_PORTS, notAPort: { kinds: ['key'], by: 'x' } };
        const { serviceProbe: _dropped, ...rest } = BUNDLE_MEMO_PORTS;
        // @ts-expect-error — serviceProbe is unclassified.
        const missing: typeof BUNDLE_MEMO_PORTS = rest;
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
