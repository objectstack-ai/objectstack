// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46821] An id that a number key cannot be compared with, on PostgreSQL, SQL
 * Server and Oracle: what `sql-driver-federated-key-text.ts` refuses before the
 * statement, beside the texts a database would round or misread.
 *
 * Each of the three fails the statement over such a value, as soon as it
 * evaluates the comparison, and that left as a server fault. MySQL answered a 400
 * already. Afterwards it cannot be told apart: PostgreSQL alone names the value
 * and none names the column, so a cast inside a view reads the same. Whether the
 * comparison is evaluated depends on the rows, and on whether the rest of the
 * filter decides without it. So the value is judged by the type of its column.
 *
 * ## What is refused
 *
 * What the server was measured to refuse for that type (PostgreSQL 16, SQL
 * Server 2022, Oracle Database 23ai Free), by `=`, `>` and a list. ⛔ A spelling
 * that is in doubt is not refused, and keeps the answer the server gives:
 *
 *  - what another version, encoding or session reads: `0x1F` and `1_2` on
 *    PostgreSQL, a point and a comma on Oracle (each territory's decimal sign is
 *    one of the two), and on both a no-break space (U+00A0) or a next-line
 *    character (U+0085) around a number, which are blanks of a one-byte encoding;
 *  - a number of Oracle from 1e126 up (ORA-01426), and one past a `float` of
 *    PostgreSQL, which `predicateValueRefusal` answers;
 *  - a text with U+0000 on PostgreSQL, which `predicateValueRefusal` answers too.
 *
 * SQL Server also refuses a number out of the column's range, where the other
 * databases find no row. That is refused here too, but for zeros in front of a
 * number past 4,000 characters.
 *
 * A number sent as one is not judged, nor is a true or a false on SQL Server and
 * Oracle, which read it as 1 or 0. PostgreSQL refuses a true or a false.
 *
 * No two runs of the same characters touch in a pattern below: an id can be long.
 */

import { MSSQL_DECIMAL_TEXT, MSSQL_FLOAT_TEXT, MSSQL_WHOLE, MSSQL_WHOLE_TEXT, NO_MONEY, isBit, pastPrecision } from './sql-driver-federated-value-refusal.js';
import type { FederatedColumnType } from './sql-driver-instant-order-federated.js';

/** Why a number column cannot be compared with `value`; `undefined` where the server compares it, or could. */
export type UnreadByKey = (value: unknown) => string | undefined;

const NO_NUMBER = 'is not a number, and the key is a number in the database.';
const PAST_KEY = 'is outside the range of the key, which is a number in the database.';

/** The dialects, by knex's name, whose number keys refuse what {@link UnreadByKey} says. CockroachDB was not measured. */
export const REFUSES_UNREAD: ReadonlySet<string> = new Set(['postgresql', 'mssql', 'oracle']);

/**
 * Whether a number key of `dialect` could refuse `value`, so that the column's
 * type has to be read. A plain whole number is refused by SQL Server alone, for
 * its range.
 */
export function mayBeUnread(value: unknown, dialect: string): boolean {
  if (!REFUSES_UNREAD.has(dialect)) return false;
  if (typeof value === 'boolean') return dialect === 'postgresql';
  return typeof value === 'string' && (dialect === 'mssql' || !/^ *[+-]?\d+ *$/.test(value));
}

// ── PostgreSQL ───────────────────────────────────────────────────────────────

/** What may stand around a number: the blanks of the "C" locale, and the two of a one-byte encoding. */
const pgText = (number: string): RegExp => new RegExp(`^[ \\t\\n\\v\\f\\r\\x85\\xa0]*(?:${number})[ \\t\\n\\v\\f\\r\\x85\\xa0]*$`, 'i');
const PG_DIGITS = '\\d+(?:_\\d+)*';
const PG_RADIX = '0x(?:_?[\\da-f])+|0o(?:_?[0-7])+|0b(?:_?[01])+';
const PG_TEXTS: ReadonlyArray<readonly [type: RegExp, reads: RegExp]> = [
  [/^int[248]$/, pgText(`[+-]?(?:${PG_DIGITS}|${PG_RADIX})`)],
  [/^numeric$/, pgText(`[+-]?(?:(?:${PG_DIGITS}(?:\\.(?:${PG_DIGITS})?)?|\\.${PG_DIGITS})(?:e[+-]?${PG_DIGITS})?|${PG_RADIX}|inf(?:inity)?)|nan`)],
  [/^float[48]$/, pgText('[+-]?(?:(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?|0x(?:[\\da-f]+(?:\\.[\\da-f]*)?|\\.[\\da-f]+)(?:p[+-]?\\d+)?|inf(?:inity)?|nan(?:\\(\\w*\\))?)')],
];

