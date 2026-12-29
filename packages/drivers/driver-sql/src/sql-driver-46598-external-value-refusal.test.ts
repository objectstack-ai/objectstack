// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46598] The same mistake on an external table answers the same 4xx on
 * PostgreSQL, MySQL, SQL Server and Oracle.
 *
 * A malformed uuid key was a 500 on PostgreSQL and SQL Server, and a 400 on the
 * other two. A duplicate key on Oracle, and on Oracle and SQL Server a missing
 * key, a value of the wrong type and one too long, were 500s.
 *
 * The first block runs the mistakes at the driver's doors on each live server;
 * no CI job provides SQL Server or Oracle. The second holds the errors those two
 * servers threw, as measured on SQL Server 2022 and Oracle Database 23ai, and
 * needs none.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import knex from 'knex';
import { isUniqueViolationError, mapDataError, notNullViolationSite } from '@objectstack/types';
import { forObject } from './builder-object.js';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeyText, assertExactKeys, assertExactRowKeys, primeKeyColumnTypes, type KeyTextFilterHost } from './sql-driver-federated-key-text.js';
import { presentedInstantColumns, type InstantOrderHost } from './sql-driver-instant-order.js';
import { predicateValueRefusal, writeValueRefusal, type ValueRefusalHost } from './sql-driver-value-refusal.js';
import {
  EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, MYSQL_CELL, ORACLE_CELL, PG_CELL, declareDialectCell,
} from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as never;
const UUIDS = 'os46598_uuids';
const TEXTS = 'os46598_texts';
const TRIGGERED = 'os46598_triggered';
const RETYPED = 'os46598_retyped';
const RETYPED_DATED = 'os46598_retyped_dated';
const CORNERS = 'os46598_corners';
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const SECRET = 'zq-secret';
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };
const refusedField = (field: string, code: string) => ({ code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field, code })] });
/** Every field declared as text, so the database alone judges a value. */
const FIELDS = Object.fromEntries(['id', 'title', 'n', 'amount', 'at', 'must', 'sku'].map((name) => [name, { type: 'text' }]));

/** A text that spells the sentence PostgreSQL refuses a uuid with. */
const SPELLS_UUID = ['invalid input syntax for type uuid: "z"', 'x - invalid input syntax for type uuid: "z"'];

/**
 * What each server does with a value its caller could send, by the type of the
 * column. The live cell asks the server; the block with no server holds the
 * judges to it: a value that is `stored` is never named.
 */
interface Corners {
  readonly type: string;
  /** The type as the catalog answers it. */
  readonly catalog: { type: string; digits?: number; precision?: number; bytes?: number };
  readonly stored: readonly unknown[];
  readonly refused: readonly unknown[];
  /** Refused in the session the driver opens, and stored in one where `session` was set. */
  readonly bySession?: readonly string[];
}

