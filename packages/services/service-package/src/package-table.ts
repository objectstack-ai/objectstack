// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';

/**
 * [#21243] The `sys_packages` table, spelled for the dialect of the driver it
 * lands on.
 *
 * Internal to this package (not re-exported from `index.ts`): the service is
 * the only reader, and its suites import this module directly.
 *
 * ## Why not a declared object on the driver's schema path — measured
 *
 * A declared object would have let the SQL driver's own schema sync write the
 * DDL. It cannot carry this table's key. Measured through `SqlDriver.syncSchema`
 * on SQLite (better-sqlite3), PostgreSQL 16.14 and MySQL 8.0.46, a declared
 * `sys_packages` comes out with `PRIMARY KEY (id)` alone on all three — the
 * driver's managed tables always key on `id` — and a second VERSION of one
 * package id is then refused (`SQLITE_CONSTRAINT_PRIMARYKEY`, `23505`,
 * `ER_DUP_ENTRY`). Over an EXISTING table the same sync keeps the old
 * `(id, version)` key and `TEXT` timestamps, so fresh and adopted databases
 * would disagree on the key. Carrying `(id, version)` that way needs a data
 * migration, so the table keeps its own DDL — spelled per dialect below.
 *
 * ## How `os migrate plan` / `apply` reach that DDL anyway (#23022)
 *
 * Not being an object kept the table off the managed migration path, so a
 * deployment that sets `OS_SKIP_SCHEMA_SYNC=1` ("use after running migrations
 * manually") had no documented way to get it. The plugin now DECLARES the table
 * in `init()`, the phase a migrate boot runs, as its `package.storage` service:
 * {@link probePackageTable} is the plan's read-only "is it there?", and
 * {@link ensurePackageTable} is what `apply` runs. These are the boot's own
 * statements, so a table `apply` creates is the one the boot creates.
 * Re-measured for that card on SQLite: a declared `sys_packages` still keys on
 * `id` alone (a second version refused, `SQLITE_CONSTRAINT_PRIMARYKEY`) and
 * types the timestamps `datetime`, while the same object adopted over an
 * existing table reports no drift — fresh and adopted databases would disagree.
 */

/**
 * The dialects `sys_packages` carries a statement set for. `'standard'` is the
 * set this service has always sent, which SQLite and PostgreSQL both run;
 * `'mysql'` is MySQL's own.
 */
export type PackageTableDialect = 'standard' | 'mysql';

/**
 * One dialect's statements for `sys_packages`.
 *
 * Only the statements whose SPELLING differs between dialects live here. The
 * reads (`get` / `list`) and the delete are one portable spelling each and stay
 * in the service.
 */
export interface PackageTableStatements {
  /** `CREATE TABLE IF NOT EXISTS` — native on every dialect, so an existing table is never an error. */
  readonly createTable: string;
  /**
   * The catalog read that answers "does `idx_packages_latest` exist?" — one
   * row means present, none means absent — or `undefined` when
   * {@link createLatestIndex} carries `IF NOT EXISTS` itself.
   */
  readonly latestIndexProbe?: string;
  /** The `idx_packages_latest` DDL. */
  readonly createLatestIndex: string;
  /**
   * Insert-or-update of one `(id, version)` row; bindings: id, version,
   * manifest, metadata, hash, created_at, updated_at. [#31530] Both stamps are
   * bound — `created_at` as {@link packageRowStamp}, `updated_at` as
   * {@link packageWriteStamp} of {@link nextPackageWriteInstant} — so the writer knows the
   * `created_at` it inserted. An update keeps the row's `created_at` and takes
   * the bound `updated_at`, the stamp the `latest` reads order by.
   */
  readonly upsert: string;
}