/** For a column of PostgreSQL whose type the catalog names `type`; `undefined` for one that is no number. */
export function postgresUnread(type: string): UnreadByKey | undefined {
  const reads = PG_TEXTS.find(([name]) => name.test(type))?.[1];
  return reads && ((value) => {
    if (typeof value === 'boolean') return NO_NUMBER;
    return typeof value === 'string' && !value.includes('\0') && !reads.test(value) ? NO_NUMBER : undefined;
  });
}

// ── SQL Server ───────────────────────────────────────────────────────────────

/** Before the digits a `money` skips spaces alone; a blank after them, or alone, it reads. */
const BLANK_BEFORE_MONEY = /^ *(?:[^\S ]|[\x85\u180e])[\s\S]*\d/;
/** The largest `money` in its smallest step, a ten thousandth. */
const MSSQL_MONEY: Readonly<Record<string, bigint>> = { money: 2n ** 63n - 1n, smallmoney: 2n ** 31n - 1n };

/** The number `text` spells times ten to the power of `places`; `undefined` where it spells none, or one with more digits after the point. */
function scaled(text: string, places: number): bigint | undefined {
  const [, sign, whole, fraction = ''] = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text.replace(/\s/g, '')) ?? [];
  if (whole === undefined || whole + fraction === '' || /[1-9]/.test(fraction.slice(places))) return undefined;
  const size = BigInt(whole + fraction.slice(0, places).padEnd(places, '0'));
  return sign === '-' ? -size : size;
}

const within = (number: bigint | undefined, smallest: bigint, largest: bigint): string | undefined =>
  number !== undefined && (number < smallest || number > largest) ? PAST_KEY : undefined;

/** For a number column of SQL Server, which the caller of this knows it to be. */
export function mssqlUnread(type: FederatedColumnType): UnreadByKey {
  return (value) => (typeof value === 'string' ? mssqlRefusal(value, type) : undefined);
}

function mssqlRefusal(text: string, { name, digits, precision }: FederatedColumnType): string | undefined {
  if (name === 'bit') return isBit(text) ? undefined : NO_NUMBER;
  if (name === 'decimal' || name === 'numeric') {
    if (!MSSQL_DECIMAL_TEXT.test(text)) return NO_NUMBER;
    return pastPrecision(text, precision, digits) ? PAST_KEY : undefined;
  }
  if (name === 'float' || name === 'real') {
    if (!MSSQL_FLOAT_TEXT.test(text)) return NO_NUMBER;
    const number = Number(text.split('\0', 1)[0]);
    return Math.abs(name === 'real' ? Math.fround(number) : number) === Infinity ? PAST_KEY : undefined;
  }
  const money = MSSQL_MONEY[name];
  if (money !== undefined) return NO_MONEY.test(text) || BLANK_BEFORE_MONEY.test(text) ? NO_NUMBER : within(scaled(text, 4), -money - 1n, money);
  if (!MSSQL_WHOLE_TEXT.test(text)) return NO_NUMBER;
  // `bigint` ends one below 2 ** 63, which its range in JavaScript numbers cannot say.
  const range = MSSQL_WHOLE[name];
  return range && within(scaled(text, 0), BigInt(range[0]), name === 'bigint' ? 2n ** 63n - 1n : BigInt(range[1]));
}

// ── Oracle ───────────────────────────────────────────────────────────────────

const ORACLE_POINT = '(?:\\d+(?:[.,]\\d*)?|[.,]\\d+)';
const ORACLE_TEXT = new RegExp(`^[ \\t\\n\\x85\\xa0]*[+-]?${ORACLE_POINT}(?:e[+-]?\\d+)?[ \\t\\n\\x85\\xa0]*$`, 'i');
/** A `BINARY_FLOAT` and a `BINARY_DOUBLE` also read a number with a sign behind it, whatever follows the sign: `12-`, `12-3`. */
const ORACLE_BINARY = new RegExp(
  `^[ \\t\\n\\v\\f\\r\\x85\\xa0]*(?:(?:[+-]?(?:${ORACLE_POINT}(?:e[+-]?\\d+)?|nan|inf(?:inity)?))[ \\t\\n\\v\\f\\r\\x85\\xa0]*$|${ORACLE_POINT}[+-](?![+-]))`, 'i',
);

/** For a column of Oracle; `undefined` for one that is no number. An empty text is no value there, and is compared as one. */
export function oracleUnread({ name }: FederatedColumnType): UnreadByKey | undefined {
  const reads = name === 'NUMBER' || name === 'FLOAT' ? ORACLE_TEXT : name === 'BINARY_FLOAT' || name === 'BINARY_DOUBLE' ? ORACLE_BINARY : undefined;
  return reads && ((value) => (typeof value === 'string' && value !== '' && !reads.test(value) ? NO_NUMBER : undefined));
}
