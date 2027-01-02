import { describe, it, expect, vi } from 'vitest';
// `QueryBuilder` / `FilterBuilder` are named only by the `describe` blocks below;
// the suites build them through `createQuery` / `createFilter`, so importing the
// classes themselves left two unused bindings (TS6133) the moment this file
// entered a tsc program (#5449).
import { WELL_KNOWN_CAPABILITY_KEYS } from '@objectstack/spec/api';
import { FlowSchema } from '@objectstack/spec/automation';
import { ObjectStackClient, createQuery, createFilter } from './index';
import type { QueryOptions, QueryOptionsV2 } from './index';

/** Helper: create a client with mocked fetch that returns the given response body */
function createMockClient(body: any, status = 200) {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : 'Error',
        json: async () => body,
        headers: new Headers()
    });
    const client = new ObjectStackClient({
        baseUrl: 'http://localhost:3000',
        fetch: fetchMock
    });
    return { client, fetchMock };
}

// [commit 79c46da90] The producer-marked user-facing refusal text (`userMessage`) — the
// SDK surfaces it from BOTH live envelopes' declared spots, the same
// two-dialect rule as `code`/`fields`, so the console can render a marked hook
// refusal and keep its generic #3821 substitution for everything unmarked.
describe('[#9934] err.userMessage — the user-facing marking, both dialects', () => {
    const USER_TEXT = '该记录已进入结账期，暂不能修改。';

    it('reads the FLAT envelope (top-level userMessage)', async () => {
        const { client } = createMockClient({
            error: 'close-period guard refused the write',
            userMessage: USER_TEXT,
            object: 'ufm_task',
        }, 403);

        const err: any = await client.data.update('ufm_task', 'rec1', { name: 'x' })
            .then(() => { throw new Error('expected the update to reject'); }, (e) => e);

        expect(err.httpStatus).toBe(403);
        expect(err.userMessage).toBe(USER_TEXT);
        expect(err.message).toBe('close-period guard refused the write');
    });

    it('reads the WRAPPED envelope (error.userMessage)', async () => {
        const { client } = createMockClient({
            success: false,
            error: {
                code: 'PERMISSION_DENIED',
                message: 'close-period guard refused the write',
                httpStatus: 403,
                userMessage: USER_TEXT,
            },
        }, 403);

        const err: any = await client.data.update('ufm_task', 'rec1', { name: 'x' })
            .then(() => { throw new Error('expected the update to reject'); }, (e) => e);

        expect(err.code).toBe('PERMISSION_DENIED');
        expect(err.userMessage).toBe(USER_TEXT);
    });

    it('an unmarked refusal attaches NO userMessage — nothing is promoted from message', async () => {
        const { client } = createMockClient({
            error: 'close-period guard refused the write',
            code: 'PERMISSION_DENIED',
        }, 403);

        const err: any = await client.data.update('ufm_task', 'rec1', { name: 'x' })
            .then(() => { throw new Error('expected the update to reject'); }, (e) => e);

        expect(err.code).toBe('PERMISSION_DENIED');
        expect(err.userMessage).toBeUndefined();
    });

    it('a blank or non-string marking is ignored', async () => {
        const { client } = createMockClient({ error: 'refused', userMessage: '   ' }, 403);
        const err: any = await client.data.update('ufm_task', 'rec1', { name: 'x' })
            .then(() => { throw new Error('expected the update to reject'); }, (e) => e);
        expect(err.userMessage).toBeUndefined();
    });
});

describe('ObjectStackClient', () => {
    it('should initialize with correct configuration', () => {
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000' });
        expect(client).toBeDefined();
    });

    it('should normalize base URL', () => {
        const client: any = new ObjectStackClient({ baseUrl: 'http://localhost:3000/' });
        expect(client.baseUrl).toBe('http://localhost:3000');
    });

    it('should make discovery request on connect', async () => {
        // [#5787] This double is shaped on the REAL `/discovery` body, measured
        // off `ObjectStackProtocolImplementation.getDiscovery()`
        // (`packages/metadata-protocol/src/protocol.ts`) — not invented.
        //
        // It used to spell two shapes no producer has ever emitted:
        //
        //   capabilities: ['metadata', 'data', 'ui'],   // an array
        //   endpoints: {}                               // retired in #4828
        //
        // `endpoints` was the dispatcher-only verbatim copy of `routes`, removed
        // under ADR-0049; the producer emits `routes` (`ApiRoutesSchema`, and
        // REQUIRED by `DiscoverySchema`). `capabilities` was a string array in
        // some pre-history and is now a CLOSED object over the one vocabulary,
        // each entry a `CapabilityDescriptor` (#5672 ruling A).
        //
        // Both were inert — the assertion below only counts the fetch — which is
        // exactly why they survived two retirements. The harm is authoring-time:
        // a test double is the most-copied artifact there is, and this one
        // taught a producer shape that never existed (#5674's 25 siblings in
        // `packages/rest` were the same defect). `discovery-double-retired-key.test.ts`
        // beside this file pins both keys so the next copy cannot reintroduce them.
        //
        // The capability map is BUILT from `WELL_KNOWN_CAPABILITY_KEYS` rather
        // than hand-listed: that constant is the vocabulary's single source of
        // truth precisely so no consumer becomes a fourth dialect of it, and a
        // hand-written key list here would silently fall behind the day the
        // vocabulary grows.
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                version: '1.0',
                name: 'ObjectStack API',
                environment: 'development',
                routes: { data: '/api/v1/data', metadata: '/api/v1/meta' },
                locale: { default: 'en', supported: ['en'], timezone: 'UTC' },
                services: {},
                capabilities: Object.fromEntries(
                    WELL_KNOWN_CAPABILITY_KEYS.map((key) => [key, { enabled: false }]),
                ),
            })
        });

        const client = new ObjectStackClient({
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock
        });

        await client.connect();
        // connect() tries .well-known first, which succeeds with our mock
        expect(fetchMock).toHaveBeenCalled();
    });

    it('should get metadata types', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ 
                types: ['object', 'plugin', 'view']
            })
        });

        const client = new ObjectStackClient({ 
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock
        });

        const result = await client.meta.getTypes();
        expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/api/v1/meta', expect.any(Object));
        expect(result.types).toEqual(['object', 'plugin', 'view']);
    });

    it('should get metadata items by type', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ 
                type: 'object',
                items: [{ name: 'customer' }, { name: 'order' }]
            })
        });

        const client = new ObjectStackClient({ 
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock
        });

        const result = await client.meta.getItems('object');
        expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/api/v1/meta/object', expect.any(Object));
        expect(result.type).toBe('object');
        expect(result.items).toHaveLength(2);
    });

    it('[#29236] sends `names` as ONE comma-separated `?names=` value, on the unscoped and the environment surface', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ type: 'object', items: [{ name: 'customer' }] }),
        });
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock });

        await client.meta.getItems('object', { names: ['customer', 'order'] });
        await client.meta.getItems('object', { packageId: 'com.acme', names: ['customer'] });
        await client.environment('env_1').meta.getItems('object', { names: ['customer', 'order'] });
        // An empty list is sent as the empty filter the server refuses, never dropped into "every item".
        await client.meta.getItems('object', { names: [] });

        const urls = fetchMock.mock.calls.map((c) => String(c[0]));
        expect(urls).toEqual([
            'http://localhost:3000/api/v1/meta/object?names=customer%2Corder',
            'http://localhost:3000/api/v1/meta/object?package=com.acme&names=customer',
            'http://localhost:3000/api/v1/environments/env_1/meta/object?names=customer%2Corder',
            'http://localhost:3000/api/v1/meta/object?names=',
        ]);
    });

    it('sends `include` as `?include=`, on the unscoped and the environment surface (the doc list keeps its bodies)', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ type: 'doc', items: [{ name: 'intro', content: '# Intro' }] }),
        });
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock });

        await client.meta.getItems('doc', { include: 'content' });
        await client.meta.getItems('doc', { packageId: 'com.acme', include: 'content' });
        await client.environment('env_1').meta.getItems('doc', { include: 'content' });
        // Left out, nothing is sent: the list stays the slim default.
        await client.meta.getItems('doc');

        const urls = fetchMock.mock.calls.map((c) => String(c[0]));
        expect(urls).toEqual([
            'http://localhost:3000/api/v1/meta/doc?include=content',
            'http://localhost:3000/api/v1/meta/doc?package=com.acme&include=content',
            'http://localhost:3000/api/v1/environments/env_1/meta/doc?include=content',
            'http://localhost:3000/api/v1/meta/doc',
        ]);
    });

    it('should get metadata item by type and name', async () => {
        // The server's body is the spec-declared `GetMetaItemResponseSchema`
        // envelope — `{ type, name, item }`, with the metadata document under
        // `item`. This double used to serve the bare document, which is what
        // the route's DEFAULT (cached) path really answered while its
        // non-cached path answered the envelope; #5563 converged the route on
        // the declared shape, so the double speaks it too.
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                type: 'object',
                name: 'customer',
                item: { name: 'customer', label: 'Customer', fields: [] },
            })
        });

        const client = new ObjectStackClient({
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock
        });

        const result = await client.meta.getItem('object', 'customer');
        expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/api/v1/meta/object/customer', expect.any(Object));
        // #5545: `meta.getItem` now declares `Promise< GetMetaItemResponse >`,
        // matching the `getItems` beside it. These are TYPED field reads, not a
        // `toMatchObject` shape probe over an `unknown` payload — `result.type`
        // and `result.name` compile only while the annotation is there, so
        // removing it turns these two lines red (TS18046) instead of silently
        // weakening the assertion. No cast: the `as any` this test carried
        // (#5449) existed solely because the surface was untyped.
        expect(result.type).toBe('object');
        expect(result.name).toBe('customer');
        // Load-bearing: the document lives under `item`, not spread at the top
        // level. A regression to the bare shape fails HERE, not on a missing key.
        // `item` is `unknown` in the spec schema (the envelope is typed, the
        // document it carries is not), so the document's own keys stay a
        // structural assertion — that is the schema's shape, not a gap.
        expect(result.item).toMatchObject({ name: 'customer', label: 'Customer' });
    });

    it('meta.saveItem surfaces the ADR-0008 OCC carriers the save response declares (#5545)', async () => {
        // The real `PUT /api/v1/meta/:type/:name` body, as
        // `SaveMetaItemResponseSchema` has declared it since #5745: `version`
        // is the `If-Match` token the optimistic-concurrency chain runs on,
        // and it is reachable from the SDK without a cast only because
        // `saveItem` names that type.
        const { client } = createMockClient({
            success: true,
            version: 'sha256:' + 'a'.repeat(64),
            seq: 7,
            state: 'active',
        });
        const saved = await client.meta.saveItem('object', 'customer', { name: 'customer' });
        expect(saved.success).toBe(true);
        expect(saved.version).toBe('sha256:' + 'a'.repeat(64));
        expect(saved.seq).toBe(7);
        expect(saved.state).toBe('active');
    });

    it('meta.getView speaks the path-param dialect both surfaces accept (#3611)', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { type: 'list' } });
        await client.meta.getView('customer');
        // NOT the ?type= query dialect — REST mounts only /ui/view/:object/:type,
        // so the query form 404s wherever REST is the serving surface.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/ui/view/customer/list',
        );
        await client.meta.getView('customer', 'form');
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/ui/view/customer/form',
        );
    });

    it('meta.getDiagnostics pins GET /meta/diagnostics with its query params', async () => {
        // [#12038] Producer-true mock: `getMetaDiagnostics` answers
        // `{ entries, total, scannedTypes, scannedItems, stats }` — the old
        // `{ items: [] }` mock was an invented shape the route never answered.
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { entries: [], total: 0, scannedTypes: 0, scannedItems: 0, stats: {} },
        });
        await client.meta.getDiagnostics();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/diagnostics',
        );
        await client.meta.getDiagnostics({ type: 'object', severity: 'warning', packageId: 'com.example.crm' });
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/meta/diagnostics?type=object&severity=warning&package=com.example.crm',
        );
    });

    it('meta.getReferences pins GET /meta/:type/:name/references', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { references: [] } });
        await client.meta.getReferences('object', 'customer');
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer/references',
        );
    });

    it('meta.getBookTree pins GET /meta/book/:name/tree', async () => {
        // [#12038] Producer-true mock: the route answers `resolveBookTree()`'s
        // `ResolvedBook` (`{ name, label?, groups }`) — the old `{ tree: [] }`
        // mock was an invented shape the route never answered.
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { name: 'handbook', groups: [] },
        });
        await client.meta.getBookTree('handbook', { packageId: 'com.example.docs' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/book/handbook/tree?package=com.example.docs',
        );
    });

    it('meta.getAudit pins GET /meta/:type/:name/audit', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { events: [] } });
        await client.meta.getAudit('object', 'customer', { limit: 20 });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer/audit?limit=20',
        );
    });

    it('meta.publishItem pins POST /meta/:type/:name/publish and passes message', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { published: true } });
        await client.meta.publishItem('object', 'customer', { message: 'go live' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/meta/object/customer/publish');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ message: 'go live' });
    });

    it('meta.rollbackItem pins POST /meta/:type/:name/rollback with toVersion', async () => {
        // [#12038] Producer-true mock: `rollbackMetaItem` answers
        // `{ success, version, seq, restoredFromVersion, message? }` — the old
        // `{ restored: true }` mock was an invented shape the route never
        // answered.
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { success: true, version: 'W/"4"', seq: 4, restoredFromVersion: 3 },
        });
        await client.meta.rollbackItem('object', 'customer', 3);
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/meta/object/customer/rollback');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ toVersion: 3 });
    });

    it('meta.diffItem pins GET /meta/:type/:name/diff with from/to', async () => {
        // [#12038] Producer-true mock: `diffMetaItem` answers
        // `{ type, name, fromVersion, toVersion, added, removed, changed }` —
        // the old `{ changes: [] }` mock was an invented shape the route never
        // answered.
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { type: 'object', name: 'customer', fromVersion: 2, toVersion: 5, added: [], removed: [], changed: [] },
        });
        await client.meta.diffItem('object', 'customer', { from: 2, to: 5 });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer/diff?from=2&to=5',
        );
    });

    it('[#12195] meta.getItem/saveItem ENCODE the name — one spelling, one door', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { name: 'views/all_leads' } });
        // ⚠️ This pin is INVERTED from what it was, and the inversion is the
        // card. It used to require the slash to survive UNENCODED, so the
        // request would reach the compound handler
        // `/meta/:type/:section/:name` instead of collapsing onto the
        // two-segment route. Commit 7986d973f retired compound-name addressing: that
        // handler is gone, so `%2F` is now the correct and only spelling.
        //
        // Encoding is a no-op for every name commit 311433f6b's grammar admits (snake
        // case, optionally dot-qualified), so this changes nothing a legal
        // caller sends. What it changes is a pre-grammar residue name: it now
        // reaches the surviving door with its slash intact as `%2F`, which Hono
        // decodes back to `views/all_leads` — the capability that used to
        // require a second route.
        await client.meta.getItem('object', 'views/all_leads');
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/views%2Fall_leads',
        );
        await client.meta.saveItem('object', 'views/all_leads', { label: 'All leads' });
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/views%2Fall_leads',
        );
        expect(fetchMock.mock.calls[1][1].method).toBe('PUT');
    });

    it('[#12195] a LEGAL name is byte-identical before and after the encoding change', async () => {
        // The other half: unifying on `encodeURIComponent` must not have moved
        // the wire for any name a caller can actually write. Dotted and flat
        // snake_case both pass through untouched.
        const { client, fetchMock } = createMockClient({ success: true, data: {} });
        await client.meta.getItem('object', 'crm_lead');
        await client.meta.getItem('view', 'crm_lead.pipeline');
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/crm_lead',
        );
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/meta/view/crm_lead.pipeline',
        );
    });
});

