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
 *    value cannot be stored there whatever else the statement does, so what the
 *    judges below take is what the two servers were measured to store.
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

/**
 * What each server stores was measured: SQL Server 2022, Oracle Database 23ai.
 * A value that is stored is never named, so a text that is stored under one
 * setting of a session and refused under another (`1,5`, `2024-13-01`) is not
 * named either; the error it raises stays the fault it was. What is exported a
 * comparison reads the same way (`sql-driver-federated-number-key.ts`).
 *
 * No two runs of the same characters touch in a pattern below: a written text
 * can be long.
 */

/** An integer or a `bit` of SQL Server: only spaces are skipped, after a sign too, and a text with no digit is 0. */
export const MSSQL_WHOLE_TEXT = /^ *(?:[+-] *)?(?:\d+ *)?$/;
/** A `decimal`: the same spaces, a digit, no exponent. */
export const MSSQL_DECIMAL_TEXT = /^ *(?:[+-] *)?(?:\d+(?:\.\d*)?|\.\d+) *$/;
/** A `float` or a `real`: any blank before it, `d` for `e`, and it is read up to a NUL. Nothing at all is 0. */
export const MSSQL_FLOAT_TEXT = /^(?:[\s\x85\u180e]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[de][+-]?\d+)?)? *(?:\0|$)/i;
/** What a `money` never holds: it reads currency signs, thousands separators, a backslash and any blank. */
export const NO_MONEY = /[^\d\s\x85\u180e.,+\-\\\p{Sc}]/u;
const MSSQL_GUID_TEXT = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\{[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\})/i;
/** The first number that is no day of a `datetime`, which stores a number as the days since 1900. */
const PAST_DATETIME = 2_958_464;

/** The smallest and the largest value of SQL Server's integers. */
export const MSSQL_WHOLE: Readonly<Record<string, readonly [smallest: number, largest: number]>> = {
  tinyint: [0, 255],
  smallint: [-(2 ** 15), 2 ** 15 - 1],
  int: [-(2 ** 31), 2 ** 31 - 1],
  // `bigint` ends one below 2 ** 63, which a JavaScript number cannot tell from it.
  bigint: [-(2 ** 63), 2 ** 63],
};

/** Whether a `bit` stores `text`: a whole number, or `true` or `false`, whose comparison skips some characters outside ASCII. */
export const isBit = (text: string): boolean => MSSQL_WHOLE_TEXT.test(text) || /^ *(?:true|false) *$/i.test(text.replace(/[^\x01-\x7e]/g, ''));

function mssqlMisfit(value: unknown, { name, digits, precision, bytes }: FederatedColumnType): FederatedMisfit | undefined {
  const text = typeof value === 'string' ? value : undefined;
  const range = MSSQL_WHOLE[name];
  if (range !== undefined) {
    if (text !== undefined && !MSSQL_WHOLE_TEXT.test(text)) return 'whole';
    // A fraction of a number is cut off. A bare sign is no number here, and is in every range.
    const whole = text !== undefined ? Number(text.replace(/ /g, '')) : isNumber(value) ? Math.trunc(Number(value)) : 0;
    return whole < range[0] || whole > range[1] ? 'range' : undefined;
  }
  if (name === 'bit') return text !== undefined && !isBit(text) ? 'boolean' : undefined;
  if (name === 'decimal' || name === 'numeric') {
    if (text !== undefined && !MSSQL_DECIMAL_TEXT.test(text)) return 'number';
    return pastPrecision(value, precision, digits) ? 'range' : undefined;
  }
  if (name === 'money' || name === 'smallmoney') return text !== undefined && NO_MONEY.test(text) ? 'number' : undefined;
  if (name === 'float' || name === 'real') return text !== undefined && !MSSQL_FLOAT_TEXT.test(text) ? 'number' : undefined;
  if (name === 'uniqueidentifier') return isNumber(value) || typeof value === 'boolean' || (text !== undefined && !MSSQL_GUID_TEXT.test(text)) ? 'type' : undefined;
  if (/^(?:date|time|(?:small)?datetime|datetime2|datetimeoffset)$/.test(name)) {
    const old = name.endsWith('datetime');
    // A blank is the first day of 1900, and an old type stores a number, or a yes/no, as a day.
    const no = text === undefined
      ? (isNumber(value) && (!old || Math.abs(Number(value)) >= PAST_DATETIME)) || (typeof value === 'boolean' && !old)
      // Only an old type reads the day before the month, where its session does, and not with a `T`.
      : !BLANK.test(text) && (isNoDate(text, old && !/\dT\d/i.test(text)) || isNoDay(COMPACT_DATE.exec(text), false));
    return no ? (name === 'time' ? 'time' : 'date') : undefined;
  }
  if (bytes === undefined || text === undefined) return undefined;
  // Spaces at the end that do not fit are dropped, not refused. A `varchar` can need more than one byte a character.
  const length = text.trimEnd().length;
  if (name === 'nvarchar' || name === 'nchar') return length * 2 > bytes ? 'length' : undefined;
  return (name === 'varchar' || name === 'char') && length > bytes ? 'length' : undefined;
}