/**
 * The `sys_packages` statements, per dialect.
 *
 * ## Why a MySQL set exists — measured, not read
 *
 * On a live MySQL 8.0.46 the standard set fails four independent ways, each
 * masking the next, so fixing one alone only surfaces the following refusal:
 *
 *  - `created_at TEXT DEFAULT CURRENT_TIMESTAMP` → `ER_INVALID_DEFAULT` (MySQL
 *    takes `CURRENT_TIMESTAMP` as a default on a temporal column only);
 *  - `PRIMARY KEY (id, version)` over `TEXT` → `ER_BLOB_KEY_WITHOUT_LENGTH`;
 *  - `CREATE INDEX IF NOT EXISTS` → `ER_PARSE_ERROR` (no such clause);
 *  - the publish `INSERT … ON CONFLICT(id, version) DO UPDATE … excluded.x` →
 *    `ER_PARSE_ERROR` (MySQL's only upsert is `ON DUPLICATE KEY UPDATE`).
 *
 * So the table was never created on MySQL and every publish was refused.
 *
 * ## What the MySQL set keeps identical to the standard one
 *
 * The key — `PRIMARY KEY (id, version)`, several versions of one package side
 * by side — the column names, and what each column holds. The timestamps are
 * the `YYYY-MM-DD HH:MM:SS` UTC text SQLite's `CURRENT_TIMESTAMP` writes, so
 * `get(id, 'latest')`'s `ORDER BY created_at` compares one format. [#31530]
 * Every dialect's publish now binds that text itself ({@link packageRowStamp})
 * rather than asking the database for it. `id` and `version` use
 * `utf8mb4_bin` because the key compares bytes on SQLite and PostgreSQL, and
 * MySQL's default collation would fold `1.0.0-Beta` and `1.0.0-beta` into one
 * row. The two timestamp columns carry no default because MySQL refuses the
 * standard one on a text column and every write here supplies both.
 *
 * ⚠️ `… AS incoming ON DUPLICATE KEY UPDATE` needs MySQL 8.0.19+. The older
 * `VALUES(col)` spelling still runs on 8.0.46, with deprecation warning 1287
 * naming the alias form as its replacement.
 *
 * ## Why the standard set's DDL is byte-for-byte what shipped
 *
 * SQLite and PostgreSQL ran it correctly, and every existing `sys_packages`
 * table on both was created by it. One changed character would make a fresh
 * table differ from an adopted one on the dialects that never had the defect.
 * That holds for `createTable` and `createLatestIndex`, which are unchanged.
 *
 * ## [#31530] What changed in the upsert, and why
 *
 * The `upsert` of both dialects binds `created_at` and `updated_at` (the 6th
 * and 7th bindings) where it used to write `CURRENT_TIMESTAMP` /
 * `UTC_TIMESTAMP()`. So `publish` can answer the `created_at` it inserted
 * from the write itself: the unmanaged import ties its copy record to the base
 * row's `version` and `created_at`, and before this it had to read the row back
 * through `get`, which answers `null` on a passing driver fault, leaving the
 * copy unrecorded. The value bound is the text the database wrote before,
 * `YYYY-MM-DD HH:MM:SS` UTC ({@link packageRowStamp}), so a column keeps one
 * format on SQLite and MySQL. On PostgreSQL, whose `CURRENT_TIMESTAMP` cast to
 * text carried fractional seconds and a `+00` offset, rows written from now on
 * carry the shorter form. The `latest` order still holds across both forms,
 * since the date and time come first and in the same order. The update arm
 * still keeps the row's `created_at`; it takes the bound `updated_at`. So
 * `publish` first reads the `(id, version)` row's `created_at`
 * ({@link PACKAGE_ROW_CREATED_AT_SQL}) and answers that when the row exists.
 * The table DDL, its defaults and the table's shape are untouched.
 *
 * ## Which row is "latest": the last WRITTEN, by `updated_at`
 *
 * `get(id, 'latest')` and `list()` — and through `list()` the boot's
 * hydration, which is what a restart serves — pick the row with the greatest
 * `updated_at`, never the greatest `created_at`. `created_at` says when the
 * `(id, version)` row was first inserted, and the update arm keeps it, so a
 * re-install of a version the package already had (a rollback 2.0.0 → 1.0.0)
 * left 1.0.0 older than 2.0.0 for ever: the live process served 1.0.0 and a
 * restart served 2.0.0. `updated_at` is set by every write, insert or update.
 *
 * Its stamp is {@link packageWriteStamp}: the same UTC text with milliseconds,
 * strictly increasing within a process ({@link nextPackageWriteInstant}), so
 * several writes within one second — or one millisecond — still order.
 * `created_at` keeps its whole-second, wall-clock form: the unmanaged-copy
 * record ties to it by string equality, and it says nothing about order any
 * more.
 *
 * Rows written before this kept the whole-second `updated_at` the database or
 * an earlier publish wrote, which an update has always refreshed, so a stored
 * rollback at least a second after the write it rolls back is picked right
 * with no migration. A whole-second stamp sorts before any millisecond stamp
 * of the same second (it is a prefix of it), so a new write beats an old row
 * of the same second. What stays open: stored rows that already tie on their
 * whole second, and writes from two processes whose clocks disagree — the
 * monotonic step is per process.
 *
 * `idx_packages_latest` keeps its `(id, created_at DESC)` DDL byte-for-byte,
 * for the fresh-versus-adopted reason above; the `latest` reads no longer
 * order by it, over a table that holds one row per installed version.
 */
