// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A named database session lock: a Postgres advisory lock or a MySQL
 * `GET_LOCK`, on a connection of its own outside the driver's pool. Two named
 * locks ride on it, each with its own name and key:
 *
 *  - the schema-migration lock (`schema-migration-lock.ts`), one migrator per
 *    database at a time (#31598, #31715);
 *  - the audit seal lock (`@objectstack/plugin-audit`, ADR-0154 D3 as amended
 *    by seat ruling 6885005594), so a sealer pass and an
 *    `os migrate audit-* --apply` run never work on a sealed object at once.
 *
 * [ADR-0154 D3 amended] It lives HERE, below both callers, because the second
 * lock follows the first one's pattern exactly and ⛔ the dialect statements
 * are never copied: one module says how a session lock is taken, waited for,
 * probed and released on each dialect, and each named lock says only its name,
 * its wait and its words.
 *
 * Its own module, importing nothing but `node:crypto`, so the pins on it load
 * the lock and not the engine around it.
 */
import { createHash, randomUUID } from 'node:crypto';

/**
 * The Postgres advisory-lock key of a lock named `name`: the first 8 bytes of
 * SHA-256 of the name, as the signed 64-bit integer `pg_advisory_lock(bigint)`
 * takes. In `pg_locks` it appears with `locktype = 'advisory'`, its high 32
 * bits as `classid` and its low 32 as `objid`. A string, so no JavaScript
 * number rounds it on the way to the bind.
 *
 * ⛔ Never derived from anything but the name: every version that takes a lock
 * must take the SAME one, or an old and a new process run side by side. The
 * database is no part of it because an advisory lock is database-wide already;
 * MySQL, where a lock name is server-wide, adds it to the name
 * ({@link databaseSessionLockMysqlName}).
 */
export function databaseSessionLockPgKey(name: string): string {
  return BigInt.asIntN(64, BigInt(`0x${createHash('sha256').update(name).digest('hex').slice(0, 16)}`)).toString();
}

/**
 * The MySQL `GET_LOCK` name of the lock `name` on one database: `name`, a colon
 * and the first 32 hex digits of SHA-256 of the database's name. A `GET_LOCK`
 * name is server-wide, so a lock that guards one database has to name it
 * ({@link DatabaseSessionLockRunOptions.perDatabase}).
 *
 * A digest, not the name itself: MySQL refuses a lock name past 64 characters
 * and a database name alone may be 64, and it compares lock names without
 * case while a server on a case-sensitive file system keeps `App` and `app`
 * apart. `name` may be up to 31 characters.
 *
 * `database` is the name as the server folds it: in lower case where
 * `lower_case_table_names` is not 0, as `scopeToDatabase` asks for it. A tool
 * that passes another spelling there computes a name no session holds.
 *
 * ⛔ Never derived from anything else: every process on one database must
 * arrive at the same name.
 */
export function databaseSessionLockMysqlName(name: string, database: string): string {
  return `${name}:${createHash('sha256').update(database).digest('hex').slice(0, 32)}`;
}

/** The slice of knex the lock uses, typed structurally. */
interface LockKnex {
  client: {
    acquireRawConnection(): Promise<unknown>;
    destroyRawConnection(connection: unknown): Promise<void>;
  };
  raw(sql: string, bindings?: readonly unknown[]): { connection(connection: unknown): Promise<unknown> };
}

/**
 * A held database session lock. `release()` is idempotent, never throws, and
 * never waits on a stalled session past {@link DATABASE_SESSION_LOCK_ANSWER_MS}
 * for its unlock, nor past it again for its close.
 */
export interface DatabaseSessionLock {
  release(): Promise<void>;
  /**
   * Whether the lock still stands: its session answers a probe on the very
   * connection it was taken on. A session that ended — a dropped connection,
   * a terminated backend — took the lock with it, so a probe that fails reads
   * `false`, never throws. A probe the session does not answer within
   * {@link DATABASE_SESSION_LOCK_ANSWER_MS} reads `false` too, and from then on
   * the session is never probed again. Always `false` after `release()`.
   */
  isHeld(): Promise<boolean>;
}

/**
 * How long a lock's session gets to answer each statement it is sent before it
 * is read as stalled: on the HOLD side each step of a holder's check and finish
 * — the liveness probe ({@link DatabaseSessionLock.isHeld}), the unlock
 * statement, and the close of the raw connection — and on the ACQUIRE side
 * each statement sent to take the lock — the question which database the
 * session is on ({@link DatabaseSessionLockRunOptions.perDatabase}), the run's marker, the try, the check
 * that the run already holds the lock there, and Postgres's `lock_timeout`
 * setting. The blocking wait gets the caller's wait on top of it
 * ({@link acquireDatabaseSessionLock}).
 *
 * A connection stalled half-open — no reply and no reset — never FAILS a
 * statement: it never answers at all, and a caller that waits on it waits for
 * good (a sealer pass taking or checking its lock, an `os migrate audit-*
 * --apply` run's start or finish, a migrator's start or release). A session
 * that has not answered in this long is one no caller can count on, so it is
 * read as gone. Held: the probe answers `false` (the lock is lost), the release
 * stops waiting for its unlock and closes the connection, and the close stops
 * waiting too — the database ends the session, and the lock with it, once the
 * connection finally dies. Being taken: the lock is NOT taken, the session is
 * closed, and the taker throws a line naming the lock's session and the
 * statement it left unanswered — never read as free, and never as held by
 * another session. A live session answers each statement in milliseconds.
 *
 * Every lock is bounded alike, the schema-migration lock included; no
 * statement either lock runs changes, and a live session waits exactly as long
 * as before.
 */
export const DATABASE_SESSION_LOCK_ANSWER_MS = 10_000;

/** What {@link withinAnswerTime} answers for a step the session did not answer in time. */
const STALLED = Symbol('stalled');

/** The longest delay a timer keeps: one past it fires at once (Node's 32-bit signed delay). */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * `step`'s own outcome, or {@link STALLED} once `ms` (by default
 * {@link DATABASE_SESSION_LOCK_ANSWER_MS}) pass without it settling. Its timer
 * is cleared as soon as either settles, so it never outlives the step. A bound
 * past the longest delay a timer keeps is held to it, never fired at once.
 */
