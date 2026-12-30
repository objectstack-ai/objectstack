// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The schema-migration lock: one migrator per database at a time. Taken by
 * `bootSchemaStack` (`@objectstack/cli`, `os migrate apply`) on a boot that can
 * apply (#31598), and by `ObjectQLPlugin.start()` around the schema sync of
 * every other boot, a server's and an `OS_MIGRATE_AND_EXIT=1` job's (#31715).
 *
 * [#31715] It lives HERE, not in the CLI, because the engine's boot takes it
 * and `@objectstack/objectql` cannot import `@objectstack/cli` (the CLI
 * depends on this package). This is the lowest package that holds a caller of
 * the lock; the CLI re-exports it from `utils/schema-migration-lock.ts`. One
 * module, one name, one key: ⛔ never a second copy.
 *
 * [ADR-0154 D3 amended] How a session lock is taken, waited for and released
 * on each dialect is `database-session-lock.ts`'s, which the audit seal lock
 * rides on too; this module says only this lock's name, key, wait and words.
 * It imports nothing but that module, so the pins on it load the lock and not
 * the migration stack around it.
 */
import { acquireDatabaseSessionLock, databaseSessionLockPgKey, type DatabaseSessionLock } from './database-session-lock.js';

/**
 * The one name every migrator locks on (#31598): two `os migrate apply` runs
 * against one database — one per pod, from an init container on each replica —
 * otherwise both read the same pending work and both perform it. Measured on
 * Postgres before this lock: three concurrent applies against one fresh
 * database each reported creating tables (82 + 86 + 37 for 86 tables), and the
 * third applied drift on tables the others were still creating.
 *
 * On Postgres this is the whole lock: an advisory lock belongs to one database.
 * A MySQL `GET_LOCK` name is server-wide, so there the lock goes by this name
 * AND the database's (`perDatabase` in `database-session-lock.ts`): under this
 * name alone, every database on one server waited for the migration of any.
 *
 * ⛔ Never derived from the project or the release, and from the database on
 * MySQL only as `databaseSessionLockMysqlName` does it: every version that can
 * migrate this database — CLI or server — must take the SAME lock, or a
 * rolling upgrade runs an old and a new migrator side by side. The unit pins
 * hold the derived Postgres key and MySQL name to their values for that reason.
 * The move to the per-database name was such a change once, on MySQL: a version
 * that takes this name alone and one that takes the database's do not exclude
 * each other.
 */
export const SCHEMA_MIGRATION_LOCK_NAME = 'objectstack:schema-migrate';

/**
 * The Postgres advisory-lock key: the first 8 bytes of SHA-256 of
 * {@link SCHEMA_MIGRATION_LOCK_NAME}, as the signed 64-bit integer
 * `pg_advisory_lock(bigint)` takes. In `pg_locks` it appears with `locktype =
 * 'advisory'`, its high 32 bits as `classid` and its low 32 as `objid`.
 * A string, so no JavaScript number rounds it on the way to the bind.
 */
export const SCHEMA_MIGRATION_PG_LOCK_KEY = databaseSessionLockPgKey(SCHEMA_MIGRATION_LOCK_NAME);

/**
 * How long a migrator waits for another to finish before it refuses. No
 * environment override: none exists for migration timeouts to follow.
 */
export const SCHEMA_MIGRATION_LOCK_WAIT_MS = 10 * 60_000;

/** A held schema-migration lock. `release()` is idempotent and never throws. */
export interface SchemaMigrationLock {
  release(): Promise<void>;
}

/**
 * Take the schema-migration lock on `driver`'s database (#31598): Postgres
 * `pg_advisory_lock`, MySQL `GET_LOCK`, by the driver's `dialectName`. Every
 * other dialect, and a driver that names none, answers `null`, runs no
 * statement and never asks the driver for its Knex — SQLite (and the Turso / WASM drivers on it) serializes
 * writers in the database file itself, and the CLI's primary database is never
 * MSSQL or Oracle (`resolveStandaloneDatabase` refuses their URL schemes).
 *
 * Uncontended, it is silent: one statement (two on MySQL, which is first asked
 * its database), no output. Contended, it prints
 * ONE line through `warn`, then waits up to `waitMs` and refuses on timeout —
 * this run then migrates nothing, and says so.
 *
 * The lock lives on a connection of its own, outside the driver's pool (an
 * `OS_DATABASE_POOL_MAX=1` pool would have none left for the migration);
 * `database-session-lock.ts` says why, and its session lock excludes every
 * other session on the database, the migration's own pooled ones included.
 *
 * ## A run that changes more than one database
 *
 * [#47189] `opts.also` names the other databases the run can change: where the
 * project declares its default datasource, the tables are not in the database
 * of the driver the boot opened first. One lock is answered for all of them:
 *
 *  - They are taken in ONE order whatever order the caller lists them in
 *    ({@link lockOrderKey}), so two runs that share two databases never each
 *    hold the one the other waits for.
 *  - Two datasources may reach one database. The second session then finds the
 *    lock held by the first; `ownLocks` proves on the database itself that the
 *    holder is this run, and the run goes on.
 *  - `waitMs` bounds the whole call, not each database.
 *  - When one cannot be taken, those already taken are let go before the
 *    failure is handed on: the run changed nothing anywhere.
 */
export async function acquireSchemaMigrationLock(
  driver: unknown,
  opts: {
    database: string;
    warn: (line: string) => void;
    waitMs?: number;
    also?: ReadonlyArray<{ driver: unknown; database: string }>;
  },
): Promise<SchemaMigrationLock | null> {
  const waitMs = opts.waitMs ?? SCHEMA_MIGRATION_LOCK_WAIT_MS;
  const targets = [{ driver, database: opts.database }, ...(opts.also ?? [])]
    .filter((t, i, all) => takesSessionLock(t.driver) && all.findIndex((o) => o.driver === t.driver) === i);
  if (targets.length <= 1) {
    const only = targets[0];
    return only ? acquireOne(only.driver, only.database, waitMs, opts.warn) : null;
  }

  const ordered = targets
    .map((t) => ({ ...t, key: lockOrderKey(t.driver) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const deadline = Date.now() + waitMs;
  const held: DatabaseSessionLock[] = [];
  // The last one taken goes first; `release()` never throws.
  const release = async (): Promise<void> => {
    for (const lock of held.splice(0).reverse()) await lock.release();
  };
  try {
    for (const t of ordered) {
      const lock = await acquireOne(t.driver, t.database, Math.max(1, deadline - Date.now()), opts.warn, held);
      if (lock && !held.includes(lock)) held.push(lock);
    }
  } catch (error) {
    await release();
    throw error;
  }
  return held.length > 0 ? { release } : null;
}

/** Does the lock apply to this driver at all? Its own answer, as `database-session-lock.ts` reads it. */
function takesSessionLock(driver: unknown): boolean {
  const dialect = (driver as { dialectName?: unknown } | null)?.dialectName;
  return dialect === 'postgres' || dialect === 'mysql';
}

/**
 * Where a database stands in the one order a run takes its locks in: its name
 * first, then its server's host and port, as the driver's client parsed them
 * from whatever form the connection was configured in.
 *
 * The name comes first because two hosts of one deployment may spell a server
 * differently (`localhost`, an address, a DNS name), and the name they cannot.
 * Two databases of ONE name on two servers, spelled so differently that they
 * sort the other way round, are the one case left, and there `waitMs` ends the
 * wait. A client that keeps its settings to itself sorts first, with an empty
 * key. ⛔ Never logged: it is read for the order alone.
 */
function lockOrderKey(driver: unknown): string {
  const settings = (driver as { getKnex?: () => { client?: { connectionSettings?: Record<string, unknown> } } })
    .getKnex?.()?.client?.connectionSettings ?? {};
  let { database, host, port } = settings as Record<string, unknown>;
  const address = settings.connectionString ?? settings.uri;
  if (typeof address === 'string') {
    try {
      const url = new URL(address);
      database ??= decodeURIComponent(url.pathname.slice(1));
      host ??= url.hostname;
      port ??= url.port;
    } catch { /* no address to read: the settings beside it order it */ }
  }
  const defaultPort = (driver as { dialectName?: unknown }).dialectName === 'mysql' ? '3306' : '5432';
  return [String(database ?? ''), String(host ?? '').toLowerCase(), String(port || defaultPort)].join('\u0000');
}

/** One database's lock. `ownLocks` only for a run that takes several: a run of one database sends what it always sent. */
function acquireOne(
  driver: unknown,
  database: string,
  waitMs: number,
  warn: (line: string) => void,
  ownLocks?: readonly DatabaseSessionLock[],
): Promise<DatabaseSessionLock | null> {
  return acquireDatabaseSessionLock(driver, {
    name: SCHEMA_MIGRATION_LOCK_NAME,
    perDatabase: true,
    waitMs,
    ...(ownLocks ? { ownLocks } : {}),
    onWait: () => warn(
      `Another schema migration is running on ${database}; waiting up to `
      + `${Math.ceil(waitMs / 1000)} s for it to finish…`,
    ),
    refuse: (lockName) => new Error(
      `Refusing to migrate ${database}: another schema migration still held the migration lock `
      + `('${lockName}') after ${waitMs} ms, so this run changed nothing. `
      + 'Run it again once that migration has finished.',
    ),
  });
}