export const PACKAGE_TABLE_STATEMENTS: Readonly<Record<PackageTableDialect, PackageTableStatements>> = {
  standard: {
    createTable: `
          CREATE TABLE IF NOT EXISTS sys_packages (
            id TEXT NOT NULL,
            version TEXT NOT NULL,
            manifest TEXT NOT NULL,
            metadata TEXT NOT NULL,
            hash TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id, version)
          )
        `,
    createLatestIndex: `
          CREATE INDEX IF NOT EXISTS idx_packages_latest
          ON sys_packages(id, created_at DESC)
        `,
    upsert: `
              INSERT INTO sys_packages (id, version, manifest, metadata, hash, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id, version) DO UPDATE SET
                manifest = excluded.manifest,
                metadata = excluded.metadata,
                hash = excluded.hash,
                updated_at = excluded.updated_at
            `,
  },
  mysql: {
    createTable: `
          CREATE TABLE IF NOT EXISTS sys_packages (
            id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
            version VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
            manifest LONGTEXT NOT NULL,
            metadata LONGTEXT NOT NULL,
            hash TEXT NOT NULL,
            created_at VARCHAR(32) NULL,
            updated_at VARCHAR(32) NULL,
            PRIMARY KEY (id, version)
          )
        `,
    latestIndexProbe: `
          SELECT 1 AS present FROM information_schema.statistics
          WHERE table_schema = DATABASE()
            AND table_name = 'sys_packages'
            AND index_name = 'idx_packages_latest'
          LIMIT 1
        `,
    createLatestIndex: `
          CREATE INDEX idx_packages_latest
          ON sys_packages (id, created_at DESC)
        `,
    upsert: `
              INSERT INTO sys_packages (id, version, manifest, metadata, hash, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?) AS incoming
              ON DUPLICATE KEY UPDATE
                manifest = incoming.manifest,
                metadata = incoming.metadata,
                hash = incoming.hash,
                updated_at = incoming.updated_at
            `,
  },
};

/**
 * [#41874] The MySQL `CREATE TABLE` for `sys_packages` when the driver names
 * an exact text collation for the tables it creates (`utf8mb4_0900_bin` on
 * MySQL 8.0.17+, `utf8mb4_nopad_bin` on MariaDB): the shipped statement with
 * that collation on `id` and `version` in place of `utf8mb4_bin`, and as the
 * table default, so every text column compares exactly, as on SQLite and
 * PostgreSQL. `utf8mb4_bin` is PAD SPACE, so `1.0.0` and `1.0.0 ` were one
 * key; both exact names are NO PAD. The table default is what the other text
 * columns, and a column a later release adds, take; it is also what the
 * collation drift report (`os migrate plan`, the boot's `[schema-drift]`
 * line) compares, so a table created here reports no drift.
 *
 * `null` — every database the driver's gate leaves at its default, or a
 * driver that names no collation — answers the shipped statement byte for
 * byte, for the fresh-versus-adopted reason above.
 */
