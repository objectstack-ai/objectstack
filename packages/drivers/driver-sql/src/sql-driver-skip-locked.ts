// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [`DriverOptions.skipLockedRows`] A locked read that does not wait: what a
 * `find()` has to establish BEFORE its statement runs, per database. The
 * statement itself is `SKIP LOCKED` on PostgreSQL and MySQL, added where the
 * lock is (`lockRowsIfAsked` in `sql-driver-read-statement.ts`).
 *
 * Every answer here is one of three: the read may run and its rows will be
 * locked, everything is held and the read answers no row, or the request is
 * refused. ⛔ Never a fourth: a database that would wait, or that would answer
 * rows it did not lock, is refused and not run.
 *
 * - **PostgreSQL**: nothing to establish; every supported server has the clause.
 *   Another server that speaks PostgreSQL's protocol is not measured: knex's
 *   own CockroachDB client is refused, one reached through `pg` is not told apart.
 * - **MySQL family**: the SERVER decides (`mysql-server-identity.ts`). MySQL
 *   before 8.0.1 and MariaDB before 10.6 answer the clause with a syntax error.
 *   TiDB is the reason a version is read at all: it accepts the clause and
 *   ignores it, so another transaction's row comes back looking locked while
 *   nothing is (measured on v8.5.0).
 * - **SQLite**: one lock for the whole file and no row locks. The read takes
 *   that lock first, without waiting ({@link takeSqliteWriteLock}). Through
 *   better-sqlite3 and sql.js only: node-sqlite3 has no way to ask without
 *   waiting out its busy timeout, so it is refused.
 * - **SQL Server and Oracle**: refused. Both can skip a locked row, but knex
 *   compiles it for neither and neither is measured here.
 *
 * The module imports `sql-driver.ts` for types only, so the two form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { Knex } from 'knex';
import { isMariaDbServerVersion } from './mysql-column-restatement.js';
import { knownMysqlServer, readMysqlServer, type MysqlServerIdentity, type MysqlServerProduct } from './mysql-server-identity.js';
import type { CrudHost } from './sql-driver-crud.js';

function refusal(code: 'LOCK_CONFLICT' | 'NOT_IMPLEMENTED' | 'PRECONDITION_REQUIRED', status: number, message: string, cause?: unknown): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum[code];
  err.status = status;
  if (cause !== undefined) {
    Object.defineProperty(err, 'cause', { value: cause, enumerable: false, writable: true, configurable: true });
  }
  return err;
}

/** The answer to a lock request that names no transaction, with or without the skip. */
export function lockOutsideTransactionRefusal(object: string): Error {
  return refusal('PRECONDITION_REQUIRED', 428,
    `Cannot lock the rows of "${object}" outside a transaction: a row lock is held until the transaction ` +
      'ends, and this read runs in none. Pass the open transaction with lockRows, or drop lockRows.');
}

function cannotSkipRefusal(object: string, database: string): Error {
  return refusal('NOT_IMPLEMENTED', 501,
    `Cannot skip the locked rows of "${object}": ${database} is not a database this driver can read that way, ` +
      'so the read would wait, or answer rows that are not locked. Drop skipLockedRows to wait for the lock.');
}

/**
 * Whether the server behind this `VERSION()` answer runs `SKIP LOCKED`: MySQL
 * from 8.0.1, MariaDB from 10.6. An answer that names no version, and TiDB
 * (`8.0.11-TiDB-v8.5.0`, which passes for MySQL 8.0), are `false`.
 */
export function mysqlServerSkipsLockedRows(version: unknown): boolean {
  if (typeof version !== 'string' || /tidb/i.test(version)) return false;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!m) return false;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const since = isMariaDbServerVersion(version) ? [10, 6, 0] : [8, 0, 1];
  return (major - since[0]! || minor - since[1]! || patch - since[2]!) >= 0;
}

/** `SqlDriver#serverProduct`: which product answers a MySQL client, once `connect()` has asked. */
export function serverProductOf(knex: Knex): MysqlServerProduct | undefined {
  return knownMysqlServer(knex)?.product;
}

/** `SqlDriver#serverWindowFunctions`: `false` once a MySQL client's server refused a window function at `connect()`. */
export function serverHasWindowFunctions(knex: Knex): boolean {
  return knownMysqlServer(knex)?.windowFunctions !== false;
}

/** Whether this server skips held rows: its version does, and it is no product that only claims the version. */
function serverSkips({ product, version }: MysqlServerIdentity): boolean {
  return product !== 'other' && mysqlServerSkipsLockedRows(version);
}

/** The part of a knex instance that says which database and which binding it drives. */
type KnexDialect = { client?: { dialect?: string; driverName?: string } };

/** The SQLite bindings whose write lock can be asked for without waiting: better-sqlite3, and sql.js, which has no second connection. */
const SQLITE_BINDINGS: ReadonlySet<string | undefined> = new Set(['better-sqlite3', 'wasm-sqlite']);

/**
 * `supports.skipLockedRows` of a driver on this knex. On MySQL it speaks for the
 * server once `connect()` has read which one it is, and for the driver before.
 */
