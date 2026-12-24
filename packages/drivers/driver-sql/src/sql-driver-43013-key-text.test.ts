// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43013] An external table whose number key is declared as text: a key text
 * the database would round is refused at every door, and reaches no other row.
 *
 * Before `sql-driver-federated-key-text.ts` a delete by `'9007199254740993.0'`
 * removed row 9007199254740992 on SQLite, one by `'9007199254740993.5'` removed
 * row ...994 on SQLite and MySQL, and PostgreSQL answered a 500.
 *
 * The same texts are whole keys in a table whose key is text, and both tables
 * are declared alike, so every case runs beside one of those.
 *
 * SQLite runs everywhere; PostgreSQL and MySQL run in the "Temporal Conformance
 * (live PG + MySQL)" job.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeyText, primeKeyColumnTypes, type KeyColumnHost, type KeyTextFilterHost } from './sql-driver-federated-key-text.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const NUMBERS = 'os43013_numbers';
const TEXTS = 'os43013_texts';
const CHILDREN = 'os43013_children';
/** `NUMBERS` again, its key renamed by `external.columnMap`. */
const RENAMED = 'os43013_renamed';
const EVEN = '9007199254740992';
const ODD = '9007199254740993';
const NEXT = '9007199254740994';
const SMALLEST = '-9223372036854775808';
const LARGEST = '9223372036854775807';
const KEYS = [SMALLEST, '1', EVEN, ODD, NEXT, LARGEST];
/** Each names no row of `NUMBERS`, or names it in a spelling the database rounds. */
const ROUNDED = [
  `${ODD}.0`, `${ODD}.5`, `${ODD}e0`, `${ODD}.`, '1.0', '1e0', '.1e1',
  '-9223372036854775809', '-9223372036854776832', '18446744073709551616',
];
const BYPASS = { bypassTenantAudit: true } as never;
const refusedWrite = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id' })] };
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a key text the database would round', (c) => {
    describe(`a number key declared as text (${c.label})`, () => {
      let driver: SqlDriver;

      beforeEach(async () => {
        if (!driver) {
          driver = new SqlDriver({ ...c.config(), schemaMode: 'external' });
          // Every refusal below is an unmarked filter's, whose detail goes to the log.
          (driver as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
          const fields = { id: { type: 'text' }, title: { type: 'text' } };
          for (const name of [NUMBERS, TEXTS]) driver.registerExternalObject({ name, external: { remoteName: name }, fields });
          driver.registerExternalObject({
            name: CHILDREN, external: { remoteName: CHILDREN },
            fields: { ...fields, parent: { type: 'lookup', reference: NUMBERS } },
          } as never);
          driver.registerExternalObject({ name: RENAMED, external: { remoteName: RENAMED, columnMap: { order_no: 'id' } }, fields });
        }
        const run = (sql: string) => driver.getKnex().raw(sql);
        await drop();
        await run(`create table ${NUMBERS} (id bigint primary key, title varchar(50))`);
        await run(`create table ${TEXTS} (id varchar(50) primary key, title varchar(50))`);
        await run(`create table ${CHILDREN} (id bigint primary key, title varchar(50), parent bigint)`);
        await run(`create table ${RENAMED} (order_no bigint primary key, title varchar(50))`);
        for (const key of KEYS) {
          await run(`insert into ${NUMBERS} (id, title) values (${key}, '${key}')`);
          await run(`insert into ${CHILDREN} (id, title, parent) values (${key}, '${key}', ${key})`);
          await run(`insert into ${RENAMED} (order_no, title) values (${key}, '${key}')`);
        }
        for (const key of ROUNDED) await run(`insert into ${TEXTS} (id, title) values ('${key}', '${key}')`);
      });

      const drop = async () => {
        for (const table of [NUMBERS, TEXTS, CHILDREN, RENAMED]) await driver.getKnex().raw(`drop table if exists ${table}`);
      };
      afterAll(async () => {
        if (!driver) return;
        await drop();
        await driver.disconnect();
      });

      const titles = async (object: string, where?: unknown) =>
        (await driver.find(object, { ...(where ? { where } : {}) } as never, BYPASS)).map((row) => row.title).sort();
      const all = [...KEYS].sort();

      it('the doors that take or store an id refuse it and write nothing', async () => {
        for (const id of ROUNDED) {
          for (const [door, call] of [
            ['update', () => driver.update(NUMBERS, id, { title: 'x' }, BYPASS)],
            ['bulkUpdate', () => driver.bulkUpdate(NUMBERS, [{ id, data: { title: 'x' } }], BYPASS)],
            ['delete', () => driver.delete(NUMBERS, id, BYPASS)],
            ['bulkDelete', () => driver.bulkDelete(NUMBERS, ['1', id], BYPASS)],
            ['create', () => driver.create(NUMBERS, { id, title: 'x' }, BYPASS)],
            ['bulkCreate', () => driver.bulkCreate(NUMBERS, [{ id: '5', title: 'x' }, { id, title: 'x' }], BYPASS)],
            ['upsert', () => driver.upsert(NUMBERS, { id, title: 'x' }, ['id'], BYPASS)],
            ['a renamed key', () => driver.delete(RENAMED, id, BYPASS)],
          ] as const) {
            await expect(call(), `${door} ${id}`).rejects.toMatchObject(refusedWrite);
          }
        }
        expect(await titles(NUMBERS)).toEqual(all);
        expect(await titles(RENAMED)).toEqual(all);
      });

      it('a filter on the key, or on a relation, refuses it at every door and operator', async () => {
        for (const id of ROUNDED) {
          for (const where of [
            { id }, { id: { $eq: id } }, { id: { $ne: id } }, { id: { $in: ['1', id] } }, { id: { $nin: [id] } },
            { id: { $gt: id } }, { id: { $between: [id, NEXT] } },
            { $or: [{ title: 'none' }, { id }] }, { $not: { id } },
          ]) {
            await expect(titles(NUMBERS, where), JSON.stringify(where)).rejects.toMatchObject(refusedFilter);
          }
          await expect(titles(CHILDREN, { parent: id }), `parent ${id}`).rejects.toMatchObject(refusedFilter);
          await expect(titles(RENAMED, { id }), `renamed ${id}`).rejects.toMatchObject(refusedFilter);
        }
        const where = { id: ROUNDED[1] } as FilterCondition;
        for (const [door, call] of [
          ['findOne', () => driver.findOne(NUMBERS, { where } as never, BYPASS)],
          ['count', () => driver.count(NUMBERS, { where } as never, BYPASS)],
          ['aggregate', () => driver.aggregate(NUMBERS, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS)],
          ['distinct', () => driver.distinct(NUMBERS, 'title', where, BYPASS)],
          ['explain', () => driver.explain(NUMBERS, { where } as never, BYPASS)],
          ['window functions', () => driver.findWithWindowFunctions(NUMBERS, { where, windowFunctions: [] } as never, BYPASS)],
          ['updateMany', () => driver.updateMany(NUMBERS, { where } as never, { title: 'x' }, BYPASS)],
          ['deleteMany', () => driver.deleteMany(NUMBERS, { where } as never, BYPASS)],
        ] as const) {
          await expect(call(), door).rejects.toMatchObject(refusedFilter);
        }
        expect(await titles(NUMBERS)).toEqual(all);
      });

      it('plain digits still reach their own row', async () => {
        for (const id of KEYS) {
          expect(await titles(NUMBERS, { id }), id).toEqual([id]);
          expect(await titles(CHILDREN, { parent: { $in: [id] } }), id).toEqual([id]);
        }
        expect(await driver.update(NUMBERS, ODD, { title: 'changed' }, BYPASS)).toMatchObject({ title: 'changed' });
        expect(await driver.delete(NUMBERS, EVEN, BYPASS)).toBe(true);
        expect(await titles(NUMBERS)).toEqual([SMALLEST, '1', NEXT, LARGEST, 'changed'].sort());
      });

      it('the same texts are whole keys in a table keyed by text', async () => {
        for (const id of ROUNDED) {
          expect(await titles(TEXTS, { id }), id).toEqual([id]);
          expect(await driver.update(TEXTS, id, { title: 'changed' }, BYPASS), id).toMatchObject({ id, title: 'changed' });
          expect(await driver.delete(TEXTS, id, BYPASS), id).toBe(true);
          expect(await driver.create(TEXTS, { id, title: 'again' }, BYPASS), id).toMatchObject({ id });
        }
      });

      it('a digit text past the column\'s 64 bits reaches no row, and is no fault of the database', async () => {
        const past = '9223372036854775808';
        if (c.label.includes('postgres')) {
          await expect(titles(NUMBERS, { id: past })).rejects.toMatchObject(refusedFilter);
          await expect(driver.delete(NUMBERS, past, BYPASS)).rejects.toMatchObject(refusedWrite);
        } else {
          expect(await titles(NUMBERS, { id: past })).toEqual([]);
          expect(await driver.delete(NUMBERS, past, BYPASS)).toBe(false);
        }
        expect(await titles(NUMBERS)).toEqual(all);
      });

      if (c.label.includes('mysql')) {
        it('MySQL: a decimal column compares one text exactly, whatever its spelling', async () => {
          const table = 'os43013_decimal';
          const knex = driver.getKnex();
          const cases = [
            ['decimal(30,0)', [EVEN, ODD, NEXT], [
              [`${EVEN}.5`, []], [`${ODD}.4`, []], [`${ODD}.0`, [ODD]], [`${ODD}e0`, [ODD]], ['9.007199254740993e15', [ODD]],
            ]],
            ['decimal(30,2)', [`${EVEN}.00`, `${ODD}.00`, `${ODD}.50`], [
              [`${EVEN}.505`, []], [`${ODD}.004`, []], [`${ODD}.500`, [`${ODD}.50`]], [`${ODD}.5e0`, [`${ODD}.50`]], [ODD, [`${ODD}.00`]],
            ]],
          ] as const;
          for (const [type, keys, texts] of cases) {
            await knex.raw(`drop table if exists ${table}`);
            // `id` is read through an index, `parent` is not.
            await knex.raw(`create table ${table} (id ${type} primary key, parent ${type}, title varchar(50))`);
            for (const key of keys) await knex.raw(`insert into ${table} values ('${key}', '${key}', '${key}')`);
            driver.registerExternalObject({
              name: table, external: { remoteName: table },
              fields: { id: { type: 'text' }, title: { type: 'text' }, parent: { type: 'lookup', reference: table } },
            } as never);
            for (const [text, reached] of texts) {
              expect(await titles(table, { id: text }), `${type} id ${text}`).toEqual(reached);
              expect(await titles(table, { parent: text }), `${type} parent ${text}`).toEqual(reached);
              expect(await titles(table, { parent: { $gte: text, $lte: text } }), `${type} range ${text}`).toEqual(reached);
              const trx = await driver.beginTransaction();
              try {
                expect(await driver.delete(table, text, { bypassTenantAudit: true, transaction: trx } as never), `${type} delete ${text}`)
                  .toBe(reached.length === 1);
              } finally {
                await driver.rollback(trx);
              }
            }
          }
          await knex.raw(`drop table ${table}`);
        });

        it('MySQL: a number followed by other characters is judged by the number', async () => {
          for (const id of [`${ODD}.5x`, '1.0abc', '1e0 x']) {
            await expect(titles(NUMBERS, { id }), id).rejects.toMatchObject(refusedFilter);
            await expect(driver.delete(NUMBERS, id, BYPASS), id).rejects.toMatchObject(refusedWrite);
          }
          expect(await titles(NUMBERS)).toEqual(all);
        });

        it('MySQL: a decimal key is reached by the spelling its record answers, at any size', async () => {
          for (const [type, keys] of [
            ['decimal(30,0)', [EVEN, ODD, '99999999999999999998', '99999999999999999999']],
            ['decimal(30,2)', [`${EVEN}.00`, `${ODD}.00`, `${ODD}.50`]],
          ] as const) {
            await driver.getKnex().raw(`drop table if exists ${NUMBERS}`);
            await driver.getKnex().raw(`create table ${NUMBERS} (id ${type} primary key, title varchar(50))`);
            for (const key of keys) await driver.getKnex().raw(`insert into ${NUMBERS} (id, title) values ('${key}', '${key}')`);
            // A new driver: this one may hold the column types of the table it replaced.
            const fresh = new SqlDriver({ ...c.config(), schemaMode: 'external' });
            try {
              fresh.registerExternalObject({
                name: NUMBERS, external: { remoteName: NUMBERS }, fields: { id: { type: 'text' }, title: { type: 'text' } },
              });
              for (const id of keys) {
                expect(await fresh.find(NUMBERS, { where: { id } } as never, BYPASS), `${type} ${id}`).toEqual([{ id, title: id }]);
                expect(await fresh.update(NUMBERS, id, { title: `${id}!` }, BYPASS), `${type} ${id}`).toMatchObject({ id, title: `${id}!` });
              }
              expect(await fresh.delete(NUMBERS, keys[1], BYPASS)).toBe(true);
              expect((await fresh.find(NUMBERS, {} as never, BYPASS)).map((row) => row.id).sort()).toEqual(keys.filter((key) => key !== keys[1]).sort());
            } finally {
              await fresh.disconnect();
            }
          }
        });
      }

      it('a text that is no key is compared as before', async () => {
        expect(await titles(NUMBERS, { title: '1.0' })).toEqual([]);
        expect(await titles(CHILDREN, { title: { $ne: `${ODD}.5` } })).toEqual(all);
      });

      it('refuses inside the caller\'s transaction, which stays usable', async () => {
        const trx = await driver.beginTransaction();
        const scoped = { bypassTenantAudit: true, transaction: trx } as never;
        try {
          await expect(driver.delete(NUMBERS, `${ODD}.5`, scoped)).rejects.toMatchObject(refusedWrite);
          expect(await driver.delete(NUMBERS, ODD, scoped)).toBe(true);
        } finally {
          await driver.rollback(trx);
        }
        expect(await titles(NUMBERS)).toEqual(all);
      });
    });
  });
}