async function withinAnswerTime<T>(step: Promise<T>, ms: number = DATABASE_SESSION_LOCK_ANSWER_MS): Promise<T | typeof STALLED> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<typeof STALLED>((resolve) => {
    timer = setTimeout(() => resolve(STALLED), Math.min(ms, MAX_TIMER_MS));
  });
  try {
    return await Promise.race([step, stalled]);
  } finally {
    clearTimeout(timer);
  }
}

/** What a lock guards and what its run already holds, for {@link tryDatabaseSessionLock} and {@link acquireDatabaseSessionLock} alike. */
export interface DatabaseSessionLockRunOptions {
  /**
   * The lock guards ONE database, not every database that shares its server.
   * It changes MySQL only, where a `GET_LOCK` name is server-wide: the lock is
   * taken under {@link databaseSessionLockMysqlName}, so sessions on two
   * databases never exclude each other, for one more statement (the session
   * asks which database it is on). A Postgres advisory lock is database-wide
   * already, and its key does not change.
   *
   * ⛔ Every taker of one lock passes the same answer, the one that tries and
   * the one that waits alike: with and without it are two names on MySQL, and
   * two names exclude nothing.
   */
  readonly perDatabase?: boolean;
  /**
   * The locks of the same name this run already holds on other datasources,
   * each taken with this option too. Passing it — empty for the run's first —
   * marks the new session as the run's, so that a later lock of the run can
   * tell it from another holder.
   *
   * Two datasources can reach one lock: a Postgres advisory lock is
   * database-wide and a MySQL `GET_LOCK` name server-wide, so two datasources
   * on one database, or, without {@link perDatabase}, on two databases of one
   * MySQL server, share the lock while each opens its own session. Without this, the run's second
   * session finds the lock held — by the run's first — and the run contends
   * with itself for good. With it, a lock found held is first checked against
   * these: when one of them holds it in the same namespace, the new session is
   * closed and THAT lock is answered, the database already being under it.
   * The check proves the namespace and never guesses it (see `heldAmong`), so
   * a holder it cannot prove its own is contention, as before.
   */
  readonly ownLocks?: readonly DatabaseSessionLock[];
}

