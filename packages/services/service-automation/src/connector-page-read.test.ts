// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2, D3, D6] A connector pull reads every page `paging` declares and
 * commits once, after the last: over a real SQLite engine and the real
 * `sys_sync_run` ledger, with the read action answered by an in-memory source
 * that pages as an API does. The run over a real HTTP server is
 * `connector-pull.integration.test.ts`.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { ConnectorPullError } from './pull-refusal.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { SysSyncRun } from './sys-sync-run.object.js';

type Rec = Record<string, unknown>;
type Query = Record<string, unknown>;
type Answer = Rec;

const SYS = { isSystem: true };
const silent = { debug() {}, info() {}, warn() {}, error() {} };

const CONTACT = {
    name: 'contact',
    label: 'Contact',
    managedBy: 'synced',
    fields: {
        external_id: { name: 'external_id', label: 'External id', type: 'text' },
        name: { name: 'name', label: 'Name', type: 'text' },
        changed_at: { name: 'changed_at', label: 'Changed at', type: 'datetime' },
        seq: { name: 'seq', label: 'Sequence', type: 'number', scale: 0 },
        changed_on: { name: 'changed_on', label: 'Changed on', type: 'date' },
    },
};

const FIELDS = [
    { source: 'id', target: 'external_id' },
    { source: 'name', target: 'name' },
    { source: 'updated_at', target: 'changed_at' },
    { source: 'seq', target: 'seq' },
];

const stamp = (n: number): string => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
const rec = (n: number, extra: Rec = {}): Rec => ({ id: `c${n}`, name: `N${n}`, updated_at: stamp(n), seq: n, ...extra });
const range = (from: number, to: number): Rec[] => Array.from({ length: to - from + 1 }, (_, i) => rec(from + i));

const ok = (body: Rec): Answer => ({ status: 200, ok: true, body });
const incremental = { watermark: { field: 'updated_at', param: 'since' }, deletePolicy: 'ignore' };
const BY_PAGE = { style: 'page', param: 'page' };
const BY_OFFSET = { style: 'offset', param: 'skip' };
const BY_CURSOR = { style: 'cursor', param: 'after', nextPath: 'body.next' };

/**
 * The limit of the cases that write the most rows, up to 600 over three pulls.
 * They take under 2 s on an idle machine and up to 5.7 s on a loaded CI runner,
 * past vitest's default of 5 s. What takes the time is the writes, not a wait.
 */
const MANY_ROWS_LIMIT = 30_000;

/** A source of `rows` that answers `size` at a time, however `query` asks for a page. */
function paged(rows: () => Rec[], size = 100) {
    return (query: Query): Answer => {
        const all = rows();
        const start = query.page !== undefined ? (Number(query.page) - 1) * size : Number(query.skip ?? query.after ?? 0);
        const more = start + size < all.length;
        return ok({ items: all.slice(start, start + size), more, ...(more ? { next: String(start + size) } : {}) });
    };
}

async function onEngine(source: Rec, answer: (query: Query, call: number) => Answer, over: { mapping?: Rec; inputSchema?: Rec; provider?: string; outputSchema?: Rec; otherPackageOutputSchema?: Rec; logger?: Rec } = {}) {
    const ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    ql.registry.registerObject(CONTACT as never);
    ql.registry.registerObject(SysSyncRun as never);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const mappings = new Map<string, Rec>();
    const define = (name: string, src: Rec, extra: Rec = {}) => mappings.set(name, {
        name, targetObject: 'contact', fieldMapping: FIELDS, mode: 'upsert', upsertKey: ['external_id'],
        connectorSource: { connector: 'crm_api', action: 'list', recordsPath: 'body.items', ...src }, ...extra,
    });
    define('crm_contacts', source, over.mapping);
    const state = { answer };
    const queries: Query[] = [];
    const handler = vi.fn(async (input: Rec) => {
        queries.push({ ...(input.query as Query | undefined) });
        return state.answer((input.query ?? {}) as Query, queries.length);
    });
    const deps: ConnectorPullDeps = {
        protocol: {
            async getMetaItem({ type, name }) {
                const item = type === 'mapping' ? mappings.get(name) : type === 'object' && name === 'contact' ? CONTACT : undefined;
                return item ? { type, name, item } : undefined;
            },
            async findData({ object, query, context }) {
                const { object: _o, count: _c, ...rest } = (query ?? {}) as Rec;
                return { object, records: await ql.find(object, { ...rest, context } as never) };
            },
            async createData({ object, data, context }) { return ql.insert(object, data, { context } as never); },
            async updateData({ object, id, data, context }) { return ql.update(object, data, { where: { id }, context } as never); },
        },
        registry: {
            resolveConnectorAction: () => handler as never,
            getConnectorOrigin: () => 'declarative',
            getConnectorDegradedReason: () => undefined,
            ...(over.otherPackageOutputSchema ? { resolveConnectorInstanceFor: () => ({ status: 'instance', packageId: 'com.acme.crm' }) as const } : {}),
            getConnectorDescriptors: () => (over.otherPackageOutputSchema
                ? [['com.acme.other', over.otherPackageOutputSchema], ['com.acme.crm', over.outputSchema]] as const
                : [[undefined, over.outputSchema]] as const).map(([packageId, outputSchema]) => ({
                name: 'crm_api', ...(packageId ? { packageId } : {}), label: 'CRM', type: 'api', origin: 'declarative', state: 'ready',
                actions: [{ key: 'list', label: 'List', inputSchema: over.inputSchema, outputSchema }],
            })),
        },
        providerOf: () => over.provider ?? 'rest',
        logger: (over.logger ?? silent) as never,
        runs: new ObjectStoreSyncRunLedger(ql as never),
    };
    const pull = async (mapping = 'crm_contacts') => {
        queries.length = 0;
        const res = await pullConnectorSource(deps, { mapping, context: SYS });
        if (res.source !== 'connector') throw new Error('a connector pull was expected');
        return res;
    };
    const refused = async (): Promise<ConnectorPullError> => {
        const err = await pull().then(() => undefined, (e: unknown) => e);
        expect(err, 'the pull must refuse, not resolve').toBeInstanceOf(ConnectorPullError);
        return err as ConnectorPullError;
    };
    const rows = async (): Promise<Rec[]> => ql.find('contact', { context: SYS } as never) as never;
    /** Every position any run committed. */
    const committed = async (): Promise<unknown[]> => {
        const runs = await ql.find(SYNC_RUN_OBJECT, { where: { watermark_committed: { $null: false } }, context: SYS } as never);
        return runs.map((r: Rec) => r.watermark_committed);
    };
    const ids = async () => (await rows()).map((r) => String(r.external_id)).sort();
    const marks = async () => (await rows()).filter((r) => r._sync_deleted_at != null).map((r) => String(r.external_id)).sort();
    return { ql, deps, state, queries, handler, define, pull, refused, rows, ids, marks, committed };
}

const envelope = (e: ConnectorPullError) => [e.code, e.status, e.reason];

