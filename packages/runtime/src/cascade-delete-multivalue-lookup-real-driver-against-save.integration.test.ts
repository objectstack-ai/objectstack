// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44795] A delete and a save that names the deleted record, at the same
 * moment, on a real engine over a real driver: SQLite, and PostgreSQL and MySQL
 * when `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` name a server.
 *
 * Whichever of the two is first, the answer must be one that the same two
 * calls give one after the other. Before the fix each looked first and wrote
 * later, so every case of the first two groups ended with a stored link to a
 * record that was gone.
 *
 * The moment is made, not waited for: the first call is stopped at its
 * statement (`stopAt`), after everything it looks at, and goes on when the
 * second one has finished or has shown that it waits. So one run of a case
 * says as much as many.
 *
 * [#48445] MySQL holds the named record by a row of the driver's own table
 * (`packages/drivers/driver-sql/src/sql-driver-row-hold-mysql.ts`). A
 * driver without the hold is in `packages/objectql/src/reference-row-lock.test.ts`.
 *
 * A live cell has a schema of its own (a database on MySQL), named from this file's path, as in
 * `cascade-delete-multivalue-lookup-real-driver.integration.test.ts`, which
 * says why the derivation is copied and not imported. This file's name begins
 * with that one's, because the CI step that runs it on live databases selects
 * by that name.
 */

import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ObjectQL, runInSavepoint } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { Field, ObjectSchema } from '@objectstack/spec/data';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;
/** `1` when the runner has provisioned the live server, so a missing URL is a defect in the runner. */
const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
/** The budget of a live cell, above the driver's own ten-second connect bound. */
const LIVE_CELL_TIMEOUT_MS = 60_000;
/** Prefix every per-file live schema carries, so a leftover is identifiable. */
const LIVE_SCHEMA_PREFIX = 'os_lv_';

/** This file's schema: a readable slug, and a hash of the whole path that makes it its own. */
function liveSchemaNameFor(testFileKey: string): string {
    const key = testFileKey.replace(/\\/g, '/');
    const slug = basename(key)
        .replace(/\.test\.tsx?$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 34);
    const hash = createHash('sha256').update(key).digest('hex').slice(0, 12);
    const name = `${LIVE_SCHEMA_PREFIX}${slug}_${hash}`;
    if (!/^[a-z][a-z0-9_]*$/.test(name) || name.length > 63) {
        throw new Error(
            `live-dialect isolation: derived an unusable schema name ${JSON.stringify(name)} from ` +
                `${JSON.stringify(testFileKey)} — it must match /^[a-z][a-z0-9_]*$/ and fit ` +
                "PostgreSQL's 63-byte identifier limit.",
        );
    }
    return name;
}

/** The path relative to the workspace root, the same in every checkout. */
function repoRelativeTestPath(absolutePath: string): string {
    let dir = dirname(absolutePath);
    for (;;) {
        if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return absolutePath.slice(dir.length + 1);
        const parent = dirname(dir);
        if (parent === dir) return basename(absolutePath); // filesystem root: fall back
        dir = parent;
    }
}


function currentLiveSchema(): string {
    const testPath = expect.getState().testPath;
    if (!testPath) throw new Error('live-dialect isolation: vitest reported no testPath, so this file has no schema of its own.');
    return liveSchemaNameFor(repoRelativeTestPath(testPath));
}

const LIVE_SCHEMA = currentLiveSchema();

type LiveCell = 'pg' | 'mysql';

async function dropLiveSchema(id: LiveCell, recreate: boolean): Promise<void> {
    const boot = new SqlDriver(id === 'pg' ? { client: 'pg', connection: PG_URL } : { client: 'mysql2', connection: MYSQL_URL });
    const [kind, name, cascade] = id === 'pg' ? ['SCHEMA', `"${LIVE_SCHEMA}"`, ' CASCADE'] : ['DATABASE', `\`${LIVE_SCHEMA}\``, ''];
    try {
        await boot.execute(`DROP ${kind} IF EXISTS ${name}${cascade}`);
        if (recreate) await boot.execute(`CREATE ${kind} ${name}`);
    } finally {
        await boot.disconnect();
    }
}

