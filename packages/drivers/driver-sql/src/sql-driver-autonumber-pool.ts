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

import { knex, type Knex } from 'knex';
import { ClassHeadFacet, withReportedConnectFailure } from './sql-driver-class-head.js';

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

/** Close the counter's pool of `main`, if one was opened. */
export async function closeAutonumberPool(main: Knex): Promise<void> {
  const pool = pools.get(main);
  pools.delete(main);
  await pool?.destroy();
}