describe('[ADR-0153 D2] a connector pull reads every page', () => {
    it.each([
        ['page', BY_PAGE, [{ page: 1 }, { page: 2 }, { page: 3 }, { page: 4 }]],
        ['page, with a "more pages" marker', { ...BY_PAGE, nextPath: 'body.more' }, [{ page: 1 }, { page: 2 }, { page: 3 }]],
        ['offset', BY_OFFSET, [{ skip: 0 }, { skip: 100 }, { skip: 200 }, { skip: 250 }]],
        ['offset, with a "more pages" marker', { ...BY_OFFSET, nextPath: 'body.more' }, [{ skip: 0 }, { skip: 100 }, { skip: 200 }]],
        ['cursor', BY_CURSOR, [{}, { after: '100' }, { after: '200' }]],
    ])('%s: a 250-record source paged by 100 lands 250 rows', async (_name, paging, sent) => {
        const e = await onEngine({ paging }, paged(() => range(1, 250)));
        const res = await e.pull();
        expect({ pulled: res.pulled, created: res.summary.created, errors: res.summary.errors }).toEqual({ pulled: 250, created: 250, errors: 0 });
        expect(await e.rows()).toHaveLength(250);
        expect(e.queries).toEqual(sent);
    }, MANY_ROWS_LIMIT);

    it('CONTROL: with no paging declared, and under style none, one response is read', async () => {
        for (const source of [{}, { paging: { style: 'none' } }]) {
            const e = await onEngine(source, paged(() => range(1, 250)));
            expect((await e.pull()).pulled).toBe(100);
            expect(e.queries).toEqual([{}]);
        }
    });

    it('the run record adds the counts up over the pages', async () => {
        const e = await onEngine({ paging: BY_PAGE }, paged(() => range(1, 5), 2));
        await e.pull();
        const [run] = await e.ql.find(SYNC_RUN_OBJECT, { context: SYS } as never) as Rec[];
        expect([run.status, run.read_count, run.created_count, run.updated_count, run.refused_count]).toEqual(['completed', 5, 5, 0, 0]);
    });

    it('a cursor source goes on past a page with no records while it answers a new cursor', async () => {
        const e = await onEngine({ paging: BY_CURSOR }, (_q, call) => ok([
            { items: [rec(1)], next: 'a' }, { items: [], next: 'b' }, { items: [rec(2)], next: null },
        ][call - 1]!));
        expect((await e.pull()).pulled).toBe(2);
        expect(e.queries).toEqual([{}, { after: 'a' }, { after: 'b' }]);
    });

    it.each([['absent', {}], ['null', { next: null }], ['empty text', { next: '' }], ['false', { next: false }]])(
        'a next cursor that is %s ends the read', async (_name, end) => {
            const e = await onEngine({ paging: BY_CURSOR }, () => ok({ items: [rec(1)], ...end }));
            expect((await e.pull()).pulled).toBe(1);
            expect(e.handler).toHaveBeenCalledTimes(1);
        });

    it('a numeric cursor is sent as a number', async () => {
        const e = await onEngine({ paging: BY_CURSOR }, (_q, call) => ok({ items: [rec(call)], ...(call < 3 ? { next: call * 7 } : {}) }));
        await e.pull();
        expect(e.queries).toEqual([{}, { after: 7 }, { after: 14 }]);
    });

    it('newest first, records inserted while it is read: a last page that holds only records already read is not refused', async () => {
        const e = await onEngine({ paging: BY_PAGE }, (q) => ok({
            items: ({ 1: [rec(4), rec(3)], 2: [rec(2), rec(1)], 3: [rec(1)], 4: [] } as Record<number, Rec[]>)[Number(q.page)],
        }));
        expect((await e.pull()).summary.errors).toBe(0);
        expect(await e.ids()).toEqual(['c1', 'c2', 'c3', 'c4']);
    });
});

describe('[ADR-0153 D2] one commit, after the last page; the next pull starts from it', () => {
    it('a paged incremental pull commits the highest value it wrote, and the next one sends it on every page', async () => {
        const e = await onEngine({ ...incremental, paging: BY_PAGE }, paged(() => range(1, 250)));
        const first = await e.pull();
        expect(first.watermark).toEqual({ field: 'updated_at', target: 'changed_at', param: 'since', from: undefined, committed: stamp(250) });
        expect(e.queries[0]).toEqual({ page: 1 });
        e.state.answer = paged(() => [rec(3, { updated_at: stamp(300) }), rec(251)], 1);
        const second = await e.pull();
        expect(second.watermark?.from).toBe(stamp(250));
        expect(e.queries).toEqual([1, 2, 3].map((page) => ({ since: stamp(250), page })));
        expect(await e.committed()).toEqual([stamp(250), stamp(300)]);
    });

    it('a run stopped on page 2 of a newest-first list commits nothing, and the next run reads from the start and lands every record once', async () => {
        const newest = () => range(1, 250).reverse();
        const e = await onEngine({ ...incremental, paging: BY_PAGE }, (q) => (Number(q.page) === 2 ? { status: 503, ok: false } : paged(newest)(q)));
        const err = await e.refused();
        expect(envelope(err)).toEqual(['EXTERNAL_SERVICE_ERROR', 502, 'upstream_not_ok']);
        expect(await e.rows()).toHaveLength(100);
        expect(await e.committed()).toEqual([]);
        e.state.answer = paged(newest);
        const res = await e.pull();
        expect(e.queries[0]).toEqual({ page: 1 });
        expect([res.summary.created, res.summary.updated]).toEqual([150, 100]);
        expect(await e.ids()).toEqual(range(1, 250).map((r) => String(r.id)).sort());
        expect(await e.committed()).toEqual([stamp(250)]);
    });

    it('the position never moves back, and a run that wrote no row leaves it', async () => {
        const e = await onEngine({ ...incremental, paging: BY_PAGE }, paged(() => range(1, 9)));
        await e.pull();
        e.state.answer = paged(() => [rec(2)]);
        const older = await e.pull();
        expect([older.summary.updated, older.watermark?.committed]).toEqual([1, undefined]);
        e.state.answer = paged(() => []);
        expect((await e.pull()).watermark?.committed).toBeUndefined();
        expect(await e.committed()).toEqual([stamp(9)]);
        await e.pull();
        expect(e.queries[0].since).toBe(stamp(9));
    });

    it('two mappings on one target keep their own positions: neither moves the other', async () => {
        const e = await onEngine(incremental, () => ok({ items: [rec(500)] }));
        e.define('crm_east', incremental);
        await e.pull();
        e.state.answer = () => ok({ items: [rec(7)] });
        const east = await e.pull('crm_east');
        expect(e.queries).toEqual([{}]);
        expect(east.watermark?.committed).toBe(stamp(7));
    });

    it('a numeric watermark is sent back as the number it was, which an integer parameter accepts', async () => {
        const inputSchema = { type: 'object', properties: { query: { type: 'object', properties: { min: { type: 'integer' } } } } };
        const e = await onEngine({ watermark: { field: 'seq', param: 'min' }, deletePolicy: 'ignore' }, () => ok({ items: range(1, 12) }), { inputSchema });
        await e.pull();
        await e.pull();
        expect(e.queries).toEqual([{ min: 12 }]);
    });

    it('a position committed from another connector, or into another field, is not this pull\'s', async () => {
        const e = await onEngine(incremental, () => ok({ items: [rec(5)] }));
        await e.pull();
        e.define('crm_contacts', { ...incremental, watermark: { field: 'seq', param: 'since' } });
        await e.pull();
        expect(e.queries).toEqual([{}]);
        e.define('crm_contacts', { ...incremental, connector: 'crm_eu', watermark: { field: 'seq', param: 'since' } });
        await e.pull();
        expect(e.queries).toEqual([{}]);
    });

    it('a position that cannot be stored refuses the pull run_record_unavailable (503)', async () => {
        const e = await onEngine(incremental, () => ok({ items: [rec(1)] }));
        e.deps.runs!.commit = async () => { throw new Error('store down'); };
        expect(envelope(await e.refused())).toEqual(['SERVICE_UNAVAILABLE', 503, 'run_record_unavailable']);
    });
});

