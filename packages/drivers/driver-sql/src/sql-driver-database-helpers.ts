// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29520 codemod] The "Database helpers" section of `SqlDriver`: the bodies of
 * `sqliteFilename`, `ensureDatabaseExists`, `createDatabase`,
 * `setFileColumnsMovedResolver`, `setTenantKeyCertifiedResolver`,
 * `isTenantKeyCertified`, `resolveFileColumnsMoved`, `mediaColumnIsJson`,
 * `isJsonField` moved out of `sql-driver.ts` whole (split
 * by #29598 and #30249).
 *
 * A MOVE, not a redesign. {@link DatabaseHelpersFacet} is a stateless facet of `SqlDriver`
 * (ruling 6624345766): each static method of it is the body of the `SqlDriver`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `SqlDriver`.
 *
 * The bodies reach the class through {@link DatabaseHelpersHost}: exactly the
 * `SqlDriver` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `databaseHelpersHost` in
 * `sql-driver-facet-hosts.ts`, built once per driver by the class's static
 * block. Methods go as closures that call them on the driver at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * driver.
 *
 * `SqlDriver` here is `SqlDriverStatics` (imported AS `SqlDriver`): forwarders to the
 * statics the bodies read, private ones included, which the class fills in a
 * static block; the class as a type is `SqlDriverClass`.
 *
 * Values that stayed in `sql-driver.ts` are imported from it (lever (a) of
 * ruling 6591753301); every use is inside a function body, so the import
 * cycle is never read at evaluation time. `index.ts` re-exports nothing from
 * this module.
 */

import { FILE_REFERENCE_TYPES } from '@objectstack/spec/data';
import { SqliteDatabaseFileError, makeDatabaseDirectory } from './sqlite-database-file.js';
import knex from 'knex';
import { withReportedConnectFailure } from './pg-connect-attempt.js';
import { JSON_COLUMN_TYPES, PRE_DDL_QUESTION_SCOPE, isMultiValuedColumn } from './sql-driver-top-level.js';
import { SqlDriverStatics as SqlDriver } from './sql-driver.js';
import type { SqlDriver as SqlDriverClass } from './sql-driver.js';

/**
 * The `SqlDriver` members the bodies of {@link DatabaseHelpersFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface DatabaseHelpersHost {
  readonly config: SqlDriverClass['config'];
  createDatabase: SqlDriverClass['createDatabase'];
  fileColumnsMoved: SqlDriverClass['fileColumnsMoved'];
  fileColumnsMovedAsked: SqlDriverClass['fileColumnsMovedAsked'];
  readonly fileColumnsMovedDeclared: SqlDriverClass['fileColumnsMovedDeclared'];
  fileColumnsMovedResolver: SqlDriverClass['fileColumnsMovedResolver'];
  readonly isMysql: SqlDriverClass['isMysql'];
  readonly isPostgres: SqlDriverClass['isPostgres'];
  readonly isSqlite: SqlDriverClass['isSqlite'];
  readonly knex: SqlDriverClass['knex'];
  readonly logger: SqlDriverClass['logger'];
  mediaColumnIsJson: SqlDriverClass['mediaColumnIsJson'];
  readonly openedEmptyInMemory: SqlDriverClass['openedEmptyInMemory'];
  readonly schemaMode: SqlDriverClass['schemaMode'];
  sqliteFilename: SqlDriverClass['sqliteFilename'];
  tenantKeyCertified: SqlDriverClass['tenantKeyCertified'];
  tenantKeyCertifiedReadFailureReported: SqlDriverClass['tenantKeyCertifiedReadFailureReported'];
  tenantKeyCertifiedResolver: SqlDriverClass['tenantKeyCertifiedResolver'];
}

/**
 * [#42112] The statement `createDatabase` runs to create the database the
 * driver is configured for, when the server answers that it does not exist.
 *
 * On the MySQL family the database is created `CHARACTER SET utf8mb4`, naming
 * no collation, so the server gives it its own default collation for utf8mb4
 * (MySQL 8 `utf8mb4_0900_ai_ci`, MariaDB `utf8mb4_general_ci`). Without the
 * clause the database took the server's `character_set_server`, which is
 * `latin1` on many installations, and on such a database every table the
 * driver creates keeps the default collation: the exact text collation of
 * `mysql-text-collation.ts` is applied only where the database's character set
 * is utf8mb4, so text equality there kept folding case and accents. The
 * collation itself is not chosen here: each table the driver creates names its
 * own, and a table created by anything else keeps the server's choice.
 *
 * `IF NOT EXISTS` stays: a database that already exists is never altered. Its
 * character set is the operator's, and changing it is a migration, not a
 * side effect of a boot. PostgreSQL is unchanged: its encoding comes from the
 * template database.
 *
 * Module-local, not a `SqlDriver` method, so no published entry point moves.
 */
export function createDatabaseStatement(dialect: 'postgres' | 'mysql', dbName: string): string {
  // The name is an identifier: quoted for its dialect, the quote character
  // doubled. An empty name, or one holding a NUL character, names no database.
  if (typeof dbName !== 'string' || dbName === '' || dbName.includes('\0')) {
    throw new Error(
      'The database cannot be created: the datasource names no database, or its name holds a NUL character. ' +
        'Correct `database` in the connection settings, or the database in the connection URL.',
    );
  }
  if (dialect === 'postgres') return `CREATE DATABASE "${dbName.replace(/"/g, '""')}"`;
  return `CREATE DATABASE IF NOT EXISTS \`${dbName.replace(/`/g, '``')}\` CHARACTER SET utf8mb4`;
}

