// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44246: `InMemoryDriver.incrementById`, "take 3 if there are 3" in the
 * in-memory store. The contract is `IDataDriver.incrementById`; the cases follow
 * `driver-sql`'s `sql-driver-44246-increment.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryDriver } from './memory-driver.js';

const TABLE = 'stock_44246';

describe('memory driver: incrementById [#44246]', () => {
  let driver: InMemoryDriver;
  const stored = async (id = 'r1') => driver.findOne(TABLE, { where: { id } });

  beforeEach(async () => {
    driver = new InMemoryDriver({ persistence: false });
    await driver.connect();
    await driver.syncSchema(TABLE, {
      name: TABLE,
      fields: {
        qty: { type: 'number' }, value: { type: 'number' }, status: { type: 'text' }, code: { type: 'number', unique: true }, due: { type: 'date' },
      },
    });
    await driver.create(TABLE, { id: 'r1', qty: 10, value: 100, status: 'open', code: 1, updated_at: '2020-01-01T00:00:00.000Z', created_at: '2020-01-01T00:00:00.000Z' });
    await driver.create(TABLE, { id: 'empty', qty: null, status: 'open', code: 5 });
  });

  it('adds the amount, answers the row it wrote and stamps updated_at as update() does', async () => {
    const row = await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -3, min: 0 } }, set: { status: 'sold', due: '2026-12-24' } });
    expect(row).toMatchObject({ id: 'r1', qty: 7, value: 100, status: 'sold', due: '2026-12-24', created_at: '2020-01-01T00:00:00.000Z' });
    expect(String(row!.updated_at) > '2020-01-02').toBe(true);
    expect(await stored()).toEqual(row);
    row!.qty = 999;
    expect(await stored(), 'the answer is a copy').toMatchObject({ qty: 7 });
  });

  it('writes nothing outside a bound, and writes at the bound', async () => {
    const before = await stored();
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -11, min: 0 } } })).toBeNull();
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1, max: 10 } } })).toBeNull();
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -3, min: 0 }, value: { by: -101, min: 0 } }, set: { status: 'x' } })).toBeNull();
    expect(await stored()).toEqual(before);
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 2, max: 12 } } })).toMatchObject({ qty: 12 });
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -12, min: 0 }, value: { by: -30 } } })).toMatchObject({ qty: 0, value: 70 });
  });

  it('answers null for an empty field, a `where` the row does not meet and a row that is not there', async () => {
    expect(await driver.incrementById(TABLE, 'empty', { increment: { qty: { by: 5 } }, set: { status: 'x' } })).toBeNull();
    expect(await driver.incrementById(TABLE, 'empty', { increment: { value: { by: 5 } } }), 'a field the row never got').toBeNull();
    expect(await stored('empty')).toMatchObject({ qty: null, status: 'open' });
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } }, where: { qty: 9 } })).toBeNull();
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } }, where: { $and: [{ status: 'open' }, { qty: 9 }] } })).toBeNull();
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } }, where: { $and: [{ status: 'open' }, { qty: 10 }] } })).toMatchObject({ qty: 11 });
    const strict = new InMemoryDriver({ persistence: false, strictMode: true });
    for (const each of [driver, strict]) expect(await each.incrementById(TABLE, 'nope', { increment: { qty: { by: 1 } } })).toBeNull();
  });

  it.each([
    ['0.3 less 0.1, three times', 0.3, [-0.1, -0.1, -0.1], 0],
    ['cents of a long number', 12345678901234.56, [-0.01], 12345678901234.55],
    ['what 1000000.1 less 1000000 leaves', 1000000.1, [-1000000], 0.1],
    ['a very small amount', 1e-7, [2e-7], 3e-7],
    ['a small amount from a large one', 12.5, [-0.0000001], 12.4999999],
  ])('keeps decimals exact: %s', async (_name, start, steps, end) => {
    await driver.update(TABLE, 'r1', { qty: start });
    for (const by of steps) expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by, min: 0 } } })).not.toBeNull();
    expect((await stored())!.qty).toBe(end);
  });

  it('of 40 concurrent buyers exactly as many succeed as there is stock', async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, () => driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -1, min: 0 } } })));
    expect(answers.filter(Boolean).map((row) => row!.qty).sort((a, b) => Number(a) - Number(b))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(await stored()).toMatchObject({ qty: 0 });
  });

  it('refuses a duplicate of a unique field, a tenant scope, text in a number field and an overflow, and writes nothing', async () => {
    await driver.update(TABLE, 'empty', { qty: 'text' });
    const before = [await stored(), await stored('empty')];
    await expect(driver.incrementById(TABLE, 'r1', { increment: { code: { by: 4 } } })).rejects.toMatchObject({ code: 'UNIQUE_VIOLATION' });
    await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } } }, { tenantId: 'org_a' })).rejects.toThrow(/tenant scope/);
    await expect(driver.incrementById(TABLE, 'empty', { increment: { qty: { by: 1 } } })).rejects.toThrow(/not a number/);
    expect([await stored(), await stored('empty')]).toEqual(before);
    await driver.update(TABLE, 'r1', { qty: Number.MAX_VALUE });
    await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: Number.MAX_VALUE } } })).rejects.toThrow(RangeError);
    expect(await stored()).toMatchObject({ qty: Number.MAX_VALUE });
  });

  it.each([
    ['no field', { increment: {} }],
    ['by 0', { increment: { qty: { by: 0 } } }],
    ['by as text', { increment: { qty: { by: '3' } } }],
    ['by NaN', { increment: { qty: { by: Number.NaN } } }],
    ['min not finite', { increment: { qty: { by: 1, min: Number.NEGATIVE_INFINITY } } }],
    ['min above max', { increment: { qty: { by: 1, min: 5, max: 4 } } }],
    ['the id in set', { increment: { qty: { by: 1 } }, set: { id: 'r2' } }],
    ['the id in increment', { increment: { id: { by: 1 } } }],
    ['one field twice', { increment: { qty: { by: 1 } }, set: { qty: 4 } }],
  ])('refuses a change spelled wrong: %s', async (_name, change) => {
    await expect(driver.incrementById(TABLE, 'r1', change as never)).rejects.toThrow(TypeError);
    expect(await stored()).toMatchObject({ qty: 10 });
  });

  it('is undone with the transaction it ran in', async () => {
    const transaction = await driver.beginTransaction();
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -4 } } }, { transaction })).toMatchObject({ qty: 6 });
    await driver.rollback(transaction);
    expect(await stored()).toMatchObject({ qty: 10 });
  });
});