describe('[ADR-0153 D3] a full paged pull marks deletes only when it read to its last page', () => {
    it.each([['page', BY_PAGE], ['offset', BY_OFFSET], ['cursor', BY_CURSOR]])(
        '%s: marks a row deleted at the source, and clears it when it returns; a stopped pull marks nothing', async (_name, paging) => {
            const all = range(1, 5);
            const without = all.filter((r) => r.id !== 'c4');
            const e = await onEngine({ paging }, paged(() => all, 2));
            expect((await e.pull()).deletes).toEqual({ note: 'judged', marked: 0, cleared: 0 });

            e.state.answer = (q, call) => (call === 2 ? { status: 500, ok: false } : paged(() => without, 2)(q));
            await e.refused();
            expect(await e.marks()).toEqual([]);

            e.state.answer = paged(() => without, 2);
            expect((await e.pull()).deletes).toEqual({ note: 'judged', marked: 1, cleared: 0 });
            expect(await e.marks()).toEqual(['c4']);

            e.state.answer = paged(() => all, 2);
            expect((await e.pull()).deletes).toEqual({ note: 'judged', marked: 0, cleared: 1 });
            expect(await e.marks()).toEqual([]);
        });
});

describe('[ADR-0153 D2, D3] a full read that cannot tell whether the source has more says so, and marks nothing by absence', () => {
    const misspelt = (paging: Rec, nextPath = 'body.nxt'): Rec => ({ ...paging, nextPath });
    const UNFOUND = 'unjudged, next page marker not found';
    /** The statuses of every run so far. */
    const statuses = async (e: Awaited<ReturnType<typeof onEngine>>): Promise<unknown[]> =>
        (await e.ql.find(SYNC_RUN_OBJECT, { context: SYS } as never) as Rec[]).map((r) => r.status);
    const recording = () => {
        const warn = vi.fn();
        return { logger: { ...silent, warn } as Rec, warned: () => warn.mock.calls.map((c) => String(c[0])) };
    };

    it.each([
        ['page', BY_PAGE, 'rest', 'body.nxt'], ['offset', BY_OFFSET, 'rest', 'body.nxt'], ['cursor', BY_CURSOR, 'rest', 'body.nxt'],
        ['openapi, page', BY_PAGE, 'openapi', 'body.nxt'], ['a path whose holder is not there either', BY_CURSOR, 'rest', 'meta.paging.next'],
    ])('%s: a misspelt nextPath over 250 records keeps the first 100, ends degraded and marks none; corrected, it heals', async (_name, paging, provider, nextPath) => {
        const { logger, warned } = recording();
        const e = await onEngine({ paging }, paged(() => range(1, 250)), { logger, provider });
        await e.pull();
        expect(warned()).toEqual([]);

        e.define('crm_contacts', { paging: misspelt(paging, nextPath) });
        const cut = await e.pull();
        expect({ pulled: cut.pulled, calls: e.queries.length, deletes: cut.deletes }).toEqual({ pulled: 100, calls: 1, deletes: { note: UNFOUND, marked: 0, cleared: 0 } });
        expect(await e.marks()).toEqual([]);
        const runs = await e.ql.find(SYNC_RUN_OBJECT, { where: { deletes: UNFOUND }, context: SYS } as never) as Rec[];
        expect(runs.map((r) => [r.status, r.read_count, r.marked_deleted_count, r.failure_reason])).toEqual([['degraded', 100, 0, null]]);
        expect(warned()).toHaveLength(1);
        for (const part of ['"crm_contacts"', `"${nextPath}"`, '100 record(s)', 'no row was marked deleted']) expect(warned()[0]).toContain(part);

        e.define('crm_contacts', { paging });
        e.state.answer = paged(() => range(1, 249));
        expect((await e.pull()).deletes).toEqual({ note: 'judged', marked: 1, cleared: 0 });
        expect(await e.marks()).toEqual(['c250']);
    }, MANY_ROWS_LIMIT);

    it.each([
        ['marks deletes', {}, UNFOUND],
        ['deletePolicy: ignore', { deletePolicy: 'ignore' }, 'ignored'],
        ['a watermark, with deletePolicy: ignore', incremental, 'ignored'],
    ])('[ADR-0153 D7] %s: the run row and the pull\'s answer give one reason, naming the path; corrected, neither gives one', async (_name, source, deletes) => {
        const e = await onEngine({ ...source, paging: misspelt(BY_CURSOR) }, paged(() => range(1, 3), 2));
        const last = async (id: string | undefined) => (await e.ql.find(SYNC_RUN_OBJECT, { where: { id }, context: SYS } as never) as Rec[])[0];
        const cut = await e.pull();
        const run = await last(cut.syncRunId);
        expect(run).toMatchObject({ status: 'degraded', deletes });
        expect(cut.degradedReason).toContain('paging.nextPath "body.nxt"');
        expect(run.degraded_reason).toBe(cut.degradedReason);

        e.define('crm_contacts', { ...source, paging: BY_CURSOR });
        const whole = await e.pull();
        expect(whole.degradedReason).toBeUndefined();
        expect(await last(whole.syncRunId)).toMatchObject({ status: 'completed', degraded_reason: null });
    });

    it('no paging declared and a page of records: completed, unjudged, and a warning names the way out', async () => {
        const { logger, warned } = recording();
        const e = await onEngine({ paging: BY_PAGE }, paged(() => range(1, 250)), { logger });
        await e.pull();
        e.define('crm_contacts', {});
        const cut = await e.pull();
        expect([cut.pulled, cut.deletes]).toEqual([100, { note: 'unjudged, no paging declared', marked: 0, cleared: 0 }]);
        expect(await e.marks()).toEqual([]);
        const runs = await e.ql.find(SYNC_RUN_OBJECT, { where: { deletes: 'unjudged, no paging declared' }, context: SYS } as never) as Rec[];
        expect(runs.map((r) => r.status)).toEqual(['completed']);
        expect(warned()).toHaveLength(1);
        for (const part of ['"crm_contacts"', 'declares no connectorSource.paging', "paging: { style: 'none' }"]) expect(warned()[0]).toContain(part);
    });

    it.each([['no paging declared', {}], ['a nextPath', { paging: BY_CURSOR }]])('CONTROL: a source with no records, %s: completed, with no warning', async (_name, source) => {
        const { logger, warned } = recording();
        const e = await onEngine(source, () => ok({ items: [] }), { logger });
        expect((await e.pull()).pulled).toBe(0);
        expect(await statuses(e)).toEqual(['completed']);
        expect(warned()).toEqual([]);
    });

    it.each([['null', null], ['false', false], ['empty text', '']])('CONTROL: a marker that is %s on the only page is there: the read is complete and judges deletions', async (_name, end) => {
        const { logger, warned } = recording();
        for (const paging of [BY_CURSOR, { ...BY_PAGE, nextPath: 'body.next' }]) {
            const all = range(1, 3);
            const e = await onEngine({ paging }, () => ok({ items: all, next: end }), { logger });
            await e.pull();
            all.pop();
            expect((await e.pull()).deletes).toEqual({ note: 'judged', marked: 1, cleared: 0 });
            expect(await e.marks()).toEqual(['c3']);
            expect(await statuses(e)).toEqual(['completed', 'completed']);
        }
        expect(warned()).toEqual([]);
    });

    it.each([['short', 250, 'c250'], ['full', 200, 'c200']])('CONTROL: a marker found on the first page and left out of a %s last page: the read is complete and judges deletions', async (_name, size, gone) => {
        const { logger, warned } = recording();
        const all = range(1, size);
        const e = await onEngine({ paging: BY_CURSOR }, paged(() => all), { logger });
        await e.pull();
        all.pop();
        expect((await e.pull()).deletes).toEqual({ note: 'judged', marked: 1, cleared: 0 });
        expect(await e.marks()).toEqual([gone]);
        expect(warned()).toEqual([]);
    }, MANY_ROWS_LIMIT);

    it('with a watermark: it commits no position, so the corrected mapping reads the records it never saw', async () => {
        const { logger, warned } = recording();
        const e = await onEngine({ ...incremental, paging: misspelt(BY_CURSOR) }, paged(() => range(1, 250).reverse()), { logger });
        expect((await e.pull()).watermark?.committed).toBeUndefined();
        expect(await statuses(e)).toEqual(['degraded']);
        expect(await e.committed()).toEqual([]);
        expect(warned()[0]).toContain('no read position was stored');

        e.define('crm_contacts', { ...incremental, paging: BY_CURSOR });
        expect((await e.pull()).pulled).toBe(250);
        expect(await e.rows()).toHaveLength(250);
        expect(await e.committed()).toEqual([stamp(250)]);
    });

    it('CONTROL: a later incremental pull reads one page with no marker, as many sources answer: completed and committed', async () => {
        const { logger, warned } = recording();
        const e = await onEngine({ ...incremental, paging: BY_CURSOR }, paged(() => range(1, 250)), { logger });
        await e.pull();
        e.state.answer = () => ok({ items: [rec(251)] });
        const later = await e.pull();
        expect([later.watermark?.from, later.watermark?.committed]).toEqual([stamp(250), stamp(251)]);
        expect(warned()).toEqual([]);
    });
});

