// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43022] Two objects bound to one remote table are each read by their own
 * fields, column map and catalog readings, whichever was bound last
 * (`builder-object.ts`).
 *
 * SQLite runs everywhere, so the first half pins the rule in CI. The second
 * half is the reported case, a read by a uuid key, on the live SQL Server and
 * Oracle cells, which no CI job provisions.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DriverOptions, FilterCondition, QueryAST } from '@objectstack/spec/data';
import { objectOf } from './builder-object.js';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import {
  EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, ORACLE_CELL, declareDialectCell,
} from './live-dialect-matrix.testkit.js';

type Row = Record<string, any>;

const BYPASS = { bypassTenantAudit: true } as DriverOptions;

/** Two views of one customer table. No field but the id has the same name in both. */
const ALL = { name: 'all_customers', fields: { name: { type: 'text' }, active: { type: 'boolean' }, since: { type: 'datetime' } } };
const KEY = { name: 'key_accounts', fields: { title: { type: 'text' }, spend: { type: 'number' } } };
const MAPS: Record<string, Record<string, string>> = {
  all_customers: { CUST_ID: 'id', CUST_NAME: 'name', IS_ACTIVE: 'active', SINCE: 'since' },
  key_accounts: { CUST_ID: 'id', CUST_NAME: 'title', SPEND: 'spend' },
};
const bind = (driver: SqlDriver, object: { name: string }, remoteName: string) =>
  driver.registerExternalObject({ ...object, external: { remoteName, columnMap: MAPS[object.name] } } as any);

for (const [label, order, table] of [
  ['the first bound of two on one remote table', [ALL, KEY], 'CUSTOMERS'],
  ['the last bound of two on one remote table', [KEY, ALL], 'CUSTOMERS'],
  // An import names the object after its table when the table's name allows it.
  ['the first bound of two on the remote table it is named after', [ALL, KEY], 'all_customers'],
  ['the last bound of two on the remote table it is named after', [KEY, ALL], 'all_customers'],
] as const) {
  describe(`[#43022] an object that is ${label}`, () => {
    let driver: SqlDriver;
    const where = (filter: Row): QueryAST => ({ object: 'all_customers', where: filter as FilterCondition }) as QueryAST;
    const ids = async (filter: Row) => (await driver.find('all_customers', where(filter), BYPASS)).map((row: Row) => row.id);

    beforeEach(async () => {
      driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, schemaMode: 'external' } as SqlDriverConfig);
      await driver.getKnex().raw(`create table ${table} (CUST_ID text primary key, CUST_NAME text, IS_ACTIVE integer, SINCE text, SPEND real)`);
      await driver.getKnex().raw(`insert into ${table} values
        ('c1', 'Ada', 1, '2026-02-01T10:00:00.000Z', 10), ('c2', 'Bo', 0, '2026-02-02T10:00:00.000Z', 20), ('c3', 'Cy', 1, null, 30)`);
      for (const object of order) bind(driver, object, table);
    });
    afterEach(() => driver.disconnect());

    it('filters by its own columns and types, at every door', async () => {
      expect(await ids({ name: 'Ada' })).toEqual(['c1']);
      expect(await ids({ active: true })).toEqual(['c1', 'c3']);
      expect(await ids({ $or: [{ since: { $gt: '2026-02-01T10:00:00.000Z' } }, { name: { $startsWith: 'C' } }] })).toEqual(['c2', 'c3']);
      expect(await driver.count('all_customers', where({ active: true }), BYPASS)).toBe(2);
      expect(await driver.distinct('all_customers', 'active', { name: { $ne: 'Bo' } } as FilterCondition, BYPASS)).toEqual([true]);
      expect(await driver.aggregate('all_customers', { ...where({ active: true }), groupBy: ['active'], aggregations: [{ function: 'count', alias: 'n' }] } as QueryAST, BYPASS))
        .toEqual([{ active: true, n: 2 }]);
      expect(await driver.updateMany('all_customers', where({ name: 'Bo' }), { active: true }, BYPASS)).toBe(1);
      expect(await driver.deleteMany('all_customers', where({ active: true }), BYPASS)).toBe(3);
    });

    it('leaves the other object to its own', async () => {
      const found = await driver.find('key_accounts', { object: 'key_accounts', where: { title: 'Cy', spend: { $gte: 30 } } } as QueryAST, BYPASS);
      expect(found.map((row: Row) => row.id)).toEqual(['c3']);
    });
  });
}

it('[#43022] the builder of every external object names it, and a clone keeps it', async () => {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as SqlDriverConfig);
  bind(driver, ALL, 'CUSTOMERS');
  bind(driver, KEY, 'key_accounts');
  const open = (object: string) => (driver as any).getBuilder(object);
  expect(objectOf(open('all_customers'))).toBe('all_customers');
  expect(objectOf(open('key_accounts'))).toBe('key_accounts');
  expect(objectOf(open('all_customers').clone().where({ a: 1 }))).toBe('all_customers');
  expect(objectOf(open('managed_table'))).toBeUndefined();
  await driver.disconnect();
});

