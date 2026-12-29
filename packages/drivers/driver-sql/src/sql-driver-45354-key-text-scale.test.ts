// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45354] A key text with a fraction or an exponent, over a number key of an
 * external SQL Server table.
 *
 * SQL Server turns the text into the column's own type, and a decimal rounds: an
 * id of `'1.4'` found, changed and deleted the row keyed 1 of a `decimal(20,0)`.
 *
 * [#45401] Two columns of a PostgreSQL table whose names differ in case only:
 * the text one was judged by the type of the number one.
 *
 * The first block runs on a live server (`OS_TEST_MSSQL_URL`), which no CI job
 * provides; the two after it need none. The last runs in the "Temporal
 * Conformance (live PG + MySQL)" job.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import knex from 'knex';
import { forObject } from './builder-object.js';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeyText, assertExactKeys, primeKeyColumnTypes, type KeyTextFilterHost } from './sql-driver-federated-key-text.js';
import { EXPECT_MSSQL_FEDERATION, MSSQL_FEDERATION_CELL, PG_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const NUMBERS = 'os45354_numbers';
const CHILDREN = 'os45354_children';
const TEXTS = 'os45354_texts';
const BYPASS = { bypassTenantAudit: true } as never;
const FIELDS = { id: { type: 'text' }, title: { type: 'text' } };
const refusedWrite = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id', code: 'invalid_number' })] };
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };
const SILENT = { warn() {}, error() {}, info() {}, debug() {} };

interface KeyType {
  type: string;
  /** The scale SQL Server's catalog answers. */
  digits: number | null;
  /** The two keys a table of the type holds. */
  keys: readonly [string, string];
  /** The texts that name each of them. */
  names: readonly [readonly string[], readonly string[]];
  /** The texts that name neither. */
  refused: readonly string[];
}

/** Texts with digits that are not a plain number. */
const LOOSE = [
  '- 1.4', '+ 1.4', '- 1', '$1.00004', '-$1.4', '$ 1', '$1', '\u20ac1.00004', '\\1.4', '1.00004$', '1,000.00004', '1,4', '1,',
  '1.0,0004', '1.00000000000000001d0', '1d0', '1\u0000', '1\u0000abc', '1.4\u0085', '1.4-', '1 000',
];

/** Texts that are an empty key to SQL Server. */
const EMPTY_KEYS = ['\u0000', '\u0000abc', ' \u0000abc', '\u00001'];

/** Digits outside ASCII. */
const OTHER_DIGITS = ['\uff11.\uff14', '\uff11\uff0e\uff14', '\uff11', '\u0661.\u0664'];

const TYPES: readonly KeyType[] = [
  {
    type: 'decimal(20,0)', digits: 0, keys: ['1', '2'],
    names: [['1', '1.', '1.0', '1.000', ' +1.0 '], ['2', '2.0']],
    refused: ['1.4', '0.5', '.5', '1.50', '1.0001', ' 1.4 ', '+1.4', '1e0', '10e-1'],
  },
  { type: 'numeric(5,0)', digits: 0, keys: ['-1', '2'], names: [['-1', '-1.0'], ['2.0']], refused: ['-1.4', '-0.5', '2.49', '1.50'] },
  {
    type: 'decimal(10,2)', digits: 2, keys: ['1', '1.50'],
    names: [['1', '1.00', '1.000'], ['1.5', '1.50', '1.5000', '+1.5']],
    refused: ['1.504', '1.499', '1.001', '1.5e0'],
  },
  { type: 'money', digits: 4, keys: ['1', '1.5'], names: [['1.0000', '1.00000'], ['1.50']], refused: ['1.00004', '1.50001', '1e0'] },
  { type: 'smallmoney', digits: 4, keys: ['-1.5', '1'], names: [['-1.5', '-1.50000'], ['1.0']], refused: ['-1.50001', '1.00004', '-1.5e0'] },
  { type: 'real', digits: null, keys: ['-1.1', '2'], names: [['-1.1', '-1.10', '-11e-1'], ['2.0', '2e0', '2.', '+2.', '2.e0', '.2e1']], refused: ['-1.10000000000000000001', '-1.1000001', '2.0000001', '20000001e-7'] },
  { type: 'bit', digits: 0, keys: ['0', '1'], names: [['0'], ['1']], refused: ['1.4', '0.5', '-0.5', '1.0', '1e0'] },
  {
    type: 'float', digits: null, keys: ['1.5', '9007199254740992'],
    names: [['1.50', '1.5e0', '15e-1', '.15e1', '+.15e1'], ['9007199254740992']],
    refused: ['9007199254740993.0', '9007199254740992.5', '9007199254740993.', '.90071992547409931'],
  },
  { type: 'bigint', digits: 0, keys: ['1', '2'], names: [['1'], ['2']], refused: ['1.0', '1.4', '1e0'] },
];

