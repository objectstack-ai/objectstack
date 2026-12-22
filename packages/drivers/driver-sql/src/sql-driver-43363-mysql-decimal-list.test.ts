// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43363] A list filter over a `decimal` column on MySQL reaches only the rows
 * it names.
 *
 * MySQL compares a list of two or more texts against a `decimal` column as
 * doubles when it scans, so `parent IN ('9007199254740993', '77')` also matched
 * 9007199254740992, and a `deleteMany` by that list deleted the neighbouring
 * row. A single equality compares exactly, so such a list is now compiled as a
 * disjunction of equalities (`$nin` as its negation).
 *
 * The live cells run on SQLite everywhere and on PostgreSQL / MySQL where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is set ("Temporal Conformance
 * (live PG + MySQL)" in CI). The compiled-SQL pins below need no server.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import knexFactory from 'knex';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';
import { emitInList, emitNotInValueTest } from './sql-driver-in-list-ceiling.js';
import { listNeedsExactEqualities } from './exact-integer-read.js';

const EVEN = '9007199254740992';
const ODD = '9007199254740993';
const NEXT = '9007199254740994';
const KEYS = ['77', EVEN, ODD, NEXT] as const;
const BYPASS = { bypassTenantAudit: true } as const;

/** One federated table per column type; `parent` carries the key's number, unindexed. */
const COLUMN_TYPES = [
  { name: 'decimal(20,0)', table: 'os43363_d20', sql: 'decimal(20,0)' },
  { name: 'decimal(30,2)', table: 'os43363_d30', sql: 'decimal(30,2)' },
  { name: 'bigint', table: 'os43363_big', sql: 'bigint' },
  { name: 'varchar', table: 'os43363_txt', sql: 'varchar(40)' },
] as const;

const NAMED = [ODD, '77'];

function declareListSuite(label: string, config: () => SqlDriverConfig): void {
  for (const column of COLUMN_TYPES) {
    describe(`a list over a ${column.name} key and lookup column (${label})`, () => {
      const T = column.table;
      let driver: SqlDriver;
      const isText = column.name === 'varchar';

      beforeEach(async () => {
        if (!driver) {
          driver = new SqlDriver({ ...config(), schemaMode: 'external' });
          driver.registerExternalObject({
            name: T,
            external: { remoteName: T },
            fields: { id: { type: isText ? 'text' : 'number' }, parent: { type: isText ? 'text' : 'number' }, title: { type: 'text' } },
          });
        }
        const k = driver.getKnex();
        await k.raw(`drop table ${T}`).catch(() => {});
        await k.raw(`create table ${T} (id ${column.sql} primary key, parent ${column.sql}, title varchar(20))`);
        for (const key of KEYS) {
          const v = isText ? `'${key}'` : key;
          await k.raw(`insert into ${T} (id, parent, title) values (${v}, ${v}, 'k${key}')`);
        }
      });

      afterAll(async () => {
        await driver?.getKnex().raw(`drop table ${T}`).catch(() => {});
        await driver?.disconnect();
      });

      /** The rows left, by their own title (`k` + the key's digits), in key order. */
      const titles = async (where?: Record<string, unknown>, fields?: string[]): Promise<string[]> =>
        (await driver.find(T, { ...(where ? { where } : {}), ...(fields ? { fields } : {}) } as never, BYPASS))
          .map((row) => String(row.title ?? `k${String(row.id).replace(/\.0+$/, '')}`))
          .sort();
      const keyed = (...keys: string[]) => keys.map((key) => `k${key}`).sort();

      it('find and count by parent $in reach the named rows only', async () => {
        expect(await titles({ parent: { $in: NAMED } })).toEqual(keyed('77', ODD));
        expect(await driver.count(T, { where: { parent: { $in: NAMED } } } as never, BYPASS as never)).toBe(2);
      });

      it('find by id $in with only the key selected, and count by id $in, reach the named rows only', async () => {
        expect(await titles({ id: { $in: NAMED } }, ['id'])).toEqual(keyed('77', ODD));
        expect(await driver.count(T, { where: { id: { $in: NAMED } } } as never, BYPASS as never)).toBe(2);
      });

      it('find and count by $nin leave out the named rows only', async () => {
        expect(await titles({ parent: { $nin: NAMED } })).toEqual(keyed(EVEN, NEXT));
        expect(await titles({ id: { $nin: NAMED } }, ['id'])).toEqual(keyed(EVEN, NEXT));
        expect(await driver.count(T, { where: { parent: { $nin: NAMED } } } as never, BYPASS as never)).toBe(2);
      });

      it('updateMany by parent $in changes the named rows only', async () => {
        expect(await driver.updateMany(T, { where: { parent: { $in: NAMED } } } as never, { title: 'changed' }, BYPASS as never)).toBe(2);
        expect(await titles({ title: 'changed' }, ['id'])).toEqual(keyed('77', ODD));
        expect(await titles({ title: { $ne: 'changed' } })).toEqual(keyed(EVEN, NEXT));
      });

      it('deleteMany by parent $in deletes the named rows only', async () => {
        expect(await driver.deleteMany(T, { where: { parent: { $in: NAMED } } } as never, BYPASS as never)).toBe(2);
        expect(await titles()).toEqual(keyed(EVEN, NEXT));
      });

      it('deleteMany by id $nin deletes every row but the named ones', async () => {
        expect(await driver.deleteMany(T, { where: { id: { $nin: NAMED } } } as never, BYPASS as never)).toBe(2);
        expect(await titles()).toEqual(keyed('77', ODD));
      });
    });
  }
}

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'decimal list (#43363)', (c) => declareListSuite(c.label, () => c.config()));
}