/**
 * The marker a session of a run holds beside its named lock: a second session
 * lock under a name no other session can know. Seen held from another
 * session, it proves that session shares the marked session's namespace.
 */
interface LockMarker {
  readonly name: string;
  readonly pgKey: string;
}

/** The marker of each lock taken with {@link DatabaseSessionLockRunOptions.ownLocks}. */
const markers = new WeakMap<DatabaseSessionLock, LockMarker>();

/** A Postgres key's `classid` and `objid` in `pg_locks`: its high and low 32 bits, unsigned. */
function pgLockHalves(pgKey: string): [string, string] {
  const unsigned = BigInt.asUintN(64, BigInt(pgKey));
  return [(unsigned >> 32n).toString(), (unsigned & 0xffffffffn).toString()];
}

/**
 * Whether the session that holds a marker (its key's two halves, granted in
 * the CURRENT database) also holds the named lock (its two halves) there.
 */
const PG_HELD_BY_MARKED =
  'select exists (select 1 from pg_locks m join pg_locks l on l.pid = m.pid and l.database = m.database ' +
  "where m.locktype = 'advisory' and m.granted and m.objsubid = 1 " +
  'and m.database = (select oid from pg_database where datname = current_database()) ' +
  'and m.classid::bigint = ?::bigint and m.objid::bigint = ?::bigint ' +
  "and l.locktype = 'advisory' and l.granted and l.objsubid = 1 " +
  'and l.classid::bigint = ?::bigint and l.objid::bigint = ?::bigint) as seen';

/** The same on MySQL, server-wide: the connection holding the marker holds the named lock (`NULL` when either is free). */
const MYSQL_HELD_BY_MARKED = 'select IS_USED_LOCK(?) = IS_USED_LOCK(?) as seen';