if (!MSSQL_FEDERATION_CELL.available) {
  describe(`a key text SQL Server would round (${MSSQL_FEDERATION_CELL.label})`, () => {
    it.skipIf(!EXPECT_MSSQL_FEDERATION)(`is provisioned: set ${MSSQL_FEDERATION_CELL.env} to run it`, () => {
      expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1.`);
    });
  });
} else {
  describe(`a key text SQL Server would round (${MSSQL_FEDERATION_CELL.label})`, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let statements: string[] = [];
    const run = (sql: string) => driver.getKnex().raw(sql);
    const connect = (): SqlDriver => {
      const made = new SqlDriver(MSSQL_FEDERATION_CELL.config());
      // Every refused filter below is an unmarked one, whose detail goes to the log.
      (made as unknown as { logger: unknown }).logger = SILENT;
      made.getKnex().on('query', ({ sql }: { sql: string }) => statements.push(sql));
      return made;
    };
    const bind = (name: string, fields: Record<string, unknown> = FIELDS) =>
      driver.registerExternalObject({ name, external: { remoteName: name }, fields } as never);
    const dropAll = async () => {
      for (const table of [NUMBERS, CHILDREN, TEXTS]) await run(`drop table if exists ${table}`);
    };
    const createTables = async (type: string, keys: readonly string[]) => {
      await dropAll();
      await run(`create table ${NUMBERS} (id ${type} primary key, title nvarchar(50))`);
      await run(`create table ${CHILDREN} (id int primary key, title nvarchar(50), parent ${type})`);
      await run(`create table ${TEXTS} (id nvarchar(50) primary key, title nvarchar(50))`);
      for (const [i, key] of keys.entries()) {
        await run(`insert into ${NUMBERS} values (${key}, '${key}')`);
        await run(`insert into ${CHILDREN} values (${i}, '${key}', ${key})`);
      }
    };
    /** The titles the number table holds, read past the driver. */
    const stored = async () => (await run(`select title from ${NUMBERS} order by id`)).map((row: { title: string }) => row.title);
    const titles = async (object: string, where: unknown) =>
      (await driver.find(object, { where } as never, BYPASS)).map((row) => row.title).sort();

    beforeAll(() => {
      driver = connect();
    });
    beforeEach(async () => {
      // The column types are held per connection pool, and each test has its own.
      await driver.disconnect();
      driver = connect();
      bind(NUMBERS);
      bind(TEXTS);
      bind(CHILDREN, { ...FIELDS, parent: { type: 'lookup', reference: NUMBERS } });
    });
    afterAll(async () => {
      await dropAll();
      await driver.disconnect();
    });

    for (const { type, keys, names, refused } of TYPES) {
      it(`over a ${type} key: a 400 at every door for a text it cannot hold, and no row changes`, async () => {
        await createTables(type, keys);
        for (const id of refused) {
          for (const [door, call] of [
            ['update', () => driver.update(NUMBERS, id, { title: 'x' }, BYPASS)],
            ['bulkUpdate', () => driver.bulkUpdate(NUMBERS, [{ id, data: { title: 'x' } }], BYPASS)],
            ['delete', () => driver.delete(NUMBERS, id, BYPASS)],
            ['bulkDelete', () => driver.bulkDelete(NUMBERS, [keys[0], id], BYPASS)],
            ['create', () => driver.create(NUMBERS, { id, title: 'x' }, BYPASS)],
            ['upsert', () => driver.upsert(NUMBERS, { id, title: 'x' }, ['id'], BYPASS)],
            ['bulkCreate', () => driver.bulkCreate(NUMBERS, [{ id: '7', title: 'x' }, { id, title: 'x' }], BYPASS)],
          ] as const) {
            await expect(call(), `${door} ${id}`).rejects.toMatchObject(refusedWrite);
          }
          const where = { id };
          for (const [door, call] of [
            ['findOne', () => driver.findOne(NUMBERS, { where } as never, BYPASS)],
            ['count', () => driver.count(NUMBERS, { where } as never, BYPASS)],
            ['distinct', () => driver.distinct(NUMBERS, 'title', where as never, BYPASS)],
            ['aggregate', () => driver.aggregate(NUMBERS, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS)],
            ['updateMany', () => driver.updateMany(NUMBERS, { where } as never, { title: 'x' }, BYPASS)],
            ['deleteMany', () => driver.deleteMany(NUMBERS, { where } as never, BYPASS)],
          ] as const) {
            await expect(call(), `${door} ${id}`).rejects.toMatchObject(refusedFilter);
          }
          for (const condition of [id, { $ne: id }, { $in: [keys[0], id] }, { $nin: [id] }, { $gt: id }, { $between: [id, keys[1]] }]) {
            await expect(titles(NUMBERS, { id: condition }), JSON.stringify(condition)).rejects.toMatchObject(refusedFilter);
            await expect(titles(CHILDREN, { parent: condition }), `parent ${JSON.stringify(condition)}`).rejects.toMatchObject(refusedFilter);
          }
        }
        expect(await stored()).toEqual(keys);
      });

      it(`over a ${type} key: every spelling of a number it holds still names its row`, async () => {
        await createTables(type, keys);
        for (const [i, spellings] of names.entries()) {
          for (const id of spellings) {
            expect(await titles(NUMBERS, { id }), JSON.stringify(id)).toEqual([keys[i]]);
            expect(await titles(CHILDREN, { parent: { $in: [id] } }), `parent ${JSON.stringify(id)}`).toEqual([keys[i]]);
            expect(await driver.update(NUMBERS, id, { title: keys[i] }, BYPASS), JSON.stringify(id)).toMatchObject({ title: keys[i] });
          }
        }
        expect(await driver.delete(NUMBERS, names[1][0], BYPASS)).toBe(true);
        expect(await stored()).toEqual([keys[0]]);
      });
    }

    for (const type of ['decimal(20,0)', 'decimal(10,2)', 'money', 'smallmoney', 'float', 'real']) {
      it(`non-plain numeric text over a ${type} key is refused, and no row changes`, async () => {
        const keys = ['-1', '1', '14', '1000'];
        await createTables(type, keys);
        for (const id of LOOSE) {
          const label = JSON.stringify(id);
          await expect(titles(NUMBERS, { id }), label).rejects.toMatchObject(refusedFilter);
          await expect(titles(CHILDREN, { parent: { $in: ['1', id] } }), `parent ${label}`).rejects.toMatchObject(refusedFilter);
          await expect(driver.updateMany(NUMBERS, { where: { id } } as never, { title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedFilter);
          await expect(driver.deleteMany(NUMBERS, { where: { id } } as never, BYPASS), label).rejects.toMatchObject(refusedFilter);
          await expect(driver.update(NUMBERS, id, { title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedWrite);
          await expect(driver.delete(NUMBERS, id, BYPASS), label).rejects.toMatchObject(refusedWrite);
          await expect(driver.create(NUMBERS, { id, title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedWrite);
        }
        expect(await stored()).toEqual(keys);
      });
    }

    for (const type of ['float', 'real', 'decimal(20,0)', 'money', 'int']) {
      it(`an empty key over a ${type} one is refused, and no row changes`, async () => {
        await createTables(type, ['0', '1']);
        for (const id of EMPTY_KEYS) {
          const label = JSON.stringify(id);
          await expect(titles(NUMBERS, { id }), label).rejects.toMatchObject(refusedFilter);
          await expect(titles(CHILDREN, { parent: { $in: [id] } }), label).rejects.toMatchObject(refusedFilter);
          await expect(driver.updateMany(NUMBERS, { where: { id } } as never, { title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedFilter);
          await expect(driver.deleteMany(NUMBERS, { where: { id } } as never, BYPASS), label).rejects.toMatchObject(refusedFilter);
          await expect(driver.update(NUMBERS, id, { title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedWrite);
          await expect(driver.delete(NUMBERS, id, BYPASS), label).rejects.toMatchObject(refusedWrite);
          await expect(driver.create(NUMBERS, { id, title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedWrite);
        }
        expect(await stored()).toEqual(['0', '1']);
      });
    }

    for (const type of ['decimal(20,0)', 'money', 'float']) {
      it(`digits outside ASCII name no row over a ${type} key`, async () => {
        await createTables(type, ['1', '2']);
        for (const id of OTHER_DIGITS) {
          const where = { id };
          // A read answers the driver's own code; a write leaves with the server's.
          for (const [door, call] of [
            ['find', () => titles(NUMBERS, where)],
            ['lookup', () => titles(CHILDREN, { parent: id })],
          ] as const) {
            await expect(call(), `${door} ${id}`).rejects.toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
          }
          for (const [door, call] of [
            ['updateMany', () => driver.updateMany(NUMBERS, { where } as never, { title: 'x' }, BYPASS)],
            ['update', () => driver.update(NUMBERS, id, { title: 'x' }, BYPASS)],
            ['delete', () => driver.delete(NUMBERS, id, BYPASS)],
          ] as const) {
            await expect(call(), `${door} ${id}`).rejects.toMatchObject({ code: 'EREQUEST', number: type === 'money' ? 235 : 8114 });
          }
          // [#46598] A value that is stored is one the caller sent.
          await expect(driver.create(NUMBERS, { id, title: 'x' }, BYPASS), `create ${id}`).rejects.toMatchObject(refusedWrite);
        }
        expect(await stored()).toEqual(['1', '2']);
      });
    }

    it('over a real key: a key as the record answers it names its row, and so do six digits', async () => {
      const keys = ['0.1', '1.1', '1234.56', '16777216'];
      await createTables('real', keys);
      const rows = await driver.find(NUMBERS, {} as never, BYPASS);
      expect(rows).toHaveLength(keys.length);
      for (const { id, title } of rows) {
        for (const text of [String(id), String(title)]) expect(await titles(NUMBERS, { id: text }), text).toEqual([title]);
      }
      for (const id of ['0.10000001', '1.1000001', '1234.5601', '16777216.5', '16777217.0']) {
        await expect(titles(NUMBERS, { id }), id).rejects.toMatchObject(refusedFilter);
        await expect(titles(CHILDREN, { parent: id }), id).rejects.toMatchObject(refusedFilter);
        await expect(driver.delete(NUMBERS, id, BYPASS), id).rejects.toMatchObject(refusedWrite);
      }
      expect(await stored()).toEqual(keys);
    });

    for (const [type, kept, refused, other] of [
      ['float', '2.2250738585072014e-308', ['1e-320', '-1e-320', '5e-324', '2e-308', '1e-400'], []],
      ['real', '1.17549435e-38', ['1e-60', '1e-45'], ['9.99995e-41', '-9.99995e-41']],
    ] as const) {
      it(`over a ${type} key: a number too small for the type is refused, and the smallest it keeps is found`, async () => {
        await createTables(type, ['0', kept]);
        const [{ id: key }] = await driver.find(NUMBERS, { where: { title: kept } } as never, BYPASS);
        expect(await titles(NUMBERS, { id: String(key) }), String(key)).toEqual([kept]);
        expect(await titles(NUMBERS, { id: '0.0' })).toEqual(['0']);
        for (const id of refused) {
          await expect(titles(NUMBERS, { id }), id).rejects.toMatchObject(refusedFilter);
          await expect(titles(CHILDREN, { parent: id }), id).rejects.toMatchObject(refusedFilter);
          await expect(driver.delete(NUMBERS, id, BYPASS), id).rejects.toMatchObject(refusedWrite);
        }
        // The type keeps these, so they are taken, and name neither row.
        for (const id of other) expect(await titles(NUMBERS, { id }), id).toEqual([]);
        expect((await stored()).sort()).toEqual(['0', kept]);
      });
    }

    it('over a float key: digits name a whole number past 2^53, and an exponent does not', async () => {
      // JavaScript prints 10^21 as `1e+21`. The other databases refuse that text over a float too.
      await createTables('float', ['1000000000000000000000']);
      expect(await titles(NUMBERS, { id: '1000000000000000000000' })).toEqual(['1000000000000000000000']);
      for (const id of ['1e+21', '1e21']) {
        await expect(titles(NUMBERS, { id }), id).rejects.toMatchObject(refusedFilter);
        await expect(driver.delete(NUMBERS, id, BYPASS), id).rejects.toMatchObject(refusedWrite);
      }
      expect(await stored()).toHaveLength(1);
    });

    it('a text key keeps such a text as an ordinary key', async () => {
      await createTables('int', []);
      for (const id of ['1.4', '1.0', '7e22', '$1.4', '1,000', '- 1.4', '2024-01']) {
        await run(`insert into ${TEXTS} values ('${id}', 'kept')`);
        expect(await titles(TEXTS, { id }), id).toEqual(['kept']);
        expect(await driver.delete(TEXTS, id, BYPASS), id).toBe(true);
      }
    });

    it('a whole id sends its statement alone once its table was read, and the types are read once per table', async () => {
      await createTables('decimal(20,0)', ['1', '2']);
      // The first list of an object also reads which column orders its pages.
      for (const object of [NUMBERS, TEXTS]) await driver.find(object, {} as never, BYPASS);
      // [#46598] A whole id asks whether the key is a uuid, once per table.
      for (const object of [NUMBERS, TEXTS, CHILDREN]) await driver.find(object, { where: { id: '1' } } as never, BYPASS);
      statements = [];
      for (const id of ['1', '-1', '99999999999999999999']) {
        await driver.delete(CHILDREN, id.slice(0, 2), BYPASS);
        for (const object of [NUMBERS, TEXTS]) await driver.find(object, { where: { id } } as never, BYPASS);
      }
      expect(statements).toHaveLength(9);

      // The lists above read the types already, so a pool of its own counts the reads.
      await driver.disconnect();
      driver = connect();
      for (const object of [NUMBERS, TEXTS]) bind(object);
      statements = [];
      for (let i = 0; i < 3; i += 1) {
        await expect(driver.delete(NUMBERS, '1.4', BYPASS)).rejects.toMatchObject(refusedWrite);
        expect(await driver.delete(TEXTS, '1.4', BYPASS)).toBe(false);
      }
      expect(statements.filter((sql) => /dm_exec_describe_first_result_set/.test(sql))).toHaveLength(2);
    });
  });
}

/** A host with a knex client of its own, whose catalog answers `rows` for the table and whose key column is `key`. */
function hostOver(client: 'mssql' | 'pg', rows: unknown, key: string) {
  const db = knex({ client });
  const raw = vi.fn(async () => rows);
  (db.client as { raw: unknown }).raw = raw;
  const host = {
    knex: db,
    getBuilder: (object: string) => forObject(db(object), object),
    remoteColumn: () => key,
    physicalTableByObject: { [NUMBERS]: NUMBERS },
    managedObjectFields: new Map(),
    valueShapeFields: {},
  } as unknown as Parameters<typeof assertExactKeys>[0] & KeyTextFilterHost;
  const keys = (id: unknown) => assertExactKeys(host, NUMBERS, [id]);
  const filter = async (id: unknown) => {
    await primeKeyColumnTypes(host, NUMBERS, { id });
    assertExactKeyText(host, NUMBERS, 'id', key, '=', id, { id });
  };
  return { raw, keys, filter };
}

describe('the SQL Server rule for a fraction, with no server', () => {
  const column = (type: string, digits: number | null) =>
    hostOver('mssql', [{ column_name: 'ID', type_name: type.split('(')[0], digits }], 'id');

  for (const { type, digits, names, refused } of TYPES) {
    it(`judges a text by what a ${type} holds`, async () => {
      const { raw, keys, filter } = column(type, digits);
      for (const id of names.flat()) {
        await expect(keys(id), JSON.stringify(id)).resolves.toBeUndefined();
        await expect(filter(id), JSON.stringify(id)).resolves.toBeUndefined();
      }
      for (const id of refused) {
        await expect(keys(id), JSON.stringify(id)).rejects.toMatchObject(refusedWrite);
        await expect(filter(id), JSON.stringify(id)).rejects.toMatchObject(refusedFilter);
      }
      expect(raw).toHaveBeenCalledTimes(1);
    });
  }

  it('refuses non-plain numeric text over a key that rounds, and leaves it to the server over a whole one', async () => {
    for (const [type, digits, rounds] of [
      ['decimal', 0, true], ['numeric', 2, true], ['money', 4, true], ['smallmoney', 4, true], ['float', null, true], ['real', null, true],
      ['bigint', 0, false], ['int', 0, false], ['bit', 0, false],
    ] as const) {
      const { keys, filter } = column(type, digits);
      for (const id of LOOSE) {
        const label = `${type} ${JSON.stringify(id)}`;
        if (rounds) {
          await expect(keys(id), label).rejects.toMatchObject(refusedWrite);
          await expect(filter(id), label).rejects.toMatchObject(refusedFilter);
        } else {
          await expect(keys(id), label).resolves.toBeUndefined();
          await expect(filter(id), label).resolves.toBeUndefined();
        }
      }
    }
  });

  it('refuses an empty key over each number type', async () => {
    for (const type of ['float', 'real', 'decimal', 'money', 'bigint']) {
      const { keys, filter } = column(type, 0);
      for (const id of EMPTY_KEYS) {
        await expect(keys(id), `${type} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedWrite);
        await expect(filter(id), `${type} ${JSON.stringify(id)}`).rejects.toMatchObject(refusedFilter);
      }
    }
  });

  it('leaves digits outside ASCII to the server, which reads them as no number', async () => {
    const { raw, keys, filter } = column('decimal', 0);
    for (const id of OTHER_DIGITS) {
      await expect(keys(id), id).resolves.toBeUndefined();
      await expect(filter(id), id).resolves.toBeUndefined();
    }
    // [#46598] One, to learn that the key is no uuid.
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('takes such a text over a key that is no number', async () => {
    for (const type of ['nvarchar', 'varchar']) {
      const { keys, filter } = column(type, 0);
      for (const id of ['1.4', '1e0', ...LOOSE]) {
        await expect(keys(id), `${type} ${id}`).resolves.toBeUndefined();
        await expect(filter(id), `${type} ${id}`).resolves.toBeUndefined();
      }
    }
  });
});

