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

  interface Session { query(...args: unknown[]): unknown }

  /** A driver on one connection, whose session first runs `setup`. */
  const withSession = async (...setup: Array<string | ((connection: Session) => void)>) => {
    const config = c.config();
    const afterCreate = (connection: Session, done: (error: unknown, connection: unknown) => void) => {
      const next = (error?: unknown): void => {
        const step = setup.shift();
        if (error || step === undefined) done(error ?? null, connection);
        else if (typeof step === 'string') connection.query(step, next);
        else { step(connection); next(); }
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

  /** Puts what another server answers on this MySQL session: rows for a statement, or a refusal. */
  const answering = (answers: Array<[RegExp, Array<Record<string, string>> | null]>, asked: string[] = []) => (connection: Session) => {
    const query = connection.query.bind(connection) as (...args: unknown[]) => unknown;
    connection.query = (...args: unknown[]) => {
      const sql = (args[0] as { sql?: string }).sql ?? '';
      const answer = answers.find(([statement]) => statement.test(sql));
      if (!answer) return query(...args);
      asked.push(sql);
      const done = args[args.length - 1] as (error: unknown, rows?: unknown, ...rest: unknown[]) => void;
      return query({ sql: 'select 1' }, (error: unknown, _rows: unknown, ...rest: unknown[]) =>
        (answer[1] ? done(error, answer[1], ...rest) : done(new Error('refused'))));
    };
  };
  const VARIABLES = /^show session variables/;
  const variables = (values: Record<string, string>) => Object.entries(values).map(([Variable_name, Value]) => ({ Variable_name, Value }));
  /** The session itself is not logged, so it takes the write whenever the driver lets it through. */
  const UNLOGGED = [`set session binlog_format = 'STATEMENT'`, 'set session sql_log_bin = 0'];

  it('a server that answers STATEMENT and has no `log_bin` (TiDB) takes the write', async () => {
    const asked: string[] = [];
    const on = await withSession(...UNLOGGED, answering([[VARIABLES, variables({ binlog_format: 'STATEMENT' })]], asked));
    await save(on, 'no-log-bin', 'read_committed');
    expect(asked).toHaveLength(1);
    expect(await admin.findOne(T, { where: { id: 'no-log-bin' } })).toMatchObject({ status: 'new' });
  });

  // `binlog-do-db` / `binlog-ignore-db` are set when a server starts, so the answers are put here.
  // Measured on a server started with `--binlog-ignore-db`: the database it names takes the
  // write, every other one answers 1665.
  const logged: [RegExp, Array<Record<string, string>>] = [VARIABLES, variables({ binlog_format: 'STATEMENT', log_bin: 'ON', sql_log_bin: 'ON' })];
  const DATABASE: [RegExp, Array<Record<string, string>>] = [/^select database\(\)/, [{ db: 'app' }]];
  const MASTER = /^show master status/;
  const BINARY = /^show binary log status/;
  it.each<[string, Parameters<typeof answering>[0], boolean]>([
    ['ignores this database', [[MASTER, [{ Binlog_Do_DB: '', Binlog_Ignore_DB: 'other,app' }]]], true],
    ['logs only other databases', [[MASTER, [{ Binlog_Do_DB: 'other', Binlog_Ignore_DB: '' }]]], true],
    ['ignores it, asked in the spelling of 8.4', [[MASTER, null], [BINARY, [{ Binlog_Do_DB: '', Binlog_Ignore_DB: 'app' }]]], true],
    ['logs this database', [[MASTER, [{ Binlog_Do_DB: 'app', Binlog_Ignore_DB: 'app' }]]], false],
    ['has no filter', [[MASTER, [{ Binlog_Do_DB: '', Binlog_Ignore_DB: '' }]]], false],
    ['does not say, for want of the privilege', [[MASTER, null], [BINARY, null]], false],
  ])('a STATEMENT log that %s', async (name, status, takes) => {
    const on = await withSession(...UNLOGGED, answering([logged, DATABASE, ...status]));
    const answer = await save(on, name, 'read_committed').then(() => 'stored', (error: { code?: string }) => error.code);
    expect(answer).toBe(takes ? 'stored' : 'NOT_IMPLEMENTED');
    expect(await admin.count(T, { where: { id: name } })).toBe(takes ? 1 : 0);
  });

  it('a connection is asked once', async () => {
    const on = await withSession();
    const asked: string[] = [];
    (on as unknown as { knex: Knex }).knex.on('query', (q: { sql: string }) => { if (/^show session variables/.test(q.sql)) asked.push(q.sql); });
    for (const id of ['once-1', 'once-2', 'once-3']) await save(on, id, 'read_committed');
    expect(asked).toHaveLength(1);
  });
});