const WHOLE_STORED = ['', ' ', '+', '-', ' - ', '- ', ' 5 ', '+ 5', '00', '-0', 5.9];
const WHOLE_REFUSED = ['\t5', '5\n', '\u00a05', '1.5', '1.0', '.', '1e0', '$5', '1,000', '5-', '--5', 'true', 'yes', '5\0', '\0', '\u00005'];
/** A blank to a `float` before its number and to a `money`, and to no date type. */
const NO_BLANKS = ['\u0085', '\u180e'];
const MSSQL_CORNERS: readonly Corners[] = [
  { type: 'tinyint', catalog: { type: 'tinyint', precision: 3 }, stored: [...WHOLE_STORED, '- 0', 255.5, -0.5], refused: [...WHOLE_REFUSED, 256, -1, '- 5'] },
  { type: 'smallint', catalog: { type: 'smallint', precision: 5 }, stored: [...WHOLE_STORED, 32767.5], refused: [...WHOLE_REFUSED, 32768] },
  { type: 'int', catalog: { type: 'int', precision: 10 }, stored: [...WHOLE_STORED, '- 5', 2147483647.5], refused: [...WHOLE_REFUSED, 2147483648, '- 99999999999'] },
  { type: 'bigint', catalog: { type: 'bigint', precision: 19 }, stored: [...WHOLE_STORED, '- 5', '9223372036854775807'], refused: [...WHOLE_REFUSED, '99999999999999999999'] },
  {
    type: 'bit', catalog: { type: 'bit', precision: 1 }, stored: [...WHOLE_STORED, '- 5', '2', '99999999999999999999', ' TRUE ', 'false', 'tr\u200due', '\0true', 1.5],
    refused: ['yes', 'no', 'on', 'T', '\u662f', 'true x', 'true.', '\ttrue', '1.0', '1e0', '.', '\t', '1\0', '\0', '\u00001'],
  },
  {
    type: 'decimal(5,2)', catalog: { type: 'decimal', digits: 2, precision: 5 },
    stored: [' 5 ', '+ 5', '- .5', '5.', '- 999.994', '999.9949999999999999999999', `${'0'.repeat(50)}1`, 999.994],
    refused: ['', ' ', '+', ' - ', '.', '1e0', '$5', '\t5', '5\n', '1000', '- 1000', '999.995', 999.995, `1${'0'.repeat(60)}`],
  },
  { type: 'decimal(3,2)', catalog: { type: 'decimal', digits: 2, precision: 3 }, stored: ['9.994', 9.995], refused: ['9.995', 10] },
  {
    type: 'money', catalog: { type: 'money', digits: 4, precision: 19 },
    stored: ['', '\t', '+', '.', ',', '$', '$5', '-$5', '$ - 5', '\\5', '\u20ac5', '\uff045', '1,000.5', '1,', '5,,5', '5\u00a0', '5\u180e'],
    refused: ['abc', '1e0', 'true', '5\0'],
  },
  ...['float', 'real'].map((type): Corners => ({
    type, catalog: { type },
    stored: ['', ' ', ' 5 ', '\t5', '\u00855', '\u180e5', '1d2', '+1D+02', '1.e1', '.5', '1e-400', '5\0x', '5 \0', '\0'],
    refused: ['+', '-', '.', '+ 5', '5\n', '1e', 'e5', '1,000', '$5', 'abc', 'NaN', '+\0', '\t'],
  })),
  {
    type: 'uniqueidentifier', catalog: { type: 'uniqueidentifier' },
    stored: [A, `{${A}}`, `${A}xyz`, `{${A}}zz`, `${A}}`], refused: ['', 'abc', `{${A}`, `{${A}zz`, ` ${A}`, `(${A})`, A.replace(/-/g, ''), 5, true],
  },
  {
    type: 'date', catalog: { type: 'date' },
    stored: ['', '  ', '\t', '2024', '20240229', '240229', '200101', '13:45', '5AM', '5 PM', '2/29/2024', '29 Feb 2024', 'Feb 2024', '2024-2-9', '2024-02-29Z', '2024-02-29T10:00:00.12345678Z'],
    refused: ['abc', 'Feb', 'T', '-', '2024-02-30', '2024/02/30', '2024-13-01', '20240230', '2024-02-29 25:00', '2024-02-30T10:00:00Z', '0000-01-01', ...NO_BLANKS, 5, true],
    bySession: ['13/01/2024', '31-12-24'],
  },
  ...['datetime', 'smalldatetime'].map((type): Corners => ({
    type, catalog: { type },
    stored: ['', ' ', '20240229', '13:45', '5 PM', 5, 1.5, true, false], refused: ['abc', '2024-02-30', '2024-13-45', '20241301', '2024-13-01T10:00:00', ...NO_BLANKS, 99_999_999],
    bySession: ['2024-13-01', '2024/13/01', '13/01/2024'],
  })),
  ...['datetime2', 'datetimeoffset'].map((type): Corners => ({
    type, catalog: { type }, stored: ['', '20240229', '13:45', '5AM', '2024-02-29T10:00:00+02:00'], refused: ['abc', '2024-02-30', '2024-13-01', ...NO_BLANKS, 5, true], bySession: ['13/01/2024'],
  })),
  { type: 'time', catalog: { type: 'time' }, stored: ['', '\t', '5AM', '10:00 AM', '2024-02-29'], refused: ['abc', 'AM', ':', '2024-02-30', ...NO_BLANKS, 5, true] },
];
const ORACLE_CORNERS: readonly Corners[] = [
  {
    type: 'number(5,2)', catalog: { type: 'NUMBER', digits: 2, precision: 5 },
    stored: ['', ' 5 ', '\t5', '5\n', '.5', '5.', '+5', '1e2', '999.994', '999.9949999999999999999999', `${'0'.repeat(80)}1`, 9.995],
    refused: [' ', '+', '-', '.', '+ 5', '1d2', '5-', 'true', 'yes', '$5', '1,000.5', '5\0', '1000', '1e5', '999.995', 999.995], bySession: ['1,5', ',5', '1,'],
  },
  { type: 'number(1)', catalog: { type: 'NUMBER', digits: 0, precision: 1 }, stored: ['', '9.4', true], refused: ['true', 'yes', '9.5', '1e2'] },
  { type: 'number(5,-2)', catalog: { type: 'NUMBER', digits: -2, precision: 5 }, stored: ['9999949', '5'], refused: ['9999950', '10000000'] },
  { type: 'number(2,5)', catalog: { type: 'NUMBER', digits: 5, precision: 2 }, stored: ['0.00099', '0.000994', '0.0009949999999999999999999'], refused: ['0.000995', '0.001', '1'] },
  { type: 'number', catalog: { type: 'NUMBER' }, stored: ['1e125', '9.99e125', '1e-400'], refused: ['1e126', '1e400', 'inf', 'nan', '-'] },
  {
    type: 'binary_double', catalog: { type: 'BINARY_DOUBLE', bytes: 8 },
    stored: ['', '5-', '.5+', '\v5', 'nan', ' inf ', '-Infinity', '1e400'], refused: ['+', '5--', '-5-', '- 5', '1e2-', 'infinit', 'abc'], bySession: ['1,5'],
  },
  ...['date', 'timestamp'].map((type): Corners => ({
    type, catalog: { type: type === 'date' ? 'DATE' : 'TIMESTAMP(6)' },
    stored: ['', '29-FEB-24', '29FEB24', '29-FEB-2024'], refused: [' ', 'abc', '-', '2024-02-30', '2024-13-45', '2024-02-29 25:00:00', '0000-01-01', 5, true],
    bySession: ['2024-13-01'],
  })),
];

const caught = (call: () => Promise<unknown>): Promise<any> =>
  call().then((answer) => { throw new Error(`expected a refusal, got ${JSON.stringify(answer)}`); }, (error) => error);

interface Server {
  readonly dialect: 'pg' | 'mysql' | 'mssql' | 'oracle';
  readonly config: () => object;
  /** A uuid, a short text, a whole number, a decimal, an instant. */
  readonly types: readonly [uuid: string, text: string, whole: string, decimal: string, instant: string];
  /** Whether the server names the columns of a duplicate. */
  readonly namesDuplicate: boolean;
}

