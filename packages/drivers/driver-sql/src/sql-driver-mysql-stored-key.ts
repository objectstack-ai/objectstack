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
 * [#47224, #47313] It also cuts a text to the length of its column, so a record
 * is stored under a key that nobody was told, or linked to another record. A
 * lookup that holds several ids is one text of JSON, which a cut breaks.
 *
 * In an `enum` or a `set` it stores an empty text for one that is no member, and
 * leaves it out of a list of members. In every mode, strict too, it reads a number,
 * and digits that are no member, as the place of one: `2` in an `enum('a','b')`
 * is stored as `b`.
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

/**
 * [#45982] One spelling for every text of the same number, so a key that was sent
 * can be found under the one MySQL prints: `12` in a `decimal(10,2)` comes back as
 * `12.00`, and `7.0`, `+7`, `007` and `70e-1` in a `decimal(20,0)` as `7`.
 * `undefined` for a value that is no number.
 */
export function sameNumber(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return undefined;
  const [, sign, whole, fraction = '', exponent = '0'] = NUMBER.exec(String(value)) ?? [];
  if (whole === undefined || whole + fraction === '') return undefined;
  const digits = whole + fraction;
  const first = digits.search(/[1-9]/);
  if (first === -1) return '0';
  let end = digits.length;
  while (digits[end - 1] === '0') end -= 1;
  return `${sign === '-' ? '-' : ''}${digits.slice(first, end)}e${Number(exponent) - fraction.length + digits.length - end}`;
}

/** The most a text column holds, in characters or in bytes. */
export interface TextLength {
  readonly most: number;
  readonly bytes: boolean;
  /** Holds text, whose spaces at the end are cut in every mode; bytes are not. */
  readonly text: boolean;
}

/**
 * The length of a text column by the catalog's `DATA_TYPE`, `CHARACTER_MAXIMUM_LENGTH`
 * and `CHARACTER_SET_NAME`; `undefined` for another column, an `enum` included, and
 * where the catalog gives none. A `char` counts characters. A `text` counts the bytes
 * of its own character set, and a binary column those of `spoken`, the session's
 * `character_set_connection`, in which MySQL stores a text there: four `\u00e9` fit a
 * `varbinary(4)` over latin1, and two over UTF-8. The bytes of UTF-8 are known here;
 * for another set, or none, no text is judged longer than its characters.
 */
export function mysqlTextLength(
  type: string, length: number | string | null, charset: string | null | undefined, spoken: string | null | undefined,
): TextLength | undefined {
  if (length == null || !/char|binary|text|blob/i.test(type)) return undefined;
  const text = !/binary|blob/i.test(type);
  return { most: Number(length), text, bytes: (!text || /text/i.test(type)) && /^utf8/i.test((text ? charset : spoken) ?? '') };
}

/** `text` without the spaces at its end, cut in one pass. */
function withoutPadding(text: string): string {
  let end = text.length;
  while (text[end - 1] === ' ') end -= 1;
  return text.slice(0, end);
}

/** Whether MySQL, without strict mode, cuts `value` in a column of `length`, as strict mode refuses it. A number is stored as its text, and `json` says that any value is. */
export function isCut(value: unknown, length: TextLength, json = false): boolean {
  if (value == null || (!json && !['string', 'number', 'bigint'].includes(typeof value))) return false;
  const text = json ? JSON.stringify(value) : String(value);
  const kept = length.text ? withoutPadding(text) : text;
  // A character is one or two units, and a unit is at most three bytes.
  if (kept.length * (length.bytes ? 3 : 1) <= length.most) return false;
  return (length.bytes ? Buffer.byteLength(kept) : [...kept].length) > length.most;
}

/** What an `enum` or a `set` column holds. */
export interface StoredMembers {
  readonly members: readonly string[];
  /** A `set`: a value is a list of members, with commas between them. */
  readonly many: boolean;
  /** The column's collation; `binary` where its character set is, which keeps the spaces at the end of a text. */
  readonly collation: string;
}

const MEMBER = /'((?:[^'\\]|''|\\.)*)'(,|$)/sy;
const ESCAPED: Readonly<Record<string, string>> = { 0: '\0', n: '\n', r: '\r' };

