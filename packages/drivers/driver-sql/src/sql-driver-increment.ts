// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `SqlDriver#incrementById`: change number columns of one row by an amount, with
 * optional bounds, in ONE statement. The contract is
 * `IDataDriver.incrementById`.
 *
 *   UPDATE t SET q = <q + by> WHERE id = ? AND <tenant> AND q IS NOT NULL AND <q + by> >= ?
 *
 * ## The sum, per dialect
 *
 * The sum is written once ({@link sumSql}) and used in `SET` and in every
 * bound, so the number judged is the number stored in every column this driver
 * builds. An external column with fewer decimals than the amount rounds the sum
 * as it stores it.
 *
 * - **PostgreSQL**: exact decimal. The column goes through `text`, because an
 *   external `double precision` cast to `numeric` keeps 15 digits only, where
 *   its text keeps the value as it is read. For `numeric` and `integer` the
 *   detour changes nothing.
 * - **MySQL**: exact decimal, `DECIMAL(65,30)`, the width number columns have.
 *   The amount is cast too: the client writes 1e-7 into the statement as a
 *   float literal, which would make the whole sum a float.
 * - **SQLite**: the column is a float, and `q + ?` alone is wrong at a bound:
 *   0.3 less 0.1 three times leaves 0.09999999999999998 before the last step,
 *   and `min: 0` refuses it. A sum of two decimals has no more decimal places
 *   than the longer of the two, so the sum is rounded to that many: the
 *   amount's places are counted here, the stored number's in SQL
 *   ({@link sqlitePlaces}). Rounding to a fixed number of digits instead loses
 *   either the cents of 12345678901234.56 or the 0.1 left of
 *   1000000.1 - 1000000. Numbers of up to 15 digits come out exact; past that
 *   the last digit is the float's own.
 *
 * A 4-byte float (`real`, MySQL's `FLOAT`), which a table built before number
 * columns were decimal still holds, is refused before the statement
 * ({@link refuseSingleFloats}). It keeps about 7 digits: 20000000 less 1 passes
 * `min: 0` and stores 20000000 again, a sale that takes nothing from the stock.
 *
 * ## The row
 *
 * PostgreSQL and SQLite answer the row from the statement (`RETURNING`). MySQL
 * has none, so the row is read back inside the same transaction, where it is
 * still locked and no other writer can have moved it. `null` tells the caller
 * that nothing was written, so a written row that cannot be read back throws.
 * The read-back goes by `id`, which the table must keep unique, as for `update`.
 *
 * SQL Server and Oracle are not measured and are refused, before any statement.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import type { DriverIncrement, DriverIncrementChange } from '@objectstack/spec/contracts';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { Knex } from 'knex';
import type { AggregationHost } from './sql-driver-aggregation.js';
import type { BulkOperationsHost } from './sql-driver-bulk-operations.js';
import type { SequenceSemanticsHost } from './sql-driver-sequence-semantics.js';
import { forRecords } from './fixed-read-leaf-compile.js';
import { primeFixedReadLeafKeyTypes } from './fixed-read-leaf-key-type.js';
import { assertExactKeys, assertExactRowKeys, primeKeyColumnTypes } from './sql-driver-federated-key-text.js';
import { quoteSqliteIdentifier } from './sql-driver-schema-sync.js';
import { incrementAmountRefusal, orValueRefusal, pgSumRefusal } from './sql-driver-value-refusal.js';

/** The refusal of a backend this statement was never measured on: NOT_IMPLEMENTED / 501. */
function incrementNotImplementedError(): Error {
  const err = new Error(
    'Changing a number by an amount in one statement is not implemented on this database. Nothing was written. ' +
      'Keep the object on PostgreSQL, MySQL or SQLite. Reading the number and writing it with update() does not ' +
      'guard against a second writer.',
  );
  return Object.assign(err, { code: StandardErrorCode.enum.NOT_IMPLEMENTED, status: 501 });
}

/**
 * By knex client, the columns read and found to be no 4-byte float. One that is
 * a 4-byte float is read again on each call, so converting it is enough. A
 * column changed INTO one by hand is not seen until a restart.
 */
const columnsReadAsOther = new WeakMap<object, Set<string>>();

/** Every column of a table, and whether it is a 4-byte float. `to_regclass` finds the table as the statement does. */
const SINGLE_FLOATS = {
  pg: `WITH RECURSIVE col AS (
         SELECT a.attname::text AS name, a.atttypid AS type FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = to_regclass(?) AND a.attnum > 0 AND NOT a.attisdropped
         UNION ALL
         SELECT col.name, t.typbasetype FROM col JOIN pg_catalog.pg_type t ON t.oid = col.type WHERE t.typtype = 'd'
       )
       SELECT name, bool_or(type = 'real'::regtype) AS single FROM col GROUP BY name`,
  mysql: `SELECT COLUMN_NAME AS name, DATA_TYPE = 'float' AS single FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = COALESCE(?, DATABASE()) AND TABLE_NAME = ?`,
};

/** Refuse (NOT_IMPLEMENTED / 501) a column that is a 4-byte float, by its type in the database. Read once per column. */
async function refuseSingleFloats(
  dialect: 'pg' | 'mysql',
  knex: Knex,
  object: string,
  columns: readonly string[],
  builder: Knex.QueryBuilder,
  options?: DriverOptions,
): Promise<void> {
  const { _single } = builder as Knex.QueryBuilder & { _single: { table: string; schema?: string } };
  // A remote name may spell its schema (`sales.orders`), which knex splits in the statement.
  const path = [...(_single.schema ? [_single.schema] : []), ..._single.table.split('.')];
  const key = JSON.stringify(path);
  const keyOf = (column: string): string => `${key}.${column.toLowerCase()}`;
  const others = columnsReadAsOther.get(knex.client) ?? new Set<string>();
  columnsReadAsOther.set(knex.client, others);
  if (columns.every((column) => others.has(keyOf(column)))) return;
  const bindings = dialect === 'pg'
    ? [path.map((part) => `"${part.replace(/"/g, '""')}"`).join('.')]
    : [path.length > 1 ? path[path.length - 2]! : null, path[path.length - 1]!];
  // On the caller's own connection inside its transaction: a second one could wait on a pool the transaction holds.
  const answer = await ((options?.transaction ?? knex) as Pick<Knex, 'raw'>).raw(SINGLE_FLOATS[dialect], bindings as Knex.RawBinding[]);
  const rows = (dialect === 'pg' ? answer.rows : answer[0]) as Array<{ name: string; single: unknown }>;
  // `Number`: MySQL answers 1 and 0, and as text under the client's `bigNumberStrings`; PostgreSQL true and false.
  const singles = rows.filter((row) => Number(row.single) === 1).map((row) => row.name.toLowerCase());
  for (const { name } of rows) if (!singles.includes(name.toLowerCase())) others.add(keyOf(name));
  // A table or column the catalog does not name is let through and not remembered: the statement
  // then fails by itself with the database's own words. The exception is a host whose
  // `wrapIdentifier` renames: its statement finds a table this read does not.
  const refused = columns.filter((column) => singles.includes(column.toLowerCase()));
  if (refused.length === 0) return;
  const err = new Error(
    `incrementById('${object}'): column ${refused.map((column) => `'${column}'`).join(', ')} is a 4-byte float, which keeps about 7 digits, ` +
      'so a change could be lost. Nothing was written. ' +
      `Convert the column to ${dialect === 'pg' ? 'numeric' : 'DECIMAL(65,30)'} first.`,
  );
  throw Object.assign(err, { code: StandardErrorCode.enum.NOT_IMPLEMENTED, status: 501 });
}

const hasOwn = (bag: object, key: string): boolean => Object.prototype.hasOwnProperty.call(bag, key);

/**
 * A change the caller spelled wrong is refused before any statement: a plain
 * error, for the developer. An amount with decimals for a column of whole numbers
 * is a value a user may have typed: `VALIDATION_FAILED` / 400, naming the field.
 * `storesWholeNumbers` answers for a column of the object.
 */
export function assertIncrementChange(object: string, change: DriverIncrementChange, storesWholeNumbers: (field: string) => boolean): void {
  const wrong = (says: string): never => {
    throw new TypeError(`incrementById('${object}'): ${says}`);
  };
  const entries = Object.entries(change?.increment ?? {});
  if (entries.length === 0) wrong('`increment` names no field.');
  const set = change.set ?? {};
  if (hasOwn(change.increment, 'id') || hasOwn(set, 'id')) wrong('a row keeps its `id`: take it out of the change.');
  for (const [field, { by, min, max }] of entries as Array<[string, DriverIncrement]>) {
    if (typeof by !== 'number' || !Number.isFinite(by) || by === 0) wrong(`\`by\` of '${field}' must be a finite number other than 0.`);
    for (const [name, bound] of [['min', min], ['max', max]] as const) {
      if (bound !== undefined && (typeof bound !== 'number' || !Number.isFinite(bound))) wrong(`\`${name}\` of '${field}' must be a finite number.`);
    }
    if (min !== undefined && max !== undefined && min > max) wrong(`\`min\` of '${field}' is above its \`max\`.`);
    if (hasOwn(set, field)) wrong(`'${field}' is in both \`increment\` and \`set\`.`);
  }
  // PostgreSQL and MySQL round a decimal assigned to an integer column, silently.
  const broken = entries.map(([field, { by }]) => ({ field, by })).filter(({ field, by }) => !Number.isInteger(by) && storesWholeNumbers(field));
  if (broken.length > 0) throw incrementAmountRefusal(object, broken, 'whole');
}

/**
 * The first number past `DECIMAL(65,30)`, the width number columns have on
 * MySQL. The server will not cast one: it refuses the statement in its own words
 * and names no column, for an amount and for a bound alike.
 */
const MYSQL_DECIMAL_END = 1e35;

/** The decimal places of a number as JavaScript writes it: 2 for 1.25, 7 for 1e-7, 0 for 3. */
function decimalPlaces(value: number): number {
  const [mantissa, exponent = '0'] = String(value).split('e');
  return Math.max(0, (mantissa.split('.')[1] ?? '').length - Number(exponent));
}

/**
 * The decimal places of the stored number (`??`, twice), read off its spelling
 * in `digits` significant digits. `%.14e` writes 15 digits as
 * `d.dddddddddddddde+XX`: the fraction less its trailing zeros, less the
 * exponent. Negative for 1200, which the caller's `max` covers.
 */
function sqlitePlaces(digits: number): string {
  const spelled = `printf('%.${digits - 1}e', abs(??))`;
  return `length(rtrim(substr(${spelled}, 3, ${digits - 1}), '0')) - CAST(substr(${spelled}, ${digits + 3}) AS INTEGER)`;
}

/** `column + by` as the dialect must spell it, with its bindings. */
function sumSql(dialect: 'pg' | 'mysql' | 'sqlite', column: string, by: number): { sql: string; bindings: Knex.RawBinding[] } {
  if (dialect === 'pg') return { sql: '(CAST(CAST(?? AS text) AS numeric) + CAST(? AS numeric))', bindings: [column, String(by)] };
  if (dialect === 'mysql') return { sql: '(CAST(?? AS DECIMAL(65,30)) + CAST(? AS DECIMAL(65,30)))', bindings: [column, String(by)] };
  const rounded = (digits: number) => `ROUND(?? + ?, max(${sqlitePlaces(digits)}, ?))`;
  const written = (digits: number) => `CAST(printf('%.${digits - 1}e', ??) AS REAL) = ??`;
  const arm = [column, column, column, by, column, column, decimalPlaces(by)];
  return {
    sql: `(CASE WHEN ${written(15)} THEN ${rounded(15)} WHEN ${written(16)} THEN ${rounded(16)} ELSE ?? + ? END)`,
    bindings: [...arm, ...arm, column, by],
  };
}

/**
 * SQLite's `column + by` as text, for a face that sends its own statements
 * (the libSQL remote transport): the same expression, the column quoted, the
 * numbers left as `?` with their values in order.
 */
export function sqliteIncrementSumSql(column: string, by: number): { sql: string; args: number[] } {
  const { sql, bindings } = sumSql('sqlite', column, by);
  const args: number[] = [];
  let at = 0;
  const text = sql.replace(/\?\??/g, (mark) => {
    const binding = bindings[at++];
    if (mark === '??') return quoteSqliteIdentifier(String(binding));
    args.push(binding as number);
    return '?';
  });
  return { sql: text, args };
}

/**
 * The body of `SqlDriver#incrementById`; `IDataDriver.incrementById` is its
 * contract. `this` is what the by-id `update` reads of the driver, `filter` what
 * the predicate `updateMany` reads, `columns` the declared class of a column.
 */
export async function incrementById(
  this: SequenceSemanticsHost,
  filter: BulkOperationsHost,
  columns: Pick<AggregationHost, 'aggregandColumnClassOf'>,
  object: string,
  id: string | number,
  change: DriverIncrementChange,
  options?: DriverOptions,
): Promise<Record<string, unknown> | null> {
  const dialect = this.isPostgres ? 'pg' : this.isMysql ? 'mysql' : this.isSqlite ? 'sqlite' : undefined;
  if (dialect === undefined) throw incrementNotImplementedError();
  const storesWholeNumbers = (field: string): boolean => columns.aggregandColumnClassOf(object, field) === 'integral';
  assertIncrementChange(object, change, storesWholeNumbers);
  const amounts = Object.entries(change.increment).map(([field, { by }]) => ({ field, by }));
  if (dialect === 'mysql') {
    const past = amounts.filter(({ by }) => Math.abs(by) >= MYSQL_DECIMAL_END);
    if (past.length > 0) throw incrementAmountRefusal(object, past, 'range');
  }

  // MySQL reads the row back, and only a transaction keeps other writers off it until then.
  if (dialect === 'mysql' && !options?.transaction) {
    return this.knex.transaction((trx) => incrementById.call(this, filter, columns, object, id, change, { ...options, transaction: trx }));
  }

  // What `update` and `updateMany` settle before a key or a filter is bound.
  await assertExactKeys(this, object, [id], options);
  // [#45981] `set` stores a related record's id as `update` does.
  await assertExactRowKeys(this, object, [change.set], options);
  if (change.where) {
    await primeFixedReadLeafKeyTypes(filter, object, change.where, options);
    await primeKeyColumnTypes(filter, object, change.where, options);
  }
  this.auditMissingTenant(object, 'update', options);

  const formatted = this.applyWriteColumnMap(object, this.formatInput(object, change.set ?? {}));
  const idColumn = this.remoteColumn(object, 'id', 'id');
  // [#44846] MySQL: uuid text against a `BINARY(16)` key binds as its bytes, as in `update`.
  const idComparand = this.oracleUuidBinding(object, 'id', id, 'comparand') as any;
  const sums = Object.entries(change.increment).map(([field, { by, min, max }]) => {
    const column = this.remoteColumn(object, field, field);
    return { column, by, min, max, ...sumSql(dialect, column, by) };
  });
  const bound = dialect === 'pg' ? 'CAST(? AS numeric)' : dialect === 'mysql' ? 'CAST(? AS DECIMAL(65,30))' : '?';
  const bind = (value: number): Knex.RawBinding => (dialect === 'sqlite' ? value : String(value));
  const holdTo = (builder: Knex.QueryBuilder, sum: { sql: string; bindings: Knex.RawBinding[] }, sign: '>=' | '<=', limit: number): void => {
    // A bound MySQL cannot cast lies outside every sum its column holds: always met, or never.
    if (dialect !== 'mysql' || Math.abs(limit) < MYSQL_DECIMAL_END) builder.whereRaw(`${sum.sql} ${sign} ${bound}`, [...sum.bindings, bind(limit)]);
    else if ((sign === '>=') === limit > 0) builder.whereRaw('1 = 0');
  };

  let written: Record<string, any> | undefined;
  for (const target of this.rotationShardsOf(object) ?? [object]) {
    const address = (issueOptions?: DriverOptions): Knex.QueryBuilder => {
      const builder = this.getBuilder(target, issueOptions).where(idColumn, idComparand);
      this.applyTenantScope(builder, object, issueOptions);
      return builder;
    };
    if (dialect !== 'sqlite') await refuseSingleFloats(dialect, this.knex, object, sums.map(({ column }) => column), address(options), options);
    // One definition of the statement, for the speculative stamp and its retry.
    const issue = async (payload: Record<string, any>, issueOptions?: DriverOptions): Promise<number> => {
      const builder = address(issueOptions);
      if (change.where) filter.applyFilters(builder, change.where, forRecords(issueOptions));
      const values: Record<string, any> = { ...payload };
      const sent: Record<string, any> = { ...payload };
      for (const { column, by, min, max, sql, bindings } of sums) {
        // Without this, SQL writes NULL + 3 as NULL and counts the row as written.
        builder.whereNotNull(column);
        if (min !== undefined) holdTo(builder, { sql, bindings }, '>=', min);
        if (max !== undefined) holdTo(builder, { sql, bindings }, '<=', max);
        values[column] = this.knex.raw(sql, bindings);
        sent[column] = by;
      }
      if (dialect === 'mysql') {
        return orValueRefusal(this, object, [sent], builder.update(values) as unknown as Promise<number>);
      }
      const rows = await orValueRefusal(this, object, [sent], builder.update(values).returning('*') as unknown as Promise<Record<string, any>[]>)
        .catch((error: unknown) => { throw pgSumRefusal(object, amounts, storesWholeNumbers, error) ?? error; });
      written = rows[0];
      return rows.length;
    };

    const stamping = this.stampsUpdatedAt(object) && !this.keepSuppliedUpdatedAt(formatted, options);
    const payload = stamping ? { ...formatted, updated_at: this.updatedAtStamp() } : formatted;
    const count = stamping && this.updatedAtStampIsPresumed(object)
      ? await this.updateWithPresumedTimestamp(object, payload, options, issue)
      : await issue(payload, options);
    if (count === 0) continue;
    if (dialect === 'mysql') {
      // A `set` that moves the row to another organization takes it out of the caller's scope: read it where it is now.
      const tenantField = this.resolveTenantField(object);
      const moved = tenantField ? change.set?.[tenantField] : undefined;
      written = await address(moved === undefined ? options : { ...options, tenantId: moved as string, tenantIds: undefined }).first();
    }
    if (!written) throw new Error(`incrementById('${object}'): the row was written but could not be read back. Roll the transaction back; do not read this as refused.`);
    return this.formatOutput(object, written);
  }
  return null;
}
