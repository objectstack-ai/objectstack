// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153] The pull family on every dialect `driver-sql` speaks: a
 * `datasourceSource` read from a remote table and a `connectorSource`, written
 * into a `synced` object, with its read position, delete marks, field check and
 * run record. The sibling suites pin each rule in depth on SQLite; this file
 * runs one pass of each where the answer depends on the server: how a timestamp
 * is stored and compared, what a missing column answers, how a JSON column
 * reads back.
 *
 * The live cells need `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL`; without one
 * the cell is a named skip, and `OS_EXPECT_LIVE_DIALECT_MATRIX=1` (the
 * `Temporal Conformance` job, which provisions both) makes that a failure.
 *
 * Each cell owns two schemas (databases on MySQL), the source's and the
 * target's, named from this file's path as `driver-sql`'s live matrix names its
 * own (`live-dialect-matrix.testkit.ts`, which its package does not export).
 */

import { createHash } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { testLeases } from './sync-lease.testkit.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { SyncPurger } from './sync-purge.js';
import { SysSyncRun } from './sys-sync-run.object.js';

type Rec = Record<string, any>;
type DialectId = 'sqlite' | 'pg' | 'mysql';

const SYS = { isSystem: true };
const LIVE_CELL_TIMEOUT_MS = 60_000;
const EXPECT_LIVE = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';

interface Cell { id: DialectId; label: string; env?: string; url?: string; driver: string; time: string; q: string }
const CELLS: readonly Cell[] = [
    { id: 'sqlite', label: 'sqlite', driver: 'sqlite', time: 'text', q: '"' },
    { id: 'pg', label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', url: process.env.OS_TEST_POSTGRES_URL, driver: 'postgres', time: 'timestamptz(6)', q: '"' },
    { id: 'mysql', label: 'live mysql', env: 'OS_TEST_MYSQL_URL', url: process.env.OS_TEST_MYSQL_URL, driver: 'mysql', time: 'datetime(6)', q: '`' },
];

/** This file's own schema for one side, named from its workspace-relative path. */
function liveSchema(side: 'source' | 'target'): string {
    const testPath = expect.getState().testPath?.replace(/\\/g, '/');
    const at = testPath?.lastIndexOf('/packages/') ?? -1;
    if (!testPath || at < 0) throw new Error('live-dialect isolation: vitest reported no path under packages/, so this file has no schema of its own');
    return `os_lv_pull_${side}_${createHash('sha256').update(testPath.slice(at + 1)).digest('hex').slice(0, 12)}`;
}

/** A driver on an empty schema of this file's. */
async function driverOn(cell: Cell, side: 'source' | 'target'): Promise<any> {
    const mode = side === 'source' ? { schemaMode: 'external' } : {};
    if (cell.id === 'sqlite') {
        return new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, ...mode } as never);
    }
    const schema = liveSchema(side);
    await resetSchema(cell, schema, true);
    if (cell.id === 'pg') return new SqlDriver({ client: 'pg', connection: cell.url, searchPath: [schema], ...mode } as never);
    const url = new URL(cell.url!);
    url.pathname = `/${schema}`;
    return new SqlDriver({ client: 'mysql2', connection: url.toString(), ...mode } as never);
}

async function resetSchema(cell: Cell, schema: string, create: boolean): Promise<void> {
    const boot: any = new SqlDriver({ client: cell.id === 'pg' ? 'pg' : 'mysql2', connection: cell.url } as never);
    try {
        await boot.execute(cell.id === 'pg' ? `DROP SCHEMA IF EXISTS "${schema}" CASCADE` : `DROP DATABASE IF EXISTS \`${schema}\``);
        if (create) await boot.execute(cell.id === 'pg' ? `CREATE SCHEMA "${schema}"` : `CREATE DATABASE \`${schema}\``);
    } finally {
        await boot.disconnect();
    }
}