describe('[#20102] the saved-report namespace is retired', () => {
    // The `reports` namespace left with the `/api/v1/reports` routes it
    // called. Both halves are pinned: a caller that still writes
    // `client.reports` is a compile error (tsc checks this file through
    // `tsconfig.test.json`, so an unused directive reds as TS2578 the moment
    // the namespace comes back), and at runtime there is no such member to
    // reach for.
    it('has no `reports` member, at the type level or at runtime', () => {
        const { client, fetchMock } = createMockClient({ data: [] });
        // @ts-expect-error — `reports` was retired; a report is `report` metadata.
        const retired = client.reports;
        expect(retired).toBeUndefined();
        expect('reports' in client).toBe(false);
        // Nothing was sent: the member is absent, not a stub that still calls out.
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('Approvals lifecycle & thread routes (#3587 gap closure)', () => {
    it.each([
        ['recall', 'recall'],
        ['revise', 'revise'],
        ['resubmit', 'resubmit'],
        ['remind', 'remind'],
        ['requestInfo', 'request-info'],
    ] as const)('approvals.%s pins POST /approvals/requests/:id/%s', async (method, segment) => {
        const { client, fetchMock } = createMockClient({ success: true, data: { status: 'ok' } });
        await (client.approvals as any)[method]('req-1', { comment: 'hi' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe(`http://localhost:3000/api/v1/approvals/requests/req-1/${segment}`);
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body).comment).toBe('hi');
    });

    it('approvals.comment pins the comment route and carries attachments', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { status: 'ok' } });
        await client.approvals.comment('req-1', { comment: 'note', attachments: ['f1'] });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/approvals/requests/req-1/comment');
        expect(JSON.parse(init.body)).toEqual({ comment: 'note', attachments: ['f1'] });
    });
});

describe('Record shares namespace (#3587 gap closure)', () => {
    it('shares.list pins GET /data/:object/:id/shares and unwraps {data}', async () => {
        const { client, fetchMock } = createMockClient({ data: [{ id: 'sh1' }] });
        const rows = await client.shares.list('lead', 'rec1');
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/data/lead/rec1/shares',
        );
        expect(rows).toEqual([{ id: 'sh1' }]);
    });

    it('shares.grant pins POST /data/:object/:id/shares with the grant body', async () => {
        const { client, fetchMock } = createMockClient({ id: 'sh1' });
        await client.shares.grant('lead', 'rec1', { recipientType: 'user', recipientId: 'u1', accessLevel: 'read' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/data/lead/rec1/shares');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ recipientType: 'user', recipientId: 'u1', accessLevel: 'read' });
    });

    // [ADR-0111 D7] A share granted through this door is always a manual share,
    // so the options offer nothing the server always refuses. The type half is
    // read by `check:test-typecheck` (tsconfig.test.json): an option declared
    // again leaves its directive unused and reds as TS2578. The runtime half
    // pins that the SDK judges nothing: an untyped caller's fields still travel
    // and its answer is the server's 400.
    it('shares.grant offers only what the door accepts, and an untyped caller gets the server refusal', async () => {
        const grantee = { recipientType: 'user', recipientId: 'u1', accessLevel: 'read' };
        const ok = createMockClient({ id: 'sh1' });
        await ok.client.shares.grant('lead', 'rec1', { ...grantee, source: 'manual' });
        expect(JSON.parse(ok.fetchMock.mock.calls[0][1].body)).toEqual({ ...grantee, source: 'manual' });

        const refusal = { success: false, error: { code: 'VALIDATION_FAILED', message: 'a manual share' } };
        const refused = createMockClient(refusal, 400);
        await expect(
            // @ts-expect-error a `source` other than 'manual' is always refused by the door
            refused.client.shares.grant('lead', 'rec1', { ...grantee, source: 'rule' }),
        ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', httpStatus: 400 });
        await expect(
            // @ts-expect-error `sourceId` is not an option of a direct grant
            refused.client.shares.grant('lead', 'rec1', { ...grantee, sourceId: 'rule_1' }),
        ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', httpStatus: 400 });
        expect(refused.fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
            { ...grantee, source: 'rule' },
            { ...grantee, sourceId: 'rule_1' },
        ]);
    });

    it('shares.revoke pins DELETE /data/:object/:id/shares/:shareId and tolerates 204', async () => {
        const del = createMockClient(undefined, 204);
        del.fetchMock.mockResolvedValue({ ok: true, status: 204, statusText: 'No Content', json: async () => { throw new Error('no body'); }, headers: new Headers() });
        const out = await del.client.shares.revoke('lead', 'rec1', 'sh1');
        expect(String(del.fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/data/lead/rec1/shares/sh1',
        );
        expect(del.fetchMock.mock.calls[0][1].method).toBe('DELETE');
        expect(out).toEqual({ deleted: true });
    });
});

describe('Sharing rules namespace (#3587 gap closure)', () => {
    it('shares.rules.list pins GET /sharing/rules with filters', async () => {
        const { client, fetchMock } = createMockClient({ data: [{ name: 'team_leads' }] });
        const rows = await client.shares.rules.list({ object: 'lead', activeOnly: true });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/sharing/rules?object=lead&activeOnly=true',
        );
        expect(rows).toEqual([{ name: 'team_leads' }]);
    });

    it('shares.rules.save pins POST /sharing/rules', async () => {
        const { client, fetchMock } = createMockClient({ name: 'team_leads' });
        await client.shares.rules.save({ name: 'team_leads', object: 'lead', accessLevel: 'read' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/sharing/rules');
        expect(init.method).toBe('POST');
    });

    it('shares.rules.get / delete / evaluate pin the :idOrName routes', async () => {
        const { client, fetchMock } = createMockClient({ name: 'team_leads' });
        await client.shares.rules.get('team_leads');
        expect(String(fetchMock.mock.calls[0][0])).toBe('http://localhost:3000/api/v1/sharing/rules/team_leads');
        await client.shares.rules.evaluate('team_leads');
        expect(String(fetchMock.mock.calls[1][0])).toBe('http://localhost:3000/api/v1/sharing/rules/team_leads/evaluate');
        expect(fetchMock.mock.calls[1][1].method).toBe('POST');

        const del = createMockClient(undefined, 204);
        del.fetchMock.mockResolvedValue({ ok: true, status: 204, statusText: 'No Content', json: async () => { throw new Error('no body'); }, headers: new Headers() });
        const out = await del.client.shares.rules.delete('team_leads');
        expect(String(del.fetchMock.mock.calls[0][0])).toBe('http://localhost:3000/api/v1/sharing/rules/team_leads');
        expect(out).toEqual({ deleted: true });
    });
});

describe('Security explain & global search (#3587 gap closure)', () => {
    it('security.explain pins POST /security/explain with the request body', async () => {
        const { client, fetchMock } = createMockClient({ allowed: true });
        await client.security.explain({ object: 'lead', operation: 'update', userId: 'u1', recordId: 'r1' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/security/explain');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ object: 'lead', operation: 'update', userId: 'u1', recordId: 'r1' });
    });

    it('security.explain accepts the recordIds batch spelling and forwards it verbatim (#8480)', async () => {
        // [commit caaae2cca] Typed-client completion of #8326's batch spelling. The
        // client does NOT validate the cap or the recordId/recordIds
        // mutual exclusion — that stays the server's job
        // (`ExplainRequestSchema`); this pins that the body goes over the
        // wire exactly as given, unmodified, whether or not it would pass
        // server-side validation.
        const { client, fetchMock } = createMockClient({ allowed: true });
        await client.security.explain({ object: 'lead', operation: 'read', recordIds: ['r1', 'r2'] });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/security/explain');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ object: 'lead', operation: 'read', recordIds: ['r1', 'r2'] });
    });

    it('security.explain types and forwards the export operation (#41642)', async () => {
        // The operation is the spec's `ExplainOperation`, so `export` (#3544)
        // type-checks here and goes over the wire as given.
        const { client, fetchMock } = createMockClient({ allowed: true });
        await client.security.explain({ object: 'lead', operation: 'export', userId: 'u1' });
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ object: 'lead', operation: 'export', userId: 'u1' });
    });

    it('search pins GET /search with q/objects/limit/perObject', async () => {
        const { client, fetchMock } = createMockClient({ results: [] });
        await client.search('acme', { objects: ['lead', 'account'], limit: 20, perObject: 5 });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/search?q=acme&objects=lead%2Caccount&limit=20&perObject=5',
        );
    });
});

describe('Data actions, email, dataset query, external datasources (#3587 gap closure)', () => {
    it('data.clone pins POST /data/:object/:id/clone and nests overrides', async () => {
        const { client, fetchMock } = createMockClient({ id: 'new1' });
        await client.data.clone('lead', 'rec1', { name: 'Copy of Acme' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/data/lead/rec1/clone');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ overrides: { name: 'Copy of Acme' } });
    });

    it('[#26594] data.fieldAccess pins GET /data/:object/:id/field-access and unwraps the envelope', async () => {
        const access = { object: 'lead', recordId: 'rec 1', readable: ['name'], editable: [] };
        const { client, fetchMock } = createMockClient({ success: true, data: access });
        await expect(client.data.fieldAccess('lead', 'rec 1')).resolves.toEqual(access);
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/data/lead/rec%201/field-access');
        expect(init?.method ?? 'GET').toBe('GET');
    });

    it('data.export pins GET /data/:object/export and returns the raw Response', async () => {
        const { client, fetchMock } = createMockClient({});
        const res = await client.data.export('lead', { format: 'xlsx', limit: 100, filter: { status: 'open' }, orderby: 'name:asc', header: false });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/data/lead/export?format=xlsx&limit=100&filter=%7B%22status%22%3A%22open%22%7D&orderby=name%3Aasc&header=false',
        );
        // A file stream, not a JSON envelope — the raw Response comes back.
        expect(typeof (res as any).json).toBe('function');
    });

    it('[#46199] data.export carries fileNamePrefix, in the address and in the body', async () => {
        const { client, fetchMock } = createMockClient({});
        await client.data.export('lead', { format: 'csv', fileNamePrefix: '账单 & tax' });
        expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('fileNamePrefix')).toBe('账单 & tax');
        await client.data.export('lead', { filter: ['id', 'in', ['x'.repeat(7000)]], fileNamePrefix: '账单' });
        expect(JSON.parse(fetchMock.mock.calls[1][1].body).fileNamePrefix).toBe('账单');
    });

    it('[#44103] data.export sends a filter too long for an address to POST /data/:object/export', async () => {
        const { client, fetchMock } = createMockClient({});
        const filter = ['id', 'not in', Array.from({ length: 1000 }, (_, i) => `usr_${String(i).padStart(28, '0')}`)];
        const res = await client.data.export('lead', { format: 'csv', limit: 100, filter, orderby: { name: 'asc' }, header: false });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/data/lead/export');
        expect(init.method).toBe('POST');
        // The values the GET would have carried, under the names it would have used.
        expect(JSON.parse(init.body)).toEqual({
            format: 'csv', limit: '100', filter: JSON.stringify(filter), orderby: '{"name":"asc"}', header: 'false',
        });
        expect(typeof (res as any).json).toBe('function');
    });

    it('email.send pins POST /email/send', async () => {
        const { client, fetchMock } = createMockClient({ status: 'sent', id: 'm1' });
        await client.email.send({ to: 'a@example.com', subject: 'Hello', text: 'hi' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/email/send');
        expect(init.method).toBe('POST');
    });

    it('analytics.queryDataset pins POST /analytics/dataset/query', async () => {
        const { client, fetchMock } = createMockClient({ rows: [] });
        await client.analytics.queryDataset({ datasetName: 'sales', selection: { measures: ['amount_sum'] } });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/analytics/dataset/query');
        expect(JSON.parse(init.body)).toEqual({ datasetName: 'sales', selection: { measures: ['amount_sum'] } });
    });

    it('datasources.external.* pin the five federation-admin routes', async () => {
        const { client, fetchMock } = createMockClient({ tables: [] });
        await client.datasources.external.listTables('pg_main', { schema: 'public' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/datasources/pg_main/external/tables?schema=public',
        );
        await client.datasources.external.draft('pg_main', 'customers');
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/datasources/pg_main/external/tables/customers/draft',
        );
        await client.datasources.external.import('pg_main', 'customers', { namespace: 'crm' });
        expect(String(fetchMock.mock.calls[2][0])).toBe(
            'http://localhost:3000/api/v1/datasources/pg_main/external/tables/customers/import',
        );
        await client.datasources.external.refreshCatalog('pg_main');
        expect(String(fetchMock.mock.calls[3][0])).toBe(
            'http://localhost:3000/api/v1/datasources/pg_main/external/refresh-catalog',
        );
        await client.datasources.external.validate('pg_main');
        expect(String(fetchMock.mock.calls[4][0])).toBe(
            'http://localhost:3000/api/v1/datasources/pg_main/external/validate',
        );
        for (let i = 1; i <= 4; i++) expect(fetchMock.mock.calls[i][1].method).toBe('POST');
    });

    // [#6633] The three probe cases from the issue. Case A is the pin test
    // above (unconnected ⇒ the `/api/v1` convention, byte-identical to the
    // pre-#6633 hardcode). B and C cover the discovery-following half.
    it('[#6633] discovery WITHOUT packages/datasources keys leaves the convention untouched (case B)', async () => {
        const { client, fetchMock } = createMockClient({ tables: [] });
        // A server rebased to /backend/api/v9 that does not advertise the two
        // direct-mount keys — exactly what a pre-#6633 rest surface answers.
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/data', metadata: '/backend/api/v9/meta', ui: '/backend/api/v9/ui' },
        };
        await client.packages.list();
        expect(String(fetchMock.mock.calls[0][0])).toBe('http://localhost:3000/api/v1/packages');
        await client.datasources.external.listTables('pg_main');
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/datasources/pg_main/external/tables',
        );
    });

    it('[#6633] BOTH packages.* and all five external.* follow advertised rebased routes (case C)', async () => {
        const { client, fetchMock } = createMockClient({ tables: [] });
        (client as any)['discoveryInfo'] = {
            routes: {
                data: '/backend/api/v9/data',
                metadata: '/backend/api/v9/meta',
                packages: '/backend/api/v9/packages',
                datasources: '/backend/api/v9/datasources',
            },
        };

        // packages.* — the mechanism that already existed, kept following.
        await client.packages.list();
        expect(String(fetchMock.mock.calls[0][0])).toBe('http://localhost:3000/backend/api/v9/packages');

        // external.* — the half that ignored discovery entirely before #6633.
        // All five in ONE case so a half-fix (some methods still hard-coded)
        // cannot stay green.
        const base = 'http://localhost:3000/backend/api/v9/datasources/pg_main/external';
        await client.datasources.external.listTables('pg_main', { schema: 'public' });
        expect(String(fetchMock.mock.calls[1][0])).toBe(`${base}/tables?schema=public`);
        await client.datasources.external.draft('pg_main', 'customers');
        expect(String(fetchMock.mock.calls[2][0])).toBe(`${base}/tables/customers/draft`);
        await client.datasources.external.import('pg_main', 'customers');
        expect(String(fetchMock.mock.calls[3][0])).toBe(`${base}/tables/customers/import`);
        await client.datasources.external.refreshCatalog('pg_main');
        expect(String(fetchMock.mock.calls[4][0])).toBe(`${base}/refresh-catalog`);
        await client.datasources.external.validate('pg_main');
        expect(String(fetchMock.mock.calls[5][0])).toBe(`${base}/validate`);
    });

    // [#6714] Face 1: `email.send` joins `getRoute()`. Case A is the pin test
    // above ('email.send pins POST /email/send') — unconnected ⇒ the
    // `/api/v1/email/send` convention, byte-identical to the pre-#6714
    // hardcode. B and C cover the discovery-following half.
    it('[#6714] discovery WITHOUT an email key leaves the convention untouched (case B)', async () => {
        const { client, fetchMock } = createMockClient({ status: 'sent' });
        // A server rebased to /backend/api/v9 that does not advertise the
        // email key — exactly what a pre-#6714 rest surface answers.
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/data', metadata: '/backend/api/v9/meta' },
        };
        await client.email.send({ to: 'a@example.com', subject: 'Hello', text: 'hi' });
        expect(String(fetchMock.mock.calls[0][0])).toBe('http://localhost:3000/api/v1/email/send');
    });

    it('[#6714] email.send follows the advertised rebased routes.email (case C)', async () => {
        const { client, fetchMock } = createMockClient({ status: 'sent' });
        (client as any)['discoveryInfo'] = {
            routes: {
                data: '/backend/api/v9/data',
                metadata: '/backend/api/v9/meta',
                email: '/backend/api/v9/email',
            },
        };
        await client.email.send({ to: 'a@example.com', subject: 'Hello', text: 'hi' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/backend/api/v9/email/send');
        expect(init.method).toBe('POST');
    });
});

describe('Approvals namespace (ADR-0019)', () => {
    it('should list approval requests with filters', async () => {
        const { client, fetchMock } = createMockClient({
            data: [{ id: 'req-1', status: 'pending', object_name: 'order', record_id: 'rec-1', process_name: 'flow:approve' }]
        });
        const result = await client.approvals.listRequests({ status: 'pending', approverId: 'user-1' });
        expect(result).toHaveLength(1);
        expect(result[0].id).toBe('req-1');
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url).toContain('/api/v1/approvals/requests');
        expect(url).toContain('status=pending');
        expect(url).toContain('approverId=user-1');
    });

    it('should join array status filters', async () => {
        const { client, fetchMock } = createMockClient({ data: [] });
        await client.approvals.listRequests({ status: ['approved', 'rejected'] });
        const url = decodeURIComponent(fetchMock.mock.calls[0][0] as string);
        expect(url).toContain('status=approved,rejected');
    });

    it('should get a single approval request', async () => {
        const { client, fetchMock } = createMockClient({
            id: 'req-1', status: 'pending', object_name: 'order', record_id: 'rec-1', process_name: 'flow:approve'
        });
        const result = await client.approvals.getRequest('req-1');
        expect(result.id).toBe('req-1');
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url).toContain('/api/v1/approvals/requests/req-1');
    });

    it('[#26314] reads a record\'s approval lock off the envelope, path segments encoded', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { locked: true, lockSource: 'record' } });
        const result = await client.approvals.getRecordLock('order', 'rec/1');
        expect(result).toEqual({ locked: true, lockSource: 'record' });
        // The answer types the kind (the test program compiles this line).
        const kind: 'record' | 'master' | undefined = result.lockSource;
        expect(kind).toBe('record');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/approvals/records/order/rec%2F1/lock');
        expect(opts?.method ?? 'GET').toBe('GET');
    });

    it('[#48394] reads a page of a record\'s history off the envelope, path and cursor encoded', async () => {
        const page = { entries: [], nextCursor: 'c 2' };
        const { client, fetchMock } = createMockClient({ success: true, data: page });
        expect(await client.data.getRecordHistory('order', 'rec/1', { limit: 20, cursor: 'c 1' })).toEqual(page);
        await client.data.getRecordHistory('order', 'rec_2');
        expect(fetchMock.mock.calls.map(([url]: any[]) => String(url))).toEqual([
            'http://localhost:3000/api/v1/data/order/rec%2F1/history?limit=20&cursor=c+1',
            'http://localhost:3000/api/v1/data/order/rec_2/history',
        ]);
    });

    it('reads the approval locks of a page of records in one POST, object segment encoded', async () => {
        const records = [
            { recordId: 'rec_1', locked: true, lockSource: 'master' },
            { recordId: 'rec_2', locked: null },
            { recordId: 'rec_3', locked: false },
        ];
        const { client, fetchMock } = createMockClient({ success: true, data: { records } });
        const result = await client.approvals.getRecordLocks('sales order', ['rec_1', 'rec_2']);
        expect(result).toEqual({ records });
        // The entry types the kind (the test program compiles this line).
        const kinds: Array<'record' | 'master' | undefined> = result.records.map((entry) => entry.lockSource);
        expect(kinds).toEqual(['master', undefined, undefined]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, opts] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/approvals/records/sales%20order/locks');
        expect(opts.method).toBe('POST');
        expect(JSON.parse(opts.body)).toEqual({ recordIds: ['rec_1', 'rec_2'] });
    });

    it('should record an approve decision', async () => {
        const { client, fetchMock } = createMockClient({
            request: { id: 'req-1', status: 'approved' }, finalized: true, decision: 'approve', resumed: true
        });
        const result = await client.approvals.approve('req-1', { actorId: 'user-1', comment: 'Looks good' });
        expect(result.finalized).toBe(true);
        expect(result.decision).toBe('approve');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toContain('/api/v1/approvals/requests/req-1/approve');
        expect(opts.method).toBe('POST');
        const body = JSON.parse(opts.body);
        expect(body.actorId).toBe('user-1');
        expect(body.comment).toBe('Looks good');
    });

    it('should record a reject decision', async () => {
        const { client, fetchMock } = createMockClient({
            request: { id: 'req-1', status: 'rejected' }, finalized: true, decision: 'reject'
        });
        const result = await client.approvals.reject('req-1', { comment: 'Missing fields' });
        expect(result.decision).toBe('reject');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toContain('/api/v1/approvals/requests/req-1/reject');
        expect(opts.method).toBe('POST');
        expect(JSON.parse(opts.body).comment).toBe('Missing fields');
        // A reject carries its reason: the decision and its `comment` are required.
        const typeOnly = () => {
            // @ts-expect-error — no decision, so no reason
            void client.approvals.reject('req-1');
            // @ts-expect-error — a decision without its reason
            void client.approvals.reject('req-1', { actorId: 'user-1' });
        };
        void typeOnly;
    });

    it('should list the action audit trail', async () => {
        const { client, fetchMock } = createMockClient({
            data: [{ id: 'act-1', request_id: 'req-1', action: 'approve', actor_id: 'user-1' }]
        });
        const result = await client.approvals.listActions('req-1');
        expect(result).toHaveLength(1);
        expect(result[0].action).toBe('approve');
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url).toContain('/api/v1/approvals/requests/req-1/actions');
    });
});

