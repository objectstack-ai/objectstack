// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MarketplaceProxyPlugin is a BROWSE-ONLY mechanism (ADR §5.2): it forwards
 * GET/HEAD marketplace reads and must NOT own install *policy*. Non-GET
 * requests pass through (`next()`) so a host-supplied install route (mounted
 * via the createObjectOSStack `extraPlugins` seam) can claim them — instead of
 * the old 405 "install via cloud" dead-end (framework#1548).
 *
 * The catalog list door (`GET /api/v1/marketplace/packages`) filters by the
 * spec's taxonomy facets on the server — `businessFunctions`, `industries`,
 * `solutionTypes` (each one comma-separated value) and `maturity` — OR inside a
 * facet, AND across, and pages the filtered set. The retired `?category=`
 * filter is refused with the spec's prescription, and so is a facet the
 * catalog cannot answer, before either path (public snapshot or cloud) is asked.
 * A list request carrying a key the snapshot does not evaluate (the cloud's
 * `languages` facet, or any other) takes the cloud path, query string verbatim.
 *
 * Every row of the list carries this server's verdict on the protocol range it
 * declares (`marketplace-row-verdict.ts`), the same whichever way it is served.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveInstalledSpecVersion } from '@objectstack/metadata-core';
import { PROTOCOL_VERSION } from '@objectstack/spec/kernel';
import { retiredCategoryGuidance } from '@objectstack/spec/marketplace';
import { MarketplaceProxyPlugin } from './marketplace-proxy-plugin.js';

/** The protocol this server speaks; `undefined` is this build's own. A test that upgrades the server sets it. */
let serverProtocol: string | undefined;
vi.mock('@objectstack/metadata-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@objectstack/metadata-core')>();
    return {
        ...actual,
        checkProtocolCompat: (manifest: any, version?: string) => actual.checkProtocolCompat(manifest, version ?? serverProtocol),
    };
});

/** Drive the plugin's kernel:ready wiring and capture the registered handler. */
async function captureHandler(plugin: MarketplaceProxyPlugin) {
    let handler: any;
    let readyFn: any;
    const rawApp = {
        all: (_path: string, h: any) => { handler = h; },
        get: () => {}, post: () => {}, head: () => {},
    };
    const ctx: any = {
        hook: (ev: string, fn: any) => { if (ev === 'kernel:ready') readyFn = fn; },
        getService: (name: string) => (name === 'http-server' ? { getRawApp: () => rawApp } : undefined),
        logger: { info() {}, warn() {}, error() {} },
    };
    await plugin.start(ctx);
    await readyFn();
    return handler;
}

function fakeCtx(method: string, path: string) {
    return {
        req: {
            url: `http://env.test${path}`,
            method,
            header: () => undefined,
            raw: {},
        },
        json: (body: any, status: number) => ({ __status: status, __body: body }),
    };
}

describe('MarketplaceProxyPlugin — browse-only (no install dead-end)', () => {
    it('passes through a non-GET marketplace request (next()) instead of 405', async () => {
        const plugin = new MarketplaceProxyPlugin({ controlPlaneUrl: 'http://cloud.test', cacheDisabled: true });
        const handler = await captureHandler(plugin);
        expect(typeof handler).toBe('function');

        let nextCalled = false;
        const result = await handler(
            fakeCtx('POST', '/api/v1/marketplace/packages/pkg_1/install'),
            async () => { nextCalled = true; return 'PASSED_THROUGH'; },
        );

        // The handler delegates to the next route rather than emitting a 405.
        expect(nextCalled).toBe(true);
        expect(result).toBe('PASSED_THROUGH');
    });

    it('still passes install-local through (owned by the local install plugin)', async () => {
        const plugin = new MarketplaceProxyPlugin({ controlPlaneUrl: 'http://cloud.test', cacheDisabled: true });
        const handler = await captureHandler(plugin);

        let nextCalled = false;
        await handler(
            fakeCtx('POST', '/api/v1/marketplace/install-local'),
            async () => { nextCalled = true; return 'LOCAL'; },
        );
        expect(nextCalled).toBe(true);
    });

    it('503s when no control plane is configured (unchanged behaviour)', async () => {
        const plugin = new MarketplaceProxyPlugin({ controlPlaneUrl: 'off', cacheDisabled: true });
        const handler = await captureHandler(plugin);
        const result: any = await handler(fakeCtx('GET', '/api/v1/marketplace/packages'), async () => 'NEXT');
        expect(result.__status).toBe(503);
        expect(result.__body?.error?.code).toBe('MARKETPLACE_UNAVAILABLE');
    });
});

