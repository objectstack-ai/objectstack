// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42940] `commit()` resolves only when the database committed.
 *
 * Two ways a transaction ended with nothing stored while `commit()` resolved,
 * so the save above it was answered as a success:
 *
 *  - PostgreSQL aborts the transaction at the first failed statement, even when
 *    the caller catches the error. COMMIT then answers `ROLLBACK`, not an error.
 *  - knex resolves `trx.commit()` when the COMMIT itself is refused.
 *
 * MySQL and SQLite undo only the failed statement, so there the same sequence
 * commits: the matrix below states each dialect's answer.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareUnprovisionedCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { SqlDriver } from './sql-driver.js';

const TABLE = 'commit_outcome';

/** How `commit()` settled, and which rows `observer` finds stored afterwards. */
async function outcome(driver: SqlDriver, trx: unknown, observer = driver): Promise<{ error: any; rows: string[] }> {
  const error = await driver.commit(trx).then(() => null, (e: unknown) => e);
  const rows = await observer.getKnex()(TABLE).select('id').orderBy('id');
  return { error, rows: rows.map((r: { id: string }) => r.id) };
}

function suite(cell: DialectCell) {
  describe(`commit() answers what the database did (${cell.label})`, { timeout: cell.live ? LIVE_CELL_TIMEOUT_MS : undefined }, () => {
    let driver: SqlDriver;

    beforeEach(async () => {
      driver = new SqlDriver(cell.config());
      const knex = driver.getKnex();
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (t) => {
        t.string('id', 40).primary();
        t.string('code', 40).unique();
      });
      await knex(TABLE).insert({ id: 'seed', code: 'DUP' });
    });

    afterEach(async () => {
      await driver.getKnex().schema.dropTableIfExists(TABLE);
      await driver.disconnect();
    });

    it('a clean transaction commits', async () => {
      const trx = await driver.beginTransaction();
      await trx(TABLE).insert({ id: 'a', code: 'A' });
      expect(await outcome(driver, trx)).toEqual({ error: null, rows: ['a', 'seed'] });
    });

    it('a statement failed and its error was caught', async () => {
      const trx = await driver.beginTransaction();
      await trx(TABLE).insert({ id: 'a', code: 'A' });
      await expect(trx(TABLE).insert({ id: 'b', code: 'DUP' })).rejects.toBeDefined();

      const { error, rows } = await outcome(driver, trx);
      if (cell.id === 'pg') {
        expect(error).toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
        expect(rows).toEqual(['seed']);
      } else {
        expect(error).toBeNull();
        expect(rows).toEqual(['a', 'seed']);
      }
    });

    it('the failed statement ran in a savepoint, so the transaction still commits', async () => {
      const trx = await driver.beginTransaction();
      await trx(TABLE).insert({ id: 'a', code: 'A' });
      await expect(trx.transaction((sp) => sp(TABLE).insert({ id: 'b', code: 'DUP' }))).rejects.toBeDefined();
      expect(await outcome(driver, trx)).toEqual({ error: null, rows: ['a', 'seed'] });
    });

    it.skipIf(!cell.live)('the connection died before COMMIT', async () => {
      // The transaction runs on a pool of its own, thrown away after COMMIT.
      // The session dies before the client sees its socket close, and until then
      // the pool hands the dead connection to the next statement: `driver` reads
      // the outcome here and drops the table after the case, so it never holds it.
      const victim = new SqlDriver(cell.config());
      try {
        const trx = await victim.beginTransaction();
        await trx(TABLE).insert({ id: 'a', code: 'A' });
        if (cell.id === 'pg') {
          const { rows } = await trx.raw('select pg_backend_pid() as id');
          await driver.getKnex().raw('select pg_terminate_backend(?)', [rows[0].id]);
        } else {
          const [rows] = await trx.raw('select connection_id() as id');
          await driver.getKnex().raw(`kill ${Number(rows[0].id)}`);
        }
        const { error, rows } = await outcome(victim, trx, driver);
        expect(error).toBeInstanceOf(Error);
        expect(rows).toEqual(['seed']);
      } finally {
        await victim.disconnect();
      }
    });

    it.skipIf(cell.id !== 'pg')('a deferred constraint refused the COMMIT, with the database\'s own code', async () => {
      const knex = driver.getKnex();
      await knex.raw('alter table ?? add column slot int, add constraint commit_outcome_slot unique (slot) deferrable initially deferred', [TABLE]);
      await knex(TABLE).where({ id: 'seed' }).update({ slot: 1 });
      const trx = await driver.beginTransaction();
      await trx(TABLE).insert({ id: 'a', code: 'A', slot: 1 });
      const { error, rows } = await outcome(driver, trx);
      expect(error).toMatchObject({ code: '23505' });
      expect(rows).toEqual(['seed']);
    });
  });
}

for (const cell of DIALECT_CELLS) {
  if (cell.available) suite(cell);
  else declareUnprovisionedCell(cell, 'commit() answers what the database did');
}

describe('a SQLite COMMIT refused with SQLITE_BUSY', () => {
  let dir: string;
  let driver: SqlDriver;
  let reader: SqlDriver;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-commit-outcome-'));
    const filename = join(dir, 'busy.db');
    driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename },
      useNullAsDefault: true,
    });
    await driver.getKnex().raw('pragma busy_timeout = 20');
    await driver.getKnex().raw(`create table ${TABLE} (id text primary key)`);
    await driver.getKnex()(TABLE).insert([{ id: 'one' }, { id: 'two' }]);
    reader = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
  });

  afterEach(async () => {
    await reader.disconnect();
    await driver.disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is an error, and the refused row does not ride on the next transaction', async () => {
    const trx = await driver.beginTransaction();
    await trx(TABLE).insert({ id: 'refused' });
    // Another process mid-read holds the SHARED lock COMMIT must wait out.
    const reading = await reader.getKnex().transaction();
    await reading(TABLE).select('id');
    const error = await driver.commit(trx).then(() => null, (e: unknown) => e);
    await reading.rollback();
    expect(error).toMatchObject({ code: 'SQLITE_BUSY' });

    const next = await driver.beginTransaction();
    await next(TABLE).insert({ id: 'three' });
    expect(await outcome(driver, next)).toEqual({ error: null, rows: ['one', 'three', 'two'] });
  });
});