const TARGET = {
    name: 'order_copy', label: 'Order (synced)', managedBy: 'synced',
    fields: {
        external_no: { name: 'external_no', label: 'External no', type: 'text' },
        amount: { name: 'amount', label: 'Amount', type: 'number', max: 1000 },
        source_updated_at: { name: 'source_updated_at', label: 'Updated at (source)', type: 'datetime' },
    },
};
const SOURCE = {
    name: 'erp_order', label: 'ERP order', datasource: 'erp',
    external: { remoteName: 'ERP_ORDERS', columnMap: { ORDER_NO: 'id', UPDATED_AT: 'updated_at', AMOUNT: 'amount', GONE: 'gone', ORG: 'organization_id' } },
    fields: {
        updated_at: { name: 'updated_at', label: 'Updated at', type: 'datetime' },
        amount: { name: 'amount', label: 'Amount', type: 'number' },
        gone: { name: 'gone', label: 'Deleted', type: 'number' },
    },
};
const FIELDS = [{ source: 'amount', target: 'amount' }, { source: 'updated_at', target: 'source_updated_at' }];
const WRITE = { targetObject: 'order_copy', mode: 'upsert', upsertKey: ['external_no'] };
const DATASOURCE = (over: Rec = {}) => ({
    name: 'orders', ...WRITE, fieldMapping: [{ source: 'id', target: 'external_no' }, ...FIELDS],
    datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' }, deletedField: 'gone', ...over },
});
const CONNECTOR = (over: Rec) => ({
    name: 'orders', ...WRITE, fieldMapping: [{ source: 'no', target: 'external_no' }, ...FIELDS],
    connectorSource: { connector: 'crm', action: 'list', ...over },
});
/** An instant with its milliseconds: a store that keeps seconds only reads rows twice, or misses them. */
const at = (ms: number) => new Date(Date.UTC(2026, 0, 1, 12) + ms).toISOString();

const opened: Array<{ disconnect(): Promise<void> }> = [];
afterEach(async () => {
    for (const driver of opened.splice(0)) await driver.disconnect();
    delete process.env.OS_DATA_MAX_PAGE_SIZE;
});

/** The source's deleted flag: the column's own type, and the field drafted over it. */
const NUMBER_FLAG = { column: 'integer', type: 'number' };
const BIT_FLAG = { column: 'bit(1)', type: 'boolean' };