describe('Auth enhancements', () => {
    it('should register a new user', async () => {
        const { client, fetchMock } = createMockClient({
            data: { token: 'new-token', user: { email: 'test@example.com' } }
        });
        const result = await client.auth.register({
            email: 'test@example.com',
            password: 'secret123',
            name: 'Test User'
        });
        expect(result.data.token).toBe('new-token');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toContain('/api/v1/auth/sign-up/email'); // Updated to better-auth endpoint
        expect(opts.method).toBe('POST');
        // Token should be auto-set
        expect((client as any).token).toBe('new-token');
    });

    // [#16760] REPLACED, not adjusted. The previous fixture served
    // `{ data: { token } }` — a body `/get-session` has never produced — and so
    // pinned the very read that made this method a silent no-op in the field.
    // A fixture modelling the misdeclaration cannot witness the fix, so the
    // shape below is the measured one: better-auth answers bare, and the only
    // credential in it is `session.token`. The end-to-end proof against a real
    // `AuthManager` is `auth-get-session-envelope.test.ts`; this is its unit
    // half, kept because it pins the REQUEST too.
    it('should refresh token from session.token, the only token /get-session serves', async () => {
        const { client, fetchMock } = createMockClient({
            user: { id: 'usr_1', email: 'test@example.com', name: 'Test User' },
            session: { id: 'ses_1', userId: 'usr_1', token: 'refreshed-token', expiresAt: '2026-09-16T19:33:50.074Z' },
        });
        const result = await client.auth.refreshToken('old-refresh-token');
        expect(result.data.session?.token).toBe('refreshed-token');
        // The bare answer is lifted into the envelope the method declares.
        expect(result.success).toBe(true);
        expect(result.data.user?.id).toBe('usr_1');
        // ⛔ and NOT synthesized onto `data.token` — the key the broken read named.
        expect((result.data as { token?: unknown }).token).toBeUndefined();
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toContain('/api/v1/auth/get-session'); // Updated: better-auth uses get-session for refresh
        expect(opts.method).toBe('GET'); // Updated: GET instead of POST
        // Token should be auto-set
        expect((client as any).token).toBe('refreshed-token');
    });

    // [#16760] `me()` lifts the same bare body into the declared envelope.
    it('me() lifts the bare /get-session answer into the declared envelope', async () => {
        const { client, fetchMock } = createMockClient({
            user: { id: 'usr_1', email: 'test@example.com', name: 'Test User' },
            session: { id: 'ses_1', userId: 'usr_1', token: 'tok_1', expiresAt: '2026-09-16T19:33:50.074Z' },
        });
        const result = await client.auth.me();
        expect(result.success).toBe(true);
        expect(result.data.user?.id).toBe('usr_1');
        expect(result.data.session?.id).toBe('ses_1');
        // The raw keys stay reachable for callers written against the wire.
        expect((result as unknown as { user?: { id?: string } }).user?.id).toBe('usr_1');
        const [url] = fetchMock.mock.calls[0];
        expect(url).toContain('/api/v1/auth/get-session');
        // ⛔ me() must never capture a credential — only refreshToken does.
        expect((client as any).token).toBeUndefined();
    });

    // [#17238, reversing #16760] The anonymous answer WAS the literal `null` at
    // 200, and this case pinned the SDK passing it through. The server no longer
    // serves that: `/get-session` refuses an anonymous caller with the declared
    // ADR-0112 envelope at 401, so `me()` rejects and every value it RESOLVES
    // with is inside its declared `SessionResponse`.
    //
    // ⚠️ This case is fetch-MOCK driven, which is why the reversal had to be
    // made by hand. Left alone it would have stayed GREEN — pinning a wire shape
    // no server produces any more, against a mock that keeps producing it. Its
    // real-server twin (`auth-get-session-envelope.test.ts` block ③) went red on
    // the same change and announced itself; this one could not.
    it('me() rejects the anonymous refusal rather than resolving outside its type', async () => {
        const { client } = createMockClient(
            { success: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } },
            401,
        );
        await expect(client.auth.me()).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            httpStatus: 401,
        });
    });

    it('signInWithProvider defaults callbackURL to the current page (base-path-correct)', async () => {
        const assign = vi.fn();
        vi.stubGlobal('window', {
            location: { href: 'https://app.example.com/_console/login', assign },
        });
        try {
            const { client, fetchMock } = createMockClient({ url: 'https://accounts.google.com/o/oauth2/auth' });
            await client.auth.signInWithProvider('google');
            const [, opts] = fetchMock.mock.calls[0];
            // The SDK can't know the app's mount path, so it returns the user to
            // where they started rather than a hard-coded root '/login'.
            expect(JSON.parse(opts.body).callbackURL).toBe('https://app.example.com/_console/login');
            expect(assign).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/auth');
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('signInWithProvider honours an explicit callbackURL', async () => {
        const assign = vi.fn();
        vi.stubGlobal('window', {
            location: { href: 'https://app.example.com/_console/login', assign },
        });
        try {
            const { client, fetchMock } = createMockClient({ url: 'https://accounts.google.com/o/oauth2/auth' });
            await client.auth.signInWithProvider('google', { callbackURL: 'https://app.example.com/_console/home' });
            const [, opts] = fetchMock.mock.calls[0];
            expect(JSON.parse(opts.body).callbackURL).toBe('https://app.example.com/_console/home');
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe('Notifications namespace', () => {
    it('should list notifications with filters', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { notifications: [], unreadCount: 0 }
        });
        await client.notifications.list({ read: false, limit: 10 });
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url).toContain('/api/v1/notifications');
        expect(url).toContain('read=false');
        expect(url).toContain('limit=10');
    });

    it('[#6361] never puts a `cursor` on the query string — the SDK producer is gone', async () => {
        // The retired half of commit 90bbf2510 asserted where it was PRODUCED. `cursor` was
        // never a server-read filter; what made it harmful rather than inert is
        // that this method appended it, so a caller paginating by the published
        // contract re-read the first window forever with no error.
        //
        // The type surface is the enforced channel — `list({ cursor })` is a
        // TS2353 excess-property error, verified by reverse-verification and
        // unavailable to a runtime assertion. This pins the RUNTIME half, which
        // tsc cannot reach: an untyped caller (plain JS, a `Record` spread, a
        // hand-built options object) must not smuggle the parameter through.
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { notifications: [], unreadCount: 0 }
        });
        const untypedOptions = { read: false, limit: 10, cursor: 'n_42' } as unknown as { read?: boolean; limit?: number };
        await client.notifications.list(untypedOptions);
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url).toContain('limit=10');
        expect(url).not.toContain('cursor');
        expect(url).not.toContain('n_42');
    });

    it('should mark notifications as read', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { success: true, readCount: 2 }
        });
        const result = await client.notifications.markRead(['n1', 'n2']);
        expect(result.readCount).toBe(2);
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.ids).toEqual(['n1', 'n2']);
    });

    it('should mark all notifications as read', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { success: true, readCount: 5 }
        });
        const result = await client.notifications.markAllRead();
        expect(result.readCount).toBe(5);
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toContain('/api/v1/notifications/read/all');
        expect(opts.method).toBe('POST');
    });

    it('registers a push device with POST /notifications/devices (ADR-0012 §6)', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { deviceId: 'install-1', success: true }
        });
        const result = await client.notifications.registerDevice({ token: 'tok', platform: 'ios', deviceId: 'install-1', locale: 'zh-CN' });
        expect(result).toEqual({ deviceId: 'install-1', success: true });
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/notifications/devices');
        expect(opts.method).toBe('POST');
        expect(JSON.parse(opts.body)).toEqual({ token: 'tok', platform: 'ios', deviceId: 'install-1', locale: 'zh-CN' });
    });

    it('unregisters a push device with DELETE /notifications/devices/:deviceId, the id encoded', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { success: true } });
        const result = await client.notifications.unregisterDevice('install/1');
        expect(result).toEqual({ success: true });
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/notifications/devices/install%2F1');
        expect(opts.method).toBe('DELETE');
    });
});

describe('AI namespace (#3718)', () => {
    /**
     * READ THIS BEFORE ADDING A TEST HERE.
     *
     * This block used to hold four passing tests for `ai.nlq`, `ai.suggest`
     * and `ai.insights`. Every one of them mocked `fetch` and asserted the URL
     * the client BUILT — never that anything answered it. All three endpoints
     * were mounted by nothing, in any repo, for the whole life of those tests
     * (#3584, #3611, #3636, #3702 are the same shape).
     *
     * So the assertions below are deliberately the *narrow* half — verb, path,
     * and the body decisions this SDK makes on the caller's behalf. The claim
     * that these paths RESOLVE is not made here and cannot be: the AI service
     * is a Cloud/EE package in the `cloud` repo. It is made where the routes
     * are, by `packages/service-ai/src/ai-route-ledger.conformance.test.ts`,
     * which reads `buildAIRoutes()` and drives this very namespace against it.
     */
    it('chat forces stream:false — the endpoint streams by default', async () => {
        const { client, fetchMock } = createMockClient({ content: 'hello', model: 'gpt-4o-mini' });
        const result = await client.ai.chat({ messages: [{ role: 'user', content: 'hi' }] });
        expect(result.content).toBe('hello');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/ai/chat');
        expect(opts.method).toBe('POST');
        // Without this the "JSON" method would come back as an SSE stream and
        // `res.json()` would throw on the first frame.
        expect(JSON.parse(opts.body).stream).toBe(false);
    });

    it('complete posts the prompt', async () => {
        const { client, fetchMock } = createMockClient({ content: '42' });
        const result = await client.ai.complete({ prompt: 'answer:' });
        expect(result.content).toBe('42');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/ai/complete');
        expect(JSON.parse(opts.body)).toEqual({ prompt: 'answer:' });
    });

    it('models reads the picker allowlist', async () => {
        const { client, fetchMock } = createMockClient({
            models: [{ id: 'gpt-4o-mini', label: 'GPT-4o mini', default: true }],
            defaultModel: 'gpt-4o-mini',
        });
        const result = await client.ai.models();
        expect(result.defaultModel).toBe('gpt-4o-mini');
        expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/ai/models');
    });

    it('conversations CRUD targets the six mounted routes', async () => {
        const conv = { id: 'c1', messages: [], createdAt: 'now', updatedAt: 'now' };

        const created = createMockClient(conv);
        await created.client.ai.conversations.create({ title: 'Q3' });
        expect(created.fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/ai/conversations');
        expect(created.fetchMock.mock.calls[0][1].method).toBe('POST');

        const listed = createMockClient({ conversations: [conv] });
        const list = await listed.client.ai.conversations.list({ limit: 10 });
        expect(list).toHaveLength(1);
        expect(listed.fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/ai/conversations?limit=10');

        const got = createMockClient(conv);
        await got.client.ai.conversations.get('c 1');
        expect(got.fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/ai/conversations/c%201');

        const patched = createMockClient(conv);
        await patched.client.ai.conversations.update('c1', { title: 'Renamed' });
        expect(patched.fetchMock.mock.calls[0][1].method).toBe('PATCH');

        const messaged = createMockClient(conv);
        await messaged.client.ai.conversations.addMessage('c1', { role: 'user', content: 'hi' });
        expect(messaged.fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/ai/conversations/c1/messages');
    });

    it('conversations.delete reports the 204 the route returns', async () => {
        // DELETE answers 204 with no body; unwrapping it would throw in json().
        const { client, fetchMock } = createMockClient(undefined, 204);
        expect(await client.ai.conversations.delete('c1')).toEqual({ deleted: true });
        expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
    });

    // The app a conversation is started in (`packageId`, served by cloud
    // service-ai): create sends it in the body, list sends it as the query
    // parameter the route filters on, and rows carry it back in the type.
    it('conversations.create sends packageId in the body and returns it on the row', async () => {
        const { client, fetchMock } = createMockClient({
            id: 'c1', messages: [], createdAt: 'now', updatedAt: 'now', packageId: 'com.acme.crm',
        });
        const created = await client.ai.conversations.create({ title: 'Q3', packageId: 'com.acme.crm' });
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: 'Q3', packageId: 'com.acme.crm' });
        const recorded: string | undefined = created.packageId;
        expect(recorded).toBe('com.acme.crm');
    });

    it('conversations.list sends packageId as a query parameter and returns it on rows', async () => {
        const { client, fetchMock } = createMockClient({
            conversations: [{ id: 'c1', messages: [], createdAt: 'now', updatedAt: 'now', packageId: 'com.acme.crm' }],
            hasMore: false,
        });
        const rows = await client.ai.conversations.list({ limit: 10, packageId: 'com.acme.crm' });
        expect(fetchMock.mock.calls[0][0]).toBe(
            'http://localhost:3000/api/v1/ai/conversations?limit=10&packageId=com.acme.crm',
        );
        expect(rows.map((r) => r.packageId)).toEqual(['com.acme.crm']);
    });

    it('conversations.list sends no packageId when none is given, so every conversation is listed', async () => {
        const { client, fetchMock } = createMockClient({ conversations: [], hasMore: false });
        await client.ai.conversations.list({ packageId: '' });
        expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/ai/conversations');
    });

    it('chatStream parses the UI Message Stream frames, ignoring [DONE] and `g:` lines', async () => {
        const sse = [
            'data: {"type":"start"}\n\n',
            'data: {"type":"text-delta","id":"0","delta":"Hel"}\n\n',
            'g:{"text":"thinking"}\n',                       // legacy Data Stream line, single \n
            'data: {"type":"text-delta","id":"0","delta":"lo"}\n\n',
            'data: {"type":"finish","finishReason":"stop"}\n\ndata: [DONE]\n\n',
        ];
        const encoder = new TextEncoder();
        let i = 0;
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'text/event-stream' }),
            // Chunk boundaries deliberately fall mid-frame in the last entry.
            body: { getReader: () => ({
                read: async () => (i < sse.length
                    ? { done: false, value: encoder.encode(sse[i++]) }
                    : { done: true, value: undefined }),
            }) },
        });
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock });

        const frames: any[] = [];
        for await (const frame of await client.ai.chatStream({ messages: [{ role: 'user', content: 'hi' }] })) {
            frames.push(frame);
        }

        expect(frames.map((f) => f.type)).toEqual(['start', 'text-delta', 'text-delta', 'finish']);
        expect(frames.filter((f) => f.type === 'text-delta').map((f) => f.delta).join('')).toBe('Hello');
        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/ai/chat');
        expect(JSON.parse(opts.body).stream).toBe(true);
        expect(opts.headers.Accept).toBe('text/event-stream');
    });

    it('chatStream fails loudly when the runtime exposes no response body', async () => {
        // The request still goes out — the failure is on the first read, which
        // is where a fetch polyfill without `Response.body` reveals itself.
        const { client, fetchMock } = createMockClient({});
        const stream = await client.ai.chatStream({ messages: [{ role: 'user', content: 'hi' }] });
        expect(fetchMock).toHaveBeenCalledOnce();
        await expect((async () => { for await (const _frame of stream) { /* drain */ } })())
            .rejects.toThrow(/no body/i);
    });
});