/** The single row a lock statement answers, whichever client shaped the result. */
function lockRow(result: unknown): Record<string, unknown> | undefined {
  // pg answers `{ rows }`; mysql2 answers `[rows, fields]`.
  const rows = Array.isArray(result) ? result[0] : (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
}

/**
 * The line a taker throws when its lock's session left `step` unanswered for
 * `ms`: it names the stalled connection — the session this process opened for
 * the lock `name`, on its own connection outside the pool — and the statement
 * it never answered, and says the lock was not taken. No statement text rides
 * along, so a log line that quotes it carries no binding.
 */
function stalledWhileTaking(pg: boolean, name: string, step: string, ms: number): Error {
  return new Error(
    `The ${pg ? 'Postgres' : 'MySQL'} session opened to take the lock '${name}' stopped answering: ${step} had no ` +
      `answer after ${ms} ms, so its connection is stalled (no reply and no reset). The lock was NOT taken, the ` +
      'session was closed, and nothing ran under the lock. Check the connection to that database, then try again.',
  );
}

/** A session opened for a lock named `name` on a Postgres or MySQL database. */
interface LockSession {
  readonly pg: boolean;
  /**
   * Narrow the lock to the session's own database, before any statement that
   * names it, and answer the name it then goes by. Postgres runs no statement:
   * an advisory lock is the database's already. MySQL asks the server which
   * database the session is on and takes {@link databaseSessionLockMysqlName}.
   */
  scopeToDatabase(): Promise<string>;
  /**
   * Send one statement of the TAKING of the lock, bounded: a session that has
   * not answered it within `ms` ({@link DATABASE_SESSION_LOCK_ANSWER_MS} by
   * default) is stalled, and this throws the line naming the lock's session
   * and `step`, the statement it left unanswered. The caller closes the
   * session; the lock is not taken.
   */
  answer(step: string, sql: string, bindings: readonly unknown[], ms?: number): Promise<Record<string, unknown> | undefined>;
  close(): Promise<void>;
  /** Try once, without waiting. */
  tryLock(): Promise<boolean>;
  /**
   * Take this session's marker, BEFORE its named lock: a MySQL older than
   * 5.7.5 keeps one `GET_LOCK` per session and lets the earlier go, so there
   * the marker is the one dropped — the run then reads its own lock as
   * contention, as without markers — and never the named lock. `null` when
   * the marker could not be taken; the lock is then simply unmarked.
   */
  mark(): Promise<LockMarker | null>;
  /** The lock of `own` whose session this session sees holding the named lock here: it already covers this namespace. */
  heldAmong(own: readonly DatabaseSessionLock[]): Promise<DatabaseSessionLock | undefined>;
  held(marker: LockMarker | null): DatabaseSessionLock;
}

/**
 * Open a session for the lock named `requested` on `driver`'s database, or `null`
 * when the lock does not apply there. Postgres and MySQL, by the driver's
 * `dialectName`; every other dialect, and a driver that names none, answers
 * `null`, runs no statement and never asks the driver for its Knex — SQLite
 * (and the Turso / WASM drivers on it) serializes writers in the database file
 * itself.
 *
 * The session is a connection of its own, opened through the driver's own
 * client (its configuration, credentials and TLS) but OUTSIDE its pool: both
 * locks are session-scoped, so the lock and its release must run on one
 * session, which a pool does not promise; a pooled connection idle past the
 * pool's reaper would be closed and the lock released with it; and a pool of
 * one would have none left for the work the lock guards. A session lock
 * excludes every other session on the database, so the guarded work's own
 * pooled connections are serialized by it all the same.
 */
async function openLockSession(driver: unknown, requested: string): Promise<LockSession | null> {
  // [#31715] The dialect is the driver's own answer (`SqlDriver#dialectName`,
  // its one public "which SQL do I speak"), read BEFORE the driver is asked
  // for its Knex: a face that refuses to hand out Knex (the Turso remote
  // transport) throws from `getKnex()` rather than answering `undefined`, and
  // a dialect this lock does not cover must never reach that call. A Postgres
  // or MySQL driver whose Knex cannot be handed out still throws here, loudly.
  const dialect = (driver as { dialectName?: unknown } | null)?.dialectName;
  if (dialect !== 'postgres' && dialect !== 'mysql') return null;
  const knex = (driver as { getKnex?: () => LockKnex }).getKnex?.();
  if (!knex) return null;
  const pg = dialect === 'postgres';
  let name = requested;
  const pgKey = pg ? databaseSessionLockPgKey(name) : '';
  const connection = await knex.client.acquireRawConnection();
  const run = async (sql: string, bindings: readonly unknown[]): Promise<Record<string, unknown> | undefined> =>
    lockRow(await knex.raw(sql, bindings).connection(connection));
  const close = async (): Promise<void> => {
    // Bounded: closing a stalled connection waits on the same silent transport (see DATABASE_SESSION_LOCK_ANSWER_MS).
    try { await withinAnswerTime(knex.client.destroyRawConnection(connection)); } catch { /* closing releases the lock anyway */ }
  };
  const answer = async (
    step: string,
    sql: string,
    bindings: readonly unknown[],
    ms: number = DATABASE_SESSION_LOCK_ANSWER_MS,
  ): Promise<Record<string, unknown> | undefined> => {
    // [#35782] The acquire side, bounded as the hold side is: a statement a stalled session never answers is never waited on for good.
    const answered = await withinAnswerTime(run(sql, bindings), ms);
    if (answered === STALLED) throw stalledWhileTaking(pg, name, step, ms);
    return answered;
  };
  return {
    pg,
    answer,
    close,
    async scopeToDatabase() {
      if (pg) return name;
      // Where the server folds database names (`lower_case_table_names` is not 0), two spellings reach one database.
      const on = await answer(
        'the question which database it is on',
        'select if(@@lower_case_table_names = 0, database(), lower(database())) as db',
        [],
      );
      if (typeof on?.db !== 'string') {
        throw new Error(
          `The MySQL session opened to take the lock '${name}' is on no database, so the lock cannot be taken for one. `
            + 'Name the database in the datasource\'s connection.',
        );
      }
      name = databaseSessionLockMysqlName(requested, on.db);
      return name;
    },
    async tryLock() {
      const tried = pg
        ? await answer('the try for the lock', 'select pg_try_advisory_lock(?::bigint) as locked', [pgKey])
        : await answer('the try for the lock', 'select GET_LOCK(?, 0) as locked', [name]);
      return tried?.locked === true || Number(tried?.locked) === 1;
    },
    async mark() {
      // A name of its own per session, the same length every time (MySQL caps a name at 64 characters).
      const marker = { name: `objectstack:lock-session:${randomUUID()}`, pgKey: '' };
      marker.pgKey = databaseSessionLockPgKey(marker.name);
      const tried = pg
        ? await answer('the run\'s marker', 'select pg_try_advisory_lock(?::bigint) as marked', [marker.pgKey])
        : await answer('the run\'s marker', 'select GET_LOCK(?, 0) as marked', [marker.name]);
      return tried?.marked === true || Number(tried?.marked) === 1 ? marker : null;
    },
    async heldAmong(own) {
      // Exact, never a guess: the database itself answers that the session holding the named lock in
      // THIS namespace holds the marker only `lock`'s session took — on Postgres in this database
      // (`pg_locks` lists every database of the cluster), on MySQL on this server. Session ids are never
      // compared across sessions of the run: two servers number their sessions alike.
      for (const lock of own) {
        const marker = markers.get(lock);
        if (!marker) continue;
        const step = 'the check whether this run already holds the lock there';
        const seen = pg
          ? await answer(step, PG_HELD_BY_MARKED, [...pgLockHalves(marker.pgKey), ...pgLockHalves(pgKey)])
          : await answer(step, MYSQL_HELD_BY_MARKED, [marker.name, name]);
        if (seen?.seen === true || Number(seen?.seen) === 1) return lock;
      }
      return undefined;
    },
    held(marker) {
      let held = true;
      // The session left a probe unanswered past the bound: the lock reads lost, and no statement waits on it again.
      let stalled = false;
      const lock: DatabaseSessionLock = {
        release: async () => {
          if (!held) return;
          held = false;
          if (!stalled) {
            try {
              // An unlock that does not answer in time is given up on: the close below ends the session, and the lock with it.
              await withinAnswerTime(pg ? run('select pg_advisory_unlock(?::bigint)', [pgKey]) : run('select RELEASE_LOCK(?)', [name]));
            } catch { /* closing the session below releases it */ }
          }
          await close();
        },
        isHeld: async () => {
          if (!held || stalled) return false;
          try {
            if ((await withinAnswerTime(run('select 1 as held', []))) === STALLED) stalled = true;
            return !stalled;
          } catch {
            return false;
          }
        },
      };
      if (marker) markers.set(lock, marker);
      return lock;
    },
  };
}

/**
 * Take the lock named `name` on `driver`'s database if it is free, once,
 * never waiting and never printing: the lock, `'held'` when another session
 * holds it (this session is closed again), or `null` when the database offers
 * no session lock ({@link openLockSession}). With `options.ownLocks`, a lock
 * found held by one of those in this database's namespace answers that lock
 * ({@link DatabaseSessionLockRunOptions}). A statement that fails is handed
 * on as it is, the session closed — never read as free or as held. So is one
 * the session leaves unanswered for {@link DATABASE_SESSION_LOCK_ANSWER_MS}: a
 * stalled connection throws the line that names it, and the lock is not taken.
 */
export async function tryDatabaseSessionLock(
  driver: unknown,
  name: string,
  options: DatabaseSessionLockRunOptions = {},
): Promise<DatabaseSessionLock | 'held' | null> {
  const session = await openLockSession(driver, name);
  if (!session) return null;
  let marker: LockMarker | null = null;
  let own: DatabaseSessionLock | undefined;
  let locked: boolean;
  try {
    if (options.perDatabase) await session.scopeToDatabase();
    if (options.ownLocks) marker = await session.mark();
    locked = await session.tryLock();
    if (!locked && options.ownLocks) own = await session.heldAmong(options.ownLocks);
  } catch (error) {
    await session.close();
    throw error;
  }
  if (!locked) {
    await session.close();
    return own ?? 'held';
  }
  return session.held(marker);
}

/** How a waiting lock speaks: its one wait line and its refusal are the caller's words. */
export interface DatabaseSessionLockWait extends DatabaseSessionLockRunOptions {
  /** The lock's name: MySQL's `GET_LOCK` name (see {@link DatabaseSessionLockRunOptions.perDatabase}), and the source of its Postgres key. */
  readonly name: string;
  /** How long to wait for another session to let go before refusing. */
  readonly waitMs: number;
  /** Called once, when the lock is found held and the wait begins. */
  onWait(): void;
  /**
   * The error thrown when the wait runs out; this run then did nothing under
   * the lock. `lockName` is the name the lock was asked for by: `name`, or on
   * MySQL with `perDatabase` the name of this database's own lock.
   */
  refuse(lockName: string): Error;
}

/**
 * Take the lock named `wait.name` on `driver`'s database, waiting up to
 * `wait.waitMs` for another session to let go, or `null` when the database
 * offers no session lock ({@link openLockSession}). With `wait.ownLocks`, a
 * lock found held by one of those in this database's namespace answers that
 * lock at once, with no wait and no line ({@link DatabaseSessionLockRunOptions}).
 *
 * Uncontended, it is silent: one statement (two on MySQL with
 * `wait.perDatabase`), no output. Contended, it calls
 * `onWait` ONCE, then waits up to `waitMs` and throws `refuse()` on timeout.
 * Any other failure is handed on as it is. Either way the session is closed.
 *
 * [#35782] A stalled connection never hangs it. Each statement sent to take
 * the lock is bounded by {@link DATABASE_SESSION_LOCK_ANSWER_MS}, as each step
 * of a held lock is; the blocking wait keeps its own timeout — the DATABASE
 * still decides it, `lock_timeout` on Postgres and `GET_LOCK`'s seconds on
 * MySQL, and its running out is `refuse()` as before — and is bounded on top
 * of it by that wait plus {@link DATABASE_SESSION_LOCK_ANSWER_MS}: a session
 * that answers neither "taken" nor "timed out" by then is stalled. A stalled
 * statement throws the line that names the lock's session and the statement,
 * never `refuse()`: no other session was seen holding the lock.
 */
export async function acquireDatabaseSessionLock(driver: unknown, wait: DatabaseSessionLockWait): Promise<DatabaseSessionLock | null> {
  const session = await openLockSession(driver, wait.name);
  if (!session) return null;
  const { pg, answer } = session;
  const { waitMs } = wait;
  let marker: LockMarker | null = null;
  let lockName = wait.name;
  try {
    if (wait.perDatabase) lockName = await session.scopeToDatabase();
    if (wait.ownLocks) marker = await session.mark();
    if (!(await session.tryLock())) {
      const own = wait.ownLocks ? await session.heldAmong(wait.ownLocks) : undefined;
      if (own) {
        await session.close();
        return own;
      }
      wait.onWait();
      if (pg) {
        const timeoutMs = Math.max(1, Math.trunc(waitMs));
        await answer('the setting of its wait', `set lock_timeout = ${timeoutMs}`, []);
        try {
          await answer(
            `the wait for the lock (up to ${timeoutMs} ms)`,
            'select pg_advisory_lock(?::bigint)',
            [databaseSessionLockPgKey(wait.name)],
            timeoutMs + DATABASE_SESSION_LOCK_ANSWER_MS,
          );
        } catch (error) {
          // 55P03 lock_not_available: `lock_timeout` ran out.
          if ((error as { code?: unknown } | null)?.code === '55P03') throw wait.refuse(lockName);
          throw error;
        }
      } else {
        // GET_LOCK answers 1 (taken), 0 (timed out) or NULL (an error).
        const seconds = Math.max(1, Math.ceil(waitMs / 1000));
        const waited = await answer(
          `the wait for the lock (up to ${seconds} s)`,
          'select GET_LOCK(?, ?) as locked',
          [lockName, seconds],
          seconds * 1000 + DATABASE_SESSION_LOCK_ANSWER_MS,
        );
        if (Number(waited?.locked) !== 1) throw wait.refuse(lockName);
      }
    }
  } catch (error) {
    await session.close();
    throw error;
  }
  return session.held(marker);
}
