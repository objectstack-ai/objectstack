// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42787] The key of a row whose caller supplied none, in a form the table's
 * key column can hold.
 *
 * The driver mints a nanoid for such a row, which is the platform's own key: a
 * table the platform makes keys on `varchar(255)`. An imported table
 * (ADR-0015 `external`) keys as its own system decided, and two common shapes
 * refuse a nanoid outright: a uuid column (`uuid`, `uniqueidentifier`,
 * `RAW(16)`, MySQL's `BINARY(16)`) and a number the database hands out (`IDENTITY`, `AUTO_INCREMENT`,
 * SQLite's `INTEGER PRIMARY KEY`, a sequence default, a trigger).
 *
 * So the column's type is read from the database's catalog and decides
 * ({@link InsertKeySource}). Read rather than declared, for the reason
 * `oracleRawUuidColumns` gives: a `text` id field is the pairing for all of
 * them, so nothing an author writes tells them apart.
 *
 * # Which objects ask
 *
 * The external ones, on every dialect (#43023; SQL Server and Oracle alone
 * before). A table the platform made is answered `'nanoid'` with no read.
 *
 * # What a read costs, and when it fails
 *
 * One catalog query per table per connection pool, the first time a row
 * arrives without a key. A read that fails, or finds no such column (a synonym,
 * a table the login cannot see), answers `'nanoid'` and records nothing, so the
 * next insert asks again. A host with a `keyCatalog` of its own gets the error
 * of a failed read instead, and its insert is not sent.
 *
 * # A number nothing fills in
 *
 * [#43139] A key column that is not declared a key may be NULL. When nothing
 * fills such a number, SQL Server and Oracle store the row with no key, where
 * no id reaches it again, so the insert is refused before it is sent
 * ({@link missingKeyError}). Three cases are left to the database as before,
 * because the catalog does not say what the row gets: a view, a table with a
 * trigger that may set the key, and on Oracle a table the login holds no
 * `INSERT` grant on, whose triggers it may not be shown.
 *
 * # A key MySQL does not answer, or cannot hold
 *
 * [#47223] MySQL answers one key it makes, that of an `AUTO_INCREMENT` column.
 * What a trigger, or a default that is an expression, put in another number key
 * is not to be learnt after the insert without a guess at the row. A literal
 * default can be read, but it is the same for every row: the first create would
 * take it (0, in many old tables), the next is a duplicate, and an upsert would
 * change the record that has it. A login without the `TRIGGER` privilege is not
 * shown the trigger that replaces it, either. So a row without a key is refused
 * for all of them (`'unreported'`).
 *
 * [#47224] A column that cannot hold the driver's own id is refused as well
 * (`'unfit'`): without strict mode MySQL cuts the id to the column, or stores 0,
 * and the row is there under a key that nobody was told.
 *
 * [#47122] So is one for a number key that nothing is seen to fill (`'unset'`): the
 * driver's own id is no number.
 *
 * All three readings are held, since a numeric id asks for one too. A row that is to be
 * refused by one {@link READING_TRUSTED_MS} old reads the catalog again, and no
 * other row does. Where that read fails, the refusal stands: the driver's own id
 * would be cut to the column it was refused for.
 *
 * An id sent as `null` or as an empty text is no key either, so a row of an
 * external table carrying one is a row without a key ({@link dropEmptyKey}).
 *
 * The module imports `sql-driver.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports {@link assignInsertKeys} for a driver
 * that sends its own INSERT.
 */

import { randomUUID } from 'node:crypto';
import type { DriverOptions } from '@objectstack/spec/data';
import { validationFailure, VALIDATION_FAILED_STATUS } from '@objectstack/types';
import type { Knex } from 'knex';
import { nanoid } from 'nanoid';
import { DEFAULT_ID_LENGTH } from './sql-driver-top-level.js';
import { READING_TRUSTED_MS, type KeyCatalog } from './sql-driver-federated-key-text.js';
import type { SqlDriver } from './sql-driver.js';

/**
 * Who makes the key of a row that arrived without one.
 *
 * - `'nanoid'`: the driver, the platform's own form. A text key column.
 * - `'uuid'`: the driver, a random uuid. A uuid key column, with or without a
 *   default of its own: a uuid written is the one form it always accepts.
 * - `'database'`: the database. A numeric key column can hold neither form, so
 *   the INSERT names no key at all, and the identity, default or trigger that
 *   fills it does. Where nothing fills a NOT NULL column, the database's own
 *   refusal says the key is missing; where nothing fills one that may be NULL,
 *   {@link insertKeySource} refuses.
 */
export type InsertKeySource = 'nanoid' | 'uuid' | 'database';

/** The `SqlDriver` members this module reads; the hosts of `create`, `bulkCreate` and `upsert` carry them. */
export interface InsertKeyHost {
  getBuilder: SqlDriver['getBuilder'];
  /** Filled by `registerExternalObject` alone, so a name in it is an external object. */
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
  remoteColumn: SqlDriver['remoteColumn'];
  /** Reads the catalog in place of the knex client: see `KeyColumnHost`. A read that fails is thrown. */
  readonly keyCatalog?: KeyCatalog;
  /** Whether this driver created the object's table, where `physicalTableByObject` names those too. */
  ownsTableOf?(object: string): boolean;
}

/** Whether `object` lives in a table this driver did not create. */
export const isExternal = (host: InsertKeyHost, object: string): boolean =>
  host.physicalTableByObject[object] !== undefined && !host.ownsTableOf?.(object);

/** Why a row that arrived without a key is refused, as the end of a sentence that begins with its key column. See the module docblock. */
const REFUSED = {
  unfilled:
    'is a number that may be empty, and ' +
    'the database fills it with nothing (no identity, no default, no trigger), so the record would be stored without ' +
    'a key. Send an id, or have the database generate one for that column.',
  unreported:
    'may be filled by a default or a trigger of the database, and MySQL does not say which key a new row got, ' +
    'so the stored record could not be answered. Send an id, or make the column an integer with AUTO_INCREMENT.',
  unset:
    'is a number that nothing in the database is seen to fill (no AUTO_INCREMENT, no default, no trigger), ' +
    'so the record would have no key of its own. Send an id, or make the column an integer with AUTO_INCREMENT.',
  unfit:
    `cannot hold the id the platform makes, a text of ${DEFAULT_ID_LENGTH} characters, ` +
    'so the record would be stored under another key. Send an id that the column can hold.',
} as const;

/** A catalog's answer: a source, or why there is none. */
export type KeyReading = InsertKeySource | keyof typeof REFUSED;

const isRefused = (read: KeyReading): read is keyof typeof REFUSED => read in REFUSED;
type KeyReader = (runner: Pick<Knex, 'raw'>, path: string[], column: string) => Promise<KeyReading | undefined>;

/** By the dialect knex compiles for; one that is not listed keeps the nanoid. */
const KEY_READERS: Readonly<Record<string, KeyReader>> = {
  postgresql: postgresKeySource,
  cockroachdb: postgresKeySource,
  mysql: mysqlKeySource,
  sqlite3: sqliteKeySource,
  mssql: mssqlKeySource,
  oracle: oracleKeySource,
};

const POSTGRES_NUMERIC = new Set(['int2', 'int4', 'int8', 'numeric', 'float4', 'float8']);
const MSSQL_NUMERIC = new Set(['tinyint', 'smallint', 'int', 'bigint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney']);
const ORACLE_NUMERIC = new Set(['NUMBER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE']);

/** The readings, per root knex client: a reconnect starts with none. */
const readings = new WeakMap<object, Map<string, { read: KeyReading; readAt: number }>>();

/** What makes the key of a row `object` is given without one: refused where nothing does. See the module docblock. */
export async function insertKeySource(host: InsertKeyHost, object: string, options?: DriverOptions): Promise<InsertKeySource> {
  const read = await insertKeyReading(host, object, options, true);
  if (isRefused(read)) throw missingKeyError(object, host.remoteColumn(object, 'id', 'id'), read);
  return read;
}

/**
 * {@link insertKeySource} for a caller that has a key to write, which a column in
 * {@link REFUSED} takes like any other. `refusing`: a held reading that refuses
 * is read again when it is old.
 */
export async function insertKeyReading(host: InsertKeyHost, object: string, options?: DriverOptions, refusing = false): Promise<KeyReading> {
  if (!isExternal(host, object)) return 'nanoid';
  // No options: the root client is the cache's key. The builder is where the
  // object's physical table and schema are resolved, as its INSERT gets them.
  const builder = host.getBuilder(object) as unknown as {
    client: Knex.Client;
    _single?: { table?: unknown; schema?: unknown };
  };
  const table = builder._single?.table;
  const readKey = KEY_READERS[String((builder.client as { dialect?: unknown }).dialect)];
  if (typeof table !== 'string' || readKey === undefined) return 'nanoid';
  const schema = typeof builder._single?.schema === 'string' ? builder._single.schema : undefined;
  const column = host.remoteColumn(object, 'id', 'id');

  let known = readings.get(builder.client);
  if (known === undefined) readings.set(builder.client, (known = new Map()));
  const key = JSON.stringify([schema ?? null, table, column]);
  const held = known.get(key);
  if (held !== undefined && !(refusing && isRefused(held.read) && Date.now() - held.readAt >= READING_TRUSTED_MS)) return held.read;

  // `remoteName` may spell its schema (`dbo.customers`), which knex splits in
  // the statement; the catalog is asked for the same relation.
  const path = [...(schema === undefined ? [] : [schema]), ...table.split('.')];
  // On the caller's own connection inside its transaction: a second one could
  // wait on a pool the transaction holds.
  const runner = (host.keyCatalog ?? options?.transaction ?? builder.client) as Pick<Knex, 'raw'>;
  let read: KeyReading | undefined;
  try {
    read = await readKey(runner, path, column);
  } catch (error) {
    if (host.keyCatalog !== undefined) throw error;
    return held?.read ?? 'nanoid';
  }
  if (read === undefined) return held?.read ?? 'nanoid';
  // Not held: a default or an identity added later is seen by the next insert.
  if (read === 'unfilled') return read;
  known.set(key, { read, readAt: Date.now() });
  return read;
}

/** The refusal of a row whose key the caller has to supply. */
function missingKeyError(object: string, column: string, why: keyof typeof REFUSED): Error {
  const message = `id is required to create a '${object}' record: its key column "${column}" ${REFUSED[why]}`;
  const err = validationFailure(message, [{ field: 'id', code: 'required', message }]) as Error & { status?: number; object?: string };
  err.status = VALIDATION_FAILED_STATUS;
  err.object = object;
  return err;
}

/**
 * `to_regclass` resolves the name as the INSERT does, `search_path` included,
 * and a domain answers as the type it is made of.
 *
 * A numeric column that may be NULL and has no default is not left to the
 * database: nothing would refuse the row, and it would be stored with no key.
 */
async function postgresKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<InsertKeySource | undefined> {
  const { rows } = (await runner.raw(
    `SELECT COALESCE(b.typname, t.typname) AS type, (a.attnotnull OR a.atthasdef) AS filled
       FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_type b ON t.typtype = 'd' AND b.oid = t.typbasetype
      WHERE a.attrelid = to_regclass(?) AND a.attname = ? AND NOT a.attisdropped`,
    [path.map((part) => `"${part.replace(/"/g, '""')}"`).join('.'), column],
  )) as unknown as { rows: Array<{ type: string; filled: boolean }> };
  const found = rows[0];
  if (found === undefined) return undefined;
  if (found.type === 'uuid') return 'uuid';
  return POSTGRES_NUMERIC.has(found.type) && found.filled ? 'database' : 'nanoid';
}

