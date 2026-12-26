// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `DriverOptions.skipLockedRows`: a locked read that does not wait for a row
 * another transaction holds.
 *
 * Three connections stand in for three processes: `driver` asks, `holder` keeps
 * a row, `third` writes to show which rows `driver` really locked. "Does not
 * wait" is asserted by the read answering while the holder is still open
 * (`atOnce`): a read that waited would not settle before the holder ends.
 *
 * PostgreSQL and MySQL skip row by row. SQLite has one write lock for the whole
 * file, so there the answer is every row or none. What `lockRows` alone does is
 * pinned in `sql-driver-34373-lock-rows.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DriverRowHold } from '@objectstack/spec/contracts';
import type { Knex } from 'knex';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { mysqlServerSkipsLockedRows, skipsLockedRows } from './sql-driver-skip-locked.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os45544_records';
const SHAPE = [{ name: T, fields: { status: { type: 'string' } } }];
const IDS = ['a', 'b', 'c'];
const ALL = { where: { id: { $in: IDS } }, orderBy: [{ field: 'id', order: 'asc' as const }] };
/** Long enough for a writer that is NOT blocked to finish (the interval of the #34373 lock test). */
const SETTLE_MS = 400;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const skip = (trx: Knex.Transaction) => ({ transaction: trx, lockRows: true, skipLockedRows: true });
const ids = (rows: Array<Record<string, unknown>>) => rows.map((r) => r.id);

/** The answer of a read that must not wait. No statement here takes near this long, so a read still open then is waiting. */
async function atOnce<R>(read: Promise<R>): Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('the read waited for the held row')), 3000); });
  try {
    return await Promise.race([read, waited]);
  } finally {
    clearTimeout(timer);
  }
}

async function reset(driver: SqlDriver): Promise<void> {
  await driver.deleteMany(T, { where: {} });
  await driver.bulkCreate(T, IDS.map((id) => ({ id, status: 'old' })));
}

/** Transactions of one case, all ended after it, so a failed case leaves no lock behind. */
const open: Array<[SqlDriver, Knex.Transaction]> = [];
async function begin(driver: SqlDriver): Promise<Knex.Transaction> {
  const trx = await driver.beginTransaction();
  open.push([driver, trx]);
  return trx;
}
/** All at once: a read that wrongly waits is freed by the holder's rollback, so its own must not come first. */
async function endAll(): Promise<void> {
  await Promise.allSettled(open.splice(0).map(([driver, trx]) => (trx.isCompleted() ? undefined : driver.rollback(trx))));
}

/** Roll back `trx` unless its failed commit already did. */
async function endHeld(driver: SqlDriver, trx: Knex.Transaction): Promise<void> {
  if (!trx.isCompleted()) await driver.rollback(trx);
}

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'a locked read that skips held rows (#45544)', (c: DialectCell) => {
    let driver: SqlDriver;
    let holder: SqlDriver;
    let third: SqlDriver;

    beforeAll(async () => {
      [driver, holder, third] = [0, 1, 2].map(() => new SqlDriver(c.config())) as [SqlDriver, SqlDriver, SqlDriver];
      await driver.execute(`drop table if exists ${T}`);
      for (const each of [driver, holder, third]) await each.initObjects(SHAPE);
    });
    beforeEach(() => reset(driver));
    afterEach(endAll);
    afterAll(async () => {
      await driver.execute(`drop table if exists ${T}`).catch(() => {});
      for (const each of [driver, holder, third]) await each.disconnect();
    });

    it('declares the bit', () => expect(driver.supports.skipLockedRows).toBe(true));

    it.each(['a write', 'a locked read'])('leaves out the row %s holds, and locks the ones it answers', async (how) => {
      const other = await begin(holder);
      if (how === 'a write') await holder.update(T, 'a', { status: 'held' }, { transaction: other });
      else await holder.find(T, { where: { id: 'a' } }, { transaction: other, lockRows: true });

      const trx = await begin(driver);
      const rows = await atOnce(driver.find(T, ALL, skip(trx)));
      expect(ids(rows)).toEqual(['b', 'c']);

      // The answered row is locked: a third connection's write waits for the commit.
      let settled = false;
      const write = third.update(T, 'b', { status: 'third' }).finally(() => { settled = true; });
      await pause(SETTLE_MS);
      expect(settled, 'the writer must wait for an answered row').toBe(false);
      await driver.update(T, 'b', { status: 'mine' }, { transaction: trx });
      await driver.commit(trx);
      await write;
      expect(await third.findOne(T, { where: { id: 'b' } })).toMatchObject({ status: 'third' });
    });

    it('goes on after the skip, and gets the row with its committed value once it is free', async () => {
      const other = await begin(holder);
      await holder.update(T, 'a', { status: 'new' }, { transaction: other });
      const trx = await begin(driver);
      expect(await atOnce(driver.findOne(T, { where: { id: 'a' } }, skip(trx)))).toBeNull();
      await holder.commit(other);
      expect(await driver.findOne(T, { where: { id: 'a' } }, skip(trx))).toMatchObject({ status: 'new' });
      await driver.update(T, 'a', { status: 'mine' }, { transaction: trx });
      await driver.commit(trx);
      expect(await third.findOne(T, { where: { id: 'a' } })).toMatchObject({ status: 'mine' });
    });

    it('a limit fills up past the held row, which is why the option says to ask by id', async () => {
      const other = await begin(holder);
      await holder.update(T, 'a', { status: 'held' }, { transaction: other });
      const trx = await begin(driver);
      expect(ids(await atOnce(driver.find(T, { ...ALL, limit: 2 }, skip(trx))))).toEqual(['b', 'c']);
    });

    it('without the option the same read still waits', async () => {
      const other = await begin(holder);
      await holder.update(T, 'a', { status: 'new' }, { transaction: other });
      const trx = await begin(driver);
      let settled = false;
      const read = driver.find(T, ALL, { transaction: trx, lockRows: true }).finally(() => { settled = true; });
      await pause(SETTLE_MS);
      expect(settled).toBe(false);
      await holder.commit(other);
      expect((await read)[0]).toMatchObject({ id: 'a', status: 'new' });
    });

    it('explain answers the plan and locks nothing', async () => {
      const trx = await begin(driver);
      await driver.explain(T, ALL, skip(trx));
      await third.update(T, 'a', { status: 'third' });
      expect(await third.findOne(T, { where: { id: 'a' } })).toMatchObject({ status: 'third' });
    });

    if (c.id === 'pg') {
      // The two holds that are no `lockRows` lock (#44795) skip by their own strength.
      it('a held read skips what its own hold would wait for', async () => {
        await holder.rowHoldFor(T, 'keep')!({ where: { id: 'a' } }, { transaction: await begin(holder) });
        await holder.update(T, 'b', { status: 'held' }, { transaction: await begin(holder) });
        const read = async (hold: DriverRowHold) =>
          ids(await atOnce(driver.rowHoldFor(T, hold)!(ALL, { transaction: await begin(driver), skipLockedRows: true })));
        expect(await read('remove')).toEqual(['c']);
        await endAll();
        await holder.rowHoldFor(T, 'keep')!({ where: { id: 'a' } }, { transaction: await begin(holder) });
        expect(await read('keep')).toEqual(IDS);
      });
    }

    if (c.id === 'mysql') {
      it.each(['8.0.11-TiDB-v8.5.0', '5.7.44', '10.5.29-MariaDB-ubu2004'])('refuses on a server that cannot do it: %s', async (version) => {
        const fresh = new SqlDriver(c.config());
        try {
          await fresh.initObjects(SHAPE);
          const trx = await begin(fresh);
          vi.spyOn(trx, 'raw').mockResolvedValue([[{ sv: version }]] as never);
          await expect(fresh.find(T, ALL, skip(trx))).rejects.toMatchObject({
            code: 'NOT_IMPLEMENTED', status: 501, message: expect.stringContaining(version),
          });
          // A lock that waits is still to be had.
          expect(await fresh.find(T, ALL, { transaction: trx, lockRows: true })).toHaveLength(3);
        } finally {
          await endAll();
          await fresh.disconnect();
        }
      });
    }
  });
}

describe.each(['wal', 'delete'] as const)('sqlite, two connections on one file, journal %s: skipLockedRows (#45544)', (journal) => {
  let dir: string;
  let driver: SqlDriver;
  let holder: SqlDriver;
  const busyTimeout = async (trx: Knex.Transaction) => Number(((await trx.raw('PRAGMA busy_timeout')) as Array<{ timeout: number }>)[0]!.timeout);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os45544-'));
    const config = {
      client: 'better-sqlite3', connection: { filename: join(dir, 'db.sqlite') }, useNullAsDefault: true, sqliteJournalMode: journal,
    } as SqlDriverConfig;
    [driver, holder] = [new SqlDriver(config), new SqlDriver(config)];
    for (const each of [driver, holder]) {
      await each.connect();
      await each.initObjects(SHAPE);
    }
    expect(await driver.execute('PRAGMA journal_mode')).toEqual([{ journal_mode: journal }]);
    await reset(driver);
    // So that a refused writer of a case does not wait out its five seconds.
    await holder.execute('PRAGMA busy_timeout = 50');
  });
  afterEach(async () => {
    await endAll();
    await holder.disconnect();
    await driver.disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it('declares the bit', () => expect(driver.supports.skipLockedRows).toBe(true));

  it('answers nothing while another connection writes any row, at once, and goes on after its commit', async () => {
    const other = await begin(holder);
    await holder.update(T, 'a', { status: 'new' }, { transaction: other });

    const trx = await begin(driver);
    // This connection waits five seconds for a lock; the read must not.
    expect(await busyTimeout(trx)).toBe(5000);
    const asked = performance.now();
    expect(await driver.find(T, { where: { id: 'b' } }, skip(trx))).toEqual([]);
    expect(performance.now() - asked).toBeLessThan(1000);
    expect(await busyTimeout(trx)).toBe(5000);

    await holder.commit(other);
    expect(await driver.find(T, ALL, skip(trx))).toMatchObject([{ id: 'a', status: 'new' }, { id: 'b' }, { id: 'c' }]);
    await driver.update(T, 'a', { status: 'mine' }, { transaction: trx });
    await driver.commit(trx);
    expect(await holder.findOne(T, { where: { id: 'a' } })).toMatchObject({ status: 'mine' });
  });

  it('holds the write lock once it answered, so another connection cannot write', async () => {
    const trx = await begin(driver);
    expect(await driver.find(T, { where: { id: 'b' } }, skip(trx))).toHaveLength(1);
    await expect(holder.update(T, 'b', { status: 'third' })).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    await driver.update(T, 'b', { status: 'mine' }, { transaction: trx });
    await driver.commit(trx);
  });

  it('a held read with the option takes the write lock too, whatever its hold', async () => {
    const trx = await begin(driver);
    expect(ids(await driver.rowHoldFor(T, 'keep')!(ALL, { transaction: trx, skipLockedRows: true }))).toEqual(IDS);
    await expect(holder.update(T, 'b', { status: 'third' })).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    await driver.commit(trx);
    const other = await begin(holder);
    await holder.update(T, 'a', { status: 'new' }, { transaction: other });
    expect(await driver.rowHoldFor(T, 'keep')!(ALL, { transaction: await begin(driver), skipLockedRows: true })).toEqual([]);
  });

  it('two such reads at once leave the connection its busy timeout', async () => {
    const other = await begin(holder);
    await holder.update(T, 'a', { status: 'new' }, { transaction: other });
    const trx = await begin(driver);
    expect(await Promise.all([1, 2, 3].map(() => driver.find(T, ALL, skip(trx))))).toEqual([[], [], []]);
    expect(await busyTimeout(trx)).toBe(5000);
  });

  if (journal === 'delete') {
    it('a transaction that read first keeps getting nothing until the writer gives up, and then the lock', async () => {
      const trx = await begin(driver);
      await driver.find(T, ALL, { transaction: trx });
      const other = await begin(holder);
      await holder.update(T, 'a', { status: 'new' }, { transaction: other });
      expect(await driver.find(T, ALL, skip(trx))).toEqual([]);
      // Neither side can finish while the other holds on: the reader keeps the writer from committing.
      await expect(holder.commit(other)).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
      await endHeld(holder, other);
      expect(await driver.find(T, ALL, skip(trx))).toMatchObject([{ status: 'old' }, { status: 'old' }, { status: 'old' }]);
    });
  }

  if (journal === 'wal') {
    it('a transaction that read before another connection\'s commit is refused, LOCK_CONFLICT / 409', async () => {
      const trx = await begin(driver);
      await driver.find(T, ALL, { transaction: trx });
      await holder.update(T, 'a', { status: 'new' });
      await expect(driver.find(T, ALL, skip(trx))).rejects.toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      await driver.rollback(trx);
      expect(await driver.find(T, ALL, skip(await begin(driver)))).toHaveLength(3);
    });
  }
});

describe('skipLockedRows, what is refused before a statement runs (#45544)', () => {
  let driver: SqlDriver;
  beforeAll(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects(SHAPE);
    await reset(driver);
  });
  afterEach(endAll);
  afterAll(() => driver.disconnect());

  it('without lockRows: PRECONDITION_REQUIRED / 428', async () => {
    const trx = await begin(driver);
    for (const options of [{ transaction: trx, skipLockedRows: true }, { transaction: trx, skipLockedRows: true, lockRows: false }]) {
      await expect(driver.find(T, ALL, options)).rejects.toMatchObject({
        code: 'PRECONDITION_REQUIRED', status: 428, message: expect.stringContaining('Pass lockRows with it'),
      });
    }
  });

  it('without a transaction: the answer lockRows gives, PRECONDITION_REQUIRED / 428', async () => {
    const alone = await driver.find(T, ALL, { lockRows: true }).catch((e: Error) => e) as Error;
    expect(alone).toMatchObject({ code: 'PRECONDITION_REQUIRED', status: 428 });
    await expect(driver.find(T, ALL, { lockRows: true, skipLockedRows: true })).rejects.toMatchObject({
      code: 'PRECONDITION_REQUIRED', status: 428, message: alone.message,
    });
  });

  it('answers from a rotated object, whose own name is a view no lock can be taken through', async () => {
    const rotated = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const name = 'os45544_log';
    await rotated.initObjects([{
      ...SHAPE[0]!, name, lifecycle: { class: 'telemetry', storage: { strategy: 'rotation', shards: 3, unit: 'day' } },
    }]);
    expect(await rotated.execute(`select type from sqlite_master where name = '${name}'`)).toEqual([{ type: 'view' }]);
    await rotated.create(name, { id: 'a', status: 'old' });
    expect(ids(await rotated.find(name, ALL, skip(await begin(rotated))))).toEqual(['a']);
    await endAll();
    await rotated.disconnect();
  });

  it.each(['mssql', 'oracledb'])('%s neither declares it nor answers it: NOT_IMPLEMENTED / 501', async (client) => {
    const other = new SqlDriver({ client, connection: {} } as SqlDriverConfig);
    expect(other.supports).toMatchObject({ lockRows: true, skipLockedRows: false });
    await expect(other.find(T, ALL, { transaction: {}, lockRows: true, skipLockedRows: true })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED', status: 501,
    });
  });

  // node-sqlite3 is not installed here and no CockroachDB is measured, so the decision is asked directly.
  it.each([
    ['sqlite3', 'better-sqlite3', true], ['sqlite3', 'wasm-sqlite', true], ['sqlite3', 'sqlite3', false],
    ['postgresql', 'pg', true], ['postgresql', 'pgnative', true], ['postgresql', 'cockroachdb', false], ['mysql', 'mysql2', true], ['mssql', 'mssql', false], ['oracle', 'oracledb', false],
  ])('%s through %s: %s', (dialect, driverName, able) => {
    expect(skipsLockedRows({ client: { dialect, driverName } } as unknown as Knex)).toBe(able);
  });

  it.each([
    ['8.0.46-0ubuntu0.24.04.6', true], ['8.0.1', true], ['8.4.3', true], ['9.1.0', true],
    ['10.6.0-MariaDB', true], ['11.4.2-MariaDB-ubu2404', true],
    ['8.0.0-dmr', false], ['5.7.44-log', false], ['10.5.29-MariaDB-ubu2004', false],
    ['8.0.11-TiDB-v8.5.0', false], ['', false], ['unknown', false], [undefined, false],
  ])('VERSION() %s: %s', (version, able) => expect(mysqlServerSkipsLockedRows(version)).toBe(able));
});
