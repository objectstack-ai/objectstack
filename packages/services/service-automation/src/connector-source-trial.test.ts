// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One test read of a connector source: what is sent, how little, and what the
 * report says of answers shaped as real services shape them. The connector is
 * an in-memory handler; over HTTP and through the door it is
 * `packages/qa/dogfood/test/connector-source-trial.dogfood.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorSourceTrialReportSchema } from '@objectstack/spec/api';
import type { ConnectorSourceTrialInput } from '@objectstack/spec/contracts';
import { readConnectorAnswer } from '@objectstack/types';
import { ConnectorSourceTrials, SAMPLE_RECORDS, SAMPLE_TEXT, SourceTrialError } from './connector-source-trial.js';

type Rec = Record<string, any>;
type Answer = Rec | Error | Promise<never>;

const ok = (body: unknown, status = 200): Rec => ({ status, ok: status < 400, body });
const stamp = (n: number): string => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
const rec = (n: number, extra: Rec = {}): Rec => ({ id: `c${n}`, name: `Name ${n}`, updated_at: stamp(n), ...extra });
const range = (from: number, to: number, make = rec): Rec[] => Array.from({ length: to - from + 1 }, (_, i) => make(from + i));

const REST_INPUT = { type: 'object', properties: { method: { type: 'string' }, path: { type: 'string' }, headers: { type: 'object' }, query: { type: 'object' }, body: {} } };

interface Setup {
    provider?: string;
    origin?: 'declarative' | 'plugin';
    degraded?: string;
    resolution?: Rec;
    inputSchema?: Rec;
    outputSchema?: Rec;
    effect?: 'read' | 'write';
    waitMs?: number;
}

function source(answer: (query: Rec, call: number) => Answer, over: Setup = {}) {
    const provider = over.provider ?? 'rest';
    const action = provider === 'rest' ? 'request' : 'listOrders';
    const sent: Rec[] = [];
    const contexts: Rec[] = [];
    const lines: Array<[string, Rec]> = [];
    const handler = async (input: Rec, ctx: Rec) => {
        sent.push(input);
        contexts.push(ctx);
        const answered = await answer(input.query ?? {}, sent.length);
        if (answered instanceof Error) throw answered;
        return answered;
    };
    const inputSchema = over.inputSchema ?? (provider === 'rest' ? REST_INPUT : undefined);
    const logger = { debug() {}, warn() {}, error() {}, info: (message: string, meta: Rec) => { lines.push([message, meta]); } };
    const trials = new ConnectorSourceTrials(() => ({
        registry: {
            getConnectorDescriptors: () => [{
                name: 'shop', label: 'Shop', type: 'api', origin: 'declarative', state: 'ready', packageId: 'com.acme.shop',
                actions: [{ key: action, label: action, inputSchema, outputSchema: over.outputSchema, effect: over.effect }],
            }] as never,
            resolveConnectorAction: (_name: string, id: string) => (id === action ? handler as never : undefined),
            resolveConnectorActionInputSchema: () => inputSchema,
            getConnectorOrigin: (name: string) => (name === 'shop' ? over.origin ?? 'declarative' : undefined),
            getConnectorDegradedReason: () => over.degraded,
            resolveConnectorInstanceFor: () => (over.resolution ?? { status: 'instance', packageId: 'com.acme.shop' }) as never,
        },
        providerOf: () => provider,
        logger: logger as never,
        ...(over.waitMs === undefined ? {} : { waitMs: over.waitMs }),
    }));
    const run = async (more: Partial<ConnectorSourceTrialInput> = {}) => {
        const report = await trials.run({
            connector: 'shop', action, callerPackageId: 'com.acme.shop', organizationId: 'org_a', requestedBy: 'u_1',
            ...(provider === 'rest' ? { path: '/orders' } : {}), ...more,
        });
        return ConnectorSourceTrialReportSchema.parse(report);
    };
    return { run, sent, contexts, lines };
}

/** A list of `total` records answered `size` at a time, by whatever `start` reads from the query. */
const slices = (total: number, size: number, start: (q: Rec) => number, wrap: (rows: Rec[], next: number | undefined) => unknown) => (q: Rec): Rec => {
    const from = start(q);
    const rows = range(from + 1, Math.min(from + size, total));
    return ok(wrap(rows, from + size < total ? from + size : undefined));
};

afterEach(() => { vi.useRealTimers(); });

describe('what is sent', () => {
    it('is GET, with the path and the fixed parameters, in the caller\'s organization', async () => {
        const s = source(() => ok(range(1, 2)));
        await s.run({ path: '/orders?open=1', query: { region: 'eu' }, paging: { style: 'none' } });
        expect(s.sent).toEqual([{ method: 'GET', path: '/orders?open=1', query: { region: 'eu' } }]);
        expect(s.contexts[0].automation).toEqual({ tenantId: 'org_a' });
    });

    it('is two calls for a cursor, whatever the source answers', async () => {
        const s = source((_q, n) => ok({ rows: range(n * 10, n * 10 + 9), next_cursor: `c${n}` }));
        expect((await s.run()).calls).toBe(2);
        expect(s.sent).toHaveLength(2);
    });

    it.each([
        ['a cursor on every empty page', (n: number) => ({ rows: [], next_cursor: `c${n}` }), { style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }],
        ['a "more" flag on an empty first page', () => ({ rows: [], has_more: true }), { style: 'page', param: 'page', nextPath: 'body.has_more' }],
    ] as const)('is one call when the first page holds nothing: %s', async (_what, body, paging) => {
        const s = source((_q, n) => ok(body(n)));
        expect(await s.run({ paging })).toMatchObject({ outcome: 'no_records', recordsPath: 'body.rows', calls: 1, paging: { state: 'not_tried' } });
        expect(s.sent).toHaveLength(1);
    });

    it('leaves one log line, with no value and no query in it', async () => {
        const s = source(() => ok(range(1, 3)));
        await s.run({ path: '/orders?token=abc123', query: { secretish: 'xyz789' }, paging: { style: 'none' } });
        expect(s.lines).toHaveLength(1);
        expect(s.lines[0][1]).toMatchObject({ user: 'u_1', organization: 'org_a', connector: 'shop', path: '/orders', calls: 1, records: 3, outcome: 'records' });
        expect(JSON.stringify(s.lines)).not.toMatch(/abc123|xyz789|Name 1/);
    });
});

describe('what is refused before anything is sent', () => {
    it.each<[string, Setup, Partial<ConnectorSourceTrialInput>, Rec]>([
        ['an openapi action that is not declared a read', { provider: 'openapi' }, {}, { status: 400, reason: 'action_not_read' }],
        ['one declared a write', { provider: 'openapi', effect: 'write' }, {}, { status: 400, reason: 'action_not_read' }],
        ['a connector nobody registered', {}, { connector: 'nope' }, { status: 400, reason: 'connector_not_registered' }],
        ['one a plugin registered in code', { origin: 'plugin' }, {}, { status: 400, reason: 'connector_plugin_origin' }],
        ['one that is not rest or openapi', { provider: 'mcp' }, {}, { status: 400, reason: 'connector_provider_unsupported' }],
        ['one that is degraded', { degraded: 'no key' }, {}, { status: 503, reason: 'connector_degraded' }],
        ['an action the connector does not have', {}, { action: 'drop' }, { status: 400, reason: 'connector_action_unknown' }],
        ['openapi path values on a rest connector', {}, { path: { id: 1 } }, { status: 400, reason: 'input_schema_mismatch' }],
        ['a path text on an openapi one', { provider: 'openapi', effect: 'read' }, { path: '/orders' }, { status: 400, reason: 'input_schema_mismatch' }],
        ['a cursor with no place to read it', {}, { paging: { style: 'cursor', param: 'after' } }, { status: 400, reason: 'paging_unhonourable' }],
        ['one parameter for the page and the time', {}, { paging: { style: 'page', param: 'p' }, watermark: { field: 'updated_at', param: 'p', from: stamp(1) } }, { status: 400, reason: 'paging_unhonourable' }],
    ])('%s', async (_what, setup, request, refusal) => {
        const s = source(() => ok([]), setup);
        const refused = await s.run(request).catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(SourceTrialError);
        expect(refused).toMatchObject(refusal);
        expect((refused as Error).message).not.toMatch(/pull|undefined/);
        expect(s.sent).toHaveLength(0);
        expect(s.lines).toHaveLength(0);
    });

    it('a parameter the openapi operation does not declare, a cursor\'s included', async () => {
        const inputSchema = { type: 'object', properties: { query: { type: 'object', properties: { page: { type: 'integer' } } } } };
        const s = source(() => ok([]), { provider: 'openapi', effect: 'read', inputSchema });
        await expect(s.run({ query: { limit: 5 } })).rejects.toMatchObject({ status: 400, reason: 'input_schema_mismatch' });
        await expect(s.run({ paging: { style: 'cursor', param: 'after', nextPath: 'body.next' } })).rejects.toMatchObject({ reason: 'input_schema_mismatch' });
        expect(s.sent).toHaveLength(0);
    });

    it('a second test of the connector while the first still waits, by the same person only', async () => {
        let release!: (value: never) => void;
        const s = source((_q, n) => (n === 1 ? new Promise<never>((done) => { release = done; }) : ok([])), { waitMs: 20 });
        expect(await s.run()).toMatchObject({ outcome: 'timed_out', calls: 1 });
        // The request behind it is still out.
        await expect(s.run()).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, reason: 'trial_running' });
        expect((await s.run({ requestedBy: 'u_2' })).outcome).toBe('no_records');
        release(ok([]) as never);
        await vi.waitFor(async () => expect((await s.run()).outcome).toBe('no_records'));
    });
});

describe('how the first page went', () => {
    it.each<[string, Answer, Rec]>([
        ['a refused credential', ok({ error: 'key abc' }, 401), { outcome: 'unauthorized', sourceStatus: 401 }],
        ['a credential short of a right', ok({}, 403), { outcome: 'unauthorized', sourceStatus: 403 }],
        ['an address it does not know', ok({}, 404), { outcome: 'not_found', sourceStatus: 404 }],
        ['a request it refuses', ok({}, 422), { outcome: 'rejected', sourceStatus: 422 }],
        ['a rate limit', ok({}, 429), { outcome: 'rate_limited', sourceStatus: 429 }],
        ['a failure of its own', ok({}, 502), { outcome: 'source_error', sourceStatus: 502 }],
        ['a page of text', ok('<html>'), { outcome: 'not_json', sourceStatus: 200 }],
        ['no list anywhere', ok({ id: 1, tags: ['a'] }), { outcome: 'no_list', sourceStatus: 200 }],
        ['an empty list', ok({ items: [] }), { outcome: 'no_records', recordsPath: 'body.items' }],
        ['a network failure', new Error('connect ECONNREFUSED 10.0.0.7:443'), { outcome: 'unreachable' }],
        ['a credential nobody set', Object.assign(new Error('no credential'), { code: 'SERVICE_UNAVAILABLE', status: 503 }), { outcome: 'unauthorized' }],
    ])('%s', async (_what, answer, expected) => {
        const report = await source(() => answer).run();
        expect(report).toMatchObject({ calls: 1, records: 0, sample: [], paging: { state: 'not_tried' }, ...expected });
        // Nothing the source or the network said is repeated.
        expect(JSON.stringify(report)).not.toMatch(/abc|10\.0\.0\.7/);
    });

    it('a body that is not valid JSON, in the words the connectors use', async () => {
        const broken = await readConnectorAnswer('shop', { status: 200 }, { type: 'none' }, async () => JSON.parse('{') as Rec).catch((e: Error) => e);
        expect((await source(() => broken as Error).run()).outcome).toBe('not_json');
    });

    it('says so when recordsPath holds no list, and names the ones there are', async () => {
        const report = await source(() => ok({ data: { orders: range(1, 3) } })).run({ recordsPath: 'body.orders' });
        expect(report).toMatchObject({ outcome: 'no_list', lists: [{ path: 'body.data.orders', records: 3 }] });
    });
});

describe('what the records hold', () => {
    const one = { paging: { style: 'none' as const } };

    it('takes the shallowest list with records first, and reads the one asked for', async () => {
        const body = { warnings: [], data: { orders: range(1, 2), lines: range(1, 5) } };
        const found = await source(() => ok(body)).run(one);
        expect(found.lists).toEqual([{ path: 'body.data.lines', records: 5 }, { path: 'body.data.orders', records: 2 }, { path: 'body.warnings', records: 0 }]);
        expect(await source(() => ok(body)).run({ ...one, recordsPath: 'body.data.orders' })).toMatchObject({ recordsPath: 'body.data.orders', records: 2 });
    });

    it('names each field\'s type, how often it is filled, and why a sync cannot copy one', async () => {
        const rows = [
            { id: 'a', n: 1, price: 1, on: true, day: '2026-01-02', at: stamp(1), v2: '/Date(1735689600000)/', customer: { name: 'X', vip: true }, tags: ['t'], big: 12345678901234567890, note: '' },
            { id: 'b', n: 2, price: 2.5, on: false, day: '2026-01-03', at: stamp(2), v2: '/Date(1735689600000+0000)/', customer: null, tags: [], big: 1, note: null, late: 'x' },
        ];
        const { fields } = await source(() => ok(rows)).run(one);
        const of = (name: string, parent?: string) => fields.find((f) => f.name === name && f.parent === parent);
        expect(of('id')).toEqual({ name: 'id', type: 'text', filled: 2 });
        expect(of('n')).toEqual({ name: 'n', type: 'integer', filled: 2 });
        expect(of('price')).toEqual({ name: 'price', type: 'number', filled: 2 });
        expect([of('on')?.type, of('day')?.type, of('at')?.type]).toEqual(['boolean', 'date', 'datetime']);
        expect(of('v2')).toEqual({ name: 'v2', type: 'odata_date', filled: 2, problem: 'odata_date' });
        expect(of('customer')).toEqual({ name: 'customer', type: 'object', filled: 1, problem: 'object' });
        expect(of('name', 'customer')).toEqual({ name: 'name', parent: 'customer', type: 'text', filled: 1, problem: 'nested' });
        expect(of('tags')).toMatchObject({ type: 'list', problem: 'list' });
        expect(of('big')).toMatchObject({ problem: 'inexact' });
        expect(of('note')).toEqual({ name: 'note', type: 'unknown', filled: 0 });
        expect(of('late')).toEqual({ name: 'late', type: 'text', filled: 1 });
    });

    it('answers at most the sample\'s records, with long values cut, and counts over all of them', async () => {
        const report = await source(() => ok(range(1, 45, (n) => rec(n, { memo: 'm'.repeat(5000), owner: { bio: 'b'.repeat(5000) } })))).run(one);
        expect(report.records).toBe(45);
        expect(report.fields.find((f) => f.name === 'memo')?.filled).toBe(45);
        expect(report.sample).toHaveLength(SAMPLE_RECORDS);
        expect(report.sample[0]).toMatchObject({ id: 'c1', memo: `${'m'.repeat(SAMPLE_TEXT)}…` });
        expect(String(report.sample[0].owner)).toHaveLength(SAMPLE_TEXT + 1);
    });

    it('suggests a key that is filled and different in every record, and a change time', async () => {
        const rows = range(1, 5, (n) => rec(n, { email: `p${n}@x.test`, status: 'open', legacy_id: n === 3 ? null : n, created: stamp(0) }));
        const report = await source(() => ok(rows)).run(one);
        expect(report.keys).toEqual(['id', 'email']);
        // One before it and one after it: what the parameter test needs.
        expect(report.changeTimes).toEqual([{ field: 'updated_at', testFrom: stamp(4) }, { field: 'created' }]);
    });

    it('adds what a closed openapi response declares, and marks what it does not', async () => {
        const outputSchema = {
            type: 'object',
            properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, due: { type: 'string', format: 'date-time' } } } } },
        };
        const s = source(() => ok({ items: [{ id: 'a', extra: 1 }] }), { provider: 'openapi', effect: 'read', outputSchema });
        expect((await s.run(one)).fields).toEqual([
            { name: 'id', type: 'text', filled: 1 },
            { name: 'extra', type: 'integer', filled: 1, problem: 'undeclared' },
            { name: 'due', type: 'datetime', filled: 0 },
        ]);
    });
});

describe('whether every page can be read', () => {
    const cases: Array<[string, (q: Rec, n: number) => Answer, Rec, number]> = [
        ['a cursor, sent back as `cursor`', slices(250, 100, (q) => Number(q.cursor ?? 0), (rows, next) => ({ rows, next_cursor: next === undefined ? null : String(next) })),
            { state: 'proven', style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }, 2],
        ['Airtable\'s `offset`', slices(250, 100, (q) => Number(String(q.offset ?? 'r/0').slice(2)), (rows, next) => ({ records: rows, ...(next === undefined ? {} : { offset: `r/${next}` }) })),
            { state: 'proven', style: 'cursor', param: 'offset', nextPath: 'body.offset' }, 2],
        ['a page number, with a "more" flag', slices(250, 100, (q) => (Number(q.page ?? 1) - 1) * 100, (rows, next) => ({ rows, page: 1, has_more: next !== undefined })),
            { state: 'proven', style: 'page', param: 'page', nextPath: 'body.has_more' }, 3],
        ['a page number nothing in the answer names', slices(250, 100, (q) => (Number(q.page ?? 1) - 1) * 100, (rows) => rows), { state: 'proven', style: 'page', param: 'page' }, 3],
        ['a link that holds the page number', slices(250, 100, (q) => (Number(q.page ?? 1) - 1) * 100, (rows, next) => ({ count: 250, next: next === undefined ? null : 'https://x.test/orders?page=2', results: rows })),
            { state: 'proven', style: 'page', param: 'page', nextPath: 'body.next' }, 3],
        ['SAP\'s OData V2, whose link holds only a token', slices(2300, 100, (q) => Number(q.$skip ?? 0), (rows, next) => ({ d: { results: rows, ...(next === undefined ? {} : { __next: 'https://sap.test/A_Customer?$skiptoken=9f' }) } })),
            { state: 'proven', style: 'offset', param: '$skip', nextPath: 'body.d.__next' }, 3],
        ['Salesforce, whose next page is a link and nothing else', () => ok({ totalSize: 4500, done: false, nextRecordsUrl: '/services/data/v60.0/query/01gD-2000', records: range(1, 50) }),
            { state: 'marker_is_link', nextPath: 'body.nextRecordsUrl' }, 1],
        ['pages counted from 0', () => ok({ content: range(1, 20), number: 0, totalPages: 9, totalElements: 180 }), { state: 'zero_based' }, 1],
        ['a source that ignores the parameter', () => ok(range(1, 100)), { state: 'repeated', style: 'page', param: 'page' }, 2],
        ['an empty second page', slices(7, 100, (q) => (Number(q.page ?? 1) - 1) * 100, (rows) => rows), { state: 'complete', style: 'page', param: 'page' }, 3],
        ['a source that says it is everything', () => ok({ rows: range(1, 7), has_more: false }), { state: 'complete', style: 'page', param: 'page', nextPath: 'body.has_more' }, 1],
        ['a total no larger than the page', () => ok({ rows: range(1, 7), total: 7 }), { state: 'complete', style: 'page', param: 'page' }, 1],
        ['a cursor the source always names, then an empty page', (q) => ok({ rows: q.cursor === undefined ? range(1, 7) : [], next_cursor: q.cursor === undefined ? 'c1' : null }),
            { state: 'complete', style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }, 2],
        ['an empty second page that names one more', (_q, n) => ok({ rows: n === 1 ? range(1, 7) : [], next_cursor: `c${n}` }),
            { state: 'second_page_empty', style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }, 2],
        ['a second page that names the cursor it was sent', (_q, n) => ok({ rows: range(n * 10, n * 10 + 9), next_cursor: 'c1' }),
            { state: 'repeated', style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }, 2],
        ['a second page whose next cursor is no cursor', (_q, n) => ok({ rows: range(n * 10, n * 10 + 9), next_cursor: n === 1 ? 'c1' : { id: 1 } }),
            { state: 'second_page_failed', style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' }, 2],
        ['the same records again, each with a link signed anew', (_q, n) => ok(range(1, 5, (i) => rec(i, { url: `https://x.test/${i}?sig=${n}` }))), { state: 'repeated', style: 'page', param: 'page' }, 2],
        ['pages counted from 0 unsaid, with a count of pages', (_q, n) => ok({ rows: n === 1 ? range(1, 50) : [], totalPages: 2 }), { state: 'second_page_empty', style: 'page', param: 'page' }, 2],
        ['pages counted from 0 unsaid, with a total', (_q, n) => ok({ rows: n === 1 ? range(1, 50) : [], total: 80 }), { state: 'second_page_empty', style: 'page', param: 'page' }, 2],
        ['a "more" flag that stays on over an empty page', (_q, n) => ok({ rows: n === 1 ? range(1, 7) : [], has_more: true }),
            { state: 'second_page_empty', style: 'page', param: 'page', nextPath: 'body.has_more' }, 2],
        ['a second page that fails', (_q, n) => ok(n === 1 ? range(1, 7) : {}, n === 1 ? 200 : 400), { state: 'second_page_failed', style: 'page', param: 'page', sourceStatus: 400 }, 2],
    ];
    it.each(cases)('%s', async (_what, answer, paging, calls) => {
        const report = await source(answer).run();
        expect(report).toMatchObject({ outcome: 'records', calls });
        expect(report.paging).toEqual(paging);
    });

    it('tries the paging the request declares, as the pull would send it', async () => {
        const s = source(slices(250, 100, (q) => Number(q.from ?? 0), (rows) => ({ rows })));
        expect((await s.run({ paging: { style: 'offset', param: 'from' } })).paging).toEqual({ state: 'proven', style: 'offset', param: 'from' });
        expect(s.sent.map((i) => i.query)).toEqual([{ from: 0 }, { from: 100 }]);
    });

    it('a misspelt marker is named, not read as the last page', async () => {
        const s = source(slices(250, 100, (q) => Number(q.after ?? 0), (rows, next) => ({ rows, next: String(next) })));
        const report = await s.run({ paging: { style: 'cursor', param: 'after', nextPath: 'body.nxt' } });
        expect(report.paging).toEqual({ state: 'marker_missing', style: 'cursor', param: 'after', nextPath: 'body.nxt' });
        expect(report.calls).toBe(1);
    });

    it('a declared cursor that is a link cannot be sent back', async () => {
        const s = source(() => ok({ rows: range(1, 5), next: 'https://x.test/rows?t=1' }));
        expect((await s.run({ paging: { style: 'cursor', param: 'after', nextPath: 'body.next' } })).paging.state).toBe('marker_is_link');
    });

    it.each([
        ['with nothing there', { rows: range(1, 50), total: 80 }, 'marker_missing', 1],
        ['with an empty value there', { rows: range(1, 50), total: 80, nxt: null }, 'marker_missing', 1],
        ['with an empty value there and nothing to say that there is more', { rows: range(1, 50), nxt: null }, 'complete', 2],
    ])('a declared marker %s', async (_what, body, state, calls) => {
        const report = await source(() => ok(body)).run({ paging: { style: 'page', param: 'page', nextPath: 'body.nxt' } });
        expect(report).toMatchObject({ calls, paging: { state } });
    });

    it('a declared page parameter is not complete when the source counts from 0', async () => {
        const s = source((q) => { const from = Number(q.page ?? 0) * 50; return ok({ rows: range(from + 1, Math.min(from + 50, 80)), total: 80 }); });
        // Page 1 is the source's second: page 2 is empty, and the first 50 records were never seen.
        expect((await s.run({ paging: { style: 'page', param: 'page' } })).paging.state).toBe('second_page_empty');
        expect(s.sent.map((i) => i.query)).toEqual([{ page: 1 }, { page: 2 }]);
    });

    describe('from its first record on', () => {
        /** `total` records, `size` a page, counted from `base` where the parameter names one, and from the start where it does not. */
        const paged = (total: number, size: number, base = 0) => slices(total, size, (q) => (Number(q.page ?? base) - base) * size, (rows) => rows);
        const PAGE = { style: 'page', param: 'page' } as const;

        it.each<[string, (q: Rec, n: number) => Answer, Rec]>([
            ['three pages, whose last answers `page=2`', paged(250, 100), { state: 'zero_based' }],
            ['two pages, whose second answers `page=1`', paged(150, 100), { state: 'zero_based' }],
            ['one page, so that `page=1` is empty', paged(50, 100), { state: 'zero_based' }],
            ['page 1 fails', (q) => (q.page === 1 ? ok({}, 500) : paged(250, 100)(q)), { state: 'second_page_failed', sourceStatus: 500, startUnchecked: true }],
            ['page 1 is no list', (q) => (q.page === 1 ? ok({ error: 'x' }) : paged(250, 100)(q)), { state: 'second_page_failed' }],
        ])('a guessed page is not proven: %s', async (_what, answer, paging) => {
            const s = source(answer);
            const report = await s.run();
            expect(report).toMatchObject({ outcome: 'records', calls: 3 });
            expect(report.paging).toEqual({ ...PAGE, ...paging });
            expect(s.sent.map((i) => i.query)).toEqual([undefined, { page: 2 }, { page: 1 }]);
        });

        it.each<[string, (q: Rec, n: number) => Answer, Rec]>([
            ['three pages', paged(250, 100), { state: 'zero_based' }],
            ['two pages', paged(150, 100), { state: 'zero_based' }],
            ['two pages, whose answers say whether there is more', slices(150, 100, (q) => Number(q.page ?? 0) * 100, (rows, next) => ({ rows, more: next !== undefined })), { state: 'zero_based', nextPath: 'body.more' }],
            ['everything when no page is named', (q) => (q.page === undefined ? ok(range(1, 250)) : paged(250, 100)(q)), { state: 'zero_based' }],
        ])('nor is one that the request declares: %s', async (_what, answer, { nextPath, state }) => {
            const s = source(answer);
            expect((await s.run({ paging: { ...PAGE, ...(nextPath ? { nextPath } : {}) } })).paging).toEqual({ ...PAGE, state, ...(nextPath ? { nextPath } : {}) });
            expect(s.sent[s.sent.length - 1].query).toBeUndefined();
        });

        it.each<[string, (q: Rec, n: number) => Answer, 'proven' | 'complete']>([
            ['counted from 1', paged(250, 100, 1), 'proven'],
            ['everything when no page is named', (q) => (q.page === undefined ? ok(range(1, 250)) : paged(250, 100, 1)(q)), 'proven'],
            ['a page is always asked for', (q) => (q.page === undefined ? ok({}, 400) : paged(250, 100, 1)(q)), 'proven'],
            ['nothing when no page is named', (q) => (q.page === undefined ? ok([]) : paged(50, 100, 1)(q)), 'complete'],
            ['one record a page', paged(3, 1, 1), 'proven'],
        ])('a declared page is taken where nothing speaks against it: %s', async (_what, answer, state) => {
            expect((await source(answer).run({ paging: PAGE })).paging).toEqual({ ...PAGE, state });
        });

        const plainly = (without: Answer, base: number) => (q: Rec): Answer => (q.page === undefined ? without : paged(250, 100, base)(q));

        it.each<[string, Answer, Rec]>([
            ['a rate limit', ok({}, 429), { sourceStatus: 429 }],
            ['a request it waited too long for', ok({}, 408), { sourceStatus: 408 }],
            ['an error of its own', ok({}, 503), { sourceStatus: 503 }],
            ['a gateway\'s error page', new Error('connector \'shop\': the upstream answered HTTP 502 with a body that is not valid JSON'), {}],
            ['a failure with no status', { ok: false }, {}],
            ['a credential store that cannot be read', Object.assign(new Error('the store cannot be read'), { code: 'SERVICE_UNAVAILABLE' }), {}],
            ['no answer', new Error('ECONNRESET'), {}],
            ['no answer in time', new Promise<never>(() => {}), {}],
        ])('a declared page is not taken where the comparison may only have failed for now: %s', async (_what, without, status) => {
            for (const base of [0, 1]) {
                const report = await source(plainly(without, base), { waitMs: 20 }).run({ paging: PAGE });
                expect(report).toMatchObject({ outcome: 'records', records: 100, calls: 3 });
                expect(report.paging).toEqual({ ...PAGE, state: 'second_page_failed', startUnchecked: true, ...status });
            }
        });

        it('nor is a first page that looks like everything', async () => {
            const report = await source((q) => (q.page === undefined ? ok({}, 429) : paged(150, 100)(q))).run({ paging: PAGE });
            expect(report).toMatchObject({ records: 50, calls: 3, paging: { ...PAGE, state: 'second_page_failed', sourceStatus: 429 } });
        });

        it.each<[string, Answer]>([
            ['400', ok({}, 400)], ['401', ok({}, 401)], ['403', ok({}, 403)], ['404', ok({}, 404)], ['422', ok({}, 422)],
            ['input the connector refuses', Object.assign(new Error('no page'), { code: 'VALIDATION_ERROR' })],
            ['an answer that is not JSON', ok('<html>')], ['a body that cannot be parsed', new Error('connector \'shop\': the upstream answered HTTP 200 with a body that is not valid JSON')], ['no list', ok({ error: 'page is required' })], ['a list of ids', ok(['c1', 'c2'])],
        ])('a declared page is taken where the source refuses the request without it, or answers in another shape: %s', async (_what, without) => {
            expect((await source(plainly(without, 1)).run({ paging: PAGE })).paging).toEqual({ ...PAGE, state: 'proven' });
        });

        it.each<[string, number, Answer, 0 | 1, Rec]>([
            ['page 0, of a source that counts from 0', 0, ok(range(1, 100)), 0, { state: 'zero_based' }],
            ['page 0, which a source that counts from 1 answers with nothing', 1, ok([]), 0, { state: 'proven' }],
            ['page 0, which it refuses', 1, ok({}, 400), 0, { state: 'proven' }],
            ['page 0, which it reads as page 1', 1, ok(range(1, 100)), 0, { state: 'proven' }],
            ['page 0, on which it fails', 1, ok({}, 500), 0, { state: 'second_page_failed', sourceStatus: 500, startUnchecked: true }],
            ['page 1, which is compared with itself', 1, ok({}, 500), 1, { state: 'proven' }],
        ])('a source that always fails without the parameter is asked for a page in the fixed query: %s', async (_what, base, zero, fixed, paging) => {
            const s = source((q) => (q.page === 0 ? zero : plainly(ok({}, 500), base)(q)));
            expect((await s.run({ query: { page: fixed }, paging: PAGE })).paging).toEqual({ ...PAGE, ...paging });
            expect(s.sent.map((i) => i.query)).toEqual([{ page: 1 }, { page: 2 }, { page: fixed }]);
        });

        it.each<[string, Partial<ConnectorSourceTrialInput>]>([
            ['guessed', {}], ['declared', { paging: PAGE }],
            ['declared, with page 0 in the fixed query', { paging: PAGE, query: { page: 0 } }], ['declared, with page 1 there', { paging: PAGE, query: { page: 1 } }],
        ])('a source that allows two calls is told from one whose second page fails: %s', async (_what, more) => {
            const report = await source((q, n) => (n > 2 ? ok({}, 429) : paged(250, 100, 1)(q))).run(more);
            expect(report).toMatchObject({ outcome: 'records', records: 100, calls: 3 });
            expect(report.paging).toEqual({ ...PAGE, state: 'second_page_failed', sourceStatus: 429, startUnchecked: true });
            const failing = await source((q, n) => (n > 1 ? ok({}, 429) : paged(250, 100, 1)(q))).run(more);
            expect(failing.paging).toEqual({ ...PAGE, state: 'second_page_failed', sourceStatus: 429 });
        });

        describe('a slow source', () => {
            const slow = (seconds: number, base: number, more: Partial<ConnectorSourceTrialInput>) => {
                vi.useFakeTimers();
                const answered = source((q) => new Promise<never>((done) => { setTimeout(() => done(paged(250, 100, base)(q) as never), seconds * 1000); })).run(more);
                return vi.advanceTimersByTimeAsync(60_000).then(() => answered);
            };

            it.each([
                ['named', 12, 1, 'proven'], ['named', 14, 1, 'proven'], ['named', 12, 0, 'zero_based'],
                ['guessed', 12, 1, 'proven'], ['guessed', 14, 1, 'proven'], ['guessed', 12, 0, 'zero_based'],
            ] as const)('a page that is %s, %i seconds a call, counted from %i: %s', async (how, seconds, base, state) => {
                const report = await slow(seconds, base, how === 'named' ? { paging: PAGE } : {});
                expect(report).toMatchObject({ outcome: 'records', calls: 3, durationMs: seconds * 3000 });
                expect(report.paging).toEqual({ ...PAGE, state });
            });

            it('is waited for 45 seconds at most, and the two pages for 30', async () => {
                vi.useFakeTimers();
                const run = source((q) => (q.page === undefined ? new Promise<never>(() => {})
                    : new Promise<never>((done) => { setTimeout(() => done(paged(250, 100, 1)(q) as never), 14_900); }))).run({ paging: PAGE });
                await vi.advanceTimersByTimeAsync(60_000);
                expect(await run).toMatchObject({ durationMs: 44_800, paging: { state: 'second_page_failed' } });
                expect(await slow(16, 1, { paging: PAGE })).toMatchObject({ calls: 2, durationMs: 30_000, paging: { state: 'second_page_failed' } });
            });
        });

        it('a list that says it is everything stands, with its marker, once page 1 was seen to be it', async () => {
            const paging = { ...PAGE, nextPath: 'body.has_more' };
            const s = source(slices(7, 100, (q) => (Number(q.page ?? 1) - 1) * 100, (rows, next) => ({ rows, has_more: next !== undefined })));
            expect(await s.run({ paging })).toMatchObject({ calls: 2, paging: { ...paging, state: 'complete' } });
        });

        it.each([[1, 'proven'], [0, 'zero_based']] as const)('records with no field to tell them by are compared whole: counted from %i', async (base, state) => {
            const lines = range(0, 249, (n) => ({ a: n % 2, b: n }) as Rec).map(({ a, b }) => ({ a, b: Math.floor(b / 2) }));
            const s = source((q) => { const from = (Number(q.page ?? base) - base) * 100; return ok(lines.slice(from, from + 100)); });
            const report = await s.run();
            expect(report).toMatchObject({ keys: [], paging: { ...PAGE, state } });
        });

        it.each([[40, 'proven'], [60, 'zero_based']] as const)('records added while it is tested move the others along: %i of 100', async (added, state) => {
            const s = source((q, n) => {
                const now = [...(n < 3 ? [] : range(1001, 1000 + added)), ...range(1, 250)];
                const from = (Number(q.page ?? 1) - 1) * 100;
                return ok(now.slice(from, from + 100));
            });
            expect((await s.run()).paging.state).toBe(state);
        });

        it('a guessed offset is not proven by a source that holds nothing at 0', async () => {
            const s = source((q) => ok({ startIndex: 1, rows: range(1, 250).slice(Number(q.startIndex ?? 1) - 1, Number(q.startIndex ?? 1) + 99) }));
            expect(await s.run()).toMatchObject({ calls: 3, paging: { state: 'unknown', style: 'offset', param: 'startIndex' } });
            expect(s.sent.map((i) => i.query)).toEqual([undefined, { startIndex: 100 }, { startIndex: 0 }]);
        });
    });

    describe('of records with no id', () => {
        const PAGE = { style: 'page', param: 'page' } as const;
        const OFFSET = { style: 'offset', param: 'offset' } as const;
        const CURSOR = { style: 'cursor', param: 'cursor', nextPath: 'body.next_cursor' } as const;
        type Make = (n: number, call: number) => Rec;
        /** The state by a named offset, a named cursor and a guess, of `size` records a page; the same page every time where it does not page. */
        const states = async (make: Make, { pages, size = 5 }: { pages: boolean; size?: number }) => {
            const out: string[] = [];
            for (const paging of [OFFSET, CURSOR, undefined]) {
                const answer = (_q: Rec, call: number) => {
                    const from = pages ? (call - 1) * size : 0;
                    return ok({ rows: range(from + 1, from + size, (n) => make(n, call)), next_cursor: `c${call}` });
                };
                out.push((await source(answer).run(paging ? { paging } : {})).paging.state);
            }
            return out;
        };
        const on = (n: number, size: number, words: readonly string[]): string => words[(n - 1) % size];
        const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

        it.each<[string, Make]>([
            ['a signed link', (n, call) => ({ link: `https://x.test/f/${n}?sig=${call}`, file_name: `f${n}.pdf`, size: n % 3 })],
            ['a signed link, before a name with spaces', (n, call) => ({ link: `https://x.test/f/${n}?sig=${call}`, file_name: `my file ${n}.pdf` })],
            ['a signed link too long to be a key', (n, call) => ({ link: `https://x.test/f/${n}?X-Amz-Signature=${String(call).repeat(300)}&X-Amz-Date=${call}`, file_name: `my file ${n}.pdf` })],
            ['a signed link inside a list', (n, call) => ({ title: `T${n}`, files: [{ url: `/f/${n}?token=${call}` }] })],
            ['an Alibaba OSS V4 signed link', (n, call) => ({ link: `https://x.test/f/${n}?x-oss-signature=${call}&x-oss-expires=17`, file_name: `my file ${n}.pdf` })],
            ['a Tencent COS signed link', (n, call) => ({ link: `https://x.test/f/${n}?q-signature=s${call}&q-sign-time=${call}`, file_name: `my file ${n}.pdf` })],
            ['a Qiniu expiry beside its token', (n, call) => ({ link: `https://x.test/f/${n}?e=${call}&token=k` })],
            ['an Akamai token', (n, call) => ({ link: `https://x.test/f/${n}?hdnts=exp=17~hmac=${call}`, file_name: `my file ${n}.pdf` })],
            ['an Akamai __token__', (n, call) => ({ link: `https://x.test/f/${n}?__token__=${call}`, file_name: `my file ${n}.pdf` })],
            ['a camel-case access token', (n, call) => ({ link: `https://x.test/f/${n}?accessToken=${call}`, file_name: `my file ${n}.pdf` })],
            ['a camel-case auth token', (n, call) => ({ link: `https://x.test/f/${n}?authToken=${call}`, file_name: `my file ${n}.pdf` })],
            ['another text', (n, call) => ({ ticket: `t${call}-${n}`, file_name: `f${n}.pdf`, size: n % 3 })],
            ['another text, before a name with spaces', (n, call) => ({ ticket: `t${call}-${n}`, file_name: `my file ${n}.pdf` })],
            ['a number', (n, call) => ({ views: call * 100 + n, title: `T ${n}` })],
        ])('a source that does not page is not proven by what changes on every request: %s', async (_what, make) => {
            expect(await states(make, { pages: false })).toEqual(['repeated', 'repeated', 'repeated']);
        });

        it.each<[string, Make, number]>([
            ['an hour', (n) => ({ sku: `s${n}`, slot: on(n, 5, ['09:00', '10:00', '11:00', '12:00', '13:00']), price: n * 1.5 }), 5],
            ['a weekday', (n) => ({ email: `p${n}@x.test`, day: on(n, 5, DAYS), city: `City ${n}` }), 5],
            ['an hour, beside a link that names its record in the query', (n) => ({ link: `https://x.test/i?id=${n}`, slot: on(n, 5, DAYS), title: `Title ${n}` }), 5],
            ['a number', (n) => ({ file_name: `f${n}.pdf`, position: (n - 1) % 5 }), 5],
            ['a number as text', (n) => ({ file_name: `f${n}.pdf`, position: String((n - 1) % 5) }), 5],
            ['a status, two records a page', (n) => ({ title: `T${n}`, status: on(n, 2, ['open', 'closed']), amount: n }), 2],
            ['a status, three records a page', (n) => ({ title: `T${n}`, status: on(n, 3, ['open', 'closed', 'held']), amount: n }), 3],
            ['a status, one record a page', (n) => ({ title: `T${n}`, status: 'open' }), 1],
            ['a label, beside an id', (n) => ({ id: `c${n}`, line: on(n, 5, DAYS) }), 5],
            ['nothing, and the link is told by its token only', (n, call) => ({ link: `https://x.test/f?token=${call}-${n}`, file_name: `my file ${n}.pdf` }), 5],
            ['nothing, and the link is signed', (n, call) => ({ link: `https://x.test/f/${n}?sig=${call}`, file_name: `my file ${n}.pdf` }), 5],
            ['a hash in a link, beside a status that repeats', (n) => ({ link: `https://files.test/download?hash=${n}`, status: 'open' }), 2],
            ['a policy in a link, beside a status that repeats', (n) => ({ link: `https://files.test/download?policy=p${n}`, status: 'open' }), 2],
            ['st and se in a link, beside a status that repeats', (n) => ({ link: `https://files.test/download?st=2020&se=2021&id=${n}`, status: 'open' }), 2],
        ])('a source that pages is proven beside what repeats on every page: %s', async (_what, make, size) => {
            expect((await states(make, { pages: true, size })).slice(0, 2)).toEqual(['proven', 'proven']);
        });

        it.each<[string, Make]>([
            ['a short link', (n, call) => ({ link: `https://x.test/f/${n}?sig=${call}`, file_name: `f${n}.pdf` })],
            ['a short link and a name with spaces', (n, call) => ({ link: `https://x.test/f/${n}?sig=${call}`, file_name: `my file ${n}.pdf` })],
            ['a link too long to be a key', (n, call) => ({ link: `https://x.test/f/${n}?sig=${String(call).repeat(300)}`, file_name: `my file ${n}.pdf` })],
        ])('a signed link does not hide where the pages start: %s', async (_what, make) => {
            for (const [base, state] of [[1, 'proven'], [0, 'zero_based']] as const) {
                const pages = (q: Rec, call: number) => { const from = (Number(q.page ?? base) - base) * 100; return ok(range(from + 1, from + 100, (n) => make(n, call))); };
                for (const paging of [PAGE, undefined]) expect((await source(pages).run(paging ? { paging } : {})).paging).toEqual({ ...PAGE, state });
            }
        });

        it('a signed link is the last key it suggests, and one that names its record is not', async () => {
            const keys = async (query: (n: number) => string) =>
                (await source(() => ok(range(1, 5, (n) => ({ link: `https://x.test/f?${query(n)}`, file_name: `f${n}.pdf` })))).run({ paging: { style: 'none' } })).keys;
            expect(await keys((n) => `file=${n}&expires=17&signature=a${n}`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `X-Amz-Date=2&X-Amz-Signature=a${n}`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `access_token=a${n}`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `id=${n}`)).toEqual(['link', 'file_name']);
            expect(await keys((n) => `hash=a${n}`)).toEqual(['link', 'file_name']);
            expect(await keys((n) => `policy=a${n}`)).toEqual(['link', 'file_name']);
            expect(await keys((n) => `hash=a${n}&expires=17`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `st=2020&se=2021&id=${n}`)).toEqual(['link', 'file_name']);
            expect(await keys((n) => `x-oss-signature=a${n}`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `q-signature=a${n}`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `accessToken=a${n}`)).toEqual(['file_name', 'link']);
            expect(await keys((n) => `authToken=a${n}`)).toEqual(['file_name', 'link']);
        });
    });

    it('a page number that the operation declares as text cannot be sent, and is no fault', async () => {
        const inputSchema = { type: 'object', properties: { query: { type: 'object', properties: { page: { type: 'string' } } } } };
        const report = await source(() => ok({ rows: range(1, 5), page: 1 }), { provider: 'openapi', effect: 'read', inputSchema }).run();
        expect(report).toMatchObject({ outcome: 'records', calls: 1, paging: { state: 'unknown' } });
        expect(report.paging).toEqual({ state: 'unknown' });
    });

    it('tries only what an openapi operation declares', async () => {
        const query = (properties: Rec) => ({ type: 'object', properties: { query: { type: 'object', properties } } });
        const on = (properties: Rec) => source((q) => ok(range(Number(q.skip ?? 0) + 1, Number(q.skip ?? 0) + 10)), { provider: 'openapi', effect: 'read', inputSchema: query(properties) });
        expect((await on({ limit: { type: 'integer' } }).run()).paging).toEqual({ state: 'unknown' });
        expect((await on({ limit: { type: 'integer' }, skip: { type: 'integer' } }).run()).paging).toEqual({ state: 'proven', style: 'offset', param: 'skip' });
    });

    it('a declared single page is taken at its word, and not asked for twice', async () => {
        const report = await source(() => ok(range(1, 5))).run({ paging: { style: 'none' } });
        expect(report).toMatchObject({ calls: 1, paging: { state: 'not_tried', style: 'none' } });
    });
});

