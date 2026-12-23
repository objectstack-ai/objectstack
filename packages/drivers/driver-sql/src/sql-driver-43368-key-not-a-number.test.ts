// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43368] A key text that is no number, over a number key of an external table.
 *
 * MySQL reads such a text as the number it starts with, else as 0. By `'1abc'`
 * a read answered row 1; by an empty text or a space an UPDATE changed row 0 and
 * a DELETE removed it. Without strict mode the writes by `'1abc'` went through too.
 *
 * MySQL runs in the "Temporal Conformance (live PG + MySQL)" job. The other
 * dialects never read a number out of such a text; their cells pin that no row
 * is reached there either.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';
import knex from 'knex';
import { forObject } from './builder-object.js';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeys, primeKeyColumnTypes, type KeyColumnHost } from './sql-driver-federated-key-text.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const NUMBERS = 'os43368_numbers';
const TEXTS = 'os43368_texts';
const CHILDREN = 'os43368_children';
const MANAGED = 'os43368_managed';
const KEYS = ['0', '1', '2'];
/** `'\u00a01'` starts with a no-break space, which MySQL does not skip: it reads 0. */
const NOT_NUMBERS = ['', ' ', 'abc', '1abc', '1 x', '1.5x', '1e', '0x1', '-', 'NaN', '\u00a01'];
const BYPASS = { bypassTenantAudit: true } as never;
const refusedWrite = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id' })] };
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a key text that is no number', (c) => {
    const mysql = c.id === 'mysql';
    // PostgreSQL 16 reads '0x1' as the integer 1, so there it names row 1.
    const notNumbers = c.id === 'pg' ? NOT_NUMBERS.filter((text) => text !== '0x1') : NOT_NUMBERS;
    const modes = mysql ? ['strict', 'not strict'] : ['default'];
    const types = mysql ? ['bigint', 'decimal(20,0)', 'double'] : ['bigint'];
    for (const mode of modes) {
      for (const type of types) {
        describe(`over a ${type} key (${c.label}, ${mode} mode)`, () => {
          let driver: SqlDriver;

          beforeEach(async () => {
            if (!driver) {
              const config = c.config() as Record<string, unknown>;
              driver = new SqlDriver({
                ...config,
                ...(mode === 'not strict' && {
                  pool: {
                    min: 0, max: 2,
                    afterCreate: (conn: { query: (sql: string, done: (err: unknown) => void) => void }, done: (err: unknown, conn: unknown) => void) =>
                      conn.query("set session sql_mode = ''", (err) => done(err, conn)),
                  },
                }),
                schemaMode: 'external',
              } as never);
              // Every refusal below is an unmarked filter's, whose detail goes to the log.
              (driver as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
              const fields = { id: { type: 'text' }, title: { type: 'text' } };
              for (const name of [NUMBERS, TEXTS]) driver.registerExternalObject({ name, external: { remoteName: name }, fields });
              driver.registerExternalObject({
                name: CHILDREN, external: { remoteName: CHILDREN },
                fields: { ...fields, parent: { type: 'lookup', reference: NUMBERS } },
              } as never);
            }
            const run = (sql: string, bindings: string[] = []) => driver.getKnex().raw(sql, bindings);
            await drop();
            await run(`create table ${NUMBERS} (id ${type} primary key, title varchar(50))`);
            await run(`create table ${TEXTS} (id varchar(50) primary key, title varchar(50))`);
            await run(`create table ${CHILDREN} (id ${type} primary key, title varchar(50), parent ${type})`);
            for (const key of KEYS) {
              await run(`insert into ${NUMBERS} (id, title) values (${key}, '${key}')`);
              await run(`insert into ${CHILDREN} (id, title, parent) values (${key}, '${key}', ${key})`);
            }
          });

          const drop = async () => {
            for (const table of [NUMBERS, TEXTS, CHILDREN]) await driver.getKnex().raw(`drop table if exists ${table}`);
          };
          afterAll(async () => {
            if (!driver) return;
            await drop();
            await driver.disconnect();
          });

          const titles = async (object: string, where?: unknown) =>
            (await driver.find(object, { ...(where ? { where } : {}) } as never, BYPASS)).map((row) => row.title).sort();

          const writes = (id: string) => [
            ['update', () => driver.update(NUMBERS, id, { title: 'x' }, BYPASS)],
            ['delete', () => driver.delete(NUMBERS, id, BYPASS)],
            ['bulkUpdate', () => driver.bulkUpdate(NUMBERS, [{ id, data: { title: 'x' } }], BYPASS)],
            ['bulkDelete', () => driver.bulkDelete(NUMBERS, [id], BYPASS)],
          ] as const;
          const filtered = (where: FilterCondition) => [
            ['findOne', () => driver.findOne(NUMBERS, { where } as never, BYPASS)],
            ['count', () => driver.count(NUMBERS, { where } as never, BYPASS)],
            ['distinct', () => driver.distinct(NUMBERS, 'title', where, BYPASS)],
            ['aggregate', () => driver.aggregate(NUMBERS, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS)],
            ['updateMany', () => driver.updateMany(NUMBERS, { where } as never, { title: 'x' }, BYPASS)],
            ['deleteMany', () => driver.deleteMany(NUMBERS, { where } as never, BYPASS)],
          ] as const;

          it('reaches no row at a read or a write', async () => {
            for (const id of notNumbers) {
              // PostgreSQL faults on the text itself, which reaches no row either.
              for (const where of [{ id }, { id: { $in: [id] } }]) {
                expect(await titles(NUMBERS, where).catch(() => []), JSON.stringify(where)).toEqual([]);
              }
              expect(await titles(CHILDREN, { parent: id }).catch(() => []), `parent ${id}`).toEqual([]);
              for (const [, call] of [...writes(id), ...filtered({ id } as FilterCondition)]) await call().catch(() => undefined);
              expect(await titles(NUMBERS), JSON.stringify(id)).toEqual(KEYS);
            }
          });

          if (mysql) {
            it('refuses it with a 400 at every door and operator', async () => {
              for (const id of NOT_NUMBERS) {
                for (const [door, call] of [
                  ...writes(id),
                  ['create', () => driver.create(NUMBERS, { id, title: 'x' }, BYPASS)],
                  ['bulkCreate', () => driver.bulkCreate(NUMBERS, [{ id: '5', title: 'x' }, { id, title: 'x' }], BYPASS)],
                  ['upsert', () => driver.upsert(NUMBERS, { id, title: 'x' }, ['id'], BYPASS)],
                ] as const) {
                  await expect(call(), `${door} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedWrite);
                }
                for (const [door, call] of filtered({ id } as FilterCondition)) {
                  await expect(call(), `${door} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedFilter);
                }
                for (const where of [
                  { id: { $ne: id } }, { id: { $in: ['1', id] } }, { id: { $nin: [id] } }, { id: { $gt: id } },
                  { id: { $between: [id, '2'] } }, { $or: [{ title: 'none' }, { id }] }, { $not: { id } },
                ]) {
                  await expect(titles(NUMBERS, where), JSON.stringify(where)).rejects.toMatchObject(refusedFilter);
                }
                await expect(titles(CHILDREN, { parent: id }), `parent ${id}`).rejects.toMatchObject(refusedFilter);
              }
              expect(await titles(NUMBERS)).toEqual(KEYS);
            });

            it('a number still reaches its row, with a sign, leading zeros or spaces around it', async () => {
              for (const id of ['1', '+1', '01', ' 1 ', '1\n']) {
                expect(await titles(NUMBERS, { id }), JSON.stringify(id)).toEqual(['1']);
                expect(await titles(CHILDREN, { parent: { $in: [id] } }), JSON.stringify(id)).toEqual(['1']);
              }
              expect(await driver.update(NUMBERS, '0', { title: 'zero' }, BYPASS)).toMatchObject({ title: 'zero' });
              expect(await driver.delete(NUMBERS, '1', BYPASS)).toBe(true);
              expect(await titles(NUMBERS)).toEqual(['2', 'zero']);
            });
          }

          it('is a whole key in a table keyed by text', async () => {
            // A trailing space is left out: whether it counts is the column's collation.
            for (const id of NOT_NUMBERS.filter((text) => text !== ' ')) {
              await driver.getKnex().raw(`insert into ${TEXTS} (id, title) values (?, 'kept')`, [id]);
              expect(await titles(TEXTS, { id }), JSON.stringify(id)).toEqual(['kept']);
              expect(await driver.update(TEXTS, id, { title: 'changed' }, BYPASS), JSON.stringify(id)).toMatchObject({ id });
              expect(await driver.delete(TEXTS, id, BYPASS), JSON.stringify(id)).toBe(true);
            }
          });

          it('a field that names no record is compared as before', async () => {
            expect(await titles(NUMBERS, { title: 'abc' })).toEqual([]);
            expect(await titles(NUMBERS, { title: { $ne: '' } })).toEqual(KEYS);
          });
        });
      }
    }

    if (mysql) {
      it('MySQL: the catalog is read once for an external table, and never for a managed one', async () => {
        const driver = new SqlDriver(c.config());
        try {
          const knex = driver.getKnex();
          await knex.raw(`drop table if exists ${TEXTS}`);
          await knex.raw(`create table ${TEXTS} (id varchar(50) primary key, title varchar(50))`);
          driver.registerExternalObject({ name: TEXTS, external: { remoteName: TEXTS }, fields: { id: { type: 'text' }, title: { type: 'text' } } });
          await driver.initObjects([{ name: MANAGED, fields: { title: { type: 'text' } } }] as never);
          const reads: string[] = [];
          knex.on('query', ({ sql, bindings }: { sql: string; bindings?: unknown[] }) => {
            if (/information_schema\.COLUMNS/i.test(sql)) reads.push(String(bindings?.slice(-1)[0]));
          });
          for (let i = 0; i < 3; i += 1) {
            await driver.find(MANAGED, { where: { title: 'abc' } } as never, BYPASS);
            await driver.find(TEXTS, { where: { id: 'abc' } } as never, BYPASS);
            await driver.delete(TEXTS, 'abc', BYPASS);
          }
          expect(reads).toEqual([TEXTS]);
        } finally {
          await driver.getKnex().raw(`drop table if exists ${TEXTS}`);
          await driver.getKnex().raw(`drop table if exists ${MANAGED}`);
          await driver.disconnect();
        }
      });
    }
  });
}