async function rig(cell: Cell, mapping: Rec, flag = NUMBER_FLAG) {
    const source = { ...SOURCE, fields: { ...SOURCE.fields, gone: { ...SOURCE.fields.gone, type: flag.type } } };
    const main = await driverOn(cell, 'target');
    const erp = await driverOn(cell, 'source');
    opened.push(main, erp);
    erp.name = 'erp';
    const def = { name: 'erp', driver: cell.driver, schemaMode: 'external' };
    const ql: any = new ObjectQL();
    ql.registerDriver(main, true);
    ql.registerDriver(erp);
    ql.registerDatasourceDef(def);
    await ql.init();
    // A statement in upper-case names, quoted for the dialect.
    const remote = async (sql: string, args: unknown[] = []) => erp.knex.raw(
        sql.replace(/\b[A-Z][A-Z_]+\b/g, (name) => `${cell.q}${name}${cell.q}`),
        args.map((a) => (cell.id === 'mysql' && typeof a === 'string' && /^\d{4}-.*Z$/.test(a) ? a.replace('T', ' ').replace('Z', '+00:00') : a)),
    );
    await remote(`create table ERP_ORDERS (ORDER_NO varchar(40) primary key, UPDATED_AT ${cell.time}, AMOUNT integer, GONE ${flag.column}, ORG varchar(40))`);
    for (const object of [TARGET, source, SysSyncRun]) ql.registry.registerObject(object);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);

    const state = { mapping, answers: [] as Array<Rec[] | Promise<Rec[]>>, asked: [] as Rec[] };
    const items = () => ({ mapping: { orders: state.mapping, orders_again: { ...state.mapping, name: 'orders_again' } }, object: { order_copy: TARGET, erp_order: source }, datasource: { erp: def } }) as Rec;
    const deps: ConnectorPullDeps = {
        protocol: {
            async getMetaItem({ type, name }) {
                const item = items()[type]?.[name];
                return item ? { type, name, item } : undefined;
            },
            async findData({ object, query, context }) {
                const { object: _object, count: _count, ...rest } = (query ?? {}) as Rec;
                return { object, records: await ql.find(object, { ...rest, context }) };
            },
            async createData({ object, data, context }) { return ql.insert(object, data, { context }); },
            async updateData({ object, id, data, context }) { return ql.update(object, data, { where: { id }, context }); },
        },
        registry: {
            resolveConnectorAction: (connector: string, action: string) => (connector === 'crm' && action === 'list'
                ? async (input: Rec) => { state.asked.push(input); return { ok: true, status: 200, body: await (state.answers.shift() ?? []) }; } : undefined),
            getConnectorOrigin: () => 'declarative',
            getConnectorDegradedReason: () => undefined,
            getConnectorDescriptors: () => [{ name: 'crm', actions: [{ key: 'list' }] }],
        } as never,
        providerOf: () => 'rest',
        introspect: (name) => ql.introspectDatasource(name),
        logger: { debug() {}, info() {}, warn() {}, error() {} } as never,
        runs: new ObjectStoreSyncRunLedger(ql),
        leases: testLeases(),
    };
    const purger = new SyncPurger(() => ({ engine: ql, logger: deps.logger, mappingByPackage: () => undefined, leases: deps.leases! }));
    return {
        ql, state, remote,
        /** Purge the rows of one of the environment's mappings, to its end. */
        purge: async (mapping: string) => {
            const { runId } = await purger.start({ object: 'order_copy', mapping, package: '_env', organizationId: DEFAULT_ORGANIZATION_ID });
            return vi.waitFor(async () => {
                const row = (await ql.find(SYNC_RUN_OBJECT, { where: { id: runId }, context: SYS }))[0] as Rec;
                expect(row.status).toBe('completed');
                return row;
            }, { timeout: 10_000 });
        },
        put: (no: string, ms: number, amount = 1, gone: number | null = 0) =>
            remote('insert into ERP_ORDERS values (?, ?, ?, ?, ?)', [no, at(ms), amount, gone, DEFAULT_ORGANIZATION_ID]),
        pull: (mapping = 'orders') => pullConnectorSource(deps, { mapping, context: SYS }),
        copies: async () => Object.fromEntries((await ql.find('order_copy', { orderBy: [{ field: 'external_no', order: 'asc' }], context: SYS }))
            .map((r: Rec) => [r.external_no, { amount: r.amount, at: new Date(r.source_updated_at).toISOString(), marked: r._sync_deleted_at != null }])),
        lastRun: async () => (await ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'desc' }], limit: 1, context: SYS }))[0] as Rec,
    };
}

