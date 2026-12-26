// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45794] A `bit(1)` column drafted as `boolean` reads `false` for 0 and `true`
 * for 1. `mysql2` answers it as a `Buffer` and node-postgres as the text `'0'`,
 * and `Boolean()` of either is `true`.
 *
 * A filter, a write, `distinct`, a group key and an aggregate over the column
 * answer as they do over a real `boolean`.
 *
 * The live part runs on the external table an import would bind: raw DDL and
 * `registerExternalObject`. A real `boolean` column is read beside it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SqlDriver } from './sql-driver.js';
import { presentBitText, presentStoredBoolean } from './sql-driver-sqlite-serialisation.js';
import { LIVE_CELL_TIMEOUT_MS, LIVE_DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

type Knexed = { knex: import('knex').Knex };

describe('[#45794] decided without a server', () => {
  it.each([
    [Buffer.from([0]), false],
    [Buffer.from([1]), true],
    [Buffer.from([0, 0]), false],
    [Buffer.from([1, 0]), true],
  ])('the bytes %j read as %s', (bytes, reading) => {
    expect(presentStoredBoolean(bytes)).toBe(reading);
  });

  it.each([
    ['0', false],
    ['1', true],
    ['00000000', false],
    ['00000101', true],
    ['true', 'true'],
    ['', ''],
    [false, false],
    [true, true],
  ])('the PostgreSQL value %j reads as %j', (stored, reading) => {
    expect(presentBitText(stored)).toBe(reading);
  });

  it('PostgreSQL binds a boolean as a digit for an external object only', async () => {
    class Doors extends SqlDriver {
      comparand = (object: string, value: unknown) => this.coerceFilterValue(object, 'flag', value);
      written = (object: string, row: unknown) => this.formatInput(object, row);
    }
    const driver = new Doors({ client: 'pg', connection: {} } as never);
    const fields = { flag: { type: 'boolean' }, note: { type: 'text' } };
    await driver.registerExternalObject({ name: 'theirs', external: { remoteName: 'theirs' }, fields } as never);
    (driver as unknown as { registerManagedObjectMetadata(o: unknown): unknown }).registerManagedObjectMetadata({ name: 'ours', fields });

    expect(driver.comparand('theirs', true)).toBe('1');
    expect(driver.comparand('theirs', [true, false, null])).toEqual(['1', '0', null]);
    expect(driver.comparand('ours', true)).toBe(true);
    const row = { flag: false, note: 'true' };
    expect(driver.written('theirs', row)).toEqual({ flag: '0', note: 'true' });
    expect(row.flag).toBe(false);
    expect(driver.written('ours', row)).toBe(row);
    await driver.disconnect();
  });
});

for (const cell of LIVE_DIALECT_CELLS) {
  declareDialectCell(cell, `[#45794] a bit column drafted as boolean on ${cell.label}`, () => {
    describe(`[#45794] a bit column drafted as boolean on ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const TABLE = 'parts_45794';
      let driver: SqlDriver;
      const read = async (field: string) =>
        ((await driver.find(TABLE, { orderBy: [{ field: 'id', order: 'asc' }] } as DriverQuery)) as Array<Record<string, unknown>>).map((row) => row[field]);

      beforeAll(async () => {
        driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as never);
        const knex = (driver as unknown as Knexed).knex;
        await knex.raw(`drop table if exists ${TABLE}`);
        await knex.raw(`create table ${TABLE} (id varchar(20) primary key, removed_flag bit(1), wide_flag bit(8), real_flag boolean)`);
        await knex.raw(`insert into ${TABLE} values ('a', b'0', b'00000000', false), ('b', b'1', b'00000100', true), ('c', null, null, null)`);
        await driver.registerExternalObject({
          name: TABLE,
          external: { remoteName: TABLE, columnMap: { removed_flag: 'removed' } },
          fields: { removed: { type: 'boolean' }, wide_flag: { type: 'boolean' }, real_flag: { type: 'toggle' } },
        } as never);
      }, LIVE_CELL_TIMEOUT_MS);

      afterAll(async () => {
        await (driver as unknown as Knexed).knex.raw(`drop table if exists ${TABLE}`);
        await driver.disconnect();
      });

      it('find reads the stored bit, and a real boolean as before', async () => {
        expect(await read('removed')).toEqual([false, true, null]);
        expect(await read('real_flag')).toEqual([false, true, null]);
      });

      it('an object that already has a wider bit as boolean reads whether any bit is set', async () => {
        expect(await read('wide_flag')).toEqual([false, true, null]);
      });

      it('findOne reads what find reads', async () => {
        expect(await driver.findOne(TABLE, { where: { id: 'a' } } as DriverQuery)).toMatchObject({ removed: false });
        expect(await driver.findOne(TABLE, { where: { id: 'b' } } as DriverQuery)).toMatchObject({ removed: true });
      });

      const FLAGS = ['removed', 'real_flag'];
      const ids = async (where: unknown) =>
        ((await driver.find(TABLE, { where } as DriverQuery)) as Array<{ id: string }>).map((row) => row.id).sort();

      it.each(FLAGS)('distinct and a group key of %s read what find reads', async (flag) => {
        expect(new Set(await driver.distinct(TABLE, flag))).toEqual(new Set([false, true, null]));
        const groups = (await driver.aggregate(TABLE, {
          groupBy: [flag, { field: flag, alias: 'again' }],
          aggregations: [{ function: 'count', alias: 'n' }],
        } as DriverQuery)) as Array<Record<string, unknown>>;
        expect(new Set(groups.map((row) => row[flag]))).toEqual(new Set([false, true, null]));
        expect(groups.every((row) => row.again === row[flag] && row.n === 1)).toBe(true);
      });

      it.each(FLAGS)('a filter on %s finds the rows find reads that way', async (flag) => {
        expect(await ids({ [flag]: true })).toEqual(['b']);
        expect(await ids({ [flag]: false })).toEqual(['a']);
        expect(await ids({ [flag]: { $eq: false } })).toEqual(['a']);
        expect(await ids({ [flag]: { $ne: true } })).toEqual(['a', 'c']);
        expect(await ids({ [flag]: { $in: [true, false] } })).toEqual(['a', 'b']);
        expect(await ids({ [flag]: { $nin: [true] } })).toEqual(['a', 'c']);
        expect(await ids({ [flag]: null })).toEqual(['c']);
        expect(await ids({ $or: [{ [flag]: true }, { [flag]: { $null: true } }] })).toEqual(['b', 'c']);
        expect(await driver.count(TABLE, { where: { [flag]: false } } as DriverQuery)).toBe(1);
      });

      it.each(FLAGS)('min, max, avg, sum and the counts over %s answer numbers', async (flag) => {
        const aggregations = [
          { function: 'min', field: flag, alias: 'mn' },
          { function: 'max', field: flag, alias: 'mx' },
          { function: 'avg', field: flag, alias: 'av' },
          { function: 'sum', field: flag, alias: 'su' },
          { function: 'count_distinct', field: flag, alias: 'cd' },
          { function: 'max', field: flag, alias: 'set', filter: { [flag]: true } },
          { function: 'max', field: flag, alias: 'unset', filter: { [flag]: false } },
        ];
        expect(await driver.aggregate(TABLE, { aggregations } as unknown as DriverQuery)).toEqual([
          { mn: 0, mx: 1, av: 0.5, su: 1, cd: 2, set: 1, unset: 0 },
        ]);
        const rows = (await driver.aggregate(TABLE, { groupBy: ['id'], aggregations: aggregations.slice(0, 3) } as unknown as DriverQuery)) as Array<{ id: string }>;
        expect(rows.sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual([
          { id: 'a', mn: 0, mx: 0, av: 0 },
          { id: 'b', mn: 1, mx: 1, av: 1 },
          { id: 'c', mn: null, mx: null, av: null },
        ]);
      });

      it('a write stores the bit it names, on every write door', async () => {
        const removedOf = async (id: string) => ((await driver.findOne(TABLE, { where: { id } } as DriverQuery)) as Record<string, unknown>).removed;
        expect(await driver.create(TABLE, { id: 'w1', removed: true, real_flag: false })).toMatchObject({ removed: true, real_flag: false });
        await driver.update(TABLE, 'w1', { removed: false, real_flag: true });
        expect(await driver.findOne(TABLE, { where: { id: 'w1' } } as DriverQuery)).toMatchObject({ removed: false, real_flag: true });
        await driver.bulkCreate(TABLE, [{ id: 'w2', removed: true }, { id: 'w3', removed: false }]);
        expect([await removedOf('w2'), await removedOf('w3')]).toEqual([true, false]);
        await driver.updateMany(TABLE, { where: { id: { $in: ['w2', 'w3'] }, removed: true } } as DriverQuery, { removed: false });
        expect(await removedOf('w2')).toBe(false);
        await driver.upsert(TABLE, { id: 'w3', removed: true }, ['id']);
        expect(await removedOf('w3')).toBe(true);
        await driver.update(TABLE, 'w3', { removed: null });
        expect(await removedOf('w3')).toBeNull();
        await driver.deleteMany(TABLE, { where: { id: { $in: ['w1', 'w2', 'w3'] } } } as DriverQuery);
      });

      if (cell.id === 'pg') {
        it('true or false for a wider bit is refused as a value, not a fault', async () => {
          await expect(driver.update(TABLE, 'a', { wide_flag: true })).rejects.toMatchObject({
            code: 'VALIDATION_FAILED',
            status: 400,
            fields: [{ field: 'wide_flag', code: 'invalid_type' }],
          });
          await expect(driver.create(TABLE, { id: 'x', removed: false, wide_flag: false })).rejects.toMatchObject({
            code: 'VALIDATION_FAILED',
            status: 400,
            fields: [],
          });
        });
      }
    });
  });
}
