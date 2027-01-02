// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48445] `rowHoldFor` on MySQL: which row is locked for a record, when the
 * driver promises the hold, and what happens where the lock table or a row of it
 * is missing. Which hold waits for which is in `sql-driver-44795-row-hold.test.ts`,
 * with PostgreSQL's, and the save beside the delete, end to end, in
 * `packages/runtime/src/cascade-delete-multivalue-lookup-real-driver-against-save.integration.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriverQuery, DriverRowHold } from '@objectstack/spec/contracts';
import type { DriverOptions } from '@objectstack/spec/data';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { LOCK_TABLE_ROWS, OBJECT_LOCK_ROWS, OBJECT_LOCK_TABLE } from './sql-driver-object-lock-mysql.js';
import { LOCK_ROWS_AT_ONCE, recordLockRow } from './sql-driver-row-hold-mysql.js';
import { MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os48445_hold';
const SHAPE = { name: T, fields: { status: { type: 'string' } } } as any;
const SETTLE_MS = 400;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const knexOf = (driver: SqlDriver): Knex => (driver as any).knex;
const byId = (id: unknown) => ({ where: { id }, fields: ['id'] }) as DriverQuery;

describe('[#48445] the lock row of a record', () => {
  // Servers of two releases must lock the same row: these values may never change.
  it('is fixed for an object and an id, and is never one of an object', () => {
    expect([OBJECT_LOCK_ROWS, LOCK_TABLE_ROWS]).toEqual([4096, 266_240]);
    expect([['crm_account', 'a1'], ['crm_lead', 'a1'], ['crm_account', 7], ['业务单元', '七']].map(([object, id]) => recordLockRow(object as string, id))).toEqual([71480, 56581, 205223, 57260]);
    expect(recordLockRow('crm_account', 7)).toBe(recordLockRow('crm_account', '7'));
    for (let i = 0; i < 500; i++) {
      const row = recordLockRow('crm_account', `r${i}`);
      expect(row >= OBJECT_LOCK_ROWS && row < LOCK_TABLE_ROWS).toBe(true);
    }
  });
});

declareDialectCell(MYSQL_CELL, 'the hold on a record on MySQL (#48445)', (cell) => {
  let one: SqlDriver;
  let other: SqlDriver;
  const open: Array<[SqlDriver, Knex.Transaction]> = [];
  const begin = async (driver: SqlDriver, isolationLevel: any = 'read_committed'): Promise<Knex.Transaction> => {
    const trx = await driver.beginTransaction({ isolationLevel });
    open.push([driver, trx]);
    return trx;
  };
  const take = (driver: SqlDriver, hold: DriverRowHold, query: DriverQuery, transaction: unknown, more: DriverOptions = {}) =>
    driver.rowHoldFor(T, hold)!(query, { transaction, ...more });
  const watch = <R>(asked: Promise<R>) => {
    const watched = { asked, ended: false };
    asked.catch(() => {}).finally(() => { watched.ended = true; });
    return watched;
  };
  const sentBy = async (driver: SqlDriver, act: () => Promise<unknown>): Promise<string[]> => {
    const sent: string[] = [];
    const note = ({ sql }: { sql: string }) => { sent.push(sql); };
    knexOf(driver).on('query', note);
    try { await act(); } finally { knexOf(driver).off('query', note); }
    return sent;
  };
  const rowsNow = async () => Number((await knexOf(one).raw(`select count(*) as n from ${OBJECT_LOCK_TABLE}`))[0][0].n);
  const fresh = async <R>(use: (driver: SqlDriver, warn: ReturnType<typeof vi.fn>) => Promise<R>, config: object = {}): Promise<R> => {
    const driver = new SqlDriver({ ...cell.config(), ...config } as any);
    const warn = vi.fn();
    (driver as any).logger = { ...(driver as any).logger, warn };
    await driver.connect();
    try { return await use(driver, warn); } finally { vi.restoreAllMocks(); await driver.disconnect(); }
  };

  beforeAll(async () => {
    one = new SqlDriver(cell.config());
    other = new SqlDriver(cell.config());
    await Promise.all([one.connect(), other.connect()]);
    await one.execute(`drop table if exists ${T}`);
    await one.execute(`drop table if exists ${OBJECT_LOCK_TABLE}`);
    await one.initObjects([SHAPE]);
    await other.initObjects([SHAPE]);
  });
  beforeEach(async () => {
    await one.deleteMany(T, { where: {} });
    for (const id of ['r1', 'r2']) await one.create(T, { id, status: 'open' });
  });
  afterEach(async () => {
    await Promise.allSettled(open.splice(0).map(([driver, trx]) => (trx.isCompleted() ? undefined : driver.rollback(trx))));
  });
  afterAll(async () => {
    await one.execute(`drop table if exists ${T}`).catch(() => {});
    await Promise.all([one.disconnect(), other.disconnect()]);
  });

  it('costs a save two statements, and locks no row of the object', async () => {
    const trx = await begin(one);
    const sent = await sentBy(one, () => take(one, 'keep', byId({ $in: ['r1', 'r2'] }), trx));
    expect(sent).toEqual([expect.stringMatching(/^select number from _objectstack_object_lock .* for share nowait$/), expect.not.stringMatching(/for (share|update)|lock in/)]);
  });

  it('a save that waited for the delete does not find the record', async () => {
    const [removal, save] = [await begin(one), await begin(other)];
    expect(await take(one, 'remove', byId('r1'), removal)).toEqual([{ id: 'r1' }]);
    const waits = watch(take(other, 'keep', byId({ $in: ['r1', 'r2'] }), save));
    await pause(SETTLE_MS);
    expect(waits.ended).toBe(false);
    await one.delete(T, 'r1', { transaction: removal });
    await one.commit(removal);
    expect(await waits.asked).toEqual([{ id: 'r2' }]);
  });

  it.each([
    ['a condition', { where: { status: 'open', id: { $ne: 'r2' } } }, 'utf8mb4_bin'],
    // A key column that does not look at case, as a table made outside the platform can have.
    ['another spelling of the id', byId('R1'), 'utf8mb4_0900_ai_ci'],
  ])('a record found by %s is held by the id it is stored under', async (_what, query, collation) => {
    await one.execute(`alter table ${T} modify id varchar(255) character set utf8mb4 collate ${collation} not null`);
    const [removal, save] = [await begin(one), await begin(other)];
    expect(await take(one, 'remove', query, removal)).toMatchObject([{ id: 'r1' }]);
    const waits = watch(take(other, 'keep', byId('r1'), save));
    await pause(SETTLE_MS);
    expect(waits.ended).toBe(false);
    expect(await take(other, 'keep', byId('r2'), await begin(other)), 'the other record is free').toEqual([{ id: 'r2' }]);
    await one.rollback(removal);
    expect(await waits.asked).toEqual([{ id: 'r1' }]);
  });

  it('answers the fields that were asked for, the id only where it was', async () => {
    const trx = await begin(one);
    expect(await take(one, 'remove', { where: { status: 'open' }, fields: ['status'] }, trx)).toEqual([{ status: 'open' }, { status: 'open' }]);
  });

  it('above read committed a save still does not take a deleted record for one that is there', async () => {
    const save = await begin(other, 'repeatable_read');
    expect(await other.find(T, byId('r1'), { transaction: save })).toHaveLength(1);
    await one.delete(T, 'r1');
    expect(await take(other, 'keep', byId('r1'), save)).toEqual([]);
  });

  it('skips a held record instead of waiting for it, at either level', async () => {
    await take(one, 'remove', byId('r1'), await begin(one));
    for (const level of ['read_committed', 'repeatable_read']) {
      for (const hold of ['keep', 'change', 'remove'] as const) {
        const trx = await begin(other, level);
        expect(await take(other, hold, { where: {}, fields: ['id'] }, trx, { skipLockedRows: true }), `${hold} at ${level}`).toEqual([{ id: 'r2' }]);
        await other.rollback(trx);
      }
    }
  });

  it('is had through the handle of a savepoint, and kept to the end of the transaction', async () => {
    const save = await begin(one);
    await save.transaction(async (nested) => { await take(one, 'keep', byId('r1'), nested); });
    const waits = watch(take(other, 'remove', byId('r1'), await begin(other)));
    await pause(SETTLE_MS);
    expect(waits.ended).toBe(false);
    await one.commit(save);
    expect(await waits.asked).toEqual([{ id: 'r1' }]);
  });

  it('waits a few seconds for a lock row, and then ends in LOCK_CONFLICT and leaves no setting behind', async () => {
    await take(one, 'remove', byId('r1'), await begin(one));
    const save = await begin(other);
    const from = Date.now();
    await expect(take(other, 'keep', byId('r1'), save)).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
    expect(Date.now() - from).toBeGreaterThan(2_000);
    expect(Date.now() - from).toBeLessThan(10_000);
    // The transaction goes on, and its next lock waits as the server says.
    expect(await take(other, 'change', byId('r2'), save)).toEqual([{ id: 'r2' }]);
    const [[{ session, server }]] = await save.raw('select @@session.innodb_lock_wait_timeout as session, @@global.innodb_lock_wait_timeout as server');
    expect(session).toBe(server);
  }, 20_000);

  it('a delete of very many records holds the first ones, locks all of them, and keeps the other lock rows free', async () => {
    const many = Array.from({ length: LOCK_ROWS_AT_ONCE + 1500 }, (_, i) => ({ id: `m${i}`, status: 'many' }));
    for (let i = 0; i < many.length; i += 500) await one.bulkCreate(T, many.slice(i, i + 500));
    const removal = await begin(one);
    const answered: unknown[] = [];
    // As the engine asks: in parts, here one of them through a savepoint's handle.
    for (let i = 0; i < many.length; i += 2000) {
      const query = byId({ $in: many.slice(i, i + 2000).map(({ id }) => id) });
      answered.push(...(i === 2000 ? await removal.transaction((nested) => take(one, 'remove', query, nested)) : await take(one, 'remove', query, removal)));
    }
    expect(answered).toHaveLength(many.length);
    const free = await begin(other);
    const [rows] = await free.raw(`select number from ${OBJECT_LOCK_TABLE} where number >= ${OBJECT_LOCK_ROWS} for share skip locked`);
    expect(LOCK_TABLE_ROWS - OBJECT_LOCK_ROWS - rows.length).toBe(LOCK_ROWS_AT_ONCE);
    // A save that names one of the last does not wait. The record itself is locked.
    const last = [...many].reverse().find(({ id }) => rows.some(({ number }: { number: number }) => number === recordLockRow(T, id)))!.id;
    expect(await take(other, 'keep', byId(last), free)).toEqual([{ id: last }]);
    expect(await take(other, 'change', { where: { id: last }, fields: ['id'] }, free, { skipLockedRows: true })).toEqual([]);
    await other.rollback(free);
    // The first ones are held.
    const waits = watch(take(other, 'keep', byId('m0'), await begin(other)));
    await pause(SETTLE_MS);
    expect(waits.ended).toBe(false);
    await one.rollback(removal);
    expect(await waits.asked).toEqual([{ id: 'm0' }]);
  }, 60_000);

  it('saves that name very many records hold the first ones, find all of them, and keep the other lock rows free', async () => {
    const many = Array.from({ length: LOCK_ROWS_AT_ONCE + 1500 }, (_, i) => ({ id: `m${i}`, status: 'many' }));
    for (let i = 0; i < many.length; i += 500) await one.bulkCreate(T, many.slice(i, i + 500));
    const save = await begin(one);
    const answered: unknown[] = [];
    for (let i = 0; i < many.length; i += 500) {
      answered.push(...await take(one, i === 500 ? 'change' : 'keep', byId({ $in: many.slice(i, i + 500).map(({ id }) => id) }), save));
    }
    expect(answered).toHaveLength(many.length);
    const free = await begin(other);
    const [rows] = await free.raw(`select number from ${OBJECT_LOCK_TABLE} where number >= ${OBJECT_LOCK_ROWS} for update skip locked`);
    expect(LOCK_TABLE_ROWS - OBJECT_LOCK_ROWS - rows.length).toBe(LOCK_ROWS_AT_ONCE);
    await other.rollback(free);
    const removal = await begin(other);
    const last = [...many].reverse().find(({ id }) => rows.some(({ number }: { number: number }) => number === recordLockRow(T, id)))!.id;
    expect(await take(other, 'remove', byId(last), removal), 'a later one is not held').toEqual([{ id: last }]);
    const waits = watch(take(other, 'remove', byId('m0'), removal));
    await pause(SETTLE_MS);
    expect(waits.ended, 'the first ones are').toBe(false);
    await one.rollback(save);
    expect(await waits.asked).toEqual([{ id: 'm0' }]);
  }, 60_000);

  describe('where the lock table is not whole', () => {
    it('one that an earlier release made gets the rows for records at the start, also while its own are locked', async () => {
      await one.execute(`delete from ${OBJECT_LOCK_TABLE} where number >= ${OBJECT_LOCK_ROWS}`);
      const holder = await begin(one);
      await holder.raw(`select number from ${OBJECT_LOCK_TABLE} where number = 7 for share`);
      await fresh(async (driver) => {
        await driver.initObjects([SHAPE]);
        expect(await rowsNow()).toBe(LOCK_TABLE_ROWS);
        expect(driver.rowHoldFor(T, 'keep')).toBeTypeOf('function');
      });
    });

    it('a process that synced no schema promises nothing at its first request, and holds from then on', async () => {
      await one.execute(`drop table ${OBJECT_LOCK_TABLE}`);
      await fresh(async (driver, warn) => {
        expect(driver.rowHoldFor(T, 'keep')).toBeUndefined();
        await vi.waitFor(() => expect(driver.rowHoldFor(T, 'keep')).toBeTypeOf('function'), { timeout: 10_000 });
        expect(await rowsNow()).toBe(LOCK_TABLE_ROWS);
        expect(warn).not.toHaveBeenCalled();
      });
    });

    it('an account that may not make it gets no hold, one warning, and no error', async () => {
      await one.execute(`drop table ${OBJECT_LOCK_TABLE}`);
      await fresh(async (driver, warn) => {
        const raw = knexOf(driver).raw.bind(knexOf(driver)) as (...args: unknown[]) => unknown;
        const spy = vi.spyOn(knexOf(driver), 'raw').mockImplementation(((sql: string, ...rest: unknown[]) =>
          /^create table/.test(sql) ? Promise.reject(Object.assign(new Error('denied'), { code: 'ER_TABLEACCESS_DENIED_ERROR' })) : raw(sql, ...rest)) as never);
        expect(driver.rowHoldFor(T, 'keep')).toBeUndefined();
        await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining(OBJECT_LOCK_TABLE), expect.anything()));
        const tries = spy.mock.calls.length;
        for (let i = 0; i < 5; i++) expect(driver.rowHoldFor(T, 'remove')).toBeUndefined();
        await pause(50);
        expect([spy.mock.calls.length, warn.mock.calls.length], 'not tried again with every save').toEqual([tries, 1]);
      });
      await one.execute(`create table ${OBJECT_LOCK_TABLE} (number int not null primary key) engine = InnoDB`);
    });

    it.each([['a row', `delete from ${OBJECT_LOCK_TABLE}`], ['the table', `drop table ${OBJECT_LOCK_TABLE}`]])('%s taken away while it runs refuses one request, which can be sent again', async (_what, sql) => {
      await fresh(async (driver) => {
        await driver.initObjects([SHAPE]);
        await one.execute(sql);
        const trx = await driver.beginTransaction({ isolationLevel: 'read_committed' });
        await expect(take(driver, 'keep', byId('r1'), trx)).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
        await driver.rollback(trx);
        await vi.waitFor(() => expect(driver.rowHoldFor(T, 'keep')).toBeTypeOf('function'), { timeout: 10_000 });
        const again = await driver.beginTransaction({ isolationLevel: 'read_committed' });
        expect(await take(driver, 'keep', byId('r1'), again)).toEqual([{ id: 'r1' }]);
        await driver.rollback(again);
      });
    });
  });

  it('promises nothing for a schema that is not the platform\'s', async () => {
    await fresh(async (driver) => {
      expect(driver.rowHoldFor(T, 'keep')).toBeUndefined();
      await pause(50);
      expect(driver.rowHoldFor(T, 'keep')).toBeUndefined();
    }, { schemaMode: 'external' });
  });

  it.each([['MariaDB', '11.4.4-MariaDB'], ['TiDB', '8.0.11-TiDB-v8.5.0'], ['MySQL 5.7', '5.7.44']])('%s gets no hold', async (_name, sv) => {
    const driver = new SqlDriver(cell.config());
    vi.spyOn(knexOf(driver), 'raw').mockResolvedValue([[{ sv, vc: '' }]] as never);
    await driver.connect();
    expect(driver.rowHoldFor(T, 'keep')).toBeUndefined();
    vi.restoreAllMocks();
    await driver.disconnect();
  });
});