function mysqlUrlOfSchema(): string {
    const url = new URL(MYSQL_URL!);
    url.pathname = `/${LIVE_SCHEMA}`;
    return url.toString();
}

afterAll(async () => {
    if (PG_URL) await dropLiveSchema('pg', false);
    if (MYSQL_URL) await dropLiveSchema('mysql', false);
});

// ── The objects ──────────────────────────────────────────────────────────────

const name = Field.text({ label: 'Name' });
const plain = { tenancy: { enabled: false } };
type Behavior = 'restrict' | 'set_null' | 'cascade';
const BEHAVIORS: readonly Behavior[] = ['restrict', 'set_null', 'cascade'];

const OBJECTS = [
    ObjectSchema.create({ name: 'zs_order', label: 'Order', ...plain, fields: { name } }),
    ...BEHAVIORS.map((deleteBehavior) => ObjectSchema.create({
        name: `zs_${deleteBehavior}`, label: deleteBehavior, ...plain,
        fields: { name, order: Field.lookup('zs_order', { label: 'Order', deleteBehavior }) },
    })),
    // One link that names several records; a delete takes its own out and writes the others back.
    ObjectSchema.create({ name: 'zs_tagged', label: 'Tagged', ...plain, fields: { name, orders: Field.lookup('zs_order', { label: 'Orders', multiple: true }) } }),
    // Two levels: deleting the document deletes its lines and their lots.
    ObjectSchema.create({ name: 'zs_document', label: 'Document', ...plain, fields: { name } }),
    ObjectSchema.create({ name: 'zs_line', label: 'Line', ...plain, fields: { name, document: Field.masterDetail('zs_document', { label: 'Document' }) } }),
    ObjectSchema.create({ name: 'zs_lot', label: 'Lot', ...plain, fields: { name, line: Field.masterDetail('zs_line', { label: 'Line' }) } }),
    // An update of these inputs reads the row again under a lock, in a transaction of its own.
    ObjectSchema.create({
        name: 'zs_count', label: 'Count', ...plain,
        fields: {
            name, counted: Field.number({ label: 'Counted' }), system: Field.number({ label: 'System' }),
            difference: Field.number({ label: 'Difference', expression: { dialect: 'cel', source: 'record.counted - record.system' } }),
            order: Field.lookup('zs_order', { label: 'Order', deleteBehavior: 'restrict' }),
            source: Field.lookup('zs_order', { label: 'Source', deleteBehavior: 'set_null' }),
        },
    }),
    // A header that sums its lines and carries a number that a hook counts up.
    ObjectSchema.create({
        name: 'zs_header', label: 'Header', ...plain,
        fields: {
            name, counted: Field.number({ label: 'Counted' }),
            total: Field.summary({ label: 'Total', summaryOperations: { object: 'zs_item', field: 'qty', function: 'sum' } }),
        },
    }),
    ObjectSchema.create({
        name: 'zs_item', label: 'Item', ...plain,
        fields: {
            name, qty: Field.number({ label: 'Qty' }), header: Field.masterDetail('zs_header', { label: 'Header' }),
            first: Field.lookup('zs_order', { label: 'First' }), second: Field.lookup('zs_order', { label: 'Second' }),
        },
    }),
];

const USER = { context: { userId: 'u1' } };
const SYSTEM = { context: { isSystem: true } };
type Row = Record<string, any>;

/** Half of the calls below are refused on purpose, and the engine logs each refusal. */
const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The refusal as a caller reads it. */
const refusalOf = (settled: PromiseSettledResult<unknown>) => {
    if (settled.status === 'fulfilled') return null;
    const { code, status, fields } = settled.reason as { code?: string; status?: number; fields?: Row[] };
    return { code, status, fields };
};

interface DialectCell { id: 'sqlite' | LiveCell; label: string; available: boolean; env?: string }
const DIALECT_CELLS: readonly DialectCell[] = [
    { id: 'sqlite', label: 'better-sqlite3', available: true },
    { id: 'pg', label: 'live postgres', available: !!PG_URL, env: 'OS_TEST_POSTGRES_URL' },
    { id: 'mysql', label: 'live mysql', available: !!MYSQL_URL, env: 'OS_TEST_MYSQL_URL' },
];