describe('[ADR-0153 D2] a read that would never end is refused, and commits nothing', () => {
    const NOT_ADVANCING = ['INTEGRATION_ERROR', 502, 'paging_not_advancing'];

    it.each([['the same cursor twice', ['a', 'a']], ['a cursor sent earlier (a, b, a)', ['a', 'b', 'a']]])(
        '%s is paging_cursor_repeated', async (_name, cursors) => {
            const e = await onEngine({ ...incremental, paging: BY_CURSOR }, (_q, call) => ok({ items: [rec(call)], next: cursors[(call - 1) % cursors.length] }));
            expect(envelope(await e.refused())).toEqual(['INTEGRATION_ERROR', 502, 'paging_cursor_repeated']);
            expect(e.handler).toHaveBeenCalledTimes(cursors.length);
            expect(await e.committed()).toEqual([]);
        });

    it.each([['an object', { href: '/x' }], ['true', true]])('%s at nextPath is no cursor: paging_cursor_invalid', async (_name, next) => {
        const e = await onEngine({ ...incremental, paging: BY_CURSOR }, () => ok({ items: [rec(1)], next }));
        expect(envelope(await e.refused())).toEqual(['INTEGRATION_ERROR', 502, 'paging_cursor_invalid']);
        expect(e.handler).toHaveBeenCalledTimes(1);
        expect(await e.committed()).toEqual([]);
    });

    it.each([['page', BY_PAGE], ['offset', BY_OFFSET]])('%s: a source that ignores the parameter is refused on its second answer, naming nextPath', async (_name, paging) => {
        const e = await onEngine({ ...incremental, paging }, () => ok({ items: range(1, 3) }));
        const err = await e.refused();
        expect(envelope(err)).toEqual(NOT_ADVANCING);
        expect(err.message).toContain('paging.nextPath');
        expect(e.handler).toHaveBeenCalledTimes(2);
        expect(await e.committed()).toEqual([]);
    });

    it('cursor: a source that ignores the parameter but mints a new cursor each time is refused on its second answer', async () => {
        const e = await onEngine({ ...incremental, paging: BY_CURSOR }, (_q, call) => ok({ items: range(1, 3), next: `k${call}` }));
        const err = await e.refused();
        expect(envelope(err)).toEqual(NOT_ADVANCING);
        expect(err.message).not.toContain('nextPath');
        expect(e.handler).toHaveBeenCalledTimes(2);
        expect(await e.committed()).toEqual([]);
    });

    it('cursor: the refusal of a repeated page names the query parameter, not the cursor it was sent', async () => {
        const e = await onEngine({ paging: BY_CURSOR }, (_q, call) => ok({ items: range(1, 3), next: `cursor-text-${call}` }));
        const err = await e.refused();
        expect(envelope(err)).toEqual(NOT_ADVANCING);
        expect(e.queries[1].after).toBe('cursor-text-1');
        expect(err.message).not.toContain('cursor-text');
        expect(err.message).toContain("query parameter 'after'");
        expect(JSON.stringify(await e.ql.find(SYNC_RUN_OBJECT, { context: SYS } as never))).not.toContain('cursor-text');
    });

    it('CONTROL: a cursor over a change feed may send a record again, changed in between', async () => {
        const e = await onEngine({ ...incremental, paging: BY_CURSOR },
            (_q, call) => ok({ items: [rec(1, { updated_at: stamp(call) })], ...(call < 3 ? { next: `k${call}` } : {}) }));
        expect((await e.pull()).pulled).toBe(3);
    });

    it('the pages are compared by match key: a repeated page is seen though another field moved', async () => {
        const e = await onEngine({ paging: BY_PAGE }, (_q, call) => ok({ items: [rec(1, { name: `read ${call}` })] }));
        expect(envelope(await e.refused())).toEqual(NOT_ADVANCING);
    });

    it.each([['page', BY_PAGE], ['offset', BY_OFFSET]])('%s: a page with no records whose marker says there are more is refused', async (_name, paging) => {
        const e = await onEngine({ ...incremental, paging: { ...paging, nextPath: 'body.more' } }, (_q, call) => ok({ items: call === 1 ? [rec(1)] : [], more: true }));
        expect(envelope(await e.refused())).toEqual(NOT_ADVANCING);
        expect(await e.committed()).toEqual([]);
    });
});

