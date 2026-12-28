// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25521 cut 3] The transaction doors of `SqlDriver`: `beginTransaction`,
 * `commit`, `rollback`, their deprecated aliases `commitTransaction` and
 * `rollbackTransaction`, and the SQLite single-connection guard
 * `assertBareKnexSafe`. They moved out of `sql-driver.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the `SqlDriver`
 * method of the same name as it stood, re-indented one level and otherwise
 * unedited: the same open-transaction count, the same release on every close,
 * the same guard. Two bodies have changed since the move: `commit` reads the
 * database's answer (see {@link commit}), and `beginTransaction` opens at the
 * isolation level it is asked for (see {@link knexLevelFor}), watches for a
 * statement that costs the whole transaction (see {@link watchTransaction})
 * and keeps its savepoints apart (`sql-driver-savepoint-turns.ts`).
 *
 * `releaseTransaction` did NOT move. Its body deletes from the
 * `openTransactions` set (`this.openTransactions.delete(`), and the series
 * keeps a body with such a site in the class. `commit` and `rollback` reach it
 * through the host, like any other member.
 *
 * ## How the moved bodies reach the class
 *
 * The shape `sql-driver-introspection.ts` (cut 1) and
 * `sql-driver-raw-execution.ts` (cut 2) apply, after #23050. The class keeps
 * every method, because the published `dist/*.d.ts` lists each one's name,
 * docblock and position. `TursoDriver` overrides `beginTransaction`, `commit`
 * and `rollback`, and each override calls `super`. Each body is now one
 * literal of exactly the {@link TransactionHost} members that method reads,
 * plus a `.call`. The five `async` methods are no longer `async`: each returns
 * the moved function's own promise, so a caller awaits the same promise the
 * body settles, with no extra wrapper.
 *
 * `commit`, `rollback`, `releaseTransaction` and `isProductionEnv` go as
 * closures that call them on the driver at call time. So a subclass override
 * is still the one a body reaches: the deprecated `commitTransaction` reaches
 * `TursoDriver`'s refusing `commit`, as it did when it called `this.commit`.
 * A test spy on the instance is reached the same way.
 *
 * The fields `knex`, `openTransactions` and `activeTransactions`, and the
 * getter `isSqlite`, go as GETTERS, so each read happens when the body makes
 * it, as it did on the class (`SqliteWasmDriver` overrides `isSqlite`).
 * `beginTransaction` also WRITES `activeTransactions` (`++`), so its literal
 * carries a setter beside the getter, which writes the field on the driver.
 * Both fields stay on the class: `releaseTransaction` and the tests read them.
 *
 * The bodies read no module-level declaration of `sql-driver.ts`, so nothing
 * gained an `export` there. `index.ts` re-exports nothing from this module, so
 * the published surface does not move.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import type { IsolationLevel } from '@objectstack/spec/shared';
import type { Knex } from 'knex';
import { TRANSACTION_LOST, lockConflictRefusal, lostTransactionConflict } from './sql-driver-lock-conflict.js';
import { keepSavepointsApart, lostBesideSavepoint } from './sql-driver-savepoint-turns.js';
import { statementsGone } from './sqlite-event-loop-turn.js';
import type { SqlDriver } from './sql-driver.js';

/**
 * The `SqlDriver` members the functions below read — every one of them, and
 * no other; each function's `this` is the `Pick` of the members IT reads. Each
 * is typed AS the class member (an indexed access on the class), so a change
 * to a member's signature on the class is a change here too, and naming a
 * member the class does not have is a compile error. See the module header
 * for which members are getters, and for the one that is also written.
 */
export interface TransactionHost {
  activeTransactions: SqlDriver['activeTransactions'];
  commit: SqlDriver['commit'];
  isProductionEnv: SqlDriver['isProductionEnv'];
  readonly isSqlite: SqlDriver['isSqlite'];
  readonly knex: SqlDriver['knex'];
  readonly openTransactions: SqlDriver['openTransactions'];
  releaseTransaction: SqlDriver['releaseTransaction'];
  rollback: SqlDriver['rollback'];
}

/** Each level of the contract in knex's spelling. */
const KNEX_LEVELS: Readonly<Record<IsolationLevel, Knex.IsolationLevels>> = {
  read_uncommitted: 'read uncommitted',
  read_committed: 'read committed',
  repeatable_read: 'repeatable read',
  serializable: 'serializable',
  snapshot: 'snapshot',
};
const ALL_LEVELS = Object.keys(KNEX_LEVELS) as IsolationLevel[];
const STANDARD_LEVELS = ALL_LEVELS.filter((level) => level !== 'snapshot');

/**
 * [#44872] The levels each knex dialect gives, and whether knex is told.
 *
 * Told: PostgreSQL gets the level in its `BEGIN`, MySQL in one statement before
 * it, SQL Server in the request that opens the transaction.
 *
 * Not told, because knex would only log a warning for every transaction:
 *
 *  - SQLite has one behaviour, serializable, which is at least as strict as
 *    every level.
 *  - On Oracle knex cannot set a level. A transaction there runs at read
 *    committed, so what is stricter than that is refused.
 */
const DIALECT_LEVELS: Readonly<Record<string, { gives: readonly IsolationLevel[]; told: boolean }>> = {
  sqlite3: { gives: ALL_LEVELS, told: false },
  oracle: { gives: ['read_uncommitted', 'read_committed'], told: false },
  mssql: { gives: ALL_LEVELS, told: true },
};
const OTHER_DIALECTS = { gives: STANDARD_LEVELS, told: true } as const;

/**
 * The level knex is asked for; `undefined` leaves the database's default.
 *
 * A level this database cannot give is refused before anything is opened: a
 * transaction that quietly ran at another one is what #44872 was.
 */
function knexLevelFor(dialect: string, asked: string | null | undefined): Knex.IsolationLevels | undefined {
  if (asked === undefined || asked === null) return undefined;
  const { gives, told } = DIALECT_LEVELS[dialect] ?? OTHER_DIALECTS;
  const level = gives.find((each) => each === asked);
  if (level === undefined) {
    throw notImplemented(
      `This database cannot run a transaction at the isolation level "${asked}". It gives: ${gives.join(', ')}. ` +
        'Nothing was opened. Ask for one of those, or for none to run at the default of the database.',
    );
  }
  return told ? KNEX_LEVELS[level] : undefined;
}

/** Connections that were asked, and whose row writes MySQL takes at any level. */
const takesRowWrites = new WeakSet<object>();

/**
 * Whether the server's `binlog-do-db` / `binlog-ignore-db` leaves out the
 * database this session is in. MySQL then logs nothing for it and takes its row
 * writes. No variable shows the two settings, and the statement that does asks
 * for the REPLICATION CLIENT privilege: without it the answer here is `false`.
 */
async function binlogSkipsDatabase(trx: Knex.Transaction): Promise<boolean> {
  // MySQL 8.4 took away the first spelling; 8.0 does not know the second.
  for (const statement of ['show master status', 'show binary log status']) {
    try {
      const [[status]] = await trx.raw(statement);
      const [[{ db }]] = await trx.raw('select database() as db');
      const names = (list?: string) => (list ? list.toLowerCase().split(',') : []);
      const only = names(status?.Binlog_Do_DB);
      const lists = (list: string[]) => list.includes(String(db).toLowerCase());
      return only.length > 0 ? !lists(only) : lists(names(status?.Binlog_Ignore_DB));
    } catch {
      // Not this spelling, or not allowed to ask.
    }
  }
  return false;
}

/**
 * [#44872] Refuse a level below repeatable read on a MySQL session that logs
 * its writes as statements.
 *
 * With `binlog_format=STATEMENT` MySQL answers reads at such a level and
 * refuses every row write with error 1665. Left alone, that error would come
 * from the first write, in the middle of a save, and name no setting. So the
 * session is asked once, when its transaction has opened and holds nothing yet.
 * A connection on which no level is asked for is never asked, nor refused.
 *
 * `SHOW VARIABLES` and not `@@…`, because a server that has no such variable
 * then answers no row instead of an error. TiDB is one: it answers `STATEMENT`
 * and no `log_bin`, keeps no such log and takes the write.
 */
async function refuseStatementBinlog(trx: Knex.Transaction, level: Knex.IsolationLevels | undefined): Promise<void> {
  if (trx.client.dialect !== 'mysql' || (level !== 'read committed' && level !== 'read uncommitted')) return;
  const connection: object = await trx.client.acquireConnection();
  if (takesRowWrites.has(connection)) return;
  let rows: Array<{ Variable_name: string; Value: string }>;
  try {
    [rows] = await trx.raw(`show session variables where variable_name in ('binlog_format', 'log_bin', 'sql_log_bin')`);
  } catch (error) {
    await trx.rollback().catch(() => undefined);
    throw error;
  }
  const is = (name: string, value: string) => rows.some((row) => row.Variable_name === name && row.Value.toUpperCase() === value);
  if (!is('binlog_format', 'STATEMENT') || !is('log_bin', 'ON') || is('sql_log_bin', 'OFF') || (await binlogSkipsDatabase(trx))) {
    takesRowWrites.add(connection);
    return;
  }
  await trx.rollback();
  throw notImplemented(
    `This MySQL server is set to binlog_format=STATEMENT and then refuses every row write at the isolation level "${level}". ` +
      'Nothing was written. Set binlog_format to ROW, the default of MySQL, or to MIXED, and reconnect.',
  );
}

/** The answer to a request the contract declares and this database cannot meet. */
function notImplemented(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  return err;
}

/** The body of `SqlDriver#beginTransaction`; the contract's docblock (`IDataDriver.beginTransaction`) says what it owes. */
export async function beginTransaction(
  this: Pick<TransactionHost, 'activeTransactions' | 'knex' | 'openTransactions'>,
  options?: { isolationLevel?: IsolationLevel },
): Promise<Knex.Transaction> {
  const isolationLevel = knexLevelFor(this.knex.client.dialect, options?.isolationLevel);
  const trx = await this.knex.transaction(isolationLevel && { isolationLevel });
  await refuseStatementBinlog(trx, isolationLevel);
  this.openTransactions.add(trx as unknown as object);
  this.activeTransactions++;
  await watchTransaction(trx, options?.isolationLevel ?? undefined);
  keepSavepointsApart(trx);
  return trx;
}

/** What a transaction remembers of the errors its caller may have caught. */
interface TransactionWatch {
  /** The error at which MySQL undid the whole transaction. */
  undoneBy?: unknown;
  /** DDL ended the MySQL transaction, so the rows before it are stored. */
  endedByDdl?: true;
  /** The last error PostgreSQL gave that was not just "this transaction is aborted". */
  failedBy?: unknown;
  /** The level it was opened at, or `undefined` for the session's own. */
  readonly level?: IsolationLevel;
}

const watches = new WeakMap<object, TransactionWatch>();

/**
 * [#42988] Remember the error that cost a transaction everything, for a caller
 * that catches it and carries on.
 *
 * On MySQL such a caller stored half its work: the server undid the
 * transaction, and each later statement then committed by itself. So the
 * connection is guarded ({@link guardMysqlConnection}).
 *
 * PostgreSQL refuses every later statement itself (`25P02`) and stores nothing.
 * Only its answer is put right: when the statement that failed had lost to
 * another transaction, the ones after it say so, and so does `commit`. A
 * savepoint that recovered needs no care here, because then neither `25P02` nor
 * a `ROLLBACK` answer follows from that error.
 */
async function watchTransaction(trx: Knex.Transaction, level: IsolationLevel | undefined): Promise<void> {
  const watch: TransactionWatch = { level };
  watches.set(trx, watch);
  if (trx.client?.dialect === 'mysql') {
    guardMysqlConnection(await trx.client.acquireConnection(), watch);
  } else if (trx.client?.dialect === 'postgresql') {
    // A nested transaction's client passes its events on to this one. knex
    // rejects the statement with what a listener throws.
    trx.client.on('query-error', (error: { code?: unknown } | undefined) => {
      if (error?.code !== '25P02') watch.failedBy = error;
      else if (lockConflictRefusal(watch.failedBy)) throw refusedStatement(watch.failedBy);
    });
  }
}

/**
 * [#45965] The transaction this driver opened that a MySQL handle belongs to, a
 * savepoint's handle too, with the level it was opened at: MySQL does not answer
 * that. `undefined` for a handle opened elsewhere, and after DDL has ended the
 * transaction.
 */
export async function openMysqlTransaction(trx: Knex.Transaction): Promise<{ readonly level?: IsolationLevel } | undefined> {
  // Any other knex would take a connection from the pool here, and nobody would give it back.
  if (!trx.isTransaction) return undefined;
  const watch = guards.get(await trx.client.acquireConnection())?.watch;
  return watch?.endedByDdl ? undefined : watch;
}

/** The error a statement ends in when its transaction is already gone. */
function refusedStatement(lost: unknown): Error {
  const err = new Error('An earlier statement cost this transaction everything, so nothing more runs in it.');
  const code = lockConflictRefusal(lost) ? TRANSACTION_LOST : (lost as { code?: unknown } | undefined)?.code;
  return Object.assign(err, { code, cause: lost });
}

type QueryDone = (error: unknown, result?: { serverStatus?: number }, ...rest: unknown[]) => void;
interface MysqlConnection {
  query(...args: unknown[]): unknown;
}

/** `SERVER_STATUS_IN_TRANS`: the server sends it with the result of every statement that returns no rows. */
const IN_TRANSACTION = 1;
const DATA_STATEMENT = /^\s*\(*\s*(select|insert|update|delete|replace|with)\b/i;

/** The transaction each guarded connection is in. A connection is guarded once and pooled so. */
const guards = new WeakMap<object, { watch?: TransactionWatch }>();

/**
 * Refuse every statement of a MySQL transaction the server has already undone.
 *
 * Which errors undo it is the server's to say, not a list here. Measured on
 * 8.0.46: a deadlock (1213) and a full lock table (1206) do, a lock wait timeout
 * (1205) does only under `innodb_rollback_on_timeout`, and a duplicate key does
 * not. So after any failed statement the server is asked, by the status flag on
 * the answer to `DO 0`. Only a failure costs that round trip.
 *
 * It sits on the connection because everything passes there: a nested
 * transaction has a knex client of its own. Statements go out one at a time,
 * for `mysql2` would otherwise already have queued the ones a caller issued
 * together with the failing one, and those too would commit by themselves.
 *
 * DDL commits a MySQL transaction, on success and mostly on failure too. Rows
 * written before it are then stored, so nothing here may say they are not: from
 * there on, what follows behaves as it always did.
 */
function guardMysqlConnection(connection: MysqlConnection, watch: TransactionWatch): void {
  const known = guards.get(connection);
  if (known) {
    known.watch = watch;
    return;
  }
  const guard: { watch?: TransactionWatch } = { watch };
  guards.set(connection, guard);
  const send = connection.query.bind(connection);
  let turn: Promise<void> = Promise.resolve();

  connection.query = (...args: unknown[]): unknown => {
    const mine = guard.watch;
    const done = args[2] as QueryDone | undefined;
    if (!mine) return send(...args);
    if (typeof done !== 'function') {
      // A streamed read, whose result is the return value.
      if (mine.undoneBy !== undefined) throw refusedStatement(mine.undoneBy);
      return send(...args);
    }
    const sql = String((args[0] as { sql?: unknown } | undefined)?.sql ?? args[0]);
    if (/^\s*(commit|rollback)\s*;?\s*$/i.test(sql)) guard.watch = undefined;

    const run = (settle: QueryDone): void => {
      // ROLLBACK always goes out, also to a savepoint: it stores nothing.
      if (mine.undoneBy !== undefined && !/^\s*rollback\b/i.test(sql)) {
        settle(refusedStatement(mine.undoneBy));
        return;
      }
      const stillOpen = (status: number | undefined): boolean => status === undefined || (status & IN_TRANSACTION) !== 0;
      send(args[0], args[1], (error: unknown, result?: { serverStatus?: number }, ...rest: unknown[]) => {
        if (!error && !stillOpen(result?.serverStatus)) mine.endedByDdl = true;
        if (!error || mine.endedByDdl || mine.undoneBy !== undefined) {
          settle(error, result, ...rest);
          return;
        }
        send('DO 0', (_unasked: unknown, status?: { serverStatus?: number }) => {
          if (!stillOpen(status?.serverStatus)) {
            if (DATA_STATEMENT.test(sql)) mine.undoneBy = error;
            else mine.endedByDdl = true;
          }
          settle(error);
        });
      });
    };
    turn = turn.then(
      () =>
        new Promise<void>((next) => {
          const settle: QueryDone = (...answer) => {
            next();
            done(...answer);
          };
          try {
            run(settle);
          } catch (error) {
            settle(error);
          }
        }),
    );
    return undefined;
  };
}

/** The body of `SqlDriver#assertBareKnexSafe`; the method's docblock there is its contract. */
export function assertBareKnexSafe(this: Pick<TransactionHost, 'activeTransactions' | 'isProductionEnv' | 'isSqlite'>, op: string): void {
  if (this.isProductionEnv()) return;
  if (!this.isSqlite) return;
  if (this.activeTransactions === 0) return;
  throw new Error(
    `[driver-sql] refusing to run '${op}' on a fresh pooled connection while a ` +
      `transaction is open: SQLite's pool has a single connection, so acquiring a ` +
      `second one would dead-lock (surfacing later as "Knex: Timeout acquiring a ` +
      `connection"). Bind this operation to the active transaction instead of using ` +
      `this.knex.`,
  );
}

/**
 * The database kept nothing of this transaction, so its COMMIT stored nothing.
 *
 * MySQL undid it at a failed statement (see {@link guardMysqlConnection}).
 * PostgreSQL aborts a transaction once a statement fails inside it, whether or
 * not the caller caught that error; COMMIT then rolls everything back, answers
 * the command tag `ROLLBACK` and raises nothing.
 *
 * If the failed statement had lost to another transaction, that is a conflict
 * the caller can send again. Otherwise `DATABASE_ERROR` / 500, as for every
 * fault this driver cannot attribute to the request: the statement that failed
 * was refused earlier, to a caller that caught it, so all this door knows is
 * that nothing was stored.
 */
function commitRolledBackError(failed: unknown): Error {
  const conflict = lostTransactionConflict(failed);
  if (conflict) return conflict;
  const err = new Error(
    'The database rolled this transaction back instead of committing it, so nothing written inside it was ' +
      'stored. A statement inside the transaction had failed and its error was caught; the database then keeps ' +
      'none of the transaction. Let that error end the transaction, or run the statement that may fail outside it.',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.DATABASE_ERROR;
  err.status = 500;
  return err;
}

/** What a SQLite connection offers, synchronously, on `better-sqlite3` and `libsql`. */
interface SqliteConnectionFace {
  readonly inTransaction?: unknown;
  exec?: (sql: string) => unknown;
}

/**
 * The body of `SqlDriver#commit`; the method's docblock there is its contract.
 *
 * It resolves only when the database committed. `await trx.commit()` alone does
 * not say so, on two counts measured on knex 3.3:
 *
 *  - knex catches a COMMIT the database refused (a deferred constraint, a lost
 *    connection, SQLite's `SQLITE_BUSY`) and resolves `commit()` anyway. The
 *    refusal reaches only the handle's `executionPromise`, so that is awaited
 *    too, and the database's own error is thrown as it came, like any refused
 *    write's.
 *  - PostgreSQL does not refuse the COMMIT of an aborted transaction; it answers
 *    `ROLLBACK`. The answer's command tag is read for that.
 *
 * On MySQL the COMMIT of a transaction the server has undone is not sent; the
 * connection's guard refuses it like any other statement. Nor is it sent when a
 * savepoint rolled back over a write of other code ({@link lostBesideSavepoint}).
 *
 * A SQLite COMMIT refused with `SQLITE_BUSY` leaves the transaction OPEN on the
 * connection. knex hands that connection to the next caller, whose own commit
 * would store the rows refused here. So the connection is rolled back inside
 * the failure event, before knex settles the transaction and releases it.
 */
export async function commit(this: Pick<TransactionHost, 'releaseTransaction'>, transaction: unknown): Promise<void> {
  const watch = watches.get(transaction as object);
  try {
    const trx = transaction as Knex.Transaction;
    await statementsGone(trx);
    const lost = lostBesideSavepoint(trx);
    if (lost) {
      await trx.rollback();
      throw lost;
    }
    const connection: SqliteConnectionFace | undefined = await trx.client?.acquireConnection?.();
    trx.client?.once?.('query-error', () => {
      if (connection?.inTransaction === true) connection.exec?.('ROLLBACK');
    });
    const answer = (await trx.commit()) as { response?: { command?: unknown } } | undefined;
    await trx.executionPromise;
    if (answer?.response?.command === 'ROLLBACK') throw commitRolledBackError(watch?.failedBy);
  } catch (error) {
    if (watch?.undoneBy !== undefined) throw commitRolledBackError(watch.undoneBy);
    // [#42843] A `SERIALIZABLE` transaction can lose at its COMMIT.
    throw lockConflictRefusal(error) ?? error;
  } finally {
    this.releaseTransaction(transaction);
  }
}

/** The body of `SqlDriver#rollback`; the method's docblock there is its contract. */
export async function rollback(this: Pick<TransactionHost, 'releaseTransaction'>, transaction: unknown): Promise<void> {
  try {
    await statementsGone(transaction);
    await (transaction as Knex.Transaction).rollback();
  } finally {
    this.releaseTransaction(transaction);
  }
}

/** The body of `SqlDriver#commitTransaction`; the method's docblock there is its contract. */
export async function commitTransaction(this: Pick<TransactionHost, 'commit'>, trx: Knex.Transaction): Promise<void> {
  await this.commit(trx);
}

/** The body of `SqlDriver#rollbackTransaction`; the method's docblock there is its contract. */
export async function rollbackTransaction(this: Pick<TransactionHost, 'rollback'>, trx: Knex.Transaction): Promise<void> {
  await this.rollback(trx);
}