function declareServer(label: string, server: Server): void {
  describe(`[#46598] the mistakes of an external table (${label})`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    let logged: string[];
    const { dialect } = server;
    const quoted = (name: string) => (dialect === 'mysql' ? `\`${name}\`` : dialect === 'mssql' ? `[${name}]` : `"${name}"`);
    const run = (sql: string) => driver.getKnex().raw(sql);
    const drop = async () => {
      if (dialect === 'mssql') await run('drop trigger if exists os46598_trigger');
      for (const table of [UUIDS, TEXTS, TRIGGERED, RETYPED, RETYPED_DATED, CORNERS, 'os46598_audit']) await driver.getKnex().schema.dropTableIfExists(table);
    };

    beforeAll(async () => {
      driver = new SqlDriver({ ...server.config(), schemaMode: 'external' } as never);
      const log = (...parts: unknown[]) => { logged.push(parts.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : JSON.stringify(part))).join(' ')); };
      (driver as unknown as { logger: unknown }).logger = { warn: log, error: log, info() {}, debug() {} };
      logged = [];
      await drop();
      const [uuid, text, whole, decimal, instant] = server.types;
      for (const [table, key] of [[UUIDS, uuid], [TEXTS, text], [TRIGGERED, text]] as const) {
        const columns = { id: `${key} not null primary key`, title: text, n: whole, amount: decimal, at: instant, must: `${whole} default 1 not null`, sku: text };
        await run(`create table ${quoted(table)} (${Object.entries(columns).map(([name, type]) => `${quoted(name)} ${type}`).join(', ')})`);
        await run(`create unique index ${quoted(`${table}_sku`)} on ${quoted(table)} (${quoted('sku')})`);
        driver.registerExternalObject({ name: table, external: { remoteName: table }, fields: FIELDS } as never);
      }
      await driver.create(UUIDS, { id: A, sku: 'a' }, BYPASS);
      await driver.create(TEXTS, { id: 'a', sku: 'a' }, BYPASS);
    });
    beforeEach(() => { logged = []; });
    afterAll(async () => {
      await drop();
      await driver.disconnect();
    });

    it('a malformed uuid is a 400 at every door that finds a row, inside a transaction too, and no row changes', async () => {
      for (const id of ['abc', '12', 'g'.repeat(32), `${A}0`]) {
        const where = { id };
        for (const [door, call] of [
          ['findOne', (options: never) => driver.findOne(UUIDS, { where } as never, options)],
          ['find', (options: never) => driver.find(UUIDS, { where } as never, options)],
          ['find $in', (options: never) => driver.find(UUIDS, { where: { id: { $in: [A, id] } } } as never, options)],
          ['count', (options: never) => driver.count(UUIDS, { where } as never, options)],
          ['aggregate', (options: never) => driver.aggregate(UUIDS, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, options)],
          ['distinct', (options: never) => driver.distinct(UUIDS, 'title', where as never, options)],
          ['updateMany', (options: never) => driver.updateMany(UUIDS, { where } as never, { title: 'x' }, options)],
          ['deleteMany', (options: never) => driver.deleteMany(UUIDS, { where } as never, options)],
        ] as const) {
          expect(await caught(() => call(BYPASS)), `${door} ${id}`).toMatchObject(refusedFilter);
          expect(await caught(() => driver.getKnex().transaction(async (transaction) => { await call({ bypassTenantAudit: true, transaction } as never); })), `${door} ${id} in a transaction`)
            .toMatchObject(refusedFilter);
        }
        // The doors that take an id: 400 on each server, in the code its reading has.
        for (const [door, call] of [
          ['update', () => driver.update(UUIDS, id, { title: 'x' }, BYPASS)],
          ['delete', () => driver.delete(UUIDS, id, BYPASS)],
          ['bulkDelete', () => driver.bulkDelete(UUIDS, [A, id], BYPASS)],
          ['create', () => driver.create(UUIDS, { id, sku: 'n' }, BYPASS)],
        ] as const) {
          expect(mapDataError(await caught(call), UUIDS).status, `${door} ${id}`).toBe(400);
        }
      }
      expect(await driver.find(UUIDS, {} as never, BYPASS)).toEqual([expect.objectContaining({ sku: 'a' })]);
      expect(await driver.find(UUIDS, { where: { id: A } } as never, BYPASS)).toHaveLength(1);
      expect(await driver.findOne(UUIDS, { where: { id: A.replace(/a/g, 'b') } } as never, BYPASS)).toBeNull();
    });

    it('a duplicate is a 409, naming the field where the server does', async () => {
      for (const [row, field] of [[{ id: 'a' }, 'id'], [{ id: 'b', sku: 'a' }, 'sku']] as const) {
        const answer = mapDataError(await caught(() => driver.create(TEXTS, row, BYPASS)), TEXTS);
        expect(answer, field).toMatchObject({ status: 409, body: { code: 'UNIQUE_VIOLATION' } });
        expect(answer.body.field, field).toBe(server.namesDuplicate ? field : undefined);
      }
    });

    it('a missing required value names its field', async () => {
      const cleared = await caught(() => driver.update(TEXTS, 'a', { must: null }, BYPASS));
      expect(mapDataError(cleared, TEXTS)).toMatchObject({ status: 400, body: { code: 'VALIDATION_FAILED', fields: [{ field: 'must', code: 'required' }] } });
      // MySQL gives a missing text key another text (1364), and is asked for a NULL one.
      const missing = await caught(() => driver.getKnex()(TEXTS).insert(dialect === 'mysql' ? { id: null, title: 'x' } : { title: 'x' }));
      expect(mapDataError(missing, TEXTS)).toMatchObject({ status: 400, body: { code: 'VALIDATION_FAILED', fields: [{ field: 'id', code: 'required' }] } });
    });

    it('a value of the wrong type or too long names its field, and neither the answer nor the log holds the value', async () => {
      for (const [field, value, code] of [
        ['n', SECRET, 'invalid_number'],
        ['amount', SECRET, 'invalid_number'],
        ['at', SECRET, 'invalid_date'],
        ['at', '2024-13-45', 'invalid_date'],
        ['n', 99_999_999_999, 'max_value'],
        ['amount', -99_999, 'min_value'],
        ['title', SECRET, 'max_length'],
      ] as const) {
        const row = { [field]: value };
        for (const [door, call] of [
          ['create', () => driver.create(TEXTS, { id: 'c', ...row }, BYPASS)],
          ['bulkCreate', () => driver.bulkCreate(TEXTS, [{ id: 'c' }, { id: 'd', ...row }], BYPASS)],
          ['update', () => driver.update(TEXTS, 'a', row, BYPASS)],
          ['updateMany', () => driver.updateMany(TEXTS, { where: { id: 'a' } } as never, row, BYPASS)],
          ['update in a transaction', () => driver.getKnex().transaction((transaction) => driver.update(TEXTS, 'a', row, { bypassTenantAudit: true, transaction } as never))],
        ] as const) {
          const error = await caught(call);
          // PostgreSQL words an impossible month as a range of its own, so only the declared type would say "date".
          const said = dialect === 'pg' && value === '2024-13-45' ? 'invalid_type' : code;
          expect(error, `${door} ${field}=${value}`).toMatchObject(refusedField(field, said));
          expect(error.message + JSON.stringify(error.fields) + JSON.stringify(mapDataError(error, TEXTS)) + logged.join('\n'), `${door} ${field}`).not.toContain(SECRET);
        }
      }
      const long = await caught(() => driver.create(TEXTS, { id: SECRET }, BYPASS));
      expect(long).toMatchObject(refusedField('id', 'max_length'));
      expect(await driver.count(TEXTS, {} as never, BYPASS)).toBe(1);
    });

    it.skipIf(dialect !== 'pg')('a text that spells the sentence of a uuid is judged by the column it is compared with', async () => {
      for (const value of SPELLS_UUID) {
        expect(await caught(() => driver.find(TEXTS, { where: { n: value } } as never, BYPASS)), value).toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
        expect(await caught(() => driver.find(UUIDS, { where: { id: value } } as never, BYPASS)), value).toMatchObject(refusedFilter);
      }
    });

    it.skipIf(dialect !== 'mssql').each([
      ['a value it refused', RETYPED],
      ['a read ordered by a date', RETYPED_DATED],
    ])('a key that was changed from a uuid to a text is found again without a new connection pool, where its type was read for %s', async (_first, table) => {
      await run(`create table [${table}] ([id] uniqueidentifier, [title] nvarchar(5), [at] datetime2)`);
      driver.registerExternalObject({ name: table, external: { remoteName: table }, fields: { id: { type: 'text' }, title: { type: 'text' }, at: { type: 'datetime' } } } as never);
      const read = () => driver.find(table, { where: { id: 'abc' } } as never, BYPASS);
      if (table === RETYPED) expect(await caught(read)).toMatchObject(refusedFilter);
      else expect(await driver.find(table, { orderBy: [{ field: 'at', order: 'desc' }], limit: 5 } as never, BYPASS)).toEqual([]);
      await run(`alter table [${table}] alter column [id] nvarchar(50)`);
      const now = Date.now.bind(Date);
      const later = vi.spyOn(Date, 'now').mockImplementation(() => now() + 10_000);
      try {
        expect(await read()).toEqual([]);
        await driver.create(table, { id: 'abc', title: 'a' }, BYPASS);
        expect(await read()).toHaveLength(1);
        expect(await driver.update(table, 'abc', { title: 'b' }, BYPASS)).toMatchObject({ title: 'b' });
        expect(await driver.delete(table, 'abc', BYPASS)).toBe(true);
      } finally {
        later.mockRestore();
      }
    });

    // What the judges below are held to. The value is sent as knex binds it.
    it.skipIf(dialect !== 'mssql' && dialect !== 'oracle')('stores and refuses the corner spellings as the judges take them', async () => {
      const corners = dialect === 'mssql' ? MSSQL_CORNERS : ORACLE_CORNERS;
      const names = corners.map((_corner, at) => `c${at}`);
      await run(`create table ${quoted(CORNERS)} (${corners.map(({ type }, at) => `${quoted(names[at]!)} ${type}`).join(', ')})`);
      const wrong: string[] = [];
      for (const [at, { type, stored, refused }] of corners.entries()) {
        for (const [value, expected] of [...stored.map((v) => [v, 'stored'] as const), ...refused.map((v) => [v, 'refused'] as const)]) {
          const said = await driver.getKnex()(CORNERS).insert({ [names[at]!]: value }).then(() => 'stored', () => 'refused');
          if (said !== expected) wrong.push(`${type} ${JSON.stringify(value)}: ${said}`);
        }
      }
      expect(wrong).toEqual([]);
      // The same connection for the setting and the insert, and given up after them.
      const session = new SqlDriver({ ...server.config(), pool: { min: 1, max: 1 }, schemaMode: 'external' } as never);
      try {
        if (dialect === 'oracle') await session.getKnex().raw(`alter session set nls_numeric_characters = ',.' nls_date_format = 'YYYY-DD-MM' nls_timestamp_format = 'YYYY-DD-MM'`);
        for (const [at, { type, bySession = [] }] of corners.entries()) {
          for (const value of bySession) {
            await expect(driver.getKnex()(CORNERS).insert({ [names[at]!]: value }), `${type} ${value}`).rejects.toThrow();
            const insert = `insert into ${quoted(CORNERS)} (${quoted(names[at]!)}) values (?)`;
            await session.getKnex().raw(dialect === 'mssql' ? `set dateformat dmy; ${insert}` : insert, [value]);
          }
        }
      } finally {
        await session.disconnect();
      }
    });

    // The other two servers' triggers are in `sql-driver-42834-value-refusal.test.ts`.
    it.skipIf(dialect !== 'mssql' && dialect !== 'oracle')('what a trigger could not store is no value of the caller', async () => {
      const [, text] = server.types;
      await run(`create table ${quoted('os46598_audit')} (${quoted('must')} ${text} not null, ${quoted('n')} ${server.types[2]})`);
      await run(dialect === 'mssql'
        ? `create trigger os46598_trigger on ${TRIGGERED} after insert as begin set nocount on;
             insert into os46598_audit (must, n) select case title when 'null' then null when 'long' then 'too long' else 'a' end, case title when 'type' then sku end from inserted; end`
        : `create or replace trigger "os46598_trigger" before insert on "${TRIGGERED}" for each row begin
             insert into "os46598_audit" ("must", "n") values (case :new."title" when 'null' then null when 'long' then 'too long' else 'a' end, case :new."title" when 'type' then to_number(:new."sku") end); end;`);
      for (const title of ['null', 'long', 'type']) {
        const error = await caught(() => driver.getKnex()(TRIGGERED).insert({ id: title, title, sku: title }));
        expect(writeValueRefusal(driver as unknown as ValueRefusalHost, TRIGGERED, [{ id: title, title, sku: title }], error), title).toBeUndefined();
        expect(mapDataError(error, TRIGGERED).status, title).toBe(500);
      }
    });
  });
}

