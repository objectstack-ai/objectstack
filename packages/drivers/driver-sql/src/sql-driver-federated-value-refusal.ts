// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46598] A value SQL Server or Oracle would not store: which written column it
 * was, for `writeValueRefusal` (`sql-driver-value-refusal.ts`), which composes
 * the refusal. Both dialects serve external tables only.
 *
 * ## How an error is traced
 *
 *  - **Too long.** SQL Server (2628) and Oracle (`ORA-12899`) name the column,
 *    and it is taken when this write wrote it. An older SQL Server (8152) and
 *    Oracle past 4000 bytes (`ORA-01461`) name none.
 *  - **Every other refusal of a value** (`abc` for a number, a date that is no
 *    date, a number past its column) names no column. The written values are held
 *    against the types of their columns, which the write read from the catalog
 *    before its statement ({@link heldColumnTypes}). A column is named when its
 *    value cannot be stored there whatever else the statement does.
 *
 * An error that no written value explains is not claimed and stays the fault it
 * was: a cast inside a view, a comparison in the statement's own WHERE, a table
 * whose types could not be read. So is one raised inside a trigger or a
 * procedure: SQL Server names it on `procName`, Oracle in an `ORA-06512` line
 * with its name. The same line with no name is knex's own block around an insert
 * of several rows.
 *
 * ⛔ Nothing here reads the value out of the error, though both dialects quote
 * it there, and no quoted text leaves this module.
 */

import type { FederatedColumnType } from './sql-driver-instant-order-federated.js';

/** Why one column's value was refused. */
export type FederatedMisfit = 'length' | 'range' | 'number' | 'whole' | 'boolean' | 'date' | 'time' | 'type';

/** What a write sent, and what its table's columns are. */
export interface FederatedWrite {
  /** The columns written, as the statement spells them. */
  readonly columns: Iterable<string>;
  /** The values sent for one of them, without the empty ones. */
  valuesOf(column: string): readonly unknown[];
  /** The columns' types by the catalog's names; `undefined` when they were not read. */
  readonly types: ReadonlyMap<string, FederatedColumnType> | undefined;
}

