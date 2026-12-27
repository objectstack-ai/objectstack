// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45794] A `bit(1)` column drafted as `boolean` reads `false` for 0 and `true`
 * for 1. `mysql2` answers it as a `Buffer` and node-postgres as the text `'0'`,
 * and `Boolean()` of either is `true`.
 *
 * A filter, a write, `distinct`, a group key and an aggregate over the column
 * answer as they do over a real `boolean`. On PostgreSQL a filter with true or
 * false over a wider bit column is refused: it would find no row.
 *
 * The live part runs on the external table an import would bind: raw DDL and
 * `registerExternalObject`. A real `boolean` column is read beside it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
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

        describe('a filter with true or false over a wider bit column', () => {
          const WIDE = 'wide_45794';
          const refused = { code: 'INVALID_FILTER', status: 400 };
          const knexOf = (d: SqlDriver) => (d as unknown as Knexed).knex;
          const opened: SqlDriver[] = [];
          /** A driver of its own, so with no reading of the catalog yet. */
          const open = async () => {
            const fresh = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as never);
            opened.push(fresh);
            // An unmarked filter's detail goes to the log.
            (fresh as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
            const flag = { type: 'boolean' };
            await fresh.registerExternalObject({
              name: WIDE,
              external: { remoteName: WIDE, columnMap: { flag_bits: 'renamed' } },
              fields: { wide: flag, renamed: flag, varying: flag, one: flag, real_flag: flag, small: flag },
            } as never);
            return fresh;
          };
          const catalogReads = (d: SqlDriver) => {
            const seen: string[] = [];
            knexOf(d).on('query', ({ sql }: { sql: string }) => { if (sql.includes('pg_attribute')) seen.push(sql); });
            return seen;
          };
          const idsBy = async (d: SqlDriver, where: unknown, options?: unknown) =>
            ((await d.find(WIDE, { where } as DriverQuery, options as never)) as Array<{ id: string }>).map((row) => row.id).sort();
          let doors: SqlDriver;

          beforeAll(async () => {
            doors = await open();
            const knex = knexOf(doors);
            await knex.raw(`drop table if exists ${WIDE}`);
            await knex.raw(`create table ${WIDE} (id varchar(20) primary key, wide bit(8), flag_bits bit(2), varying bit varying(8), one bit(1), real_flag boolean, small smallint)`);
            await knex.raw(`insert into ${WIDE} values ('a', b'00000000', b'00', b'0', b'0', false, 0), ('b', b'00000001', b'01', b'1', b'1', true, 1), ('c', null, null, null, null, null, null)`);
          }, LIVE_CELL_TIMEOUT_MS);

          afterAll(async () => {
            await knexOf(doors).raw(`drop table if exists ${WIDE}`);
            for (const d of opened) await d.disconnect();
          });

          const BINDS_A_BOOLEAN: Array<[string, (field: string) => unknown, string[]]> = [
            ['the shorthand', (field) => ({ [field]: true }), ['b']],
            ['$eq', (field) => ({ [field]: { $eq: false } }), ['a']],
            ['$ne', (field) => ({ [field]: { $ne: true } }), ['a', 'c']],
            ['$in', (field) => ({ [field]: { $in: [true, false] } }), ['a', 'b']],
            ['$nin', (field) => ({ [field]: { $nin: [true] } }), ['a', 'c']],
            ['$not', (field) => ({ $not: { [field]: true } }), ['a']],
            ['$not of an operator', (field) => ({ $not: { [field]: { $eq: true } } }), ['a']],
            ['$or', (field) => ({ $or: [{ [field]: true }, { id: 'a' }] }), ['a', 'b']],
            ['$gte', (field) => ({ [field]: { $gte: true } }), ['b']],
            ['$between', (field) => ({ [field]: { $between: [false, true] } }), ['a', 'b']],
          ];

          it.each(BINDS_A_BOOLEAN)('%s is refused, and answers over a bit(1), a boolean and a whole number', async (_name, where, rows) => {
            for (const field of ['wide', 'renamed', 'varying']) await expect(idsBy(doors, where(field)), field).rejects.toMatchObject(refused);
            for (const field of ['one', 'real_flag', 'small']) expect(await idsBy(doors, where(field)), field).toEqual(rows);
          });

          it("names the field in the refusal of a caller's own filter, and withholds it from any other", async () => {
            const own = idsBy(doors, markFilterSubtreeProvenance({ renamed: true }, 'author'));
            await expect(own).rejects.toMatchObject({ ...refused, message: expect.stringContaining('"renamed"') });
            await expect(idsBy(doors, { renamed: true })).rejects.toMatchObject({ ...refused, message: expect.not.stringContaining('renamed') });
          });

          it('every door that takes a filter refuses it, and no row changes', async () => {
            const where = { wide: true };
            const counted = { function: 'count', alias: 'n' };
            for (const call of [
              () => doors.findOne(WIDE, { where } as DriverQuery),
              () => doors.count(WIDE, { where } as DriverQuery),
              () => doors.distinct(WIDE, 'id', where as never),
              () => doors.aggregate(WIDE, { where, aggregations: [counted] } as unknown as DriverQuery),
              () => doors.aggregate(WIDE, { aggregations: [{ ...counted, filter: where }] } as unknown as DriverQuery),
              () => doors.updateMany(WIDE, { where: { wide: { $ne: true } } } as DriverQuery, { one: true }),
              () => doors.deleteMany(WIDE, { where: { wide: { $ne: true } } } as DriverQuery),
            ]) await expect(call()).rejects.toMatchObject(refused);
            expect(await idsBy(doors, { one: false })).toEqual(['a']);
            expect(await doors.count(WIDE)).toBe(3);
          });

          it('a null check still answers, and reads no catalog', async () => {
            const fresh = await open();
            const reads = catalogReads(fresh);
            for (const field of ['wide', 'renamed', 'varying']) {
              for (const where of [{ [field]: null }, { [field]: { $null: true } }, { [field]: { $exists: false } }]) expect(await idsBy(fresh, where)).toEqual(['c']);
              for (const where of [{ [field]: { $null: false } }, { [field]: { $exists: true } }]) expect(await idsBy(fresh, where)).toEqual(['a', 'b']);
            }
            expect(reads).toHaveLength(0);
          });

          it('reads the catalog once for two filters, and sends the statement it always did', async () => {
            const fresh = await open();
            const reads = catalogReads(fresh);
            const sent: Array<{ sql: string; bindings: unknown[] }> = [];
            knexOf(fresh).on('query', (q: { sql: string; bindings: unknown[] }) => { if (!q.sql.includes('pg_attribute')) sent.push(q); });
            expect(await idsBy(fresh, { one: true })).toEqual(['b']);
            await expect(idsBy(fresh, { wide: true })).rejects.toMatchObject(refused);
            expect(reads).toHaveLength(1);
            expect(sent.map(({ sql, bindings }) => [sql, bindings])).toEqual([[`select * from "${WIDE}" where "one" = $1`, ['1']]]);
          });

          it('goes on when the catalog cannot be read, and keeps the transaction of the caller', async () => {
            const fresh = await open();
            const reads = catalogReads(fresh);
            const trx = await knexOf(fresh).transaction();
            try {
              // The savepoint is real. The statement in it fails, as one without rights on the catalog does.
              const failing = new Proxy(trx, {
                get: (target, key) => key !== 'transaction'
                  ? Reflect.get(target, key)
                  : (work: (savepoint: unknown) => unknown) => target.transaction(async (savepoint) => work({ raw: () => savepoint.raw('select 1/0 as pg_attribute') })),
              });
              expect(await idsBy(fresh, { one: true }, { transaction: failing })).toEqual(['b']);
              expect(await idsBy(fresh, { wide: true }, { transaction: failing })).toEqual([]);
              expect(reads).toHaveLength(2);
              await expect(idsBy(fresh, { wide: true }, { transaction: trx })).rejects.toMatchObject(refused);
              expect(await idsBy(fresh, { one: true }, { transaction: trx })).toEqual(['b']);
            } finally {
              await trx.rollback();
            }
          });
        });
      }
    });
  });
}
