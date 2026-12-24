// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44798] Inside a scope with a limit, a statement stops waiting for a lock
 * before the limit, is answered `LOCK_CONFLICT` / 409, and is not carried out
 * later. Outside one, nothing changes.
 *
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { runWithLockWaitLimit } from '@objectstack/core';
import { SqlDriver } from './sql-driver.js';
import { withLockWaitLimits } from './sql-driver-lock-wait-limit.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os44798_rows';
const LIMIT_MS = 2_000;

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'a lock wait ends before the limit of its caller (#44798)', (c: DialectCell) => {
    describe(`a statement ${c.label} would have waited with (#44798)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const isPg = c.id === 'pg';
      let holder: SqlDriver;
      /** One connection, so that what a statement leaves on it is what the next one meets. */
      let driver: SqlDriver;

      const onOneConnection = () => new SqlDriver({ ...(c.config() as object), pool: { min: 0, max: 1 } } as never);
      const inTrx = (trx: Knex.Transaction) => ({ transaction: trx }) as never;
      const titleOf = async (id: string) => (await holder.find(T, { where: { id } } as never))[0]?.title;
      const refusal = (run: Promise<unknown>) => run.then(() => null, (error: any) => ({ code: error.code, status: error.status }));
      const LOST = { code: 'LOCK_CONFLICT', status: 409 };

      /** Row `b` is locked while `run` is on its way, and `run` must end by the limit. */
      const whileHeld = async <R>(run: () => Promise<R>, limitMs = LIMIT_MS): Promise<{ value: R; took: number }> => {
        const held = await holder.beginTransaction();
        try {
          await holder.update(T, 'b', { title: 'held' }, inTrx(held));
          const start = Date.now();
          const value = await runWithLockWaitLimit(start + limitMs, run);
          return { value, took: Date.now() - start };
        } finally {
          await holder.commit(held);
        }
      };
      const setting = async () => {
        const answer: any = await driver.execute(
          isPg ? `select current_setting('lock_timeout') as v` : 'select @@session.innodb_lock_wait_timeout = @@global.innodb_lock_wait_timeout as v',
        );
        return String((answer.rows ?? answer[0] ?? answer)[0]?.v ?? answer[0]?.v);
      };
      const UNTOUCHED = isPg ? '0' : '1';

      beforeAll(async () => {
        holder = new SqlDriver(c.config());
        driver = onOneConnection();
        await holder.execute(`drop table if exists ${T}`);
        for (const one of [holder, driver]) await one.initObjects([{ name: T, fields: { title: { type: 'text' } } }] as never);
      });
      beforeEach(async () => {
        await holder.deleteMany(T, { where: {} } as never);
        await holder.bulkCreate(T, [{ id: 'a', title: 'kept' }, { id: 'b', title: 'kept' }]);
      });
      afterAll(async () => {
        await driver.disconnect();
        await holder.execute(`drop table if exists ${T}`).catch(() => {});
        await holder.disconnect();
      });

      it('gives up in time in a transaction, which can still be rolled back by the limit', async () => {
        const { value, took } = await whileHeld(async () => {
          const trx = await driver.beginTransaction();
          await driver.update(T, 'a', { title: 'mine' }, inTrx(trx));
          const lost = await refusal(driver.update(T, 'b', { title: 'mine' }, inTrx(trx)));
          await driver.rollback(trx);
          return lost;
        });
        expect(value).toEqual(LOST);
        expect(took).toBeLessThan(LIMIT_MS);
        expect([await titleOf('a'), await titleOf('b')]).toEqual(['kept', 'held']);
        await driver.update(T, 'a', { title: 'next' });
        expect(await setting()).toBe(UNTOUCHED);
      });

      it('gives up in time without a transaction, and is not carried out afterwards', async () => {
        const { value, took } = await whileHeld(() => refusal(driver.update(T, 'b', { title: 'mine' })));
        expect(value).toEqual(LOST);
        expect(took).toBeLessThan(LIMIT_MS);
        // The one connection answers again only when nothing is left running on it.
        await driver.update(T, 'a', { title: 'next' });
        expect([await titleOf('a'), await titleOf('b')]).toEqual(['next', 'held']);
        expect(await setting()).toBe(UNTOUCHED);
      });

      it('takes nothing from a statement that gets its lock in time', async () => {
        const start = Date.now();
        await runWithLockWaitLimit(start + LIMIT_MS, async () => {
          const trx = await driver.beginTransaction();
          await driver.update(T, 'a', { title: 'mine' }, inTrx(trx));
          await driver.update(T, 'b', { title: 'mine' }, inTrx(trx));
          await driver.commit(trx);
        });
        expect([await titleOf('a'), await titleOf('b')]).toEqual(['mine', 'mine']);
      });

      it.runIf(isPg)('still gives up in time after a savepoint was rolled back', async () => {
        const { value, took } = await whileHeld(async () => {
          const trx = await driver.beginTransaction();
          const lost = await refusal(trx.transaction((inner) => driver.update(T, 'b', { title: 'mine' }, inTrx(inner))));
          await driver.rollback(trx);
          const again = await driver.beginTransaction();
          await refusal(again.transaction(async (inner) => {
            await driver.update(T, 'a', { title: 'mine' }, inTrx(inner));
            throw new Error('undo');
          }));
          const lostAgain = await refusal(runWithLockWaitLimit(Date.now() + 400, () => driver.update(T, 'b', { title: 'mine' }, inTrx(again))));
          await driver.rollback(again);
          return [lost, lostAgain];
        }, 1_000);
        expect(value).toEqual([LOST, LOST]);
        expect(took).toBeLessThan(1_500);
      });

      it.runIf(isPg)('keeps a shorter lock_timeout that the administrator set', async () => {
        const { rows } = (await holder.execute('select current_user as who')) as unknown as { rows: Array<{ who: string }> };
        const role = `"${rows[0].who}"`;
        await holder.execute(`alter role ${role} set lock_timeout = '150ms'`);
        const own = onOneConnection();
        try {
          for (const _ of ['read from the server', 'remembered']) {
            const { value, took } = await whileHeld(() => refusal(own.update(T, 'b', { title: 'mine' })));
            expect(value).toEqual(LOST);
            expect(took).toBeLessThan(1_000);
          }
        } finally {
          await holder.execute(`alter role ${role} reset lock_timeout`);
          await own.disconnect();
        }
      });
    });
  });
}

describe('what goes to the server, statement by statement (#44798)', () => {
  /** A connection that answers in order, one statement at a time, as a server does. */
  const connect = async (dialect: 'postgres' | 'mysql') => {
    const sent: string[] = [];
    const connection = {
      query(...args: any[]): unknown {
        sent.push(typeof args[0] === 'string' ? args[0] : args[0].text);
        const done = args[args.length - 1];
        if (typeof done !== 'function') return 'a stream';
        setTimeout(() => done(null, { rows: [{ own: '0' }] }), 1);
        return undefined;
      },
    };
    await new Promise((ready) => withLockWaitLimits({ pool: {} }, dialect).pool.afterCreate(connection, ready));
    const run = (sql: string) => new Promise((resolve) => connection.query(sql, (_error: unknown, result: unknown) => resolve(result)));
    return { sent, connection, run };
  };

  it('sends a statement as it came where nobody set a limit', async () => {
    for (const dialect of ['postgres', 'mysql'] as const) {
      const { sent, run } = await connect(dialect);
      for (const sql of ['BEGIN;', 'update t set a = 1', 'COMMIT;', 'delete from t']) await run(sql);
      expect(sent).toEqual(['BEGIN;', 'update t set a = 1', 'COMMIT;', 'delete from t']);
    }
  });

  it('keeps the order of statements that come while a setting is on its way', async () => {
    const { sent, run } = await connect('postgres');
    await run('BEGIN;');
    await runWithLockWaitLimit(Date.now() + 60_000, () => Promise.all(['update one', 'update two', 'COMMIT;', 'update three', 'update four'].map(run)));
    const settings = sent.filter((sql) => sql.includes('lock_timeout'));
    expect(sent.filter((sql) => !settings.includes(sql))).toEqual(['BEGIN;', 'update one', 'update two', 'COMMIT;', 'update three', 'update four']);
    // One for the transaction; then one before and one after each statement outside it.
    expect(settings).toHaveLength(5);
    expect(sent.indexOf(settings[0])).toBe(1);
  });

  it('leaves alone what waits for no row, and a streamed read', async () => {
    const { sent, connection, run } = await connect('postgres');
    await runWithLockWaitLimit(Date.now() + 60_000, async () => {
      await run('select 1');
      await run('BEGIN;');
      await run('set transaction isolation level serializable');
      expect(connection.query('select * from t')).toBe('a stream');
    });
    expect(sent).toEqual(['select 1', 'BEGIN;', 'set transaction isolation level serializable', 'select * from t']);
  });

  it('leaves a transaction the lock_timeout it set itself, and the next one none', async () => {
    const { sent, run } = await connect('postgres');
    const own = ['BEGIN;', `select set_config('lock_timeout', '5000ms', true)`, 'update one', 'COMMIT;'];
    await runWithLockWaitLimit(Date.now() + 60_000, async () => {
      for (const sql of [...own, 'BEGIN;', 'update two']) await run(sql);
    });
    expect(sent.slice(0, 5)).toEqual([...own, 'BEGIN;']);
    expect(sent[5]).toContain('lock_timeout');
    expect(sent[6]).toBe('update two');
  });

  it('gives a MySQL session its own setting back before the next statement without a limit', async () => {
    const { sent, run } = await connect('mysql');
    await runWithLockWaitLimit(Date.now() + 10_000, async () => {
      await run('update one');
      await run('update two');
    });
    await run('update three');
    await run('update four');
    expect(sent).toEqual([
      'set session innodb_lock_wait_timeout = cast(least(@@global.innodb_lock_wait_timeout, 9) as signed)',
      'update one',
      'update two',
      'set session innodb_lock_wait_timeout = default',
      'update three',
      'update four',
    ]);
  });
});
