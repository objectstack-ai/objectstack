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
import { predicateValueRefusal, writeValueRefusal, type ValueRefusalHost } from './sql-driver-value-refusal.js';
import {
  EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, MYSQL_CELL, ORACLE_CELL, PG_CELL, declareDialectCell,
} from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as never;
const UUIDS = 'os46598_uuids';
const TEXTS = 'os46598_texts';
const TRIGGERED = 'os46598_triggered';
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const SECRET = 'zq-secret';
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };
const refusedField = (field: string, code: string) => ({ code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field, code })] });
/** Every field declared as text, so the database alone judges a value. */
const FIELDS = Object.fromEntries(['id', 'title', 'n', 'amount', 'at', 'must', 'sku'].map((name) => [name, { type: 'text' }]));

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
      for (const table of [UUIDS, TEXTS, TRIGGERED, 'os46598_audit']) await driver.getKnex().schema.dropTableIfExists(table);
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