export function mysqlPackageCreateTable(collation: string | null): string {
  if (collation === null) return PACKAGE_TABLE_STATEMENTS.mysql.createTable;
  return `
          CREATE TABLE IF NOT EXISTS sys_packages (
            id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE ${collation} NOT NULL,
            version VARCHAR(255) CHARACTER SET utf8mb4 COLLATE ${collation} NOT NULL,
            manifest LONGTEXT NOT NULL,
            metadata LONGTEXT NOT NULL,
            hash TEXT NOT NULL,
            created_at VARCHAR(32) NULL,
            updated_at VARCHAR(32) NULL,
            PRIMARY KEY (id, version)
          ) DEFAULT CHARACTER SET utf8mb4 COLLATE ${collation}
        `;
}

/**
 * [#31530] The `created_at` / `updated_at` text a publish binds: `at` in UTC,
 * `YYYY-MM-DD HH:MM:SS`, the form SQLite's `CURRENT_TIMESTAMP` and MySQL's
 * `UTC_TIMESTAMP()` wrote before the stamp was bound, so a column keeps one
 * format and the `latest` read's `ORDER BY created_at` compares like with like.
 */
export function packageRowStamp(at: Date): string {
  return at.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * The `updated_at` text a publish binds: `at` in UTC, `YYYY-MM-DD HH:MM:SS.mmm`
 * — {@link packageRowStamp}'s text with the milliseconds after it. The `latest`
 * reads order by this column, so it needs the precision `created_at` lacks; a
 * whole-second stamp an older write left is a prefix of every millisecond
 * stamp of its second, and sorts before all of them.
 */
export function packageWriteStamp(at: Date): string {
  return at.toISOString().slice(0, 23).replace('T', ' ');
}

/**
 * A stored `created_at` / `updated_at` read back as the ISO-8601 instant the
 * registry record carries (`InstalledPackageSchema`'s `installedAt` /
 * `updatedAt`): the inverse of {@link packageRowStamp} and
 * {@link packageWriteStamp}, both of which write UTC. `undefined` for a value
 * that is not one of those two forms, so a row without a readable stamp keeps
 * the stamp the registry gave it.
 */
export function packageStampToIso(stored: unknown): string | undefined {
  if (typeof stored !== 'string') return undefined;
  const parts = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)Z?$/.exec(stored.trim());
  if (!parts) return undefined;
  const at = new Date(`${parts[1]}T${parts[2]}Z`);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/** The last instant {@link nextPackageWriteInstant} handed out in this process, in epoch milliseconds. */
let lastPackageWriteMs = Number.NEGATIVE_INFINITY;

/**
 * The instant a publish stamps its row with: `now`, or one millisecond after
 * the instant the previous publish in this process took when `now` is not
 * later than it — the clock standing still within a millisecond, or stepping
 * back. So two writes in one process never carry the same `updated_at`, and
 * the later write is always the `latest` one.
 */
export function nextPackageWriteInstant(now: Date = new Date()): Date {
  const ms = Math.max(now.getTime(), lastPackageWriteMs + 1);
  lastPackageWriteMs = ms;
  return new Date(ms);
}

/**
 * [#31530] The `created_at` an `(id, version)` row already holds, read by
 * `publish` BEFORE its upsert, in every dialect. The upsert's update arm keeps
 * an existing row's `created_at`, so when this finds the row, its value — not
 * the stamp the write binds — is the one the row holds afterwards, and the one
 * `publish` answers. Reachable: the unmanaged import refuses a target the
 * registry holds, never one only the store holds (a stored base the boot did
 * not hydrate, or one a second process on the same store wrote).
 */
export const PACKAGE_ROW_CREATED_AT_SQL = 'SELECT created_at FROM sys_packages WHERE id = ? AND version = ?';

/**
 * The table's columns, in the order every dialect's `createTable` declares
 * them — what a `create_table` line in `os migrate plan` lists (#23022).
 */
export const PACKAGE_TABLE_COLUMNS: readonly string[] = [
  'id', 'version', 'manifest', 'metadata', 'hash', 'created_at', 'updated_at',
];

/**
 * [#23022] The catalog read that answers "does `sys_packages` exist?", per
 * dialect name `SqlDriver.dialectName` answers with — one row means present,
 * none means absent. Each asks the schema the dialect's unqualified
 * `CREATE TABLE IF NOT EXISTS` would create the table in: SQLite's `main`,
 * PostgreSQL's `current_schema()`, MySQL's `DATABASE()`.
 */
const PRESENCE_PROBE_FOR_DRIVER_DIALECT: ReadonlyMap<string, string> = new Map<string, string>([
  ['sqlite', "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'sys_packages' LIMIT 1"],
  [
    'postgres',
    'SELECT 1 AS present FROM information_schema.tables '
      + "WHERE table_schema = current_schema() AND table_name = 'sys_packages' LIMIT 1",
  ],
  [
    'mysql',
    'SELECT 1 AS present FROM information_schema.tables '
      + "WHERE table_schema = DATABASE() AND table_name = 'sys_packages' LIMIT 1",
  ],
]);

/**
 * [#42845] "Does `idx_packages_latest` exist?" for a dialect whose
 * {@link PackageTableStatements.createLatestIndex} carries `IF NOT EXISTS` and
 * is still refused over an index that is there: PostgreSQL checks that the role
 * owns the table first.
 */
const LATEST_INDEX_PROBE_FOR_DRIVER_DIALECT: ReadonlyMap<string, string> = new Map<string, string>([
  [
    'postgres',
    'SELECT 1 AS present FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
      + "WHERE i.indrelid = to_regclass('sys_packages') AND c.relname = 'idx_packages_latest' LIMIT 1",
  ],
]);

/**
 * The statement set for each dialect name `SqlDriver.dialectName` answers
 * with. A name not in this table — `'unknown'`, or no answer at all — takes
 * `'standard'` (see {@link resolvePackageTableDialect}).
 */
const STATEMENT_SET_FOR_DRIVER_DIALECT: ReadonlyMap<string, PackageTableDialect> = new Map<string, PackageTableDialect>([
  ['sqlite', 'standard'],
  ['postgres', 'standard'],
  ['mysql', 'mysql'],
]);

/**
 * Which statement set the driver behind `objectql.execute()` takes.
 *
 * ## Asked of the driver, and of the RIGHT driver
 *
 * `SqlDriver.dialectName` is that driver's public answer to "which SQL do I
 * speak", published for readers outside the driver; `service-analytics` reads
 * it the same structural way. This package depends on no driver, so it reads
 * the member by name and reads nothing else — no connection string, no client
 * name, no error code.
 *
 * The driver asked is the DEFAULT one, because that is where every statement in
 * this service runs: the service calls `objectql.execute()` with no `object` /
 * `datasource` option, and `ObjectQL.execute` then routes to its default driver.
 * `getDriverForObject('sys_packages')` could name a different datasource under
 * a `datasourceMapping` rule, and the dialect would then describe a database
 * these statements never reach.
 *
 * ## What a driver that names no SQL dialect gets
 *
 * The standard set — what this service sent every driver before this change.
 * That covers `'unknown'` (a client the SQL driver does not model), a non-SQL
 * driver (memory, MongoDB) and a host or double with no driver registry. It is
 * not a guess that passes silently: a refusal now surfaces from `ensureTable`,
 * and a seam that answers nothing is the read guard's case (commit ab47f6974).
 *
 * Resolved per call and never cached, so no verdict is recorded that a later
 * driver registration could contradict.
 */
export function resolvePackageTableDialect(objectql: IDataEngine): PackageTableDialect {
  const named = defaultDriverDialectName(objectql);
  return (named === undefined ? undefined : STATEMENT_SET_FOR_DRIVER_DIALECT.get(named)) ?? 'standard';
}

/**
 * The `dialectName` the default driver answers with, or `undefined` when it
 * names none. The one read {@link resolvePackageTableDialect} and
 * {@link probePackageTable} share, for the reasons the former documents.
 */
function defaultDriverDialectName(objectql: IDataEngine): string | undefined {
  try {
    const driverName = objectql.getDefaultDriverName?.();
    const driver = driverName === undefined ? undefined : objectql.getDriverByName?.(driverName);
    const named = (driver as { dialectName?: unknown } | undefined)?.dialectName;
    return typeof named === 'string' ? named : undefined;
  } catch {
    // A registry or getter that throws names no dialect.
    return undefined;
  }
}

/**
 * [#41874] The exact text collation the default driver names for a table it
 * creates now, or `null` when it names none. `SqlDriver.textCollationForNewTables`
 * is the SQL driver's public answer, read structurally like `dialectName`
 * (this package depends on no driver), so `sys_packages` takes the same
 * collation as every table the driver creates, from one owner of the gate.
 *
 * Resolved per call and never cached. A driver without the member, or a
 * registry that throws, names none; a read the database REFUSES is not
 * caught, so it stops the creation the way a refused `CREATE TABLE` would.
 */
export async function defaultDriverTextCollation(objectql: IDataEngine): Promise<string | null> {
  let driver: { textCollationForNewTables?: unknown } | undefined;
  try {
    const driverName = objectql.getDefaultDriverName?.();
    driver = (driverName === undefined ? undefined : objectql.getDriverByName?.(driverName)) as typeof driver;
  } catch {
    // A registry or getter that throws names no collation.
    return null;
  }
  const read = driver?.textCollationForNewTables;
  if (typeof read !== 'function') return null;
  const collation: unknown = await read.call(driver);
  return typeof collation === 'string' && collation !== '' ? collation : null;
}

/**
 * [#23022] Does `sys_packages` exist on the database {@link ensurePackageTable}
 * writes to? Read-only: one catalog SELECT, never DDL. This is the question
 * `os migrate plan` asks before it lists the table as `create_table`.
 *
 * `undefined` means "could not tell", and it is never read as absent:
 *
 *  - the default driver names no dialect with a catalog probe (`'unknown'`, a
 *    non-SQL driver, a host with no driver registry), so no SQL is sent; or
 *  - the seam accepted the probe and returned no result set at all — the read
 *    guard's case (commit ab47f6974): a seam that cannot answer has not
 *    answered "absent".
 *
 * A probe the database REFUSES throws, whole.
 */
export async function probePackageTable(objectql: IDataEngine): Promise<boolean | undefined> {
  const named = defaultDriverDialectName(objectql);
  const probe = named === undefined ? undefined : PRESENCE_PROBE_FOR_DRIVER_DIALECT.get(named);
  if (probe === undefined) return undefined;
  const result = await objectql.execute!({ sql: probe });
  if (!isResultSet(result)) return undefined;
  return hasRows(result);
}

/** A raw SELECT's answer in one of the shapes the drivers return: rows, `{ rows }`, or mysql2's tuple. */
function isResultSet(result: unknown): boolean {
  if (Array.isArray(result)) return true;
  return Array.isArray((result as { rows?: unknown } | null | undefined)?.rows);
}

/** One row or more in a result set, across the shapes a raw SELECT returns. */
function hasRows(result: unknown): boolean {
  if (Array.isArray(result)) {
    // mysql2's `[rows, fields]` tuple: the first element is the row array.
    if (result.length > 0 && Array.isArray(result[0])) return result[0].length > 0;
    return result.length > 0;
  }
  const rows = (result as { rows?: unknown } | null | undefined)?.rows;
  return Array.isArray(rows) && rows.length > 0;
}

/**
 * Create `sys_packages` and `idx_packages_latest` when absent, in the dialect of
 * the driver they land on.
 *
 * [#42845] The catalog is asked first, and what is there gets no DDL. `IF NOT
 * EXISTS` does not stand in for that: PostgreSQL and MySQL check the role's
 * right to create before they look for the table, so a server whose role has no
 * DDL rights was refused over a database that was up to date, and its boot
 * failed. A driver that names no dialect with a catalog probe is sent the
 * statements as before.
 *
 * ⛔ Nothing here catches a refusal. "Already exists" is never an error:
 * `CREATE TABLE IF NOT EXISTS` is native on every dialect, and the index is
 * created either with `IF NOT EXISTS` or after the dialect's own catalog says
 * it is absent. Any statement that throws is therefore a REAL refusal, and it
 * leaves this function whole for the plugin's `start()` to report.
 *
 * The one throw that is examined is a refused `CREATE INDEX` on a dialect that
 * probes: another process booting on the same database may have created the
 * index between the probe and the create. The catalog is asked again, and the
 * refusal stands unless the index is now there.
 */
export async function ensurePackageTable(objectql: IDataEngine): Promise<PackageTableDialect> {
  const dialect = resolvePackageTableDialect(objectql);
  const statements = PACKAGE_TABLE_STATEMENTS[dialect];
  const execute = (sql: string) => objectql.execute!({ sql });

  if ((await probePackageTable(objectql)) !== true) {
    // [#41874] On MySQL the table takes the driver's exact text collation.
    await execute(dialect === 'mysql' ? mysqlPackageCreateTable(await defaultDriverTextCollation(objectql)) : statements.createTable);
  }

  const probe = statements.latestIndexProbe
    ?? LATEST_INDEX_PROBE_FOR_DRIVER_DIALECT.get(defaultDriverDialectName(objectql) ?? '');
  if (probe === undefined) {
    await execute(statements.createLatestIndex);
    return dialect;
  }
  if (hasRows(await execute(probe))) return dialect;
  try {
    await execute(statements.createLatestIndex);
  } catch (refusal) {
    if (hasRows(await execute(probe))) return dialect;
    throw refusal;
  }
  return dialect;
}

/** What {@link explainPackageTableRefusal} reads about the role a PostgreSQL server connects as. */
const POSTGRES_ROLE_RIGHTS_SQL =
  'SELECT current_user AS role_name, current_schema() AS schema_name, '
    + "to_regclass('sys_packages') IS NOT NULL AS table_exists, "
    + "has_schema_privilege(current_schema(), 'CREATE') AS may_create, "
    + "has_table_privilege(to_regclass('sys_packages'), 'SELECT') AS may_read, "
    + "(SELECT pg_has_role(c.relowner, 'USAGE') FROM pg_class c WHERE c.oid = to_regclass('sys_packages')) AS owns_table";

/**
 * [#42845] After a refused {@link ensurePackageTable} on PostgreSQL: which right
 * the server's role is missing, and what to do about it. Read from the catalog,
 * never from the refusal's text or code: the raw-SQL seam declares its own fault
 * and says nothing about the cause.
 *
 * `undefined` when the rights do not explain the refusal, on any other dialect,
 * and when the read itself fails: the refusal then speaks for itself.
 */
export async function explainPackageTableRefusal(objectql: IDataEngine): Promise<string | undefined> {
  if (defaultDriverDialectName(objectql) !== 'postgres') return undefined;
  let rights: Record<string, unknown> | undefined;
  try {
    const result = await objectql.execute!({ sql: POSTGRES_ROLE_RIGHTS_SQL });
    rights = (Array.isArray(result) ? result : (result as { rows?: unknown[] } | null | undefined)?.rows)?.[0] as
      Record<string, unknown> | undefined;
  } catch {
    return undefined;
  }
  if (rights === undefined || rights === null) return undefined;
  const role = `"${String(rights.role_name)}"`;
  const skip = 'OS_SKIP_SCHEMA_SYNC=1 starts the server without creating or checking tables; use it only on a database that is up to date.';

  if (rights.table_exists === false) {
    if (rights.may_create === true) return undefined;
    const schema = typeof rights.schema_name === 'string' ? `schema "${rights.schema_name}"` : 'any schema on its search_path';
    return (
      `The table sys_packages is missing, and the database user ${role} may not create it: it has no CREATE privilege on ${schema}. `
        + `Run 'os migrate apply' with a role that has that privilege, or grant it to ${role}, then start again. ${skip}`
    );
  }
  if (rights.table_exists !== true) return undefined;
  if (rights.may_read === false) {
    return (
      `The table sys_packages exists, and the database user ${role} may not use it. `
        + `Grant ${role} SELECT, INSERT, UPDATE and DELETE on the ObjectStack tables, then start again.`
    );
  }
  if (rights.owns_table === false) {
    return (
      `The index idx_packages_latest on sys_packages is missing, and the database user ${role} may not create it: `
        + `only the table's owner may. Run 'os migrate apply' with the role that owns the tables, then start again. ${skip}`
    );
  }
  return undefined;
}