describe('i18n namespace', () => {
    it('should get available locales', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { locales: ['en', 'zh-CN', 'ja'], default: 'en' }
        });
        const result = await client.i18n.getLocales();
        expect(result.locales).toContain('en');
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url).toContain('/api/v1/i18n/locales');
    });

    it('i18n.getTranslations speaks the path-param dialect every surface mounts (#3636)', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { locale: 'zh-CN', translations: { hello: '你好' } }
        });
        const result = await client.i18n.getTranslations('zh-CN');
        expect(result.locale).toBe('zh-CN');
        // NOT `/translations?locale=zh-CN` — no server mounts a bare
        // /translations, so the old query dialect 404'd everywhere.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/i18n/translations/zh-CN',
        );
    });

    it('i18n.getTranslations sends no filter query — the server reads none (#3676)', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { locale: 'zh-CN', translations: { hello: '你好' } }
        });
        // This used to accept `{ namespace, keys }` and append them as query
        // params. Neither serving surface ever read them (the dispatcher takes
        // parts[1]/query.locale, service-i18n takes params.locale), so the
        // filter was inert and the caller got the full bundle either way. The
        // predecessor of this test asserted the query string was BUILT, which
        // pinned the phantom in place rather than the behaviour.
        await (client.i18n.getTranslations as (l: string, o?: unknown) => Promise<unknown>)(
            'zh-CN', { namespace: 'common', keys: ['a', 'b'] },
        );
        const url = String(fetchMock.mock.calls[0][0]);
        expect(url).toBe('http://localhost:3000/api/v1/i18n/translations/zh-CN');
        expect(url).not.toContain('?');
    });

    it('i18n.getFieldLabels puts both object and locale on the path (#3636)', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { object: 'customer', labels: { name: '名前' } }
        });
        const result = await client.i18n.getFieldLabels('customer', 'ja');
        expect(result.object).toBe('customer');
        // NOT `/labels/customer?locale=ja` — the mount is /labels/:object/:locale.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/i18n/labels/customer/ja',
        );
    });
});

describe('QueryBuilder enhancements', () => {
    it('should add expand for nested relation loading', () => {
        const q = createQuery('order')
            .select('id', 'total')
            .expand('customer', { fields: ['name', 'email'] } as any)
            .expand('items')
            .build();
        expect(q.expand).toBeDefined();
        expect((q.expand as any).customer).toEqual({ fields: ['name', 'email'] });
        expect((q.expand as any).items).toEqual({});
    });

    it('should add full-text search', () => {
        const q = createQuery('customer')
            .search('alice', { fields: ['name', 'email'], fuzzy: true })
            .build();
        expect((q as any).search).toEqual({
            query: 'alice',
            fields: ['name', 'email'],
            fuzzy: true
        });
    });

    it('cursor()/distinct() are gone with query.cursor/query.distinct (#4286)', () => {
        // Both methods minted keys no executor ever read — cursor re-served
        // page 1 forever; distinct only degraded the REST count. The spec
        // tombstones reject the keys; the builder no longer produces them.
        const q: any = createQuery('customer');
        expect(q.cursor).toBeUndefined();
        expect(q.distinct).toBeUndefined();
    });
});

describe('FilterBuilder enhancements', () => {
    it('should add between filter', () => {
        const f = createFilter<{ age: number }>()
            .between('age', 18, 65)
            .build();
        // between generates: ['and', [field, '>=', min], [field, '<=', max]]
        expect(f[0]).toBe('and');
        expect(f[1]).toEqual(['age', '>=', 18]);
        expect(f[2]).toEqual(['age', '<=', 65]);
    });

    // [#7536] These three used to build a `like` tuple by gluing wildcards onto
    // the caller's value (`['name', 'like', '%alice%']`), which was wrong in two
    // directions at once. While the wire folded `like` onto `$contains` — which
    // LIKE-ESCAPES its comparand — the glued `%` came back as a literal percent
    // sign, so `.contains('name','alice')` searched for the text `%alice%` and
    // matched only rows containing percent signs. And once `like` reaches the
    // driver as a real pattern, the glue becomes the OTHER bug: a `%` or `_`
    // inside the caller's own value would silently become a wildcard. Naming the
    // operator that means what the method says removes both.
    it('should add contains filter as the literal-text operator', () => {
        const f = createFilter<{ name: string }>()
            .contains('name', 'alice')
            .build();
        expect(f).toEqual(['name', 'contains', 'alice']);
    });

    it('should not let the caller\'s own wildcards leak into a contains filter', () => {
        // The regression this shape prevents: `50%` is TEXT here, not a pattern.
        const f = createFilter<{ name: string }>()
            .contains('name', '50%')
            .build();
        expect(f).toEqual(['name', 'contains', '50%']);
    });

    it('should add startsWith filter', () => {
        const f = createFilter<{ name: string }>()
            .startsWith('name', 'A')
            .build();
        expect(f).toEqual(['name', 'starts_with', 'A']);
    });

    it('should add endsWith filter', () => {
        const f = createFilter<{ email: string }>()
            .endsWith('email', '.com')
            .build();
        expect(f).toEqual(['email', 'ends_with', '.com']);
    });

    it('should pass a like() pattern through UNCHANGED — the wildcards are the caller\'s', () => {
        // The one method that always meant "pattern", and the one the wire
        // lowering broke: `%Industries` matched nothing before #7536.
        const f = createFilter<{ name: string }>()
            .like('name', '%Industries')
            .build();
        expect(f).toEqual(['name', 'like', '%Industries']);
    });

    it('should add ilike filter for a case-insensitive pattern', () => {
        const f = createFilter<{ name: string }>()
            .ilike('name', '%industries')
            .build();
        expect(f).toEqual(['name', 'ilike', '%industries']);
    });

    it('should add exists filter', () => {
        const f = createFilter<{ phone: string }>()
            .exists('phone')
            .build();
        expect(f).toEqual(['phone', 'is_not_null', null]);
    });
});

// ==========================================
// Automation Client Tests
// ==========================================

describe('ObjectStackClient.automation', () => {
    // [#19543, door ④] `automation.list` is retired with `GET /api/v1/automation`;
    // the flow list is `meta.getItems('flow')` (`GET /api/v1/meta/flow`).
    it('declares no `list` — the retired flow-list door has no SDK method', () => {
        const { client, fetchMock } = createMockClient({ success: true, data: {} });
        expect('list' in client.automation).toBe(false);
        // @ts-expect-error `automation.list` was removed; calling it is a compile error.
        void client.automation.list;
        // Anti-vacuity: the namespace itself is live and its sibling reads survive.
        expect(typeof client.automation.get).toBe('function');
        expect(typeof client.automation.getRuntimeStatus).toBe('function');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('the replacement read — meta.getItems(\'flow\') — targets GET /api/v1/meta/flow', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { type: 'flow', items: [] } });
        await client.meta.getItems('flow');
        expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/meta/flow');
        expect(fetchMock.mock.calls[0][1]?.method ?? 'GET').toBe('GET');
    });

    it('should get a flow by name', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { name: 'my_flow', label: 'My Flow' },
        });

        const result = await client.automation.get('my_flow');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow',
            expect.any(Object),
        );
        expect(result.name).toBe('my_flow');
    });

    // [#12206, inherited item ③] These bodies used to be `{ label }`
    // fragments — 400 against a real server (`registerFlow` runs
    // `FlowSchema.parse`), passing only because `fetch` is mocked. They are
    // now REGISTRABLE, and each test pins that with a real parse of the exact
    // wire body the SDK sends, so the fixture cannot silently rot again.
    // [#38174, Q-g C] The create door `POST /api/v1/automation` is retired: a
    // flow is created with `meta.saveItem('flow', name, def, { packageId })`.
    it('has no automation.create (the retired create door)', () => {
        const { client } = createMockClient({ success: true, data: {} });
        expect((client.automation as Record<string, unknown>).create).toBeUndefined();
    });

    it('should update a flow (registrable body)', async () => {
        const definition = {
            name: 'my_flow',
            label: 'Updated',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        };
        // `update` sends `{ definition }`; the engine parses the definition.
        expect(() => FlowSchema.parse(definition)).not.toThrow();

        const { client, fetchMock } = createMockClient({
            success: true,
            data: FlowSchema.parse(definition),
        });

        const result = await client.automation.update('my_flow', definition);
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow',
            expect.objectContaining({ method: 'PUT' }),
        );
        expect(result.name).toBe('my_flow');
        expect(result.label).toBe('Updated');
    });

    it('should delete a flow', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { name: 'old_flow', deleted: true },
        });

        const result = await client.automation.delete('old_flow');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/old_flow',
            expect.objectContaining({ method: 'DELETE' }),
        );
        expect(result.deleted).toBe(true);
    });

    it('should toggle a flow', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { name: 'my_flow', enabled: false },
        });

        const result = await client.automation.toggle('my_flow', false);
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/toggle',
            expect.objectContaining({ method: 'POST' }),
        );
        expect(result.enabled).toBe(false);
    });

    it('should list runs for a flow', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { runs: [{ id: 'run_1' }], hasMore: false },
        });

        const result = await client.automation.runs.list('my_flow');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/runs',
            expect.any(Object),
        );
        expect(result.runs).toHaveLength(1);
    });

    it('should list runs with a window', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { runs: [], hasMore: false },
        });

        // `limit` is the whole query surface of this door now. It used to be
        // pinned here alongside `cursor=abc`; that half moved to the absence
        // pin below when #19543 retired the key.
        await client.automation.runs.list('my_flow', { limit: 5 });
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/runs?limit=5',
            expect.any(Object),
        );
    });

    it('[#19543] never puts a `cursor` on the query string — on ANY of the three run-list surfaces', async () => {
        // This test used to assert the OPPOSITE — it pinned the URL
        // `…/runs?limit=5&cursor=abc`, i.e. that the SDK produced the key. That
        // is what made the parameter harmful rather than inert: `cursor` was
        // accepted at the boundary and read by nothing, so a caller paginating
        // by the published contract re-read the first window forever with no
        // error. #19543 retires it, and the assertion inverts on the same input.
        //
        // The type surface is the enforced channel — `list({ cursor })` is a
        // TS2353 excess-property error, which a runtime assertion cannot reach.
        // This pins the RUNTIME half, which tsc cannot: an untyped caller
        // (plain JS, a `Record` spread, a hand-built options object) must not
        // smuggle the parameter through. The same shape commit 90bbf2510 left behind one
        // door over.
        //
        // All THREE surfaces are swept, because all three appended it and a
        // caller reaching the door through any of them was equally misled.
        const smuggled = { limit: 5, cursor: 'abc' };

        const a = createMockClient({ success: true, data: { runs: [], hasMore: false } });
        await a.client.automation.runs.list('my_flow', smuggled as unknown as { limit?: number });

        const b = createMockClient({ success: true, data: { runs: [], hasMore: false } });
        await b.client.automation.listRuns('my_flow', smuggled as unknown as { limit?: number });

        const c = createMockClient({ success: true, data: { runs: [], hasMore: false } });
        await c.client.environment('proj-alpha').automation.listRuns(
            'my_flow', smuggled as unknown as { limit?: number },
        );

        for (const [label, m] of [['runs.list', a], ['listRuns', b], ['environment().listRuns', c]] as const) {
            const url = m.fetchMock.mock.calls[0][0] as string;
            // The over-block guard: the window the caller DID ask for still
            // arrives, so this pins a retirement and not a dead door.
            expect(url, `${label} dropped the limit it was given`).toContain('limit=5');
            expect(url, `${label} still appends a retired cursor`).not.toContain('cursor');
            expect(url, `${label} leaked the cursor value`).not.toContain('abc');
        }
    });

    it('should get a single run', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { id: 'run_1', status: 'completed' },
        });

        const result = await client.automation.runs.get('my_flow', 'run_1');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/runs/run_1',
            expect.any(Object),
        );
        expect(result.id).toBe('run_1');
    });

    it('should still support legacy trigger', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { result: 'ok' } });

        await client.automation.trigger('my_flow', { key: 'val' });
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/trigger/my_flow',
            expect.objectContaining({ method: 'POST' }),
        );
    });

    // ── screen-flow runtime (ADR-0019 durable pause, #3528) ──────────────

    it('should resume a paused run with the collected screen input', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { success: true, output: {}, durationMs: 12 },
        });

        const result = await client.automation.resume('my_flow', 'run_1', {
            inputs: { new_assignee: 'ada@example.com' },
        });
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/runs/run_1/resume',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ inputs: { new_assignee: 'ada@example.com' } }),
            }),
        );
        expect(result.success).toBe(true);
    });

    it('should send the screen the inputs answer, and only when the caller names it', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { success: true } });
        const answer = { inputs: { note: 'ok' }, screenNodeId: 'ask', screenVisitId: 'v1' };
        const bodyOf = (call: number) => JSON.parse(String((fetchMock.mock.calls[call] as any[])[1].body));

        await client.automation.resume('my_flow', 'run_1', answer);
        await client.environment('proj-123').automation.resume('my_flow', 'run_1', answer);
        await client.automation.resume('my_flow', 'run_1', { inputs: { note: 'ok' } });
        expect([0, 1, 2].map(bodyOf)).toEqual([answer, answer, { inputs: { note: 'ok' } }]);
    });

    it('should resume with an approval branch label and node output', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { success: true } });

        await client.automation.resume('my_flow', 'run_1', {
            output: { comment: 'looks good' },
            branchLabel: 'approve',
        });
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/runs/run_1/resume',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ output: { comment: 'looks good' }, branchLabel: 'approve' }),
            }),
        );
    });

    it('should post an empty signal when resuming with no input', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { success: true } });

        await client.automation.resume('my flow', 'run 1');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my%20flow/runs/run%201/resume',
            expect.objectContaining({ method: 'POST', body: '{}' }),
        );
    });

    it('should return the next screen when a multi-step wizard pauses again', async () => {
        const { client } = createMockClient({
            success: true,
            data: {
                success: true,
                status: 'paused',
                runId: 'run_1',
                screen: { nodeId: 'step2', title: 'Opportunity', fields: [] },
            },
        });

        const result = await client.automation.resume('my_flow', 'run_1', { inputs: { account_id: 'a1' } });
        expect(result.status).toBe('paused');
        // [#8140] `resume` now declares `AutomationResult`, on which `screen`
        // is optional — a run that COMPLETED carries none. Asserting its
        // presence before reading through it is the consumer-side half of that
        // narrowing, and is exactly the migration an external caller makes.
        expect(result.screen).toBeDefined();
        expect(result.screen?.nodeId).toBe('step2');
    });

    // [#8684] BREAKING: a run that resumed and then FAILED used to resolve with
    // `{ success: false, error }` under HTTP 200 — the double envelope #3962
    // ruled out for `/actions` — so a caller that did not open the inner
    // envelope read a failed run as a successful one. The route now answers 400
    // `FLOW_FAILED`, and this SDK's `fetch` layer throws on every non-2xx before
    // any unwrapping, so the call REJECTS. That is the whole SDK-side change:
    // no new code, a changed contract, and this is the pin for it.
    //
    // Asserting the classification (`code` + `httpStatus`) and the author's
    // message location, not merely that it throws: an SDK that rejected with a
    // bare `Error` would satisfy `.rejects.toThrow()` while losing everything a
    // caller branches on.
    it('should reject with FLOW_FAILED when a resumed run fails', async () => {
        const { client } = createMockClient({
            success: false,
            error: {
                code: 'FLOW_FAILED',
                message: "Node 'create_opportunity' failed: Amount must be greater than zero",
                httpStatus: 400,
                details: {
                    errorMessage: 'We could not create the opportunity — check the amount and try again.',
                    summary: { nodes: [{ nodeId: 'create_opportunity', status: 'failure' }] },
                },
            },
        }, 400);

        const err: any = await client.automation
            .resume('my_flow', 'run_1', { inputs: { amount: 0 } })
            .then(() => { throw new Error('expected the failed resume to reject'); }, (e) => e);

        expect(err.code).toBe('FLOW_FAILED');
        expect(err.httpStatus).toBe(400);
        expect(err.message).toMatch(/Node 'create_opportunity' failed/);
        // The flow author's own text keeps its one documented location — the
        // ADR-0112 envelope has no `data`, and the console reads it from here.
        expect(err.details?.errorMessage)
            .toBe('We could not create the opportunity — check the amount and try again.');
        expect(err.details?.summary?.nodes?.[0]?.status).toBe('failure');
    });

    // [#8684] The stale-suspension half: nothing ran, the pause is gone for
    // good, so it rejects as a 404 rather than as a business rejection.
    //
    // [#21724] The body is the one the door really sends: `RUN_NOT_FOUND`, the
    // engine's code. It used to read `NOT_FOUND`, a spelling no door answers,
    // and assert only that the code was not `FLOW_FAILED`. The real door is
    // driven end to end in `automation-resume-refusal-codes.test.ts`.
    it('should reject with 404 RUN_NOT_FOUND when the suspension is stale', async () => {
        const { client } = createMockClient({
            success: false,
            error: {
                code: 'RUN_NOT_FOUND',
                message: "Suspended node 'collect' no longer exists in flow 'my_flow'",
                httpStatus: 404,
            },
        }, 404);

        const err: any = await client.automation
            .resume('my_flow', 'run_1', { inputs: {} })
            .then(() => { throw new Error('expected the stale resume to reject'); }, (e) => e);

        expect(err.httpStatus).toBe(404);
        expect(err.code).toBe('RUN_NOT_FOUND');
        expect(err.message).toMatch(/no longer exists in flow/);
    });

    // [#9378] BREAKING, and the wide half of the same flip: DISPATCHING a flow.
    // `client.automation.trigger()` (legacy route) and `.execute()` used to
    // resolve with `{ success: false, error }` under HTTP 200 for a run that
    // ran and failed — every app dispatches flows through this door, so a
    // caller that never opened the inner envelope read every failed run as a
    // successful one. The route answers 400 `FLOW_FAILED` now and this SDK's
    // fetch layer throws on non-2xx before any unwrapping, so both surfaces
    // REJECT. No SDK code changed; the contract did, and these are its pins.
    //
    // Both spellings are pinned, not one: `trigger()` and `execute()` are two
    // URLs into one handler, and since #13079 both read `unwrapResponse()`;
    // a regression on either door's rejection path would still be invisible
    // from the other's test (the paths diverge before the shared reader).
    const failedRunBody = {
        success: false,
        error: {
            code: 'FLOW_FAILED',
            message: "Node 'create_opportunity' failed: Amount must be greater than zero",
            httpStatus: 400,
            details: {
                errorMessage: 'We could not create the opportunity — check the amount and try again.',
                summary: { nodes: [{ nodeId: 'create_opportunity', status: 'failure' }] },
            },
        },
    };

    it('should reject with FLOW_FAILED when a triggered flow runs and fails (legacy trigger)', async () => {
        const { client } = createMockClient(failedRunBody, 400);

        const err: any = await client.automation
            .trigger('my_flow', { amount: 0 })
            .then(() => { throw new Error('expected the failed trigger to reject'); }, (e) => e);

        // The classification, not merely that it threw: an SDK rejecting with a
        // bare `Error` would satisfy `.rejects.toThrow()` while losing
        // everything a caller branches on.
        expect(err.code).toBe('FLOW_FAILED');
        expect(err.httpStatus).toBe(400);
        expect(err.message).toMatch(/Node 'create_opportunity' failed/);
        // The flow author's own text keeps its one documented location — the
        // ADR-0112 envelope has no `data`, and the console reads it from here.
        expect(err.details?.errorMessage)
            .toBe('We could not create the opportunity — check the amount and try again.');
    });

    it('should reject with FLOW_FAILED when execute() dispatches a flow that fails', async () => {
        const { client } = createMockClient(failedRunBody, 400);

        const err: any = await client.automation
            .execute('my_flow', { params: { amount: 0 } })
            .then(() => { throw new Error('expected the failed execute to reject'); }, (e) => e);

        expect(err.code).toBe('FLOW_FAILED');
        expect(err.httpStatus).toBe(400);
        expect(err.details?.summary?.nodes?.[0]?.status).toBe('failure');
    });

    it('should reject with 404 when the triggered flow does not exist', async () => {
        const { client } = createMockClient({
            success: false,
            error: { code: 'RESOURCE_NOT_FOUND', message: "Flow 'no_such_flow' not found", httpStatus: 404 },
        }, 404);

        const err: any = await client.automation
            .execute('no_such_flow', {})
            .then(() => { throw new Error('expected the unknown flow to reject'); }, (e) => e);

        expect(err.httpStatus).toBe(404);
        expect(err.code).not.toBe('FLOW_FAILED');
        expect(err.message).toContain('no_such_flow');
    });

    // [#9415] The ruling's remaining two rows, mirrored on the SDK because the
    // SDK is where the distinction is consumed. Both are NEVER-DISPATCHED
    // refusals: nothing ran, nothing was written, and a caller that retries a
    // 422 is retrying an authoring defect. `err.code` is what a caller branches
    // on — a pin asserting only that the promise rejected would stay green if
    // both refusals collapsed onto one status, which is the whole thing the two
    // new union members exist to prevent.
    //
    // Both spellings are pinned again for the reason the FLOW_FAILED pins give:
    // `trigger()` reads `res.json()` while `execute()` reads `unwrapResponse()`,
    // so a regression in either unwrap path is invisible from the other's test.
    it('should reject with 409 FLOW_DISABLED when the flow is switched off (legacy trigger)', async () => {
        const { client } = createMockClient({
            success: false,
            error: { code: 'FLOW_DISABLED', message: "Flow 'welcome_flow' is disabled", httpStatus: 409 },
        }, 409);

        const err: any = await client.automation
            .trigger('welcome_flow', {})
            .then(() => { throw new Error('expected the disabled flow to reject'); }, (e) => e);

        expect(err.code).toBe('FLOW_DISABLED');
        expect(err.httpStatus).toBe(409);
        expect(err.message).toContain('is disabled');
        // Not a failed RUN: the operator's remedy is to enable the flow, and
        // FLOW_FAILED would send them to look at a run that never existed.
        expect(err.code).not.toBe('FLOW_FAILED');
    });

    it('should reject with 422 FLOW_NO_START_NODE when the definition cannot run', async () => {
        const { client } = createMockClient({
            success: false,
            error: { code: 'FLOW_NO_START_NODE', message: 'Flow has no start node', httpStatus: 422 },
        }, 422);

        const err: any = await client.automation
            .execute('startless_flow', {})
            .then(() => { throw new Error('expected the startless flow to reject'); }, (e) => e);

        expect(err.code).toBe('FLOW_NO_START_NODE');
        expect(err.httpStatus).toBe(422);
        expect(err.message).toContain('no start node');
        expect(err.code).not.toBe('FLOW_FAILED');
    });

    it('should keep the two never-dispatched refusals distinguishable from each other', async () => {
        // One member per condition is the point of the #9415 widening; a caller
        // deciding "retry after enabling" vs "fix the definition" reads exactly
        // this difference.
        const disabled: any = await createMockClient({
            success: false,
            error: { code: 'FLOW_DISABLED', message: 'x', httpStatus: 409 },
        }, 409).client.automation.execute('f', {}).then(() => null, (e) => e);
        const startless: any = await createMockClient({
            success: false,
            error: { code: 'FLOW_NO_START_NODE', message: 'x', httpStatus: 422 },
        }, 422).client.automation.execute('f', {}).then(() => null, (e) => e);

        expect(disabled.code).not.toBe(startless.code);
        expect(disabled.httpStatus).not.toBe(startless.httpStatus);
    });

    it('should still resolve when a triggered flow succeeds', async () => {
        // The other half of the contract: a successful dispatch is untouched,
        // including the paused screen-flow shape the runner drives.
        const { client } = createMockClient({
            success: true,
            data: { success: true, status: 'paused', runId: 'run_1', screen: { nodeId: 'collect', fields: [] } },
        }, 200);

        const result: any = await client.automation.execute('my_flow', {});
        expect(result.status).toBe('paused');
        expect(result.runId).toBe('run_1');
    });

    it('should fetch the screen a paused run awaits', async () => {
        const { client, fetchMock } = createMockClient({
            success: true,
            data: { runId: 'run_1', screen: { nodeId: 'collect', fields: [] } },
        });

        const result = await client.automation.getScreen('my_flow', 'run_1');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/automation/my_flow/runs/run_1/screen',
            expect.any(Object),
        );
        expect(result.screen.nodeId).toBe('collect');
    });

    // ==========================================
    // capabilities getter
    // ==========================================

    it('should return undefined capabilities before connect', () => {
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000' });
        expect(client.capabilities).toBeUndefined();
    });

    it('should expose capabilities after connect', async () => {
        const caps = {
            comments: true,
            automation: false,
            cron: false,
            search: true,
            export: false,
            chunkedUpload: false,
        };
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                version: 'v1',
                apiName: 'ObjectStack API',
                capabilities: caps,
            }),
        });

        const client = new ObjectStackClient({
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock,
        });

        await client.connect();
        expect(client.capabilities).toBeDefined();
        expect(client.capabilities!.comments).toBe(true);
        expect(client.capabilities!.automation).toBe(false);
        expect(client.capabilities!.search).toBe(true);
    });

    it('should expose the transactionalBatch capability (hierarchical → flat) for declarative negotiation (#3298)', async () => {
        // A real backend serves the hierarchical shape `{ key: { enabled } }`.
        // The client normalizes it to a flat boolean so callers can decide at
        // connect time whether to send an atomic batch or fall back to
        // non-atomic simulation — instead of runtime-probing POST /batch.
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                version: 'v1',
                apiName: 'ObjectStack API',
                capabilities: {
                    comments: { enabled: false },
                    transactionalBatch: { enabled: true },
                },
            }),
        });

        const client = new ObjectStackClient({
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock,
        });

        await client.connect();
        expect(client.capabilities!.transactionalBatch).toBe(true);
    });
});

