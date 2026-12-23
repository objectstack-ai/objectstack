// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43005] A number with a fraction, compared with a column that holds
 * integers, selects the same rows on every database.
 *
 * PostgreSQL refused each of these filters (`22P02`, a 500): it read `'3.5'` as
 * the column's integer type. See `sql-driver-integer-column-comparand.ts`.
 *
 * SQLite runs everywhere; PostgreSQL and MySQL run in the "Temporal Conformance
 * (live PG + MySQL)" job.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const OWN = 'os43005_reviews';
const EXTERNAL = 'os43005_external';
const BYPASS = { bypassTenantAudit: true } as never;

/** Every way to compare a field with a fraction, and the rows it selects of values 3, 4, 5 and none. */
const COMPARISONS: ReadonlyArray<readonly [comparand: unknown, rows: string[]]> = [
  [{ $gt: 3.5 }, ['4', '5']],
  [{ $gte: 3.5 }, ['4', '5']],
  [{ $lt: 4.5 }, ['3', '4']],
  [{ $lte: 4.5 }, ['3', '4']],
  [{ $gt: -0.5, $lt: 3.5 }, ['3']],
  [{ $gt: 1e-7 }, ['3', '4', '5']],
  [3.5, []],
  [{ $eq: 3.5 }, []],
  [{ $ne: 3.5 }, ['3', '4', '5', 'none']],
  [{ $in: [3.5, 4] }, ['4']],
  [{ $in: [3.5] }, []],
  [{ $nin: [3.5, 4] }, ['3', '5', 'none']],
  [{ $between: [3.5, 4.5] }, ['4']],
  [{ $between: [3, 4.5] }, ['3', '4']],
];