declareDialectCell(PG_CELL, 'the mistakes of an external table (#46598)', (cell) => declareServer(cell.label, {
  dialect: 'pg', config: () => cell.config(), types: ['uuid', 'varchar(5)', 'int', 'decimal(5,2)', 'timestamptz'], namesDuplicate: true,
}));
declareDialectCell(MYSQL_CELL, 'the mistakes of an external table (#46598)', (cell) => declareServer(cell.label, {
  dialect: 'mysql', config: () => cell.config(), types: ['binary(16)', 'varchar(5)', 'int', 'decimal(5,2)', 'datetime'], namesDuplicate: false,
}));
declareDialectCell(ORACLE_CELL, 'the mistakes of an external table (#46598)', (cell) => declareServer(cell.label, {
  dialect: 'oracle', config: () => cell.config(), types: ['raw(16)', 'varchar2(5 char)', 'number(9)', 'number(5,2)', 'timestamp'], namesDuplicate: true,
}));
if (MSSQL_FEDERATION_CELL.available) {
  declareServer(MSSQL_FEDERATION_CELL.label, {
    dialect: 'mssql', config: () => MSSQL_FEDERATION_CELL.config(), types: ['uniqueidentifier', 'nvarchar(5)', 'int', 'decimal(5,2)', 'datetime2'], namesDuplicate: false,
  });
} else {
  it.skipIf(!EXPECT_MSSQL_FEDERATION)(`[#46598] SQL Server: ${MSSQL_FEDERATION_CELL.env} names no server, the cell did not run`, () => {
    expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1.`);
  });
}

// ── With no server ───────────────────────────────────────────────────────────

/** An external table `ext` of the dialect, whose catalog answers `columns`; `ref` holds a related record's id. */
function over(client: 'mssql' | 'oracledb', columns: Record<string, { type: string; digits?: number; precision?: number; bytes?: number }>) {
  const db = knex({ client });
  const raw = vi.fn(async () => Object.entries(columns).map(([column_name, { type, digits, precision, bytes }]) => ({
    column_name, type_name: type, digits: digits ?? null, total_digits: precision ?? null, byte_length: bytes ?? null,
  })));
  (db.client as { raw: unknown }).raw = raw;
  const host = {
    knex: db,
    getBuilder: (object: string) => forObject(db(object), object),
    remoteColumn: (_object: string, field: string, local: string) => (field === 'day' ? 'REMOTE_DAY' : local),
    physicalTableByObject: { ext: 'ext' },
    managedObjectFields: new Map(),
    valueShapeFields: {
      ext: {
        ...Object.fromEntries(['id', 'day', ...Object.keys(columns).filter((column) => !/^(?:ID|REF|REMOTE_DAY)$/.test(column))].map((field) => [field, { type: 'text' }])),
        ref: { type: 'lookup' }, done: { type: 'boolean' },
      },
    },
  } as unknown as Parameters<typeof assertExactRowKeys>[0] & KeyTextFilterHost & ValueRefusalHost;
  const filter = async (field: string, value: unknown, column = field) => {
    await primeKeyColumnTypes(host, 'ext', { [field]: value });
    assertExactKeyText(host, 'ext', field, column, '=', value, { [field]: value });
  };
  /** The refusal of a write of `row` that failed on `error`. */
  const refusal = async (row: Record<string, unknown>, error: unknown) => {
    await assertExactRowKeys(host, 'ext', [row]);
    return writeValueRefusal(host, 'ext', [row], error) as any;
  };
  return { host, raw, filter, refusal };
}

const INSERT = 'select top(0) [t].* into #out from [ext] as t left join [ext] on 0=1;insert into [ext] ([id]) output inserted.* into #out values (@p0); select * from #out; drop table #out; - ';
const mssql = (number: number, text: string, extra: object = {}) =>
  Object.assign(new Error(`${INSERT}${text}`), { code: 'EREQUEST', number, state: 1, class: 16, serverName: 's', procName: '', lineNumber: 1, ...extra });
const oracle = (errorNum: number, text: string, tail = '') => {
  const code = `ORA-${String(errorNum).padStart(5, '0')}`;
  return Object.assign(new Error(`insert into "ext" ("id") values (:1) - ${code}: ${text}${tail}\nHelp: https://docs.oracle.com/error-help/db/${code.toLowerCase()}/`), { code, errorNum, offset: 0 });
};
const TRIGGER_TAIL = "\nORA-06512: at \"OWNER.trg\", line 1\nORA-04088: error during execution of trigger 'OWNER.trg'";

describe('[#46598] a uuid key of SQL Server, with no server', () => {
  const GOOD = [A, A.toUpperCase(), `{${A}}`, `${A} `, `{${A}}\n`, null, undefined];
  const BAD = ['abc', '12', '', ' ', 12, A.replace(/-/g, ''), `${A}0`, `${A}}`, `{${A}`, ` ${A}`, `${A}xyz`];

  it('takes what names one uuid whole, and refuses the rest at a filter, an id and a stored id', async () => {
    const { host, raw, filter } = over('mssql', { ID: { type: 'uniqueidentifier' }, REF: { type: 'uniqueidentifier' }, n: { type: 'int' } });
    for (const id of GOOD) {
      await expect(filter('id', id), String(id)).resolves.toBeUndefined();
      await expect(assertExactKeys(host, 'ext', [id]), String(id)).resolves.toBeUndefined();
      await expect(assertExactRowKeys(host, 'ext', [{ id, ref: id }]), String(id)).resolves.toBeUndefined();
    }
    for (const id of BAD) {
      await expect(filter('id', id), String(id)).rejects.toMatchObject(refusedFilter);
      await expect(assertExactKeys(host, 'ext', [A, id]), String(id)).rejects.toMatchObject(refusedField('id', 'invalid_format'));
      await expect(assertExactRowKeys(host, 'ext', [{ id: A, ref: id }]), String(id)).rejects.toMatchObject(refusedField('ref', 'invalid_format'));
    }
    // A column that is no key holds a uuid all the same, under any table's name.
    await expect(filter('owner', 'abc', 'ext.ref')).rejects.toMatchObject(refusedFilter);
    await expect(filter('n', 'abc')).resolves.toBeUndefined();
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('judges a column by its own type beside one whose name differs in case only', async () => {
    for (const [uuid, text] of [['id', 'ID'], ['ID', 'id']] as const) {
      const { filter } = over('mssql', { [uuid]: { type: 'uniqueidentifier' }, [text]: { type: 'nvarchar' } });
      await expect(filter('id', 'abc', uuid), uuid).rejects.toMatchObject(refusedFilter);
      await expect(filter('id', 'abc', text), text).resolves.toBeUndefined();
    }
  });

  it('asks the catalog again before it refuses by a reading ten seconds old, and refuses only if the column still is a uuid', async () => {
    const columns = { id: { type: 'uniqueidentifier' }, ref: { type: 'uniqueidentifier' }, n: { type: 'int' } };
    const { host, raw, filter } = over('mssql', columns);
    let at = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => at);
    const doors: Array<[string, () => Promise<unknown>]> = [
      ['filter', () => filter('id', 'abc')],
      ['filter $in under $or', async () => {
        const where = { $or: [{ n: 1 }, { id: { $in: [A, 'abc'] } }] };
        await primeKeyColumnTypes(host, 'ext', where);
        assertExactKeyText(host, 'ext', 'id', 'id', '$in', [A, 'abc'], where);
      }],
      ['id', () => assertExactKeys(host, 'ext', ['abc'])],
      ['stored id', () => assertExactRowKeys(host, 'ext', [{ id: 'abc' }])],
    ];
    try {
      for (const [index, [door, call]] of doors.entries()) {
        columns.id.type = 'uniqueidentifier';
        at += 10_000;
        // However often a bad value is sent, it costs one read in that time.
        for (let i = 0; i < 20; i += 1) await expect(call(), door).rejects.toMatchObject({ status: 400 });
        expect(raw, door).toHaveBeenCalledTimes(3 * index + 1);
        columns.id.type = 'nvarchar';
        at += 9_999;
        await expect(call(), door).rejects.toMatchObject({ status: 400 });
        expect(raw, door).toHaveBeenCalledTimes(3 * index + 1);
        at += 1;
        await expect(call(), door).resolves.toBeUndefined();
        await expect(call(), door).resolves.toBeUndefined();
        expect(raw, door).toHaveBeenCalledTimes(3 * index + 2);
        // Back to a uuid for the next door, which the held reading does not know: `ref` makes it ask.
        columns.id.type = 'uniqueidentifier';
        at += 10_000;
        await expect(filter('ref', 'abc')).rejects.toMatchObject({ status: 400 });
        expect(raw, door).toHaveBeenCalledTimes(3 * index + 3);
      }
    } finally {
      clock.mockRestore();
    }
  });

  it('asks again before its first refusal too, where a read ordered by a date made the reading', async () => {
    let at = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => at);
    try {
      for (const [door, call] of [
        ['filter', ({ filter }) => filter('id', 'abc')],
        ['id', ({ host }) => assertExactKeys(host, 'ext', ['abc'])],
        ['stored id', ({ host }) => assertExactRowKeys(host, 'ext', [{ id: 'abc' }])],
      ] as ReadonlyArray<[string, (table: ReturnType<typeof over>) => Promise<unknown>]>) {
        const listed = async () => {
          const columns = { id: { type: 'uniqueidentifier' }, n: { type: 'int' }, at: { type: 'datetime2', digits: 7 } };
          const table = over('mssql', columns);
          const ordered = { getBuilder: table.host.getBuilder, temporalFieldKind: () => 'datetime' } as unknown as InstantOrderHost;
          expect((await presentedInstantColumns(ordered, 'ext', [{ field: 'at', column: 'at', direction: 'desc' }])).size).toBe(1);
          expect(table.raw).toHaveBeenCalledTimes(1);
          return { columns, table };
        };
        const retyped = await listed();
        retyped.columns.id.type = 'nvarchar';
        at += 10_000;
        await expect(call(retyped.table), door).resolves.toBeUndefined();
        await expect(call(retyped.table), door).resolves.toBeUndefined();
        expect(retyped.table.raw, door).toHaveBeenCalledTimes(2);

        // Still a uuid: one question more, however often the value is sent.
        const kept = await listed();
        at += 10_000;
        for (let i = 0; i < 20; i += 1) await expect(call(kept.table), door).rejects.toMatchObject({ status: 400 });
        expect(kept.table.raw, door).toHaveBeenCalledTimes(2);

        // A reading that is not ten seconds old is taken at its word, and so is an older one for a value it does not refuse.
        const recent = await listed();
        at += 9_999;
        await expect(call(recent.table), door).rejects.toMatchObject({ status: 400 });
        expect(recent.table.raw, door).toHaveBeenCalledTimes(1);
        const ordinary = await listed();
        at += 60_000;
        await expect(ordinary.table.filter('n', 'abc')).resolves.toBeUndefined();
        await expect(ordinary.table.filter('id', A)).resolves.toBeUndefined();
        await expect(assertExactRowKeys(ordinary.table.host, 'ext', [{ id: A }])).resolves.toBeUndefined();
        expect(ordinary.table.raw, door).toHaveBeenCalledTimes(1);
      }
    } finally {
      clock.mockRestore();
    }
  });

  it('asks nothing again for a value it does not refuse, and keeps its reading when the catalog does not answer', async () => {
    const { host, raw, filter } = over('mssql', { id: { type: 'uniqueidentifier' }, n: { type: 'int' } });
    let at = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => at);
    try {
      await expect(filter('n', '5')).resolves.toBeUndefined();
      at += 60_000;
      await expect(filter('n', '5')).resolves.toBeUndefined();
      await expect(filter('id', A)).resolves.toBeUndefined();
      await expect(assertExactRowKeys(host, 'ext', [{ id: A }])).resolves.toBeUndefined();
      expect(raw).toHaveBeenCalledTimes(1);
      for (const answer of [async () => { throw new Error('catalog unreachable'); }, async () => []]) {
        raw.mockImplementation(answer);
        raw.mockClear();
        at += 10_000;
        for (let i = 0; i < 3; i += 1) await expect(filter('id', 'abc')).rejects.toMatchObject(refusedFilter);
        expect(raw).toHaveBeenCalledTimes(1);
      }
      // A door that cannot tell a field's column asks for any such value.
      raw.mockClear();
      at += 10_000;
      await primeKeyColumnTypes({ getBuilder: host.getBuilder }, 'ext', { n: 'abc' });
      expect(raw).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('refuses nothing when the catalog does not answer', async () => {
    const { host, raw, filter } = over('mssql', {});
    await expect(filter('id', 'abc')).resolves.toBeUndefined();
    await expect(assertExactKeys(host, 'ext', ['abc'])).resolves.toBeUndefined();
    expect(raw).toHaveBeenCalledTimes(2);
  });
});

describe('[#46598] a uuid PostgreSQL could not read, with no server', () => {
  const pg = (text: string, where?: string) => Object.assign(new Error(`select * from "ext" where "id" = $1 - ${text}`), { code: '22P02', ...(where && { where }) });

  it('is refused where the error names a bound value, and stays a fault where it does not', () => {
    const refused = predicateValueRefusal(pg(`invalid input syntax for type uuid: "${SECRET}"`, `unnamed portal parameter $1 = '${SECRET}'`)) as Error;
    expect(refused).toMatchObject(refusedFilter);
    expect(refused.message + JSON.stringify(refused)).not.toContain(SECRET);
    // A cast inside a view.
    expect(predicateValueRefusal(pg(`invalid input syntax for type uuid: "${SECRET}"`))).toBeUndefined();
    // A text can spell anything, that sentence too.
    for (const text of SPELLS_UUID) {
      expect(predicateValueRefusal(pg(`invalid input syntax for type integer: "${text}"`, `unnamed portal parameter $1 = '${text}'`)), text).toBeUndefined();
      expect(predicateValueRefusal(pg(`invalid input syntax for type uuid: "${text}"`, `unnamed portal parameter $1 = '${text}'`)), text).toMatchObject(refusedFilter);
    }
    // A number column is the engine's to judge (`sql-driver-42834-value-refusal.test.ts`).
    expect(predicateValueRefusal(pg(`invalid input syntax for type integer: "${SECRET}"`, "unnamed portal parameter $1 = 'x'"))).toBeUndefined();
  });
});

describe('[#46598] a value SQL Server refused, with no server', () => {
  const COLUMNS = {
    id: { type: 'nvarchar', bytes: 10 }, title: { type: 'varchar', bytes: 5 }, n: { type: 'int', digits: 0, precision: 10 },
    amount: { type: 'decimal', digits: 2, precision: 5 }, f: { type: 'float', precision: 53 }, REMOTE_DAY: { type: 'date' },
    guid: { type: 'uniqueidentifier' }, done: { type: 'bit' }, cost: { type: 'money', digits: 4, precision: 19 },
  };
  const conversion = mssql(245, `Conversion failed when converting the nvarchar value '${SECRET}' to data type int.`);
  const overflow = mssql(8115, 'Arithmetic overflow error converting nvarchar to data type numeric.');
  const date = mssql(241, 'Conversion failed when converting date and/or time from character string.');

  it.each<[label: string, row: Record<string, unknown>, error: Error, field: string, code: string]>([
    ['a text too long, named', { title: SECRET }, mssql(2628, `String or binary data would be truncated in table 'db.dbo.ext', column 'title'. Truncated value: 'zq-se'.`), 'title', 'max_length'],
    ['a text too long, named in another case', { n: 1, title: SECRET }, mssql(2628, `String or binary data would be truncated in table 'db.dbo.ext', column 'Title'. Truncated value: 'zq-se'.`), 'title', 'max_length'],
    ['a text too long, not named', { id: 'abcde', title: SECRET }, mssql(8152, 'String or binary data would be truncated.'), 'title', 'max_length'],
    ['a word for a whole number', { n: SECRET, title: 'a' }, conversion, 'n', 'invalid_number'],
    ['a fraction for a whole number', { n: '1.5' }, conversion, 'n', 'invalid_number'],
    ['a word for a decimal', { amount: SECRET, n: 1 }, mssql(8114, 'Error converting data type nvarchar to numeric.'), 'amount', 'invalid_number'],
    ['a word for a float', { f: SECRET }, mssql(8114, 'Error converting data type nvarchar to float.'), 'f', 'invalid_number'],
    ['a word for money', { cost: SECRET }, mssql(235, 'Cannot convert a char value to money. The char value has incorrect syntax.'), 'cost', 'invalid_number'],
    ['a word for a bit', { done: SECRET }, conversion, 'done', 'invalid_boolean'],
    ['a word for a uuid', { guid: SECRET }, mssql(8169, 'Conversion failed when converting from a character string to uniqueidentifier.'), 'guid', 'invalid_type'],
    ['a number past an int', { n: 99_999_999_999 }, overflow, 'n', 'max_value'],
    ['a number below an int', { n: '-99999999999' }, mssql(248, "The conversion of the nvarchar value '-99999999999' overflowed an int column."), 'n', 'min_value'],
    ['a number past its precision once rounded', { amount: 999.996, n: 1 }, overflow, 'amount', 'max_value'],
    ['a word for a date', { REMOTE_DAY: SECRET }, date, 'day', 'invalid_date'],
    ['a day that does not exist', { REMOTE_DAY: '2024-02-30' }, date, 'day', 'invalid_date'],
    ['a number for a date', { REMOTE_DAY: 5 }, mssql(206, 'Operand type clash: int is incompatible with date'), 'day', 'invalid_date'],
  ])('names the field of %s', async (_label, row, error, field, code) => {
    const { refusal } = over('mssql', COLUMNS);
    const refused = await refusal(row, error);
    expect(refused).toMatchObject(refusedField(field, code));
    expect(refused.cause).toBe(error);
    expect(refused.message + JSON.stringify(refused)).not.toMatch(/zq-|insert into|@p0/);
  });

  it('says no more than that a value was refused when no field declares its column', async () => {
    const { host, refusal } = over('mssql', { ...COLUMNS, stray: { type: 'int' } });
    delete (host.valueShapeFields.ext as Record<string, unknown>).stray;
    const refused = await refusal({ stray: SECRET }, conversion);
    expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: [] });
    expect(refused.message).not.toMatch(/stray|zq-/);
  });

  it('names every field that holds a value its column cannot store', async () => {
    const { refusal } = over('mssql', COLUMNS);
    const refused = await refusal({ n: 'x', REMOTE_DAY: 'y', title: 'ok' }, conversion);
    expect(refused.fields.map((entry: any) => [entry.field, entry.code])).toEqual([['n', 'invalid_number'], ['day', 'invalid_date']]);
  });

  it('claims nothing that traces to no written value', async () => {
    const { host, refusal } = over('mssql', COLUMNS);
    // A comparison, or a cast inside a view: every written value fits.
    expect(await refusal({ n: '5', title: 'a', REMOTE_DAY: '2024-02-29' }, conversion)).toBeUndefined();
    expect(await refusal({ n: 5, amount: 999.99 }, overflow)).toBeUndefined();
    // A delete writes nothing.
    expect(writeValueRefusal(host, 'ext', [], conversion)).toBeUndefined();
    // A trigger's own statement, whatever the row holds.
    expect(await refusal({ n: 'x' }, mssql(245, 'Conversion failed.', { procName: 'trg' }))).toBeUndefined();
    expect(await refusal({ title: 'x' }, mssql(2628, `String or binary data would be truncated in table 'db.dbo.audit', column 'title'. Truncated value: 'x'.`, { procName: 'trg' }))).toBeUndefined();
    // A column this write did not send, and an error about no value: 547 is a foreign key.
    expect(await refusal({ title: 'x' }, mssql(2628, `String or binary data would be truncated in table 'db.dbo.ext', column 'other'. Truncated value: 'x'.`))).toBeUndefined();
    expect(await refusal({ n: 'x' }, mssql(547, 'The INSERT statement conflicted with the FOREIGN KEY constraint "fk".'))).toBeUndefined();
    // The types were not read.
    expect(await over('mssql', {}).refusal({ n: 'x' }, conversion)).toBeUndefined();
  });

  it('reads the types before the write, once per table', async () => {
    const { host, raw } = over('mssql', COLUMNS);
    for (let i = 0; i < 3; i += 1) await assertExactRowKeys(host, 'ext', [{ title: 'a' }]);
    expect(raw).toHaveBeenCalledTimes(1);
  });
});

describe('[#46598] a value Oracle refused, with no server', () => {
  const COLUMNS = {
    id: { type: 'VARCHAR2', bytes: 20 }, title: { type: 'VARCHAR2', bytes: 20 }, notes: { type: 'CLOB', bytes: 4000 }, n: { type: 'NUMBER', digits: 0, precision: 9 },
    amount: { type: 'NUMBER', digits: 2, precision: 5 }, any: { type: 'NUMBER' }, f: { type: 'BINARY_DOUBLE' }, REMOTE_DAY: { type: 'TIMESTAMP(6)', digits: 6 }, done: { type: 'NUMBER', digits: 0, precision: 1 },
  };
  const number = oracle(1722, "unable to convert string value containing 'z' to a number: ", `\nORA-03302: (ORA-01722 details) invalid string value: ${SECRET}`);

  it.each<[label: string, row: Record<string, unknown>, error: Error, field: string, code: string]>([
    ['a text too long', { title: SECRET }, oracle(12899, 'value too large for column "OWNER"."ext"."title" (actual: 9, maximum: 5)'), 'title', 'max_length'],
    ['a text past the longest one', { title: 'z'.repeat(40_000), notes: 'z'.repeat(40_000) }, oracle(1461, 'The value at bind position 2 exceeded the maximum VARCHAR2 length.'), 'title', 'max_length'],
    ['a word for a number', { n: SECRET, title: 'a' }, number, 'n', 'invalid_number'],
    ['a word for a number, as an older release says it', { any: SECRET }, oracle(1722, 'invalid number'), 'any', 'invalid_number'],
    ['a word for a binary double', { f: SECRET }, number, 'f', 'invalid_number'],
    ['a word for a number, among several rows', { n: SECRET }, oracle(1722, 'invalid number', '\nORA-06512: at line 1'), 'n', 'invalid_number'],
    ['a word for a boolean', { done: SECRET }, number, 'done', 'invalid_boolean'],
    ['a number past its precision', { n: 99_999_999_999, amount: 1 }, oracle(1438, 'value 99999999999 greater than specified precision (9, 0) for column'), 'n', 'max_value'],
    ['a number past every number', { any: '1e200' }, oracle(1426, 'numeric overflow'), 'any', 'max_value'],
    ['a word for a date', { REMOTE_DAY: SECRET }, oracle(1858, 'A non-numeric character was found instead of a numeric character.'), 'day', 'invalid_date'],
    ['a month that does not exist', { REMOTE_DAY: '2024-13-45' }, oracle(1843, 'An invalid month was specified.'), 'day', 'invalid_date'],
    ['a boolean for a date', { REMOTE_DAY: true }, oracle(932, 'expression is of data type NUMBER, which is incompatible with expected data type TIMESTAMP'), 'day', 'invalid_date'],
  ])('names the field of %s', async (_label, row, error, field, code) => {
    const { refusal } = over('oracledb', COLUMNS);
    const refused = await refusal(row, error);
    expect(refused).toMatchObject(refusedField(field, code));
    expect(refused.message + JSON.stringify(refused)).not.toMatch(/zq-|insert into|ORA-/);
  });

  it('claims nothing that traces to no written value', async () => {
    const { refusal } = over('oracledb', COLUMNS);
    expect(await refusal({ n: '5', title: 'a' }, number)).toBeUndefined();
    // A real date in a spelling the session does not read is not the caller's mistake.
    expect(await refusal({ REMOTE_DAY: '2024-02-29' }, oracle(1861, 'literal does not match format string'))).toBeUndefined();
    expect(await refusal({ n: 'x' }, oracle(1722, 'invalid number', TRIGGER_TAIL))).toBeUndefined();
    expect(await refusal({ title: 'x' }, oracle(12899, 'value too large for column "OWNER"."audit"."title" (actual: 3, maximum: 2)', TRIGGER_TAIL))).toBeUndefined();
    expect(await refusal({ n: 'x' }, oracle(2291, 'integrity constraint (OWNER.FK) violated - parent key not found'))).toBeUndefined();
    expect(await over('oracledb', {}).refusal({ n: 'x' }, number)).toBeUndefined();
  });
});

describe('[#46598] the corner spellings each server was measured to store, with no server', () => {
  for (const [client, corners, error] of [
    ['mssql', MSSQL_CORNERS, mssql(245, `Conversion failed when converting the nvarchar value '${SECRET}' to data type int.`)],
    ['oracledb', ORACLE_CORNERS, oracle(1722, 'invalid number')],
  ] as const) {
    const spell = (value: unknown) => `${typeof value} ${JSON.stringify(value)}`;

    it.each(corners)(`${client}: over $type, names what is refused and never what is stored`, async ({ catalog, stored, refused, bySession = [] }) => {
      const { refusal } = over(client, { v: catalog, other: client === 'mssql' ? { type: 'int' } : { type: 'NUMBER' } });
      for (const value of [...stored, ...bySession]) {
        // Another value of the statement is the one at fault.
        const named = (await refusal({ v: value, other: SECRET }, error)).fields.map((entry: { field: string }) => entry.field);
        expect(named, spell(value)).toEqual(['other']);
        expect(await refusal({ v: value }, error), spell(value)).toBeUndefined();
      }
      for (const value of refused) {
        expect(await refusal({ v: value }, error), spell(value)).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'v' })] });
      }
    });
  }
});