/** The bodies of the "Database helpers" section of `SqlDriver`: a stateless facet, called by the class's stubs. */
export class DatabaseHelpersFacet {
  /** The body of `SqlDriver#sqliteFilename`; the method's docblock there is its contract. */
  static sqliteFilename(this: Pick<DatabaseHelpersHost, 'config' | 'isSqlite' | 'openedEmptyInMemory'>): string | null {
    if (!this.isSqlite) return null;
    // Redirected to `:memory:` because the declared file did not exist and the
    // host asked not to create one (#6743). `this.config` still names the
    // declared target — on purpose, so the CLI can print it — but NO on-disk
    // file backs this connection, which is precisely what this method reports.
    // Both callers depend on that reading: `ensureDatabaseExists` would
    // otherwise `mkdir` the state directory this mode exists to avoid, and
    // `applySqliteJournalMode` would try to put an in-memory database in WAL.
    if (this.openedEmptyInMemory) return null;
    const conn = (this.config as any).connection;
    const filename = typeof conn === 'string' ? conn : conn?.filename;
    if (typeof filename !== 'string' || filename === '') return null;
    return filename.startsWith(':') ? null : filename;
  }

  /** The body of `SqlDriver#ensureDatabaseExists`; the method's docblock there is its contract. */
  static async ensureDatabaseExists(this: Pick<DatabaseHelpersHost, 'config' | 'createDatabase' | 'isMysql' | 'isPostgres' | 'isSqlite' | 'knex' | 'schemaMode' | 'sqliteFilename'>) {
    // SQLite auto-creates database files but NOT parent directories.
    // Ensure the directory exists so better-sqlite3 can create the file — with
    // a bounded walk, never Node's recursive mkdir, which loops forever on a
    // path like `/proc/x/` (#23696, see `makeDatabaseDirectory`).
    if (this.isSqlite) {
      const filename = this.sqliteFilename();
      if (filename) {
        const { dirname } = await import('node:path');
        const dir = dirname(filename);
        if (dir && dir !== '.') {
          try {
            await makeDatabaseDirectory(dir);
          } catch (e) {
            throw new SqliteDatabaseFileError(filename, `cannot be created: its directory '${dir}' could not be made`, e);
          }
        }
      }
      return;
    }

    // Only PostgreSQL and MySQL support programmatic database creation
    if (!this.isPostgres && !this.isMysql) return;

    try {
      await this.knex.raw('SELECT 1');
    } catch (e: any) {
      // [#46606] A guest creates nothing on the server: a database that is not
      // there is a mistyped name, and the server's own answer says so.
      if (this.schemaMode !== 'managed') throw e;
      // PostgreSQL: '3D000' = database does not exist
      // MySQL:      'ER_BAD_DB_ERROR' (errno 1049) = unknown database
      if (
        e.code === '3D000' ||
        e.code === 'ER_BAD_DB_ERROR' ||
        e.errno === 1049
      ) {
        // A URL beside other settings (`{ connectionString, … }`, `{ uri, … }`)
        // names its database only inside the URL, which the maintenance
        // connection cannot replace: the server's own answer stands.
        const conn = (this.config as any).connection;
        if (conn && typeof conn === 'object' && !conn.database && (conn.connectionString || conn.uri)) throw e;
        await this.createDatabase();
      } else {
        throw e;
      }
    }
  }

