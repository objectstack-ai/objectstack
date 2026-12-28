// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44851] Does a transaction that took a row lock then read what others had
 * committed (ADR-0169 D4 "What it needs")?
 *
 * Every case but one runs in an OLDER transaction: it has already read a row
 * when the other connection commits, so a snapshot may exist. A read is then one
 * of three things, and these pins say which, per database and isolation level:
 * `current` (it sees the commit), `refused` (`LOCK_CONFLICT` / 409), or `older`
 * (it answers the row as it was, with no error).
 *
 * ⚠️ `older` is a reading, not a promise. Work that must see the commit cannot
 * rest on such a cell, and a change that makes one `current` corrects the cell.
 *
 * **Which level a transaction runs at.** Here none is asked for, so the
 * server's or the session's default applies. The other levels are what an
 * operator can configure, and are set here the same way, on the session. The
 * engine asks for `read committed` ([#44872]); that a level asked for is the one
 * the transaction runs at is `sql-driver-44872-isolation-level.test.ts`.
 *
 * **SQLite** has no levels and no row lock. Its answer depends on the journal
 * mode, and is measured with two drivers on one file, as two processes would be.
 *
 * A lock request outside a transaction, and a locked read that comes first or
 * waits for a writer, are pinned in `sql-driver-34373-lock-rows.test.ts`; what a
 * lost lock answers, in `sql-driver-42843-lock-conflict.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Knex } from 'knex';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

/** The table whose row is locked. */
const T = 'os44851_records';
/** Another table, read after the lock, as a record write reads the list of sharing rules. */
const O = 'os44851_rules';
const SHAPES = [T, O].map((name) => ({ name, fields: { status: { type: 'string' } } }));
/** Long enough for a writer that is NOT blocked to finish (the interval of the #34373 lock test). */
const SETTLE_MS = 400;

type Seen = 'current' | 'older' | 'refused';
type Rows = Array<[id: string, status: string]>;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Which of the two known states a read answered. Anything else throws, so no answer passes by accident. */
async function seen(read: Promise<Array<Record<string, unknown>>>, states: { older: Rows; current: Rows }): Promise<Seen> {
  let rows: Array<Record<string, unknown>>;
  try {
    rows = await read;
  } catch (error) {
    expect(error).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
    return 'refused';
  }
  const got = JSON.stringify(rows.map((r) => [r.id, r.status]).sort());
  if (got === JSON.stringify(states.current)) return 'current';
  if (got === JSON.stringify(states.older)) return 'older';
  throw new Error(`the read answered neither state: ${got}`);
}

async function reset(driver: SqlDriver): Promise<void> {
  for (const table of [T, O]) {
    await driver.deleteMany(table, { where: {} });
    await driver.bulkCreate(table, [{ id: 'any', status: 'other' }, { id: 'r1', status: 'old' }]);
  }
}

/** The four reads, each in a transaction `trx` that the caller has already made older or not. */
function readsIn(driver: SqlDriver, trx: Knex.Transaction) {
  const locked = { transaction: trx, lockRows: true };
  return {
    anyRow: () => driver.find(T, { where: { id: 'any' } }, { transaction: trx }),
    lock: () => driver.find(T, { where: { id: 'r1' } }, locked),
    lockedRow: () => seen(driver.find(T, { where: { id: 'r1' } }, locked), { older: [['r1', 'old']], current: [['r1', 'new']] }),
    lockedPredicate: () => seen(driver.find(T, { where: { status: 'old' } }, locked), {
      older: [['r1', 'old']],
      current: [['r1', 'old'], ['r2', 'old']],
    }),
    otherTable: (options: { lockRows?: true } = {}) => seen(
      driver.find(O, { where: { id: { $in: ['r1', 'r2'] } } }, { transaction: trx, ...options }),
      { older: [['r1', 'old']], current: [['r1', 'new'], ['r2', 'old']] },
    ),
  };
}

/** The other connection's commit in the other table: one row changed, one added. */
async function changeOther(writer: SqlDriver): Promise<void> {
  await writer.update(O, 'r1', { status: 'new' });
  await writer.create(O, { id: 'r2', status: 'old' });
}

/** Run `work` in a transaction that is always ended, by it or here. */
async function inTransaction<R>(driver: SqlDriver, work: (trx: Knex.Transaction) => Promise<R>): Promise<R> {
  const trx = await driver.beginTransaction();
  try {
    return await work(trx);
  } finally {
    if (!trx.isCompleted()) await driver.rollback(trx);
  }
}

interface Level {
  /** What the session is configured with; `null` leaves the server's default. */
  configured: string | null;
  /** The level the transaction then reports. */
  reports: string;
  /** Case 1: a locked read of a row changed since the transaction began. */
  lockedRow: Seen;
  /** Case 2: a locked read by predicate, with a matching row added since. */
  lockedPredicate: Seen;
  /** Case 4: a plain read of another table after the lock. */
  plainAfterLock: Seen;
  /** The same read, asked for with the lock. */
  lockedAfterLock: Seen;
  /** A plain read in a transaction whose FIRST read was the locked one. */
  plainWhenLockCameFirst: Seen;
}

const ALL_CURRENT = {
  lockedRow: 'current', lockedPredicate: 'current', plainAfterLock: 'current', lockedAfterLock: 'current', plainWhenLockCameFirst: 'current',
} as const;
/** One snapshot for the whole transaction, for locked reads too: a changed row is refused, an added one is not seen. */
const PG_SNAPSHOT = {
  lockedRow: 'refused', lockedPredicate: 'older', plainAfterLock: 'older', lockedAfterLock: 'refused', plainWhenLockCameFirst: 'older',
} as const;
/** A snapshot for plain reads only, taken by the first of them. */
const MYSQL_SNAPSHOT = { ...ALL_CURRENT, plainAfterLock: 'older' } as const;

/** `null` is the server's default, so the level it names is not listed twice. */
const LEVELS: Record<'pg' | 'mysql', Level[]> = {
  pg: [
    { configured: null, reports: 'read committed', ...ALL_CURRENT },
    { configured: 'read uncommitted', reports: 'read uncommitted', ...ALL_CURRENT },
    { configured: 'repeatable read', reports: 'repeatable read', ...PG_SNAPSHOT },
    { configured: 'serializable', reports: 'serializable', ...PG_SNAPSHOT },
  ],
  mysql: [
    { configured: null, reports: 'REPEATABLE-READ', ...MYSQL_SNAPSHOT },
    { configured: 'read uncommitted', reports: 'READ-UNCOMMITTED', ...ALL_CURRENT },
    { configured: 'read committed', reports: 'READ-COMMITTED', ...ALL_CURRENT },
    { configured: 'serializable', reports: 'SERIALIZABLE', ...ALL_CURRENT },
  ],
};

/** A driver whose every session first runs `sql`, as an operator's pool hook would. */
function driverWithSession(cell: DialectCell, sql: string | null): SqlDriver {
  const config = cell.config();
  if (sql === null) return new SqlDriver(config);
  const afterCreate = (connection: { query(sql: string, done: (error: unknown) => void): void }, done: (error: unknown, connection: unknown) => void) =>
    connection.query(sql, (error) => done(error, connection));
  return new SqlDriver({ ...config, pool: { ...config.pool, afterCreate } } as SqlDriverConfig);
}

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'reads under a row lock (#44851)', (c: DialectCell) => {
    const isPg = c.id === 'pg';
    const setLevel = isPg ? 'set session characteristics as transaction isolation level' : 'set session transaction isolation level';
    const ask = async (trx: Knex.Transaction, pg: string, mysql: string): Promise<unknown> => {
      const answer = await trx.raw(isPg ? `select current_setting('${pg}') as v` : `select @@${mysql} as v`);
      return (isPg ? answer.rows[0] : answer[0][0]).v;
    };
    let writer: SqlDriver;

    beforeAll(async () => {
      writer = new SqlDriver(c.config());
      for (const table of [T, O]) await writer.execute(`drop table if exists ${table}`);
      await writer.initObjects(SHAPES);
    });
    beforeEach(() => reset(writer));
    afterAll(async () => {
      for (const table of [T, O]) await writer.execute(`drop table if exists ${table}`).catch(() => {});
      await writer.disconnect();
    });

    describe.each(LEVELS[isPg ? 'pg' : 'mysql'])(`${c.label}, session level $configured (#44851)`, (level) => {
      let driver: SqlDriver;
      beforeAll(async () => {
        driver = driverWithSession(c, level.configured && `${setLevel} ${level.configured}`);
        await driver.initObjects(SHAPES);
      });
      afterAll(() => driver.disconnect());

      it(`a transaction runs at ${level.reports}`, () => inTransaction(driver, async (trx) => {
        expect(await ask(trx, 'transaction_isolation', 'transaction_isolation')).toBe(level.reports);
      }));

      it(`1. committed update before a locked read in an older transaction: ${level.lockedRow}`, () => inTransaction(driver, async (trx) => {
        const reads = readsIn(driver, trx);
        await reads.anyRow();
        await writer.update(T, 'r1', { status: 'new' });
        expect(await reads.lockedRow()).toBe(level.lockedRow);
      }));

      it(`2. committed insert before a locked predicate read in an older transaction: ${level.lockedPredicate}`, () => inTransaction(driver, async (trx) => {
        const reads = readsIn(driver, trx);
        await reads.anyRow();
        await writer.create(T, { id: 'r2', status: 'old' });
        expect(await reads.lockedPredicate()).toBe(level.lockedPredicate);
        // Nor does the database object later: an `older` answer is silent to the end.
        await driver.commit(trx);
      }));

      it('3. a writer against the held lock waits, and lands after the commit', () => inTransaction(driver, async (trx) => {
        await readsIn(driver, trx).lock();
        let settled = false;
        const write = writer.update(T, 'r1', { status: 'new' }).finally(() => { settled = true; });
        await pause(SETTLE_MS);
        expect(settled, 'the writer must wait for the locked row').toBe(false);
        await driver.commit(trx);
        await write;
        expect(await writer.findOne(T, { where: { id: 'r1' } })).toMatchObject({ status: 'new' });
      }));

      it.each(['a locked read', 'its own write'])(`4. plain read of another table after %s in an older transaction: ${level.plainAfterLock}`, (how) => inTransaction(driver, async (trx) => {
        const reads = readsIn(driver, trx);
        await reads.anyRow();
        await changeOther(writer);
        if (how === 'a locked read') await reads.lock();
        else await driver.update(T, 'r1', { status: 'mine' }, { transaction: trx });
        expect(await reads.otherTable()).toBe(level.plainAfterLock);
        // Last, because a refusal ends the transaction.
        expect(await reads.otherTable({ lockRows: true })).toBe(level.lockedAfterLock);
      }));

      it(`plain read of another table when the locked read came first: ${level.plainWhenLockCameFirst}`, () => inTransaction(driver, async (trx) => {
        const reads = readsIn(driver, trx);
        await reads.lock();
        await changeOther(writer);
        expect(await reads.otherTable()).toBe(level.plainWhenLockCameFirst);
      }));
    });

    it('3. how long a writer waits is the server\'s setting, and the wait ends in LOCK_CONFLICT', async () => {
      // The driver sets no bound of its own. 0 is no limit on PostgreSQL; MySQL
      // counts seconds. The full 50 s were waited out once, off this suite.
      await inTransaction(writer, async (trx) => {
        expect(await ask(trx, 'lock_timeout', 'innodb_lock_wait_timeout')).toBe(isPg ? '0' : 50);
      });
      const hurried = driverWithSession(c, isPg ? `set lock_timeout = '200ms'` : 'set session innodb_lock_wait_timeout = 1');
      try {
        await hurried.initObjects(SHAPES);
        await inTransaction(writer, async (trx) => {
          await readsIn(writer, trx).lock();
          await expect(hurried.update(T, 'r1', { status: 'new' })).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
        });
      } finally {
        await hurried.disconnect();
      }
    });
  });
}

