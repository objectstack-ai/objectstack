// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45965] Which server answers a MySQL client: its version, and whether it is
 * MySQL itself. One client and one dialect name serve MySQL, MariaDB, TiDB and
 * others, and they do not lock alike, so what rests on the order of locks asks
 * here and not the dialect name.
 *
 * Read once at each `connect()`, and by the first read that skips held rows on a
 * driver nobody connected (`sql-driver-skip-locked.ts`). A `connect()` that loses
 * the server here fails as one that cannot reach it does: a driver that went on
 * without the answer would say otherwise than the next instance on the same
 * database. A server that refuses the question has answered it: it is `other`.
 *
 * `@@version_comment` is read beside `VERSION()` because TiDB can be configured to
 * answer any version, and still names itself there.
 */

import type { Knex } from 'knex';
import { isMariaDbServerVersion } from './mysql-column-restatement.js';

/** `other`: a server that speaks MySQL's protocol and names itself something else, or names nothing. */
export type MysqlServerProduct = 'mysql' | 'mariadb' | 'other';

export interface MysqlServerIdentity {
  /** The answer of `VERSION()`, as given. */
  readonly version: string;
  readonly product: MysqlServerProduct;
  /** Does it compute a window function? MySQL before 8.0 and MariaDB before 10.2 do not. */
  readonly windowFunctions: boolean;
}

/** Products that answer a MySQL version and are not MySQL. */
const OTHER_PRODUCTS = /tidb|vitess|planetscale|oceanbase|singlestore|memsql|doris|starrocks/i;

/** The product behind these two answers. */
export function mysqlServerProduct(version: unknown, comment?: unknown): MysqlServerProduct {
  const named = `${version ?? ''} ${comment ?? ''}`;
  if (OTHER_PRODUCTS.test(named)) return 'other';
  if (isMariaDbServerVersion(named)) return 'mariadb';
  return typeof version === 'string' && /^\d+\.\d+\.\d+/.test(version.trim()) ? 'mysql' : 'other';
}

/** Did the server itself refuse the statement? A connection it closed (SQLSTATE class 08) is no answer. */
function refusedByServer(error: unknown): boolean {
  const state = (error as { sqlState?: unknown } | null | undefined)?.sqlState;
  return typeof state === 'string' && state !== '' && !state.startsWith('08');
}

/** One server per driver, so per knex. */
const identities = new WeakMap<object, MysqlServerIdentity>();

/** What was read of the server behind this knex, if anything was. */
export function knownMysqlServer(knex: Knex): MysqlServerIdentity | undefined {
  return identities.get(knex);
}

/**
 * Ask the server, on `on` where a transaction's own connection has to be used: a
 * second one could be a wait for the pool. Reads no table, so it takes no snapshot.
 *
 * [#47173] Window functions are asked for by running one, not read off the version:
 * TiDB answers a MySQL 5.7 version and has them.
 */
export async function readMysqlServer(knex: Knex, on: Pick<Knex, 'raw'> = knex): Promise<MysqlServerIdentity> {
  let row: { sv?: unknown; vc?: unknown } | undefined;
  try {
    row = (await on.raw('select version() as sv, @@version_comment as vc'))?.[0]?.[0];
  } catch (error) {
    if (!refusedByServer(error)) throw error;
  }
  let windowFunctions = true;
  try {
    await on.raw('select count(*) over () as n from (select 1 as x) as t');
  } catch (error) {
    if (!refusedByServer(error)) throw error;
    windowFunctions = false;
  }
  const version = String(row?.sv ?? '');
  const identity: MysqlServerIdentity = { version, product: mysqlServerProduct(version, row?.vc), windowFunctions };
  identities.set(knex, identity);
  return identity;
}
