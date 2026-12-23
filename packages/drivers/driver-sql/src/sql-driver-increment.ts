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
 * bound, so the number judged is the number stored.
 *
 * - **PostgreSQL**: exact decimal. The column goes through `text`, because a
 *   table built before number columns were `numeric` still holds `real`, and
 *   `real::numeric` keeps 6 digits only (1234567.9 becomes 1234570) where
 *   `real::text` keeps the value as it is read. For `numeric` and `integer`
 *   the detour changes nothing.
 * - **MySQL**: exact decimal, `DECIMAL(65,30)`, the width number columns have.
 *   The amount is cast too: the client writes 1e-7 into the statement as a
 *   float literal, which would make the whole sum a float. A table built
 *   before number columns were `DECIMAL` still holds `FLOAT`, whose stored
 *   0.7 is 0.699999988: there, taking the whole 0.7 with `min: 0` is refused.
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
 * ## The row
 *
 * PostgreSQL and SQLite answer the row from the statement (`RETURNING`). MySQL
 * has none, so the row is read back inside the same transaction, where it is
 * still locked and no other writer can have moved it. `null` tells the caller
 * that nothing was written, so a written row that cannot be read back throws.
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
import { primeFixedReadLeafKeyTypes } from './fixed-read-leaf-key-type.js';
import { assertExactKeys, primeKeyColumnTypes } from './sql-driver-federated-key-text.js';
import { orValueRefusal } from './sql-driver-value-refusal.js';

