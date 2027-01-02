// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48587] Where a statement that writes an autonumber counter runs.
 *
 * On Postgres and MySQL, inside a caller's transaction, a small pool of its
 * own. On the caller's transaction the counter row stayed locked until that
 * transaction committed, so people saving records of one series waited for
 * each other's whole save. It cannot be the main pool either: every connection
 * there may be held by a save that is itself waiting for a number, and then
 * none of them ever ends. Here a connection is held for one statement that
 * waits for no other save, so it always comes back.
 *
 * SQLite has one writer, so a second connection would wait for the transaction
 * that is waiting for it: the caller's transaction. Outside a transaction, the
 * main pool on every dialect.
 */

import knex, { type Knex } from 'knex';
import { ClassHeadFacet, withReportedConnectFailure } from './sql-driver-class-head.js';
import { lockConflictRefusal, lockWaitConflict } from './sql-driver-lock-conflict.js';

/**
 * The most connections the counter's pool opens, beside the main pool. Each is
 * held for one short statement and the saves of one series queue on its row
 * anyway, so two are enough; none is kept open when idle.
 */
const AUTONUMBER_POOL_MAX = 2;

/** The counter's pool of each main pool, opened on first use and closed with it. */
const pools = new WeakMap<Knex, Knex>();

/** The connection a counter write takes: see the head of this module. */
export function autonumberConnection(main: Knex, parentTrx?: Knex.Transaction): Knex | Knex.Transaction {
  if (!parentTrx) return main;
  const { dialect, config } = main.client as { dialect: string; config: Knex.Config };
  if (dialect !== 'postgresql' && dialect !== 'mysql') return parentTrx;
  let pool = pools.get(main);
  if (!pool) {
    // The main pool's own configuration, so a statement meets the same session
    // (time zone, type parsers, schema) on either pool.
    pool = withReportedConnectFailure(
      knex({ ...config, pool: { ...config.pool, min: 0, max: AUTONUMBER_POOL_MAX } }),
      dialect === 'postgresql',
    );
    ClassHeadFacet.installQueryTiming.call({ isSqlite: false, knex: pool });
    pools.set(main, pool);
  }
  return pool;
}

/**
 * A counter write, its wait for the row bounded by `waitMs` when it runs on the
 * counter's own pool.
 *
 * A save that waits there holds its own locks where the database cannot see
 * that it waits, so a cycle through the counter would never be broken. No
 * writer of this version holds the row longer than one statement; a server of
 * an earlier version in a rolling upgrade holds it to its commit.
 */
export function boundedCounterWrite<Q extends { timeout(ms: number, options: { cancel: boolean }): Q }>(
  statement: Q,
  on: Knex | Knex.Transaction,
  parentTrx: Knex.Transaction | undefined,
  waitMs: number,
): Q {
  return parentTrx && on !== parentTrx ? statement.timeout(waitMs, { cancel: true }) : statement;
}

/** What a failed counter write answers: a `LOCK_CONFLICT` for a wait that reached its bound or a lock another writer won, else the error itself. */
export function counterWriteRefusal(error: unknown, parentTrx: Knex.Transaction | undefined): unknown {
  const waited = (error as { name?: unknown } | null)?.name === 'KnexTimeoutError' && parentTrx !== undefined;
  return waited ? lockWaitConflict(error) : (lockConflictRefusal(error) ?? error);
}

/**
 * Close the counter's pool of `main`, if one was opened. ⚠️ After `main` has
 * closed: that waits for the saves in flight, and one of them may still ask for
 * a number, which needs this pool or opens it.
 */
export async function closeAutonumberPool(main: Knex): Promise<void> {
  const pool = pools.get(main);
  pools.delete(main);
  await pool?.destroy();
}