/** A text a `NUMBER` of Oracle reads, with the point its session may write as a comma. */
const ORACLE_NUMBER_TEXT = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/i;
/** What a `BINARY_DOUBLE` and a `BINARY_FLOAT` read besides: a sign behind the digits, and the values that are no number. */
const ORACLE_BINARY_TEXT = /^\s*(?:(?:\d+(?:\.\d*)?|\.\d+)[+-]|[+-]?(?:nan|inf|infinity)\s*)$/i;

function oracleMisfit(value: unknown, { name, digits, precision, bytes }: FederatedColumnType): FederatedMisfit | undefined {
  // An empty text is no value on Oracle.
  if (value === '') return undefined;
  const text = typeof value === 'string' ? value : undefined;
  const number = text?.replace(',', '.');
  const reads = number === undefined || ORACLE_NUMBER_TEXT.test(number);
  if (name === 'NUMBER' || name === 'FLOAT') {
    if (!reads) return 'number';
    // Without a precision a number holds up to 1e126; a `FLOAT` states its precision in bits.
    return pastPrecision(number ?? value, name === 'FLOAT' ? undefined : precision, digits, 126) ? 'range' : undefined;
  }
  if (name === 'BINARY_DOUBLE' || name === 'BINARY_FLOAT') return reads || ORACLE_BINARY_TEXT.test(number!) ? undefined : 'number';
  if (name === 'DATE' || name.startsWith('TIMESTAMP')) {
    return isNumber(value) || typeof value === 'boolean' || (text !== undefined && isNoDate(text, true)) ? 'date' : undefined;
  }
  return /^N?(?:VAR)?CHAR2?$/.test(name) && text !== undefined && bytes !== undefined && Buffer.byteLength(text) > Math.max(bytes, 4000) ? 'length' : undefined;
}

const isNumber = (value: unknown): value is number | bigint => typeof value === 'number' || typeof value === 'bigint';

/**
 * Whether a number of `precision` digits, `scale` of them after the point, cannot
 * hold `value`, a number or a text that spells one, once it is rounded to them.
 * Without a `precision` it holds what is below ten to the power of `unlimited`.
 */
export function pastPrecision(value: unknown, precision: number | undefined, scale: number, unlimited?: number): boolean {
  const places = Number.isFinite(scale) ? scale : 0;
  const whole = precision === undefined ? unlimited : precision - places;
  if (whole === undefined) return false;
  if (typeof value === 'string') return textReaches(value, whole, places);
  if (!isNumber(value)) return false;
  const size = Math.abs(Number(value));
  return (size < 1e21 && places >= 0 && places <= 100 ? Number(size.toFixed(places)) : size) >= 10 ** whole;
}

/** Whether the number `text` spells reaches ten to the power of `whole` once it is rounded to `places` digits after the point. A double would round it first. */
function textReaches(text: string, whole: number, places: number): boolean {
  const [mantissa, exponent = '0'] = text.toLowerCase().split('e') as [string, string?];
  const [integer, fraction = ''] = mantissa.replace(/[^\d.]/g, '').split('.') as [string, string?];
  const digits = integer + fraction;
  const first = digits.search(/[1-9]/);
  if (first === -1) return false;
  const point = integer.length + Number(exponent);
  if (point - first !== whole) return point - first > whole;
  return /^9+$/.test(digits.slice(first, point + places)) && digits.charAt(point + places) >= '5';
}

const BLANK = /^\s*$/;
/** A date that begins with its year; what follows is a month and a day, in one order or the other, and perhaps a time. */
const YEAR_FIRST = /^\s*(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[T ](\d{2}):(\d{2}))?(?!\d)/i;
/** The same without separators, which SQL Server reads in this one order. */
const COMPACT_DATE = /^\s*(\d{4})()(\d{2})(\d{2})(?!\d)/;

/**
 * Whether no session reads `text` as a date: it has no digit, or begins with a
 * year and names a day or a time that does not exist. `either` says that a
 * session may read the day before the month. Any other text may be a date in
 * some session (`13/01/2024`, `5 II 2024`).
 */
const isNoDate = (text: string, either: boolean): boolean => !/\p{N}/u.test(text) || isNoDay(YEAR_FIRST.exec(text), either);

function isNoDay(parts: RegExpExecArray | null, either: boolean): boolean {
  if (parts === null) return false;
  const [year, second, third] = [Number(parts[1]), Number(parts[3]), Number(parts[4])];
  if (Number(parts[5] ?? 0) > 23 || Number(parts[6] ?? 0) > 59) return true;
  return !isDay(year, second, third) && !(either && isDay(year, third, second));
}

function isDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(year, month - 1, day);
  return year !== 0 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