describe('two PostgreSQL columns whose names differ in case only, with no server', () => {
  it('are each judged by their own type, in either order of the catalog', async () => {
    for (const [text, number] of [['ID', 'id'], ['id', 'ID'], ['Id', 'ID']] as const) {
      for (const order of [[text, number], [number, text]]) {
        const rows = { rows: order.map((name) => ({ name, type: name === text ? 'text' : 'int4' })) };
        const byText = hostOver('pg', rows, text);
        const byNumber = hostOver('pg', rows, number);
        for (const id of ['1.0', '1.5', '1e0']) {
          const label = `${order.join()} ${id}`;
          await expect(byText.keys(id), label).resolves.toBeUndefined();
          await expect(byText.filter(id), label).resolves.toBeUndefined();
          await expect(byNumber.keys(id), label).rejects.toMatchObject(refusedWrite);
          await expect(byNumber.filter(id), label).rejects.toMatchObject(refusedFilter);
        }
      }
    }
  });
});

declareDialectCell(PG_CELL, 'two columns whose names differ in case only', (cell) => {
  describe(`two columns whose names differ in case only (${cell.label})`, () => {
    let driver: SqlDriver;
    beforeAll(() => {
      driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' });
      (driver as unknown as { logger: unknown }).logger = SILENT;
    });
    afterAll(async () => {
      for (const text of ['ID', 'id']) await driver.getKnex().raw(`drop table if exists "os45401_text_${text}"`);
      await driver.disconnect();
    });

    for (const [text, number] of [['ID', 'id'], ['id', 'ID']] as const) {
      it(`a text "${text}" beside an int "${number}": each finds, changes and deletes by its own keys`, async () => {
        const table = `os45401_text_${text}`;
        await driver.getKnex().raw(`create table "${table}" ("${text}" text, "${number}" int, title text)`);
        await driver.getKnex().raw(`insert into "${table}" values ('1.0', 1, 'one'), ('1.5', 2, 'two')`);
        const by = (column: string) => {
          const name = `${table}_by_${column}`;
          driver.registerExternalObject({ name, external: { remoteName: table, columnMap: { [column]: 'id' } }, fields: FIELDS });
          return name;
        };
        const byText = by(text);
        const byNumber = by(number);
        const found = async (object: string, id: string) =>
          (await driver.find(object, { where: { id } } as never, BYPASS)).map((row) => row.title);

        expect(await found(byText, '1.0')).toEqual(['one']);
        expect(await found(byText, '1')).toEqual([]);
        for (const id of ['1.0', '1.5']) {
          await expect(found(byNumber, id), id).rejects.toMatchObject(refusedFilter);
          await expect(driver.delete(byNumber, id, BYPASS), id).rejects.toMatchObject(refusedWrite);
        }
        expect(await found(byNumber, '1')).toEqual(['one']);
        expect(await driver.update(byText, '1.5', { title: 'changed' }, BYPASS)).toMatchObject({ id: '1.5', title: 'changed' });
        expect(await driver.delete(byText, '1.0', BYPASS)).toBe(true);
        expect(await found(byNumber, '2')).toEqual(['changed']);
        expect(await found(byNumber, '1')).toEqual([]);
      });
    }
  });
});
