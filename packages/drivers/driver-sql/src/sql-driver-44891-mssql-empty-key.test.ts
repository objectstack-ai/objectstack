// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44891] An empty or blank key text, over a number key of an external SQL
 * Server table.
 *
 * SQL Server reads `''` and `' '` as 0, so an id of either found, changed and
 * deleted the row keyed 0, and reported success. A bare sign does the same over
 * the integers, and any blank or a currency sign over `money`.
 *
 * The first block runs on a live server (`OS_TEST_MSSQL_URL`), which no CI job
 * provides; the second needs none.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import knex from 'knex';
import { forObject } from './builder-object.js';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeyText, assertExactKeys, primeKeyColumnTypes, type KeyTextFilterHost } from './sql-driver-federated-key-text.js';
import { EXPECT_MSSQL_FEDERATION, MSSQL_FEDERATION_CELL } from './live-dialect-matrix.testkit.js';

const SCHEMA = 'os44891';
const NUMBERS = 'os44891_numbers';
const CHILDREN = 'os44891_children';
const TEXTS = 'os44891_texts';
const CASE_SENSITIVE = 'os44891_case_sensitive';
const BYPASS = { bypassTenantAudit: true } as never;
const BLANKS = ['', ' ', '   ', '\t', '\n', '\u00a0', '\u3000'];
const FIELDS = { id: { type: 'text' }, title: { type: 'text' } };
const refusedWrite = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id', code: 'invalid_number' })] };
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };
const CATALOG_READ = /dm_exec_describe_first_result_set/;