describe('[ADR-0153 D2] the committed position never passes the instant the read began', () => {
    afterEach(() => { vi.useRealTimers(); });
    const T0 = Date.UTC(2026, 5, 1, 10, 0, 0);
    const minute = (n: number): string => new Date(T0 + n * 60_000).toISOString();
    const rows = (...changed: Array<[string, number]>): Rec[] => changed.map(([id, n]) => ({ id, name: `${id}@${n}`, updated_at: minute(n), seq: 1000 + n }));
    /**
     * Lists by id, one record a page. While page 1 is on its way back, `c1`
     * (already read) changes at minute 5 and `c2` (not yet read) at minute 8.
     */
    function changedWhileRead() {
        vi.useFakeTimers({ now: T0, toFake: ['Date'] });
        const source = { rows: rows(['c1', -60], ['c2', -30]) };
        let changed = false;
        const answer = (query: Query): Answer => {
            const since = query.since === undefined ? '' : String(query.since);
            const all = source.rows.filter((r) => String(r.updated_at) > since);
            const body = paged(() => all, 1)(query);
            if (!changed) {
                changed = true;
                vi.setSystemTime(T0 + 10 * 60_000);
                source.rows = rows(['c1', 5], ['c2', 8]);
            }
            return body;
        };
        return { source, answer };
    }

    it.each([['cursor', BY_CURSOR], ['page', BY_PAGE], ['offset', BY_OFFSET]])(
        '%s: a record changed after its page was read is read by the next pull', async (_name, paging) => {
            const e = await onEngine({ ...incremental, paging }, changedWhileRead().answer);
            const first = await e.pull();
            expect((await e.rows()).map((r) => r.name).sort()).toEqual(['c1@-60', 'c2@8']);
            expect(first.watermark?.committed).toBe(minute(0));
            await e.pull();
            expect(e.queries[0].since).toBe(minute(0));
            expect((await e.rows()).map((r) => r.name).sort()).toEqual(['c1@5', 'c2@8']);
        });

    it('with no paging: a value past the call commits the instant of the call', async () => {
        vi.useFakeTimers({ now: T0, toFake: ['Date'] });
        const e = await onEngine(incremental, () => ok({ items: rows(['c1', -60], ['c2', 3]) }));
        expect((await e.pull()).watermark?.committed).toBe(minute(0));
    });

    it('a source that stamps whole seconds: a change made later in the second the read began in is read by the next pull', async () => {
        vi.useFakeTimers({ now: T0 + 500, toFake: ['Date'] });
        let source = rows(['c1', -60], ['c2', -30]);
        const e = await onEngine({ ...incremental, paging: BY_CURSOR }, (query) => {
            const body = paged(() => source.filter((r) => query.since === undefined || String(r.updated_at) >= String(query.since)), 1)(query);
            // `c1` changes at T0 + 700 ms, after its page was read, and is stamped T0.
            source = rows(['c1', 0], ['c2', 8]);
            return body;
        });
        expect((await e.pull()).watermark?.committed).toBe(minute(0));
        await e.pull();
        expect((await e.rows()).map((r) => r.name).sort()).toEqual(['c1@0', 'c2@8']);
    });

    it('CONTROL: a highest value at or below the start of the read is committed as it is', async () => {
        vi.useFakeTimers({ now: T0, toFake: ['Date'] });
        const e = await onEngine(incremental, () => ok({ items: rows(['c1', -60], ['c2', -1]) }));
        expect((await e.pull()).watermark?.committed).toBe(minute(-1));
    });

    it('a ceiling at or below the position the run started from commits nothing', async () => {
        vi.useFakeTimers({ now: T0, toFake: ['Date'] });
        const e = await onEngine(incremental, () => ok({ items: rows(['c1', 0]) }));
        expect((await e.pull()).watermark?.committed).toBe(minute(0));
        e.state.answer = () => ok({ items: rows(['c1', 9]) });
        const second = await e.pull();
        expect([second.summary.updated, second.watermark?.committed]).toEqual([1, undefined]);
        expect(await e.committed()).toEqual([minute(0)]);
    });

    it('a date target takes the day the read began', async () => {
        vi.useFakeTimers({ now: T0, toFake: ['Date'] });
        const e = await onEngine({ watermark: { field: 'day', param: 'since' }, deletePolicy: 'ignore' },
            () => ok({ items: [{ id: 'c1', day: '2026-05-30' }, { id: 'c2', day: '2026-06-02' }] }),
            { mapping: { fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'day', target: 'changed_on' }] } });
        expect((await e.pull()).watermark?.committed).toBe('2026-06-01');
    });

    it('a number has no clock to be compared with: the highest value is committed', async () => {
        const e = await onEngine({ watermark: { field: 'seq', param: 'min' }, deletePolicy: 'ignore', paging: BY_CURSOR }, changedWhileRead().answer);
        expect((await e.pull()).watermark?.committed).toBe(1008);
    });
});