function declareCell(cell: Cell): void {
    describe(`a pull on ${cell.label}`, cell.id === 'sqlite' ? {} : { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
        it('datasource: reads from the committed position to the millisecond, updates, marks and clears', async () => {
            const h = await rig(cell, DATASOURCE());
            await h.put('A', 1);
            await h.put('B', 2);
            await h.put('C', 2);
            const first = await h.pull();
            expect([first.pulled, first.summary.created, first.summary.errors]).toEqual([3, 3, 0]);
            expect(await h.copies()).toEqual({
                A: { amount: 1, at: at(1), marked: false }, B: { amount: 1, at: at(2), marked: false }, C: { amount: 1, at: at(2), marked: false },
            });
            expect(first.source === 'datasource' && first.watermark.committed).toBe(at(2));

            // Later by one millisecond, and one more row at the position itself.
            await h.remote('update ERP_ORDERS set AMOUNT = 5, GONE = 1, UPDATED_AT = ? where ORDER_NO = ?', [at(3), 'A']);
            await h.put('D', 2);
            const second = await h.pull();
            expect([second.summary.created, second.summary.updated]).toEqual([1, second.pulled - 1]);
            expect(second.source === 'datasource' && [second.watermark.from, second.watermark.committed]).toEqual([at(2), at(3)]);
            expect(await h.copies()).toMatchObject({ A: { amount: 5, at: at(3), marked: true }, B: { amount: 1, marked: false }, D: { marked: false } });

            await h.remote('update ERP_ORDERS set GONE = 0, UPDATED_AT = ? where ORDER_NO = ?', [at(4), 'A']);
            await h.pull();
            expect((await h.copies()).A).toEqual({ amount: 5, at: at(4), marked: false });
            const run = await h.lastRun();
            expect([run.status, run.drift, run.marked_deleted_count, run.cleared_deleted_count]).toEqual(['completed', 'judged', 0, 1]);
        });

        // [#45794] The clients answer a bit as a Buffer or as the text '0', and both are truthy.
        it('datasource: a bit(1) deletedField drafted as boolean marks the deleted row alone, and clears it', async () => {
            const h = await rig(cell, DATASOURCE(), BIT_FLAG);
            await h.put('A', 1, 1, 0);
            await h.put('B', 2, 1, 1);
            await h.put('C', 3, 1, null);
            const first = await h.pull();
            expect(first.source === 'datasource' && first.deletes).toMatchObject({ marked: 1 });
            expect(await h.copies()).toMatchObject({ A: { marked: false }, B: { marked: true }, C: { marked: false } });
            await h.remote(`update ERP_ORDERS set GONE = ${cell.id === 'sqlite' ? '0' : "b'0'"}, UPDATED_AT = ? where ORDER_NO = ?`, [at(4), 'B']);
            await h.pull();
            expect(await h.copies()).toMatchObject({ A: { marked: false }, B: { marked: false }, C: { marked: false } });
        });

        it('datasource: a row finer than a millisecond is read once, kept at its millisecond, and not lost to the position', async () => {
            const h = await rig(cell, DATASOURCE());
            await h.put('A', 1);
            const finer = (us: string) => `2026-01-01T12:00:00.${us}Z`;
            await h.remote('update ERP_ORDERS set UPDATED_AT = ?', [finer('001999')]);
            const first = await h.pull();
            // Truncated, never rounded up: a position of 2 ms would be above the row it came from.
            expect(first.source === 'datasource' && first.watermark.committed).toBe(at(1));
            expect((await h.copies()).A.at).toBe(at(1));
            await h.remote('insert into ERP_ORDERS values (?, ?, ?, ?, ?)', ['B', finer('001999'), 1, 0, DEFAULT_ORGANIZATION_ID]);
            expect((await h.pull()).summary.created).toBe(1);
        });

        it('datasource: one statement stamps more rows than a page with one value finer than a millisecond: every row is read, once', async () => {
            process.env.OS_DATA_MAX_PAGE_SIZE = '3';
            const h = await rig(cell, DATASOURCE());
            const keys = Array.from({ length: 10 }, (_, i) => `K${i}`);
            for (const key of keys) await h.put(key, 1);
            await h.remote('update ERP_ORDERS set UPDATED_AT = ?', ['2026-01-01T12:00:00.005432Z']);
            const first = await h.pull();
            expect([first.pulled, first.summary.created, first.summary.errors]).toEqual([10, 10, 0]);
            expect(Object.keys(await h.copies())).toEqual(keys);
        });

        it('datasource: a full pull marks the row the source no longer has', async () => {
            const h = await rig(cell, DATASOURCE({ full: true, deletedField: undefined }));
            await h.put('A', 1);
            await h.put('B', 2);
            await h.pull();
            await h.remote('delete from ERP_ORDERS where ORDER_NO = ?', ['A']);
            const second = await h.pull();
            expect(second.source === 'datasource' && second.deletes).toMatchObject({ note: 'judged', marked: 1 });
            expect(await h.copies()).toMatchObject({ A: { marked: true }, B: { marked: false } });
        });

        it.each(['AMOUNT', 'GONE'])('datasource: the column %s is dropped: refused before any write; empty on every row, it is there', async (column) => {
            const h = await rig(cell, DATASOURCE());
            await h.put('A', 1, 1, 1);
            await h.pull();
            await h.remote(`update ERP_ORDERS set ${column} = null, UPDATED_AT = ?`, [at(2)]);
            expect((await h.pull()).source).toBe('datasource');
            expect((await h.lastRun()).drift).toBe('judged');
            await h.remote('update ERP_ORDERS set UPDATED_AT = ?', [at(3)]);
            const before = await h.copies();
            await h.remote(`alter table ERP_ORDERS drop column ${column}`);
            await expect(h.pull()).rejects.toMatchObject({ code: 'INTEGRATION_ERROR', status: 502, reason: 'source_column_missing' });
            expect(await h.copies()).toEqual(before);
            expect(await h.lastRun()).toMatchObject({ status: 'failed', failure_reason: 'source_column_missing' });
        });

        it('a refused row is listed on the run, stays open past the position, and leaves when it is written', async () => {
            const h = await rig(cell, DATASOURCE());
            await h.put('A', 1, 5000);
            await h.put('B', 2);
            const first = await h.pull();
            expect([first.summary.created, first.summary.errors]).toEqual([1, 1]);
            const run = await h.lastRun();
            expect(run).toMatchObject({ status: 'degraded', refused_rows: [{ key: 'A', field: 'amount' }], open_refused_count: 1 });
            expect(run.open_refused_rows.rows).toMatchObject([{ key: 'A', run: run.id }]);
            expect((await h.pull()).source === 'datasource' && (await h.lastRun()).status).toBe('degraded');
            await h.remote('update ERP_ORDERS set AMOUNT = 7, UPDATED_AT = ? where ORDER_NO = ?', [at(3), 'A']);
            await h.pull();
            expect(await h.lastRun()).toMatchObject({ status: 'completed', open_refused_count: 0 });
        });

        it.each(['orders', 'orders_again'])('two pulls into one object at the same moment, orders and %s: each row is created once', async (other) => {
            process.env.OS_DATA_MAX_PAGE_SIZE = '10';
            const h = await rig(cell, DATASOURCE());
            for (let i = 0; i < 49; i++) await h.put(`K${i}`, i);
            const ended = await Promise.allSettled([h.pull(), h.pull(other)]);
            const refused = ended.flatMap((e) => (e.status === 'rejected' ? [e.reason.reason] : []));
            expect(refused).toEqual(other === 'orders' ? ['pull_running'] : []);
            expect(ended.reduce((n, e) => n + (e.status === 'fulfilled' ? e.value.summary.created : 0), 0)).toBe(49);
            expect(await h.ql.count('order_copy', { context: SYS })).toBe(49);
        });

        it.each([
            ['incremental', DATASOURCE(), 1], ['full', DATASOURCE({ full: true, deletedField: undefined }), 3],
        ])('two mappings fill one object, %s: after the rows of one are purged, the next pull of the other writes them all again', async (_what, mapping, readNext) => {
            const h = await rig(cell, mapping);
            for (const [no, ms] of [['A', 1], ['B', 2], ['C', 3]] as const) await h.put(no, ms);
            await h.pull();
            await h.pull('orders_again');
            const before = await h.copies();
            expect(Object.keys(before)).toEqual(['A', 'B', 'C']);
            expect((await h.purge('orders_again')).purged_count).toBe(3);
            expect(await h.copies()).toEqual({});
            const next = await h.pull();
            expect([next.summary.created, next.summary.updated]).toEqual([3, 0]);
            expect(await h.copies()).toEqual(before);
            // Once: the pull after it reads from the position again.
            const again = await h.pull();
            expect(again.pulled).toBe(readNext);
        });

        it('connector: a pull that was reading while another mapping\'s rows were purged does not hold the position it reached', async () => {
            const [a, b, c] = [1, 2, 3].map((ms) => ({ no: `K${ms}`, amount: 1, updated_at: at(ms) }));
            const h = await rig(cell, CONNECTOR({ watermark: { field: 'updated_at', param: 'since' }, deletePolicy: 'ignore' }));
            h.state.answers = [[a, b], [a, b]];
            await h.pull();
            await h.pull('orders_again');
            let answer!: (rows: Rec[]) => void;
            h.state.answers = [new Promise((resolve) => { answer = resolve; }), [a, b, c], [c]];
            const reading = h.pull();
            await vi.waitFor(() => expect(h.state.asked.length).toBe(3));
            expect((await h.purge('orders_again')).purged_count).toBe(2);
            // A record changed since: the pull has a position to commit.
            answer([b, c]);
            await reading;
            expect(Object.keys(await h.copies())).toEqual(['K2', 'K3']);
            await h.pull();
            expect(Object.keys(await h.copies())).toEqual(['K1', 'K2', 'K3']);
            await h.pull();
            // The one that was reading, the one after it from the start, and the next from the position again.
            expect(h.state.asked.slice(2).map((input) => input.query?.since)).toEqual([at(2), undefined, at(3)]);
        });

        it('a re-read stretch: both sources start below the position to the millisecond, and leave it where it is', async () => {
            const h = await rig(cell, DATASOURCE({ watermark: { field: 'updated_at', start: '2026-01-01', rereadSeconds: 2 } }));
            await h.put('A', 5000);
            await h.put('B', 2999); // One millisecond past the stretch.
            await h.pull();
            await h.remote('delete from ERP_ORDERS where ORDER_NO = ?', ['A']);
            await h.put('C', 3000);
            const second = await h.pull();
            expect(second.source === 'datasource' && [second.pulled, second.watermark.from, second.watermark.committed]).toEqual([1, at(3000), undefined]);
            expect(Object.keys(await h.copies())).toEqual(['A', 'B', 'C']);
            const third = await h.pull();
            expect(third.source === 'datasource' && [third.watermark.from, third.summary.updated]).toEqual([at(3000), 1]);

            const record = (no: string, ms: number) => ({ no, amount: 1, updated_at: at(ms) });
            h.state.mapping = CONNECTOR({ watermark: { field: 'updated_at', param: 'since', rereadSeconds: 2 }, deletePolicy: 'ignore' });
            h.state.answers = [[record('D', 5000)], [record('E', 3000)], []];
            await h.pull();
            expect((await h.pull()).summary.created).toBe(1);
            await h.pull();
            expect(h.state.asked.map((input) => input.query?.since)).toEqual([undefined, at(3000), at(3000)]);
        });

        it('connector: the position is stored and sent, and a full pull marks what the answer left out', async () => {
            const record = (no: string, ms: number) => ({ no, amount: 1, updated_at: at(ms) });
            const h = await rig(cell, CONNECTOR({ watermark: { field: 'updated_at', param: 'since' }, deletePolicy: 'ignore' }));
            h.state.answers = [[record('A', 1), record('B', 2)], [record('B', 3)]];
            await h.pull();
            const second = await h.pull();
            expect(h.state.asked.map((input) => input.query?.since)).toEqual([undefined, at(2)]);
            expect([second.summary.created, second.summary.updated]).toEqual([0, 1]);
            expect((await h.copies()).B.at).toBe(at(3));

            h.state.mapping = CONNECTOR({ paging: { style: 'none' } });
            h.state.answers = [[record('B', 3)]];
            const full = await h.pull();
            expect(full.source === 'connector' && full.deletes).toEqual({ note: 'judged', marked: 1, cleared: 0 });
            expect(await h.copies()).toMatchObject({ A: { marked: true }, B: { marked: false } });
        });
    });
}

for (const cell of CELLS) {
    if (cell.id === 'sqlite' || cell.url) declareCell(cell);
    else if (EXPECT_LIVE) it(`a pull on ${cell.label}`, () => { throw new Error(`${cell.env} is not set, and this runner says it provisioned the server`); });
    else describe.skip(`a pull on ${cell.label} (set ${cell.env} to run it)`, () => { it('not run', () => undefined); });
}

afterAll(async () => {
    for (const cell of CELLS) {
        if (!cell.url) continue;
        for (const side of ['source', 'target'] as const) await resetSchema(cell, liveSchema(side), false);
    }
});