/** MySQL's number types, whose keys `sql-driver-federated-key-text.ts` judges before the statement. */
const MYSQL_NUMERIC = /^(?:(?:tiny|small|medium|big)?int|decimal|float|double)$/;
/** The types that keep a text as it is, up to their length. `BINARY` fills it up with zero bytes. */
const MYSQL_KEEPS_TEXT = /^(?:(?:var)?char|varbinary|(?:tiny|medium|long)?(?:text|blob))$/;

/**
 * `AUTO_INCREMENT` alone is the database's: MySQL answers no other key it
 * makes, so the row could not be read back (see the module docblock). It is
 * answered when a trigger set it, too. MySQL has no uuid type (a `char(36)`
 * column holds a nanoid); MariaDB has one. A `BINARY(16)` column is
 * a uuid kept as bytes (#43139): the 16 characters a nanoid has fit it, but no
 * id a read answers would be the one written. A text column whose default is
 * `uuid()` gets what that default makes.
 *
 * A number nothing is seen to fill in is `'unset'`: a view and a login without
 * the `TRIGGER` privilege do not show everything that does.
 */
async function mysqlKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<KeyReading | undefined> {
  const [rows] = (await runner.raw(
    `SELECT c.DATA_TYPE AS type, c.CHARACTER_MAXIMUM_LENGTH AS length, c.EXTRA AS extra, c.COLUMN_DEFAULT AS preset,
            EXISTS (SELECT 1 FROM information_schema.TRIGGERS g
                     WHERE g.EVENT_OBJECT_SCHEMA = c.TABLE_SCHEMA AND g.EVENT_OBJECT_TABLE = c.TABLE_NAME
                       AND g.EVENT_MANIPULATION = 'INSERT' AND g.ACTION_TIMING = 'BEFORE') AS triggered
       FROM information_schema.COLUMNS c
      WHERE c.TABLE_SCHEMA = COALESCE(?, DATABASE()) AND c.TABLE_NAME = ? AND c.COLUMN_NAME = ?`,
    [path.length > 1 ? path[path.length - 2]! : null, path[path.length - 1]!, column],
  )) as unknown as [Array<{ type: string; length: number | string | null; extra: string; preset?: string | null; triggered?: number }>];
  const found = rows[0];
  if (found === undefined) return undefined;
  const { type, preset } = found;
  const length = Number(found.length);
  if (found.extra.includes('auto_increment')) return 'database';
  if (type === 'uuid' || (type === 'binary' && length === 16)) return 'uuid';
  if (MYSQL_KEEPS_TEXT.test(type) && length >= DEFAULT_ID_LENGTH) return length >= 36 && /^uuid\(\)$/i.test(preset ?? '') ? 'uuid' : 'nanoid';
  if (!MYSQL_NUMERIC.test(type)) return 'unfit';
  // MariaDB spells "no default" as the text NULL.
  return Number(found.triggered) === 1 || (preset != null && preset !== 'NULL') ? 'unreported' : 'unset';
}

