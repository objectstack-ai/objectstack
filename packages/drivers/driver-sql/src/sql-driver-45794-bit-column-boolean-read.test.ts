// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45794] A `bit(1)` column drafted as `boolean` reads `false` for 0 and `true`
 * for 1. `mysql2` answers it as a `Buffer` and node-postgres as the text `'0'`,
 * and `Boolean()` of either is `true`.
 *
 * The live part runs on the external table an import would bind: raw DDL and
 * `registerExternalObject`. A real `boolean` column is read beside it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SqlDriver } from './sql-driver.js';
import { presentBitText, presentStoredBoolean } from './sql-driver-sqlite-serialisation.js';
import { LIVE_CELL_TIMEOUT_MS, LIVE_DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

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
        const knex = (driver as unknown as { knex: import('knex').Knex }).knex;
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
        await (driver as unknown as { knex: import('knex').Knex }).knex.raw(`drop table if exists ${TABLE}`);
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

      if (cell.id === 'mysql') {
        it('distinct, a group key and a filter read the same boolean on MySQL', async () => {
          expect(new Set(await driver.distinct(TABLE, 'removed'))).toEqual(new Set([false, true, null]));
          const groups = (await driver.aggregate(TABLE, {
            groupBy: ['removed'],
            aggregations: [{ function: 'count', alias: 'n' }],
          } as DriverQuery)) as Array<Record<string, unknown>>;
          expect(new Set(groups.map((row) => row.removed))).toEqual(new Set([false, true, null]));
          const ids = async (where: unknown) =>
            ((await driver.find(TABLE, { where } as DriverQuery)) as Array<{ id: string }>).map((row) => row.id).sort();
          expect(await ids({ removed: true })).toEqual(['b']);
          expect(await ids({ removed: false })).toEqual(['a']);
          expect(await ids({ removed: { $ne: true } })).toEqual(['a', 'c']);
          expect(await ids({ removed: { $in: [true, false] } })).toEqual(['a', 'b']);
        });
      }
    });
  });
}