describe('[ADR-0153 D2] a re-read stretch: a pull starts below the committed position, which never moves back', () => {
    const DAY = (n: number): string => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
    /** One kind of position: the field, how the n-th record is stamped, and a stretch that reaches three stamps down. */
    interface Kind { field: string; mapped: Rec[]; value: (n: number) => string | number; stretch: Rec; from: string | number }
    const KINDS: Array<[string, Kind]> = [
        ['a date-time', { field: 'updated_at', mapped: FIELDS, value: stamp, stretch: { rereadSeconds: 3 }, from: stamp(7) }],
        ['a date, in whole days', {
            field: 'day', mapped: [{ source: 'id', target: 'external_id' }, { source: 'day', target: 'changed_on' }], value: DAY,
            stretch: { rereadSeconds: 2 * 86_400 + 600 }, from: DAY(7),
        }],
        ['a number', { field: 'seq', mapped: FIELDS, value: (n) => n, stretch: { rereadAmount: 3 }, from: 7 }],
    ];
    const runs = async (e: Awaited<ReturnType<typeof onEngine>>): Promise<Rec[]> =>
        e.ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'asc' }], context: SYS } as never) as never;
    /** A source that filters as an API does, `since` included, and counts what it sent. */
    async function filtering(kind: Kind, stretch: Rec, first: number[]) {
        const row = (n: number): Rec => ({ ...rec(n), [kind.field]: kind.value(n) });
        const source = { rows: first.map(row) };
        const e = await onEngine({ watermark: { field: kind.field, param: 'since', ...stretch }, deletePolicy: 'ignore', paging: BY_PAGE },
            (query) => paged(() => source.rows.filter((r) => query.since === undefined || (r[kind.field] as string | number) >= (query.since as string | number)))(query),
            { mapping: { fieldMapping: kind.mapped } });
        return { e, source, row };
    }

    it.each(KINDS)('%s: a record stamped below the position and visible only after the read is found by the next pull', async (_name, kind) => {
        const { e, source, row } = await filtering(kind, kind.stretch, [1, 5, 10]);
        expect((await e.pull()).watermark?.committed).toBe(kind.value(10));
        source.rows.push(row(8));
        const next = await e.pull();
        expect(e.queries[0].since).toBe(kind.from);
        // c10 is read again: it updates its one copy, and c5 lies past the stretch.
        expect([next.pulled, next.summary.created, next.summary.updated]).toEqual([2, 1, 1]);
        expect(await e.ids()).toEqual(['c1', 'c10', 'c5', 'c8']);
        // Only rows of the stretch were written, so nothing is stored, and the position stays.
        expect(next.watermark).toMatchObject({ from: kind.from });
        expect(next.watermark?.committed).toBeUndefined();
        expect((await runs(e)).map((r) => [r.watermark_from, r.watermark_committed, Boolean(r.holds_position)])).toEqual([
            [null, String(kind.value(10)), true], [String(kind.from), null, false],
        ]);
        await e.pull();
        expect(e.queries[0].since).toBe(kind.from);
        expect(await e.rows()).toHaveLength(4);
    });

    it.each(KINDS)('CONTROL: %s: without the setting it is missed, and no run says so', async (_name, kind) => {
        const { e, source, row } = await filtering(kind, {}, [1, 5, 10]);
        await e.pull();
        source.rows.push(row(8));
        const next = await e.pull();
        expect(e.queries[0].since).toBe(kind.value(10));
        expect([next.pulled, next.summary.created]).toEqual([1, 0]);
        expect(await e.ids()).toEqual(['c1', 'c10', 'c5']);
        expect((await runs(e)).map((r) => r.status)).toEqual(['completed', 'completed']);
    });

    it('a newer record moves the position on, and the next pull reads the stretch below the new one', async () => {
        const { e, source, row } = await filtering(KINDS[2]![1], { rereadAmount: 3 }, [1, 10]);
        await e.pull();
        source.rows.push(row(9), row(20));
        expect((await e.pull()).watermark).toMatchObject({ from: 7, committed: 20 });
        await e.pull();
        expect(e.queries[0].since).toBe(17);
    });

    it('a first pull has no position to start below: no starting point is sent', async () => {
        const { e } = await filtering(KINDS[0]![1], { rereadSeconds: 3 }, [1]);
        expect((await e.pull()).watermark?.from).toBeUndefined();
        expect(e.queries[0]).toEqual({ page: 1 });
    });

    it('a stretch longer than time is spelled starts at the first day a date can be', async () => {
        const { e } = await filtering(KINDS[0]![1], { rereadSeconds: Number.MAX_SAFE_INTEGER }, [1]);
        await e.pull();
        await e.pull();
        expect(e.queries[0].since).toBe('0001-01-01T00:00:00.000Z');
    });

    it('a row refused inside the stretch is asked for again, and leaves the open list when it is written', async () => {
        const { e, source, row } = await filtering(KINDS[2]![1], { rereadAmount: 3 }, []);
        source.rows = [{ ...row(9), updated_at: 'not a date' }, row(10)];
        expect((await e.pull()).summary.errors).toBe(1);
        source.rows = [row(9), row(10)];
        const next = await e.pull();
        expect([next.summary.created, next.openRefused]).toEqual([1, undefined]);
        // The run that holds the position holds the list, and it is empty now.
        expect((await runs(e)).map((r) => [r.status, r.open_refused_rows ?? null, Boolean(r.holds_position)]))
            .toEqual([['degraded', null, true], ['completed', null, false]]);
    });

    it.each([
        ['both keys', { field: 'seq', rereadSeconds: 5, rereadAmount: 5 }, /states both rereadSeconds and rereadAmount/],
        ['seconds on a number', { field: 'seq', rereadSeconds: 5 }, /target field 'seq', of type 'number'\. Write rereadAmount/],
        ['an amount on a date-time', { field: 'updated_at', rereadAmount: 5 }, /target field 'changed_at', of type 'datetime'\. Write rereadSeconds/],
        ['seconds on a text', { field: 'name', rereadSeconds: 5 }, /which a pull keeps as text/],
        ['an amount on a text', { field: 'name', rereadAmount: 5 }, /which a pull keeps as text/],
        ['a value no parse saw', { field: 'seq', rereadAmount: '5' }, /is "5", and it is a positive whole number/],
    ])('%s refuses the pull reread_unhonourable (400) before the action is called', async (_name, watermark, sentence) => {
        const e = await onEngine({ ...incremental, watermark: { param: 'since', ...watermark } }, () => ok({ items: [rec(1)] }));
        const err = await e.refused();
        expect(envelope(err)).toEqual(['VALIDATION_ERROR', 400, 'reread_unhonourable']);
        expect(err.message).toMatch(sentence);
        expect(e.handler).not.toHaveBeenCalled();
        expect((await runs(e)).map((r) => [r.status, r.failure_reason])).toEqual([['failed', 'reread_unhonourable']]);
    });
});

describe('[ADR-0153 D6] source_watermark_missing: a record with no watermark value refuses an incremental pull', () => {
    it.each([['absent', undefined], ['null', null], ['blank', ' ']])('%s, on page 2: refused before that page is written, nothing committed', async (_name, updated_at) => {
        const e = await onEngine({ ...incremental, paging: BY_PAGE }, paged(() => [rec(1), rec(2), rec(3), rec(4, { updated_at })], 2));
        const err = await e.refused();
        expect(envelope(err)).toEqual(['INTEGRATION_ERROR', 502, 'source_watermark_missing']);
        expect(await e.ids()).toEqual(['c1', 'c2']);
        expect(await e.committed()).toEqual([]);
    });

    it('with no paging declared too', async () => {
        const e = await onEngine(incremental, () => ok({ items: [rec(1), { id: 'c2' }] }));
        expect(envelope(await e.refused())).toEqual(['INTEGRATION_ERROR', 502, 'source_watermark_missing']);
        expect(await e.ids()).toEqual([]);
    });

    it('CONTROL: a full pull does not judge it', async () => {
        const e = await onEngine({ paging: BY_PAGE }, paged(() => [rec(1), { id: 'c2' }]));
        expect((await e.pull()).summary.created).toBe(2);
    });
});

describe('a paging declaration no pull could honour is refused before the action is called', () => {
    it.each([
        ['page', BY_PAGE], ['offset', BY_OFFSET], ['cursor (sent from page 2 on)', BY_CURSOR],
    ])('%s: a parameter the action does not declare is input_schema_mismatch (400), naming it', async (_name, paging) => {
        const inputSchema = { type: 'object', properties: { query: { type: 'object', properties: { limit: { type: 'integer' } } } } };
        const e = await onEngine({ paging }, paged(() => range(1, 3)), { inputSchema });
        const err = await e.refused();
        expect(envelope(err)).toEqual(['VALIDATION_ERROR', 400, 'input_schema_mismatch']);
        expect(err.message).toContain(`paging parameter '${paging.param}'`);
        expect(e.handler).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown style', { style: 'link', param: 'p' }], ['no param', { style: 'page' }],
        ['a cursor with no nextPath', { style: 'cursor', param: 'after' }], ['no block at all', 'page'],
    ])('a stored block no parse saw, %s: paging_unhonourable (400)', async (_name, paging) => {
        const e = await onEngine({ paging }, paged(() => range(1, 3)));
        expect(envelope(await e.refused())).toEqual(['VALIDATION_ERROR', 400, 'paging_unhonourable']);
        expect(e.handler).not.toHaveBeenCalled();
    });

    it('paging.param and watermark.param naming one parameter: paging_unhonourable (400), naming it', async () => {
        const e = await onEngine({ ...incremental, paging: { ...BY_CURSOR, param: 'since' } }, paged(() => range(1, 3)));
        const err = await e.refused();
        expect(envelope(err)).toEqual(['VALIDATION_ERROR', 400, 'paging_unhonourable']);
        expect(err.message).toContain("'since'");
        expect(e.handler).not.toHaveBeenCalled();
    });

    it.each([['paged', { paging: BY_PAGE }], ['incremental', incremental]])(
        'a stored %s mapping in mode insert would copy every record again: write_mode_unhonourable (400)', async (_name, source) => {
            const e = await onEngine(source, paged(() => range(1, 3)), { mapping: { mode: 'insert' } });
            expect(envelope(await e.refused())).toEqual(['VALIDATION_ERROR', 400, 'write_mode_unhonourable']);
            expect(e.handler).not.toHaveBeenCalled();
        });

    it('an input.query that is no object cannot take the parameter: input_query_not_object (400)', async () => {
        const e = await onEngine({ paging: BY_PAGE, input: { query: 'limit=5' } }, paged(() => range(1, 3)));
        expect(envelope(await e.refused())).toEqual(['VALIDATION_ERROR', 400, 'input_query_not_object']);
    });
});