  /** The body of `SqlDriver#createDatabase`; the method's docblock there is its contract. */
  static async createDatabase(this: Pick<DatabaseHelpersHost, 'config' | 'isMysql' | 'isPostgres' | 'knex'>) {
    const config = this.config as any;
    const connection = config.connection;
    let dbName = '';
    const adminConfig = { ...config };

    if (this.isPostgres) {
      // PostgreSQL: connect to the 'postgres' maintenance database
      if (typeof connection === 'string') {
        const url = new URL(connection);
        // `pg`'s own reading of the URL, so the database created is the one it connects to.
        const { driver, connectionSettings } = this.knex.client;
        dbName = url.pathname.slice(1) && new driver.Client(connectionSettings).database;
        url.pathname = '/postgres';
        adminConfig.connection = url.toString();
      } else {
        dbName = connection.database;
        adminConfig.connection = { ...connection, database: 'postgres' };
      }
    } else if (this.isMysql) {
      // MySQL: connect without specifying a database
      if (typeof connection === 'string') {
        const url = new URL(connection);
        dbName = decodeURIComponent(url.pathname.slice(1)); // as mysql2 reads it
        url.pathname = '/';
        adminConfig.connection = url.toString();
      } else {
        dbName = connection.database;
        const { database: _db, ...rest } = connection;
        adminConfig.connection = rest;
      }
    } else {
      return; // Unsupported dialect for auto-creation
    }

    // Built first: a name that names no database is refused before a connection opens.
    const statement = createDatabaseStatement(this.isPostgres ? 'postgres' : 'mysql', dbName);
    // Same connect bound as the main pool (#3769) — this admin connection is
    // opened during boot against the very server we already suspect might be
    // unreachable, so it must not be the one place that waits 30s.
    const adminKnex = withReportedConnectFailure(knex(SqlDriver.withConnectBound(adminConfig)), this.isPostgres);
    try {
      await adminKnex.raw(statement);
    } finally {
      await adminKnex.destroy();
    }
  }

  /** The body of `SqlDriver#setFileColumnsMovedResolver`; the method's docblock there is its contract. */
  static setFileColumnsMovedResolver(this: Pick<DatabaseHelpersHost, 'fileColumnsMovedAsked' | 'fileColumnsMovedDeclared' | 'fileColumnsMovedResolver'>, resolve: () => boolean | Promise<boolean>): boolean {
    if (this.fileColumnsMovedDeclared) return false;
    if (this.fileColumnsMovedAsked) return false;
    this.fileColumnsMovedResolver = resolve;
    return true;
  }