/**
 * SQLite fills one kind of key, the rowid under another name: a table's only
 * key column, declared exactly `INTEGER`, with no index behind the key (a
 * `WITHOUT ROWID` table and `INTEGER PRIMARY KEY DESC` each have one). Any other
 * column takes a text of any form, so a `uuid` column gets the form it names.
 */
async function sqliteKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<InsertKeySource | undefined> {
  const table = path[path.length - 1]!;
  const schema = path.length > 1 ? path[path.length - 2]! : 'main';
  const rows = (await runner.raw(
    `SELECT upper(c.type) AS type, c.pk AS pk,
            (SELECT count(*) FROM pragma_table_info(?, ?) WHERE pk > 0) AS keys,
            (SELECT count(*) FROM pragma_index_list(?, ?) WHERE origin = 'pk') AS indexes
       FROM pragma_table_info(?, ?) AS c WHERE lower(c.name) = lower(?)`,
    [table, schema, table, schema, table, schema, column],
  )) as unknown as Array<{ type: string; pk: number; keys: number; indexes: number }>;
  const found = rows[0];
  if (found === undefined) return undefined;
  if (found.type === 'UUID') return 'uuid';
  return found.type === 'INTEGER' && found.pk === 1 && found.keys === 1 && found.indexes === 0 ? 'database' : 'nanoid';
}