describe('which column types round a key text (sqlite)', () => {
  const config = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, schemaMode: 'external' as const };
  /** Whether `id` is refused by a key column of `type`. */
  async function refuses(type: string, id: string): Promise<boolean> {
    const driver = new SqlDriver(config);
    try {
      await driver.getKnex().raw(`create table t (id ${type} primary key)`);
      driver.registerExternalObject({ name: 't', external: { remoteName: 't' }, fields: { id: { type: 'text' } } });
      return await driver.delete('t', id, BYPASS).then(() => false, () => true);
    } finally {
      await driver.disconnect();
    }
  }

  it('a column that may hold a fraction takes one a number holds exactly, and no other', async () => {
    for (const type of ['integer', 'BIGINT UNSIGNED', 'decimal(20)', 'numeric(20, 0)']) expect(await refuses(type, '1.5'), type).toBe(true);
    for (const type of ['real', 'numeric', 'decimal(20,2)', 'double precision']) {
      expect(await refuses(type, '1.5'), type).toBe(false);
      expect(await refuses(type, `${ODD}.5`), type).toBe(true);
    }
    for (const type of ['text', 'varchar(20)', 'blob', '']) expect(await refuses(type, `${ODD}.5`), type).toBe(false);
  });

  it('reads the catalog once per table, and only for a text of that form', async () => {
    const driver = new SqlDriver(config);
    await driver.getKnex().raw('create table t (id bigint primary key)');
    driver.registerExternalObject({ name: 't', external: { remoteName: 't' }, fields: { id: { type: 'text' } } });
    const reads = vi.fn();
    driver.getKnex().on('query', (q: { sql: string }) => { if (q.sql.includes('pragma_table_info')) reads(); });
    await driver.find('t', { where: { id: ODD } } as never, BYPASS);
    await driver.delete('t', ODD, BYPASS);
    expect(reads).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i += 1) await expect(driver.delete('t', '1.0', BYPASS)).rejects.toMatchObject(refusedWrite);
    await expect(driver.find('t', { where: { id: '1.0' } } as never, BYPASS)).rejects.toMatchObject(refusedFilter);
    expect(reads).toHaveBeenCalledTimes(1);
    await driver.disconnect();
  });

  it('[#43784] keeps the reading of one request when another\'s fails before its filter compiles', async () => {
    const driver = new SqlDriver(config);
    driver.registerExternalObject({ name: 't', external: { remoteName: 't' }, fields: { id: { type: 'text' } } });
    const host = driver as unknown as KeyColumnHost & KeyTextFilterHost;
    const where = { id: '1.0' };
    const prime = (raw: () => Promise<unknown>) => primeKeyColumnTypes(host, 't', where, { transaction: { raw } } as never);
    let fail!: (reason: Error) => void;
    const failing = prime(() => new Promise((_, reject) => { fail = reject; }));
    await prime(async () => [{ name: 'id', type: 'bigint' }]);
    fail(new Error('connection lost'));
    await failing;
    expect(() => assertExactKeyText(host, 't', 'id', 'id', '=', '1.0', where)).toThrow(expect.objectContaining(refusedFilter));
    await driver.disconnect();
  });

  it('[#43599] never reads it for a table of our own, whose generated id may start like a number', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([{ name: 'own', fields: { name: { type: 'text' } } }]);
    const statements: string[] = [];
    driver.getKnex().on('query', (q: { sql: string }) => { statements.push(q.sql); });
    for (const id of ['3e7bkOF7gXbUhJyA', '1.5', '99999999999999999999']) {
      await driver.create('own', { id, name: 'a' }, BYPASS);
      expect(await driver.find('own', { where: { id } } as never, BYPASS), id).toMatchObject([{ id }]);
      expect(await driver.count('own', { where: { id: { $in: [id] } } } as never, BYPASS), id).toBe(1);
      await driver.updateMany('own', { where: { id } } as never, { name: 'b' }, BYPASS);
      await driver.delete('own', id, BYPASS);
    }
    expect(statements.filter((sql) => sql.includes('pragma_table_info'))).toEqual([]);
    await driver.disconnect();
  });
});
