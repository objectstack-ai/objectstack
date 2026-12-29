// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45981] What MySQL stores in a key column that cannot hold what was sent.
 *
 * Without strict mode it reports success and stores another value: `3000000000`
 * in an `int` is 2147483647, `-3` in an `int unsigned` is 0, `123456` in a
 * `decimal(5,0)` is 99999. A `null` in a NOT NULL column is 0, or an empty text,
 * by an INSERT of several rows and by every UPDATE. An INSERT of one row refuses
 * it in every mode, an upsert included, after a BEFORE trigger had its turn, so
 * that one is left to the server. A NOT NULL column with no default that an
 * INSERT does not name is 0 too, in one row as well.
 * The record is then linked to a record that nobody chose. In strict mode
 * the server refuses each of them itself. Measured on MySQL 8.0.
 *
 * `sql-driver-federated-key-text.ts` reads the catalog and asks here, before the
 * statement, for a row's own id and for every field that holds a related
 * record's id. Any other field is a quantity, and is stored as the server has it.
 */

/** The values a number column holds, counted in units of its last digit after the point. */
export interface StoredRange {
  readonly scale: number;
  readonly least: bigint;
  readonly most: bigint;
}

const INTEGER_BITS: Readonly<Record<string, bigint>> = { tinyint: 8n, smallint: 16n, mediumint: 24n, int: 32n, bigint: 64n };
/** The largest `float`, and the largest `double`, of a column that declares no digits. */
const LARGEST_FLOATING: Readonly<Record<string, bigint>> = { float: BigInt((2 - 2 ** -23) * 2 ** 127), double: BigInt(Number.MAX_VALUE) };

/** The range of a column by its `COLUMN_TYPE` (`int(11) unsigned`, `decimal(20,0)`); `undefined` for one that is no number. */
export function mysqlStoredRange(columnType: unknown): StoredRange | undefined {
  const type = /^(\w+)(?:\((\d+)(?:,(\d+))?\))?(.*)$/s.exec(String(columnType).toLowerCase());
  if (type === null) return undefined;
  const [, name, digits, places, rest] = type as unknown as [string, string, string | undefined, string | undefined, string];
  const unsigned = /\bunsigned\b/.test(rest);
  const bits = INTEGER_BITS[name];
  if (bits !== undefined) {
    return unsigned ? { scale: 0, least: 0n, most: 2n ** bits - 1n } : { scale: 0, least: -(2n ** (bits - 1n)), most: 2n ** (bits - 1n) - 1n };
  }
  const most = places !== undefined && /^(?:decimal|float|double)$/.test(name) ? 10n ** BigInt(digits!) - 1n : LARGEST_FLOATING[name];
  return most === undefined ? undefined : { scale: Number(places ?? 0), least: unsigned ? 0n : -most, most };
}

const NUMBER = /^\s*([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?\s*$/i;
/** More digits than any number column holds. */
const TOO_MANY_DIGITS = 400;

/** On which side `value`, rounded as the column rounds it, is outside `range`; `undefined` when it is inside, or is no number. */
export function outsideRange(value: unknown, range: StoredRange): 'max_value' | 'min_value' | undefined {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return undefined;
  const number = NUMBER.exec(String(value));
  if (number === null) return undefined;
  const [, sign, whole, fraction = '', exponent = '0'] = number as unknown as [string, string, string, string | undefined, string | undefined];
  const digits = whole + fraction;
  const first = digits.search(/[1-9]/);
  if (first === -1) return undefined;
  const significant = digits.slice(first);
  // How many of them are kept, as units of the last place.
  const kept = whole.length - first + Number(exponent) + range.scale;
  if (kept < 0) return undefined;
  const past = sign === '-' ? 'min_value' : 'max_value';
  if (kept > TOO_MANY_DIGITS) return past;
  const units = BigInt(significant.slice(0, kept).padEnd(kept, '0') || '0') + (significant.charAt(kept) >= '5' ? 1n : 0n);
  const signed = sign === '-' ? -units : units;
  return signed < range.least || signed > range.most ? past : undefined;
}

/** How a door stores its rows: a statement for each, or one for several. */
export type RowWrite = 'insertOne' | 'insertSeveral' | 'updateOne' | 'updateSeveral';

/** Which statements take a missing value as 0: every one, or only one that writes several rows. */
export type NullAsZero = 'each' | 'several';

/**
 * Where a NOT NULL column takes a missing value as 0 under `mode`, the session's
 * `sql_mode`; `undefined` where the server always refuses it.
 * `STRICT_TRANS_TABLES` alone refuses it on an engine that has transactions; on
 * another it refuses the first row of a statement and changes the ones after it.
 * A view names no engine, and may be of either kind.
 */
export function storesNullAsZero(mode: unknown, engine: unknown): NullAsZero | undefined {
  if (typeof mode !== 'string') return undefined;
  const modes = mode.toUpperCase().split(',');
  if (modes.includes('STRICT_ALL_TABLES')) return undefined;
  if (!modes.includes('STRICT_TRANS_TABLES')) return 'each';
  return /^(?:innodb|ndb\w*)$/i.test(String(engine)) ? undefined : 'several';
}

/** Whether a door that writes by `write` stores 0 for a `null` (`sent`), or for a column its new row does not name. */
export function changesMissing(stores: NullAsZero | undefined, write: RowWrite, sent: boolean): boolean {
  if (stores === undefined || (stores === 'several' && !write.endsWith('Several'))) return false;
  return sent ? write !== 'insertOne' : write.startsWith('insert');
}