/**
 * `OBJECT_ID` resolves the name as the INSERT does; an alias type answers as the type it is made of.
 *
 * `DEFAULT NULL` fills nothing. Its text is hidden from a login without VIEW
 * DEFINITION, for which the column counts as one with a default.
 */
async function mssqlKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<KeyReading | undefined> {
  const found = await mssqlKeyFacts(runner, path, column, true);
  if (found === undefined) return undefined;
  if (found.type === 'uniqueidentifier') return 'uuid';
  if (!MSSQL_NUMERIC.has(found.type)) return 'nanoid';
  return found.unfilled ? 'unfilled' : 'database';
}

/** What the catalog says of a key column; `nullableOnly` leaves a NOT NULL one to the database's own refusal. */
async function mssqlKeyFacts(
  runner: Pick<Knex, 'raw'>, path: string[], column: string, nullableOnly: boolean,
): Promise<{ type: string; unfilled: boolean } | undefined> {
  const relation = path.map((part) => `[${part.replace(/]/g, ']]')}]`).join('.');
  const rows = (await runner.raw(
    `SELECT TYPE_NAME(c.system_type_id) AS type,
            CASE WHEN ${nullableOnly ? 'c.is_nullable = 1 AND ' : ''}c.is_identity = 0 AND c.is_computed = 0
                  AND (c.default_object_id = 0 OR OBJECT_DEFINITION(c.default_object_id) = '(NULL)')
                  AND OBJECTPROPERTY(c.object_id, 'IsUserTable') = 1
                  AND NOT EXISTS (SELECT 1 FROM sys.triggers t JOIN sys.trigger_events e ON e.object_id = t.object_id
                                   WHERE t.parent_id = c.object_id AND t.is_disabled = 0 AND e.type_desc = 'INSERT')
                 THEN 1 ELSE 0 END AS unfilled
       FROM sys.columns c WHERE c.object_id = OBJECT_ID(?) AND c.name = ?`,
    [relation, column],
  )) as unknown as Array<{ type: string; unfilled: number }>;
  const found = rows[0];
  return found === undefined ? undefined : { type: found.type, unfilled: found.unfilled === 1 };
}

