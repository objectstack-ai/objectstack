// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48054] A restored record and the roll-up totals of its parents are stored
 * together. A second connection reads what is committed just before and just
 * after the restore's commit. The PostgreSQL cell runs where
 * `OS_TEST_POSTGRES_URL` is set and is a named skip otherwise; the file is named
 * as its siblings `hook-write-unit-real-driver-*` are, so that the live step of
 * `temporal-conformance` (ci.yml) selects it.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { SysRecycleBin } from '@objectstack/platform-objects/system';

type Row = Record<string, any>;
type Config = ConstructorParameters<typeof SqlDriver>[0];

const [REGION, ORDER, LINE, NOTE] = ['rtu_region', 'rtu_order', 'rtu_line', 'rtu_note'] as const;
const BIN = SysRecycleBin.name;
const SYSTEM = { context: { isSystem: true, tenantId: 'org_1' } } as const;

const rollUp = (name: string, operation: string, object: string, field: string, relationshipField: string) =>
  ({ name, type: 'summary', summaryOperations: { object, field, function: operation, relationshipField } });
/** region ← order ← line, a total on each; a note names an order through an optional lookup. `side` stores the parents elsewhere. */
const objects = (side: boolean): Row[] => [
  { name: REGION, label: 'Region', ...(side ? { datasource: 'side' } : {}), fields: { total: rollUp('total', 'sum', ORDER, 'total', 'region_id') } },
  {
    name: ORDER, label: 'Order', ...(side ? { datasource: 'side' } : {}),
    fields: {
      region_id: { name: 'region_id', type: 'lookup', reference: REGION },
      total: rollUp('total', 'sum', LINE, 'amount', 'order_id'),
      notes: rollUp('notes', 'count', NOTE, 'id', 'order_id'),
    },
  },
  { name: LINE, label: 'Line', fields: { amount: { name: 'amount', type: 'number' }, order_id: { name: 'order_id', type: side ? 'lookup' : 'master_detail', reference: ORDER } } },
  { name: NOTE, label: 'Note', fields: { order_id: { name: 'order_id', type: 'lookup', reference: ORDER, deleteBehavior: 'set_null' } } },
];

