// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43021] A filter on a SQL Server `datetime` or `smalldatetime` column
 * selects by the millisecond a read presents, so a value just read finds its
 * own row and a cursor moves on (`sql-driver-mssql-coarse-instant.ts`).
 *
 * The first half needs no server: the catalog is answered by the test, and the
 * statement with its parameters is compared whole. The second half runs on the
 * live SQL Server cell, which no CI job provisions; there every operator's
 * answer is compared with the same comparison made in JavaScript over the
 * values the driver itself presents.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReadableIds, type DriverOptions, type FilterCondition, type QueryAST } from '@objectstack/spec/data';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import {
  EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, currentLiveSchema,
} from './live-dialect-matrix.testkit.js';

type Row = Record<string, any>;

const BYPASS = { bypassTenantAudit: true } as DriverOptions;
const FIELDS = { at: { type: 'datetime' }, kind: { type: 'text' } };

// ── Without a server: the bounds, and what stays as it was ───────────────────

const CATALOG = /dm_exec_describe_first_result_set/;

/** A driver over a remote `EVT` whose `AT` is of `type`, and whose reads are recorded, not sent. */
class RecordingDriver extends SqlDriver {
  readonly sent: Array<{ sql: string; bindings: unknown[] }> = [];
  constructor(public type: string | Error) {
    super({ client: 'mssql', connection: { server: 'nowhere.invalid' }, schemaMode: 'external' } as unknown as SqlDriverConfig);
    this.registerExternalObject({
      name: 'evt', fields: FIELDS, external: { remoteName: 'EVT', columnMap: { ID: 'id', AT: 'at', KIND: 'kind' } },
    } as any);
    const client = this.getKnex().client;
    client.acquireConnection = async () => ({});
    client.releaseConnection = async () => undefined;
    client._query = async (_connection: unknown, query: any) => {
      this.sent.push({ sql: query.sql, bindings: query.bindings });
      const asked = CATALOG.test(query.sql);
      if (asked && this.type instanceof Error) throw this.type;
      // tedious hands a row over as its list of columns.
      query.response = asked
        ? [Object.entries({ column_name: 'AT', type_name: this.type, digits: 3 }).map(([colName, value]) => ({ metadata: { colName }, value }))]
        : [];
      query.rowsAffected = 0;
      return query;
    };
  }

  /** The filter's own SQL and parameters, as `find` sends them. */
  async filter(where: unknown): Promise<[string, ...unknown[]]> {
    await this.find('evt', { object: 'evt', where } as QueryAST, BYPASS);
    const { sql, bindings } = this.sent[this.sent.length - 1];
    return [sql.replace('select * from [EVT] where ', ''), ...bindings];
  }

  catalogReads(): number {
    return this.sent.filter(({ sql }) => CATALOG.test(sql)).length;
  }
}

const S = '2026-02-01T10:00:0';
const AT = `${S}0.003Z`;

const FILTERS: Array<[label: string, where: unknown, sql: string, finer: unknown[], datetime: unknown[], smalldatetime: unknown[]]> = [
  ['the bare value', { at: AT }, '([AT] >= @p0 and [AT] < @p1)', [AT, `${S}0.004Z`], [AT, `${S}0.007Z`], ['2026-02-01T10:01:00.000Z', '2026-02-01T10:01:00.000Z']],
  ['$eq', { at: { $eq: `${S}0.000Z` } }, '([AT] >= @p0 and [AT] < @p1)', [`${S}0.000Z`, `${S}0.001Z`], [`${S}0.000Z`, AT], [`${S}0.000Z`, '2026-02-01T10:01:00.000Z']],
  ['$gt', { at: { $gt: AT } }, '[AT] >= @p0', [`${S}0.004Z`], [`${S}0.007Z`], ['2026-02-01T10:01:00.000Z']],
  ['$gte', { at: { $gte: `${S}0.997Z` } }, '[AT] >= @p0', [`${S}0.997Z`], [`${S}0.997Z`], ['2026-02-01T10:01:00.000Z']],
  ['$lt', { at: { $lt: `${S}0.008Z` } }, '[AT] < @p0', [`${S}0.008Z`], [`${S}0.010Z`], ['2026-02-01T10:01:00.000Z']],
  ['$lte', { at: { $lte: `${S}0.997Z` } }, '[AT] < @p0', [`${S}0.998Z`], [`${S}1.000Z`], ['2026-02-01T10:01:00.000Z']],
];