/**
 * The owner is resolved as `oracleRawUuidColumns` resolves it.
 *
 * Only a trigger that runs before the row is stored can set its key. One can
 * be hidden from a login whose right to insert is `INSERT ANY TABLE` and no
 * `INSERT` grant on the table, so for such a login nothing is said to be
 * unfilled. A default
 * once given can only be taken back as `DEFAULT NULL`, which fills nothing.
 */
async function oracleKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<KeyReading | undefined> {
  const found = await oracleKeyFacts(runner, path, column, true);
  if (found === undefined) return undefined;
  if (found.uuid) return 'uuid';
  if (!ORACLE_NUMERIC.has(found.type)) return 'nanoid';
  return found.unfilled ? 'unfilled' : 'database';
}

/** {@link mssqlKeyFacts} for Oracle. */
async function oracleKeyFacts(
  runner: Pick<Knex, 'raw'>, path: string[], column: string, nullableOnly: boolean,
): Promise<{ type: string; uuid: boolean; unfilled: boolean } | undefined> {
  const table = path[path.length - 1]!;
  const owner = path.length > 1 ? path[path.length - 2]! : undefined;
  const rows = (await runner.raw(
    `SELECT c.DATA_TYPE, c.DATA_LENGTH, c.DATA_DEFAULT,
            CASE WHEN ${nullableOnly ? `c.NULLABLE = 'Y'` : '1 = 1'}
                  AND EXISTS (SELECT 1 FROM ALL_TABLES t WHERE t.OWNER = c.OWNER AND t.TABLE_NAME = c.TABLE_NAME)
                  AND (c.OWNER = USER OR EXISTS (SELECT 1 FROM ALL_TAB_PRIVS p
                                                  WHERE p.TABLE_SCHEMA = c.OWNER AND p.TABLE_NAME = c.TABLE_NAME AND p.PRIVILEGE = 'INSERT'))
                  AND NOT EXISTS (SELECT 1 FROM ALL_TRIGGERS g
                                   WHERE g.TABLE_OWNER = c.OWNER AND g.TABLE_NAME = c.TABLE_NAME AND g.STATUS = 'ENABLED'
                                     AND g.TRIGGERING_EVENT LIKE '%INSERT%' AND g.TRIGGER_TYPE IN ('BEFORE EACH ROW', 'COMPOUND'))
                 THEN 1 ELSE 0 END AS UNFILLED
       FROM ALL_TAB_COLUMNS c WHERE c.OWNER = ${owner === undefined ? `SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')` : '?'} ` +
      'AND c.TABLE_NAME = ? AND c.COLUMN_NAME = ?',
    [...(owner === undefined ? [] : [owner]), table, column],
  )) as unknown as Array<{ DATA_TYPE: string; DATA_LENGTH: number; DATA_DEFAULT?: string | null; UNFILLED?: number }>;
  const found = rows[0];
  if (found === undefined) return undefined;
  const noDefault = /^\s*(?:null\s*)?$/i.test(found.DATA_DEFAULT ?? '');
  return { type: found.DATA_TYPE, uuid: found.DATA_TYPE === 'RAW' && found.DATA_LENGTH === 16, unfilled: found.UNFILLED === 1 && noDefault };
}