// ── The catalog list door: facet filters on the server ──────────────────────

const PUBLIC_BASE = 'https://public.test';
const CLOUD = 'http://cloud.test';
const LIST = '/api/v1/marketplace/packages';

const row = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    manifest_id: `com.test.${id}`,
    display_name: id.toUpperCase(),
    latest_version: null,
    ...extra,
});

/** A catalog snapshot: three taxonomy rows, one row from before the taxonomy. */
const ROWS = [
    row('crm', {
        business_functions: ['sales', 'marketing'], industries: ['retail'],
        solution_type: 'app', maturity: 'stable', category: 'crm',
    }),
    row('helpdesk', {
        business_functions: ['customer_service'], industries: ['retail', 'logistics'],
        solution_type: 'template', maturity: 'beta', category: 'crm',
    }),
    row('ledger', {
        business_functions: ['finance', 'sales'], industries: [],
        solution_type: 'connector', category: 'finance',
    }),
    row('legacy', { category: 'crm' }),
];

let fetchCalls: string[];

beforeEach(() => {
    fetchCalls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: any) => {
        const url = String(input);
        fetchCalls.push(url);
        if (url === `${PUBLIC_BASE}/packages.json`) {
            return new Response(JSON.stringify({
                success: true,
                data: { items: ROWS, total: ROWS.length, limit: 100, offset: 0 },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.startsWith(CLOUD)) {
            return new Response(JSON.stringify({ success: true, data: { items: [], total: 0 } }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        }
        return new Response('not found', { status: 404 });
    }));
});

afterEach(() => {
    vi.unstubAllGlobals();
});

async function list(query: string, opts: { publicBase?: string } = { publicBase: PUBLIC_BASE }) {
    const plugin = new MarketplaceProxyPlugin({
        controlPlaneUrl: CLOUD,
        cacheDisabled: true,
        publicMarketplaceBaseUrl: opts.publicBase ?? '',
    });
    const handler = await captureHandler(plugin);
    return handler(fakeCtx('GET', `${LIST}${query}`), async () => 'NEXT');
}

async function listIds(query: string): Promise<{ ids: string[]; total: number; limit: number; offset: number }> {
    const res: Response = await list(query);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    return {
        ids: body.data.items.map((r: any) => r.id),
        total: body.data.total,
        limit: body.data.limit,
        offset: body.data.offset,
    };
}

describe('catalog list — facet filters on the public snapshot', () => {
    it('ORs the values inside one facet', async () => {
        const { ids, total } = await listIds('?businessFunctions=marketing,finance');
        expect(ids).toEqual(['crm', 'ledger']);
        expect(total).toBe(2);
    });

    it('ANDs across facets', async () => {
        const { ids } = await listIds('?businessFunctions=sales,customer_service&industries=logistics');
        expect(ids).toEqual(['helpdesk']);
    });

    it('reads a row with no solution type as the spec default (app) and no maturity as stable', async () => {
        expect((await listIds('?solutionTypes=app')).ids).toEqual(['crm', 'legacy']);
        expect((await listIds('?solutionTypes=template,connector')).ids).toEqual(['helpdesk', 'ledger']);
        expect((await listIds('?maturity=beta')).ids).toEqual(['helpdesk']);
        expect((await listIds('?maturity=stable')).ids).toEqual(['crm', 'ledger', 'legacy']);
    });

    it('a row without the taxonomy columns passes no business-function or industry filter', async () => {
        expect((await listIds('?businessFunctions=sales')).ids).toEqual(['crm', 'ledger']);
        expect((await listIds('?industries=retail')).ids).toEqual(['crm', 'helpdesk']);
    });

    it('folds repeats and trims values', async () => {
        expect((await listIds('?businessFunctions=%20sales%20,sales,')).ids).toEqual(['crm', 'ledger']);
    });

    it('combines with q and pages the filtered set on the server', async () => {
        const page = await listIds('?businessFunctions=sales,customer_service,finance&limit=2&offset=1');
        expect(page).toEqual({ ids: ['helpdesk', 'ledger'], total: 3, limit: 2, offset: 1 });
        expect((await listIds('?q=help&industries=retail')).ids).toEqual(['helpdesk']);
    });
});

describe('catalog list — the retired ?category= filter', () => {
    it('is refused with the spec prescription, before either path is asked', async () => {
        const res: any = await list('?category=crm');
        expect(res.__status).toBe(400);
        expect(res.__body?.success).toBe(false);
        expect(res.__body?.error?.code).toBe('VALIDATION_ERROR');
        expect(res.__body?.error?.message).toContain(retiredCategoryGuidance('MarketplaceSearchRequest.category'));
        expect(fetchCalls).toEqual([]);
    });

    it('is refused beside a filter the door reads, and on the cloud-only configuration', async () => {
        const beside: any = await list('?category=finance&solutionTypes=app,template');
        expect(beside.__status).toBe(400);
        expect(beside.__body?.error?.code).toBe('VALIDATION_ERROR');
        const cloudOnly: any = await list('?category=', { publicBase: '' });
        expect(cloudOnly.__status).toBe(400);
        expect(cloudOnly.__body?.error?.code).toBe('VALIDATION_ERROR');
        expect(fetchCalls).toEqual([]);
    });
});

describe('catalog list — refused facets', () => {
    const refusal = async (query: string, opts?: { publicBase?: string }) => {
        const res: any = await list(query, opts);
        expect(res.__status).toBe(400);
        expect(res.__body?.success).toBe(false);
        expect(res.__body?.error?.code).toBe('VALIDATION_ERROR');
        return String(res.__body?.error?.message);
    };

    it('refuses a value the spec does not declare for the facet, naming it', async () => {
        expect(await refusal('?businessFunctions=sales,crm')).toContain('"crm"');
        await refusal('?industries=Retail');
        await refusal('?solutionTypes=theme');
        await refusal('?maturity=preview');
        expect(fetchCalls).toEqual([]);
    });

    it('refuses a facet supplied twice instead of choosing one occurrence', async () => {
        expect(await refusal('?businessFunctions=sales&businessFunctions=marketing')).toContain('2 times');
        await refusal('?maturity=beta&maturity=stable');
    });

    it('refuses a facet that names no value', async () => {
        await refusal('?industries=');
        await refusal('?solutionTypes=,');
    });

    it('refuses the same way when only the cloud path is configured', async () => {
        await refusal('?businessFunctions=crm', { publicBase: '' });
        expect(fetchCalls).toEqual([]);
    });
});

describe('catalog list — cloud path', () => {
    it('forwards the facet query to the cloud verbatim', async () => {
        const query = '?businessFunctions=sales,finance&solutionTypes=template&maturity=beta&limit=20';
        const res: Response = await list(query, { publicBase: '' });
        expect(res.status).toBe(200);
        expect(fetchCalls).toEqual([`${CLOUD}${LIST}${query}`]);
    });
});

// ── The catalog list door: a query the snapshot cannot evaluate ─────────────

describe('catalog list — a key the public snapshot does not evaluate takes the cloud path', () => {
    /** The cloud's list answer: one row, plus a key the snapshot page would drop. */
    const CLOUD_BODY = JSON.stringify({
        success: true,
        data: { items: [{ id: 'crm' }], total: 1, limit: 20, offset: 0, facets: { opaque: 'served by the cloud' } },
    });

    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn(async (input: any) => {
            const url = String(input);
            fetchCalls.push(url);
            if (url === `${PUBLIC_BASE}/packages.json`) {
                return new Response(JSON.stringify({
                    success: true,
                    data: { items: ROWS, total: ROWS.length, limit: 100, offset: 0 },
                }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url.startsWith(CLOUD)) {
                return new Response(CLOUD_BODY, { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response('not found', { status: 404 });
        }));
    });

    const forwarded = async (query: string, opts?: { publicBase?: string }) => {
        const res: Response = await list(query, opts);
        expect(res.status).toBe(200);
        expect(fetchCalls).toEqual([`${CLOUD}${LIST}${query}`]);
        expect(await res.text()).toBe(CLOUD_BODY);
    };

    it('?languages= alone is answered by the cloud, not as the whole snapshot verbatim', async () => {
        await forwarded('?languages=zh-CN');
    });

    it('?languages= with the page window is answered by the cloud, not as a snapshot page that ignored it', async () => {
        await forwarded('?languages=zh-CN,ja-JP&businessFunctions=sales&limit=20&offset=0');
    });

    it('any other key the snapshot does not evaluate takes the cloud path too', async () => {
        await forwarded('?limit=20&offset=0&licenses=mit');
    });

    it('CONTROL: a query of evaluated keys only is still answered from the snapshot, with no cloud call', async () => {
        const res: Response = await list('?q=e&businessFunctions=sales,finance&industries=retail&solutionTypes=app&maturity=stable&limit=20&offset=0');
        expect(res.headers.get('x-cache')).toBe('PUBLIC-R2-FILTERED');
        expect(((await res.json()) as any).data.items.map((r: any) => r.id)).toEqual(['crm']);
        expect(fetchCalls).toEqual([`${PUBLIC_BASE}/packages.json`]);

        fetchCalls = [];
        const bare: Response = await list('');
        expect(bare.headers.get('x-cache')).toBe('PUBLIC-R2');
        expect(fetchCalls).toEqual([`${PUBLIC_BASE}/packages.json`]);
    });

    it('CONTROL: with no public snapshot configured, the same query is forwarded verbatim', async () => {
        await forwarded('?languages=zh-CN,ja-JP&limit=20&offset=0', { publicBase: '' });
    });
});

// ── The catalog list door: this server's verdict on each row ────────────────

describe('catalog list — the verdict on each row (`latest_version.protocol_check`)', () => {
    const MAJOR = Number(PROTOCOL_VERSION.split('.')[0]);
    const REFUSED = { compatible: false, code: 'OS_PROTOCOL_INCOMPATIBLE' };
    const FITS = { compatible: true };
    const RELEASE = resolveInstalledSpecVersion();
    const version = (engines?: unknown) => ({ id: 'v1', version: '1.0.0', ...(engines === undefined ? {} : { engines }) });

    /** Each row, and what the install door answers for the range it carries. */
    const CASES: Array<[id: string, latest: unknown, verdict: unknown]> = [
        ['refused', version({ protocol: `^${MAJOR - 1}` }), REFUSED],
        ['ahead', version({ protocol: `^${MAJOR + 1}` }), REFUSED],
        ['fits', version({ protocol: `^${MAJOR}` }), FITS],
        ['platform', version({ platform: `<${MAJOR}` }), REFUSED],
        ['norange', version(), undefined],
        ['emptyrange', version({}), undefined],
        ['nullrange', version(null), undefined],
        ['unreadable', version({ protocol: 'workspace:*' }), undefined],
        ['notatext', version({ protocol: 19 }), undefined],
        ['listrange', version(['^1']), undefined],
        ['upstream', { ...version(), protocol_check: REFUSED }, undefined],
        ['older', version({ protocol: `^${MAJOR}`, platform: '>=999.1' }), {
            compatible: false, code: 'OS_PLATFORM_INCOMPATIBLE', platformVersion: RELEASE, requiredRange: '>=999.1', minimumVersion: '999.1.0',
        }],
        ['newer', version({ protocol: `^${MAJOR}`, platform: '<1' }), {
            compatible: false, code: 'OS_PLATFORM_INCOMPATIBLE', platformVersion: RELEASE, requiredRange: '<1',
        }],
        ['bothrefuse', version({ protocol: `^${MAJOR - 1}`, platform: '>=999.1' }), REFUSED],
        ['release', version({ protocol: `^${MAJOR}`, platform: `>=${RELEASE}` }), FITS],
        ['releaseunreadable', version({ protocol: `^${MAJOR}`, platform: 'latest' }), FITS],
        ['noversion', null, undefined],
        ['textversion', '1.0.0', undefined],
    ];
    const VERDICTS = Object.fromEntries(CASES.map(([id, , verdict]) => [id, verdict]));
    const ETAG = '"source-1"';
    const LAST_MODIFIED = 'Thu, 31 Dec 2026 00:00:00 GMT';

    let sourceBody: string;
    let conditional: Array<string | null>;

    const listBody = (items: unknown[]) => JSON.stringify({ success: true, data: { items, total: items.length, limit: 100, offset: 0 } });

    beforeEach(() => {
        serverProtocol = undefined;
        conditional = [];
        sourceBody = listBody([...CASES.map(([id, latest]) => row(id, { latest_version: latest })), null, 'a row']);
        vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
            fetchCalls.push(String(input));
            const held = new Headers(init?.headers).get('if-none-match');
            conditional.push(held);
            if (held === ETAG) return new Response(null, { status: 304 });
            return new Response(sourceBody, {
                status: 200,
                headers: { 'content-type': 'application/json', 'cache-control': 'max-age=60', etag: ETAG, 'last-modified': LAST_MODIFIED },
            });
        }));
    });

    afterEach(() => {
        serverProtocol = undefined;
        vi.useRealTimers();
    });

    /** One server: every request it is asked shares its cache. */
    async function server(config: { publicBase?: string; cacheDisabled?: boolean } = {}) {
        const handler = await captureHandler(new MarketplaceProxyPlugin({
            controlPlaneUrl: CLOUD, cacheDisabled: config.cacheDisabled ?? false, publicMarketplaceBaseUrl: config.publicBase ?? '',
        }));
        return (query = '', { method = 'GET', headers = {}, path = LIST }: { method?: string; headers?: Record<string, string>; path?: string } = {}) => {
            const c = fakeCtx(method, `${path}${query}`);
            (c.req as any).header = (name: string) => headers[name.toLowerCase()];
            return handler(c, async () => 'NEXT') as Promise<Response>;
        };
    }

    const verdictsOf = async (res: Response) => {
        expect(res.status).toBe(200);
        const body: any = await res.json();
        return Object.fromEntries(body.data.items.filter((r: any) => r?.id).map((r: any) => [r.id, r.latest_version?.protocol_check]));
    };

    /** Every way the list is served, by the `X-Cache` the answer names it with. */
    const WAYS: Array<[xCache: string, ask: () => Promise<Response>]> = [
        ['PUBLIC-R2', async () => (await server({ publicBase: PUBLIC_BASE }))()],
        ['PUBLIC-R2-FILTERED', async () => (await server({ publicBase: PUBLIC_BASE }))('?limit=100')],
        ['MISS', async () => (await server())()],
        ['HIT', async () => { const ask = await server(); await ask(); return ask(); }],
        ['REVALIDATED', async () => {
            vi.useFakeTimers({ toFake: ['Date'] });
            const ask = await server();
            await ask();
            vi.setSystemTime(Date.now() + 31 * 60 * 1000);
            return ask();
        }],
        ['BYPASS', async () => (await server({ cacheDisabled: true }))()],
    ];

    it.each(WAYS)('%s: each row reads what the install door answers for its range', async (xCache, ask) => {
        const res = await ask();
        expect(res.headers.get('x-cache')).toBe(xCache);
        expect(await verdictsOf(res)).toEqual(VERDICTS);
    });

    it('keeps every row, and everything else in it', async () => {
        const body: any = await (await (await server())()).json();
        for (const r of body.data.items) if (r?.latest_version) delete r.latest_version.protocol_check;
        const source = JSON.parse(sourceBody);
        for (const r of source.data.items) if (r?.latest_version) delete r.latest_version.protocol_check;
        expect(body).toEqual(source);
    });

    it('a cached catalog gives the new verdict after the server is upgraded', async () => {
        const ask = await server();
        expect(await verdictsOf(await ask())).toMatchObject({ fits: FITS, ahead: REFUSED });
        serverProtocol = `${MAJOR + 1}.0.0`;
        const hit = await ask();
        expect(hit.headers.get('x-cache')).toBe('HIT');
        expect(await verdictsOf(hit)).toMatchObject({ fits: REFUSED, ahead: FITS });
        expect(fetchCalls).toHaveLength(1);
    });

    it('leaves the source validators out of a marked answer, and still revalidates with the source by them', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const ask = await server();
        const first = await ask();
        expect([first.headers.get('etag'), first.headers.get('last-modified')]).toEqual([null, null]);
        expect(first.headers.get('cache-control')).toBe('max-age=60');
        vi.setSystemTime(Date.now() + 31 * 60 * 1000);
        expect((await ask()).headers.get('x-cache')).toBe('REVALIDATED');
        expect(conditional).toEqual([null, ETAG]);
    });

    it.each(['', PUBLIC_BASE])('a caller that holds the source etag is answered whole, never 304 (public base %j)', async (publicBase) => {
        const res = await (await server({ publicBase }))('', { headers: { 'if-none-match': ETAG } });
        expect(await verdictsOf(res)).toEqual(VERDICTS);
        expect(conditional).toEqual([null]);
    });

    it.each(['', PUBLIC_BASE])('HEAD answers the headers of the GET and no body (public base %j)', async (publicBase) => {
        const config = { publicBase, cacheDisabled: true };
        const get = await (await server(config))();
        const head = await (await server(config))('', { method: 'HEAD' });
        expect([...head.headers]).toEqual([...get.headers]);
        expect(head.status).toBe(200);
        expect(await head.text()).toBe('');
    });

    it.each([
        ['not JSON', '<html>not a list</html>'],
        ['JSON that is no list', '{"success":true,"data":{"items":"none"}}'],
        ['null', 'null'],
        ['a list with nothing to judge', '{"success": true, "data": {"items": [{"id": "a", "latest_version": {"version": "1.0.0"}}]}}'],
    ])('a body that is %s is served byte for byte, its validators with it', async (_name, body) => {
        sourceBody = body;
        for (const publicBase of ['', PUBLIC_BASE]) {
            const res = await (await server({ publicBase }))();
            expect(res.status).toBe(200);
            expect(res.headers.get('etag')).toBe(ETAG);
            expect(await res.text()).toBe(body);
        }
    });

    it.each(WAYS.filter(([xCache]) => xCache !== 'PUBLIC-R2-FILTERED').map(([xCache]) => xCache))(
        '%s: one package is marked as its row is, and so is each of its versions', async (way) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            const versions = CASES.map(([id, latest]) => (latest && typeof latest === 'object' ? { ...latest, id } : latest));
            sourceBody = JSON.stringify({ success: true, data: { package: { id: 'refused', latest_version: CASES[0][1] }, versions } });
            const ask = await server({ publicBase: way === 'PUBLIC-R2' ? PUBLIC_BASE : '', cacheDisabled: way === 'BYPASS' });
            const read = () => ask('', { path: `${LIST}/refused` });
            if (way === 'HIT' || way === 'REVALIDATED') await read();
            if (way === 'REVALIDATED') vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
            const res = await read();
            expect(res.headers.get('x-cache')).toBe(way);
            expect(res.headers.get('etag')).toBeNull();
            const { data }: any = await res.json();
            expect(data.package.latest_version.protocol_check).toEqual(REFUSED);
            const judged = CASES.filter(([, latest]) => latest && typeof latest === 'object');
            expect(Object.fromEntries(data.versions.filter((v: any) => v?.id).map((v: any) => [v.id, v.protocol_check])))
                .toEqual(Object.fromEntries(judged.map(([id, , verdict]) => [id, verdict])));
        },
    );

    it.each(['', PUBLIC_BASE])('one package, asked by a caller that holds the source etag, gives the new verdict after an upgrade (public base %j)', async (publicBase) => {
        const ahead = version({ protocol: `^${MAJOR + 1}` });
        sourceBody = JSON.stringify({ success: true, data: { package: { id: 'ahead', latest_version: ahead }, versions: [ahead] } });
        const ask = await server({ publicBase });
        const read = async () => {
            const res = await ask('?lang=en', { path: `${LIST}/ahead`, headers: { 'if-none-match': ETAG } });
            expect(res.status).toBe(200);
            const { data }: any = await res.json();
            return [data.package.latest_version.protocol_check, data.versions[0].protocol_check];
        };
        expect(await read()).toEqual([REFUSED, REFUSED]);
        serverProtocol = `${MAJOR + 1}.0.0`;
        expect(await read()).toEqual([FITS, FITS]);
    });

    it('one package with nothing to judge is served byte for byte, and a HEAD with no body', async () => {
        sourceBody = '{"success": true, "data": {"package": {"id": "a", "latest_version": {"version": "1.0.0"}}, "versions": []}}';
        const ask = await server();
        const res = await ask('', { path: `${LIST}/a` });
        expect(await res.text()).toBe(sourceBody);
        expect(res.headers.get('etag')).toBe(ETAG);
        expect(await (await ask('', { path: `${LIST}/a`, method: 'HEAD' })).text()).toBe('');
    });

    it('a refusal of the catalog, and any path under one package, are served as they came', async () => {
        const under = await (await server())('', { path: `${LIST}/refused/readme` });
        expect(await under.text()).toBe(sourceBody);
        expect(under.headers.get('etag')).toBe(ETAG);

        vi.stubGlobal('fetch', vi.fn(async () => new Response(sourceBody, { status: 503 })));
        const refusal = await (await server())();
        expect(refusal.status).toBe(503);
        expect(await refusal.text()).toBe(sourceBody);
    });
});