describe('[#43021] the bounds of an instant filter, by the type SQL Server reports', () => {
  for (const [label, where, sql, finer, datetime, smalldatetime] of FILTERS) {
    it(`${label}: the same statement, with bounds the column can hold`, async () => {
      expect(await new RecordingDriver('datetime').filter(where)).toEqual([sql, ...datetime]);
      expect(await new RecordingDriver('smalldatetime').filter(where)).toEqual([sql, ...smalldatetime]);
      // Not coarser than the millisecond, not an instant at all, not readable: as before.
      for (const type of ['datetime2', 'datetimeoffset', 'date', 'nvarchar', new Error('catalog unreachable')]) {
        expect(await new RecordingDriver(type).filter(where), String(type)).toEqual([sql, ...finer]);
      }
    });
  }

  it('past either end of what the column can hold, no bound is sent that SQL Server refuses', async () => {
    for (const [type, first, past] of [
      ['datetime', '1753-01-01T00:00:00.000Z', '9999-12-31T23:59:59.998Z'],
      ['smalldatetime', '1900-01-01T00:00:00.000Z', '2079-06-06T23:59:00.001Z'],
    ]) {
      const driver = new RecordingDriver(type);
      expect(await driver.filter({ at: { $gte: '1066-10-14T09:00:00.000Z' } })).toEqual(['[AT] >= @p0', first]);
      expect(await driver.filter({ at: { $gte: past } })).toEqual(['1 = 0']);
      expect(await driver.filter({ at: { $gt: past } })).toEqual(['1 = 0']);
      expect(await driver.filter({ at: past })).toEqual(['1 = 0']);
      expect(await driver.filter({ at: { $lt: past } })).toEqual(['[AT] is not null']);
      expect(await driver.filter({ at: { $lte: past } })).toEqual(['[AT] is not null']);
      expect(await driver.filter({ at: { $ne: past } })).toEqual(['([AT] is null or [AT] is not null)']);
    }
  });

  it('the catalog is asked once per table, not for a filter that has nothing to ask it, and again after a failure', async () => {
    const driver = new RecordingDriver(new Error('catalog unreachable'));
    await driver.find('evt', { object: 'evt' } as QueryAST, BYPASS);
    // [#46598] Any other text or number asks whether its column is a uuid. [#46821] A uuid asks whether a key is a number.
    await driver.filter({ id: null, kind: { $in: [null, '6f9619ff-8b86-4011-b42d-00c04fc964ff'] } });
    expect(driver.catalogReads()).toBe(0);
    await driver.filter({ at: AT });
    driver.type = 'datetime';
    expect(await driver.filter({ at: AT })).toEqual(['([AT] >= @p0 and [AT] < @p1)', AT, `${S}0.007Z`]);
    await driver.filter({ at: { $gt: AT } });
    // Twice while it does not answer: this reading, and the one of the key columns ([#46598]).
    expect(driver.catalogReads()).toBe(3);
  });

  it('a scope composed into the filter compiles against its own table, whose columns are read too', async () => {
    const driver = new RecordingDriver('datetime');
    driver.registerExternalObject({ name: 'parent', fields: FIELDS, external: { remoteName: 'PARENT', columnMap: { ID: 'id', AT: 'at', KIND: 'kind' } } } as any);
    const scope = ReadableIds.compose(ReadableIds.of('parent'), { at: { $gt: AT } });
    expect(await driver.filter({ id: { $in: scope } })).toEqual(['[ID] in (select [ID] from [PARENT] where [AT] >= @p0)', `${S}0.007Z`]);
  });

  it('an object bound to another table since is answered for that table', async () => {
    const driver = new RecordingDriver('datetime');
    await driver.filter({ at: AT });
    driver.type = 'datetime2';
    driver.registerExternalObject({ name: 'evt', fields: FIELDS, external: { remoteName: 'EVT2', columnMap: { ID: 'id', AT: 'at', KIND: 'kind' } } } as any);
    const [, ...bounds] = await driver.filter({ at: AT });
    expect(bounds).toEqual([AT, `${S}0.004Z`]);
  });
});