describe('the "changed since" parameter', () => {
    const watermark = { field: 'updated_at', param: 'since', from: stamp(90) };
    const since = (rows: Rec[], keep: (at: number, from: number) => boolean) => (q: Rec) =>
        ok(q.since === undefined ? rows : rows.filter((r) => keep(Date.parse(r.updated_at), Date.parse(String(q.since)))));

    it.each<[string, (q: Rec) => Answer, string]>([
        ['kept, by a source that sends what is on or after it', since(range(1, 100), (at, from) => at >= from), 'kept'],
        ['kept, by one that sends only what is after it', since(range(1, 100), (at, from) => at > from), 'kept'],
        ['ignored', since(range(1, 100), () => true), 'ignored'],
        ['not proven by one that matches the time exactly', since(range(1, 100), (at, from) => at === from), 'unproven'],
        ['not proven by an empty answer', () => ok([]), 'unproven'],
        ['ignored when a record has no time', () => ok([rec(95), { id: 'x', updated_at: null }]), 'ignored'],
    ])('%s', async (_what, answer, state) => {
        const s = source(answer);
        const report = await s.run({ watermark });
        expect(report).toMatchObject({ calls: 1, watermark: { state }, paging: { state: 'not_tried' } });
        expect(s.sent[0].query).toEqual({ since: stamp(90) });
    });
});