// ==========================================
// QueryOptionsV2 (Canonical Query Syntax) Tests
// ==========================================

/**
 * `data.find()` transport parameters — ONE expectation table, BOTH copies.
 *
 * `find` is implemented twice: `ObjectStackClient.data.find` and
 * `ScopedEnvironmentClient.data.find`. They are two faces of ONE wire contract
 * (the scoped one differs only in the URL prefix) and were byte-identical
 * copies of the same normalization — including the same defect. Every row
 * below is therefore driven through BOTH and compared against the SAME
 * expected query string, so a future edit that lands on only one of them goes
 * red here instead of shipping a fork.
 *
 * The expectations are EXACT full query strings, not `toContain` substrings:
 * the defect this suite was written for (#6322) was a param that never
 * appeared at all, and a substring assertion on the params that DID appear
 * stays green through exactly that.
 *
 * Seeded from the measurements in #6322.
 */
describe('data.find() — canonical/legacy transport parameters (both copies)', () => {
    /** The query string a call put on the wire (`''` when it sent none). */
    function queryOf(url: string): string {
        const q = url.indexOf('?');
        return q === -1 ? '' : url.slice(q + 1);
    }

    /** Drive the SAME options through both `find` implementations. */
    async function driveBoth(options: QueryOptions | QueryOptionsV2): Promise<{ direct: string; scoped: string }> {
        const body = { success: true, data: { object: 'task', records: [], total: 0 } };

        const a = createMockClient(body);
        await a.client.data.find('task', options);
        const direct = queryOf(a.fetchMock.mock.calls[0][0] as string);

        const b = createMockClient(body);
        await b.client.environment('env-1').data.find('task', options);
        const scoped = queryOf(b.fetchMock.mock.calls[0][0] as string);

        return { direct, scoped };
    }

    interface TransportRow {
        options: QueryOptions | QueryOptionsV2;
        /** The exact query string both copies must emit. */
        wire: string;
    }

    /**
     * A key declared on `QueryOptionsV2` and on NO legacy `QueryOptions`
     * spelling — recomputed here from the two exported interfaces rather than
     * restated, so it tracks them.
     */
    type CanonicalOnlyKey = Exclude<keyof QueryOptionsV2, keyof QueryOptions>;

    /**
     * ONE ROW PER CANONICAL-ONLY KEY, DRIVEN ALONE. This is the shape of the
     * #6322 defect: `find('task', { limit: 20 })` — a canonical key as the
     * ONLY key — was not recognised as canonical vocabulary, fell to the
     * legacy branch, which reads no `limit`, and reached the server with an
     * EMPTY query string. HTTP 200, server default page size, no warning.
     * Its pagination twin `{ offset: 5 }` worked, because `offset` happened to
     * be in the hand-written sniff list and `limit` did not.
     *
     * `Record<CanonicalOnlyKey, …>` is the anti-rot device: a new key added to
     * `QueryOptionsV2` makes this object a COMPILE error until someone states
     * what that key puts on the wire — which is the question the old
     * hand-maintained sniff list let two keys (`limit`, `expand`) slip past.
     */
    const SINGLE_CANONICAL_KEY: Record<CanonicalOnlyKey, TransportRow> = {
        where: { options: { where: { contact_id: 'c1' } }, wire: 'contact_id=c1' },
        fields: { options: { fields: ['id', 'amount'] }, wire: 'select=id%2Camount' },
        orderBy: { options: { orderBy: ['-created_at'] }, wire: 'sort=-created_at' },
        limit: { options: { limit: 20 }, wire: 'top=20' },
        offset: { options: { offset: 5 }, wire: 'skip=5' },
        expand: { options: { expand: ['contact'] }, wire: 'expand=contact' },
    };

    /** The five paired keys, canonical spelling. */
    const CANONICAL_FULL: QueryOptionsV2 = {
        where: { contact_id: 'c1' },
        fields: ['id', 'amount'],
        orderBy: ['-created_at'],
        limit: 20,
        offset: 5,
    };

    /** The same query, legacy spelling. Must reach the wire byte-identically. */
    const LEGACY_FULL: QueryOptions = {
        filter: { contact_id: 'c1' },
        select: ['id', 'amount'],
        sort: ['-created_at'],
        top: 20,
        skip: 5,
    };

    const ROWS: Record<string, TransportRow> = {
        'canonical: where + fields + orderBy + limit + offset': {
            options: CANONICAL_FULL,
            wire: 'top=20&skip=5&sort=-created_at&select=id%2Camount&contact_id=c1',
        },
        'legacy: filter + select + sort + top + skip': {
            options: LEGACY_FULL,
            wire: 'top=20&skip=5&sort=-created_at&select=id%2Camount&contact_id=c1',
        },
        ...Object.fromEntries(
            Object.entries(SINGLE_CANONICAL_KEY).map(([key, row]) => [`canonical single key: { ${key} }`, row]),
        ),
        // The legacy twins of the two pagination keys — pinned alongside so a
        // change that fixes one vocabulary by breaking the other goes red.
        'legacy single key: { top }': { options: { top: 20 }, wire: 'top=20' },
        'legacy single key: { skip }': { options: { skip: 5 }, wire: 'skip=5' },

        // ── #6485: ZERO IS A VALUE, NOT AN ABSENCE ──────────────────────────
        //
        // The two pagination params were emitted on TRUTHINESS
        // (`if (normalizedOptions.top)`) while the canonical branch ten lines
        // above already normalized them on PRESENCE (`if (v2.limit != null)`).
        // So `0` survived the normalizer and was then discarded by the
        // emitter, in both copies.
        //
        // `limit: 0` is the half that changes the answer, and the direction is
        // measured, not assumed. Through the REST list route
        // (`ObjectStackProtocolImplementation.findData`) `top=0` is neither
        // rejected nor ignored: it folds to `limit: 0` and reaches the engine,
        // and `SqlDriver.find` — the driver behind the default file-backed
        // SQLite datasource — applies pagination on presence
        // (`if (query.limit !== undefined) b.limit(query.limit)`), so the
        // statement carries `LIMIT 0` and answers with zero rows. Dropping the
        // param instead did NOT mean "the server's default page": this route
        // has no default page size, so an absent `top` returns the ENTIRE
        // match set. `find('task', { limit: 0 })` therefore answered with every
        // record when it asked for none — HTTP 200, no warning.
        //
        // `offset: 0` / `skip: 0` are the consistency half: `skip=0` is already
        // the server's default, so sending it or omitting it means the same
        // thing. They are pinned here because the emitter must not have two
        // rules for one pair, not because the wire meaning changed.
        'canonical zero: { limit: 0 }': { options: { limit: 0 }, wire: 'top=0' },
        'canonical zero: { offset: 0 }': { options: { offset: 0 }, wire: 'skip=0' },
        'legacy zero: { top: 0 }': { options: { top: 0 }, wire: 'top=0' },
        'legacy zero: { skip: 0 }': { options: { skip: 0 }, wire: 'skip=0' },
        'canonical zero pair: { limit: 0, offset: 0 }': {
            options: { limit: 0, offset: 0 },
            wire: 'top=0&skip=0',
        },
        'canonical: where + limit': {
            options: { where: { contact_id: 'c1' }, limit: 20 },
            wire: 'top=20&contact_id=c1',
        },
        'canonical: where + expand': {
            options: { where: { contact_id: 'c1' }, expand: ['contact'] },
            wire: 'contact_id=c1&expand=contact',
        },
        // `expand` reaches the wire as `expand=<comma-separated relation
        // names>` — the one spelling `HttpFindQueryParamsSchema` declares for
        // the GET list route and the protocol normalizer splits on commas.
        'canonical: expand as a name array': {
            options: { expand: ['contact', 'owner'] },
            wire: 'expand=contact%2Cowner',
        },
        // The `Record` form contributes its KEYS — the same relation names the
        // server derives from the comma list.
        'canonical: expand as a relation map': {
            options: { expand: { contact: {}, owner: {} } },
            wire: 'expand=contact%2Cowner',
        },
        'no options at all': { options: {}, wire: '' },
    };

    for (const [name, row] of Object.entries(ROWS)) {
        it(`${name} → \`${row.wire}\` on both copies`, async () => {
            const { direct, scoped } = await driveBoth(row.options);
            expect(direct).toBe(row.wire);
            expect(scoped).toBe(row.wire);
        });
    }

    it('canonical and legacy spellings of one query are byte-identical on the wire', async () => {
        const canonical = await driveBoth(CANONICAL_FULL);
        const legacy = await driveBoth(LEGACY_FULL);
        expect(canonical.direct).toBe(legacy.direct);
        expect(canonical.scoped).toBe(legacy.scoped);
    });

    /**
     * [#6485] `{ limit: 0 }` and `{}` are DIFFERENT REQUESTS, and the wire has
     * to be able to tell them apart.
     *
     * The table rows above pin each spelling's exact query string. This asserts
     * the property those rows exist for: the two bags must not collapse onto
     * one wire. Stated as an inequality rather than as two more literals
     * because the defect was precisely a collapse — `top` absent in both cases,
     * so the caller who asked for no records and the caller who asked for
     * everything sent byte-identical requests and got byte-identical answers.
     *
     * Both copies, one property: a fix landing on only one of them leaves the
     * other's pair equal and this goes red.
     */
    it('`{ limit: 0 }` is distinguishable from `{}` on the wire, on both copies', async () => {
        const zero = await driveBoth({ limit: 0 });
        const absent = await driveBoth({});

        expect(zero.direct).not.toBe(absent.direct);
        expect(zero.scoped).not.toBe(absent.scoped);
    });

    /**
     * A nested per-relation query inside `expand` has no spelling on a GET, so
     * it is REFUSED rather than trimmed away — trimming would send a wider
     * read than the caller asked for and say nothing.
     *
     * This is a client-side pre-flight guard, not an HTTP rejection, so there
     * is no ADR-0112 `code`/`status` envelope to assert. The two independent
     * bits asserted instead: the message names the offending relation AND the
     * nested keys it could not carry, and NO request was issued — so a
     * "refusal" that fired after the read had already gone out, or one that
     * resolved instead of throwing, both go red.
     */
    it('refuses a nested per-relation expand on both copies, before any request', async () => {
        const nested: QueryOptionsV2 = { expand: { contact: { fields: ['name'] } } };

        const a = createMockClient({ success: true, data: { object: 'task', records: [] } });
        await expect(a.client.data.find('task', nested)).rejects.toThrow(
            /expand\['contact'\] carries a nested query \(fields\)/,
        );
        expect(a.fetchMock).not.toHaveBeenCalled();

        const b = createMockClient({ success: true, data: { object: 'task', records: [] } });
        await expect(b.client.environment('env-1').data.find('task', nested)).rejects.toThrow(
            /expand\['contact'\] carries a nested query \(fields\)/,
        );
        expect(b.fetchMock).not.toHaveBeenCalled();
    });

    /**
     * A projection that names no field is refused before the request, on both
     * copies — never dropped.
     *
     * An empty array is truthy, so `{ select: [] }` used to reach the wire as
     * `?select=`, and the list door refused it with `400 VALIDATION_ERROR`
     * after the round trip. Dropping the parameter instead would be worse: an
     * absent projection reads every column, the widening the door refuses.
     * The client now answers what the door would have answered — the same
     * `code`, `httpStatus` and sentence (parity with the real door is pinned
     * in `client.hono.test.ts`) — and sends nothing.
     */
    const EMPTY_PROJECTIONS: Record<string, { options: QueryOptions | QueryOptionsV2; wire: string }> = {
        'legacy { select: [] }': { options: { select: [] }, wire: '' },
        'canonical { fields: [] }': { options: { fields: [] }, wire: '' },
        'legacy, every member blank': { options: { select: ['', ' '] }, wire: ', ' },
        'canonical, every member blank': { options: { fields: [' '] }, wire: ' ' },
    };

    for (const [name, row] of Object.entries(EMPTY_PROJECTIONS)) {
        it(`refuses an empty projection before any request on both copies: ${name}`, async () => {
            const expected = {
                code: 'VALIDATION_ERROR',
                httpStatus: 400,
                message: `Query parameter 'select' names no field; got ${JSON.stringify(row.wire)}. The query was not run: `
                    + 'an empty projection was read as no projection, which answers every column. Name at least one '
                    + 'field, or leave the parameter out to read every column.',
            };

            const a = createMockClient({ success: true, data: { object: 'task', records: [] } });
            await expect(a.client.data.find('task', row.options)).rejects.toMatchObject(expected);
            expect(a.fetchMock).not.toHaveBeenCalled();

            const b = createMockClient({ success: true, data: { object: 'task', records: [] } });
            await expect(b.client.environment('env-1').data.find('task', row.options)).rejects.toMatchObject(expected);
            expect(b.fetchMock).not.toHaveBeenCalled();
        });
    }

    it('still sends a projection that names at least one field, blank members and all, on both copies', async () => {
        const body = { success: true, data: { object: 'task', records: [], total: 0 } };
        for (const options of [{ select: ['a', 'b'] }, { fields: ['a', 'b'] }] as const) {
            const a = createMockClient(body);
            await a.client.data.find('task', options);
            expect(queryOf(a.fetchMock.mock.calls[0][0] as string)).toBe('select=a%2Cb');
            const b = createMockClient(body);
            await b.client.environment('env-1').data.find('task', options);
            expect(queryOf(b.fetchMock.mock.calls[0][0] as string)).toBe('select=a%2Cb');
        }
        // The door splits, trims and keeps the named members, so this one is
        // served — the client sends it exactly as before.
        const { direct, scoped } = await driveBoth({ select: ['a', ''] });
        expect(direct).toBe('select=a%2C');
        expect(scoped).toBe('select=a%2C');
    });
});

