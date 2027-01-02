// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48118] A new line and the roll-up totals of its parents are stored in one
 * commit. A second connection reads what is committed before and after each
 * commit. The PostgreSQL and MySQL cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` are set and are named skips otherwise; the file is named as its siblings
 * `hook-write-unit-real-driver-*` are, so that the live step of
 * `temporal-conformance` (ci.yml) selects it.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, sayStoredWrite } from '@objectstack/objectql';

type Row = Record<string, any>;
type Config = ConstructorParameters<typeof SqlDriver>[0];

const [REGION, ORDER, PRODUCT, LINE, NOTE] = ['itu_region', 'itu_order', 'itu_product', 'itu_line', 'itu_note'] as const;
const SYSTEM = { context: { isSystem: true, tenantId: 'org_1' } } as const;

const sum = (object: string, field: string, relationshipField: string) =>
  ({ name: 'total', type: 'summary', summaryOperations: { object, field, function: 'sum', relationshipField } });
/** region ← order ← line, and product ← line, a total on each. `aside` is the object stored in the second database. */
const objects = (aside?: string): Row[] => [
  { name: REGION, label: 'Region', fields: { total: sum(ORDER, 'total', 'region_id') } },
  { name: ORDER, label: 'Order', fields: { region_id: { name: 'region_id', type: 'lookup', reference: REGION }, total: sum(LINE, 'amount', 'order_id') } },
  { name: PRODUCT, label: 'Product', fields: { total: sum(LINE, 'amount', 'product_id') } },
  {
    name: LINE, label: 'Line', fields: {
      no: { name: 'no', type: 'autonumber', autonumberFormat: 'L-{0000}', unique: true },
      amount: { name: 'amount', type: 'number' },
      order_id: { name: 'order_id', type: 'lookup', reference: ORDER },
      product_id: { name: 'product_id', type: 'lookup', reference: PRODUCT },
    },
  },
  { name: NOTE, label: 'Note', fields: { text: { name: 'text', type: 'text', unique: true } } },
].map((object) => (object.name === aside ? { ...object, datasource: 'side' } : object));

let dir: string;
let drivers: SqlDriver[];
let engine: ObjectQL | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-insert-totals-')); drivers = []; });
afterEach(async () => {
  await engine?.destroy();
  for (const driver of drivers) await driver.disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const file = (name: string): Config => ({ client: 'better-sqlite3', connection: { filename: join(dir, name) }, useNullAsDefault: true });
/** PostgreSQL and MySQL answer a decimal as text. */
const num = (value: unknown) => (value == null ? undefined : Number(value));

/** A region with one order, and a product: a line of 1 names the order and the product. */
async function boot(config: Config, aside?: string) {
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const ql = engine = new ObjectQL({ logger: quiet } as never);
  const main = new SqlDriver(config);
  ql.registerDriver(main as never, true);
  if (aside) ql.registerDriver(Object.defineProperty(new SqlDriver(file('side.db')), 'name', { value: 'side' }) as never);
  await ql.init();
  if (config.client !== 'better-sqlite3') for (const name of [REGION, ORDER, PRODUCT, LINE, NOTE]) await main.execute(`drop table if exists ${name} cascade`);
  for (const object of objects(aside)) ql.registry.registerObject({ ...object, tenancy: { enabled: false } } as never, 'com.itu');
  await ql.syncSchemas();
  const add = async (object: string, row: Row) => (await ql.insert(object, row, SYSTEM as never)) as Row;
  const region = (await add(REGION, {})).id;
  const order = (await add(ORDER, { region_id: region })).id;
  const product = (await add(PRODUCT, {})).id;
  const line = (amount: number, more: Row = {}) => add(LINE, { amount, order_id: order, product_id: product, ...more });
  await line(1);

  const rows = async (object: string) => (await ql.find(object, SYSTEM as never)) as Row[];
  const state = async (read: (object: string) => Promise<Row[]>) => ({
    lines: (await read(LINE)).length,
    order: num((await read(ORDER))[0]?.total),
    region: num((await read(REGION))[0]?.total),
    product: num((await read(PRODUCT))[0]?.total),
  });
  /** From here on, what another connection reads before and after each commit. */
  const watchCommits = () => {
    const other = new SqlDriver(config);
    drivers.push(other);
    const seen = () => state(async (object) => {
      const answer = (await other.execute(`select * from ${object}`)) as Row;
      // PostgreSQL answers `{ rows }`, MySQL `[rows, columns]`, SQLite the rows.
      return (!Array.isArray(answer) ? answer.rows : Array.isArray(answer[0]) ? answer[0] : answer) as Row[];
    });
    const commits: Row[] = [];
    const commit = main.commit.bind(main);
    main.commit = async (transaction: never) => {
      const before = await seen();
      await commit(transaction);
      commits.push({ before, after: await seen() });
    };
    return commits;
  };
  return { ql, main, region, order, product, add, line, rows, watchCommits, now: () => state(rows) };
}

const ONE = { lines: 1, order: 1, region: 1, product: 1 };
const THREE = { lines: 2, order: 3, region: 3, product: 3 };

const CELLS: Array<{ label: string; env?: string; config: () => Config }> = [
  { label: 'SQLite', config: () => file('main.db') },
  { label: 'PostgreSQL (OS_TEST_POSTGRES_URL)', env: 'OS_TEST_POSTGRES_URL', config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL }) as Config },
  { label: 'MySQL (OS_TEST_MYSQL_URL)', env: 'OS_TEST_MYSQL_URL', config: () => ({ client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL }) as Config },
];

for (const cell of CELLS) {
  describe.skipIf(cell.env !== undefined && !process.env[cell.env])(`a new line and the totals of its parents are stored together, ${cell.label}`, { timeout: 60_000 }, () => {
    it('one commit holds the line and every total, and the event of the line follows it', async () => {
      const app = await boot(cell.config());
      const commits = app.watchCommits();
      const told: number[] = [];
      (app.ql as any).realtimeService = { publish: async (event: Row) => { if (event.type === 'data.record.created') told.push(commits.length); } };
      await app.line(2);
      expect(commits).toEqual([{ before: ONE, after: THREE }]);
      expect(told).toEqual([1]);
    });

    it('a line that names no parent opens no transaction', async () => {
      const app = await boot(cell.config());
      const commits = app.watchCommits();
      await app.add(LINE, { no: 'X-1', amount: 5 });
      expect(commits).toEqual([]);
      expect(await app.now()).toEqual({ ...ONE, lines: 2 });
    });

    it('a total refused by a hook: the line stays, the other totals are stored, and the error names the one', async () => {
      const app = await boot(cell.config());
      app.ql.registerHook('beforeUpdate', () => { throw new Error('closed'); }, { object: ORDER } as never);
      await expect(app.line(2)).rejects.toMatchObject({
        code: 'ERR_SUMMARY_RECOMPUTE', failures: [{ parentObject: ORDER, parentId: app.order, field: 'total' }], written: { amount: 2 },
      });
      expect(await app.now()).toEqual({ ...ONE, lines: 2, product: 3 });
    });

    it('a total refused by the database: the same', async () => {
      const app = await boot(cell.config());
      await app.main.execute(cell.env
        ? `alter table ${ORDER} add constraint itu_small check (total < 3)`
        : `create trigger itu_small before update on ${ORDER} when new.total >= 3 begin select raise(abort, 'too large'); end`);
      await expect(app.line(2)).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE', failures: [{ parentObject: ORDER }] });
      expect(await app.now()).toEqual({ ...ONE, lines: 2, product: 3 });
    });

    it('a hook that throws after the line was written costs nobody the line, and only its own work is undone', async () => {
      const app = await boot(cell.config());
      app.ql.registerHook('afterInsert', async (ctx: any) => {
        await ctx.api.object(NOTE).insert({ text: 'half' });
        throw new Error('no');
      }, { object: LINE } as never);
      await expect(app.line(2)).rejects.toThrow('no');
      expect(await app.now()).toEqual({ ...ONE, lines: 2 });
      expect(await app.rows(NOTE)).toEqual([]);
    });

    it('a hook that throws and then a commit that fails: the line is gone, and the error is the one of the hook', async () => {
      const app = await boot(cell.config());
      app.ql.registerHook('afterInsert', () => { throw new Error('no'); }, { object: LINE } as never);
      app.main.commit = async (transaction: never) => { await app.main.rollback(transaction); throw new Error('connection lost'); };
      await expect(app.line(2)).rejects.toThrow('no');
      expect(await app.now()).toEqual(ONE);
    });

    it("a refusal of a hook's answer says that the line is stored, unless the commit fails", async () => {
      const app = await boot(cell.config());
      app.ql.registerHook('afterInsert', (ctx: any) => {
        const refusal = new Error('not carried back.');
        if (sayStoredWrite(refusal, app.ql, ctx, () => ({}))) Object.defineProperty(refusal, Symbol.for('objectstack.storedWriteRefusal'), { value: ctx, configurable: true });
        throw refusal;
      }, { object: LINE } as never);
      await expect(app.line(2)).rejects.toThrow(`not carried back. The insert of "${LINE}" is stored: do not send it again.`);
      expect(await app.now()).toEqual(THREE);
      app.main.commit = async (transaction: never) => { await app.main.rollback(transaction); throw new Error('connection lost'); };
      await expect(app.line(4)).rejects.toThrow('connection lost');
      expect(await app.now()).toEqual(THREE);
    });

    it('a hook that handles a refused statement itself does not cost the line', async () => {
      const app = await boot(cell.config());
      await app.add(NOTE, { text: 'once' });
      let caught = 0;
      app.ql.registerHook('afterInsert', async (ctx: any) => {
        await ctx.api.object(NOTE).insert({ text: 'once' }).catch(() => { caught++; });
      }, { object: LINE } as never);
      await app.line(2);
      expect(caught).toBe(1);
      expect(await app.now()).toEqual(THREE);
    });

    it('a record number taken meanwhile is issued again', async () => {
      const app = await boot(cell.config());
      const first = Number(String((await app.rows(LINE))[0]!.no).slice(2));
      const numbered = (n: number) => `L-${String(n).padStart(4, '0')}`;
      await app.main.execute(`insert into ${LINE} (id, no, amount) values ('taken', '${numbered(first + 1)}', 0)`);
      expect(await app.line(2)).toMatchObject({ no: numbered(first + 2) });
      expect(await app.now()).toEqual({ ...THREE, lines: 3 });
    });

    it('inside a transaction of the caller, its rollback takes back the line and the totals', async () => {
      const app = await boot(cell.config());
      await expect(app.ql.transaction(async (context) => {
        await app.ql.insert(LINE, { amount: 2, order_id: app.order, product_id: app.product }, { context: { ...context, ...SYSTEM.context } } as never);
        throw new Error('undo');
      })).rejects.toThrow('undo');
      expect(await app.now()).toEqual(ONE);
    });

    it('lines saved at the same time: the totals hold all of them', async () => {
      const app = await boot(cell.config());
      await Promise.all(Array.from({ length: 12 }, () => app.line(1)));
      expect(await app.now()).toEqual({ lines: 13, order: 13, region: 13, product: 13 });
    });

    // A line that brings its own number does not wait for the number of another, so
    // these meet at the rows of their parents. At repeatable read, the default of
    // MySQL, a line that waited there would sum without the lines it waited for.
    it('lines with a number of their own, their parents named in either order: each total is the sum of the stored lines', async () => {
      const app = await boot(cell.config());
      const parents = { order: [app.order, (await app.add(ORDER, { region_id: app.region })).id], product: [app.product, (await app.add(PRODUCT, {})).id] };
      await Promise.all(Array.from({ length: 12 }, (_, i) => {
        const [order_id, product_id] = [parents.order[i % 4 === 3 ? 1 : 0], parents.product[i % 3 === 2 ? 1 : 0]];
        return app.add(LINE, { no: `own-${i}`, amount: i + 1, ...(i % 2 ? { order_id, product_id } : { product_id, order_id }) });
      }));
      const lines = await app.rows(LINE);
      expect(lines).toHaveLength(13);
      const sumOf = (key: string, id: unknown) => lines.filter((line) => line[key] === id).reduce((total, line) => total + Number(line.amount), 0);
      for (const [object, key] of [[ORDER, 'order_id'], [PRODUCT, 'product_id']] as const) {
        const stored = await app.rows(object);
        expect(stored.map(({ id, total }) => [id, num(total)])).toEqual(stored.map(({ id }) => [id, sumOf(key, id)]));
      }
      expect((await app.now()).region).toBe(1 + 78);
    });

    it('a parent on a second database: every total follows the line', async () => {
      const app = await boot(cell.config(), REGION);
      await app.line(2);
      expect(await app.now()).toEqual(THREE);
    });

    it('a hook that writes to a second database still can', async () => {
      const app = await boot(cell.config(), NOTE);
      app.ql.registerHook('afterInsert', async (ctx: any) => { await ctx.api.object(NOTE).insert({ text: 'seen' }); }, { object: LINE } as never);
      await app.line(2);
      expect(await app.rows(NOTE)).toHaveLength(1);
      expect(await app.now()).toEqual(THREE);
    });
  });
}