function declareCell(cell: DialectCell): void {
  describe(`[#44795] a delete against a save that names the record (${cell.label})`, cell.id === 'sqlite' ? {} : { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let dir: string | null = null;
    let engine: ObjectQL | null = null;
    let driver: SqlDriver;

    afterEach(async () => {
        try { await engine?.destroy(); } catch { /* noop */ }
        engine = null;
        if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
    });

    async function rig(): Promise<ObjectQL> {
        if (cell.id === 'pg') {
            await dropLiveSchema('pg', true);
            driver = new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [LIVE_SCHEMA] });
        } else if (cell.id === 'mysql') {
            await dropLiveSchema('mysql', true);
            driver = new SqlDriver({ client: 'mysql2', connection: mysqlUrlOfSchema() });
            // As a server does at its start: which MySQL it is decides whether it holds.
            await driver.connect();
        } else {
            dir = mkdtempSync(join(tmpdir(), 'os-44795-'));
            driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
        }
        await driver.initObjects(OBJECTS as any);
        const ql = new ObjectQL({ logger: quiet });
        engine = ql;
        ql.registerDriver(driver as any, true);
        await ql.init();
        for (const o of OBJECTS) ql.registry.registerObject(o as any, 'com.objectstack.test.44795');
        return ql;
    }

    const add = async (ql: ObjectQL, object: string, row: Row): Promise<string> => String(((await ql.insert(object, row, SYSTEM)) as Row).id);
    const stored = (object: string, where: Row): Promise<Row[]> => driver.find(object, { where });

    /**
     * Start `first`, stop it at the driver's `method` on `object`, start
     * `second`, and let `first` go on once `second` has finished, or has not
     * after a quarter of a second because it waits for `first`. `skip`: how
     * many calls of `method` go by before the one that stops.
     */
    async function meet(
        at: { method: 'create' | 'bulkCreate' | 'update' | 'updateMany' | 'incrementById' | 'delete' | 'deleteMany'; object: string; skip?: number },
        first: () => Promise<unknown>,
        second: () => Promise<unknown>,
    ): Promise<[PromiseSettledResult<unknown>, PromiseSettledResult<unknown>, { waited: boolean }]> {
        const original = (driver as any)[at.method];
        let arrived!: () => void;
        const stopped = new Promise<void>((resolve) => { arrived = resolve; });
        let release!: () => void;
        const released = new Promise<void>((resolve) => { release = resolve; });
        let used = false;
        let skip = at.skip ?? 0;
        (driver as any)[at.method] = async function (this: unknown, object: string, ...rest: unknown[]) {
            if (!used && object === at.object && skip-- <= 0) { used = true; arrived(); await released; }
            return original.call(this, object, ...rest);
        };
        try {
            const one = first();
            await Promise.race([stopped, one.catch(() => undefined)]);
            expect(used, `the first call reached ${at.method} of ${at.object}`).toBe(true);
            const two = second();
            const waited = await Promise.race([two.then(() => false, () => false), sleep(250).then(() => true)]);
            release();
            const [a, b] = await Promise.allSettled([one, two]);
            return [a!, b!, { waited }];
        } finally {
            (driver as any)[at.method] = original;
        }
    }

    /** What a save that names a record nobody ever stored is told, with this id in it. */
    async function missingAnswer(save: (order: string) => Promise<unknown>, order: string) {
        const [settled] = await Promise.allSettled([save('nobody-stored-this')]);
        const answer = JSON.parse(JSON.stringify(refusalOf(settled!)).replaceAll('nobody-stored-this', order));
        expect(answer).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'order', code: 'reference_not_found' }] });
        return answer;
    }

    const removeOrder = (ql: ObjectQL, order: string) => () => ql.delete('zs_order', { where: { id: order }, ...USER } as any);

    describe('the save looked first', () => {
        /** The save is stored; the delete then answers for the row it finds. */
        async function afterTheSave(object: string, order: string, [save, removal, { waited }]: Awaited<ReturnType<typeof meet>>, behavior = object.slice('zs_'.length) as Behavior) {
            // The save was stopped between its lock and its write: one transaction covers the two.
            expect(waited).toBe(true);
            expect(refusalOf(save)).toBeNull();
            const left = await stored('zs_order', { id: order });
            const rows = await stored(object, {});
            if (behavior === 'restrict') {
                expect(refusalOf(removal)).toMatchObject({ code: 'DELETE_RESTRICTED' });
                expect(left).toHaveLength(1);
                expect(rows.map((r) => r.order)).toContain(order);
            } else {
                expect(refusalOf(removal)).toBeNull();
                expect(left).toHaveLength(0);
                expect(rows.map((r) => r.order)).not.toContain(order);
                expect(rows).toHaveLength(behavior === 'cascade' ? 0 : rows.length);
            }
        }

        it.each(BEHAVIORS)('one new record, %s', async (behavior) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            await afterTheSave(`zs_${behavior}`, order, await meet({ method: 'create', object: `zs_${behavior}` },
                () => ql.insert(`zs_${behavior}`, { name: 'new', order }, USER as any), removeOrder(ql, order)));
        });

        it.each(BEHAVIORS)('a batch of new records, %s', async (behavior) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            await afterTheSave(`zs_${behavior}`, order, await meet({ method: 'bulkCreate', object: `zs_${behavior}` },
                () => ql.insert(`zs_${behavior}`, [{ name: 'a', order }, { name: 'b', order }], USER as any), removeOrder(ql, order)));
        });

        it.each(BEHAVIORS)('an existing record that is given the link, %s', async (behavior) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            const id = await add(ql, `zs_${behavior}`, { name: 'there' });
            await afterTheSave(`zs_${behavior}`, order, await meet({ method: 'update', object: `zs_${behavior}` },
                () => ql.update(`zs_${behavior}`, { id, order }, USER as any), removeOrder(ql, order)));
        });

        it.each(BEHAVIORS)('many existing records that are given the link by a condition, %s', async (behavior) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            for (const n of ['a', 'b']) await add(ql, `zs_${behavior}`, { name: n });
            await afterTheSave(`zs_${behavior}`, order, await meet({ method: 'updateMany', object: `zs_${behavior}` },
                () => ql.update(`zs_${behavior}`, { order }, { where: { name: { $in: ['a', 'b'] } }, multi: true, ...USER } as any), removeOrder(ql, order)));
        });

        // Two updates that run in a transaction already: the lock on the linked record joins it.
        it.each([
            ['reads its row again for a stored expression', 'update', { counted: 7 }, {}],
            ['counts a number up', 'incrementById', {}, { increment: { counted: { by: 2 } } }],
        ] as const)('an update that is given the link and %s, in one transaction', async (_label, method, payload, options) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            const id = await add(ql, 'zs_count', { name: 'c', counted: 5, system: 1 });
            const begin = vi.spyOn(driver, 'beginTransaction');
            let opened = 0;
            const settled = await meet({ method, object: 'zs_count' }, () => ql.update('zs_count', { id, order, ...payload }, { ...options, ...USER } as any), () => { opened = begin.mock.calls.length; return removeOrder(ql, order)(); });
            expect(opened).toBe(1);
            await afterTheSave('zs_count', order, settled, 'restrict');
            expect((await stored('zs_count', { id })).map((r) => [Number(r.counted), Number(r.difference), r.order])).toEqual([[7, 6, order]]);
        });

        it('against a delete by a condition', async () => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'old' });
            await afterTheSave('zs_restrict', order, await meet({ method: 'create', object: 'zs_restrict' },
                () => ql.insert('zs_restrict', { name: 'new', order }, USER as any),
                () => ql.delete('zs_order', { where: { name: 'old' }, multi: true, ...USER } as any)));
        });

        it('a form that sends the whole record back, its link unchanged, does not restore the link the delete cleared', async () => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            const id = await add(ql, 'zs_set_null', { name: 'there', order });
            const [save, removal] = await meet({ method: 'update', object: 'zs_set_null' },
                () => ql.update('zs_set_null', { id, name: 'renamed', order }, USER as any), removeOrder(ql, order));
            expect(refusalOf(save)).toBeNull();
            expect(refusalOf(removal)).toBeNull();
            expect(await stored('zs_order', { id: order })).toHaveLength(0);
            expect(await stored('zs_set_null', { id })).toMatchObject([{ name: 'renamed', order: null }]);
        });
    });

    describe('the delete looked first', () => {
        /** The delete is done; the save is told what a link to a missing record is told. */
        async function afterTheDelete(ql: ObjectQL, object: string, order: string, save: (order: string) => Promise<unknown>, by: () => Promise<unknown> = removeOrder(ql, order), method: 'delete' | 'deleteMany' = 'delete') {
            const expected = await missingAnswer(save, order);
            const [removal, saved] = await meet({ method, object: 'zs_order' }, by, () => save(order));
            expect(refusalOf(removal)).toBeNull();
            expect(refusalOf(saved)).toEqual(expected);
            expect(await stored('zs_order', { id: order })).toHaveLength(0);
            expect(await stored(object, { order })).toHaveLength(0);
        }

        it.each(BEHAVIORS)('one new record, %s', async (behavior) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            await afterTheDelete(ql, `zs_${behavior}`, order, (o) => ql.insert(`zs_${behavior}`, { name: 'new', order: o }, USER as any));
            expect(await stored(`zs_${behavior}`, {})).toHaveLength(0);
        });

        it('a batch of new records', async () => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            await afterTheDelete(ql, 'zs_restrict', order, (o) => ql.insert('zs_restrict', [{ name: 'a' }, { name: 'b', order: o }], USER as any));
            expect(await stored('zs_restrict', {})).toHaveLength(0);
        });

        it('an existing record that is given the link', async () => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            const id = await add(ql, 'zs_restrict', { name: 'there' });
            await afterTheDelete(ql, 'zs_restrict', order, (o) => ql.update('zs_restrict', { id, order: o }, USER as any));
        });

        it.each([
            ['reads its row again for a stored expression', { counted: 7 }, {}],
            ['counts a number up', {}, { increment: { counted: { by: 2 } } }],
        ] as const)('an update that is given the link and %s', async (_label, payload, options) => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            const id = await add(ql, 'zs_count', { name: 'c', counted: 5, system: 1 });
            await afterTheDelete(ql, 'zs_count', order, (o) => ql.update('zs_count', { id, order: o, ...payload }, { ...options, ...USER } as any));
            expect((await stored('zs_count', { id })).map((r) => [Number(r.counted), Number(r.difference)])).toEqual([[5, 4]]);
        });

        it('many existing records that are given the link by a condition', async () => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'o' });
            for (const n of ['a', 'b']) await add(ql, 'zs_restrict', { name: n });
            await afterTheDelete(ql, 'zs_restrict', order, (o) => ql.update('zs_restrict', { order: o }, { where: { name: { $in: ['a', 'b'] } }, multi: true, ...USER } as any));
        });

        it('a delete by a condition', async () => {
            const ql = await rig();
            const order = await add(ql, 'zs_order', { name: 'old' });
            await afterTheDelete(ql, 'zs_restrict', order, (o) => ql.insert('zs_restrict', { name: 'new', order: o }, USER as any),
                () => ql.delete('zs_order', { where: { name: 'old' }, multi: true, ...USER } as any), 'deleteMany');
        });

        it('two levels down: a lot saved on a line while its document is deleted', async () => {
            const ql = await rig();
            const document = await add(ql, 'zs_document', { name: 'd' });
            const line = await add(ql, 'zs_line', { name: 'l', document });
            const [removal, saved] = await meet({ method: 'deleteMany', object: 'zs_line' },
                () => ql.delete('zs_document', { where: { id: document }, ...USER } as any),
                () => ql.insert('zs_lot', { name: 'lot', line }, USER as any));
            expect(refusalOf(removal)).toBeNull();
            expect(refusalOf(saved)).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'line', code: 'reference_not_found' }] });
            expect(await stored('zs_lot', {})).toHaveLength(0);
        });
    });

    it('a record that has long named a missing one stays editable, also by a form that sends the link back', async () => {
        const ql = await rig();
        const order = await add(ql, 'zs_order', { name: 'o' });
        const id = await add(ql, 'zs_set_null', { name: 'there', order });
        await driver.delete('zs_order', order);
        await ql.update('zs_set_null', { id, name: 'one', order }, USER as any);
        await ql.update('zs_set_null', { name: 'two', order }, { where: { name: 'one' }, multi: true, ...USER } as any);
        expect(await stored('zs_set_null', { id })).toMatchObject([{ name: 'two', order }]);
    });

    it('a line edited in one transaction with the total of its header, while the header is deleted: both end', async () => {
        const ql = await rig();
        const header = await add(ql, 'zs_header', { name: 'h' });
        const id = await add(ql, 'zs_item', { name: 'l', qty: 1, header });
        // Stopped with the line written and the total not yet: the delete then waits for the header, not for the line.
        const [edit, removal] = await meet({ method: 'update', object: 'zs_header' },
            () => ql.transaction((ctx: any) => ql.update('zs_item', { id, qty: 5 }, { context: { ...ctx, userId: 'u1' } } as any)),
            () => ql.delete('zs_header', { where: { id: header }, ...USER } as any));
        expect([refusalOf(edit), refusalOf(removal)]).toEqual([null, null]);
        expect(await stored('zs_item', {})).toHaveLength(0);
    });

    it('the same, after an edit of that line in a savepoint that was rolled back: its lock went with it', async () => {
        const ql = await rig();
        const header = await add(ql, 'zs_header', { name: 'h' });
        const id = await add(ql, 'zs_item', { name: 'l', qty: 1, header });
        const [edit, removal] = await meet({ method: 'update', object: 'zs_header', skip: 1 },
            () => ql.transaction(async (ctx: any) => {
                await expect(runInSavepoint(ql, async () => {
                    await ql.update('zs_item', { id, qty: 3 }, USER as any);
                    throw new Error('undone');
                })).rejects.toThrow('undone');
                await ql.update('zs_item', { id, qty: 5 }, { context: { ...ctx, userId: 'u1' } } as any);
            }),
            () => ql.delete('zs_header', { where: { id: header }, ...USER } as any));
        expect([refusalOf(edit), refusalOf(removal)]).toEqual([null, null]);
        expect(await stored('zs_item', {})).toHaveLength(0);
    });

    describe('an update that locks its own row, while the delete is about to write that row: neither waits for the other', () => {
        it.each([
            ['reads its row again for a stored expression', { counted: 7 }, {}],
            ['counts a number up', {}, { increment: { counted: { by: 2 } } }],
            ['reads the matched rows again for a stored expression', { counted: 7 }, { where: { name: 'c' }, multi: true }],
        ] as const)('it sends its link back and %s', async (_label, payload, options) => {
            const ql = await rig();
            const source = await add(ql, 'zs_order', { name: 'o' });
            const id = await add(ql, 'zs_count', { name: 'c', counted: 5, system: 1, source });
            // Stopped with the order held and the link not yet cleared.
            const [removal, saved] = await meet({ method: 'update', object: 'zs_count' }, removeOrder(ql, source),
                () => ql.update('zs_count', { ...('multi' in options ? {} : { id }), source, ...payload }, { ...options, ...USER } as any));
            expect(refusalOf(removal)).toBeNull();
            expect(refusalOf(saved)).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'source', code: 'reference_not_found' }] });
            expect(await stored('zs_order', { id: source })).toHaveLength(0);
            expect((await stored('zs_count', { id })).map((r) => [Number(r.counted), r.source])).toEqual([[5, null]]);
        });

        it('it counts up a number that the header sums', async () => {
            const ql = await rig();
            const header = await add(ql, 'zs_header', { name: 'h' });
            const id = await add(ql, 'zs_item', { name: 'l', qty: 1, header });
            // Stopped with the header held and its line not yet deleted.
            const [removal, saved] = await meet({ method: 'deleteMany', object: 'zs_item' },
                () => ql.delete('zs_header', { where: { id: header }, ...USER } as any),
                () => ql.update('zs_item', { id }, { increment: { qty: { by: 2 } }, ...USER } as any));
            expect(refusalOf(removal)).toBeNull();
            expect(refusalOf(saved)).toMatchObject({ code: 'RECORD_NOT_FOUND' });
            expect([await stored('zs_header', {}), await stored('zs_item', {})]).toEqual([[], []]);
        });
    });

    it('two records that one link names, deleted at once: the link keeps neither of the deleted ones', async () => {
        const ql = await rig();
        for (let i = 0; i < 3; i++) {
            const orders = [await add(ql, 'zs_order', { name: 'x' }), await add(ql, 'zs_order', { name: 'y' })];
            const id = await add(ql, 'zs_tagged', { name: 't', orders });
            const settled = await Promise.allSettled(orders.map((order) => ql.delete('zs_order', { where: { id: order }, ...USER } as any)));
            // Each delete writes the other record back, so on a live server the two can wait for each other and one is refused.
            const refused = settled.map(refusalOf).filter((refusal) => refusal !== null);
            expect(refused.length).toBeLessThanOrEqual(cell.id === 'sqlite' ? 0 : 1);
            for (const refusal of refused) expect(refusal).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
            const left = (await stored('zs_order', { id: { $in: orders } })).map((row) => row.id);
            expect(left).toHaveLength(refused.length);
            expect((await stored('zs_tagged', { id }))[0]!.orders ?? []).toEqual(left);
        }
    });

    describe('two saves at once both succeed', () => {
        async function pairs(two: () => Promise<[() => Promise<unknown>, () => Promise<unknown>]>, count = 8): Promise<void> {
            const refused: unknown[] = [];
            for (let i = 0; i < count; i++) {
                const [a, b] = await two();
                for (const settled of await Promise.allSettled([a(), b()])) if (settled.status === 'rejected') refused.push(refusalOf(settled) ?? settled.reason);
            }
            expect(refused).toEqual([]);
        }

        it('naming the same two records in opposite order', async () => {
            const ql = await rig();
            await pairs(async () => {
                const [x, y, header] = [await add(ql, 'zs_order', { name: 'x' }), await add(ql, 'zs_order', { name: 'y' }), await add(ql, 'zs_header', { name: 'h' })];
                return [() => ql.insert('zs_item', { name: '1', header, first: x, second: y }, USER as any), () => ql.insert('zs_item', { name: '2', header, first: y, second: x }, USER as any)];
            });
        });

        // 300 rows with three links each: on a slow runner more than the default limit.
        it('in batches of 50 in opposite order', { timeout: LIVE_CELL_TIMEOUT_MS }, async () => {
            const ql = await rig();
            const header = await add(ql, 'zs_header', { name: 'h' });
            const orders: string[] = [];
            for (let i = 0; i < 50; i++) orders.push(await add(ql, 'zs_order', { name: `${i}` }));
            const rows = () => orders.map((first, i) => ({ name: `${i}`, header, first, second: orders[49 - i] }));
            await pairs(async () => [() => ql.insert('zs_item', rows(), USER as any), () => ql.insert('zs_item', rows().reverse(), USER as any)], 3);
        });

        it.each(['afterInsert', 'beforeInsert'])('lines of one header that sums them, while a hook (%s) counts up on the header', async (event) => {
            const ql = await rig();
            ql.registerHook(event, async (ctx: any) => {
                await sleep(3);
                const header = event === 'afterInsert' ? ctx.result.header : ctx.input.data.header;
                await ql.update('zs_header', { id: header }, { increment: { counted: { by: 1 } }, ...SYSTEM } as any);
            }, { object: 'zs_item', meta: { name: 'count_up', object: 'zs_item', events: [event], onError: 'abort' } } as any);
            const headers: string[] = [];
            await pairs(async () => {
                const header = await add(ql, 'zs_header', { name: 'h', counted: 0 });
                headers.push(header);
                return [() => ql.insert('zs_item', { name: '1', qty: 1, header }, USER as any), () => ql.insert('zs_item', { name: '2', qty: 2, header }, USER as any)];
            });
            const rows = await stored('zs_header', { id: { $in: headers } });
            expect(rows.map((r) => [Number(r.counted), Number(r.total)])).toEqual(headers.map(() => [2, 3]));
        });
    });
  });
}

for (const cell of DIALECT_CELLS) {
    if (cell.available) declareCell(cell);
    else {
        describe(`[#44795] a delete against a save that names the record (${cell.label})`, () => {
            it.skipIf(!EXPECT_LIVE_DIALECTS)(`is provisioned: set ${cell.env} to run this cell`, () => {
                expect.fail(`${cell.env} is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1: this runner declared a live server, and the locks are only real there.`);
            });
        });
    }
}
