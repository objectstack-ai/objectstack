// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45965] The lock of an object on MySQL: a record write holds it shared and a
 * write of a sharing rule holds it alone, as on PostgreSQL
 * (`sql-driver-46292-object-lock.test.ts`), and what differs.
 *
 * Drivers of their own stand in for servers of their own. "Waits" is asserted by
 * a request that has not settled after `SETTLE_MS`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DriverObjectLockMode } from '@objectstack/spec/contracts';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { SAVEPOINT_ON_FIRST_STATEMENT, type LateSavepoint } from './savepoint-on-first-statement.js';
import { objectLockNumber } from './sql-driver-object-lock.js';
import { LOCK_TABLE_ROWS, OBJECT_LOCK_ROWS, OBJECT_LOCK_TABLE, objectLockRow } from './sql-driver-object-lock-mysql.js';
import { MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os45965_lock';
const SETTLE_MS = 400;
/** Longer than any wait here, so that a wait never ends by itself. */
const LONG_MS = 20_000;
const HELD = { lock: 'held', isolationLevel: 'read_committed' };
const NOT_HAD = { lock: 'not-had' };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const knexOf = (driver: SqlDriver): Knex => (driver as any).knex;

describe('[#45965] the row of an object lock', () => {
  // Servers of two releases must lock the same row: these values may never change.
  it('is fixed for a name', () => {
    expect([OBJECT_LOCK_TABLE, OBJECT_LOCK_ROWS]).toEqual(['_objectstack_object_lock', 4096]);
    expect(['crm_account', 'crm_lead', '业务单元'].map((name) => objectLockRow(objectLockNumber(name)))).toEqual([2097, 1099, 2]);
    expect(objectLockRow(-1), 'a negative number has a row too').toBe(4095);
  });
});

declareDialectCell(MYSQL_CELL, 'the lock of an object on MySQL (#45965)', (cell) => {
  const drivers: SqlDriver[] = [];
  const open: Array<[SqlDriver, Knex.Transaction]> = [];
  const begin = async (n: number, isolationLevel: any = 'read_committed'): Promise<Knex.Transaction> => {
    const trx = await drivers[n]!.beginTransaction(isolationLevel && { isolationLevel });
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
  const sentBy = async (n: number, act: () => Promise<unknown>): Promise<string[]> => {
    const sent: string[] = [];
    const count = ({ sql }: { sql: string }) => { sent.push(sql); };
    knexOf(drivers[n]!).on('query', count);
    try { await act(); } finally { knexOf(drivers[n]!).off('query', count); }
    return sent;
  };
  const rowsNow = async () => Number((await knexOf(drivers[0]!).raw(`select count(*) as n from ${OBJECT_LOCK_TABLE}`))[0][0].n);

  beforeAll(async () => {
    for (let i = 0; i < 4; i++) drivers.push(new SqlDriver(cell.config()));
    for (const each of drivers) await each.connect();
    await drivers[0]!.execute(`drop table if exists ${T}`);
    await drivers[0]!.execute(`drop table if exists ${OBJECT_LOCK_TABLE}`);
    await drivers[0]!.initObjects([{ name: T, fields: { status: { type: 'string' } } }]);
    // All at once, as servers that start together: each finds or makes the same table.
    await Promise.all(drivers.slice(1).map((each) => each.initObjects([{ name: T, fields: { status: { type: 'string' } } }])));
  });
  /** All at once: a request still waiting is freed by the rollback of its holder. */
  afterEach(async () => {
    await Promise.allSettled(open.splice(0).map(([driver, trx]) => (trx.isCompleted() ? undefined : driver.rollback(trx))));
  });
  afterAll(async () => {
    await drivers[0]!.execute(`drop table if exists ${T}`).catch(() => {});
    for (const each of drivers) await each.disconnect();
  });

  describe('who gives it', () => {
    it('a driver that has read its server, and one of a schema that is not the platform\'s does not', async () => {
      const guest = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
      const early = new SqlDriver(cell.config());
      try {
        expect(early.objectLockFor(T), 'before connect() the server is not known').toBeUndefined();
        await Promise.all([guest.connect(), early.connect()]);
        expect(guest.objectLockFor(T)).toBeUndefined();
        expect(early.objectLockFor(T)).toBeTypeOf('function');
      } finally {
        await Promise.all([guest.disconnect(), early.disconnect()]);
      }
    });

    it.each([
      ['MariaDB', '11.4.4-MariaDB', 'mariadb.org binary distribution'],
      ['TiDB', '8.0.11-TiDB-v8.5.0', 'TiDB Server (Apache License 2.0)'],
      ['MySQL 5.7', '5.7.44', 'MySQL Community Server (GPL)'],
    ])('%s does not', async (_name, sv, vc) => {
      const other = new SqlDriver(cell.config());
      vi.spyOn(knexOf(other), 'raw').mockResolvedValue([[{ sv, vc }]] as never);
      await other.connect();
      expect(other.objectLockFor(T)).toBeUndefined();
      vi.restoreAllMocks();
      await other.disconnect();
    });
  });

  describe('the table', () => {
    it('is made with all its rows with the schema, and a later start asks once and writes nothing', async () => {
      expect(await rowsNow()).toBe(LOCK_TABLE_ROWS);
      const next = new SqlDriver(cell.config());
      await next.connect();
      drivers.push(next);
      try {
        const sent = await sentBy(4, () => next.initObjects([{ name: T, fields: { status: { type: 'string' } } }]));
        expect(sent.filter((sql) => sql.includes(OBJECT_LOCK_TABLE))).toEqual([expect.stringMatching(/^select count/)]);
        const again = await sentBy(4, () => next.initObjects([{ name: T, fields: { status: { type: 'string' } } }]));
        expect(again.filter((sql) => sql.includes(OBJECT_LOCK_TABLE))).toEqual([]);
      } finally {
        drivers.pop();
        await next.disconnect();
      }
    });

    it('is made at the first request where no schema was synced, by servers at once, beside the callers\' transactions', async () => {
      await drivers[0]!.execute(`drop table ${OBJECT_LOCK_TABLE}`);
      const fresh = [new SqlDriver(cell.config()), new SqlDriver(cell.config()), new SqlDriver(cell.config())];
      try {
        const answers = await Promise.all(fresh.map(async (driver, i) => {
          await driver.connect();
          const trx = await driver.beginTransaction({ isolationLevel: 'read_committed' });
          await driver.create(T, { id: `first-${i}`, status: 'x' }, { transaction: trx });
          const answer = await driver.objectLockFor(T)!({ mode: 'shared', transaction: trx, waitMs: LONG_MS });
          await driver.rollback(trx);
          return answer;
        }));
        expect(answers).toEqual([HELD, HELD, HELD]);
        expect(await rowsNow()).toBe(LOCK_TABLE_ROWS);
        expect(await drivers[0]!.count(T, { where: {} }), 'making the table committed nobody\'s work').toBe(0);
      } finally {
        await Promise.all(fresh.map((driver) => driver.disconnect()));
      }
    });

    it.each([
      ['a row', `delete from ${OBJECT_LOCK_TABLE}`],
      ['the table', `drop table ${OBJECT_LOCK_TABLE}`],
    ])('%s that was taken away is an error that can be sent again, never a lock, and is made again', async (_what, sql) => {
      await drivers[0]!.execute(sql);
      const trx = await begin(1);
      await expect(take(1, trx, 'shared')).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409, message: expect.stringContaining(OBJECT_LOCK_TABLE) });
      await drivers[1]!.rollback(trx);
      expect(await take(1, await begin(1), 'shared')).toEqual(HELD);
      expect(await rowsNow()).toBe(LOCK_TABLE_ROWS);
    });

    it.each(['MyISAM', 'MEMORY'])('one of the storage engine %s is refused, the start says so, and it serves once it is InnoDB', async (engine) => {
      await drivers[0]!.execute(`drop table ${OBJECT_LOCK_TABLE}`);
      await drivers[0]!.execute(`create table ${OBJECT_LOCK_TABLE} (number int not null primary key) engine = ${engine}`);
      const next = new SqlDriver(cell.config());
      const warn = vi.fn();
      (next as any).logger = { ...(next as any).logger, warn };
      await next.connect();
      const ask = async () => {
        const trx = await next.beginTransaction({ isolationLevel: 'read_committed' });
        try {
          // As a write that asks for the lock: a refusal undoes what it had written.
          await next.create(T, { id: `engine-${engine}`, status: 'x' }, { transaction: trx });
          const answer = await next.objectLockFor(T)!({ mode: 'exclusive', transaction: trx, waitMs: 0 });
          await next.commit(trx);
          return answer;
        } finally {
          if (!trx.isCompleted()) await next.rollback(trx);
        }
      };
      const stored = () => drivers[0]!.count(T, { where: { id: `engine-${engine}` } });
      const says = `uses the storage engine ${engine} and has to use InnoDB`;
      try {
        await next.initObjects([{ name: T, fields: { status: { type: 'string' } } }]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(OBJECT_LOCK_TABLE), { error: expect.stringContaining(says) });
        await expect(ask()).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409, message: expect.stringContaining(says) });
        await expect(ask(), 'every time').rejects.toMatchObject({ code: 'LOCK_CONFLICT' });
        expect(await rowsNow(), 'no row is added to it').toBe(0);
        expect(await stored(), 'and nothing is stored').toBe(0);
        await drivers[0]!.execute(`alter table ${OBJECT_LOCK_TABLE} engine = InnoDB`);
        expect(await ask()).toEqual(HELD);
        expect([await rowsNow(), await stored()]).toEqual([LOCK_TABLE_ROWS, 1]);
        await drivers[0]!.deleteMany(T, { where: {} });
      } finally {
        await next.disconnect();
      }
    });

    it('a start that cannot make it goes on and says so', async () => {
      await drivers[0]!.execute(`drop table ${OBJECT_LOCK_TABLE}`);
      const next = new SqlDriver(cell.config());
      const warn = vi.fn();
      (next as any).logger = { ...(next as any).logger, warn };
      await next.connect();
      const raw = knexOf(next).raw.bind(knexOf(next)) as (...args: unknown[]) => unknown;
      vi.spyOn(knexOf(next), 'raw').mockImplementation(((sql: string, ...rest: unknown[]) =>
        /^create table/.test(sql) ? Promise.reject(Object.assign(new Error('denied'), { code: 'ER_TABLEACCESS_DENIED_ERROR' })) : raw(sql, ...rest)) as never);
      try {
        await next.initObjects([{ name: T, fields: { status: { type: 'string' } } }]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(OBJECT_LOCK_TABLE), expect.anything());
        vi.restoreAllMocks();
        const trx = await next.beginTransaction({ isolationLevel: 'read_committed' });
        const answer = await next.objectLockFor(T)!({ mode: 'shared', transaction: trx, waitMs: 0 });
        await next.rollback(trx);
        expect(answer, 'the next request tries again').toEqual(HELD);
      } finally {
        vi.restoreAllMocks();
        await next.disconnect();
      }
    });
  });

  it('refuses outside a transaction, on a handle opened elsewhere, and after DDL ended the transaction', async () => {
    const refused = { code: 'PRECONDITION_REQUIRED', status: 428 };
    await expect(take(0, undefined, 'shared')).rejects.toMatchObject(refused);
    const foreign = await knexOf(drivers[0]!).transaction({ isolationLevel: 'repeatable read' });
    try { await expect(take(0, foreign, 'shared')).rejects.toMatchObject(refused); } finally { await foreign.rollback(); }
    const { pool } = knexOf(drivers[0]!).client as { pool: { numUsed(): number } };
    const used = pool.numUsed();
    await expect(take(0, knexOf(drivers[0]!), 'shared'), 'a knex that is no transaction').rejects.toMatchObject(refused);
    expect(pool.numUsed(), 'and no connection is kept').toBe(used);
    const ended = await begin(1);
    await ended.raw(`alter table ${T} comment = 'x'`);
    await expect(take(1, ended, 'shared')).rejects.toMatchObject(refused);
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
    const sent = await sentBy(0, () => take(0, trx, 'shared', LONG_MS));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/for share nowait$/);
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

  it('ends at its bound with an error that names what it waited for, and the transaction keeps what it had', async () => {
    await drivers[0]!.deleteMany(T, { where: {} });
    const [rule, save] = [await begin(0), await begin(1)];
    await take(0, rule, 'exclusive');
    await drivers[1]!.create(T, { id: 'kept', status: 'x' }, { transaction: save });
    const started = Date.now();
    await expect(take(1, save, 'shared', 500), 'the shortest wait is a second').rejects.toMatchObject({
      code: 'LOCK_CONFLICT', status: 409, message: expect.stringContaining(`the lock of "${T}"`),
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(500);
    expect(Date.now() - started).toBeLessThan(5_000);
    await end(rule);
    expect(await take(1, save, 'shared', LONG_MS)).toEqual(HELD);
    await end(save);
    expect(await drivers[0]!.count(T, { where: { id: 'kept' } })).toBe(1);
  });

  it('a limit on the time of a statement ends the wait with the same error', async () => {
    const [rule, save] = [await begin(0), await begin(1)];
    await take(0, rule, 'exclusive');
    await save.raw('set session max_execution_time = 300');
    try {
      await expect(take(1, save, 'shared', 3_000)).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
    } finally {
      await save.raw('set session max_execution_time = default');
    }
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

  it('is had again and again under a constant stream of saves that overlap', async () => {
    let going = true;
    let saves = 0;
    const stream = Promise.all([0, 0, 0, 2, 2, 2, 3, 3, 3].map(async (n, i) => {
      await pause(i * 7);
      while (going) {
        const trx = await drivers[n]!.beginTransaction({ isolationLevel: 'read_committed' });
        await take(n, trx, 'shared', LONG_MS);
        await pause(20);
        await drivers[n]!.commit(trx);
        saves += 1;
      }
    }));
    const waited: number[] = [];
    try {
      for (let i = 0; i < 20; i++) {
        const rule = await begin(1);
        const from = Date.now();
        expect(await take(1, rule, 'exclusive', LONG_MS)).toEqual(HELD);
        waited.push(Date.now() - from);
        await end(rule);
      }
    } finally {
      going = false;
      // A rule write that failed must not keep the saves waiting.
      await Promise.allSettled(open.splice(0).map(([driver, trx]) => (trx.isCompleted() ? undefined : driver.rollback(trx))));
      await stream;
    }
    expect(saves).toBeGreaterThan(20);
    // A save holds it for about 20 ms, and a rule write waits for those that were before it.
    expect(Math.max(...waited)).toBeLessThan(2_000);
  });

  it('two transactions that hold it shared and both ask for it alone: one goes on, the other can be sent again', async () => {
    const [a, b] = [await begin(0), await begin(1)];
    await take(0, a, 'shared');
    await take(1, b, 'shared');
    const [one, two] = await Promise.allSettled([
      take(0, a, 'exclusive', LONG_MS).catch(async (error) => { await drivers[0]!.rollback(a); throw error; }),
      take(1, b, 'exclusive', LONG_MS).catch(async (error) => { await drivers[1]!.rollback(b); throw error; }),
    ]);
    expect([one, two].filter(({ status }) => status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: HELD }]);
    expect([one, two].find(({ status }) => status === 'rejected')).toMatchObject({ reason: { code: 'LOCK_CONFLICT', status: 409 } });
  });

  // A save inside a caller's transaction runs in a savepoint and asks with that handle (`@objectstack/objectql`, `write-savepoint.ts`).
  it('is had through the handle of a savepoint, of one inside it, and of one its first statement opens', async () => {
    const [save, rule] = [await begin(0, 'repeatable_read'), await begin(1)];
    const answers = await save.transaction(async (nested) => {
      const first = await take(0, nested, 'shared', LONG_MS);
      const inner = await nested.transaction((deeper) => take(0, deeper, 'shared', LONG_MS, `${T}_inner`));
      const late = (nested as unknown as Record<symbol, () => LateSavepoint>)[SAVEPOINT_ON_FIRST_STATEMENT]!();
      const last = await late.run(() => take(0, late.handle, 'shared', LONG_MS, `${T}_late`));
      await late.end(undefined);
      return [first, inner, last];
    });
    const held = { lock: 'held', isolationLevel: 'repeatable_read' };
    expect(answers).toEqual([held, held, held]);
    for (const object of [T, `${T}_inner`, `${T}_late`]) expect(await take(1, rule, 'exclusive', 0, object), object).toEqual(NOT_HAD);
    await end(save);
    for (const object of [T, `${T}_inner`, `${T}_late`]) expect(await take(1, rule, 'exclusive', 0, object), object).toEqual(HELD);
  });

  it('a request through a savepoint that waits ends at its bound, and what the transaction did before is kept', async () => {
    await drivers[0]!.deleteMany(T, { where: {} });
    const [rule, save] = [await begin(0), await begin(1)];
    await take(0, rule, 'exclusive');
    await drivers[1]!.create(T, { id: 'before', status: 'x' }, { transaction: save });
    await expect(save.transaction(async (nested) => {
      await drivers[1]!.create(T, { id: 'undone', status: 'x' }, { transaction: nested });
      await take(1, nested, 'shared', 1_000);
    })).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
    await end(save);
    await end(rule);
    expect((await drivers[0]!.find(T, { where: {} })).map(({ id }) => id)).toEqual(['before']);
  });

  it.each([
    ['keeps a lock taken in it, to the end of the transaction', true, NOT_HAD],
    ['gives it up where the transaction had touched no table before', false, HELD],
  ])('a rollback to a savepoint %s', async (_what, readBefore, after) => {
    const [save, rule] = [await begin(0), await begin(1)];
    if (readBefore) await drivers[0]!.count(T, { where: {} }, { transaction: save });
    await expect(save.transaction(async (nested) => {
      expect(await take(0, nested, 'shared'), 'a savepoint has the level of its transaction').toEqual(HELD);
      throw new Error('undone');
    })).rejects.toThrow('undone');
    expect(await take(1, rule, 'exclusive')).toEqual(after);
    await end(save);
    expect(await take(1, rule, 'exclusive')).toEqual(HELD);
  });

  it.each(['read_uncommitted', 'read_committed', 'repeatable_read', 'serializable'])('answers the level the transaction was opened at: %s', async (isolationLevel) => {
    expect(await take(0, await begin(0, isolationLevel), 'shared', LONG_MS)).toEqual({ lock: 'held', isolationLevel });
  });

  it('answers the level of the session where none was asked for, on a connection that served another one before', async () => {
    const single = new SqlDriver({ ...cell.config(), pool: { min: 1, max: 2 } } as any);
    await single.connect();
    try {
      const asked = await single.beginTransaction({ isolationLevel: 'read_committed' });
      await single.objectLockFor(T)!({ mode: 'shared', transaction: asked, waitMs: 0 });
      await single.commit(asked);
      const plain = await single.beginTransaction();
      expect(await single.objectLockFor(T)!({ mode: 'shared', transaction: plain, waitMs: 0 })).toEqual({ lock: 'held', isolationLevel: 'repeatable_read' });
      await single.commit(plain);
    } finally {
      await single.disconnect();
    }
  });
});