describe('the list compile on MySQL (no server)', () => {
  const T = 'os43363_pin';
  const compile = (client: 'mysql2' | 'pg' | 'better-sqlite3', where: Record<string, unknown>): string => {
    const driver = new SqlDriver({
      client,
      connection: client === 'better-sqlite3' ? { filename: ':memory:' } : { host: '127.0.0.1', port: 1 },
      useNullAsDefault: true,
      schemaMode: 'external',
    } as SqlDriverConfig);
    driver.registerExternalObject({
      name: T,
      external: { remoteName: T },
      fields: { parent: { type: 'number' }, title: { type: 'text' } },
    });
    const builder = driver.getKnex()(T);
    (driver as unknown as { applyFilters(b: unknown, w: unknown): void }).applyFilters(builder, where);
    return builder.toString();
  };

  it('a list with a 16-digit numeral text compiles to equalities, $nin to their negation', () => {
    expect(compile('mysql2', { parent: { $in: [ODD, 77] } })).toBe(
      `select * from \`${T}\` where ((\`parent\` = '${ODD}' or \`parent\` = '77'))`,
    );
    expect(compile('mysql2', { parent: { $nin: [ODD, '77'] } })).toBe(
      `select * from \`${T}\` where ((\`parent\` is null or not (\`parent\` = '${ODD}' or \`parent\` = '77')))`,
    );
  });

  it('a short list of small numbers, a one-member list, and every other dialect keep IN', () => {
    expect(compile('mysql2', { parent: { $in: [1, 2, 3] } })).toBe(`select * from \`${T}\` where \`parent\` in (1, 2, 3)`);
    expect(compile('mysql2', { parent: { $in: ['1', '77'] } })).toBe(`select * from \`${T}\` where \`parent\` in ('1', '77')`);
    expect(compile('mysql2', { parent: { $in: [ODD] } })).toBe(`select * from \`${T}\` where \`parent\` in ('${ODD}')`);
    expect(compile('pg', { parent: { $in: [ODD, '77'] } })).toMatch(/"parent" in \('9007199254740993', '77'\)/);
    expect(compile('better-sqlite3', { parent: { $in: [ODD, '77'] } })).toMatch(/`parent` in \('9007199254740993', '77'\)/);
  });

  it('a null member stays an equality that is never true, not IS NULL', () => {
    const k = knexFactory({ client: 'mysql2' });
    const mysql = { isMysql: true, isOracle: false, isMssql: false };
    expect(k('t').where((qb) => emitInList(qb, 'and', 'c', [null, ODD], mysql)).toString()).toBe(
      `select * from \`t\` where ((\`c\` = NULL or \`c\` = '${ODD}'))`,
    );
    expect(k('t').where((qb) => { qb.whereNull('c'); emitNotInValueTest(qb, 'c', [null, ODD], mysql); }).toString()).toBe(
      `select * from \`t\` where (\`c\` is null or not (\`c\` = NULL or \`c\` = '${ODD}'))`,
    );
  });

  it('only a numeral text of 16 or more significant digits asks for equalities', () => {
    expect(listNeedsExactEqualities([ODD, '77'])).toBe(true);
    expect(listNeedsExactEqualities(['9007199254740993.00', 1])).toBe(true);
    expect(listNeedsExactEqualities(['-1234567890123456', 1])).toBe(true);
    expect(listNeedsExactEqualities(['000000000000123456789012345', 1])).toBe(false);
    expect(listNeedsExactEqualities(['123456789012345', '77'])).toBe(false);
    expect(listNeedsExactEqualities(['abcdefghijklmnopqrstu', '77'])).toBe(false);
    expect(listNeedsExactEqualities([Number(ODD), 77])).toBe(false);
    expect(listNeedsExactEqualities([ODD])).toBe(false);
  });
});
