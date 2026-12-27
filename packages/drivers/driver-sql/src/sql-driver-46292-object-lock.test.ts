// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] `objectLockFor`: a record write holds an object's lock shared and
 * a write of a sharing rule holds it alone.
 *
 * Drivers of their own stand in for servers of their own. "Waits" is asserted by
 * a request that has not settled after `SETTLE_MS`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runWithLockWaitLimit } from '@objectstack/core';
import type { DriverObjectLockMode } from '@objectstack/spec/contracts';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { OBJECT_LOCK_SPACE, objectLockNumber } from './sql-driver-object-lock.js';
import { DIALECT_CELLS, PG_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os46292_lock';
const SETTLE_MS = 400;
/** Longer than any wait here, so that a wait never ends by itself. */
const LONG_MS = 20_000;
const HELD = { lock: 'held', isolationLevel: 'read_committed' };
const NOT_HAD = { lock: 'not-had' };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('[ADR-0172] the number of an object lock', () => {
  // Servers of two releases must take the same lock: these values may never change.
  it('is fixed for a name', () => {
    expect(OBJECT_LOCK_SPACE).toBe(1329744460);
    expect(['crm_account', 'crm_lead', '业务单元'].map(objectLockNumber)).toEqual([335525937, 1070920779, 2050449410]);
  });
});

describe('[ADR-0172] which databases promise an order', () => {
  it.each(['mysql2', 'mssql', 'oracledb', 'cockroachdb'])('%s promises none', (client) => {
    expect(new SqlDriver({ client, connection: {} } as any).objectLockFor(T)).toBeUndefined();
  });

  it('a driver that cannot skip a held row promises none', () => {
    class Remote extends SqlDriver {
      override get supports() { return { ...super.supports, skipLockedRows: false } as unknown as SqlDriver['supports']; }
    }
    expect(new Remote({ client: 'pg', connection: {} } as any).objectLockFor(T)).toBeUndefined();
  });
});

describe('[ADR-0172] SQLite takes nothing', () => {
  it('answers so inside a transaction, without a statement, and refuses outside one', async () => {
    const driver = new SqlDriver(DIALECT_CELLS.find((c) => c.id === 'sqlite')!.config());
    const lock = driver.objectLockFor(T)!;
    await expect(lock({ mode: 'shared', transaction: undefined, waitMs: 0 })).rejects.toMatchObject({ code: 'PRECONDITION_REQUIRED', status: 428 });
    const transaction = await driver.beginTransaction();
    const sent: string[] = [];
    (driver as any).knex.on('query', (q: { sql: string }) => sent.push(q.sql));
    expect(await lock({ mode: 'exclusive', transaction, waitMs: 10 })).toEqual({ lock: 'not-needed' });
    expect(sent).toEqual([]);
    await driver.rollback(transaction);
    await driver.disconnect();
  });
});

declareDialectCell(PG_CELL, 'the lock of an object (#46292)', (cell) => {
  const drivers: SqlDriver[] = [];
  const open: Array<[SqlDriver, Knex.Transaction]> = [];
  const begin = async (n: number): Promise<Knex.Transaction> => {
    const trx = await drivers[n]!.beginTransaction();
    open.push([drivers[n]!, trx]);
    return trx;
  };
  const end = (trx: Knex.Transaction) => open.find(([, each]) => each === trx)![0].commit(trx);
  const take = (n: number, transaction: unknown, mode: DriverObjectLockMode, waitMs = 0, object = T) =>
    drivers[n]!.objectLockFor(object)!({ mode, transaction, waitMs });
  /** A request that waits, and whether it has ended. */
  const watch = <R>(asked: Promise<R>) => {
    const watched = { asked, ended: false };
    asked.catch(() => {}).finally(() => { watched.ended = true; });
    return watched;
  };

  beforeAll(async () => {
    for (let i = 0; i < 4; i++) drivers.push(new SqlDriver(cell.config()));
    await drivers[0]!.execute(`drop table if exists ${T}`);
    for (const each of drivers) await each.initObjects([{ name: T, fields: { status: { type: 'string' } } }]);
  });
  /** All at once: a request still waiting is freed by the rollback of its holder. */
  afterEach(async () => {
    await Promise.allSettled(open.splice(0).map(([driver, trx]) => (trx.isCompleted() ? undefined : driver.rollback(trx))));
  });
  afterAll(async () => {
    await drivers[0]!.execute(`drop table if exists ${T}`).catch(() => {});
    for (const each of drivers) await each.disconnect();
  });

  it('refuses outside a transaction', async () => {
    await expect(take(0, undefined, 'shared')).rejects.toMatchObject({ code: 'PRECONDITION_REQUIRED', status: 428 });
  });

  it('shared beside shared; alone against both; another object is another lock', async () => {
    const [a, b, c] = [await begin(0), await begin(1), await begin(2)];
    expect(await take(0, a, 'shared')).toEqual(HELD);
    expect(await take(1, b, 'shared')).toEqual(HELD);
    expect(await take(2, c, 'exclusive')).toEqual(NOT_HAD);
    expect(await take(2, c, 'exclusive', 0, `${T}_other`)).toEqual(HELD);
    await end(a);
    expect(await take(2, c, 'exclusive')).toEqual(NOT_HAD);
    await end(b);
    expect(await take(2, c, 'exclusive')).toEqual(HELD);
    const [d, e] = [await begin(0), await begin(1)];
    expect(await take(0, d, 'shared')).toEqual(NOT_HAD);
    expect(await take(1, e, 'exclusive')).toEqual(NOT_HAD);
  });

  it('sends one statement when it is free, and no setting', async () => {
    const trx = await begin(0);
    const sent: string[] = [];
    const count = ({ sql }: { sql: string }) => { sent.push(sql); };
    (drivers[0] as any).knex.on('query', count);
    try { await take(0, trx, 'shared', LONG_MS); } finally { (drivers[0] as any).knex.off('query', count); }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^select pg_try_advisory_xact_lock_shared/);
  });

  it('waits for the holder, and what is read after it is what the holder stored', async () => {
    await drivers[0]!.deleteMany(T, { where: {} });
    await drivers[0]!.create(T, { id: 'r', status: 'old' });
    const [rule, save] = [await begin(0), await begin(1)];
    await take(0, rule, 'exclusive');
    await drivers[0]!.update(T, 'r', { status: 'new' }, { transaction: rule });
    expect(await drivers[1]!.findOne(T, { where: { id: 'r' } }, { transaction: save })).toMatchObject({ status: 'old' });
    const waits = watch(take(1, save, 'shared', LONG_MS));
    await pause(SETTLE_MS);
    expect(waits.ended).toBe(false);
    await end(rule);
    expect(await waits.asked).toEqual(HELD);
    expect(await drivers[1]!.findOne(T, { where: { id: 'r' } }, { transaction: save })).toMatchObject({ status: 'new' });
  });

  it('ends at its bound with an error that names what it waited for, and is had when it is sent again from the savepoint it was asked in', async () => {
    const [rule, save] = [await begin(0), await begin(1)];
    await take(0, rule, 'exclusive');
    const started = Date.now();
    await expect(save.transaction((nested) => take(1, nested, 'shared', 500))).rejects.toMatchObject({
      code: 'LOCK_CONFLICT', status: 409, message: expect.stringContaining(`the lock of "${T}"`),
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
    expect(Date.now() - started).toBeLessThan(5_000);
    await end(rule);
    expect(await take(1, save, 'shared', LONG_MS)).toEqual(HELD);
  });

  it('the limit leaves an advisory lock of another kind as it was', async () => {
    const [holder, waiter] = [await begin(0), await begin(1)];
    const other = 'select pg_advisory_xact_lock(46292::bigint)';
    await holder.raw(other);
    const waits = watch(runWithLockWaitLimit(Date.now() + 300, async () => { await waiter.raw(other); }));
    await pause(1_000);
    expect(waits.ended).toBe(false);
    await end(holder);
    await waits.asked;
  });

  it('a shorter limit in force ends the wait earlier: the caller\'s, and one on the time of a statement', async () => {
    const [rule, save, other] = [await begin(0), await begin(1), await begin(2)];
    await take(0, rule, 'exclusive');
    const started = Date.now();
    await expect(runWithLockWaitLimit(started + 300, () => take(1, save, 'shared', LONG_MS))).rejects.toMatchObject({ code: 'LOCK_CONFLICT' });
    await other.raw("set local statement_timeout = '300ms'");
    await expect(take(2, other, 'shared', LONG_MS)).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('a rule write is served in its turn under saves that keep coming, and a save that has the lock has it again', async () => {
    const [first, rule] = [await begin(0), await begin(1)];
    await take(0, first, 'shared');
    const waits = watch(take(1, rule, 'exclusive', LONG_MS));
    await pause(SETTLE_MS);
    const later = await begin(2);
    expect(await take(2, later, 'shared'), 'a save does not pass the rule write that waits').toEqual(NOT_HAD);
    const queued = watch(take(2, later, 'shared', LONG_MS));
    expect(await take(0, first, 'shared', LONG_MS)).toEqual(HELD);
    expect([waits.ended, queued.ended]).toEqual([false, false]);
    await end(first);
    expect(await waits.asked).toEqual(HELD);
    await pause(SETTLE_MS);
    expect(queued.ended).toBe(false);
    await end(rule);
    expect(await queued.asked).toEqual(HELD);
  });

  it('a rollback to a savepoint gives up a lock taken in it, also in one the driver opens at its first statement', async () => {
    const [save, rule] = [await begin(0), await begin(1)];
    await expect(save.transaction(async (nested) => { await take(0, nested, 'shared'); throw new Error('undone'); })).rejects.toThrow('undone');
    expect(await take(1, rule, 'exclusive')).toEqual(HELD);
    await end(rule);
    const next = await begin(1);
    await save.transaction((nested) => take(0, nested, 'shared'));
    expect(await take(1, next, 'exclusive'), 'a released savepoint keeps it').toEqual(NOT_HAD);
  });

  it.each([['repeatable read', 'repeatable_read'], ['serializable', 'serializable']])('answers the level of the transaction: %s', async (level, answer) => {
    const trx = await begin(0);
    await trx.raw(`set transaction isolation level ${level}`);
    expect(await take(0, trx, 'shared', LONG_MS)).toEqual({ lock: 'held', isolationLevel: answer });
  });
});
