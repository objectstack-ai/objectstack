// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42988] A transaction the database undid at one of its statements stays
 * undone, also when the caller catches that error and carries on.
 *
 * MySQL used to commit each later statement by itself, so the rows before the
 * error were lost, the rows after it were stored, and `commit` resolved.
 * PostgreSQL stored nothing, but answered a fault where the cause was another
 * transaction.
 *
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os42988_rows';
const CONFLICT = { code: 'LOCK_CONFLICT', status: 409 };

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'a transaction the database undid stays undone (#42988)', (c: DialectCell) => {
    describe(`a transaction ${c.label} undid stays undone (#42988)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const isPg = c.id === 'pg';
      let driver: SqlDriver;

      const inTrx = (trx: Knex.Transaction) => ({ transaction: trx }) as never;
      const caught = (work: Promise<unknown>) => work.then(() => null, (e: unknown) => e as any);
      const titles = async () => Object.fromEntries((await driver.find(T, {} as never)).map((r) => [r.id, r.title]));

      /**
       * A transaction that wrote row `mine` and changed row `a`, then lost a
       * deadlock over row `b`. The winner has committed. `alongside` runs in the
       * same tick as the statement that loses.
       *
       * It loses on both: PostgreSQL stops the one that has waited longest,
       * InnoDB the one that wrote fewer rows.
       */
      const loseDeadlock = async (
        alongside: (trx: Knex.Transaction) => Promise<unknown> = async () => {},
        run: (trx: Knex.Transaction, work: (t: Knex.Transaction) => Promise<unknown>) => Promise<unknown> = (trx, work) => work(trx),
      ) => {
        const trx = await driver.beginTransaction();
        const other = await driver.beginTransaction();
        await driver.create(T, { id: 'mine', title: 'before' }, inTrx(trx));
        await driver.update(T, 'a', { title: 'mine' }, inTrx(trx));
        for (const id of ['w1', 'w2', 'w3', 'w4']) await driver.create(T, { id, title: 'winner' }, inTrx(other));
        await driver.update(T, 'b', { title: 'other' }, inTrx(other));
        const mine = caught(run(trx, (t) => driver.update(T, 'b', { title: 'mine' }, inTrx(t))));
        const beside = caught(alongside(trx));
        await new Promise((resolve) => setTimeout(resolve, 200));
        await driver.update(T, 'a', { title: 'other' }, inTrx(other));
        await driver.commit(other);
        return { trx, lost: await mine, beside: await beside };
      };

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        await driver.execute(`drop table if exists ${T}`);
        await driver.initObjects([{ name: T, fields: { title: { type: 'text' }, code: { type: 'text', maxLength: 40, unique: true } } }] as never);
      });

      beforeEach(async () => {
        await driver.deleteMany(T, { where: {} } as never);
        await driver.bulkCreate(T, [{ id: 'a', title: 'kept', code: 'A' }, { id: 'b', title: 'kept' }]);
      });

      afterAll(async () => {
        await driver.execute(`drop table if exists ${T}`).catch(() => {});
        await driver.disconnect();
      });

      it('a caught deadlock: later statements are refused, commit raises, nothing is stored', async () => {
        const { trx, lost } = await loseDeadlock();
        expect(lost).toMatchObject(CONFLICT);

        const later = {
          create: await caught(driver.create(T, { id: 'after', title: 'after' }, inTrx(trx))),
          update: await caught(driver.update(T, 'a', { title: 'after' }, inTrx(trx))),
          bulkCreate: await caught(driver.bulkCreate(T, [{ id: 'after2', title: 'after' }], inTrx(trx))),
          find: await caught(driver.find(T, {} as never, inTrx(trx))),
        };
        for (const [door, error] of Object.entries(later)) {
          expect(error, door).toMatchObject(CONFLICT);
          expect(error.message, door).toContain('this step was not carried out');
        }

        const committed = await caught(driver.commit(trx));
        expect(committed).toMatchObject(CONFLICT);
        expect(committed.message).toContain('nothing of it was stored');
        const rows = await titles();
        expect(rows).toMatchObject({ a: 'other', b: 'other' });
        expect(Object.keys(rows).filter((id) => /mine|after/.test(id))).toEqual([]);
      });

      it('a caught deadlock and no later statement: commit still raises', async () => {
        const { trx } = await loseDeadlock();
        expect(await caught(driver.commit(trx))).toMatchObject(CONFLICT);
        expect(await titles()).not.toHaveProperty('mine');
      });

      it('a statement sent together with the one that lost is not stored either', async () => {
        const { trx, beside } = await loseDeadlock((t) => driver.create(T, { id: 'beside', title: 'beside' }, inTrx(t)));
        expect(beside).toMatchObject(CONFLICT);
        await driver.rollback(trx);
        expect(await titles()).not.toHaveProperty('beside');
      });

      it.runIf(!isPg)('a deadlock inside a nested transaction costs the outer one too', async () => {
        const { trx, lost } = await loseDeadlock(undefined, (outer, work) => outer.transaction(work));
        expect(lost).toMatchObject(CONFLICT);
        expect(await caught(driver.create(T, { id: 'after', title: 'after' }, inTrx(trx)))).toMatchObject(CONFLICT);
        expect(await caught(driver.commit(trx))).toMatchObject(CONFLICT);
        expect(await titles()).not.toHaveProperty('after');
      });

      it('the connection serves the next transaction as before', async () => {
        const { trx } = await loseDeadlock();
        await caught(driver.commit(trx));
        const next = await Promise.all(Array.from({ length: 6 }, () => driver.beginTransaction()));
        await Promise.all(next.map((t, i) => driver.create(T, { id: `next${i}`, title: 'next' }, inTrx(t))));
        await Promise.all(next.map((t) => driver.commit(t)));
        expect(Object.values(await titles()).filter((title) => title === 'next')).toHaveLength(6);
      });

      it('an error of one statement alone keeps what it did before', async () => {
        const trx = await driver.beginTransaction();
        await driver.create(T, { id: 'mine', title: 'before' }, inTrx(trx));
        expect(await caught(driver.create(T, { id: 'dup', title: 'dup', code: 'A' }, inTrx(trx)))).not.toBeNull();
        if (isPg) {
          const after = await caught(driver.create(T, { id: 'after', title: 'after' }, inTrx(trx)));
          expect(after.code).not.toBe('LOCK_CONFLICT');
          expect(await caught(driver.commit(trx))).toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
          expect(await titles()).toEqual({ a: 'kept', b: 'kept' });
        } else {
          await driver.create(T, { id: 'after', title: 'after' }, inTrx(trx));
          await driver.commit(trx);
          expect(await titles()).toEqual({ a: 'kept', b: 'kept', mine: 'before', after: 'after' });
        }
      });

      it('a lock wait timeout costs what the server says it costs', async () => {
        const holder = await driver.beginTransaction();
        const waiter = await driver.beginTransaction();
        await driver.update(T, 'a', { title: 'held' }, inTrx(holder));
        await waiter.raw(isPg ? `set local lock_timeout = '200ms'` : 'set session innodb_lock_wait_timeout = 1');
        const wholeUnit = isPg || Number((await waiter.raw('select @@innodb_rollback_on_timeout as v'))[0][0].v) === 1;
        await driver.create(T, { id: 'mine', title: 'before' }, inTrx(waiter));
        expect(await caught(driver.update(T, 'a', { title: 'late' }, inTrx(waiter)))).toMatchObject(CONFLICT);
        const after = await caught(driver.create(T, { id: 'after', title: 'after' }, inTrx(waiter)));
        const committed = await caught(driver.commit(waiter));
        await driver.rollback(holder);
        if (wholeUnit) {
          expect(after).toMatchObject(CONFLICT);
          expect(committed).toMatchObject(CONFLICT);
          expect(await titles()).toEqual({ a: 'kept', b: 'kept' });
        } else {
          expect([after, committed]).toEqual([null, null]);
          expect(await titles()).toEqual({ a: 'kept', b: 'kept', mine: 'before', after: 'after' });
        }
      });

      it.runIf(isPg)('a lost lock a savepoint recovered from costs only the savepoint', async () => {
        const trx = await driver.beginTransaction();
        const holder = await driver.beginTransaction();
        await driver.create(T, { id: 'mine', title: 'before' }, inTrx(trx));
        await driver.update(T, 'a', { title: 'held' }, inTrx(holder));
        await trx.raw(`set local lock_timeout = '200ms'`);
        expect(await caught(trx.transaction(async (inner) => driver.update(T, 'a', { title: 'late' }, inTrx(inner))))).toMatchObject(CONFLICT);
        await driver.rollback(holder);
        await driver.create(T, { id: 'after', title: 'after' }, inTrx(trx));
        await driver.commit(trx);
        expect(await titles()).toEqual({ a: 'kept', b: 'kept', mine: 'before', after: 'after' });
      });

      it.runIf(!isPg)('DDL has already committed the rows before it, so a later error does not claim they are gone', async () => {
        const trx = await driver.beginTransaction();
        await driver.create(T, { id: 'mine', title: 'before' }, inTrx(trx));
        await trx.raw(`create table ${T}_ddl (id int)`);
        await trx.raw(`drop table ${T}_ddl`);
        expect(await caught(driver.create(T, { id: 'dup', title: 'dup', code: 'A' }, inTrx(trx)))).not.toBeNull();
        await driver.commit(trx);
        expect(await titles()).toEqual({ a: 'kept', b: 'kept', mine: 'before' });
      });
    });
  });
}
