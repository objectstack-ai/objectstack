// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43005] A number with a fraction, compared with an integer column, on
 * PostgreSQL.
 *
 * A `rating` is stored in an integer column, and so may any number field of an
 * external table be. `rating > 3.5` is a fair question about one. SQLite and
 * MySQL answer it. PostgreSQL gives a bound parameter the type of the column it
 * meets, reads `'3.5'` as an integer, and refuses the statement (`22P02`), which
 * left as a 500.
 *
 * So there the value is bound as `CAST(? AS numeric)`, and PostgreSQL compares
 * the column as a `numeric`: exactly, for every integer.
 *
 * ## Which columns
 *
 * Integer columns only, as the catalog reports them
 * (`primeFixedReadLeafKeyTypes`, which every door awaits before a filter
 * compiles). ⛔ Not every number field: beside a `numeric`, PostgreSQL compares
 * a `real` column as a double, and `3.3` no longer matches the 3.3 it stores.
 *
 * With no reading of the column (the catalog read failed, or the column was
 * added since) the declared type decides: this driver stores a `rating` and an
 * `integer` as integers.
 *
 * ## What it costs
 *
 * The catalog is read once per table, and only for a filter that holds a
 * fraction. The cast comparison cannot use an index on the column. A whole
 * number keeps the statement it always had, and its index.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { hasFraction, primedColumnReading } from './fixed-read-leaf-key-type.js';
import type { SqlDriver } from './sql-driver.js';

/** What {@link integerColumnComparand} reads from the driver. */
export interface IntegerColumnComparandHost {
  readonly knex: SqlDriver['knex'];
  readonly valueShapeFields: SqlDriver['valueShapeFields'];
}

const INTEGER_TYPES = new Set(['int2', 'int4', 'int8']);

/** The declared types `createColumn` stores in an integer column. */
const STORED_AS_INTEGER = new Set(['rating', 'integer', 'int']);

function isIntegerColumn(host: IntegerColumnComparandHost, object: string, field: string, column: string, options?: DriverOptions): boolean {
  // A joined statement qualifies the column by its table.
  const name = column.slice(column.lastIndexOf('.') + 1);
  const reading = primedColumnReading(host.knex.client, object, name, options?.transaction);
  if (reading === undefined) return STORED_AS_INTEGER.has(String(host.valueShapeFields[object]?.[field]?.type));
  return reading?.schema === 'pg_catalog' && INTEGER_TYPES.has(reading.type);
}

/**
 * `value` as the comparison with `column` binds it: each number with a fraction
 * is cast when the column holds integers, on PostgreSQL. Everything else, a
 * list's whole numbers included, is returned as it came.
 */
export function integerColumnComparand(
  host: IntegerColumnComparandHost,
  object: string | null,
  field: string,
  column: string,
  value: unknown,
  options?: DriverOptions,
): any {
  const fractional = Array.isArray(value) ? value.some(hasFraction) : hasFraction(value);
  if (!fractional || object === null || host.knex.client.dialect !== 'postgresql') return value;
  if (!isIntegerColumn(host, object, field, column, options)) return value;
  const bound = (member: unknown) => (hasFraction(member) ? host.knex.raw('CAST(? AS numeric)', [member]) : member);
  return Array.isArray(value) ? value.map(bound) : bound(value);
}