describe('QueryBuilder — offset() alias', () => {
    it('should set offset via .offset() method', () => {
        const q = createQuery('task')
            .limit(10)
            .offset(20)
            .build();
        expect(q.limit).toBe(10);
        expect(q.offset).toBe(20);
    });

    it('should set offset via deprecated .skip() method', () => {
        const q = createQuery('task')
            .limit(10)
            .skip(30)
            .build();
        expect(q.offset).toBe(30);
    });
});

// ----------------------------------------------------------------------
// ScopedEnvironmentClient — environment-scoped sub-client (Phase 2)
// ----------------------------------------------------------------------

describe('ScopedEnvironmentClient', () => {
    it('prefixes meta.getTypes with /environments/:id', async () => {
        const { client, fetchMock } = createMockClient({ types: ['object'] });
        const scoped = client.environment('proj-123');
        await scoped.meta.getTypes();
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/environments/proj-123/meta',
            expect.any(Object),
        );
    });

    it('prefixes data.find with /environments/:id', async () => {
        const { client, fetchMock } = createMockClient({ records: [] });
        const scoped = client.environment('proj-123');
        await scoped.data.find('task', { top: 5 });
        const url = (fetchMock.mock.calls[0] as any[])[0] as string;
        expect(url.startsWith('http://localhost:3000/api/v1/environments/proj-123/data/task')).toBe(true);
        expect(url).toContain('top=5');
    });

    it('prefixes data.get / data.create / data.update / data.delete', async () => {
        const { client, fetchMock } = createMockClient({ id: 't1' });
        const scoped = client.environment('proj-xyz');

        await scoped.data.get('task', 't1');
        expect(fetchMock).toHaveBeenLastCalledWith(
            'http://localhost:3000/api/v1/environments/proj-xyz/data/task/t1',
            expect.any(Object),
        );

        await scoped.data.create('task', { title: 'hi' });
        expect(fetchMock).toHaveBeenLastCalledWith(
            'http://localhost:3000/api/v1/environments/proj-xyz/data/task',
            expect.objectContaining({ method: 'POST' }),
        );

        await scoped.data.update('task', 't1', { title: 'ok' });
        expect(fetchMock).toHaveBeenLastCalledWith(
            'http://localhost:3000/api/v1/environments/proj-xyz/data/task/t1',
            expect.objectContaining({ method: 'PATCH' }),
        );

        await scoped.data.delete('task', 't1');
        expect(fetchMock).toHaveBeenLastCalledWith(
            'http://localhost:3000/api/v1/environments/proj-xyz/data/task/t1',
            expect.objectContaining({ method: 'DELETE' }),
        );
    });

    it('url-encodes the environmentId', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        const scoped = client.environment('proj with space');
        await scoped.meta.getTypes();
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/environments/proj%20with%20space/meta',
            expect.any(Object),
        );
    });

    it('throws when environmentId is missing', () => {
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000' });
        // No `@ts-expect-error` here, and that is the finding of #5449 rather than
        // an omission. `project(environmentId: string)` accepts `''` — it is a
        // perfectly good `string` — so the directive that sat on this line
        // suppressed nothing and reported TS2578 ("unused") the first time a tsc
        // program read the file. Its own comment said what the test actually
        // proves: the empty id is rejected at RUNTIME, by the guard below.
        expect(() => client.environment('')).toThrow(/environmentId is required/);
    });

    it('exposes environmentId via getProjectId()', () => {
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000' });
        const scoped = client.environment('00000000-0000-0000-0000-000000000001');
        expect(scoped.getProjectId()).toBe('00000000-0000-0000-0000-000000000001');
    });

    // [#6714 face 3] The scoped prefix derives from the advertised
    // `routes.data` base (the `scoping` block carries posture only — no path
    // — so `routes.data` is the one derivable source). Case A = the pin tests
    // above: unconnected ⇒ byte-identical `/api/v1/environments/...`. B and C
    // below cover the derivation half.
    it('[#6714] scoped prefix follows the advertised base of routes.data (case C) — every namespace', async () => {
        const { client, fetchMock } = createMockClient({ ok: true, types: [] });
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/data', metadata: '/backend/api/v9/meta' },
        };
        const scoped = client.environment('proj-123');
        const base = 'http://localhost:3000/backend/api/v9/environments/proj-123';

        // All namespaces build off ONE scope() — drive one method from each so
        // a half-fix (some namespaces re-hardcoding the prefix) cannot stay
        // green.
        await scoped.meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(`${base}/meta`);
        await scoped.data.get('task', 't1');
        expect(String(fetchMock.mock.calls[1][0])).toBe(`${base}/data/task/t1`);
        await scoped.packages.list();
        expect(String(fetchMock.mock.calls[2][0])).toBe(`${base}/packages`);
        await scoped.automation.getFlow('flow-1');
        expect(String(fetchMock.mock.calls[3][0])).toBe(`${base}/automation/flow-1`);
        await scoped.data.batchTransaction([{ operation: 'create', object: 'task', data: {} } as any]);
        expect(String(fetchMock.mock.calls[4][0])).toBe(`${base}/batch`);
    });

    it('[#14879] a custom dataPrefix no longer makes the base underivable — `routes.metadata` is the second equation (case B1)', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        // WAS pinned the other way. Until commit cf74a1128 this case asserted the
        // convention `/api/v1/...`, because the only suffix `_apiBase()` knew
        // how to strip was the literal `/data`, so a custom `crud.dataPrefix`
        // made the base undetectable and the client fell back.
        //
        // That fallback was never RIGHT on this deployment — it is a 404; it
        // was merely honest, which is why it was pinned rather than fixed.
        // `_dataPrefix()` now recovers the split without guessing:
        // `routes.metadata` is `{realBase}{metadata.prefix}` over the SAME
        // base, so the two advertised routes share exactly `realBase` plus
        // whatever their prefixes share, and cutting that common run back to
        // its last `/` lands on the boundary. Here that yields `/records`, the
        // base `/backend/api/v9`, and the path the server actually mounts.
        //
        // Contract-first is unchanged: this reads a second ADVERTISED value,
        // it does not loosen the parse of the first.
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/records', metadata: '/backend/api/v9/meta' },
        };
        await client.environment('proj-123').meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/backend/api/v9/environments/proj-123/meta',
        );
    });

    it('[#14879] a custom dataPrefix with no second equation still declines to the convention (case B2)', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        // The decline leg the case above used to carry, kept alive on the
        // shape that is genuinely still underivable: `routes.data` does not end
        // with the conventional `/data` AND there is no `routes.metadata` to
        // supply the missing equation, so `{realBase}{dataPrefix}` stays one
        // string with two unknowns. The client must NOT guess a split — it
        // falls back to the convention, byte-identical to the behavior before
        // commit cf74a1128.
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/records' },
        };
        await client.environment('proj-123').meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/environments/proj-123/meta',
        );
    });

    it('[#14879] two advertised routes sharing no base decline rather than mistake the whole path for a prefix (case B3)', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        // `routes.metadata` present but NOT substituted from this deployment's
        // base (its endpoints are off, so it still carries the conventional
        // literal). The two routes then share nothing but the leading `/`,
        // which is not a shared `realBase` — deriving from it would hand back
        // the whole of `routes.data` as the prefix. Decline instead.
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/records', metadata: '/api/v1/meta' },
        };
        await client.environment('proj-123').meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/environments/proj-123/meta',
        );
    });

    it('[#6714] a scoped discovery response strips its OWN /environments/{id} segment before re-scoping', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        // Discovery answered from the environment-scoped mount: routes.data is
        // `{base}/environments/{served-id}/data` and scoping says so. The
        // derived base must be the UNSCOPED one, so a scoped client for a
        // DIFFERENT environment does not stack two scope segments.
        (client as any)['discoveryInfo'] = {
            routes: {
                data: '/backend/api/v9/environments/env-served/data',
                metadata: '/backend/api/v9/environments/env-served/meta',
            },
            scoping: { enabled: true, resolution: 'auto', scoped: true, environmentId: 'env-served' },
        };
        await client.environment('proj-other').meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/backend/api/v9/environments/proj-other/meta',
        );
    });

    it('[#6714] a scoped response whose environmentId the host never resolved still strips ONE scope segment', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        // `rest-server.ts` advertises `scoping.environmentId` as
        // `req.params?.environmentId` — a host that did not populate the route
        // param answers `scoped: true` with NO id, and `routes.data` keeps the
        // literal `:environmentId`. Stripping on the strength of `scoped` alone
        // is sound (a scoped base ends with that segment by construction) and
        // is what keeps `scope()` from stacking two scope segments.
        (client as any)['discoveryInfo'] = {
            routes: {
                data: '/backend/api/v9/environments/:environmentId/data',
                metadata: '/backend/api/v9/environments/:environmentId/meta',
            },
            scoping: { enabled: true, resolution: 'auto', scoped: true },
        };
        await client.environment('proj-other').meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/backend/api/v9/environments/proj-other/meta',
        );
    });

    it('[#6714] scoped:true with no recognisable scope segment DECLINES — convention, never a doubled prefix', async () => {
        const { client, fetchMock } = createMockClient({ types: [] });
        // A base the derivation does not understand: `scoped` claims the
        // response came off the scoped mount, but `routes.data` carries no
        // `/environments/{seg}` to remove. Returning it unchanged would build
        // `…/tenants/t1/environments/proj-other/meta` — a URL neither mount
        // serves, i.e. strictly worse than the hardcode. Decline instead.
        (client as any)['discoveryInfo'] = {
            routes: { data: '/backend/api/v9/tenants/t1/data' },
            scoping: { enabled: true, resolution: 'auto', scoped: true },
        };
        await client.environment('proj-other').meta.getTypes();
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/environments/proj-other/meta',
        );
    });

    it('prefixes the screen-flow automation.resume / getScreen calls', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: { success: true } });
        const scoped = client.environment('proj-123');

        await scoped.automation.resume('my_flow', 'run_1', { inputs: { note: 'ok' } });
        expect(fetchMock).toHaveBeenLastCalledWith(
            'http://localhost:3000/api/v1/environments/proj-123/automation/my_flow/runs/run_1/resume',
            expect.objectContaining({ method: 'POST', body: JSON.stringify({ inputs: { note: 'ok' } }) }),
        );

        await scoped.automation.getScreen('my_flow', 'run_1');
        expect(fetchMock).toHaveBeenLastCalledWith(
            'http://localhost:3000/api/v1/environments/proj-123/automation/my_flow/runs/run_1/screen',
            expect.any(Object),
        );
    });
});

// ==========================================
// Locale propagation (issue #1319)
// ==========================================

describe('ObjectStackClient locale → Accept-Language', () => {
    /** Pull the headers object from the most recent fetch call. */
    function lastHeaders(fetchMock: ReturnType<typeof vi.fn>): Record<string, string> {
        const call = fetchMock.mock.calls.at(-1);
        return (call?.[1]?.headers ?? {}) as Record<string, string>;
    }

    it('sends no Accept-Language when no locale is configured', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: {} });
        await client.meta.getItem('object', 'customer');
        expect(lastHeaders(fetchMock)['Accept-Language']).toBeUndefined();
    });

    it('sends the configured locale as Accept-Language', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: {} }), headers: new Headers(),
        });
        const client = new ObjectStackClient({
            baseUrl: 'http://localhost:3000',
            fetch: fetchMock,
            locale: 'zh-CN',
        });
        await client.meta.getItem('object', 'customer');
        expect(lastHeaders(fetchMock)['Accept-Language']).toBe('zh-CN');
    });

    it('setLocale() updates the header on subsequent requests', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: {} });
        await client.meta.getItem('object', 'customer');
        expect(lastHeaders(fetchMock)['Accept-Language']).toBeUndefined();

        client.setLocale('zh-CN');
        await client.meta.getItem('object', 'customer');
        expect(lastHeaders(fetchMock)['Accept-Language']).toBe('zh-CN');
        expect(client.getLocale()).toBe('zh-CN');

        client.setLocale(undefined);
        await client.meta.getItem('object', 'customer');
        expect(lastHeaders(fetchMock)['Accept-Language']).toBeUndefined();
    });
});