let dir: string;
let drivers: SqlDriver[];
let engine: ObjectQL | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-restore-totals-')); drivers = []; });
afterEach(async () => {
  await engine?.destroy();
  for (const driver of drivers) await driver.disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const file = (name: string): Config => ({ client: 'better-sqlite3', connection: { filename: join(dir, name) }, useNullAsDefault: true });
/** PostgreSQL answers a decimal as text. */
const num = (value: unknown) => (value == null ? undefined : Number(value));

/** A region with one order of two lines, 1 and 2, and a note on the order. */
async function boot(config: Config, side = false) {
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const ql = engine = new ObjectQL({ logger: quiet } as never);
  const main = new SqlDriver(config);
  ql.registerDriver(main as never, true);
  if (side) ql.registerDriver(Object.defineProperty(new SqlDriver(file('side.db')), 'name', { value: 'side' }) as never);
  await ql.init();
  if (config.client === 'pg') for (const name of [REGION, ORDER, LINE, NOTE, BIN]) await main.execute(`drop table if exists ${name} cascade`);
  ql.registry.registerObject(SysRecycleBin as never, '@objectstack/platform-objects');
  for (const object of objects(side)) ql.registry.registerObject({ ...object, tenancy: { enabled: false } } as never, 'com.rtu');
  await ql.syncSchemas();
  const add = async (object: string, row: Row) => String(((await ql.insert(object, row, SYSTEM as never)) as Row).id);
  const region = await add(REGION, {});
  const order = await add(ORDER, { region_id: region });
  await add(LINE, { amount: 1, order_id: order });
  const line = await add(LINE, { amount: 2, order_id: order });
  await add(NOTE, { order_id: order });

  const rows = async (object: string) => (await ql.find(object, SYSTEM as never)) as Row[];
  const state = async (read: (object: string) => Promise<Row[]>) => ({
    lines: (await read(LINE)).length,
    order: num((await read(ORDER))[0]?.total),
    region: num((await read(REGION))[0]?.total),
    entries: (await read(BIN)).length,
  });
  /** From here on, what another connection reads before and after each commit. */
  const watchCommits = () => {
    const other = new SqlDriver(config);
    drivers.push(other);
    const seen = () => state(async (object) => {
      const answer = (await other.execute(`select * from ${object}`)) as Row;
      return (Array.isArray(answer) ? answer : answer.rows) as Row[];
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
  const drop = async (object: string, id: string) => {
    await ql.delete(object, { where: { id }, ...SYSTEM } as never);
    return String((await rows(BIN)).find((entry) => entry.record_id === id)!.id);
  };
  return { ql, order, line, rows, drop, watchCommits, now: () => state(rows) };
}

const CELLS: Array<{ label: string; env?: string; config: () => Config }> = [
  { label: 'SQLite', config: () => file('main.db') },
  { label: 'PostgreSQL (OS_TEST_POSTGRES_URL)', env: 'OS_TEST_POSTGRES_URL', config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL }) as Config },
];

for (const cell of CELLS) {
  describe.skipIf(cell.env !== undefined && !process.env[cell.env])(`a restore stores the totals of the parents with the records, ${cell.label}`, { timeout: 60_000 }, () => {
    it('a line: nobody reads it without the total of its order and of the region above', async () => {
      const app = await boot(cell.config());
      const entry = await app.drop(LINE, app.line);
      const commits = app.watchCommits();
      await app.ql.restore(entry, SYSTEM as never);
      expect(commits).toEqual([{
        before: { lines: 1, order: 1, region: 1, entries: 1 },
        after: { lines: 2, order: 3, region: 3, entries: 0 },
      }]);
    });

    it('an order with its lines and the note that named it: one commit holds all of it', async () => {
      const app = await boot(cell.config());
      const entry = await app.drop(ORDER, app.order);
      const commits = app.watchCommits();
      expect(await app.ql.restore(entry, SYSTEM as never)).toMatchObject({ relinked: 1 });
      expect(commits).toHaveLength(1);
      expect(commits[0]).toMatchObject({ before: { lines: 0, order: undefined, entries: 1 }, after: { lines: 2, order: 3, region: 3, entries: 0 } });
      expect(Number((await app.rows(ORDER))[0]!.notes)).toBe(1);
    });

    it('a total that is refused: the record stays restored, as a created one stays, and the error names the total', async () => {
      const app = await boot(cell.config());
      const entry = await app.drop(LINE, app.line);
      app.ql.registerHook('beforeUpdate', () => { throw new Error('closed'); }, { object: ORDER } as never);
      const refused = { code: 'ERR_SUMMARY_RECOMPUTE', failures: [{ parentObject: ORDER, parentId: app.order, field: 'total' }] };
      await expect(app.ql.restore(entry, SYSTEM as never)).rejects.toMatchObject({ ...refused, written: { recordId: app.line } });
      expect(await app.now()).toEqual({ lines: 2, order: 1, region: 1, entries: 0 });
      await expect(app.ql.insert(LINE, { amount: 4, order_id: app.order }, SYSTEM as never)).rejects.toMatchObject(refused);
      expect(await app.now()).toEqual({ lines: 3, order: 1, region: 1, entries: 0 });
    });

    it('inside a transaction of the caller, its rollback takes back the record and the totals', async () => {
      const app = await boot(cell.config());
      const entry = await app.drop(LINE, app.line);
      await expect(app.ql.transaction(async (context) => {
        await app.ql.restore(entry, { context: { ...context, ...SYSTEM.context } } as never);
        throw new Error('undo');
      })).rejects.toThrow('undo');
      expect(await app.now()).toEqual({ lines: 1, order: 1, region: 1, entries: 1 });
      await app.ql.restore(entry, SYSTEM as never);
      expect(await app.now()).toEqual({ lines: 2, order: 3, region: 3, entries: 0 });
    });

    it('parents on another database: their totals cannot join the transaction, and are stored after it', async () => {
      const app = await boot(cell.config(), true);
      const entry = await app.drop(LINE, app.line);
      expect(await app.now()).toEqual({ lines: 1, order: 1, region: 1, entries: 1 });
      await app.ql.restore(entry, SYSTEM as never);
      expect(await app.now()).toEqual({ lines: 2, order: 3, region: 3, entries: 0 });
    });
  });
}