// ── Live ─────────────────────────────────────────────────────────────────────

/** Every step of two hundredths of a second, a second's end, both sides of a half minute, two NULLs. */
const STORED = [
  ...Array.from({ length: 7 }, (_, i) => `10:00:00.${String([0, 3, 7, 10, 13, 17, 20][i]).padStart(3, '0')}`),
  '10:00:00.993', '10:00:00.997', '10:00:01.000', '10:00:29.997', '10:00:30.000', '10:01:00.000', '10:02:00.000',
].map((time) => `2026-02-01T${time}`);

/** `op`, as the ruling defines it, over the presented millisecond (`null` is a row without a value). */
const HOLDS: Record<string, (at: number | null, t: any) => boolean> = {
  $eq: (at, t) => at === t,
  $ne: (at, t) => at !== t,
  $in: (at, t: number[]) => at !== null && t.includes(at),
  $nin: (at, t: number[]) => at === null || !t.includes(at),
  $gt: (at, t) => at !== null && at > t,
  $gte: (at, t) => at !== null && at >= t,
  $lt: (at, t) => at !== null && at < t,
  $lte: (at, t) => at !== null && at <= t,
  $between: (at, [from, to]: number[]) => at !== null && at >= from && at <= to,
};
const iso = (t: number | number[]): unknown => (Array.isArray(t) ? t.map((m) => iso(m)) : new Date(t).toISOString());