export function skipsLockedRows(knex: Knex): boolean {
  const { dialect, driverName } = (knex as KnexDialect).client ?? {};
  if (dialect === 'mysql') {
    const server = knownMysqlServer(knex);
    return server === undefined || serverSkips(server);
  }
  return (dialect === 'postgresql' && driverName !== 'cockroachdb') || (dialect === 'sqlite3' && SQLITE_BINDINGS.has(driverName));
}

/** The part of a better-sqlite3 `Database` the step below drives. */
interface SyncSqliteConnection {
  prepare(sql: string): { run(...bindings: unknown[]): unknown };
  pragma(source: string, options?: { simple: boolean }): unknown;
}

/**
 * Take the write lock of the SQLite file for this transaction, now or not at
 * all: `true` when the transaction holds it, `false` when another connection
 * does. A delete that matches nothing takes it (triggers are per row, so none
 * runs), and the transaction stays usable after a refusal.
 *
 * Without this step the skip would be a promise SQLite breaks: a plain read
 * answers the rows as they were before the other connection's commit, and the
 * transaction's own next write is then refused.
 *
 * On better-sqlite3 the connection's busy timeout is 0 for that one statement.
 * ⚠️ Synchronously, on the binding: as three awaited statements, two reads at
 * once in one transaction could each restore the other's 0, and every later
 * write on the connection would stop waiting. sql.js has no such setting and
 * nobody to wait for: its statement runs through knex.
 *
 * A transaction that read before another connection's commit can never write
 * again (`SQLITE_BUSY_SNAPSHOT`, WAL mode): no later read of it would find the
 * lock free, so it is told to start anew, `LOCK_CONFLICT` / 409.
 */
async function takeSqliteWriteLock(noRow: Knex.QueryBuilder, object: string, trx: Knex.Transaction): Promise<boolean> {
  try {
    const db = await (trx.client as { acquireConnection(): Promise<Partial<SyncSqliteConnection>> }).acquireConnection();
    if (typeof db?.pragma !== 'function' || typeof db.prepare !== 'function') {
      await noRow;
      return true;
    }
    const { sql, bindings } = noRow.toSQL().toNative();
    const statement = db.prepare(sql);
    const waits = Number(db.pragma('busy_timeout', { simple: true }));
    db.pragma('busy_timeout = 0');
    try {
      statement.run(...bindings);
    } finally {
      db.pragma(`busy_timeout = ${waits}`);
    }
    return true;
  } catch (error) {
    const code = String((error as { code?: unknown } | null | undefined)?.code ?? '');
    if (code === 'SQLITE_BUSY_SNAPSHOT') {
      throw refusal('LOCK_CONFLICT', 409,
        `Cannot lock the rows of "${object}": another connection changed the database after this transaction ` +
          'first read it. Nothing was locked; the whole operation can be sent again in a new transaction.', error);
    }
    if (code === 'SQLITE_BUSY' || code.startsWith('SQLITE_BUSY_')) return false;
    throw error;
  }
}

/**
 * Establish that a `find()` asking for `skipLockedRows` can keep it. `false`:
 * everything it could answer is held, so it answers no row and its statement
 * is not run. Throws the refusals the module header lists, and
 * `PRECONDITION_REQUIRED` / 428 for a request with no `lockRows` or no
 * `transaction`: without them there is no lock to skip.
 */
export async function lockableWithoutWaiting(
  this: Pick<CrudHost, 'applyTenantScope' | 'backendStatementFault' | 'getBuilder' | 'knex' | 'rotationWriteTarget'>,
  object: string,
  options: DriverOptions,
): Promise<boolean> {
  if (options.lockRows !== true) {
    throw refusal('PRECONDITION_REQUIRED', 428,
      `Cannot skip the locked rows of "${object}" on a read that locks none: skipLockedRows says what a locked ` +
        'read does with a row another transaction holds. Pass lockRows with it, or drop skipLockedRows.');
  }
  const trx = options.transaction as Knex.Transaction | undefined;
  if (!trx) throw lockOutsideTransactionRefusal(object);
  // An ended transaction can lock nothing; its statement gets knex's own answer.
  if (trx.isCompleted?.()) return true;

  const { dialect, driverName } = (this.knex as KnexDialect).client ?? {};
  if (dialect === 'mysql') {
    const server = knownMysqlServer(this.knex) ?? await readMysqlServer(this.knex, trx);
    if (!serverSkips(server)) throw cannotSkipRefusal(object, `the server (version ${server.version || 'unknown'})`);
    return true;
  }
  if (!skipsLockedRows(this.knex)) throw cannotSkipRefusal(object, dialect === driverName || !driverName ? dialect ?? 'this database' : `${dialect} through ${driverName}`);
  if (dialect === 'postgresql') return true;
  // A rotated object's own name is a view over its shards, which no delete takes.
  const noRow = this.getBuilder(this.rotationWriteTarget(object) ?? object, options).whereRaw('0');
  this.applyTenantScope(noRow, object, options);
  try {
    return await takeSqliteWriteLock(noRow.delete(), object, trx);
  } catch (error) {
    if ((error as { code?: unknown }).code === StandardErrorCode.enum.LOCK_CONFLICT) throw error;
    throw this.backendStatementFault(object, error);
  }
}