  /** The body of `SqlDriver#setTenantKeyCertifiedResolver`; the method's docblock there is its contract. */
  static setTenantKeyCertifiedResolver(this: Pick<DatabaseHelpersHost, 'tenantKeyCertified' | 'tenantKeyCertifiedResolver'>, resolve: () => boolean | Promise<boolean>): void {
    this.tenantKeyCertifiedResolver = resolve;
    this.tenantKeyCertified = undefined;
  }

  /** The body of `SqlDriver#isTenantKeyCertified`; the method's docblock there is its contract. */
  static async isTenantKeyCertified(this: Pick<DatabaseHelpersHost, 'logger' | 'tenantKeyCertified' | 'tenantKeyCertifiedReadFailureReported' | 'tenantKeyCertifiedResolver'>): Promise<boolean> {
    if (this.tenantKeyCertified) return true;
    const resolver = this.tenantKeyCertifiedResolver;
    if (!resolver) return false;
    try {
      // Asked inside the pre-DDL scope: a store whose ledger does not exist
      // yet answers with a refused read, which is not a fault (see
      // {@link PRE_DDL_QUESTION_SCOPE}).
      if ((await PRE_DDL_QUESTION_SCOPE.run(true, resolver)) !== true) return false;
    } catch (e: any) {
      // Not knowing reads as "not certified": the forms stay distinct and an
      // 18.0 index is reported as a destructive recreate_index, which nothing
      // applies unattended (safe-only boot reconcile, the artifact gate,
      // `--allow-destructive`). Said once, so that report is not taken for a
      // verdict on a certified store.
      if (!this.tenantKeyCertifiedReadFailureReported) {
        this.tenantKeyCertifiedReadFailureReported = true;
        this.logger.warn(
          `[schema-drift] could not read whether this database is certified for the organization-ownership shape ` +
            `(${e?.message ?? e}); an index keyed COALESCE(<tenant>, …) on a nullable tenant column is compared ` +
            `as a different constraint from the plain key until it can be read.`,
        );
      }
      return false;
    }
    this.tenantKeyCertified = true;
    return true;
  }

  /** The body of `SqlDriver#resolveFileColumnsMoved`; the method's docblock there is its contract. */
  static async resolveFileColumnsMoved(this: Pick<DatabaseHelpersHost, 'fileColumnsMoved' | 'fileColumnsMovedAsked' | 'fileColumnsMovedResolver'>): Promise<void> {
    const resolver = this.fileColumnsMovedResolver;
    if (!resolver) {
      // A driver with nothing to ask has still settled its arm: `false`, the
      // JSON encoding, which is what it will keep for the rest of its life.
      // Recorded so a resolver supplied AFTER the first `initObjects` is
      // refused rather than silently changing an already-frozen answer.
      this.fileColumnsMovedAsked = true;
      return;
    }
    this.fileColumnsMovedAsked = true;
    this.fileColumnsMovedResolver = undefined;
    try {
      // [#20768] Asked inside the pre-DDL scope. On a new database the ledger
      // the resolver reads does not exist yet, and that refusal is not a
      // fault. The answer is unchanged — see {@link PRE_DDL_QUESTION_SCOPE}.
      this.fileColumnsMoved = (await PRE_DDL_QUESTION_SCOPE.run(true, resolver)) === true;
    } catch {
      this.fileColumnsMoved = false;
    }
  }

  /** The body of `SqlDriver#mediaColumnIsJson`; the method's docblock there is its contract. */
  static mediaColumnIsJson(this: Pick<DatabaseHelpersHost, 'fileColumnsMoved'>): boolean {
    return !this.fileColumnsMoved;
  }

  /** The body of `SqlDriver#isJsonField`; the method's docblock there is its contract. */
  static isJsonField(this: Pick<DatabaseHelpersHost, 'mediaColumnIsJson'>, type: string, field: any): boolean {
    if (!isMultiValuedColumn(type, field) && FILE_REFERENCE_TYPES.has(type)) return this.mediaColumnIsJson();
    return JSON_COLUMN_TYPES.has(type) || isMultiValuedColumn(type, field);
  }
}
