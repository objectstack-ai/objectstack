// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44967] A related record's id, written as a text its number column would turn
 * into another id, in a row of an external table.
 *
 * SQL Server stores 0 for a blank lookup, and so does MySQL without strict mode:
 * the new row then belongs to the record keyed 0. A `decimal(20,0)` stores
 * `'1.4'` as 1 on SQL Server, MySQL and PostgreSQL, in a lookup and in the row's
 * own id.
 *
 * MySQL and PostgreSQL run in the "Temporal Conformance (live PG + MySQL)" job.
 * SQL Server runs where `OS_TEST_MSSQL_URL` is set, which no CI job does.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import knex from 'knex';
import { forObject } from './builder-object.js';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeyText, assertExactRowKeys, primeKeyColumnTypes, type KeyTextFilterHost } from './sql-driver-federated-key-text.js';
import { DIALECT_CELLS, EXPECT_MSSQL_FEDERATION, MSSQL_FEDERATION_CELL, PG_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const ORDERS = 'os44967_orders';
const REQUIRED = 'os44967_required';
const NOTES = 'os44967_notes';
const KEYED = 'os44967_keyed';
const MANAGED = 'os44967_managed';
const TABLES = [ORDERS, REQUIRED, NOTES, KEYED];
const BYPASS = { bypassTenantAudit: true } as never;
const SILENT = { warn() {}, error() {}, info() {}, debug() {} };
const FIELDS = { id: { type: 'text' }, title: { type: 'text' } };
const refusing = (...fields: string[]) => ({
  code: 'VALIDATION_FAILED', status: 400, fields: fields.map((field) => expect.objectContaining({ field, code: 'invalid_number' })),
});

const BLANKS = ['', ' ', '+'];
/** The statement that reads a table's column types, by dialect. */
const CATALOG_READ = /dm_exec_describe_first_result_set|information_schema\.COLUMNS|to_regclass|pragma_table_info/i;

interface Column {
  readonly type: string;
  /** Texts that name no key of the column. */
  readonly refused: readonly string[];
  /** Texts it holds, with the number that is stored. */
  readonly held: ReadonlyArray<readonly [string, number]>;
}

const WHOLE: Column['held'] = [['12', 12], ['-3', -3]];
const NO_FRACTION: Column['held'] = [...WHOLE, ['7.0', 7]];

/** Declare the doors' cases over one database. `text` is a text column's type there. */
function declareWrites(label: string, config: () => Record<string, unknown>, columns: readonly Column[], opts: { text?: string; upserts?: boolean; refusesNull?: boolean } = {}): void {
  const { text = 'varchar(50)', upserts = true, refusesNull = true } = opts;
  describe(label, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let statements: string[] = [];
    const run = (sql: string) => driver.getKnex().raw(sql);
    const connect = () => {
      driver = new SqlDriver({ ...config(), schemaMode: 'external' } as never);
      (driver as unknown as { logger: unknown }).logger = SILENT;
      driver.getKnex().on('query', ({ sql }: { sql: string }) => statements.push(sql));
      const lookup = { type: 'lookup', reference: KEYED };
      for (const [name, columnMap] of [[ORDERS, { parent_no: 'parent' }], [REQUIRED, undefined], [NOTES, undefined]] as const) {
        driver.registerExternalObject({ name, external: { remoteName: name, columnMap }, fields: { ...FIELDS, parent: lookup, other: lookup } } as never);
      }
      driver.registerExternalObject({ name: KEYED, external: { remoteName: KEYED }, fields: FIELDS } as never);
    };
    const dropAll = async () => {
      for (const table of TABLES) await run(`drop table if exists ${table}`);
    };
    const createTables = async (type: string) => {
      await dropAll();
      await run(`create table ${ORDERS} (id ${text} primary key, title ${text}, parent_no ${type}, other ${type})`);
      await run(`create table ${REQUIRED} (id ${text} primary key, title ${text}, parent ${type} not null, other ${type})`);
      await run(`create table ${NOTES} (id ${text} primary key, title ${text}, parent ${text}, other ${text})`);
      await run(`create table ${KEYED} (id ${type} primary key, title ${text})`);
      await run(`insert into ${ORDERS} (id, title, parent_no) values ('seed', 'seed', 5)`);
      await run(`insert into ${NOTES} (id, title, parent) values ('seed', 'seed', 'x')`);
    };
    /** Every row's lookup, read past the driver. */
    const stored = async (table: string, column: string): Promise<Array<[string, number | null]>> =>
      (await driver.getKnex()(table).select([...new Set(['id', column])]).orderBy('id'))
        .map((row: Record<string, unknown>) => [String(row.id), row[column] === null ? null : Number(row[column])]);
    const SEED = [['seed', 5]];

    /** The doors that store `row`; in a batch it is the last of three. */
    const doors = (object: string, row: Record<string, unknown>): ReadonlyArray<readonly [string, () => Promise<unknown>]> => [
      ['create', () => driver.create(object, { id: 'n1', title: 'new', ...row }, BYPASS)],
      ['bulkCreate', () => driver.bulkCreate(object, [
        { id: 'n2', title: 'new', parent: '1' }, { id: 'n3', title: 'new', parent: null }, { id: 'n4', title: 'new', ...row },
      ], BYPASS)],
      ...(upserts ? [['upsert', () => driver.upsert(object, { id: 'n5', title: 'new', ...row }, ['id'], BYPASS)] as const] : []),
      ['update', () => driver.update(object, 'seed', row, BYPASS)],
      ['updateMany', () => driver.updateMany(object, { where: { title: 'seed' } } as never, row, BYPASS)],
      ['bulkUpdate', () => driver.bulkUpdate(object, [{ id: 'seed', data: { parent: '1' } }, { id: 'seed', data: row }], BYPASS)],
    ];

    beforeEach(async () => {
      // The column types are held per connection pool, and each test has its own.
      await driver?.disconnect();
      connect();
    });
    afterAll(async () => {
      if (!driver) return;
      await dropAll();
      await driver.disconnect();
    });

    for (const { type, refused, held } of columns) {
      it(`a ${type} lookup: a text it cannot hold is a 400 that names the field, and no row is written`, async () => {
        await createTables(type);
        for (const value of refused) {
          for (const [door, call] of doors(ORDERS, { parent: value })) {
            await expect(call(), `${door} ${JSON.stringify(value)}`).rejects.toMatchObject(refusing('parent'));
          }
        }
        expect(await stored(ORDERS, 'parent_no')).toEqual(SEED);
      });

      it(`a ${type} lookup: a number is stored as it was, and null clears it`, async () => {
        await createTables(type);
        for (const [value, number] of [...held, [12, 12], [null, null]] as Array<[string | number | null, number | null]>) {
          for (const [door, call] of doors(ORDERS, { parent: value })) {
            const label = `${door} ${JSON.stringify(value)}`;
            await call();
            const id = { create: 'n1', bulkCreate: 'n4', upsert: 'n5' }[door] ?? 'seed';
            expect(new Map(await stored(ORDERS, 'parent_no')).get(id), label).toBe(number);
            await run(`delete from ${ORDERS} where id <> 'seed'`);
            await run(`update ${ORDERS} set parent_no = 5`);
          }
        }
      });

      it(`a required ${type} lookup: neither such a text nor null stores a row`, async () => {
        await createTables(type);
        const row = (id: string, parent: string | null) => ({ id, title: 'new', parent });
        for (const value of [...refused, null]) {
          for (const [door, call] of [
            ['create', () => driver.create(REQUIRED, row('n1', value), BYPASS)],
            ['bulkCreate', () => driver.bulkCreate(REQUIRED, [row('n2', '1'), row('n3', value)], BYPASS)],
          ] as const) {
            // `null` is for the database to refuse. MySQL without strict mode stores 0 for it in a list of rows.
            if (value === null && door === 'bulkCreate' && !refusesNull) continue;
            const outcome = expect(call(), `${door} ${JSON.stringify(value)}`).rejects;
            await (value === null ? outcome.toThrow(/null/i) : outcome.toMatchObject(refusing('parent')));
          }
        }
        expect(await stored(REQUIRED, 'parent')).toEqual([]);
      });

      it(`a ${type} key: a new row's own id follows the same rule`, async () => {
        await createTables(type);
        // An empty id at create is a row without a key: `dropEmptyKey`.
        for (const id of refused.filter((text) => text.trim() !== '' && text !== '+')) {
          for (const [door, call] of [
            ['create', () => driver.create(KEYED, { id, title: 'x' }, BYPASS)],
            ['bulkCreate', () => driver.bulkCreate(KEYED, [{ id: '2', title: 'x' }, { id, title: 'x' }], BYPASS)],
            ['upsert', () => driver.upsert(KEYED, { id, title: 'x' }, ['id'], BYPASS)],
          ] as const) {
            await expect(call(), `${door} ${id}`).rejects.toMatchObject(refusing('id'));
          }
        }
        expect(await stored(KEYED, 'id')).toEqual([]);
        const mysql = (driver.getKnex().client as { dialect: string }).dialect === 'mysql';
        for (const [id, number] of held) {
          // MySQL answers no row from an INSERT, and the driver reads it back by the text it sent.
          if (mysql && (type === 'decimal(10,2)' || !/^-?\d+$/.test(id))) continue;
          await driver.create(KEYED, { id, title: 'x' }, BYPASS);
          expect(await stored(KEYED, 'id'), id).toEqual([[expect.any(String), number]]);
          await run(`delete from ${KEYED}`);
        }
      });
    }

    it('a text lookup keeps every such text', async () => {
      await createTables(columns[0]!.type);
      for (const value of [...BLANKS, '1.4', '1abc']) {
        for (const [, call] of doors(NOTES, { parent: value })) await call();
        const rows = await driver.getKnex()(NOTES).select('id', 'parent').whereNotIn('id', ['n2', 'n3']);
        expect(rows.map((row: { parent: string }) => row.parent), JSON.stringify(value)).toEqual(rows.map(() => value));
        await run(`delete from ${NOTES} where id <> 'seed'`);
      }
    });

    it('names every field that is wrong, and reads the catalog once for a table', async () => {
      const { type, refused } = columns[0]!;
      await createTables(type);
      const catalogReads = () => statements.filter((sql) => CATALOG_READ.test(sql)).length;
      statements = [];
      const good = { title: 'new', parent: '12', other: null };
      await driver.create(ORDERS, { id: 'n1', ...good }, BYPASS);
      await driver.update(ORDERS, 'n1', good, BYPASS);
      // On MySQL the door already asked which columns are `BINARY(16)`, and on SQL Server what each column takes ([#46598]).
      const asked = ['mysql', 'mssql'].includes((driver.getKnex().client as { dialect: string }).dialect);
      expect(catalogReads()).toBe(asked ? 1 : 0);
      const value = refused[refused.length - 1]!;
      for (let i = 0; i < 3; i += 1) {
        await expect(driver.create(ORDERS, { id: 'n2', parent: value, other: value }, BYPASS)).rejects.toMatchObject(refusing('parent', 'other'));
        await expect(driver.updateMany(ORDERS, {} as never, { other: value }, BYPASS)).rejects.toMatchObject(refusing('other'));
      }
      expect(catalogReads()).toBe(1);
      expect(await stored(ORDERS, 'parent_no')).toEqual([['n1', 12], ...SEED]);
    });
  });
}