if (MSSQL_FEDERATION_CELL.available) {
  const SCHEMA = currentLiveSchema();
  /** One connection: a door that asked for a second one inside its transaction would wait for it in vain. */
  const connect = (): SqlDriver => new SqlDriver({ ...MSSQL_FEDERATION_CELL.config(), pool: { min: 0, max: 1 } } as SqlDriverConfig);
  const bind = (driver: SqlDriver, table: string) =>
    driver.registerExternalObject({ name: table, fields: FIELDS, external: { remoteName: table, remoteSchema: SCHEMA } } as any);

  describe(`[#43021] filtering a federated table by a coarse instant — ${MSSQL_FEDERATION_CELL.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    const find = (object: string, query: Partial<QueryAST>, options = BYPASS): Promise<Row[]> =>
      driver.find(object, { object, ...query } as QueryAST, options);
    const quiet = (sql: string) => driver.getKnex().raw(sql).then(() => {}, () => {});
    const tables = { datetime: 'os43021_datetime', smalldatetime: 'os43021_smalldatetime', 'datetime2(3)': 'os43021_datetime2' };

    beforeAll(async () => {
      driver = connect();
      await driver.getKnex().raw(`if schema_id('${SCHEMA}') is null exec('create schema [${SCHEMA}]')`);
      for (const [type, table] of Object.entries(tables)) {
        await quiet(`drop table [${SCHEMA}].[${table}]`);
        await driver.getKnex().raw(`create table [${SCHEMA}].[${table}] (id varchar(10) not null primary key, kind varchar(10), at ${type})`);
        const rows = [...STORED.map((at) => `'${at}'`), 'null', 'null'];
        // The id order and the time order disagree.
        await driver.getKnex().raw(`insert into [${SCHEMA}].[${table}] (id, kind, at) values ${rows.map((at, i) => `('r${String((i * 7) % rows.length).padStart(2, '0')}', 'k', ${at})`).join(', ')}`);
        bind(driver, table);
      }
    }, LIVE_CELL_TIMEOUT_MS);

    afterAll(async () => {
      for (const table of Object.values(tables)) await quiet(`drop table [${SCHEMA}].[${table}]`);
      await driver.disconnect();
    });

    for (const [type, table] of Object.entries(tables)) {
      const presented = async () => (await find(table, {})).map((row) => ({ id: row.id, at: row.at === null ? null : Date.parse(row.at) }));

      it(`${type}: every operator selects by the presented millisecond, on and off the column's steps`, async () => {
        const rows = await presented();
        const held = [...new Set(rows.map((row) => row.at).filter((at): at is number => at !== null))];
        const comparands = [...new Set(held.flatMap((at) => [-4, -2, -1, 0, 1, 2, 3].map((off) => at + off)))];
        for (const op of Object.keys(HOLDS)) {
          for (const t of comparands) {
            const comparand = op === '$between' ? [t, t + 7] : op.endsWith('in') ? [t, held[0]] : t;
            const ids = (await find(table, { where: { at: { [op]: iso(comparand) } } as FilterCondition })).map((row) => row.id).sort();
            expect(ids, `${op} ${JSON.stringify(iso(comparand))}`).toEqual(rows.filter((row) => HOLDS[op](row.at, comparand)).map((row) => row.id).sort());
          }
        }
      });

      for (const direction of ['asc', 'desc'] as const) {
        it(`${type}: a cursor by the last value read returns each row once, ${direction}`, async () => {
          const rows = (await presented()).filter((row) => row.at !== null);
          const past = direction === 'asc' ? '$gt' : '$lt';
          const seen: string[] = [];
          let where = { at: { $null: false } } as FilterCondition;
          for (let page = 0; page <= rows.length; page++) {
            const [row] = await find(table, { where, orderBy: [{ field: 'at', order: direction }, { field: 'id', order: direction }], limit: 1 });
            if (row === undefined) break;
            seen.push(row.id);
            const at = new Date(row.at).toISOString();
            where = { $or: [{ at: { [past]: at } }, { at, id: { [past]: row.id } }] } as FilterCondition;
          }
          expect({ read: seen.length, distinct: new Set(seen).size }).toEqual({ read: rows.length, distinct: rows.length });
        });
      }
    }

    it('datetime: the other doors compile the same bounds, inside a transaction that holds the only connection', async () => {
      const table = tables.datetime;
      const where = { at: '2026-02-01T10:00:00.007Z' } as FilterCondition;
      const fresh = connect();
      bind(fresh, table);
      const transaction = await fresh.beginTransaction();
      try {
        const inTrx = { ...BYPASS, transaction } as DriverOptions;
        // The first statement is the one that reads the catalog.
        expect(await fresh.updateMany(table, { object: table, where } as QueryAST, { kind: 'seen' }, inTrx)).toBe(1);
        expect(await fresh.count(table, { object: table, where } as QueryAST, inTrx)).toBe(1);
        expect(await fresh.distinct(table, 'kind', where, inTrx)).toEqual(['seen']);
        expect(await fresh.aggregate(table, { object: table, where, aggregations: [{ function: 'count', alias: 'n' }] } as QueryAST, inTrx)).toEqual([{ n: 1 }]);
        expect(await fresh.deleteMany(table, { object: table, where } as QueryAST, inTrx)).toBe(1);
      } finally {
        await fresh.rollback(transaction);
        await fresh.disconnect();
      }
    });

    it('past either end of the column, SQL Server answers instead of refusing the bound', async () => {
      for (const table of [tables.datetime, tables.smalldatetime]) {
        const count = (where: Row) => driver.count(table, { object: table, where } as QueryAST, BYPASS);
        for (const [op, before, after] of [['$gt', STORED.length, 0], ['$gte', STORED.length, 0], ['$lt', 0, STORED.length], ['$lte', 0, STORED.length], ['$eq', 0, 0]] as const) {
          expect(await count({ at: { [op]: '1066-10-14T09:00:00.000Z' } }), `${table} ${op} before`).toBe(before);
          expect(await count({ at: { [op]: '9999-12-31T23:59:59.999Z' } }), `${table} ${op} after`).toBe(after);
        }
      }
    });
  });
} else {
  describe(`[#43021] filtering a federated table by a coarse instant — ${MSSQL_FEDERATION_CELL.label}`, () => {
    it.skipIf(!EXPECT_MSSQL_FEDERATION)(`is provisioned — set ${MSSQL_FEDERATION_CELL.env} to run it`, () => {
      expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1`);
    });
  });
}