describe('[#46598] a constraint the two servers name, at the HTTP mapping, with no server', () => {
  it('a duplicate is a 409 on Oracle, by its code, and names the one column 23ai lists', () => {
    const newer = oracle(1, 'unique constraint (OWNER.SYS_C1) violated on table OWNER.ext columns (sku)', `\nORA-03301: (ORA-00001 details) row with column values (sku:'${SECRET}') already exists`);
    expect(mapDataError(newer, 'ext')).toMatchObject({ status: 409, body: { code: 'UNIQUE_VIOLATION', field: 'sku' } });
    const older = mapDataError(oracle(1, 'unique constraint (OWNER.SYS_C1) violated'), 'ext');
    expect(older).toMatchObject({ status: 409, body: { code: 'UNIQUE_VIOLATION' } });
    expect(older.body).not.toHaveProperty('field');
    expect(isUniqueViolationError(oracle(2291, 'integrity constraint (OWNER.FK) violated - parent key not found'))).toBe(false);
  });

  it('a missing value names its field on both', () => {
    for (const error of [
      mssql(515, "Cannot insert the value NULL into column 'must', table 'db.dbo.ext'; column does not allow nulls. INSERT fails."),
      oracle(1400, 'cannot insert NULL into ("OWNER"."ext"."must")'),
      oracle(1407, 'cannot update ("OWNER"."ext"."must") to NULL'),
    ]) {
      expect(notNullViolationSite(error)).toEqual({ column: 'must', table: 'ext' });
      expect(mapDataError(error, 'ext')).toMatchObject({ status: 400, body: { code: 'VALIDATION_FAILED', fields: [{ field: 'must', code: 'required' }] } });
    }
  });
});