const FRACTIONS = ['1.4', '0.5', '1.50'];
const LIVE_COLUMNS: Record<string, readonly Column[]> = {
  mysql: [
    { type: 'bigint', refused: [...BLANKS, '1abc', ...FRACTIONS, '9007199254740993.0'], held: WHOLE },
    { type: 'decimal(20,0)', refused: [...BLANKS, '1abc', ...FRACTIONS, '14e-1'], held: [...NO_FRACTION, ['10e-1', 1]] },
    { type: 'decimal(10,2)', refused: [...BLANKS, '1.504', '1.001'], held: [...NO_FRACTION, ['1.50', 1.5], ['15e-1', 1.5]] },
    { type: 'double', refused: [...BLANKS, '1abc'], held: [...NO_FRACTION, ['1.4', 1.4]] },
    { type: 'double(20,0)', refused: [...BLANKS, '1.4'], held: NO_FRACTION },
  ],
  // A blank PostgreSQL refuses itself, and that answer names the field too.
  pg: [
    { type: 'bigint', refused: [...BLANKS, '1abc', ...FRACTIONS], held: WHOLE },
    { type: 'numeric(20,0)', refused: [...BLANKS, '1abc', ...FRACTIONS, '14e-1'], held: [...NO_FRACTION, ['10e-1', 1]] },
    { type: 'numeric(10,2)', refused: [...BLANKS, '1.504'], held: [...NO_FRACTION, ['1.50', 1.5]] },
    { type: 'numeric', refused: BLANKS, held: [...NO_FRACTION, ['1.4', 1.4]] },
    { type: 'double precision', refused: BLANKS, held: [...NO_FRACTION, ['1.4', 1.4]] },
  ],
  // SQLite keeps a blank as the text it is, so no blank becomes a 0 there.
  sqlite: [
    { type: 'bigint', refused: FRACTIONS, held: WHOLE },
    { type: 'decimal(20,0)', refused: FRACTIONS, held: WHOLE },
  ],
};

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a related id its column would store as another', (c) => {
    if (c.id !== 'mysql') return declareWrites(c.label, () => c.config() as Record<string, unknown>, LIVE_COLUMNS[c.id]!);
    for (const [mode, sql] of [['strict', "set session sql_mode = 'STRICT_ALL_TABLES'"], ['not strict', "set session sql_mode = ''"]] as const) {
      declareWrites(`${c.label}, ${mode} mode`, () => ({
        ...c.config(),
        pool: {
          min: 0, max: 2,
          afterCreate: (conn: { query: (sql: string, done: (err: unknown) => void) => void }, done: (err: unknown, conn: unknown) => void) =>
            conn.query(sql, (err) => done(err, conn)),
        },
      }), LIVE_COLUMNS.mysql!, { refusesNull: mode === 'strict' });
    }
  });
}