describe('the MySQL rule, with no server', () => {
  const db = knex({ client: 'mysql2' });
  const host = {
    getBuilder: (object: string) => forObject(db(object), object),
    remoteColumn: (_object: string, _field: string, column: string) => column,
    physicalTableByObject: { [NUMBERS]: NUMBERS },
  } as unknown as Parameters<typeof assertExactKeys>[0];
  /** The caller's transaction, which answers the catalog read. */
  const answering = (type: string) => ({ transaction: { raw: async () => [[{ name: 'id', type }]] } }) as never;

  it('refuses a text that is no number over each number type, and takes a number', async () => {
    for (const type of ['int', 'bigint', 'double', 'decimal']) {
      // The column types are kept by client, so each type needs its own.
      const fresh = knex({ client: 'mysql2' });
      const own = { ...host, getBuilder: (object: string) => forObject(fresh(object), object) } as typeof host;
      for (const id of NOT_NUMBERS) {
        await expect(assertExactKeys(own, NUMBERS, [id], answering(type)), `${type} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedWrite);
      }
      for (const id of ['1', '+1', '-1', '01', ' 1 ', '1\n']) {
        await expect(assertExactKeys(own, NUMBERS, [id], answering(type)), `${type} ${JSON.stringify(id)}`).resolves.toBeUndefined();
      }
    }
    await expect(assertExactKeys(host, NUMBERS, NOT_NUMBERS, answering('varchar'))).resolves.toBeUndefined();
  });

  it('judges a long run of digits with a tail in linear time', async () => {
    // Any filter on any table brings its texts here. A pattern that backtracks takes minutes on these.
    const managed = { getBuilder: (object: string) => db(object) } as unknown as KeyColumnHost;
    const digits = '1'.repeat(1_000_000);
    const started = performance.now();
    for (const tail of ['x', '.x', 'e', ' x']) await primeKeyColumnTypes(managed, MANAGED, { title: digits + tail });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