/**
 * Who makes the key of a new row of a table, as an introspection says it.
 *
 * - `'database'`: an identity, a default, or a trigger that may set it. On MySQL
 *   `AUTO_INCREMENT` alone, since a create leaves no other key to the database there.
 * - `'uuid'`: the driver, a random uuid, on a column that holds one.
 * - `'none'`: nobody makes a right one. On a number column the row is refused
 *   without a key; on a text column the driver writes the platform's own id,
 *   which is no order number where the column holds order numbers.
 */
export type NewKeyMaker = 'database' | 'uuid' | 'none';

/**
 * [#46593] {@link NewKeyMaker} of `column`, the only key column of the table at
 * `path`. Not {@link insertKeyReading}: that one says what `create()` does,
 * and leaves a NOT NULL number to the database's own refusal, filled or not.
 * On MySQL the two are one reading.
 *
 * `undefined` where the catalog cannot be read or the dialect is not known: an
 * introspection stays whole, and a reader claims nothing of the key.
 */
export async function newKeyMaker(knex: Pick<Knex, 'raw' | 'client'>, path: string[], column: string): Promise<NewKeyMaker | undefined> {
  try {
    switch (String((knex.client as { dialect?: unknown }).dialect)) {
      case 'postgresql':
      case 'cockroachdb': {
        // A trigger that runs BEFORE INSERT (bits 2 and 4 of `tgtype`) may set the key.
        const { rows } = (await knex.raw(
          `SELECT COALESCE(b.typname, t.typname) AS type,
                  (a.atthasdef OR a.attidentity <> '' OR EXISTS (
                    SELECT 1 FROM pg_trigger g WHERE g.tgrelid = a.attrelid AND NOT g.tgisinternal
                      AND g.tgenabled <> 'D' AND (g.tgtype & 6) = 6)) AS filled
             FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
             LEFT JOIN pg_type b ON t.typtype = 'd' AND b.oid = t.typbasetype
            WHERE a.attrelid = to_regclass(?) AND a.attname = ? AND NOT a.attisdropped`,
          [path.map((part) => `"${part.replace(/"/g, '""')}"`).join('.'), column],
        )) as unknown as { rows: Array<{ type: string; filled: boolean }> };
        const found = rows[0];
        return found && (found.type === 'uuid' ? 'uuid' : found.filled ? 'database' : 'none');
      }
      case 'mysql': {
        // [#47223] What `create()` acts on, so an import asks for the key wherever a create needs it.
        const source = await mysqlKeySource(knex, path, column);
        return source === undefined || source === 'database' || source === 'uuid' ? source : 'none';
      }
      case 'sqlite3': {
        const source = await sqliteKeySource(knex, path, column);
        if (source !== 'nanoid') return source;
        const rows = (await knex.raw('SELECT dflt_value AS dflt FROM pragma_table_info(?) WHERE lower(name) = lower(?)', [
          path[path.length - 1]!, column,
        ])) as unknown as Array<{ dflt: string | null }>;
        return rows[0]?.dflt == null || /^null$/i.test(rows[0].dflt) ? 'none' : 'database';
      }
      case 'mssql': {
        const found = await mssqlKeyFacts(knex, path, column, false);
        return found && (found.type === 'uniqueidentifier' ? 'uuid' : found.unfilled ? 'none' : 'database');
      }
      case 'oracle': {
        const found = await oracleKeyFacts(knex, path, column, false);
        return found && (found.uuid ? 'uuid' : found.unfilled ? 'none' : 'database');
      }
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

/**
 * Take an empty `id` off a row of an external table, so the row counts as one
 * without a key: `null`, or an empty text. The database would store the row
 * with no key where the column allows it, under an empty text, or as row 0 on a
 * number key.
 */
export function dropEmptyKey(host: InsertKeyHost, object: string, row: Record<string, any>): void {
  if (row.id !== null && row.id !== '') return;
  if (isExternal(host, object)) delete row.id;
}

/** A new key of the form `source` names. */
export const newInsertKey = (source: Exclude<InsertKeySource, 'database'>): string => (source === 'uuid' ? randomUUID() : nanoid(DEFAULT_ID_LENGTH));

/** Give `row` the key `source` makes, or none at all where the database makes it. */
export function assignInsertKey(row: Record<string, any>, source: InsertKeySource): void {
  // Not `id: undefined`: knex writes DEFAULT for that, which SQL Server refuses on an identity column.
  if (source === 'database') delete row.id;
  else row.id = newInsertKey(source);
}

/**
 * [#44882] {@link dropEmptyKey} and {@link assignInsertKey} for a face that
 * sends an INSERT of its own (`driver-turso`'s remote one). `rows` are changed
 * in place, and one without an `id` afterwards is a row the database gives its
 * key. A row of a table this driver created is left as it is.
 */
export async function assignInsertKeys(host: InsertKeyHost, object: string, rows: readonly Record<string, any>[]): Promise<void> {
  if (!isExternal(host, object)) return;
  let source: InsertKeySource | undefined;
  for (const row of rows) {
    if (row.id === undefined) row.id = row._id;
    delete row._id;
    dropEmptyKey(host, object, row);
    if (row.id === undefined) assignInsertKey(row, source ??= await insertKeySource(host, object));
  }
}

/**
 * Run an INSERT that is not asked for its stored rows, and give each of
 * `written` that carries no key the one the database made for it, so the row can
 * be read back by it. `written` and `formatted` are the same rows in the same
 * order, the second as the statement sends them.
 *
 * MySQL answers one key per statement, the first it made, so a keyless row goes
 * in a statement of its own there: see {@link insertsRowByRow}.
 */
export async function insertLearningKeys(
  builder: Knex.QueryBuilder,
  idColumn: string,
  written: Record<string, any>[],
  formatted: Record<string, any>[],
): Promise<void> {
  if (written.every((row) => row.id !== undefined)) {
    await builder.insert(formatted);
    return;
  }
  if (isMysqlBuilder(builder)) {
    // Past 2^53 mysql2 answers the insert id as its exact text, the form the
    // driver reads the key column in too (`exact-integer-read.ts`).
    const [insertId] = (await builder.insert(formatted)) as unknown as Array<number | string>;
    written[0]!.id = insertId;
    return;
  }
  const answered = (await builder.insert(formatted).returning(idColumn)) as Array<Record<string, any>>;
  written.forEach((row, i) => {
    if (row.id === undefined) row.id = answered[i]?.[idColumn];
  });
}

/** Whether a batch must be sent one row per INSERT, for {@link insertLearningKeys} to learn every key. */
export function insertsRowByRow(knex: Knex, rows: readonly any[]): boolean {
  return (knex.client as { dialect?: unknown } | undefined)?.dialect === 'mysql'
    && rows.some((row) => row && typeof row === 'object' && row.id === undefined);
}

function isMysqlBuilder(builder: Knex.QueryBuilder): boolean {
  return (builder as unknown as { client?: { dialect?: unknown } }).client?.dialect === 'mysql';
}