describe.each(['wal', 'delete'] as const)('sqlite, two connections on one file, journal %s (#44851)', (journal) => {
  let dir: string;
  let driver: SqlDriver;
  let writer: SqlDriver;
  const busyTimeout = async () => (await writer.execute('PRAGMA busy_timeout') as Array<{ timeout: number }>)[0]?.timeout;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os44851-'));
    const config = {
      client: 'better-sqlite3', connection: { filename: join(dir, 'db.sqlite') }, useNullAsDefault: true, sqliteJournalMode: journal,
    } as SqlDriverConfig;
    driver = new SqlDriver(config);
    writer = new SqlDriver(config);
    for (const each of [driver, writer]) {
      await each.connect();
      await each.initObjects(SHAPES);
    }
    expect(await driver.execute('PRAGMA journal_mode')).toEqual([{ journal_mode: journal }]);
    await reset(driver);
    // A blocked writer gives up after this long. Read at its default, then
    // shortened, so that no case waits out five seconds.
    expect(await busyTimeout()).toBe(5000);
    await writer.execute('PRAGMA busy_timeout = 50');
  });
  afterEach(async () => {
    await writer.disconnect();
    await driver.disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a transaction that wrote first holds the only writer, so its reads are current', () => inTransaction(driver, async (trx) => {
    await driver.update(T, 'r1', { status: 'mine' }, { transaction: trx });
    await expect(changeOther(writer)).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    expect((await driver.find(O, { where: { id: 'r1' } }, { transaction: trx }))[0]).toMatchObject({ status: 'old' });
    await driver.commit(trx);
  }));

  if (journal === 'wal') {
    const refusedWrite = (trx: Knex.Transaction) =>
      expect(driver.update(T, 'any', { status: 'mine' }, { transaction: trx })).rejects.toMatchObject({ code: 'SQLITE_BUSY_SNAPSHOT' });

    it('1. committed update before a locked read: older, and the next write is refused', () => inTransaction(driver, async (trx) => {
      const reads = readsIn(driver, trx);
      await reads.anyRow();
      await writer.update(T, 'r1', { status: 'new' });
      expect(await reads.lockedRow()).toBe('older');
      await refusedWrite(trx);
    }));

    it('2. committed insert before a locked predicate read: older, and the next write is refused', () => inTransaction(driver, async (trx) => {
      const reads = readsIn(driver, trx);
      await reads.anyRow();
      await writer.create(T, { id: 'r2', status: 'old' });
      expect(await reads.lockedPredicate()).toBe('older');
      await refusedWrite(trx);
    }));

    it('3. a writer against the lock does not wait: it commits, and the transaction\'s next write is refused', () => inTransaction(driver, async (trx) => {
      await readsIn(driver, trx).lock();
      await writer.update(T, 'r1', { status: 'new' });
      await refusedWrite(trx);
    }));

    it('4. plain or locked read of another table after the lock: older, and the next write is refused', () => inTransaction(driver, async (trx) => {
      const reads = readsIn(driver, trx);
      await reads.anyRow();
      await changeOther(writer);
      await reads.lock();
      expect(await reads.otherTable()).toBe('older');
      expect(await reads.otherTable({ lockRows: true })).toBe('older');
      await refusedWrite(trx);
    }));
  } else {
    // Any read keeps every other connection from committing, so nothing newer
    // exists for cases 1, 2 and 4 to miss.
    const commits: Record<string, () => Promise<unknown>> = {
      '1. an update of the row': () => writer.update(T, 'r1', { status: 'new' }),
      '2. an insert that matches the predicate': () => writer.create(T, { id: 'r2', status: 'old' }),
      '4. a change of the other table': () => changeOther(writer),
    };
    it.each(Object.keys(commits))('%s is refused busy while an older transaction is open, and that transaction can write', (name) => inTransaction(driver, async (trx) => {
      const reads = readsIn(driver, trx);
      await reads.anyRow();
      await expect(commits[name]!()).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
      expect((await reads.lock())[0]).toMatchObject({ status: 'old' });
      expect(await writer.findOne(T, { where: { id: 'r1' } })).toMatchObject({ status: 'old' });
      await driver.update(T, 'r1', { status: 'mine' }, { transaction: trx });
      await driver.commit(trx);
    }));

    it('3. a writer against the lock is refused busy', () => inTransaction(driver, async (trx) => {
      await readsIn(driver, trx).lock();
      await expect(writer.update(T, 'r1', { status: 'new' })).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    }));
  }
});