describe('Import-job namespace', () => {
    it('createImportJob POSTs the payload to /data/:object/import/jobs', async () => {
        const { client, fetchMock } = createMockClient({ jobId: 'imp_x', object: 'task', status: 'pending', total: 3, createdAt: '2026-07-01T00:00:00Z' });
        const res = await client.data.createImportJob('task', { format: 'json', rows: [{ id: 'a' }] } as any);
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/data/task/import/jobs');
        expect(init.method).toBe('POST');
        expect(res).toMatchObject({ jobId: 'imp_x', status: 'pending', total: 3 });
    });

    it('getImportJobProgress GETs /data/import/jobs/:jobId', async () => {
        const { client, fetchMock } = createMockClient({ jobId: 'imp_x', object: 'task', status: 'running', percentComplete: 40 });
        const res = await client.data.getImportJobProgress('imp_x');
        expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/data/import/jobs/imp_x');
        expect(res.percentComplete).toBe(40);
    });

    it('getImportJobResults GETs the /results sub-route', async () => {
        const { client, fetchMock } = createMockClient({ jobId: 'imp_x', status: 'succeeded', results: [{ row: 1, ok: true, action: 'created' }], resultsTruncated: false });
        const res = await client.data.getImportJobResults('imp_x');
        expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3000/api/v1/data/import/jobs/imp_x/results');
        expect(res.results).toHaveLength(1);
        expect(res.resultsTruncated).toBe(false);
    });

    it('listImportJobs builds the query string and unwraps the jobs array', async () => {
        const { client, fetchMock } = createMockClient({ jobs: [{ jobId: 'imp_x', object: 'task', status: 'succeeded' }] });
        const jobs = await client.data.listImportJobs({ object: 'task', status: 'succeeded', limit: 10, offset: 5 });
        const url = fetchMock.mock.calls[0][0] as string;
        expect(url.startsWith('http://localhost:3000/api/v1/data/import/jobs?')).toBe(true);
        expect(url).toContain('object=task');
        expect(url).toContain('status=succeeded');
        expect(url).toContain('limit=10');
        expect(url).toContain('offset=5');
        expect(jobs).toHaveLength(1);
        expect(jobs[0].jobId).toBe('imp_x');
    });

    it('cancelImportJob POSTs the /cancel sub-route', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        const res = await client.data.cancelImportJob('imp_x');
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/data/import/jobs/imp_x/cancel');
        expect(init.method).toBe('POST');
        expect(res.success).toBe(true);
    });

    it('undoImportJob POSTs the /undo sub-route', async () => {
        const { client, fetchMock } = createMockClient({ success: true, jobId: 'imp_x', object: 'task', deleted: 3, restored: 2, failed: 0 });
        const res = await client.data.undoImportJob('imp_x');
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('http://localhost:3000/api/v1/data/import/jobs/imp_x/undo');
        expect(init.method).toBe('POST');
        expect(res.success).toBe(true);
        expect(res.deleted).toBe(3);
        expect(res.restored).toBe(2);
    });
});

// ---------------------------------------------------------------------------
// HTTP error shaping — `.message` is shown to end users verbatim (console
// error toast), so it must carry only the server's human-readable message:
// no `[ObjectStack]` branding, no `CODE:` prefix. Codes stay programmatic.
// ---------------------------------------------------------------------------
describe('HTTP error shaping', () => {
    it('surfaces the server error message verbatim, with code/status attached programmatically', async () => {
        const businessMsg = '制作基地被「项目主计划批次」引用(3 条),删除被阻断,请先解除引用';
        const { client } = createMockClient({ error: businessMsg, code: 'SOME_CODE' }, 400);
        let caught: any;
        try {
            await client.data.delete('pm_base', 'rec_1');
        } catch (e) {
            caught = e;
        }
        expect(caught).toBeDefined();
        expect(caught.message).toBe(businessMsg);
        expect(caught.message).not.toMatch(/\[ObjectStack\]|SOME_CODE/);
        expect(caught.code).toBe('SOME_CODE');
        expect(caught.httpStatus).toBe(400);
    });

    it('falls back to statusText when the body has no message', async () => {
        const { client } = createMockClient({}, 500);
        let caught: any;
        try {
            await client.data.delete('pm_base', 'rec_1');
        } catch (e) {
            caught = e;
        }
        expect(caught).toBeDefined();
        expect(caught.message).toBe('Error');
        expect(caught.httpStatus).toBe(500);
    });
});

// ---------------------------------------------------------------------------
// #3918 follow-up — one error shape across both server envelopes.
//
// `@objectstack/rest` answers flat (`{ error, code, fields }`); the runtime
// dispatcher answers wrapped (`{ success, error: { message, code, details } }`)
// where `error.code` is the HTTP STATUS and the semantic code lives in
// `details.code`. Reading the wrapped `error.code` straight through handed
// callers the number 400 where the flat form handed them 'VALIDATION_FAILED',
// so the branch our own docs teach never matched on a dispatcher-served
// surface. These pin the normalisation that makes `err.code` / `err.fields`
// mean the same thing whichever surface answered.
// ---------------------------------------------------------------------------
describe('HTTP error shaping — envelope normalisation', () => {
    const FIELDS = [
        { field: 'email', code: 'invalid_email', message: 'email must be a valid email address' },
    ];

    /** What @objectstack/rest's `mapDataError` puts on the wire. */
    const FLAT = { error: 'Validation failed', code: 'VALIDATION_FAILED', fields: FIELDS };

    /**
     * What the runtime dispatcher put on the wire between #3918 and #3842: the
     * HTTP status in `code`, the real code parked in `details`. Kept as a
     * fixture to PIN the #4007 retirement — the SDK deliberately no longer
     * digs this shape's parking spot (one release train; ADR-0112 renamed the
     * code values, so a dug-out code matches no current branch anyway).
     */
    const WRAPPED_LEGACY = {
        success: false,
        error: {
            message: 'Validation failed',
            code: 400,
            details: { code: 'VALIDATION_FAILED', fields: FIELDS },
        },
    };

    /** What the runtime dispatcher puts on the wire since #3842. */
    const WRAPPED = {
        success: false,
        error: {
            code: 'VALIDATION_FAILED',
            message: 'Validation failed',
            httpStatus: 400,
            details: { fields: FIELDS },
        },
    };

    it('exposes the SEMANTIC code from the flat envelope', async () => {
        const { client } = createMockClient(FLAT, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.code).toBe('VALIDATION_FAILED');
        expect(caught.httpStatus).toBe(400);
    });

    it('exposes the SEMANTIC code from the wrapped envelope, not the HTTP status', async () => {
        // The regression this guards: `caught.code` used to be the number 400.
        const { client } = createMockClient(WRAPPED, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.code).toBe('VALIDATION_FAILED');
        expect(caught.code).not.toBe(400);
        // The status is still available — it just isn't `code`.
        expect(caught.httpStatus).toBe(400);
    });

    it('no longer digs the pre-#3842 parking spot (#4007: retired pairing)', async () => {
        // #3842 cured this at the producer; #4007 retired the client-side dig.
        // SDK and server ship as a changesets fixed group, and ADR-0112
        // batches 1–2 renamed the code VALUES — a code dug out of an old
        // server's `details.code` would not match any branch written against
        // the current catalog, so the read protected nothing.
        const { client } = createMockClient(WRAPPED_LEGACY, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.code).toBeUndefined();
        // Everything else about the legacy shape still normalises: `fields`
        // lives at `error.details.fields` in the CURRENT wrapped envelope too,
        // and the message/status reads are shape-independent.
        expect(caught.fields).toEqual(FIELDS);
        expect(caught.httpStatus).toBe(400);
        expect(caught.message).toBe('Validation failed');
    });

    it('reports the same code from both live envelopes for the same failure', async () => {
        // The asymmetry #3636 → #3675 → #3689 → #3842 has been closing: which
        // surface answered must stop being observable to the caller.
        const codes = await Promise.all(
            [FLAT, WRAPPED].map((body) =>
                createMockClient(body, 400).client.data
                    .delete('pm_base', 'rec_1')
                    .catch((e: any) => e.code),
            ),
        );

        expect(codes).toEqual(['VALIDATION_FAILED', 'VALIDATION_FAILED']);
    });

    it('exposes `fields[]` at the same place for BOTH envelopes', async () => {
        const flat: any = await createMockClient(FLAT, 400).client.data
            .delete('pm_base', 'rec_1').catch((e) => e);
        const wrapped: any = await createMockClient(WRAPPED, 400).client.data
            .delete('pm_base', 'rec_1').catch((e) => e);

        expect(flat.fields).toEqual(FIELDS);
        expect(wrapped.fields).toEqual(FIELDS);
    });

    it('leaves `fields` unset when the server sent none', async () => {
        // Callers branch on presence; an empty array would be a lie about a
        // failure that had nothing to do with per-field validation.
        const { client } = createMockClient({ error: 'nope', code: 'PERMISSION_DENIED' }, 403);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.fields).toBeUndefined();
        expect(caught.code).toBe('PERMISSION_DENIED');
    });

    it('reads `category` / `retryable` from inside `error`, where the contract declares them (#4006)', async () => {
        // These two used to be read from the body TOP level, where no envelope
        // ever put them — `err.category` / `err.retryable` were `undefined`
        // against every conformant server (ADR-0112 D9b).
        const { client } = createMockClient(
            {
                success: false,
                error: {
                    code: 'SERVICE_UNAVAILABLE',
                    message: 'engine still booting',
                    httpStatus: 503,
                    category: 'availability',
                    retryable: true,
                },
            },
            503,
        );
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.category).toBe('availability');
        expect(caught.retryable).toBe(true);
    });

    it('leaves `category` / `retryable` unset when the server sent neither', async () => {
        const { client } = createMockClient(FLAT, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.category).toBeUndefined();
        expect(caught.retryable).toBeUndefined();
    });

    it('never reports a numeric code, even with no details to fall back on', async () => {
        // A pre-#3918 dispatcher body: wrapped, but no `details` at all.
        const { client } = createMockClient(
            { success: false, error: { message: 'boom', code: 500 } },
            500,
        );
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.code).toBeUndefined();
        expect(caught.message).toBe('boom');
        expect(caught.httpStatus).toBe(500);
    });

    it('keeps `details` = the whole body for the flat envelope (unchanged)', async () => {
        const { client } = createMockClient(FLAT, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.details).toEqual(FLAT);
    });

    it('points `details` at the structured object for the wrapped envelope', async () => {
        const { client } = createMockClient(WRAPPED, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        // Post-#3842 the code is no longer duplicated in here — it is the
        // `error.code` the caller branches on, and `details` is context only.
        expect(caught.details).toEqual({ fields: FIELDS });
    });

    it('still honours a top-level `details` when the server sends one', async () => {
        const body = { message: 'bad', code: 'X', details: { limit: 1000 } };
        const { client } = createMockClient(body, 400);
        const caught: any = await client.data.delete('pm_base', 'rec_1').catch((e) => e);

        expect(caught.details).toEqual({ limit: 1000 });
    });
});

describe('packages.install', () => {
    const MANIFEST = { id: 'com.acme.crm', name: 'Acme CRM', version: '1.0.0', type: 'app' };
    // [#12034] The body the ONLY serving surface actually sends: `success(pkg)`,
    // i.e. the bare `InstalledPackage` row under `data`. These two cases assert
    // the REQUEST and never read the response, so the fixture is inert either
    // way — but it used to spell `data: { package: … }`, a body nothing emits,
    // and a decoy fixture is how the next sweep concludes the envelope is real.
    const INSTALLED_ROW = { manifest: MANIFEST, status: 'installed', enabled: true };

    it('POSTs the manifest and omits `overwrite` unless requested', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: INSTALLED_ROW });
        await client.packages.install(MANIFEST, { enableOnInstall: true });

        expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/api/v1/packages', expect.any(Object));
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.manifest).toEqual(MANIFEST);
        expect(body.enableOnInstall).toBe(true);
        // Duplicate-id guard semantics: never send `overwrite` implicitly —
        // the server must keep 409ing on an existing id by default.
        expect('overwrite' in body).toBe(false);
    });

    it('passes `overwrite: true` through for intentional upgrade / re-install', async () => {
        const { client, fetchMock } = createMockClient({ success: true, data: INSTALLED_ROW });
        await client.packages.install(MANIFEST, { overwrite: true });

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.overwrite).toBe(true);
    });
});

// ==========================================
// Atomic cross-object batch (#1604 / ADR-0034 item 4)
// ==========================================

describe('data.batchTransaction', () => {
    const OPS = [
        { object: 'project', action: 'create' as const, data: { name: 'Apollo' } },
        { object: 'task', action: 'create' as const, data: { title: 'Kickoff', project: { $ref: 0 } } },
    ];

    it('POSTs { operations, atomic: true } to the root /batch route', async () => {
        const { client, fetchMock } = createMockClient({ results: [{ id: 'p1' }, { id: 't1' }] });
        const res = await client.data.batchTransaction(OPS);

        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/batch',
            expect.objectContaining({ method: 'POST' }),
        );
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.operations).toHaveLength(2);
        // Always atomic — the SDK never exposes a non-atomic variant; the
        // server 400s on `atomic: false` (BATCH_NOT_ATOMIC).
        expect(body.atomic).toBe(true);
        expect(res.results).toEqual([{ id: 'p1' }, { id: 't1' }]);
    });

    it('[#44544] sends `idempotencyKey` as the header, on both clients, and no header without one', async () => {
        for (const on of [(client: any) => client, (client: any) => client.environment('proj-1')]) {
            const { client, fetchMock } = createMockClient({ results: [] });
            await on(client).data.batchTransaction(OPS, { idempotencyKey: 'order-form-1' });
            await on(client).data.batchTransaction(OPS);
            const keys = fetchMock.mock.calls.map(([, init]: any) => new Headers(init.headers).get('Idempotency-Key'));
            expect(keys).toEqual(['order-form-1', null]);
        }
    });

    it('serializes intra-batch { $ref } parent references verbatim', async () => {
        const { client, fetchMock } = createMockClient({ results: [] });
        await client.data.batchTransaction(OPS);
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.operations[1].data.project).toEqual({ $ref: 0 });
    });

    it('unwraps both the bare and the enveloped response shape', async () => {
        // Bare `{ results }` (what the endpoint sends today)
        const bare = createMockClient({ results: [{ id: 'a' }] });
        expect((await bare.client.data.batchTransaction(OPS)).results).toEqual([{ id: 'a' }]);

        // `{ success, data }` envelope (BaseResponse-wrapped variant)
        const wrapped = createMockClient({ success: true, data: { results: [{ id: 'b' }] } });
        expect((await wrapped.client.data.batchTransaction(OPS)).results).toEqual([{ id: 'b' }]);
    });

    it('derives the batch route from a discovery-overridden data route', async () => {
        const { client, fetchMock } = createMockClient({ results: [] });
        (client as any)['discoveryInfo'] = { routes: { data: '/custom/v9/data' } };
        await client.data.batchTransaction(OPS);
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/custom/v9/batch',
            expect.any(Object),
        );
    });

    it('surfaces server rejections with code/status attached (BATCH_UNRESOLVED_REF)', async () => {
        const { client } = createMockClient(
            { error: "Unresolved $ref 5 on field 'project'", code: 'BATCH_UNRESOLVED_REF' },
            400,
        );
        let caught: any;
        try {
            await client.data.batchTransaction(OPS);
        } catch (e) {
            caught = e;
        }
        expect(caught).toBeDefined();
        expect(caught.code).toBe('BATCH_UNRESOLVED_REF');
        expect(caught.httpStatus).toBe(400);
    });

    it('is mirrored on the environment-scoped client', async () => {
        const { client, fetchMock } = createMockClient({ results: [] });
        await client.environment('proj-1').data.batchTransaction(OPS);
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/environments/proj-1/batch',
            expect.objectContaining({ method: 'POST' }),
        );
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.atomic).toBe(true);
    });
});

// [#3584] The analytics surface speaks the DISPATCHER dialect. The previous
// shapes (`GET /analytics/meta/:cube`, `POST /analytics/explain`) were served
// by nothing — not the dispatcher, not @objectstack/rest — and 404ed against
// every deployment. These pin the reconciled URLs so they cannot drift back.
describe('Analytics namespace (#3584 dispatcher alignment)', () => {
    it('meta() lists all cubes via GET /analytics/meta', async () => {
        const { client, fetchMock } = createMockClient({ data: [] });
        await client.analytics.meta();
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/analytics/meta',
            expect.anything(),
        );
    });

    it('meta(cube) filters with ?cube=, URL-encoded', async () => {
        const { client, fetchMock } = createMockClient({ data: [] });
        await client.analytics.meta('sales leads');
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/analytics/meta?cube=sales%20leads',
            expect.anything(),
        );
    });

    it('explain() dry-runs via POST /analytics/sql', async () => {
        const { client, fetchMock } = createMockClient({ data: { sql: 'SELECT 1', params: [] } });
        await client.analytics.explain({ cube: 'leads' });
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/api/v1/analytics/sql',
            expect.objectContaining({ method: 'POST', body: JSON.stringify({ cube: 'leads' }) }),
        );
    });
});