/** The members of a column by its `COLUMN_TYPE` (`enum('a','it''s')`) and `COLLATION_NAME`; `undefined` for another type, or where not all of it is read. */
export function mysqlMembers(columnType: unknown, collation: string | null | undefined): StoredMembers | undefined {
  const type = /^(enum|set)\((.*)\)$/is.exec(String(columnType));
  if (type === null) return undefined;
  const list = type[2]!;
  const members: string[] = [];
  MEMBER.lastIndex = 0;
  while (MEMBER.lastIndex < list.length) {
    const member = MEMBER.exec(list);
    if (member === null) return undefined;
    members.push(member[1]!.replace(/''|\\(.)/gs, (pair, escaped?: string) => (escaped === undefined ? pair[0]! : ESCAPED[escaped] ?? escaped)));
  }
  // MySQL names no collation for the `binary` character set, MariaDB does.
  return { members, many: /^set$/i.test(type[1]!), collation: (collation ?? 'binary').toLowerCase() };
}

/** Collations that take one plain letter, or several, for another: `y` is `i` in Lithuanian, `ccs` is `cscs` in Hungarian. */
const OWN_LETTERS = /lithuanian|_l[tv]_|hungarian|_hu_|roman|_la_|^macce/;
/** All but the plain characters that no other collation takes for another one, the case aside: Big5 takes `e` for a backtick. */
const NOT_PLAIN = /[^\x20-\x7e]|[`~]/;

/**
 * Whether the server may take `text` for a member: never `false` where it does.
 * Two plain texts differ by more than their case in every collation of MySQL 8.0 and
 * MariaDB 10.11 but those of {@link OWN_LETTERS}, and a digit is no other plain
 * character in any. The rest, such as `\u00df` for `s`, is in the server's own tables
 * and is left to it. The text is read once, not for each member.
 */
function mayBeMember(text: string, { members, collation }: StoredMembers): boolean {
  if (members.includes(text)) return true;
  if (/_bin$/.test(collation)) return false;
  // Read as a place where it is no member, with a sign or the six plain spaces MySQL skips (space, tab to carriage return) before it too.
  if (/^[ \t-\r]*[-+]?\d+$/.test(text)) return members.some((member) => NOT_PLAIN.test(member) && /\p{N}/u.test(member));
  if (OWN_LETTERS.test(collation) || NOT_PLAIN.test(text) || members.some((member) => NOT_PLAIN.test(member))) return true;
  if (/^binary$|_cs$/.test(collation)) return false;
  const near = members.filter((member) => member.length === text.length);
  return near.length > 0 && near.map((member) => member.toLowerCase()).includes(text.toLowerCase());
}

/**
 * Whether MySQL is certain to find no member for `value` in a column of `stored`, or
 * to read it as the place of another one. An empty text stays one. `json` says that
 * any value is its text of JSON.
 */
export function isNoMember(value: unknown, stored: StoredMembers, json = false): boolean {
  if (value == null || (!json && !['string', 'number', 'bigint'].includes(typeof value))) return false;
  const { members, many, collation } = stored;
  if (!json && typeof value !== 'string') {
    // The place of a member; of a set, one bit for each.
    const place = Number(value);
    const named = many ? members.filter((_, at) => Math.floor(place / 2 ** at) % 2 === 1).join(',') : members[place - 1];
    return named !== String(value);
  }
  const sent = json ? JSON.stringify(value) : String(value);
  const text = collation === 'binary' ? sent : withoutPadding(sent);
  if (text === '') return false;
  const parts = many ? [...new Set(text.split(','))] : [text];
  return !parts.every((part) => mayBeMember(part, stored));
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