if (!MSSQL_FEDERATION_CELL.available) {
  describe(`an empty or blank key text (${MSSQL_FEDERATION_CELL.label})`, () => {
    it.skipIf(!EXPECT_MSSQL_FEDERATION)(`is provisioned: set ${MSSQL_FEDERATION_CELL.env} to run it`, () => {
      expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1.`);
    });
  });
} else {
  describe(`an empty or blank key text (${MSSQL_FEDERATION_CELL.label})`, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let statements: string[];
    const run = (sql: string, bindings: string[] = []) => driver.getKnex().raw(sql, bindings);
    const connect = (): SqlDriver => {
      const made = new SqlDriver(MSSQL_FEDERATION_CELL.config());
      // Every refused filter below is an unmarked one, whose detail goes to the log.
      (made as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
      made.getKnex().on('query', ({ sql }: { sql: string }) => statements.push(sql));
      return made;
    };
    const bind = (name: string, extra: Record<string, unknown> = {}, fields: Record<string, unknown> = FIELDS) =>
      driver.registerExternalObject({ name, external: { remoteName: name, remoteSchema: SCHEMA, ...extra }, fields } as never);
    const catalogReads = () => statements.filter((sql) => CATALOG_READ.test(sql)).length;
    const dropAll = async () => {
      await run(`drop synonym if exists ${SCHEMA}.os44891_synonym`);
      await run(`drop view if exists ${SCHEMA}.os44891_view`);
      for (const table of [NUMBERS, CHILDREN, TEXTS]) await run(`drop table if exists ${SCHEMA}.${table}`);
    };
    /** Rows keyed 0 and 1, and a child of each. */
    const createTables = async (type: string) => {
      await dropAll();
      await run(`create table ${SCHEMA}.${NUMBERS} (ID ${type} primary key, title nvarchar(50))`);
      await run(`create table ${SCHEMA}.${CHILDREN} (id int primary key, title nvarchar(50), parent ${type})`);
      await run(`create table ${SCHEMA}.${TEXTS} (id nvarchar(50) primary key, title nvarchar(50))`);
      for (const key of ['0', '1']) {
        await run(`insert into ${SCHEMA}.${NUMBERS} values (${key}, '${key}')`);
        await run(`insert into ${SCHEMA}.${CHILDREN} values (${key}, '${key}', ${key})`);
      }
    };
    /** What the tables hold, read past the driver. */
    const stored = async () => [
      ...(await run(`select title from ${SCHEMA}.${NUMBERS} order by title`)),
      ...(await run(`select concat(title, '>', cast(parent as int)) as title from ${SCHEMA}.${CHILDREN} order by title`)),
    ].map((row: { title: string }) => row.title);
    const UNCHANGED = ['0', '1', '0>0', '1>1'];
    const titles = async (object: string, where: unknown) =>
      (await driver.find(object, { where } as never, BYPASS)).map((row) => row.title).sort();

    const writes = (id: string) => [
      ['update', () => driver.update(NUMBERS, id, { title: 'x' }, BYPASS)],
      ['bulkUpdate', () => driver.bulkUpdate(NUMBERS, [{ id, data: { title: 'x' } }], BYPASS)],
      ['delete', () => driver.delete(NUMBERS, id, BYPASS)],
      ['bulkDelete', () => driver.bulkDelete(NUMBERS, ['1', id], BYPASS)],
    ] as const;
    const filtered = (where: unknown) => [
      ['find', () => driver.find(NUMBERS, { where } as never, BYPASS)],
      ['findOne', () => driver.findOne(NUMBERS, { where } as never, BYPASS)],
      ['count', () => driver.count(NUMBERS, { where } as never, BYPASS)],
      ['distinct', () => driver.distinct(NUMBERS, 'title', where as never, BYPASS)],
      ['aggregate', () => driver.aggregate(NUMBERS, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS)],
      ['updateMany', () => driver.updateMany(NUMBERS, { where } as never, { title: 'x' }, BYPASS)],
      ['deleteMany', () => driver.deleteMany(NUMBERS, { where } as never, BYPASS)],
    ] as const;

    beforeAll(async () => {
      statements = [];
      driver = connect();
      await run(`if schema_id('${SCHEMA}') is null exec('create schema ${SCHEMA}')`);
    });
    beforeEach(async () => {
      // The column types are held per connection pool, and each test has its own.
      await driver.disconnect();
      driver = connect();
      bind(NUMBERS);
      bind(TEXTS);
      bind(CHILDREN, {}, { ...FIELDS, parent: { type: 'lookup', reference: NUMBERS } });
    });
    afterAll(async () => {
      await dropAll();
      await run(`drop schema if exists ${SCHEMA}`);
      await driver.disconnect();
    });

    // A decimal never read a blank as 0: it answered a 500.
    for (const type of ['int', 'bigint', 'float', 'smallint', 'tinyint', 'bit', 'real', 'money', 'decimal(20,0)']) {
      it(`over ${type === 'int' ? 'an' : 'a'} ${type} key: a 400 at every door, and no row changes`, async () => {
        await createTables(type);
        for (const id of [...BLANKS, '-', '+', ' - ']) {
          for (const [door, call] of [
            ...writes(id),
            // An empty id at create is a row without a key: `dropEmptyKey`.
            ...(id === '' ? [] : [
              ['create', () => driver.create(NUMBERS, { id, title: 'x' }, BYPASS)],
              ['bulkCreate', () => driver.bulkCreate(NUMBERS, [{ id: '5', title: 'x' }, { id, title: 'x' }], BYPASS)],
            ] as const),
          ]) {
            await expect(call(), `${door} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedWrite);
          }
          for (const [door, call] of filtered({ id })) {
            await expect(call(), `${door} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedFilter);
          }
          for (const condition of [{ $ne: id }, { $in: ['1', id] }, { $nin: [id] }, { $gt: id }, { $between: [id, '1'] }]) {
            await expect(titles(NUMBERS, { id: condition }), JSON.stringify(condition)).rejects.toMatchObject(refusedFilter);
            await expect(titles(CHILDREN, { parent: condition }), `parent ${JSON.stringify(condition)}`).rejects.toMatchObject(refusedFilter);
          }
          await expect(titles(CHILDREN, { parent: id }), `parent ${JSON.stringify(id)}`).rejects.toMatchObject(refusedFilter);
        }
        expect(await stored()).toEqual(UNCHANGED);
        expect(await titles(NUMBERS, { id: '0' })).toEqual(['0']);
        expect(await titles(CHILDREN, { parent: { $in: ['0', '1'] } })).toEqual(['0', '1']);
      });
    }

    it('a bit key: `true` and `false` name 1 and 0, and every whole number but 0 reaches 1', async () => {
      await createTables('bit');
      for (const [id, key] of [['false', '0'], ['FALSE', '0'], [' false ', '0'], ['true', '1'], ['2', '1'], ['-5', '1']] as const) {
        expect(await titles(NUMBERS, { id }), JSON.stringify(id)).toEqual([key]);
        expect(await titles(CHILDREN, { parent: id }), `parent ${JSON.stringify(id)}`).toEqual([key]);
      }
      for (const id of ['yes', 'f']) {
        await expect(titles(NUMBERS, { id }), id).rejects.toMatchObject(refusedFilter);
      }
    });

    it('two columns whose names differ in case only are each judged by their own type', async () => {
      const { connection, ...config } = MSSQL_FEDERATION_CELL.config() as { connection: Record<string, unknown> };
      await run(`drop database if exists ${CASE_SENSITIVE}`);
      await run(`create database ${CASE_SENSITIVE} collate Latin1_General_100_CS_AS`);
      const twins = new SqlDriver({ ...config, connection: { ...connection, database: CASE_SENSITIVE } } as never);
      (twins as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
      try {
        for (const [text, number] of [['id', 'ID'], ['ID', 'id']] as const) {
          const table = `twins_${text === 'id' ? 'text_id' : 'number_id'}`;
          await twins.getKnex().raw(`create table ${table} (${text} nvarchar(50), ${number} int, title nvarchar(50))`);
          await twins.getKnex().raw(`insert into ${table} values ('', 0, 'kept'), ('a', 1, 'a')`);
          const over = (column: string) => {
            const name = `${table}_by_${column}`;
            twins.registerExternalObject({ name, external: { remoteName: table, columnMap: { [column]: 'id' } }, fields: FIELDS } as never);
            return name;
          };
          const byText = over(text);
          const byNumber = over(number);
          const found = async (object: string, id: string) =>
            (await twins.find(object, { where: { id } } as never, BYPASS)).map((row) => row.title);
          expect(await found(byText, ''), byText).toEqual(['kept']);
          expect(await found(byText, '-'), byText).toEqual([]);
          expect(await twins.delete(byText, '-', BYPASS), byText).toBe(false);
          expect(await twins.update(byText, '', { title: 'changed' }, BYPASS), byText).toMatchObject({ title: 'changed' });
          for (const id of ['', ' ', '-']) {
            await expect(found(byNumber, id), `${byNumber} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedFilter);
            await expect(twins.delete(byNumber, id, BYPASS), `${byNumber} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedWrite);
          }
          expect(await found(byNumber, '0'), byNumber).toEqual(['changed']);
        }
      } finally {
        await twins.disconnect();
        await run(`drop database if exists ${CASE_SENSITIVE}`);
      }
    });

    it('a text key keeps an empty text and a space as ordinary keys', async () => {
      await createTables('int');
      for (const id of ['', ' ', '-']) {
        await run(`insert into ${SCHEMA}.${TEXTS} values (?, 'kept')`, [id]);
        expect(await titles(TEXTS, { id }), JSON.stringify(id)).toEqual(['kept']);
        expect(await titles(TEXTS, { id: { $in: [id] } }), JSON.stringify(id)).toEqual(['kept']);
        expect(await driver.update(TEXTS, id, { title: 'changed' }, BYPASS), JSON.stringify(id)).toMatchObject({ id, title: 'changed' });
        expect(await driver.delete(TEXTS, id, BYPASS), JSON.stringify(id)).toBe(true);
      }
      expect(await driver.create(TEXTS, { id: ' ', title: 'made' }, BYPASS)).toMatchObject({ id: ' ' });
      // A field that names no record is compared as before, over a number key too.
      expect(await titles(NUMBERS, { title: '' })).toEqual([]);
      expect(await titles(NUMBERS, { title: { $ne: ' ' } })).toEqual(['0', '1']);
    });

    it('an id sends the statement alone once its table was read, and the types are read once per table', async () => {
      await createTables('int');
      // The first list of an object also reads which column orders its pages.
      for (const object of [NUMBERS, CHILDREN, TEXTS]) await driver.find(object, {} as never, BYPASS);
      statements = [];
      // [#46598] An id that is no uuid asks whether the key is one, once.
      await titles(NUMBERS, { id: '7' });
      await titles(CHILDREN, { parent: '7' });
      expect(catalogReads()).toBe(2);
      statements = [];
      const sent = async (call: () => Promise<unknown>) => {
        const before = statements.length;
        await call().catch(() => undefined);
        return statements.slice(before);
      };
      for (const id of ['1', '7']) {
        expect(await sent(() => driver.find(NUMBERS, { where: { id } } as never, BYPASS)), `find ${id}`).toHaveLength(1);
        expect(await sent(() => driver.find(CHILDREN, { where: { parent: { $in: [id] } } } as never, BYPASS)), `lookup ${id}`).toHaveLength(1);
        expect(await sent(() => driver.updateMany(NUMBERS, { where: { id } } as never, { title: '1' }, BYPASS)), `updateMany ${id}`).toHaveLength(1);
        expect(await sent(() => driver.bulkDelete(CHILDREN, [`8${id}`], BYPASS)), `bulkDelete ${id}`).toHaveLength(1);
        expect(await sent(() => driver.delete(CHILDREN, `9${id}`, BYPASS)), `delete ${id}`).toHaveLength(1);
      }
      // [#46821] What names no number is refused before any statement.
      for (const call of [
        () => driver.find(NUMBERS, { where: { id: 'abc' } } as never, BYPASS), () => driver.find(CHILDREN, { where: { parent: { $in: ['abc'] } } } as never, BYPASS),
        () => driver.updateMany(NUMBERS, { where: { id: 'abc' } } as never, { title: '1' }, BYPASS), () => driver.bulkDelete(CHILDREN, ['8abc'], BYPASS), () => driver.delete(CHILDREN, '9abc', BYPASS),
      ]) {
        expect(await sent(async () => { await expect(call()).rejects.toMatchObject({ status: 400 }); }), String(call)).toEqual([]);
      }
      // The change, and the row read back.
      expect(await sent(() => driver.update(NUMBERS, '1', { title: '1' }, BYPASS))).toHaveLength(2);
      expect(catalogReads()).toBe(0);

      for (let i = 0; i < 3; i += 1) {
        for (const id of ['', ' ']) {
          await expect(driver.delete(NUMBERS, id, BYPASS)).rejects.toMatchObject(refusedWrite);
          await expect(titles(NUMBERS, { id })).rejects.toMatchObject(refusedFilter);
          expect(await titles(TEXTS, { id })).toEqual([]);
        }
      }
      // The one table that was not read yet.
      expect(catalogReads()).toBe(1);
    });

    it('reads the columns of a view, a synonym and another spelling of the key, inside a transaction too', async () => {
      await createTables('bigint');
      await run(`exec('create view ${SCHEMA}.os44891_view as select ID, title from ${SCHEMA}.${NUMBERS}')`);
      await run(`create synonym ${SCHEMA}.os44891_synonym for ${SCHEMA}.${NUMBERS}`);
      bind('os44891_view');
      bind('os44891_synonym');
      bind('os44891_dotted', { remoteName: `${SCHEMA}.${NUMBERS}`, remoteSchema: undefined });
      bind('os44891_mapped', { remoteName: NUMBERS, columnMap: { Id: 'id' } });
      for (const object of ['os44891_view', 'os44891_synonym', 'os44891_dotted', 'os44891_mapped']) {
        await driver.getKnex().transaction(async (transaction) => {
          const options = { bypassTenantAudit: true, transaction } as never;
          await expect(driver.delete(object, '', options), object).rejects.toMatchObject(refusedWrite);
          await expect(driver.updateMany(object, { where: { id: ' ' } } as never, { title: 'x' }, options), object).rejects.toMatchObject(refusedFilter);
          expect(await driver.find(object, { where: { id: '0' } } as never, options), object).toHaveLength(1);
        });
      }
      expect(await stored()).toEqual(UNCHANGED);
    });

    it('a table it cannot read refuses nothing, and the next id asks again', async () => {
      await createTables('int');
      await run(`drop table ${SCHEMA}.${NUMBERS}`);
      statements = [];
      // The server's own fault: the driver judged nothing.
      for (let i = 1; i <= 2; i += 1) {
        await expect(driver.delete(NUMBERS, '', BYPASS)).rejects.toThrow(/Invalid object name/);
        expect(catalogReads()).toBe(i);
      }
    });
  });
}

describe('the SQL Server rule, with no server', () => {
  /** A host with a knex client of its own, whose catalog answers `type` for the key, or `columns` for the table. */
  const over = (type: string, columns: Record<string, string> = { ID: type }, key = 'id') => {
    const db = knex({ client: 'mssql' });
    const raw = vi.fn(async () => Object.entries(columns).map(([column_name, type_name]) => ({ column_name, type_name, digits: null })));
    (db.client as { raw: unknown }).raw = raw;
    const host = {
      knex: db,
      getBuilder: (object: string) => forObject(db(object), object),
      remoteColumn: () => key,
      physicalTableByObject: { [NUMBERS]: NUMBERS },
      managedObjectFields: new Map(),
      valueShapeFields: { [NUMBERS]: { parent: { type: 'lookup' } } },
    } as unknown as Parameters<typeof assertExactKeys>[0] & KeyTextFilterHost;
    const keys = (id: unknown) => assertExactKeys(host, NUMBERS, [id]);
    const filter = async (id: unknown) => {
      await primeKeyColumnTypes(host, NUMBERS, { id });
      assertExactKeyText(host, NUMBERS, 'id', key, '=', id, { id });
    };
    return { raw, keys, filter };
  };

  it('refuses a text with no letter and no digit over each number type', async () => {
    for (const type of ['tinyint', 'smallint', 'int', 'bigint', 'bit', 'float', 'real', 'money', 'smallmoney', 'decimal', 'numeric']) {
      const { raw, keys, filter } = over(type);
      for (const id of [...BLANKS, '-', '+', '$', '\u20ac', '.', ',']) {
        await expect(keys(id), `${type} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedWrite);
        await expect(filter(id), `${type} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedFilter);
      }
      expect(raw, type).toHaveBeenCalledTimes(1);
    }
  });

  it('takes any text over a key that is no number', async () => {
    for (const type of ['nvarchar', 'varchar', 'char', 'datetime2']) {
      const { keys, filter } = over(type);
      for (const id of [...BLANKS, '-']) {
        await expect(keys(id), `${type} ${JSON.stringify(id)}`).resolves.toBeUndefined();
        await expect(filter(id), `${type} ${JSON.stringify(id)}`).resolves.toBeUndefined();
      }
    }
  });

  it('judges a column by its own type beside one whose name differs in case only', async () => {
    for (const [text, number] of [['id', 'ID'], ['ID', 'id'], ['Id', 'ID']] as const) {
      for (const order of [[text, number], [number, text]]) {
        const columns = Object.fromEntries(order.map((name) => [name, name === text ? 'nvarchar' : 'int']));
        const byText = over('nvarchar', columns, text);
        const byNumber = over('int', columns, number);
        for (const id of BLANKS) {
          const label = `${order.join()} ${JSON.stringify(id)}`;
          await expect(byText.keys(id), label).resolves.toBeUndefined();
          await expect(byText.filter(id), label).resolves.toBeUndefined();
          await expect(byNumber.keys(id), label).rejects.toMatchObject(refusedWrite);
          await expect(byNumber.filter(id), label).rejects.toMatchObject(refusedFilter);
        }
      }
    }
  });

  it('takes a whole number and refuses a text that is none or is out of range, for one catalog read, and reads none for no value', async () => {
    const { raw, keys, filter } = over('bigint');
    for (const id of [null, undefined]) {
      await expect(keys(id), String(id)).resolves.toBeUndefined();
      await expect(filter(id), String(id)).resolves.toBeUndefined();
    }
    expect(raw).not.toHaveBeenCalled();
    // [#46598] Each of these may be compared with a `uniqueidentifier`, which only the catalog tells.
    for (const id of ['1', '-1', ' 1 ', 0]) {
      await expect(keys(id), String(id)).resolves.toBeUndefined();
      await expect(filter(id), String(id)).resolves.toBeUndefined();
    }
    // [#46821] The server fails the statement over each of these.
    for (const id of ['abc', '1abc', '99999999999999999999', '\u6771', '6f9619ff-8b86-4011-b42d-00c04fc964ff']) {
      await expect(keys(id), id).rejects.toMatchObject(refusedWrite);
      await expect(filter(id), id).rejects.toMatchObject(refusedFilter);
    }
    expect(raw).toHaveBeenCalledTimes(1);
  });
});
