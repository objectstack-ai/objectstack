// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A federated table keyed by a `bigint` past 2^53, on every dialect this driver
 * speaks: the key a read answers is the key that reaches the row again.
 *
 * Two rows whose keys differ by one, 9007199254740992 and 9007199254740993,
 * read as the same JavaScript number. Before `exact-integer-read.ts` a list
 * answered both as 9007199254740992, so a delete by the id of the second row
 * removed the first and reported success. The client library rounded on MySQL
 * and SQLite, and this driver's own numeric read coercion did on PostgreSQL.
 *
 * SQLite runs everywhere. PostgreSQL and MySQL run in the "Temporal Conformance
 * (live PG + MySQL)" job. Oracle and SQL Server are provisioned by no CI job:
 * they run where `OS_TEST_ORACLE_URL` / `OS_TEST_MSSQL_URL` is set.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import {
  DIALECT_CELLS,
  MSSQL_FEDERATION_CELL,
  ORACLE_CELL,
  declareDialectCell,
} from './live-dialect-matrix.testkit.js';

const T = 'os42913_keys';
const EVEN = '9007199254740992';
const ODD = '9007199254740993';
const NEGATIVE = '-9007199254740993';
const LARGEST = '9223372036854775807';
const BYPASS = { bypassTenantAudit: true } as const;

/** key · title · amount, as the remote system's own SQL stored them. */
const ROWS = [
  [NEGATIVE, 'negative', '7'],
  ['1', 'one', '1'],
  ['9007199254740991', 'last safe', '2'],
  [EVEN, 'even', '3'],
  [ODD, 'odd', ODD],
  [LARGEST, 'largest', '5'],
] as const;

/** Each key as a row answers it: a number while one names it exactly, else its text. */
const PRESENTED = [NEGATIVE, 1, 9007199254740991, EVEN, ODD, LARGEST];

function declareKeySuite(label: string, oracle: boolean, config: () => SqlDriverConfig): void {
  describe(`a bigint key past 2^53 on a federated table (${label})`, () => {
    let driver: SqlDriver;

    beforeEach(async () => {
      if (!driver) {
        driver = new SqlDriver({ ...config(), schemaMode: 'external' });
        driver.registerExternalObject({
          name: T,
          external: oracle
            ? { remoteName: T.toUpperCase(), columnMap: { ID: 'id', TITLE: 'title', AMOUNT: 'amount' } }
            : { remoteName: T },
          fields: { id: { type: 'number' }, title: { type: 'text' }, amount: { type: 'number' } },
        });
      }
      const integer = oracle ? 'number(19)' : 'bigint';
      await driver.getKnex().raw(`drop table ${T}`).catch(() => {});
      await driver.getKnex().raw(`create table ${T} (id ${integer} primary key, title varchar(50), amount ${integer})`);
      for (const [id, title, amount] of ROWS) {
        await driver.getKnex().raw(`insert into ${T} (id, title, amount) values (${id}, '${title}', ${amount})`);
      }
    });

    afterAll(async () => {
      await driver?.getKnex().raw(`drop table ${T}`).catch(() => {});
      await driver?.disconnect();
    });

    const titles = async (where?: Record<string, unknown>): Promise<unknown[]> =>
      (await driver.find(T, { ...(where ? { where } : {}), orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS))
        .map((row) => row.title);
    const allBut = (title: string) => ROWS.map((row) => row[1]).filter((t) => t !== title);

    it('a list answers each key as itself, and each answered key reads its own row', async () => {
      const rows = await driver.find(T, { orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS);
      expect(rows.map((row) => row.id)).toEqual(PRESENTED);
      for (const row of rows) {
        expect((await driver.findOne(T, { where: { id: row.id } } as never, BYPASS))?.title, String(row.id)).toBe(row.title);
      }
    });

    it('distinct and a group by the key answer it the way a row does', async () => {
      const text = (values: unknown[]) => values.map(String).sort();
      const distinct = await driver.distinct(T, 'id', undefined as never, BYPASS as never);
      expect(text(distinct)).toEqual(text(PRESENTED));
      expect(distinct).toContain(1);
      const grouped = await driver.aggregate(
        T, { groupBy: ['id'], aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS as never,
      );
      expect(text(grouped.map((row) => (row as { id: unknown }).id))).toEqual(text(PRESENTED));
    });

    it('update and delete by the answered key reach that row and no other', async () => {
      const updated = await driver.update(T, ODD, { title: 'changed' }, BYPASS);
      expect(updated).toMatchObject({ id: ODD, title: 'changed' });
      expect(await titles({ id: EVEN })).toEqual(['even']);
      expect(await driver.delete(T, ODD, BYPASS)).toBe(true);
      expect(await titles()).toEqual(allBut('odd'));
    });

    it('pages that end between two neighbouring keys answer every row once, in key order', async () => {
      // How a sync-in pull reads a table: each page starts after the last key of the page before.
      for (const limit of [1, 2, 3]) {
        const seen: unknown[] = [];
        for (let cursor: unknown; seen.length <= ROWS.length;) {
          const where = { title: { $ne: 'none' }, ...(cursor === undefined ? {} : { id: { $gt: cursor } }) };
          const page = await driver.find(T, { where, orderBy: [{ field: 'id', order: 'asc' }], limit } as never, BYPASS);
          seen.push(...page.map((row) => row.id));
          if (page.length < limit) break;
          cursor = page[page.length - 1].id;
        }
        expect(seen, `${limit} a page`).toEqual(PRESENTED);
      }
      expect(await driver.count(T, { where: { id: { $gt: EVEN } } } as never, BYPASS as never)).toBe(2);
    });

    it('a list that mixes a safe number and a key past 2^53 matches the named rows only', async () => {
      // MySQL compares a mixed list as doubles when it scans and exactly when it
      // looks each member up, so the count (which scans the key's index) says which.
      expect(await driver.count(T, { where: { id: { $in: [1, 2, ODD] } } } as never, BYPASS as never)).toBe(2);
      expect(await titles({ id: { $in: [1, 2, ODD] } })).toEqual(['one', 'odd']);
      await driver.deleteMany(T, { where: { id: { $in: [1, 2, ODD] } } } as never, BYPASS as never);
      expect(await titles()).toEqual(ROWS.map((row) => row[1]).filter((t) => t !== 'one' && t !== 'odd'));
    });

    it('a number field that is not the key still answers a number', async () => {
      const row = await driver.findOne(T, { where: { id: ODD } } as never, BYPASS);
      expect(row?.amount).toBe(9007199254740992);
    });
  });
}

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'federated bigint key', (c) => declareKeySuite(c.label, false, () => c.config()));
}
declareDialectCell(ORACLE_CELL, 'federated bigint key', (c) => declareKeySuite(c.label, true, () => c.config()));

describe.skipIf(!MSSQL_FEDERATION_CELL.available)(`federated bigint key, set ${MSSQL_FEDERATION_CELL.env} to run`, { timeout: 60_000 }, () => {
  declareKeySuite(MSSQL_FEDERATION_CELL.label, false, () => MSSQL_FEDERATION_CELL.config());
});