// ----------------------------------------------------------------------
// [#11391] `meta.saveItem`'s query string — the destructive-409 remedy has
// to be reachable from the SDK, on BOTH clients.
//
// The Phase 3a-destructive gate refuses with `409 DESTRUCTIVE_CHANGE` and
// ends `— re-submit with ?force=true to proceed.` Both REST `PUT` doors read
// `?force` and thread it, so that sentence is true of an HTTP caller. It was
// FALSE of a first-party SDK caller: `saveItem` built a bare path and a body
// and sent no query string at all, so doing exactly what the refusal said
// returned the identical refusal and the only way out was raw `fetch`.
//
// These pins are on the URL the client BUILDS, deliberately. A test that only
// checks the method accepts an option would stay green against a client that
// swallows it — which is the same defect one layer in.
// ----------------------------------------------------------------------

describe('[#11391] meta.saveItem query string (unscoped client)', () => {
    it('threads `force: true` onto the URL as ?force=true', async () => {
        const { client, fetchMock } = createMockClient({ success: true, version: 2 });
        await client.meta.saveItem('object', 'customer', { name: 'customer' }, { force: true });
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe('http://localhost:3000/api/v1/meta/object/customer?force=true');
        expect(init.method).toBe('PUT');
        // The body is untouched by the option — `force` is a query parameter,
        // not a field the server reads off the document being saved.
        expect(JSON.parse(init.body)).toEqual({ name: 'customer' });
    });

    it('exposes ?package and ?mode=draft in the same bag, in a stable order', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', { name: 'customer' }, {
            force: true,
            packageId: 'app.crm',
            mode: 'draft',
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer?force=true&package=app.crm&mode=draft',
        );
    });

    it('sends `package` alone when that is all the caller set', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { packageId: 'app.crm' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer?package=app.crm',
        );
    });

    it('url-encodes a packageId that needs it', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { packageId: 'acme/crm suite' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer?package=acme%2Fcrm+suite',
        );
    });

    it('BACKWARD COMPATIBLE: a 3-argument call still sends no query string at all', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', { name: 'customer' });
        // Byte-identical to the pre-#11391 URL — not `…/customer?`.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer',
        );
    });

    it('an empty bag is also byte-identical to no bag', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, {});
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer',
        );
    });

    it('NEVER spells the opt-OUT on the wire (#6877): force:false sends nothing', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { force: false });
        // `?force=false` would be a live hazard rather than a no-op: the door
        // refuses a REPEATED `force` because a repeated value arrives as an
        // array and a non-empty array is truthy — a spelled-out opt-OUT that
        // reached the wire twice would turn the destructive guard ON. Emitting
        // nothing keeps this client clear of that edge.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer',
        );
    });

    it("mode:'publish' is the default said out loud and sends nothing", async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { mode: 'publish' });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer',
        );
    });

    it('[#12195] a slash-bearing name is ENCODED and still gets the query string', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'views/all_leads', { label: 'All leads' }, { force: true });
        // Inverted by commit 7986d973f: the slash used to be required to survive raw so
        // the request reached `PUT /meta/:type/:section/:name`, which had read
        // `?force` since #11095. That door is retired; `%2F` reaches the
        // surviving door, which has always read `?force`.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/views%2Fall_leads?force=true',
        );
    });
});

describe('[#11391] meta.saveItem query string (environment-scoped twin)', () => {
    it('threads `force: true` on the scoped client too', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.environment('proj-123').meta.saveItem(
            'object', 'customer', { name: 'customer' }, { force: true },
        );
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe(
            'http://localhost:3000/api/v1/environments/proj-123/meta/object/customer?force=true',
        );
        expect(init.method).toBe('PUT');
    });

    it('exposes the same three parameters as the unscoped twin', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.environment('proj-123').meta.saveItem('object', 'customer', {}, {
            force: true,
            packageId: 'app.crm',
            mode: 'draft',
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/environments/proj-123/meta/object/customer'
            + '?force=true&package=app.crm&mode=draft',
        );
    });

    it('BACKWARD COMPATIBLE: a 3-argument scoped call still sends no query string', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.environment('proj-123').meta.saveItem('object', 'customer', {});
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/environments/proj-123/meta/object/customer',
        );
    });

    it('IN STEP with the unscoped twin: identical query for identical options', async () => {
        // The twins are one method on two clients reaching one pair of routes
        // (the scoped mount is the same `registerForBase` replayed under
        // `/environments/:id`). This compares the QUERY they build rather than
        // restating both URLs, so it keeps holding if either path changes.
        const { client, fetchMock } = createMockClient({ success: true });
        const opts = { force: true, packageId: 'app.crm', mode: 'draft' } as const;
        await client.meta.saveItem('object', 'customer', {}, opts);
        await client.environment('proj-123').meta.saveItem('object', 'customer', {}, opts);
        const queryOf = (u: unknown) => new URL(String(u)).search;
        expect(queryOf(fetchMock.mock.calls[1][0])).toBe(queryOf(fetchMock.mock.calls[0][0]));
        expect(queryOf(fetchMock.mock.calls[0][0])).toBe('?force=true&package=app.crm&mode=draft');
    });
});

describe('[#11391] the destructive-409 remedy loop is now closed for an SDK caller', () => {
    it('refused with DESTRUCTIVE_CHANGE, the caller can do what the message says', async () => {
        // Round 1 answers the real refusal envelope; round 2 answers a save.
        const refusal = {
            error: "[destructive_change] object/customer would drop or transform existing data:"
                + " field 'legacy_code' removed — re-submit with ?force=true to proceed.",
            code: 'DESTRUCTIVE_CHANGE',
        };
        const responses = [
            { ok: false, status: 409, statusText: 'Conflict', json: async () => refusal, headers: new Headers() },
            { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, version: 3 }), headers: new Headers() },
        ];
        const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(responses.shift()));
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock });

        // 1. Refused. Assert the ENVELOPE the caller branches on, not merely
        //    that something threw: a bare `.toThrow()` would stay green
        //    against any error at all.
        const err: any = await client.meta.saveItem('object', 'customer', { name: 'customer' })
            .then(() => { throw new Error('expected the destructive save to be refused'); }, (e) => e);
        expect(err.code).toBe('DESTRUCTIVE_CHANGE');
        // The SDK parks the numeric on `httpStatus`; `status` is only set on
        // the auth-login path, so this is the carrier to read here.
        expect(err.httpStatus).toBe(409);
        expect(String(err.message)).toContain('re-submit with ?force=true to proceed.');
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer',
        );

        // 2. Do literally what the refusal prescribed — and the parameter it
        //    names actually reaches the route. THIS is the acceptance
        //    criterion: before #11391 there was no argument to pass here.
        const saved = await client.meta.saveItem(
            'object', 'customer', { name: 'customer' }, { force: true },
        );
        expect(String(fetchMock.mock.calls[1][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer?force=true',
        );
        expect(saved).toEqual({ success: true, version: 3 });
    });
});

// ----------------------------------------------------------------------
// [#11713] `meta.saveItem`'s `If-Match` HEADER — the ADR-0008 OCC token the
// method's own docstring told callers to echo back, on BOTH clients.
//
// The docstring above `saveItem` has always said: the resolved `version` is
// the optimistic-concurrency token, echo it back as `If-Match` and a
// concurrent edit answers 409 instead of silently overwriting. Both REST PUT
// doors read `if-match` and thread it as `parentVersion`, so that sentence was
// true of a raw-HTTP caller. It was FALSE of a first-party SDK caller: neither
// declaration accepted a header, an `ifMatch`, or anything that became one, so
// following the instruction was impossible and the concurrent edit overwrote.
//
// ⭐ These pins are on the HEADERS the client BUILDS. The pre-existing #11391
// pins measure the URL only — and a URL pin cannot see this defect, because
// the whole defect is that the value goes NOWHERE: an `ifMatch` swallowed
// silently leaves the URL byte-identical, which is exactly what those pins
// assert. So each case here asserts both directions — the header PRESENT with
// the caller's token when supplied, and ABSENT when it is not.
// ----------------------------------------------------------------------

/** Pull the headers object the client handed `fetch` on its Nth call. */
function headersOfCall(fetchMock: ReturnType<typeof vi.fn>, i = 0): Record<string, string> {
    return (fetchMock.mock.calls[i]?.[1]?.headers ?? {}) as Record<string, string>;
}

/**
 * The header NAMES that call put on the wire, sorted.
 *
 * The byte-identity claim has to be spelled this way rather than as "the
 * `init` has no `headers` key": the mock here is `fetchImpl`, and the client's
 * private `fetch` always hands it a merged header object (`Content-Type`, plus
 * auth / environment / locale when configured). `metaSaveHeaders` returning
 * `undefined` is what keeps that merge byte-identical to an un-pinned save —
 * this is where that shows up.
 */
function headerNamesOf(fetchMock: ReturnType<typeof vi.fn>, i = 0): string[] {
    return Object.keys(headersOfCall(fetchMock, i)).sort();
}

/** What an un-pinned save sends on this bare mock client: nothing but the body type. */
const BASELINE_HEADERS = ['Content-Type'];

const OCC_TOKEN = 'sha256:' + 'b'.repeat(64);

describe('[#11713] meta.saveItem sends the If-Match header (unscoped client)', () => {
    it('sends `ifMatch` as the If-Match request header, verbatim', async () => {
        const { client, fetchMock } = createMockClient({ success: true, version: 'sha256:next' });
        await client.meta.saveItem('object', 'customer', { name: 'customer' }, { ifMatch: OCC_TOKEN });
        // THE assertion this card exists for: the token reaches the wire.
        expect(headersOfCall(fetchMock)['If-Match']).toBe(OCC_TOKEN);
        // Verbatim and unquoted — the sibling first-party client
        // (`@object-ui/data-objectstack` MetadataClient.save) sends exactly
        // these bytes, and the door strips ETag quotes rather than requiring
        // them.
        expect(headersOfCall(fetchMock)['If-Match']).not.toContain('"');
    });

    it('ABSENT when the caller does not pin: no If-Match, and no `headers` key at all', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', { name: 'customer' });
        expect(headersOfCall(fetchMock)['If-Match']).toBeUndefined();
        // Byte-identity, not merely "no If-Match": the builder returns
        // `undefined`, so the header set this save puts on the wire is exactly
        // the one an un-pinned save always sent. Last-write-wins stays default.
        expect(headerNamesOf(fetchMock)).toEqual(BASELINE_HEADERS);
    });

    it('ABSENT when the bag is present but carries no token', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { force: true });
        expect(headersOfCall(fetchMock)['If-Match']).toBeUndefined();
        expect(headerNamesOf(fetchMock)).toEqual(BASELINE_HEADERS);
    });

    it("ABSENT for an empty token — `''` never reaches the wire", async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { ifMatch: '' });
        // An empty `If-Match` is not a no-op on the door: presence means "pin
        // this write", so an emitted empty header would pin against the empty
        // string and refuse a save the caller never asked to pin.
        expect(headersOfCall(fetchMock)['If-Match']).toBeUndefined();
        expect(headerNamesOf(fetchMock)).toEqual(BASELINE_HEADERS);
    });

    it('is a HEADER, not a query parameter: the URL is byte-identical to an unpinned save', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { ifMatch: OCC_TOKEN });
        // `?ifMatch=` is read by neither PUT door. If it ever appeared here it
        // would look set at the call site and protect nothing.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer',
        );
        expect(headersOfCall(fetchMock)['If-Match']).toBe(OCC_TOKEN);
    });

    it('rides alongside the #11391 query parameters without disturbing them', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', { name: 'customer' }, {
            ifMatch: OCC_TOKEN,
            force: true,
            packageId: 'app.crm',
            mode: 'draft',
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/customer?force=true&package=app.crm&mode=draft',
        );
        expect(headersOfCall(fetchMock)['If-Match']).toBe(OCC_TOKEN);
        const init = fetchMock.mock.calls[0][1];
        expect(init.method).toBe('PUT');
        // The token is not a field on the document being saved.
        expect(JSON.parse(init.body)).toEqual({ name: 'customer' });
    });

    it('[#12195] OCC-guards a slash-bearing name too, at the one surviving door', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'views/all_leads', { label: 'All leads' }, { ifMatch: OCC_TOKEN });
        // This case used to say "unlike `mode`, this reaches BOTH doors" — the
        // compound door read `if-match` while never reading `mode`. There is
        // one door now, so every member of the options bag reaches it and the
        // per-member carve-out is gone. The name is encoded like every other.
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/object/views%2Fall_leads',
        );
        expect(headersOfCall(fetchMock)['If-Match']).toBe(OCC_TOKEN);
    });
});

describe('[#11713] meta.saveItem sends the If-Match header (environment-scoped twin)', () => {
    it('sends the header on the scoped client too', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.environment('proj-123').meta.saveItem(
            'object', 'customer', { name: 'customer' }, { ifMatch: OCC_TOKEN },
        );
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/environments/proj-123/meta/object/customer',
        );
        expect(headersOfCall(fetchMock)['If-Match']).toBe(OCC_TOKEN);
    });

    it('ABSENT on the scoped client when the caller does not pin', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.environment('proj-123').meta.saveItem('object', 'customer', { name: 'customer' });
        expect(headersOfCall(fetchMock)['If-Match']).toBeUndefined();
        expect(headerNamesOf(fetchMock)).toEqual(BASELINE_HEADERS);
    });

    it('IN STEP with the unscoped twin: identical If-Match for identical options', async () => {
        // The divergence this card is about is a fix landing on one twin only.
        // Comparing the two headers keeps holding if either path changes,
        // rather than restating a literal on both sides.
        const { client, fetchMock } = createMockClient({ success: true });
        const opts = { ifMatch: OCC_TOKEN, force: true } as const;
        await client.meta.saveItem('object', 'customer', {}, opts);
        await client.environment('proj-123').meta.saveItem('object', 'customer', {}, opts);
        expect(headersOfCall(fetchMock, 1)['If-Match']).toBe(headersOfCall(fetchMock, 0)['If-Match']);
        expect(headersOfCall(fetchMock, 0)['If-Match']).toBe(OCC_TOKEN);
    });

    it('IN STEP when unpinned too: neither twin adds a header', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('object', 'customer', {}, { force: true });
        await client.environment('proj-123').meta.saveItem('object', 'customer', {}, { force: true });
        expect(headerNamesOf(fetchMock, 0)).toEqual(BASELINE_HEADERS);
        expect(headerNamesOf(fetchMock, 1)).toEqual(BASELINE_HEADERS);
    });
});

describe('[#11713] the docstring\'s OCC instruction is now executable end to end', () => {
    it('save → pin the resolved `version` → the stale write is REFUSED, not silently applied', async () => {
        // Round 1 answers a real save body; round 2 answers the real conflict
        // envelope the door emits when `parentVersion` does not match
        // (`{ code: 'METADATA_CONFLICT' }` at HTTP 409 — pinned in
        // packages/rest/src/rest.test.ts).
        const conflict = {
            error: 'parentVersion mismatch',
            code: 'METADATA_CONFLICT',
        };
        const responses: any[] = [
            {
                ok: true, status: 200, statusText: 'OK',
                json: async () => ({ success: true, version: OCC_TOKEN, seq: 4, state: 'active' }),
                headers: new Headers(),
            },
            { ok: false, status: 409, statusText: 'Conflict', json: async () => conflict, headers: new Headers() },
        ];
        const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(responses.shift()));
        const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock });

        // 1. A save resolves the OCC carrier the docstring names.
        const saved = await client.meta.saveItem('object', 'customer', { name: 'customer' });
        expect(saved.version).toBe(OCC_TOKEN);
        // Un-pinned, so no token was sent — this is the before-state.
        expect(headersOfCall(fetchMock, 0)['If-Match']).toBeUndefined();

        // 2. Do literally what the docstring prescribes. THIS is the
        //    acceptance criterion: before #11713 there was no argument to
        //    pass here, so the instruction could not be followed at all.
        const err: any = await client.meta
            .saveItem('object', 'customer', { name: 'customer v2' }, { ifMatch: saved.version })
            .then(() => { throw new Error('expected the stale save to be refused'); }, (e) => e);
        // Assert the ENVELOPE the caller branches on, not merely that
        // something threw: a bare `.toThrow()` stays green against any error,
        // including one from a client that never sent the header.
        expect(err.code).toBe('METADATA_CONFLICT');
        expect(err.httpStatus).toBe(409);
        // And the pin really rode the second request.
        expect(headersOfCall(fetchMock, 1)['If-Match']).toBe(OCC_TOKEN);
    });
});

// [#39998] `meta.saveItem`'s create intent: `createOnly: true` is
// `?createOnly=true`, the door's "refuse if this name already exists in the
// package, published or draft"; anything else sends nothing.
describe('[#39998] meta.saveItem createOnly', () => {
    it('threads `createOnly: true` onto the URL beside the other options', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('view', 'walk_grid', { name: 'walk_grid' }, {
            packageId: 'app.crm', mode: 'draft', createOnly: true,
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            'http://localhost:3000/api/v1/meta/view/walk_grid?package=app.crm&mode=draft&createOnly=true',
        );
    });

    it('`createOnly: false` sends nothing: the save is the plain one', async () => {
        const { client, fetchMock } = createMockClient({ success: true });
        await client.meta.saveItem('view', 'walk_grid', {}, { createOnly: false });
        expect(String(fetchMock.mock.calls[0][0])).toBe('http://localhost:3000/api/v1/meta/view/walk_grid');
    });
});
