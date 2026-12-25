// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] `beginTransaction({ isolationLevel })` runs the transaction at the
 * level asked for, or refuses before it opens one. `isolationLevel` used to be
 * ignored, so MySQL ran everything at repeatable read and a plain read after a
 * row lock answered older data.
 *
 * What each level then sees, without an option, is pinned beside this file in
 * `sql-driver-44851-locked-read-current.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import type { IsolationLevel } from '@objectstack/spec/shared';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

/** The record whose row a save locks, and the list of rules it then reads. */
const RECORDS = 'os44872_records';
const RULES = 'os44872_rules';
const TABLES = [RECORDS, RULES];
const SHAPES = TABLES.map((name) => ({ name, fields: { status: { type: 'string' } } }));

const REFUSED = { code: 'NOT_IMPLEMENTED', status: 501 };
const openCount = (driver: SqlDriver): number => (driver as unknown as { activeTransactions: number }).activeTransactions;
const knexOf = (driver: SqlDriver): Knex => (driver as unknown as { knex: Knex }).knex;

/** Run `work` in a transaction that is always ended here. */
async function at<R>(driver: SqlDriver, isolationLevel: IsolationLevel | undefined, work: (trx: Knex.Transaction) => Promise<R>): Promise<R> {
  const trx = await driver.beginTransaction(isolationLevel && { isolationLevel });
  try {
    return await work(trx);
  } finally {
    await driver.rollback(trx);
  }
}

/** The four levels, as each server names them. */
const REPORTED: Record<'pg' | 'mysql', Array<[IsolationLevel, string]>> = {
  pg: [
    ['read_uncommitted', 'read uncommitted'],
    ['read_committed', 'read committed'],
    ['repeatable_read', 'repeatable read'],
    ['serializable', 'serializable'],
  ],
  mysql: [
    ['read_uncommitted', 'READ UNCOMMITTED'],
    ['read_committed', 'READ COMMITTED'],
    ['repeatable_read', 'REPEATABLE READ'],
    ['serializable', 'SERIALIZABLE'],
  ],
};

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'the isolation level asked for (#44872)', (c: DialectCell) => {
    const isPg = c.id === 'pg';
    /** What the operator configured: a level that would show if the request were ignored. */
    const configured = isPg
      ? 'set session characteristics as transaction isolation level repeatable read'
      : 'set session transaction isolation level repeatable read';
    let driver: SqlDriver;
    let writer: SqlDriver;

    /**
     * The level of the open transaction. MySQL's `@@transaction_isolation` keeps
     * naming the session's level inside a transaction that was asked for
     * another, so the server's own record of the transaction is read.
     */
    const levelOf = async (trx: Knex.Transaction): Promise<string> => {
      if (isPg) return (await trx.raw(`select current_setting('transaction_isolation') as v`)).rows[0].v;
      const [rows] = await trx.raw(
        'select isolation_level as v from performance_schema.events_transactions_current where thread_id = ps_current_thread_id()',
      );
      return rows[0].v;
    };

    beforeAll(async () => {
      writer = new SqlDriver(c.config());
      const config = c.config();
      const afterCreate = (connection: { query(sql: string, done: (error: unknown) => void): void }, done: (error: unknown, connection: unknown) => void) =>
        connection.query(configured, (error) => done(error, connection));
      // One connection, so that a level left behind by one transaction would be the next one's.
      driver = new SqlDriver({ ...config, pool: { ...config.pool, min: 1, max: 1, afterCreate } } as SqlDriverConfig);
      for (const table of TABLES) await writer.execute(`drop table if exists ${table}`);
      await writer.initObjects(SHAPES);
      await driver.initObjects(SHAPES);
    });
    beforeEach(async () => {
      for (const table of TABLES) {
        await writer.deleteMany(table, { where: {} });
        await writer.create(table, { id: 'r1', status: 'old' });
      }
    });
    afterAll(async () => {
      for (const table of TABLES) await writer.execute(`drop table if exists ${table}`).catch(() => {});
      await driver.disconnect();
      await writer.disconnect();
    });

    it.each(REPORTED[isPg ? 'pg' : 'mysql'])('%s runs at %s, and the next transaction on that connection at the configured level', async (asked, reported) => {
      expect(await at(driver, asked, levelOf)).toBe(reported);
      expect(await at(driver, undefined, levelOf)).toBe(isPg ? 'repeatable read' : 'REPEATABLE READ');
    });

    /** A save that has read, then locks its record, then reads the rules. `ruleCreated` runs before the lock. */
    const rulesSeen = (level: IsolationLevel | undefined) => at(driver, level, async (trx) => {
      await driver.find(RECORDS, { where: { id: 'r1' } }, { transaction: trx });
      await writer.create(RULES, { id: 'r2', status: 'new' });
      await driver.find(RECORDS, { where: { id: 'r1' } }, { transaction: trx, lockRows: true });
      return (await driver.find(RULES, { where: {} }, { transaction: trx })).map((r) => r.id).sort();
    });

    it('at read_committed a plain read after the row lock sees the rule created meanwhile', async () => {
      expect(await rulesSeen('read_committed')).toEqual(['r1', 'r2']);
    });

    it('at repeatable_read it does not, so the case above is about the level', async () => {
      expect(await rulesSeen('repeatable_read')).toEqual(['r1']);
    });

    it.each(['snapshot', 'read committed', 'READ_COMMITTED', ''])('%j is refused, and nothing is opened', async (level) => {
      const sent: string[] = [];
      const note = (q: { sql: string }) => { sent.push(q.sql); };
      knexOf(driver).on('query', note);
      try {
        await expect(driver.beginTransaction({ isolationLevel: level as IsolationLevel })).rejects.toMatchObject(REFUSED);
      } finally {
        knexOf(driver).removeListener('query', note);
      }
      expect(sent).toEqual([]);
      expect(openCount(driver)).toBe(0);
    });

    it('costs no statement when no level is asked for, and one on MySQL when one is', async () => {
      const count = async (level?: IsolationLevel) => {
        const sent: string[] = [];
        const note = (q: { sql: string }) => { sent.push(q.sql); };
        knexOf(driver).on('query', note);
        try {
          await at(driver, level, async () => undefined);
        } finally {
          knexOf(driver).removeListener('query', note);
        }
        return sent;
      };
      await count('read_committed');
      expect(await count()).toEqual(['BEGIN;', 'ROLLBACK']);
      expect(await count('read_committed')).toEqual(isPg
        ? ['BEGIN TRANSACTION ISOLATION LEVEL read committed;', 'ROLLBACK']
        : ['SET TRANSACTION ISOLATION LEVEL read committed;', 'BEGIN;', 'ROLLBACK']);
    });
  });
}

describe('sqlite: one behaviour, at least as strict as every level (#44872)', () => {
  let driver: SqlDriver;
  beforeEach(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as SqlDriverConfig);
    await driver.connect();
  });
  afterEach(() => driver.disconnect());

  it.each(['read_uncommitted', 'read_committed', 'repeatable_read', 'serializable', 'snapshot'] as const)('%s opens a transaction, without a warning', async (level) => {
    const warn = vi.spyOn(knexOf(driver).client.logger, 'warn');
    await at(driver, level, async () => { expect(openCount(driver)).toBe(1); });
    expect(openCount(driver)).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a name that is no level is refused, and nothing is opened', async () => {
    await expect(driver.beginTransaction({ isolationLevel: 'read committed' as IsolationLevel })).rejects.toMatchObject(REFUSED);
    expect(openCount(driver)).toBe(0);
  });
});

/** No server here: what knex is asked for on the two dialects that are read as external databases. */
describe('what knex is told on SQL Server and Oracle (#44872)', () => {
  const told = async (client: string, isolationLevel: IsolationLevel): Promise<unknown> => {
    const driver = new SqlDriver({ client, connection: {} } as SqlDriverConfig);
    const stop = new Error('not opened');
    const transaction = vi.spyOn(knexOf(driver), 'transaction').mockRejectedValue(stop);
    await expect(driver.beginTransaction({ isolationLevel })).rejects.toBe(stop);
    return transaction.mock.calls[0]?.[0];
  };

  it('SQL Server is asked for every level by its name', async () => {
    expect(await told('mssql', 'read_committed')).toEqual({ isolationLevel: 'read committed' });
    expect(await told('mssql', 'snapshot')).toEqual({ isolationLevel: 'snapshot' });
  });

  it('Oracle runs at read committed, which knex cannot change, so a stricter level is refused', async () => {
    const oracle = () => new SqlDriver({ client: 'oracledb', connection: {} } as SqlDriverConfig);
    expect(await told('oracledb', 'read_committed')).toBeUndefined();
    await expect(oracle().beginTransaction({ isolationLevel: 'repeatable_read' })).rejects.toMatchObject(REFUSED);
    await expect(oracle().beginTransaction({ isolationLevel: 'serializable' })).rejects.toMatchObject(REFUSED);
  });
});
