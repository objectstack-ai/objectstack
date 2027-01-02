// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42843] The loser of a deadlock, of a lock wait, or of a row another
 * transaction changed first is answered `LOCK_CONFLICT` / 409 and told that
 * it can send the operation again. It was a 500 `DATABASE_ERROR`.
 *
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { defaultIsTransientError } from '@objectstack/core';
import { mapDataError } from '@objectstack/types';
import { SqlDriver } from './sql-driver.js';
import { lockConflictRefusal } from './sql-driver-lock-conflict.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os42843_rows';
const N = 'os42843_numbered';

function expectConflict(error: any): void {
  expect({ code: error?.code, status: error?.status }).toEqual({ code: 'LOCK_CONFLICT', status: 409 });
  const answer = mapDataError(error, T);
  expect(answer).toMatchObject({ status: 409, body: { code: 'LOCK_CONFLICT' } });
  const text = JSON.stringify(answer.body) + JSON.stringify(error);
  expect(text).toContain('can be sent again');
  expect(text).not.toMatch(/insert into|update |select |deadlock|serializ/i);
  expect(error.cause).toBeDefined();
}

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'a lost lock is a conflict (#42843)', (c: DialectCell) => {
    describe(`a statement ${c.label} gave up for another transaction (#42843)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const isPg = c.id === 'pg';
      let driver: SqlDriver;

      const inTrx = (trx: Knex.Transaction) => ({ transaction: trx }) as never;
      const titles = async () => Object.fromEntries((await driver.find(T, {} as never)).map((r) => [r.id, r.title]));

      /**
       * Two transactions each change one row, then run `last` on the other's.
       * Answers the loser's error and what the winner's statement answered,
       * with the loser rolled back and the winner committed.
       */
      const cross = async (last: (id: string, options: never, by: string) => Promise<unknown>) => {
        const one = await driver.beginTransaction();
        const two = await driver.beginTransaction();
        await driver.update(T, 'a', { title: 'one' }, inTrx(one));
        await driver.update(T, 'b', { title: 'two' }, inTrx(two));
        const settle = async (trx: Knex.Transaction, id: string, by: string) => {
          try {
            await last(id, inTrx(trx), by);
          } catch (error) {
            await driver.rollback(trx);
            return error;
          }
          await driver.commit(trx);
          return null;
        };
        const settled = await Promise.all([settle(one, 'b', 'one'), settle(two, 'a', 'two')]);
        const lost = settled.filter((e) => e !== null);
        expect(lost).toHaveLength(1);
        return { error: lost[0] as any, loser: settled[0] === null ? 'two' : 'one' };
      };

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        await driver.execute(`drop table if exists ${T}`);
        await driver.execute(`drop table if exists ${N}`);
        await driver.initObjects([
          { name: T, fields: { title: { type: 'text' } } },
          { name: N, fields: { title: { type: 'text' }, code: { type: 'autonumber', format: 'N-{0000}' }, serial: { type: 'autonumber', format: 'S-{0000}' } } },
        ] as never);
        await driver.create(N, { title: 'first' });
      });

      beforeEach(async () => {
        await driver.deleteMany(T, { where: {} } as never);
        await driver.bulkCreate(T, [{ id: 'a', title: 'kept' }, { id: 'b', title: 'kept' }]);
      });

      afterAll(async () => {
        await driver.execute(`drop table if exists ${T}`).catch(() => {});
        await driver.execute(`drop table if exists ${N}`).catch(() => {});
        await driver.disconnect();
      });

      const doors: Record<string, (id: string, options: never, by: string) => Promise<unknown>> = {
        update: (id, options, by) => driver.update(T, id, { title: by }, options),
        updateMany: (id, options, by) => driver.updateMany(T, { where: { id } } as never, { title: by }, options),
        bulkUpdate: (id, options, by) => driver.bulkUpdate(T, [{ id, data: { title: by } }] as never, options),
        upsert: (id, options, by) => driver.upsert(T, { id, title: by }, ['id'], options),
        delete: (id, options) => driver.delete(T, id, options),
        deleteMany: (id, options) => driver.deleteMany(T, { where: { id } } as never, options),
        bulkDelete: (id, options) => driver.bulkDelete(T, [id], options),
        'a locking read': (id, options) => driver.find(T, { where: { id } } as never, { ...(options as object), lockRows: true } as never),
      };
      it.each(Object.keys(doors))('the loser of a deadlock in %s', async (door) => {
        const { error } = await cross(doors[door]);
        expectConflict(error);
      });

      it('the loser stored nothing, and the same work sent again lands', async () => {
        const { error, loser } = await cross(doors.update);
        expectConflict(error);
        const winner = loser === 'one' ? 'two' : 'one';
        expect(await titles()).toEqual({ a: winner, b: winner });
        const again = await driver.beginTransaction();
        await driver.update(T, 'a', { title: loser }, inTrx(again));
        await driver.update(T, 'b', { title: loser }, inTrx(again));
        await driver.commit(again);
        expect(await titles()).toEqual({ a: loser, b: loser });
      });

      it('a write that waited too long for a lock, which an import still retries', async () => {
        const holder = await driver.beginTransaction();
        const waiter = await driver.beginTransaction();
        try {
          await driver.update(T, 'a', { title: 'held' }, inTrx(holder));
          await waiter.raw(isPg ? `set local lock_timeout = '200ms'` : 'set session innodb_lock_wait_timeout = 1');
          const error = await driver.update(T, 'a', { title: 'late' }, inTrx(waiter)).then(() => null, (e: unknown) => e);
          expectConflict(error);
          expect(defaultIsTransientError(error)).toBe(true);
        } finally {
          if (!isPg) await waiter.raw('set session innodb_lock_wait_timeout = default');
          await driver.rollback(waiter);
          await driver.rollback(holder);
        }
      });

      // [#48587, #48450] One holds a record and wants a number, the other took a
      // number and wants the record. It was a deadlock while the counter stayed
      // locked to the commit; the number is free at once now, so both are stored.
      it('an autonumber is no part of a deadlock: both transactions are stored', async () => {
        const one = await driver.beginTransaction();
        const two = await driver.beginTransaction();
        await driver.update(T, 'a', { title: 'one' }, inTrx(one));
        await driver.create(N, { title: 'two' }, inTrx(two));
        const settle = async (trx: Knex.Transaction, run: () => Promise<unknown>) => {
          const error = await run().then(() => null, (e: unknown) => e);
          await (error ? driver.rollback(trx) : driver.commit(trx));
          return error;
        };
        const settled = await Promise.all([
          settle(one, () => driver.create(N, { title: 'one' }, inTrx(one))),
          settle(two, () => driver.update(T, 'a', { title: 'two' }, inTrx(two))),
        ]);
        expect(settled).toEqual([null, null]);
      });

      it.runIf(isPg)('a row another transaction changed first, under REPEATABLE READ', async () => {
        const trx = await driver.beginTransaction();
        await trx.raw('set transaction isolation level repeatable read');
        await driver.find(T, {} as never, inTrx(trx));
        await driver.update(T, 'a', { title: 'first' });
        const error = await driver.update(T, 'a', { title: 'second' }, inTrx(trx)).then(() => null, (e: unknown) => e);
        await driver.rollback(trx);
        expectConflict(error);
      });

      it.runIf(isPg)('a SERIALIZABLE transaction that loses at its COMMIT', async () => {
        const begin = async () => {
          const trx = await driver.beginTransaction();
          await trx.raw('set transaction isolation level serializable');
          await driver.find(T, {} as never, inTrx(trx));
          return trx;
        };
        const one = await begin();
        const two = await begin();
        await driver.update(T, 'a', { title: 'one' }, inTrx(one));
        await driver.update(T, 'b', { title: 'two' }, inTrx(two));
        await driver.commit(one);
        const error = await driver.commit(two).then(() => null, (e: unknown) => e);
        expectConflict(error);
        expect(await titles()).toEqual({ a: 'one', b: 'kept' });
      });
    });
  });
}

describe('which errors are a lost lock (#42843)', () => {
  it('reads the code, never the words', () => {
    const named = (code: unknown) => Object.assign(new Error('deadlock detected'), { code });
    for (const code of ['23505', '57014', '25P02', 'ER_DUP_ENTRY', 'SQLITE_BUSY', 1213, undefined]) {
      expect(lockConflictRefusal(named(code)), String(code)).toBeUndefined();
    }
    expect(lockConflictRefusal(undefined)).toBeUndefined();
    expect(lockConflictRefusal(named('40P01'))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
  });
});