describe('[ADR-0153 D6] drift: a mapped source field the source no longer sends refuses the pull', () => {
    const { seq: _seq, ...noSeq } = rec(0);
    const without = (n: number): Rec => ({ ...noSeq, id: `c${n}`, updated_at: stamp(n) });
    const GONE = ['INTEGRATION_ERROR', 502, 'source_column_missing'];
    const full = { paging: BY_PAGE };
    const drifts = async (e: Awaited<ReturnType<typeof onEngine>>): Promise<unknown[]> =>
        (await e.ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'asc' }], context: SYS } as never)).map((r: Rec) => r.drift ?? null);

    it('absent from every record of a full paged pull: refused after the last page, with no row written or marked; restored, it heals', async () => {
        const e = await onEngine(full, paged(() => range(1, 5), 2));
        await e.pull();
        const before = await e.rows();
        e.state.answer = paged(() => [2, 3, 4, 5, 6].map((n) => ({ ...without(n), name: 'moved' })), 2);
        const err = await e.refused();
        expect(envelope(err)).toEqual(GONE);
        for (const part of ["'seq'", '5 record(s)', 'crm_api.list']) expect(err.message).toContain(part);
        expect(await e.rows()).toEqual(before);
        expect(await e.marks()).toEqual([]);
        e.state.answer = paged(() => range(2, 6), 2);
        expect((await e.pull()).drift).toBe('judged');
        expect([await e.ids(), await e.marks()]).toEqual([['c1', 'c2', 'c3', 'c4', 'c5', 'c6'], ['c1']]);
        expect(await drifts(e)).toEqual(['judged', null, 'judged']);
    });

    it('CONTROL: absent on the first pages and carried by the last record is row data: every page is written, in order', async () => {
        const e = await onEngine(full, paged(() => [without(1), without(2), without(3), without(4), rec(5)], 2));
        const res = await e.pull();
        expect([res.pulled, res.summary.created, res.drift]).toEqual([5, 5, 'judged']);
        expect(await e.ids()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    });

    it('CONTROL: a key sent as null is still sent', async () => {
        const e = await onEngine(full, paged(() => [rec(1, { seq: null })]));
        expect((await e.pull()).drift).toBe('judged');
    });

    it('a pull that fails while pages are held back says nothing was written', async () => {
        const e = await onEngine(full, (q) => (Number(q.page) === 2 ? { status: 503, ok: false } : ok({ items: [without(1)], more: true })));
        const err = await e.refused();
        expect(envelope(err)).toEqual(['EXTERNAL_SERVICE_ERROR', 502, 'upstream_not_ok']);
        expect(err.message).toContain('stopped at page 2, and nothing was written');
        expect(await e.rows()).toEqual([]);
    });

    it('the first pull of an incremental source reads the full set and is judged; a later one is not, and says so', async () => {
        const e = await onEngine(incremental, () => ok({ items: [without(1)] }));
        expect(envelope(await e.refused())).toEqual(GONE);
        expect(await e.committed()).toEqual([]);
        e.state.answer = () => ok({ items: [rec(1)] });
        await e.pull();
        e.state.answer = () => ok({ items: [without(2)] });
        const later = await e.pull();
        expect([later.summary.created, later.drift]).toEqual([1, 'unjudged, incremental pull']);
        expect(await drifts(e)).toEqual([null, 'judged', 'unjudged, incremental pull']);
    });

    it('no record at all: nothing is judged', async () => {
        const e = await onEngine(full, () => ok({ items: [] }));
        expect((await e.pull()).drift).toBe('unjudged, no rows read');
    });

    it('[#31810] the field that fills the match key stays a row error on every record', async () => {
        const e = await onEngine(full, paged(() => [1, 2].map((n) => ({ ...rec(n), id: undefined })).map(({ id: _id, ...r }) => r)));
        const res = await e.pull();
        expect([res.summary.errors, res.drift]).toEqual([2, 'judged']);
    });

    it('a dotted source name is one key, and the refusal says so', async () => {
        const e = await onEngine(full, paged(() => [rec(1, { owner: { name: 'Ada' } })]),
            { mapping: { fieldMapping: [...FIELDS.filter((f) => f.target !== 'name'), { source: 'owner.name', target: 'name' }] } });
        expect((await e.refused()).message).toContain('never a path');
    });

    describe('at most 10000 records are held', () => {
        afterEach(() => { vi.useRealTimers(); });
        const PER_PAGE = 4_000;
        /** `pages` pages of `size` records without `seq`, but for the last record of page `seenOn`. */
        const big = (pages: number, seenOn = 0, size = PER_PAGE) => (q: Query) => {
            const number = Number(q.page);
            const items = number > pages ? [] : Array.from({ length: size }, (_, i) => ({
                id: `${number}-${i}`, updated_at: stamp(1), name: 'n', ...(number === seenOn && i === size - 1 ? { seq: 7 } : {}),
            }));
            return ok({ items });
        };
        const pagesAsked = (e: Awaited<ReturnType<typeof onEngine>>) => e.handler.mock.calls.map(([input]) => Number((input as { query: Rec }).query.page));
        const warned = () => {
            const warns: string[] = [];
            return { logger: { ...silent, warn: (m: string) => { warns.push(m); } }, held: () => warns.filter((m) => m.includes('holds at most')) };
        };

        it('a field no record carries: read to the end, refused, nothing written, one warning naming the mapping and the field', async () => {
            const w = warned();
            const e = await onEngine({ paging: BY_PAGE }, big(5), { logger: w.logger });
            const err = await e.refused();
            expect(envelope(err)).toEqual(GONE);
            expect((err as Error).message).toContain(String(5 * PER_PAGE));
            expect(await e.rows()).toEqual([]);
            expect(pagesAsked(e)).toEqual([1, 2, 3, 4, 5, 6]);
            expect(w.held()).toHaveLength(1);
            for (const part of ['"crm_contacts"', "'seq'"]) expect(w.held()[0]).toContain(part);
        });

        it('a field first carried past them: the source is read again from its start, and every record is written once', async () => {
            const w = warned();
            // The second read is served short pages, so that the test writes few rows.
            const e = await onEngine({ paging: BY_PAGE }, (q, call) => big(4, 4, call <= 4 ? PER_PAGE : 5)(q), { logger: w.logger });
            const res = await e.pull();
            expect(pagesAsked(e)).toEqual([1, 2, 3, 4, 1, 2, 3, 4, 5]);
            expect([res.pulled, res.summary.created, res.summary.updated, res.drift]).toEqual([20, 20, 0, 'judged']);
            expect(w.held()).toHaveLength(1);
        });

        it('the source changes between the two reads: the position stays at or before the first read, so the next pull asks for the change', async () => {
            // The clock is held, or a whole second passing between a clock read here
            // and the pull's own would decide the case. The first read is made at
            // T0 + 986 ms. As its last page is answered the clock moves on 30 ms, so
            // the second read begins in the next whole second.
            const T0 = Date.UTC(2026, 5, 1, 10, 0, 0);
            const [moved, later] = [1_016, 3_600_000].map((ms) => new Date(T0 + ms).toISOString());
            vi.useFakeTimers({ now: T0 + 986, toFake: ['Date'] });
            const w = warned();
            // The second read does not hold `c2`, which changed after the first one
            // saw it, and does hold a record changed later still.
            const e = await onEngine({ paging: BY_PAGE, ...incremental }, (q, call) => {
                if (call === 4) vi.setSystemTime(T0 + 1_016);
                if (call <= 4) return big(4, 4)(q);
                return ok({ items: Number(q.page) === 1 ? [rec(1), rec(3, { updated_at: later })] : [] });
            }, { logger: w.logger });
            expect((await e.pull()).summary.created).toBe(2);
            expect(w.held()).toHaveLength(1);
            // The whole second the FIRST read began in, not the second read's.
            const position = new Date(T0).toISOString();
            expect(await e.committed()).toEqual([position]);
            e.state.answer = (q) => ok({ items: Number(q.page) === 1 ? [rec(2, { updated_at: moved })] : [] });
            await e.pull();
            expect(e.queries[0]!.since).toBe(position);
        });

        it('CONTROL: a field first carried within them: read once, written, no warning', async () => {
            const w = warned();
            const e = await onEngine({ paging: BY_PAGE }, big(2, 2, 50), { logger: w.logger });
            expect((await e.pull()).summary.created).toBe(100);
            expect(pagesAsked(e)).toEqual([1, 2, 3]);
            expect(w.held()).toEqual([]);
        });
    });

    describe('an openapi operation is judged by the response its document declares, before the call', () => {
        const record = (names: string[], extra: Rec = {}): Rec => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, {}])), ...extra });
        const body = (items: Rec, extra: Rec = {}): Rec => ({ type: 'object', properties: { items: { type: 'array', items } }, ...extra });
        const ALL = ['id', 'name', 'updated_at', 'seq'];
        const LESS = ['id', 'name', 'updated_at'];

        it.each([['a full pull', full], ['an incremental one', incremental]])('%s: a field it does not declare refuses, and the source is not called', async (_name, source) => {
            const over = { provider: 'openapi', outputSchema: body(record(ALL)) };
            const e = await onEngine(source, paged(() => range(1, 3)), over);
            expect((await e.pull()).drift).toBe('judged');
            const [before, calls] = [await e.rows(), e.handler.mock.calls.length];
            over.outputSchema = body(record(LESS));
            const err = await e.refused();
            expect(envelope(err)).toEqual(GONE);
            for (const part of ["'seq'", 'body.items', 'OpenAPI document']) expect(err.message).toContain(part);
            expect(e.handler).toHaveBeenCalledTimes(calls);
            expect(await e.rows()).toEqual(before);
            over.outputSchema = body(record(ALL));
            expect((await e.pull()).drift).toBe('judged');
        });

        it('the document no longer declares deletedField: refused before the call, and the marks stay', async () => {
            const over = { provider: 'openapi', outputSchema: body(record([...ALL, 'archived'])) };
            const e = await onEngine({ ...full, deletedField: 'archived' }, paged(() => [rec(1, { archived: true }), rec(2)]), over);
            // Declared, a flag left out of the records is an ordinary "not deleted".
            e.state.answer = paged(() => [rec(1), rec(2)]);
            expect((await e.pull()).source === 'connector' && (await e.pull()).deletes).toMatchObject({ note: 'judged' });
            e.state.answer = paged(() => [rec(1, { archived: true }), rec(2)]);
            await e.pull();
            expect(await e.marks()).toEqual(['c1']);
            const calls = e.handler.mock.calls.length;
            over.outputSchema = body(record(ALL));
            const err = await e.refused();
            expect(envelope(err)).toEqual(GONE);
            for (const part of ["'archived' (the deletedField)", 'live again', "deletePolicy: 'ignore'"]) expect(err.message).toContain(part);
            expect(err.message).not.toContain('fieldMapping');
            expect(e.handler).toHaveBeenCalledTimes(calls);
            expect(await e.marks()).toEqual(['c1']);
        });

        it('two packages declare the connector: the document of the instance the pull reads is the one judged', async () => {
            const e = await onEngine(full, paged(() => range(1, 3)), {
                provider: 'openapi', outputSchema: body(record(ALL)), otherPackageOutputSchema: body(record(LESS)),
            });
            expect((await e.pull()).summary.created).toBe(3);
            const gone = await onEngine(full, paged(() => range(1, 3)), {
                provider: 'openapi', outputSchema: body(record(LESS)), otherPackageOutputSchema: body(record(ALL)),
            });
            expect(envelope(await gone.refused())).toEqual(GONE);
            expect(gone.handler).not.toHaveBeenCalled();
        });

        it('a declared field no record carries is an optional field left out: written', async () => {
            const e = await onEngine(full, paged(() => [without(1)]), { provider: 'openapi', outputSchema: body(record(ALL)) });
            expect((await e.pull()).summary.created).toBe(1);
        });

        it.each<[string, Rec | undefined]>([
            ['no response schema', undefined],
            ['a record behind an unresolved $ref', body({ $ref: '#/components/schemas/Contact' })],
            ['a composed record', body({ allOf: [record(LESS)] })],
            ['a record open to other fields', body(record(LESS, { additionalProperties: true }))],
            ['a record with no properties', body({ type: 'object' })],
            ['an envelope open to other fields', body(record(LESS), { additionalProperties: {} })],
            ['no array at recordsPath', { type: 'object', properties: {} }],
        ])('%s declares no shape: the records are judged', async (_name, outputSchema) => {
            const e = await onEngine(full, paged(() => range(1, 2)), { provider: 'openapi', outputSchema });
            expect((await e.pull()).drift).toBe('judged');
            e.state.answer = paged(() => [without(1)]);
            expect((await e.refused()).message).toContain('1 record(s)');
        });

        it('a rest connector is judged by its records, whatever its action declares', async () => {
            const e = await onEngine(full, paged(() => range(1, 2)), { provider: 'rest', outputSchema: body(record(LESS)) });
            expect((await e.pull()).drift).toBe('judged');
        });
    });
});