/** The refusal of a backend this statement was never measured on: NOT_IMPLEMENTED / 501. */
function incrementNotImplementedError(): Error {
  const err = new Error(
    'Changing a number by an amount in one statement is not implemented on this database. Nothing was written. ' +
      'Keep the object on PostgreSQL, MySQL or SQLite, or write the field with update().',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  return err;
}

/** A change the caller spelled wrong is refused before any statement: a plain error, for the developer. */
function assertChange(object: string, change: DriverIncrementChange, columns: Pick<AggregationHost, 'aggregandColumnClassOf'>): void {
  const wrong = (says: string): never => {
    throw new TypeError(`incrementById('${object}'): ${says}`);
  };
  const entries = Object.entries(change?.increment ?? {});
  if (entries.length === 0) wrong('`increment` names no field.');
  if ('id' in change.increment || 'id' in (change.set ?? {})) wrong('a row keeps its `id`: take it out of the change.');
  for (const [field, { by, min, max }] of entries as Array<[string, DriverIncrement]>) {
    if (typeof by !== 'number' || !Number.isFinite(by) || by === 0) wrong(`\`by\` of '${field}' must be a finite number other than 0.`);
    for (const [name, bound] of [['min', min], ['max', max]] as const) {
      if (bound !== undefined && (typeof bound !== 'number' || !Number.isFinite(bound))) wrong(`\`${name}\` of '${field}' must be a finite number.`);
    }
    if (min !== undefined && max !== undefined && min > max) wrong(`\`min\` of '${field}' is above its \`max\`.`);
    if (field in (change.set ?? {})) wrong(`'${field}' is in both \`increment\` and \`set\`.`);
    // PostgreSQL and MySQL round a decimal assigned to an integer column, silently.
    if (columns.aggregandColumnClassOf(object, field) === 'integral' && !Number.isInteger(by)) wrong(`\`by\` of '${field}' must be a whole number: its column stores whole numbers.`);
  }
}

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
 * The body of `SqlDriver#incrementById`; `IDataDriver.incrementById` is its
 * contract. `row` is what the by-id `update` reads of the driver, `filter` what
 * the predicate `updateMany` reads, `columns` the declared class of a column.
 */
export async function incrementById(
  row: SequenceSemanticsHost,
  filter: BulkOperationsHost,
  columns: Pick<AggregationHost, 'aggregandColumnClassOf'>,
  object: string,
  id: string | number,
  change: DriverIncrementChange,
  options?: DriverOptions,
): Promise<Record<string, unknown> | null> {
  const dialect = row.isPostgres ? 'pg' : row.isMysql ? 'mysql' : row.isSqlite ? 'sqlite' : undefined;
  if (dialect === undefined) throw incrementNotImplementedError();
  assertChange(object, change, columns);

  // MySQL reads the row back, and only a transaction keeps other writers off it until then.
  if (dialect === 'mysql' && !options?.transaction) {
    return row.knex.transaction((trx) => incrementById(row, filter, columns, object, id, change, { ...options, transaction: trx }));
  }

  // What `update` and `updateMany` settle before a key or a filter is bound.
  await assertExactKeys(row, object, [id], options);
  if (change.where) {
    await primeFixedReadLeafKeyTypes(filter, object, change.where, options);
    await primeKeyColumnTypes(filter, object, change.where, options);
  }
  row.auditMissingTenant(object, 'update', options);

  const formatted = row.applyWriteColumnMap(object, row.formatInput(object, change.set ?? {}));
  const idColumn = row.remoteColumn(object, 'id', 'id');
  const sums = Object.entries(change.increment).map(([field, { by, min, max }]) => {
    const column = row.remoteColumn(object, field, field);
    return { column, by, min, max, ...sumSql(dialect, column, by) };
  });
  const bound = dialect === 'pg' ? 'CAST(? AS numeric)' : dialect === 'mysql' ? 'CAST(? AS DECIMAL(65,30))' : '?';
  const bind = (value: number): Knex.RawBinding => (dialect === 'sqlite' ? value : String(value));

  let written: Record<string, any> | undefined;
  for (const target of row.rotationShardsOf(object) ?? [object]) {
    const address = (issueOptions?: DriverOptions): Knex.QueryBuilder => {
      const builder = row.getBuilder(target, issueOptions).where(idColumn, id);
      row.applyTenantScope(builder, object, issueOptions);
      return builder;
    };
    // One definition of the statement, for the speculative stamp and its retry.
    const issue = async (payload: Record<string, any>, issueOptions?: DriverOptions): Promise<number> => {
      const builder = address(issueOptions);
      if (change.where) filter.applyFilters(builder, change.where, issueOptions);
      const values: Record<string, any> = { ...payload };
      const amounts: Record<string, any> = { ...payload };
      for (const { column, by, min, max, sql, bindings } of sums) {
        // Without this, SQL writes NULL + 3 as NULL and counts the row as written.
        builder.whereNotNull(column);
        if (min !== undefined) builder.whereRaw(`${sql} >= ${bound}`, [...bindings, bind(min)]);
        if (max !== undefined) builder.whereRaw(`${sql} <= ${bound}`, [...bindings, bind(max)]);
        values[column] = row.knex.raw(sql, bindings);
        amounts[column] = by;
      }
      if (dialect === 'mysql') {
        return orValueRefusal(row, object, [amounts], builder.update(values) as unknown as Promise<number>);
      }
      const rows = await orValueRefusal(row, object, [amounts], builder.update(values).returning('*') as unknown as Promise<Record<string, any>[]>);
      written = rows[0];
      return rows.length;
    };

    const stamping = row.stampsUpdatedAt(object) && !row.keepSuppliedUpdatedAt(formatted, options);
    const payload = stamping ? { ...formatted, updated_at: row.updatedAtStamp() } : formatted;
    const count = stamping && row.updatedAtStampIsPresumed(object)
      ? await row.updateWithPresumedTimestamp(object, payload, options, issue)
      : await issue(payload, options);
    if (count === 0) continue;
    if (dialect === 'mysql') {
      // A `set` that moves the row to another organization takes it out of the caller's scope: read it where it is now.
      const tenantField = row.resolveTenantField(object);
      const moved = tenantField ? change.set?.[tenantField] : undefined;
      written = await address(moved === undefined ? options : { ...options, tenantId: moved as string, tenantIds: undefined }).first();
    }
    if (!written) throw new Error(`incrementById('${object}'): the row was written but could not be read back. Roll the transaction back; do not read this as refused.`);
    return row.formatOutput(object, written);
  }
  return null;
}