it('[#43022] a SQL Server datetime filter through the first bound object has bounds the column can hold', async () => {
  const driver = new SqlDriver({ client: 'mssql', connection: { server: 'nowhere.invalid' }, schemaMode: 'external' } as unknown as SqlDriverConfig);
  for (const object of [ALL, KEY]) bind(driver, object, 'CUSTOMERS');
  const sent: Array<{ sql: string; bindings: unknown[] }> = [];
  const client = driver.getKnex().client;
  client.acquireConnection = async () => ({});
  client.releaseConnection = async () => undefined;
  client._query = async (_connection: unknown, query: any) => {
    sent.push(query);
    // tedious hands a row over as its list of columns.
    query.response = /dm_exec_describe_first_result_set/.test(query.sql)
      ? [Object.entries({ column_name: 'SINCE', type_name: 'datetime', digits: 3 }).map(([colName, value]) => ({ metadata: { colName }, value }))]
      : [];
    return query;
  };
  await driver.find('all_customers', { object: 'all_customers', where: { since: '2026-02-01T10:00:00.003Z' } } as QueryAST, BYPASS);
  expect(sent[sent.length - 1]).toMatchObject({
    sql: 'select * from [CUSTOMERS] where ([SINCE] >= @p0 and [SINCE] < @p1)',
    bindings: ['2026-02-01T10:00:00.003Z', '2026-02-01T10:00:00.007Z'],
  });
});

// ── Live: the reported case ──────────────────────────────────────────────────

const UUID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

function readsThroughBoth(cell: { label: string; config(): SqlDriverConfig }, create: string, insert: string, filters: Row[]): void {
  describe(`[#43022] a uuid key read through two objects on one table — ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.getKnex().raw('drop table OS43022').then(() => {}, () => {});
      await driver.getKnex().raw(`create table OS43022 (${create})`);
      await driver.getKnex().raw(`insert into OS43022 values (${insert})`);
      for (const object of [ALL, KEY]) bind(driver, object, 'OS43022');
    }, LIVE_CELL_TIMEOUT_MS);
    afterAll(async () => {
      await driver.getKnex().raw('drop table OS43022').then(() => {}, () => {});
      await driver.disconnect();
    });

    it('finds the row by its id through both, and by a value of its own fields', async () => {
      for (const filter of filters) {
        for (const object of ['all_customers', 'key_accounts', 'all_customers']) {
          const rows = await driver.find(object, { object, where: filter } as QueryAST, BYPASS);
          expect(rows.map((row: Row) => row.id), `${object} ${JSON.stringify(filter)}`).toEqual([UUID]);
        }
      }
      const count = (object: string, where: Row) => driver.count(object, { object, where } as QueryAST, BYPASS);
      expect(await count('all_customers', { name: 'Ada', since: '2026-02-01T10:00:00.003Z' })).toBe(1);
      expect(await count('key_accounts', { title: 'Ada', spend: 10 })).toBe(1);
    });
  });
}

const BY_ID = [{ id: UUID }, { id: { $in: [UUID] } }, { $and: [{ id: { $eq: UUID } }] }];

if (MSSQL_FEDERATION_CELL.available) {
  for (const [type, held] of [['datetime2(7)', '2026-02-01T10:00:00.0031234'], ['datetime', '2026-02-01T10:00:00.003']]) {
    readsThroughBoth(
      { label: `${MSSQL_FEDERATION_CELL.label}, ${type}`, config: () => MSSQL_FEDERATION_CELL.config() },
      `CUST_ID uniqueidentifier primary key, CUST_NAME varchar(20), IS_ACTIVE bit, SINCE ${type}, SPEND int`,
      `'${UUID}', 'Ada', 1, '${held}', 10`,
      // The match as text needs the catalog's answer here; the equality does not.
      [...BY_ID, { id: { $startsWith: UUID.slice(0, 8) } }],
    );
  }
} else {
  describe(`[#43022] a uuid key read through two objects on one table — ${MSSQL_FEDERATION_CELL.label}`, () => {
    it.skipIf(!EXPECT_MSSQL_FEDERATION)(`is provisioned — set ${MSSQL_FEDERATION_CELL.env} to run it`, () => {
      expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1`);
    });
  });
}

declareDialectCell(ORACLE_CELL, 'two objects on one remote table', () => readsThroughBoth(
  ORACLE_CELL,
  'CUST_ID raw(16) primary key, CUST_NAME varchar2(20), IS_ACTIVE number(1), SINCE timestamp(6), SPEND number',
  `hextoraw('${UUID.replace(/-/g, '')}'), 'Ada', 1, timestamp '2026-02-01 10:00:00.003123', 10`,
  BY_ID,
));
