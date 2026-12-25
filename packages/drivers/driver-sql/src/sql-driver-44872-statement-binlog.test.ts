// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] A MySQL session with `binlog_format=STATEMENT` refuses every row
 * write below repeatable read (error 1665). A transaction asked for at such a
 * level is refused there before anything is written, with the setting named.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import type { IsolationLevel } from '@objectstack/spec/shared';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { MYSQL_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os44872_binlog';
const SHAPES = [{ name: T, fields: { status: { type: 'string' } } }];

declareDialectCell(MYSQL_CELL, 'the statement binary log (#44872)', (c: DialectCell) => {
  let admin: SqlDriver;
  let driver: SqlDriver | undefined;

  /** A driver on one connection, whose session first runs `setup`. */
  const withSession = async (...setup: string[]) => {
    const config = c.config();
    const afterCreate = (connection: { query(sql: string, done: (error: unknown) => void): void }, done: (error: unknown, connection: unknown) => void) => {
      const next = (error?: unknown): void => {
        const sql = setup.shift();
        if (error || sql === undefined) done(error ?? null, connection);
        else connection.query(sql, next);
      };
      next();
    };
    driver = new SqlDriver({ ...config, pool: { ...config.pool, min: 1, max: 1, afterCreate } } as SqlDriverConfig);
    await driver.initObjects(SHAPES);
    return driver;
  };
  const save = async (on: SqlDriver, id: string, isolationLevel?: IsolationLevel) => {
    const trx: Knex.Transaction = await on.beginTransaction(isolationLevel && { isolationLevel });
    try {
      await on.create(T, { id, status: 'new' }, { transaction: trx });
      await on.commit(trx);
    } catch (error) {
      await on.rollback(trx);
      throw error;
    }
  };

  beforeAll(async () => {
    admin = new SqlDriver(c.config());
    await admin.execute(`drop table if exists ${T}`);
    await admin.initObjects(SHAPES);
  });
  afterEach(async () => {
    await driver?.disconnect();
    driver = undefined;
  });
  afterAll(async () => {
    await admin.execute(`drop table if exists ${T}`).catch(() => {});
    await admin.disconnect();
  });

  it.each(['read_committed', 'read_uncommitted'] as const)('STATEMENT refuses %s before anything is written, and names the setting', async (level) => {
    const on = await withSession(`set session binlog_format = 'STATEMENT'`);
    for (const id of ['refused-1', 'refused-2']) {
      const refusal = await on.beginTransaction({ isolationLevel: level }).then(() => null, (error: unknown) => error);
      expect(refusal).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501, message: expect.stringContaining('binlog_format=STATEMENT') });
      expect(await admin.findOne(T, { where: { id } })).toBeNull();
    }
    // The one connection is back in the pool, and work that asks for no level goes on.
    await save(on, `default-${level}`);
    await save(on, `repeatable-${level}`, 'repeatable_read');
    expect(await admin.count(T, { where: { id: { $in: [`default-${level}`, `repeatable-${level}`] } } })).toBe(2);
  });

  it.each([
    ['ROW', [`set session binlog_format = 'ROW'`]],
    ['MIXED', [`set session binlog_format = 'MIXED'`]],
    ['STATEMENT in a session that is not logged', [`set session binlog_format = 'STATEMENT'`, 'set session sql_log_bin = 0']],
  ])('%s takes the write', async (name, setup) => {
    const on = await withSession(...setup);
    await save(on, name, 'read_committed');
    expect(await admin.findOne(T, { where: { id: name } })).toMatchObject({ status: 'new' });
  });

  it('a connection is asked once', async () => {
    const on = await withSession();
    const asked: string[] = [];
    (on as unknown as { knex: Knex }).knex.on('query', (q: { sql: string }) => { if (/^show session variables/.test(q.sql)) asked.push(q.sql); });
    for (const id of ['once-1', 'once-2', 'once-3']) await save(on, id, 'read_committed');
    expect(asked).toHaveLength(1);
  });
});