/** The declared types a number may be compared with, each stored as this driver stores it. */
const NUMBER_TYPES = ['rating', 'integer', 'int', 'number', 'currency', 'percent', 'slider', 'progress'];

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a fraction compared with an integer column', (c) => {
    describe(`a fraction compared with an integer column (${c.label})`, () => {
      let driver: SqlDriver;
      const sent: string[] = [];

      const connect = () => {
        const made = new SqlDriver(c.config());
        // The refusals below are unmarked filters', whose detail goes to the log.
        (made as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
        return made;
      };
      const drop = async () => {
        for (const table of [OWN, EXTERNAL]) await driver.getKnex().raw(`drop table if exists ${table}`);
      };
      const seed = async () => {
        await driver.getKnex()(OWN).del();
        for (const value of [3, 4, 5, null]) {
          const row = Object.fromEntries(NUMBER_TYPES.map((type) => [`a_${type}`, value]));
          await driver.create(OWN, { id: `r${value}`, title: String(value ?? 'none'), ...row }, BYPASS);
        }
      };

      beforeAll(async () => {
        driver = connect();
        await drop();
        await driver.initObjects([{
          name: OWN,
          fields: { title: { type: 'text' }, ...Object.fromEntries(NUMBER_TYPES.map((type) => [`a_${type}`, { type }])) },
        }] as never);
        const run = (sql: string) => driver.getKnex().raw(sql);
        await run(`create table ${EXTERNAL} (id integer primary key, title varchar(20), small_no smallint, int_no integer, big_no bigint, real_no real, double_no double precision, exact_no numeric(10,2))`);
        for (const n of [3, 4, 5]) await run(`insert into ${EXTERNAL} values (${n}, '${n}', ${n}, ${n}, ${n}, ${n}, ${n}, ${n})`);
        await run(`insert into ${EXTERNAL} (id, title) values (9, 'none')`);
        // Held inexactly by a `real`: a comparison made wider than the column misses it.
        await run(`insert into ${EXTERNAL} (id, title, real_no) values (33, '3.3', 3.3)`);
        driver.registerExternalObject({
          name: EXTERNAL, external: { remoteName: EXTERNAL, columnMap: { small_no: 'small' } },
          fields: {
            id: { type: 'number' }, title: { type: 'text' }, small: { type: 'number' }, int_no: { type: 'number' },
            big_no: { type: 'number' }, real_no: { type: 'number' }, double_no: { type: 'number' }, exact_no: { type: 'number' },
          },
        } as never);
        driver.getKnex().on('query', ({ sql }: { sql: string }) => sent.push(sql));
      });
      beforeEach(async () => {
        await seed();
        sent.length = 0;
      });
      afterAll(async () => {
        if (!driver) return;
        await drop();
        await driver.disconnect();
      });

      const titles = async (object: string, where: unknown, options: object = {}, on = driver) =>
        (await on.find(object, { where } as never, { ...(BYPASS as object), ...options } as never)).map((row) => String(row.title)).sort();

      it('every operator, over every number type this driver stores', async () => {
        for (const type of NUMBER_TYPES) {
          for (const [comparand, rows] of COMPARISONS) {
            expect(await titles(OWN, { [`a_${type}`]: comparand }), `${type} ${JSON.stringify(comparand)}`).toEqual(rows);
          }
        }
      });

      it('every operator, over the integer columns of an external table', async () => {
        for (const field of ['small', 'int_no', 'big_no', 'double_no', 'exact_no']) {
          for (const [comparand, rows] of COMPARISONS) {
            const found = (await titles(EXTERNAL, { [field]: comparand })).filter((title) => title !== '3.3');
            expect(found, `${field} ${JSON.stringify(comparand)}`).toEqual(rows);
          }
        }
        expect(await titles(EXTERNAL, { id: { $gt: 4.5, $lt: 9.5 } })).toEqual(['5', 'none']);
      });

      it('beside other conditions, and nested', async () => {
        const f = 'a_rating';
        expect(await titles(OWN, { title: '4', [f]: { $gt: 3.5 } })).toEqual(['4']);
        expect(await titles(OWN, { title: { $ne: '4' }, [f]: 3.5 })).toEqual([]);
        expect(await titles(OWN, { $or: [{ [f]: { $lt: 3.5 } }, { [f]: { $gt: 4.5 } }] })).toEqual(['3', '5']);
        expect(await titles(OWN, { $or: [{ [f]: 3.5 }, { title: '4' }] })).toEqual(['4']);
        expect(await titles(OWN, { $not: { [f]: { $gt: 3.5 } } })).toEqual(['3']);
        expect(await titles(OWN, { $and: [{ $not: { $or: [{ [f]: { $gt: 4.5 } }] } }, { [f]: { $gt: 3.5 } }] })).toEqual(['4']);
      });

      it('every door that takes a filter', async () => {
        const where = { a_rating: { $gt: 3.5 } };
        const q = { where } as never;
        expect(await driver.findOne(OWN, { where: { a_rating: { $gt: 4.5 } } } as never, BYPASS)).toMatchObject({ title: '5' });
        expect(await driver.count(OWN, q, BYPASS)).toBe(2);
        expect((await driver.distinct(OWN, 'title', where as never, BYPASS)).sort()).toEqual(['4', '5']);
        await expect(driver.explain(OWN, q, BYPASS)).resolves.toBeDefined();
        await expect(driver.findWithWindowFunctions(OWN, { where, windowFunctions: [] } as never, BYPASS)).resolves.toHaveLength(2);
        const count = { function: 'count', alias: 'n' };
        for (const query of [{ where, aggregations: [count] }, { aggregations: [{ ...count, filter: where }] }]) {
          const [row] = await driver.aggregate(OWN, query as never, BYPASS);
          expect(Number(row.n), JSON.stringify(query)).toBe(2);
        }
        expect(await driver.updateMany(OWN, q, { title: 'changed' }, BYPASS)).toBe(2);
        expect(await titles(OWN, {})).toEqual(['3', 'changed', 'changed', 'none']);
        expect(await driver.deleteMany(OWN, q, BYPASS)).toBe(2);
        expect(await titles(OWN, {})).toEqual(['3', 'none']);
      });

      // A second connection to an in-memory SQLite is another database.
      it.runIf(c.live)('inside the caller\'s transaction, which stays usable, before anything else was read', async () => {
        const fresh = connect();
        try {
          fresh.registerExternalObject({ name: EXTERNAL, external: { remoteName: EXTERNAL }, fields: { title: { type: 'text' }, int_no: { type: 'number' } } } as never);
          const transaction = await fresh.beginTransaction();
          try {
            expect(await titles(EXTERNAL, { int_no: { $gt: 3.5 } }, { transaction }, fresh)).toEqual(['4', '5']);
            expect(await titles(EXTERNAL, { $or: [{ int_no: { $gt: 4.5 } }] }, { transaction }, fresh)).toEqual(['5']);
          } finally {
            await fresh.rollback(transaction);
          }
        } finally {
          await fresh.disconnect();
        }
      });

      it('a whole number keeps its statement, and reads no catalog', async () => {
        expect(await titles(OWN, { a_rating: { $gt: 3, $in: [4, 5] } })).toEqual(['4', '5']);
        expect(sent).toHaveLength(1);
        expect(sent[0]).not.toMatch(/cast/i);
      });

      if (c.id === 'pg') {
        it('a real column is compared as before, and still finds 3.3', async () => {
          expect(await titles(EXTERNAL, { real_no: 3.3 })).toEqual(['3.3']);
          expect(await titles(EXTERNAL, { real_no: { $in: [3.3, 4] } })).toEqual(['3.3', '4']);
          expect(sent.filter((sql) => /as numeric/i.test(sql))).toEqual([]);
        });

        it('only the fraction in a list is cast, and only over an integer column', async () => {
          await titles(OWN, { a_rating: { $in: [3.5, 4] }, a_number: { $gt: 3.5 } });
          expect(sent[sent.length - 1]!.match(/CAST\(/g)).toHaveLength(1);
        });

        it('a whole number still uses an index on the column', async () => {
          const knex = driver.getKnex();
          await knex.raw(`create index os43005_int on ${EXTERNAL} (int_no)`);
          sent.length = 0;
          await titles(EXTERNAL, { int_no: { $gt: 3 } });
          const plan = await knex.transaction(async (trx) => {
            await trx.raw('set local enable_seqscan = off');
            return JSON.stringify((await trx.raw(`explain ${sent[0]!.replace('$1', "'3'")}`)).rows);
          });
          expect(plan).toContain('os43005_int');
          expect(plan).toMatch(/Index Cond/);
        });

        it('with no reading of the column, the declared type decides', async () => {
          const fresh = connect();
          try {
            await fresh.initObjects([{ name: OWN, fields: { title: { type: 'text' }, a_rating: { type: 'rating' }, a_number: { type: 'number' } } }] as never);
            const raw = fresh.getKnex().client.raw;
            // The catalog read fails; every other statement is a builder's.
            fresh.getKnex().client.raw = function (this: unknown, sql: unknown, ...rest: unknown[]) {
              if (/pg_attribute/.test(String(sql))) throw new Error('no catalog');
              return raw.call(this, sql, ...rest);
            };
            expect(await titles(OWN, { a_rating: { $gt: 3.5 }, a_number: { $gt: 3.5 } }, {}, fresh)).toEqual(['4', '5']);
          } finally {
            await fresh.disconnect();
          }
        });

        it('a whole number no rating can hold is still refused as the filter\'s mistake', async () => {
          for (const stars of [1e12, 1e40]) {
            await expect(titles(OWN, { a_rating: { $gt: stars } })).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
          }
          expect(await titles(OWN, { a_rating: { $lt: 1e12 + 0.5 } })).toEqual(['3', '4', '5']);
        });
      }
    });
  });
}
