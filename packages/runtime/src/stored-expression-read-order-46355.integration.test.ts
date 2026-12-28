// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46355, over a SQLite file: a stored computed field declared before the one
 * it reads holds the value over the row as it is stored now, in the column
 * itself, after every kind of write and after the recompute run.
 *
 * `more = doubled + 1`, `doubled = sum * 2` and `sum = a + b` are declared in
 * that order, the last reader first. The engine's half, path by path and in
 * every order of declaration, is
 * `packages/objectql/src/stored-expression-read-order-46355.test.ts`.
 */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, backfillStoredExpressions } from '@objectstack/objectql';

const OBJECT = 'ro46355_line';
const LINE = {
  name: OBJECT,
  label: 'Line',
  tenancy: { enabled: false },
  fields: {
    title: { type: 'text', label: 'Title' },
    more: { type: 'number', label: 'More', expression: 'record.doubled + 1' },
    doubled: { type: 'number', label: 'Doubled', expression: 'record.sum * 2' },
    sum: { type: 'number', label: 'Sum', expression: 'record.a + record.b' },
    a: { type: 'number', label: 'A' },
    b: { type: 'number', label: 'B' },
  },
};

const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
let engine: ObjectQL;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registry.registerObject(LINE as never);
  await engine.syncSchemas();
}, 60_000);
afterAll(async () => { await engine?.destroy(); });

/** The three columns of the lines named, as the database holds them. */
async function stored(...ids: string[]): Promise<number[][]> {
  const rows = await driver.find(OBJECT, { where: { id: { $in: ids } } } as never) as Array<Record<string, unknown>>;
  return ids.map((id) => {
    const row = rows.find((r) => r.id === id)!;
    return [row.sum, row.doubled, row.more].map(Number);
  });
}
const chain = (sum: number) => [sum, sum * 2, sum * 2 + 1];

it('every write stores the chain over the row it stores', async () => {
  await engine.insert(OBJECT, { id: 'one', a: 1, b: 2 });
  await engine.insert(OBJECT, [{ id: 'two', a: 3, b: 2 }, { id: 'three', a: 4, b: 2 }]);
  expect(await stored('one', 'two', 'three')).toEqual([chain(3), chain(5), chain(6)]);

  await engine.update(OBJECT, { id: 'one', a: 10 });
  expect(await stored('one')).toEqual([chain(12)]);

  await engine.update(OBJECT, { a: 20 }, { where: { id: { $in: ['one', 'two'] } }, multi: true });
  expect(await stored('one', 'two')).toEqual([chain(22), chain(22)]);

  await engine.updateEach(OBJECT, [{ where: { id: 'one' }, data: { a: 30 } }, { where: { id: 'three' }, data: { a: 40 } }]);
  expect(await stored('one', 'two', 'three')).toEqual([chain(32), chain(22), chain(42)]);
});

it('the recompute run finds and repairs what an update by condition left one step behind', async () => {
  await engine.insert(OBJECT, { id: 'old', a: 1, b: 2 });
  // As the write before this fix left it: the new sum beside the old values of what reads it.
  await driver.update(OBJECT, 'old', { a: 10, sum: 12 });
  expect(await stored('old')).toEqual([[12, 6, 7]]);

  const log = { info: () => {}, warn: () => {} };
  const run = { objects: [OBJECT], changed: true };
  expect(await backfillStoredExpressions(engine as never, log, run)).toMatchObject({ staleRows: 2, writtenRows: 0 });
  expect(await backfillStoredExpressions(engine as never, log, { ...run, apply: true })).toMatchObject({ writtenRows: 1, failures: [] });
  expect(await stored('old')).toEqual([chain(12)]);
  expect(await backfillStoredExpressions(engine as never, log, run)).toMatchObject({ staleRows: 0, nullRows: 0 });
});