/** SQL Server: 206 two types that do not convert; 220, 232, 237, 244, 248, 8115 past a number's range; 235, 245, 8114 no number; 241, 242, 295 no date; 8152 too long, unnamed; 8169 no uuid. */
const MSSQL_VALUE = new Set([206, 220, 232, 235, 237, 241, 242, 244, 245, 248, 295, 8114, 8115, 8152, 8169]);
const MSSQL_TOO_LONG = /String or binary data would be truncated in table '[^'\n]*', column '([^'\n]+)'\./;

/** Oracle: 932 two types that do not convert; 1426, 1438 past a number's range; 1461 past the longest text; 1722 no number; the rest no date. */
const ORACLE_VALUE = new Set([932, 1426, 1438, 1461, 1722, 1830, 1839, 1840, 1841, 1843, 1846, 1847, 1848, 1849, 1850, 1851, 1852, 1853, 1858, 1861]);
const ORACLE_TOO_LONG = /ORA-12899: value too large for column (?:"[^"\n]*"\.){2}"([^"\n]+)" /;

/**
 * The written columns `error` refused the values of, and why; `undefined` when
 * it is no value refusal of SQL Server or Oracle, or traces to no written value.
 */
export function federatedMisfits(error: unknown, write: FederatedWrite): ReadonlyMap<string, FederatedMisfit> | undefined {
  const e = error as { code?: unknown; number?: unknown; errorNum?: unknown; procName?: unknown; message?: unknown } | null | undefined;
  if (typeof e?.message !== 'string') return undefined;
  let named: string | undefined;
  if (e.code === 'EREQUEST' && typeof e.number === 'number') {
    if (typeof e.procName === 'string' && e.procName !== '') return undefined;
    if (e.number === 2628) named = MSSQL_TOO_LONG.exec(e.message)?.[1];
    else if (!MSSQL_VALUE.has(e.number)) return undefined;
  } else if (typeof e.errorNum === 'number') {
    if (/\bORA-06512: at "/.test(e.message)) return undefined;
    if (e.errorNum === 12899) named = ORACLE_TOO_LONG.exec(e.message)?.[1];
    else if (!ORACLE_VALUE.has(e.errorNum)) return undefined;
  } else {
    return undefined;
  }

  const misfits = new Map<string, FederatedMisfit>();
  if (e.number === 2628 || e.errorNum === 12899) {
    const column = named === undefined ? undefined : spelled(write.columns, named);
    if (column !== undefined) misfits.set(column, 'length');
  } else if (write.types !== undefined) {
    const judge = typeof e.number === 'number' ? mssqlMisfit : oracleMisfit;
    for (const column of write.columns) {
      const name = spelled(write.types.keys(), column);
      const type = name === undefined ? undefined : write.types.get(name)!;
      if (type === undefined) continue;
      for (const value of write.valuesOf(column)) {
        const why = judge(value, type);
        if (why === undefined) continue;
        misfits.set(column, why);
        break;
      }
    }
  }
  return misfits.size > 0 ? misfits : undefined;
}

/** The one of `names` that is `name`: exactly, else in another case, as SQL Server matches a column. */
function spelled(names: Iterable<string>, name: string): string | undefined {
  const all = [...names];
  return all.includes(name) ? name : all.find((other) => other.toLowerCase() === name.toLowerCase());
}

const PLAIN = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*$/;
const WHOLE = /^\s*[+-]?\d+\s*$/;
const NUMBER = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i;
const BLANK = /^\s*$/;

/** The largest magnitude above and below zero of SQL Server's integers. */
const MSSQL_WHOLE: Readonly<Record<string, readonly [smallest: number, largest: number]>> = {
  tinyint: [0, 255],
  smallint: [-(2 ** 15), 2 ** 15 - 1],
  int: [-(2 ** 31), 2 ** 31 - 1],
  // `bigint` ends one below 2 ** 63, which a JavaScript number cannot tell from it.
  bigint: [-(2 ** 63), 2 ** 63],
};

function mssqlMisfit(value: unknown, { name, digits, precision, bytes }: FederatedColumnType): FederatedMisfit | undefined {
  const range = MSSQL_WHOLE[name];
  if (range !== undefined) {
    // A blank is read as 0.
    if (typeof value === 'string' && !BLANK.test(value) && !WHOLE.test(value)) return 'whole';
    return isNumeric(value) && (Number(value) < range[0] || Number(value) > range[1]) ? 'range' : undefined;
  }
  if (name === 'bit') return typeof value === 'string' && !BLANK.test(value) && !/^\s*(?:true|false|[+-]?\d+)\s*$/i.test(value) ? 'boolean' : undefined;
  if (name === 'decimal' || name === 'numeric') {
    // It reads neither a blank nor an exponent.
    if (typeof value === 'string' && !PLAIN.test(value)) return 'number';
    return pastPrecision(value, precision, digits) ? 'range' : undefined;
  }
  // `money` reads a currency sign and thousands separators.
  if (name === 'money' || name === 'smallmoney') return typeof value === 'string' && /[^\d\s.,+\-\p{Sc}]/u.test(value) ? 'number' : undefined;
  if (name === 'float' || name === 'real') return typeof value === 'string' && !BLANK.test(value) && !NUMBER.test(value) ? 'number' : undefined;
  if (name === 'uniqueidentifier') {
    return typeof value === 'string' && !/^\{?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.test(value) ? 'type' : undefined;
  }
  if (name === 'time') return typeof value === 'string' && !BLANK.test(value) && !/\d/.test(value) ? 'time' : undefined;
  if (/^(?:date|datetime2?|smalldatetime|datetimeoffset)$/.test(name)) return isNoDate(value) ? 'date' : undefined;
  if (bytes === undefined || typeof value !== 'string') return undefined;
  // Spaces at the end that do not fit are dropped, not refused. A `varchar` can need more than one byte a character.
  const length = value.trimEnd().length;
  if (name === 'nvarchar' || name === 'nchar') return length * 2 > bytes ? 'length' : undefined;
  return (name === 'varchar' || name === 'char') && length > bytes ? 'length' : undefined;
}

function oracleMisfit(value: unknown, { name, digits, precision, bytes }: FederatedColumnType): FederatedMisfit | undefined {
  if (name === 'NUMBER' || name === 'FLOAT') {
    if (isNoOracleNumber(value)) return 'number';
    // Without a precision a number holds up to 1e126; a `FLOAT` states its precision in bits.
    return pastPrecision(value, name === 'FLOAT' ? undefined : precision, digits, 126) ? 'range' : undefined;
  }
  if (name === 'BINARY_DOUBLE' || name === 'BINARY_FLOAT') return isNoOracleNumber(value) && !/^\s*[+-]?(?:nan|inf|infinity)\s*$/i.test(String(value)) ? 'number' : undefined;
  if (name === 'DATE' || name.startsWith('TIMESTAMP')) return isNoDate(value) ? 'date' : undefined;
  return /^N?(?:VAR)?CHAR2?$/.test(name) && typeof value === 'string' && bytes !== undefined && Buffer.byteLength(value) > Math.max(bytes, 4000) ? 'length' : undefined;
}

const isNoOracleNumber = (value: unknown): boolean => typeof value === 'string' && !NUMBER.test(value);

const isNumeric = (value: unknown): boolean =>
  typeof value === 'number' || typeof value === 'bigint' || (typeof value === 'string' && NUMBER.test(value));

/** Whether a number of `precision` digits, `scale` of them after the point, cannot hold `value` once it is rounded to them. */
function pastPrecision(value: unknown, precision: number | undefined, scale: number, unlimited?: number): boolean {
  if (!isNumeric(value)) return false;
  const places = Number.isFinite(scale) ? scale : 0;
  const whole = precision === undefined ? unlimited : precision - places;
  if (whole === undefined) return false;
  const size = Math.abs(Number(value));
  return (size < 1e21 && places >= 0 && places <= 100 ? Number(size.toFixed(places)) : size) >= 10 ** whole;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d|$)/;

/**
 * Whether `value` is no date in any reading: a number, a boolean, an ISO date
 * whose day does not exist, a text `Date` cannot read either. A text that spells
 * a real date is not one, though the server refused it (Oracle reads only the
 * spelling its session is set to): that refusal is not the caller's mistake.
 */
function isNoDate(value: unknown): boolean {
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return true;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  const iso = ISO_DATE.exec(text);
  if (iso === null) return Number.isNaN(Date.parse(text));
  const [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(year, month - 1, day);
  return year === 0 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || Number.isNaN(Date.parse(text));
}