declareDialectCell(PG_CELL, 'a lookup over a domain', (cell) => {
  it(`is judged by the scale of the type under the domain (${cell.label})`, async () => {
    const driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as never);
    try {
      await driver.getKnex().raw('create domain os44967_whole as numeric(20,0)');
      await driver.getKnex().raw('create domain os44967_key as os44967_whole');
      await driver.getKnex().raw(`create table ${NOTES} (id text primary key, parent os44967_key)`);
      driver.registerExternalObject({ name: NOTES, external: { remoteName: NOTES }, fields: { ...FIELDS, parent: { type: 'lookup', reference: KEYED } } } as never);
      await expect(driver.create(NOTES, { id: 'n1', parent: '1.4' }, BYPASS)).rejects.toMatchObject(refusing('parent'));
      expect(await driver.create(NOTES, { id: 'n1', parent: '1.0' }, BYPASS)).toMatchObject({ id: 'n1', parent: '1' });
    } finally {
      await driver.getKnex().raw(`drop table if exists ${NOTES}`);
      await driver.getKnex().raw('drop domain if exists os44967_key, os44967_whole');
      await driver.disconnect();
    }
  });
});

if (MSSQL_FEDERATION_CELL.available) {
  // knex refuses the conflict clause of every upsert on SQL Server.
  declareWrites(MSSQL_FEDERATION_CELL.label, () => MSSQL_FEDERATION_CELL.config() as unknown as Record<string, unknown>, [
    { type: 'bigint', refused: [...BLANKS, ...FRACTIONS], held: WHOLE },
    { type: 'int', refused: [...BLANKS, ...FRACTIONS], held: WHOLE },
    { type: 'money', refused: [...BLANKS, '1.00004', '1e0'], held: [...NO_FRACTION, ['1.4', 1.4]] },
    { type: 'float', refused: [...BLANKS, '$1'], held: [...NO_FRACTION, ['1.4', 1.4]] },
    { type: 'decimal(20,0)', refused: [...BLANKS, ...FRACTIONS], held: NO_FRACTION },
  ], { text: 'nvarchar(50)', upserts: false });
} else {
  describe(`a related id its column would store as another (${MSSQL_FEDERATION_CELL.label})`, () => {
    it.skipIf(!EXPECT_MSSQL_FEDERATION)(`is provisioned: set ${MSSQL_FEDERATION_CELL.env} to run it`, () => {
      expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1.`);
    });
  });
}

describe('a table the driver made', () => {
  it('stores such a text as before', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    try {
      await driver.initObjects([{ name: MANAGED, fields: { parent: { type: 'lookup', reference: MANAGED } } }] as never);
      for (const [i, parent] of ['', ' ', '+', '1.4'].entries()) {
        await driver.create(MANAGED, { id: `n${i}`, parent }, BYPASS);
        expect(await driver.update(MANAGED, `n${i}`, { parent }, BYPASS)).toMatchObject({ parent });
      }
    } finally {
      await driver.disconnect();
    }
  });
});

describe('the rule for a written row, with no server', () => {
  /** A host with a knex client of its own, whose catalog answers `rows`. */
  const over = (client: 'mssql' | 'mysql2' | 'pg', rows: unknown) => {
    const db = knex({ client });
    const raw = vi.fn(async () => rows);
    (db.client as { raw: unknown }).raw = raw;
    const host = {
      knex: db,
      getBuilder: (object: string) => forObject(db(object), object),
      remoteColumn: (_object: string, _field: string, column: string) => column,
      physicalTableByObject: { [ORDERS]: ORDERS },
      managedObjectFields: new Map(),
      valueShapeFields: { [ORDERS]: { parent: { type: 'lookup' }, total: { type: 'number' } } },
    } as unknown as Parameters<typeof assertExactRowKeys>[0] & KeyTextFilterHost;
    const write = (...values: unknown[]) => assertExactRowKeys(host, ORDERS, values.map((parent) => ({ parent })));
    const filter = async (value: unknown) => {
      await primeKeyColumnTypes(host, ORDERS, { parent: value });
      assertExactKeyText(host, ORDERS, 'parent', 'parent', '=', value, { parent: value });
    };
    return { raw, host, write, filter };
  };
  const mssql = (type_name: string, digits: number | null = 0) => over('mssql', [{ column_name: 'Parent', type_name, digits }]);
  // `((precision << 16) | scale) + 4`, as PostgreSQL writes a numeric's modifier.
  const numeric = (precision: number, scale: number) => over('pg', { rows: [{ name: 'parent', type: 'numeric', modifier: ((precision << 16) | (scale & 0x7ff)) + 4 }] });

  it('SQL Server: refuses a blank over each number type, and none over a text', async () => {
    for (const type of ['bigint', 'int', 'smallint', 'tinyint', 'money', 'smallmoney', 'float', 'real', 'decimal', 'numeric']) {
      const { write } = mssql(type);
      for (const value of ['', ' ', '\t', '+', '-']) await expect(write('1', value), `${type} ${JSON.stringify(value)}`).rejects.toMatchObject(refusing('parent'));
      await expect(write('12', 12, 0, null, undefined), type).resolves.toBeUndefined();
    }
    await expect(mssql('nvarchar').write('', ' ', '+', '1.4')).resolves.toBeUndefined();
    await expect(mssql('decimal').write('1.4')).rejects.toMatchObject(refusing('parent'));
    await expect(mssql('decimal', 2).write('1.40')).resolves.toBeUndefined();
  });

  it('PostgreSQL: a written numeric is judged by its scale, and a compared one is not', async () => {
    for (const [scale, held, refused] of [
      [0, ['1.0', '10e-1', '1.4e1', '0e-9', '-0.0'], ['1.4', '1.4e0', '-0.5', '1e-1']],
      [2, ['1.50', '1.500', '.5'], ['1.504', '1e-3']],
      [-2, ['12.0e2'], ['1.4', '12.5e1']],
    ] as const) {
      const { write, filter } = numeric(20, scale);
      for (const value of held) await expect(write(value), `${scale} ${value}`).resolves.toBeUndefined();
      for (const value of refused) {
        await expect(write(value), `${scale} ${value}`).rejects.toMatchObject(refusing('parent'));
        await expect(filter(value), `${scale} ${value}`).resolves.toBeUndefined();
      }
    }
    await expect(over('pg', { rows: [{ name: 'parent', type: 'numeric', modifier: -1 }] }).write('1.4')).resolves.toBeUndefined();
  });

  it('MySQL: so is a decimal, and a double that declares a scale', async () => {
    for (const type of ['decimal', 'double', 'float']) {
      const { write, filter } = over('mysql2', [[{ name: 'parent', type, scale: 0 }]]);
      await expect(write('1.4'), type).rejects.toMatchObject(refusing('parent'));
      await expect(filter('1.4'), type).resolves.toBeUndefined();
      await expect(write('1.0'), type).resolves.toBeUndefined();
    }
    await expect(over('mysql2', [[{ name: 'parent', type: 'double', scale: null }]]).write('1.4')).resolves.toBeUndefined();
  });

  it('judges a key alone: another number field is a quantity', async () => {
    const { host, raw } = mssql('int');
    await expect(assertExactRowKeys(host, ORDERS, [{ parent: '7', total: '' }, null])).resolves.toBeUndefined();
    // [#46598] A write reads the types once, for what the server may refuse.
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('judges a long run of digits in linear time', async () => {
    const { write } = numeric(20, 0);
    const started = performance.now();
    await expect(write(`1.${'0'.repeat(100_000)}`)).resolves.toBeUndefined();
    await expect(write(`1.${'0'.repeat(100_000)}1`)).rejects.toMatchObject(refusing('parent'));
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
